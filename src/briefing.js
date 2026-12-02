// DENIA Platform — resumo ao abrir ("desde o seu último acesso") e painel executivo.
// Junta, numa leitura só e sem custo de IA, o que já existe em cada módulo: avisos e problemas, agenda do
// dia, financeiro do mês, ordens de serviço, clientes, avaliações e posts. Cada número vem de uma fonte
// real; nada é estimado aqui. Quem não pode ver o financeiro (atendente, somente leitura) não recebe valores.
import { resumoDoMes, dinheiro } from "./financeiro.js";
import { itensDoDia } from "./agendaequipe.js";
import { problemasAbertos } from "./problemas.js";
import { resumoOS } from "./ordens.js";

const HORA = 3600000, DIA = 86400000;
const hojeLocal = ms => new Date(ms - 3 * HORA).toISOString().slice(0, 10);
const somarMes = (mes, n) => { const [a, m] = mes.split("-").map(Number); return new Date(Date.UTC(a, m - 1 + n, 1)).toISOString().slice(0, 7); };
const linhas = async (env, sql, ...a) => ((await env.DB.prepare(sql).bind(...a).all().catch(() => null))?.results) || [];
const um = async (env, sql, ...a) => (await env.DB.prepare(sql).bind(...a).first().catch(() => null)) || {};
const existe = async (env, tabela) => Boolean((await um(env, "SELECT name FROM sqlite_master WHERE type='table' AND name=?", tabela)).name);

// "Desde o seu último acesso": guarda o início da sessão anterior. Dentro da mesma sessão (até 2 h sem abrir
// o painel) a referência não muda, para o resumo não "zerar" a cada vez que a pessoa volta à tela inicial.
async function referenciaDeAcesso(env, orgId, usuarioId, agoraMs) {
  const chave = `briefing:${orgId}:${usuarioId}`;
  let r = null; try { r = JSON.parse((await um(env, "SELECT valor FROM plt_meta WHERE chave=?", chave)).valor || "null"); } catch { r = null; }
  if (!r || agoraMs - Number(r.ultimo || 0) > 2 * HORA) r = { anterior: r ? Number(r.ultimo) : agoraMs - DIA, ultimo: agoraMs };
  else r.ultimo = agoraMs;
  await env.DB.prepare("INSERT OR REPLACE INTO plt_meta(chave,valor) VALUES(?,?)").bind(chave, JSON.stringify(r)).run().catch(() => { });
  return Math.min(Number(r.anterior) || agoraMs - DIA, agoraMs - 5 * 60000);
}

