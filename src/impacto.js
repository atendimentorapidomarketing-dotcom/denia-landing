// DENIA Platform — DENIA Impact: o que a DENIA fez sozinha no período e quanto isso vale.
// Duas partes bem separadas:
//  • COMPROVADO: contagens tiradas dos registros (mensagens enviadas pelo robô e pela IA, atendimentos
//    concluídos, posts publicados, avaliações respondidas, lembretes enviados, OS e lançamentos criados).
//  • ESTIMATIVA: horas economizadas = cada ação × minutos que uma pessoa levaria (premissas à vista e
//    editáveis pelo dono) e o valor dessas horas pelo custo da hora informado pela empresa.
const DIA = 86400000;
const um = async (env, sql, ...a) => (await env.DB.prepare(sql).bind(...a).first().catch(() => null)) || {};
const existe = async (env, t) => Boolean((await um(env, "SELECT name FROM sqlite_master WHERE type='table' AND name=?", t)).name);
const diaBR = ms => new Date(ms - 3 * 3600000).toISOString().slice(0, 10);

// Minutos que uma pessoa levaria para fazer cada ação à mão (premissas conservadoras).
export const PREMISSAS = {
  mensagens: { rotulo: "Mensagens respondidas pela DENIA", min: 1.5, explica: "ler e responder um cliente no WhatsApp" },
  atendimentos: { rotulo: "Atendimentos concluídos", min: 12, explica: "coordenar cliente e profissional do pedido ao serviço feito" },
  posts: { rotulo: "Posts publicados", min: 30, explica: "escrever, montar a arte e publicar" },
  artes: { rotulo: "Artes criadas pela IA", min: 20, explica: "criar uma imagem para post" },
  avaliacoes: { rotulo: "Avaliações respondidas", min: 4, explica: "ler e responder uma avaliação no Google" },
  lembretes: { rotulo: "Lembretes e avisos enviados", min: 2, explica: "lembrar uma pessoa de um compromisso" },
  os: { rotulo: "Ordens de serviço registradas", min: 5, explica: "abrir a OS com cliente, serviço e valores" },
  lancamentos: { rotulo: "Lançamentos feitos no financeiro", min: 2, explica: "lançar uma conta ou receita à mão" },
  relatorios: { rotulo: "Relatórios enviados", min: 30, explica: "montar um relatório com números e planilha" }
};
export const HORA_PADRAO_CENT = 2500; // R$ 25,00 a hora, se a empresa não informar

export async function impactoDoPeriodo(env, { orgId, dias = 30, agoraMs, engine = null, plano = null }) {
  dias = [7, 30, 90].includes(Number(dias)) ? Number(dias) : 30;
  const fim = agoraMs, ini = agoraMs - dias * DIA, de = diaBR(ini), ate = diaBR(fim);
  const cfg = await um(env, "SELECT valor FROM plt_meta WHERE chave=?", `impacto_${orgId}`);
  let conf = {}; try { conf = JSON.parse(cfg.valor || "{}") || {}; } catch { conf = {}; }
  const horaCent = Number(conf.hora_cent) > 0 ? Number(conf.hora_cent) : HORA_PADRAO_CENT;
  const min = Object.fromEntries(Object.entries(PREMISSAS).map(([k, p]) => [k, Number(conf.minutos?.[k]) > 0 ? Number(conf.minutos[k]) : p.min]));
  const n = Object.fromEntries(Object.keys(PREMISSAS).map(k => [k, 0]));
  const fontes = [];
  let equipe = 0, porDia = new Map();
  const somaDia = (dia, v) => porDia.set(dia, (porDia.get(dia) || 0) + v);

  // Chatbot (botões e IA) — mensagens que saíram sem ninguém digitar.
  if (await existe(env, "plt_zap_msgs")) {
    const r = await um(env, "SELECT SUM(CASE WHEN origem IN ('ROBO','IA') THEN 1 ELSE 0 END) denia, SUM(CASE WHEN origem='EQUIPE' THEN 1 ELSE 0 END) equipe FROM plt_zap_msgs WHERE org_id=? AND direcao='S' AND criado_ms BETWEEN ? AND ?", orgId, ini, fim);
    if (Number(r.denia)) fontes.push("chatbot");
    n.mensagens += Number(r.denia || 0); equipe += Number(r.equipe || 0);
    for (const x of ((await env.DB.prepare("SELECT strftime('%Y-%m-%d', (criado_ms - 10800000)/1000, 'unixepoch') dia, COUNT(*) n FROM plt_zap_msgs WHERE org_id=? AND direcao='S' AND origem IN ('ROBO','IA') AND criado_ms BETWEEN ? AND ? GROUP BY dia").bind(orgId, ini, fim).all().catch(() => null))?.results || [])) somaDia(x.dia, Number(x.n));
  }
  // IA de atendimento (motor): mensagens da IA, da equipe e atendimentos concluídos.
  if (engine) {
    try {
      const r = await engine(orgId, "GET", "usage", null, { de, ate });
      const u = r?.dados;
      if (u?.sucesso) {
        fontes.push("ia");
        const soma = l => (l || []).reduce((t, x) => t + Number(x.n || 0), 0);
        n.mensagens += soma(u.mensagens?.pela_ia); equipe += soma(u.mensagens?.pela_equipe);
        n.atendimentos += soma(u.casos?.concluidos);
        for (const x of u.mensagens?.pela_ia || []) somaDia(x.dia, Number(x.n || 0));
      }
    } catch { /* motor fora do ar: o resto continua */ }
  }
  // Marketing.
  if (await existe(env, "plt_mk_posts")) {
    n.posts = Number((await um(env, "SELECT COUNT(*) n FROM plt_mk_posts WHERE org_id=? AND status='PUBLICADO' AND COALESCE(atualizado_ms,0) BETWEEN ? AND ?", orgId, ini, fim)).n || 0);
    n.avaliacoes = Number((await um(env, "SELECT COUNT(*) n FROM plt_mk_avaliacoes WHERE org_id=? AND status='RESPONDIDA' AND criado_ms BETWEEN ? AND ?", orgId, ini, fim)).n || 0);
    n.artes = Number((await um(env, "SELECT COUNT(*) n FROM plt_mk_midias WHERE org_id=? AND origem='ia' AND criado_ms BETWEEN ? AND ?", orgId, ini, fim)).n || 0);
  }
  // Agenda: lembretes que saíram (WhatsApp).
  if (await existe(env, "adm_zap_envios")) n.lembretes = Number((await um(env, "SELECT COUNT(*) n FROM adm_zap_envios WHERE org_id=? AND via IS NOT NULL AND ms BETWEEN ? AND ?", orgId, ini, fim)).n || 0);
  // OS e financeiro preenchidos sozinhos.
  if (await existe(env, "os_ordens")) n.os = Number((await um(env, "SELECT COUNT(*) n FROM os_ordens WHERE org_id=? AND origem='whatsapp' AND criado_ms BETWEEN ? AND ?", orgId, ini, fim)).n || 0);
  if (await existe(env, "fin_lanc")) n.lancamentos = Number((await um(env, "SELECT COUNT(*) n FROM fin_lanc WHERE org_id=? AND criado_por LIKE 'DENIA%' AND criado_ms BETWEEN ? AND ?", orgId, ini, fim)).n || 0);
  n.relatorios = Number((await um(env, "SELECT COUNT(*) n FROM plt_meta WHERE chave LIKE ? AND CAST(valor AS INTEGER) BETWEEN ? AND ?", `relatorio_enviado_${orgId}_%`, ini, fim)).n || 0);

  const itens = Object.entries(PREMISSAS).map(([k, p]) => ({ chave: k, rotulo: p.rotulo, explica: p.explica, n: n[k], minutos_cada: min[k], minutos: Math.round(n[k] * min[k]) })).filter(x => x.n > 0);
  const minutos = itens.reduce((t, x) => t + x.minutos, 0);
  const valorCent = Math.round((minutos / 60) * horaCent);
  const mensalCent = plano?.mensal ? Math.round(plano.mensal * 100) : null;
  const custoPeriodoCent = mensalCent ? Math.round(mensalCent * dias / 30) : null;
  const serie = [];
  for (let t = ini + DIA; t <= fim; t += DIA) { const d = diaBR(t); serie.push({ dia: d, n: porDia.get(d) || 0 }); }
  return {
    dias, de, ate, fontes,
    comprovado: { itens, acoes: itens.reduce((t, x) => t + x.n, 0), mensagens_denia: n.mensagens, mensagens_equipe: equipe,
      fatia_denia: n.mensagens + equipe ? Math.round((n.mensagens / (n.mensagens + equipe)) * 1000) / 10 : null },
    estimativa: { minutos, horas: Math.round((minutos / 60) * 10) / 10, hora_cent: horaCent, valor_cent: valorCent, hora_informada: Number(conf.hora_cent) > 0,
      plano: plano ? { nome: plano.nome, mensal_cent: mensalCent, custo_periodo_cent: custoPeriodoCent } : null,
      retorno: custoPeriodoCent ? Math.round((valorCent / custoPeriodoCent) * 10) / 10 : null },
    premissas: Object.fromEntries(Object.entries(PREMISSAS).map(([k, p]) => [k, { rotulo: p.rotulo, explica: p.explica, min: min[k], padrao: p.min }])),
    serie
  };
}

export async function salvarConfigImpacto(env, orgId, corpo) {
  const hora = Math.round(Number(String(corpo.hora ?? "").replace(/\./g, "").replace(",", ".")) * 100);
  if (!(hora >= 100 && hora <= 100000000)) return { erro: "Informe o custo da hora (por exemplo, 25,00)." };
  const minutos = {};
  for (const k of Object.keys(PREMISSAS)) { const v = Number(String(corpo.minutos?.[k] ?? "").replace(",", ".")); if (v > 0 && v <= 600) minutos[k] = Math.round(v * 10) / 10; }
  await env.DB.prepare("INSERT OR REPLACE INTO plt_meta(chave,valor) VALUES(?,?)").bind(`impacto_${orgId}`, JSON.stringify({ hora_cent: hora, minutos })).run();
  return { ok: true };
}