export async function montarBriefing(env, { orgId, usuario, papel, agoraMs, moeda = "BRL", podeFinanceiro, avisosCentral = null, clientes = null }) {
  const desde = await referenciaDeAcesso(env, orgId, usuario.id, agoraMs);
  const hoje = hojeLocal(agoraMs), mes = hoje.slice(0, 7), desdeDia = hojeLocal(desde);
  const din = c => dinheiro(c || 0, moeda);
  const urgente = [], atencao = [], oportunidades = [], aconteceu = [];

  // ----- Exclusão da empresa agendada: aparece no topo até ser cancelada ou acontecer.
  const exc = await um(env, "SELECT excluir_em FROM plt_organizacoes WHERE id=?", orgId);
  if (exc.excluir_em) urgente.push({ texto: `Exclusão da empresa agendada para ${new Date(Number(exc.excluir_em) - 3 * HORA).toISOString().slice(0, 10).split("-").reverse().join("/")}`, detalhe: "Todos os dados serão apagados. Para desistir: Conta e segurança → Dados da empresa.", link: "#/conta" });
  // ----- Avisos e problemas abertos (os mesmos da tela Problemas).
  const problemas = await problemasAbertos(env, orgId, agoraMs, avisosCentral).catch(() => []);
  const graves = problemas.filter(p => p.gravidade === "ALTA");
  for (const p of graves.slice(0, 4)) urgente.push({ texto: p.titulo, detalhe: p.motivo || p.dica || "", link: p.link || "#/problemas" });
  if (graves.length > 4) urgente.push({ texto: `Mais ${graves.length - 4} aviso(s) urgente(s)`, link: "#/problemas" });
  const outros = problemas.length - graves.length;
  if (outros > 0) atencao.push({ texto: `${outros} aviso(s) para conferir`, detalhe: "Nada urgente, mas vale olhar.", link: "#/problemas" });

  // ----- Agenda e tarefas de hoje.
  let agenda = null;
  try {
    const d = await itensDoDia(env, orgId, hoje, hoje, { fin: podeFinanceiro });
    const comp = d.comHora.filter(x => !x.feito);
    agenda = { compromissos: comp.slice(0, 6).map(x => ({ hora: x.hora, titulo: x.titulo, responsavel: x.responsavel_nome || null, local: x.local || null })), total: comp.length,
      tarefas: d.semHora.filter(x => !x.feito).length, atrasados: d.atrasados.length,
      pagar_hoje_cent: podeFinanceiro ? d.pagar.filter(x => !x.feito).reduce((t, x) => t + (x.valor_cent || 0), 0) : null,
      receber_hoje_cent: podeFinanceiro ? d.receber.filter(x => !x.feito).reduce((t, x) => t + (x.valor_cent || 0), 0) : null };
    if (d.atrasados.length) atencao.push({ texto: `${d.atrasados.length} item(ns) atrasado(s) na agenda e nas tarefas`, detalhe: d.atrasados.slice(0, 3).map(x => x.titulo).join(" · "), link: "#/admin/hoje" });
  } catch { agenda = null; }

  // ----- Financeiro do mês (só quem pode ver).
  let financeiro = null;
  if (podeFinanceiro) {
    try {
      const r = await resumoDoMes(env, orgId, mes, agoraMs), t = r.totais;
      financeiro = { mes, nome: r.nome, entradas_cent: t.entradas, saidas_cent: t.saidas, resultado_cent: t.saldo, margem: t.margem, a_receber_cent: t.a_receber, a_pagar_cent: t.a_pagar,
        vencidas_receber_cent: t.vencidas_receber, vencidas_pagar_cent: t.vencidas_pagar, comparativo: r.comparativo, serie: r.serie,
        despesas: r.categorias.filter(c => c.tipo === "SAIDA").slice(0, 8).map(c => ({ categoria: c.categoria, valor_cent: c.valor_cent })),
        receitas: r.categorias.filter(c => c.tipo === "ENTRADA").slice(0, 8).map(c => ({ categoria: c.categoria, valor_cent: c.valor_cent })) };
      if (t.vencidas_pagar > 0) urgente.push({ texto: `${din(t.vencidas_pagar)} em contas a pagar vencidas`, detalhe: "Pagar evita multa e juros.", link: "#/financeiro" });
      if (t.vencidas_receber > 0) oportunidades.push({ texto: `Cobrar ${din(t.vencidas_receber)} que já venceram`, detalhe: "Dinheiro que já é seu e ainda não entrou.", link: "#/financeiro" });
      // Projeção de caixa: o que já entrou − saiu + o que falta receber − pagar no mês (sem estimativas).
      financeiro.previsao_fim_mes_cent = t.saldo + t.a_receber - t.a_pagar;
      if (financeiro.previsao_fim_mes_cent < 0) urgente.push({ texto: `O mês fecha negativo se nada mudar: ${din(financeiro.previsao_fim_mes_cent)}`, detalhe: "Conta: resultado de hoje + a receber − a pagar até o fim do mês.", link: "#/financeiro" });
      const pagos = await um(env, "SELECT COUNT(*) n, SUM(CASE WHEN tipo='ENTRADA' THEN valor_cent ELSE 0 END) e, SUM(CASE WHEN tipo='SAIDA' THEN valor_cent ELSE 0 END) s FROM fin_lanc WHERE org_id=? AND pago=1 AND COALESCE(pago_em, data) >= ? AND COALESCE(pago_em, data) <= ?", orgId, desdeDia, hoje);
      if (Number(pagos.e) > 0) aconteceu.push({ texto: `Entraram ${din(pagos.e)}`, link: "#/financeiro" });
      if (Number(pagos.s) > 0) aconteceu.push({ texto: `Saíram ${din(pagos.s)}`, link: "#/financeiro" });
    } catch { financeiro = null; }
  }

  // ----- Ordens de serviço (empresas com a Central / OS).
  let os = null;
  if (await existe(env, "os_ordens") && (await um(env, "SELECT COUNT(*) n FROM os_ordens WHERE org_id=?", orgId)).n > 0) {
    try {
      const r = await resumoOS(env, orgId, mes), t = r.totais;
      os = { concluidas: t.concluidas, em_aberto: t.em_aberto, previstas: t.previstas || 0, previsto_cent: podeFinanceiro ? t.previsto_cent || 0 : null,
        faturado_cent: podeFinanceiro ? t.faturado_cent : null, receita_cent: podeFinanceiro ? t.receita_central_cent : null, lucro_cent: podeFinanceiro ? t.lucro_oficina_cent : null,
        por_servico: podeFinanceiro ? r.por_servico.slice(0, 6).map(x => ({ nome: x.nome, os: x.os, faturado_cent: x.faturado })) : [] };
      const novas = await um(env, "SELECT COUNT(*) n FROM os_ordens WHERE org_id=? AND status='CONCLUIDA' AND atualizado_ms >= ?", orgId, desde);
      if (Number(novas.n)) aconteceu.push({ texto: `${novas.n} serviço(s) concluído(s)`, link: "#/os/ordens" });
      if (t.sem_valor) atencao.push({ texto: `${t.sem_valor} serviço(s) concluído(s) sem valor`, detalhe: "Sem o valor, o faturamento e o lucro do mês ficam menores do que são.", link: "#/os/ordens" });
      if (t.nf_a_emitir) atencao.push({ texto: `${t.nf_a_emitir} nota(s) fiscal(is) a emitir`, link: "#/os/ordens" });
      if (podeFinanceiro && t.comissoes_a_receber_cent > 0) oportunidades.push({ texto: `Acertar ${din(t.comissoes_a_receber_cent)} em comissões com os profissionais`, link: "#/os/ordens" });
    } catch { os = null; }
  }

  // ----- Marketing: avaliações sem resposta, posts esperando aprovação, publicados.
  let marketing = null;
  if (await existe(env, "plt_mk_posts")) {
    const semResp = await um(env, "SELECT COUNT(*) n, SUM(CASE WHEN nota<=3 THEN 1 ELSE 0 END) ruins FROM plt_mk_avaliacoes WHERE org_id=? AND status='PENDENTE' AND google_id IS NOT NULL AND removida_ms IS NULL", orgId);
    const aguardando = await um(env, "SELECT COUNT(*) n FROM plt_mk_posts WHERE org_id=? AND status='AGUARDANDO'", orgId);
    const publicados = await um(env, "SELECT COUNT(*) n FROM plt_mk_posts WHERE org_id=? AND status='PUBLICADO' AND COALESCE(atualizado_ms,0) >= ?", orgId, desde);
    const novasAv = await um(env, "SELECT COUNT(*) n, AVG(nota) media FROM plt_mk_avaliacoes WHERE org_id=? AND google_id IS NOT NULL AND criado_ms >= ?", orgId, desde);
    const post7 = await um(env, "SELECT COUNT(*) n FROM plt_mk_posts WHERE org_id=? AND status='PUBLICADO' AND COALESCE(atualizado_ms,0) >= ?", orgId, agoraMs - 7 * DIA);
    const temMarca = (await um(env, "SELECT COUNT(*) n FROM plt_mk_marcas WHERE org_id=?", orgId)).n > 0;
    marketing = { avaliacoes_sem_resposta: Number(semResp.n || 0), ruins_sem_resposta: Number(semResp.ruins || 0), posts_aguardando: Number(aguardando.n || 0), publicados_desde: Number(publicados.n || 0), posts_7d: Number(post7.n || 0) };
    if (Number(semResp.ruins)) urgente.push({ texto: `${semResp.ruins} avaliação(ões) de 3★ ou menos sem resposta`, detalhe: "Responder rápido muda a impressão de quem lê.", link: "#/google/avaliacoes" });
    else if (Number(semResp.n)) atencao.push({ texto: `${semResp.n} avaliação(ões) sem resposta`, detalhe: "O Google valoriza quem responde todas.", link: "#/google/avaliacoes" });
    if (Number(aguardando.n)) atencao.push({ texto: `${aguardando.n} post(s) esperando a sua aprovação`, link: "#/aprovacoes" });
    if (temMarca && !Number(post7.n) && !Number(aguardando.n)) oportunidades.push({ texto: "Nenhum post nos últimos 7 dias", detalhe: "Perfis com novidade toda semana aparecem mais no Google e no Instagram.", link: "#/estudio" });
    if (Number(novasAv.n)) aconteceu.push({ texto: `${novasAv.n} avaliação(ões) nova(s)${novasAv.media ? ` (média ${String(Math.round(novasAv.media * 10) / 10).replace(".", ",")}★)` : ""}`, link: "#/google/avaliacoes" });
    if (Number(publicados.n)) aconteceu.push({ texto: `${publicados.n} post(s) publicado(s)`, link: "#/calendario" });
  }

  const nada = !urgente.length && !atencao.length;
  return {
    desde_ms: desde, agora_ms: agoraMs, hoje, papel,
    situacao: urgente.length ? "URGENTE" : atencao.length ? "ATENCAO" : "OK",
    // Frases inteiras (singular e plural separados) para a tradução acertar.
    frase: urgente.length === 1 ? "1 coisa precisa de você agora." : urgente.length ? `${urgente.length} coisas precisam de você agora.`
      : atencao.length === 1 ? "Nada urgente. 1 ponto para conferir quando puder." : atencao.length ? `Nada urgente. ${atencao.length} pontos para conferir quando puder.` : "Tudo em dia. Nada precisa de você agora.",
    urgente, atencao, oportunidades, aconteceu, nada,
    agenda, financeiro, os, marketing, clientes
  };
}
