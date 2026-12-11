// Ajuste único (dez/2026): deixa o cadastro do Shopping Infomix na DENIA igual ao da Central Administrativa
// (PDF "Cadastro de contas fixas e recebimentos", 11/12/2026), a pedido do fundador. Só cadastro: não marca nada
// como pago nem desfaz pagamento. Antes de mexer, guarda tudo o que muda em plt_meta (ajuste_infomix_202612_backup)
// e registra o resumo no Histórico da empresa. Roda uma vez só.
import { garantirAdmin, gerarCobrancas, descontosDoMes, valorComDesconto } from "./administracao.js";
import { garantirFinanceiro, gerarRecorrentes } from "./financeiro.js";

const CHAVE = "ajuste_infomix_202612";
const A_PARTIR = "2026-12"; // cobranças e contas em aberto deste mês em diante são acertadas; o passado fica como está
const n0 = v => String(v ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const chaveTxt = v => n0(v).replace(/[^a-z0-9]+/g, "");
const c = reais => Math.round(reais * 100);

// Lojistas: unidade, nome, responsável, dia, aluguel; isenções (meses) e descontos (tipo, valor, de, até).
export const LOJISTAS = [
  { unidade: "Sala 01 e 02", nome: "OFICINA IMPRESSORA", resp: "THIAGO LIMA", dia: 5, aluguel: 3553.60 },
  { unidade: "Sala 12 e 13", nome: "OFICINA ELETRO", resp: "SOUZA", dia: 5, aluguel: 3900 },
  { unidade: "Stand 11", nome: "ld informatica", resp: "leandro oliveira", dia: 5, aluguel: 2325.90 },
  { unidade: "Stand 16 e 18", nome: "OFICINA NOTEBOOK", resp: "THIAGO LIMA", dia: 5, aluguel: 4000 },
  { unidade: "Stand B/D", nome: "B/D", resp: "Alessandra Cavalcante Pinto", dia: 10, aluguel: 6437 },
  { unidade: "Stand 20", nome: "LIMPEZA ZONA SUL", resp: "MIRELLA", dia: 10, aluguel: 2500, isento: ["2026-08", "2026-09", "2026-10", "2026-11", "2026-12", "2027-01"] },
  { unidade: "Stand 13 E 15", nome: "MARCENARIA BOTAFOGO / REFORMA ZS", resp: "ALESSANDRO", dia: 10, aluguel: 5000, isento: ["2026-10"] },
  { unidade: "Stand 07", nome: "RONNY TECH", resp: "RONNY", dia: 10, aluguel: 2932 },
  { unidade: "Stand 10", nome: "RK ELETRONICA", resp: "ROZANA / SOUZA / KARYNA", dia: 10, aluguel: 2629 },
  { unidade: "Stand 06", nome: "HOSPTECH", resp: "CLAUDIO STILPEN", dia: 10, aluguel: 3234.83 },
  { unidade: "Stand 08", nome: "CONSERTA ELETRO", resp: "ROZANA / SOUZA / KARYNA", dia: 10, aluguel: 2932 },
  { unidade: "Sala 09", nome: "Nitro tech service", resp: "Lucas Gonzaga", dia: 15, aluguel: 2500 },
  { unidade: "Sala 08", nome: "RONNY SMARTWATCH", resp: "RONNY", dia: 15, aluguel: 2500, isento: ["2026-08"], descontos: [{ tipo: "VALOR", valor: c(810), de: "2026-09", ate: "2026-11" }] },
  { unidade: "Stand A e C", nome: "LOJA DA INFORMÁTICA/CELULAR", resp: "THIAGO LIMA", dia: 15, aluguel: 7000 },
  { unidade: "Stand 24, 26 e 28", nome: "LANCHONETE", resp: "AMANDA E PRISCILA", dia: 15, aluguel: 3900, isento: ["2026-10"], descontos: [{ tipo: "VALOR", valor: c(1000), de: "2026-11", ate: "2027-01" }] },
  { unidade: "Stand 14", nome: "CONSERTA PRO", resp: "CARLOS", dia: 15, aluguel: 2500, isento: ["2026-10"] },
  { unidade: "Stand 02", nome: "INFONERD", resp: "RONNY", dia: 15, aluguel: 3874.77, infonerd: true },
  { unidade: "Stand 09", nome: "CONSERTA INFO", resp: "THIAGO LIMA", dia: 15, aluguel: 2629, descontos: [{ tipo: "PCT", valor: 50, de: "2026-10", ate: "2027-07" }] },
  { unidade: "Stand 04", nome: "CONSERTA CELULAR", resp: "THIAGO LIMA", dia: 15, aluguel: 3644.54, descontos: [{ tipo: "PCT", valor: 50, de: "2026-10", ate: "2027-07" }] },
  { unidade: "Sala 03 e 04", nome: "REI DAS IMPRESSORAS", resp: "LUCIANO", dia: 25, aluguel: 3400 },
  // Novo (pedido do fundador): o Mateus passou a pagar uma vez por mês, R$ 4.200 no dia 15 (antes, R$ 1.050 por semana).
  { unidade: "Sala 06 e 07", nome: "BARBEARIA BOTAFOGO", resp: "MATEUS", dia: 15, aluguel: 4200 },
  { unidade: "Stand 31, 32 ,33, 34 e 35", nome: "LAN HOUSE / INFOCYBER", resp: "RAFAEL", semanal: true, aluguel: 1750 },
];

// Contas fixas a pagar (todas mensais, menos o material de limpeza, trimestral). `chave` reconhece a conta já cadastrada.
export const CONTAS = [
  { dia: 1, desc: "Material de limpeza", contato: "", valor: 400.88, freq: "trimestral", inicio: "2026-10", chave: /material de limpeza/ },
  { dia: 5, desc: "Limpeza do prédio", contato: "Wilson", valor: 1600, chave: /limpeza/ },
  { dia: 6, desc: "Salário dos funcionários", contato: "Mirella / funcionários", valor: 1416.70, chave: /salario/ },
  { dia: 8, desc: "Internet/telefone (2 linhas)", contato: "Vivo – débito automático", valor: 200.14, chave: /vivo|2 linhas/ },
  { dia: 10, desc: "Gás", contato: "Naturgy", valor: 393.64, chave: /\bgas\b|naturgy/ },
  { dia: 10, desc: "Internet/telefone", contato: "Claro – débito automático", valor: 122.74, chave: /claro/ },
  { dia: 10, desc: "Marketing", contato: "Fazenda Digital", valor: 2500, chave: /marketing|fazenda digital/ },
  { dia: 10, desc: "Água", contato: "Águas do Rio", valor: 2070, chave: /\bagua\b|aguas do rio/ },
  { dia: 15, desc: "Segurança", contato: "Wilson", valor: 990, chave: /seguranca|vigilan/ },
  { dia: 30, desc: "Segurança", contato: "Wilson", valor: 990, chave: /seguranca|vigilan/ },
  { dia: 18, desc: "Contabilidade", contato: "Contadora Suely", valor: 300, chave: /contab|honorario/ },
  { dia: 18, desc: "DARF", contato: "Receita Federal", valor: 301.41, chave: /darf/ },
  { dia: 18, desc: "FGTS", contato: "Caixa", valor: 131.04, chave: /fgts/ },
  { dia: 18, desc: "Guia DAS (Simples Nacional)", contato: "Receita Federal (via Suely)", valor: 1132.79, chave: /\bdas\b|simples/ },
  { dia: 26, desc: "Vale-alimentação", contato: "Mirella", valor: 490, chave: /vale.?alimenta|\bva\b/ },
  { dia: 27, desc: "Luz", contato: "Light", valor: 4017.27, chave: /\bluz\b|light|energia/ },
  { dia: 28, desc: "Aluguel do imóvel", contato: "INFO (proprietário)", valor: 30000, chave: /aluguel/ },
];
// Novo (pedido do fundador): o Ronny deve 2 meses do aluguel do dia 15 (Infonerd, out e nov/2026) e paga R$ 500 por
// semana até quitar, mantendo o aluguel normal do dia 15.
export const ACORDO = { meses: ["2026-10", "2026-11"], parcela: c(500), primeira: "2026-12-18" };

const somarDiasTxt = (d, n) => new Date(Date.parse(d + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const ultimoDiaMes = m => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate();

export async function ajusteInfomix(env, agoraMs = Date.now(), { forcarOrg = null } = {}) {
  const feito = await env.DB.prepare("SELECT valor FROM plt_meta WHERE chave=?").bind(CHAVE).first().catch(() => null);
  if (feito) return { ja: true };
  await garantirAdmin(env); await garantirFinanceiro(env);
  // Qual empresa: a do Infomix com mais lojistas iguais aos da lista.
  const orgs = forcarOrg ? [{ id: forcarOrg }] : ((await env.DB.prepare("SELECT id, nome FROM plt_organizacoes WHERE lower(nome) LIKE '%infomix%'").all()).results || []);
  let org = null, melhor = 0;
  for (const o of orgs) {
    const ls = (await env.DB.prepare("SELECT nome, unidade FROM adm_locatarios WHERE org_id=?").bind(o.id).all()).results || [];
    const nomes = new Set(ls.map(l => chaveTxt(l.nome))), unid = new Set(ls.map(l => chaveTxt(l.unidade)));
    const pts = LOJISTAS.filter(x => nomes.has(chaveTxt(x.nome)) || unid.has(chaveTxt(x.unidade))).length;
    if (pts > melhor) { melhor = pts; org = o.id; }
  }
  if (!org || (!forcarOrg && melhor < 6)) return { erro: "empresa do Infomix não encontrada" };

  const backup = { locatarios: [], recorrentes: [], lancamentos_apagados: [], lancamentos_alterados: [], descontos: [], isencoes: [] };
  const log = [];
  const run = (sql, ...b) => env.DB.prepare(sql).bind(...b).run();
  const all = async (sql, ...b) => (await env.DB.prepare(sql).bind(...b).all()).results || [];
  const apagarLanc = async (rows, motivo) => {
    for (const r of rows) { backup.lancamentos_apagados.push(r); await run("DELETE FROM fin_lanc WHERE id=?", r.id); }
    if (rows.length && motivo) log.push(`${motivo}: ${rows.length} lançamento(s) em aberto removido(s)`);
  };
  const mudarLanc = async (r, campos) => {
    backup.lancamentos_alterados.push(r);
    const ks = Object.keys(campos);
    await run(`UPDATE fin_lanc SET ${ks.map(k => k + "=?").join(",")}, atualizado_ms=? WHERE id=?`, ...ks.map(k => campos[k]), agoraMs, r.id);
  };

  // 1) Lojistas
  const existentes = await all("SELECT * FROM adm_locatarios WHERE org_id=?", org);
  backup.locatarios = existentes;
  const usados = new Set(), mapa = new Map();
  const achar = x => {
    const ok = l => !usados.has(l.id);
    const porUni = l => chaveTxt(l.unidade) === chaveTxt(x.unidade), porNome = l => chaveTxt(l.nome) === chaveTxt(x.nome);
    return existentes.find(l => ok(l) && l.ativo && porUni(l) && porNome(l)) || existentes.find(l => ok(l) && l.ativo && porNome(l)) || existentes.find(l => ok(l) && l.ativo && porUni(l))
      || existentes.find(l => ok(l) && porNome(l)) || existentes.find(l => ok(l) && porUni(l));
  };
  for (const x of LOJISTAS) {
    const alvo = { aluguel_cent: c(x.aluguel), dia_venc: x.dia || 5, periodicidade: x.semanal ? "semanal" : "mensal" };
    let l = achar(x);
    if (l) {
      usados.add(l.id);
      const antes = `${(l.aluguel_cent / 100).toFixed(2)} ${l.periodicidade || "mensal"} dia ${l.dia_venc}${l.ativo ? "" : " (estava encerrado)"}`;
      await run("UPDATE adm_locatarios SET aluguel_cent=?, dia_venc=?, periodicidade=?, ativo=1, responsavel=COALESCE(NULLIF(responsavel,''),?) WHERE id=?", alvo.aluguel_cent, x.semanal ? l.dia_venc : alvo.dia_venc, alvo.periodicidade, x.resp, l.id);
      const depois = `${x.aluguel.toFixed(2)} ${alvo.periodicidade}${x.semanal ? "" : " dia " + alvo.dia_venc}`;
      if (antes !== depois) log.push(`Lojista ${l.nome} (${l.unidade || x.unidade}): ${antes} → ${depois}`);
      l = { ...l, ...alvo, ativo: 1 };
    } else {
      const r = await env.DB.prepare("INSERT INTO adm_locatarios(org_id,nome,unidade,responsavel,aluguel_cent,dia_venc,multa_pct,juros_pct,ativo,criado_ms,periodicidade,dia_semana) VALUES(?,?,?,?,?,?,10,1,1,?,?,1) RETURNING *")
        .bind(org, x.nome, x.unidade, x.resp, alvo.aluguel_cent, alvo.dia_venc, agoraMs, alvo.periodicidade).first();
      l = r; usados.add(l.id);
      log.push(`Lojista cadastrado: ${x.nome} (${x.unidade}), ${x.aluguel.toFixed(2)}${x.semanal ? " por semana" : " dia " + alvo.dia_venc}`);
    }
    mapa.set(x, l);
    // Isenções e descontos exatamente como na Central.
    for (const m of x.isento || []) { const r = await run("INSERT OR IGNORE INTO adm_isencoes(org_id,locatario_id,mes,motivo,por,ms) VALUES(?,?,?,?,?,?)", org, l.id, m, "Conforme a Central Administrativa", "Ajuste dez/2026", agoraMs); if (r.meta?.changes) backup.isencoes.push({ locatario_id: l.id, mes: m }); }
    const dAntes = await all("SELECT * FROM adm_descontos WHERE org_id=? AND locatario_id=?", org, l.id);
    const igual = JSON.stringify(dAntes.map(d => [d.tipo, d.valor, d.de_mes, d.ate_mes])) === JSON.stringify((x.descontos || []).map(d => [d.tipo, d.valor, d.de, d.ate]));
    if (!igual) {
      backup.descontos.push(...dAntes);
      await run("DELETE FROM adm_descontos WHERE org_id=? AND locatario_id=?", org, l.id);
      for (const d of x.descontos || []) await run("INSERT INTO adm_descontos(org_id,locatario_id,tipo,valor,de_mes,ate_mes,motivo,por,ms) VALUES(?,?,?,?,?,?,?,?,?)", org, l.id, d.tipo, d.valor, d.de, d.ate, "Conforme a Central Administrativa", "Ajuste dez/2026", agoraMs);
      if ((x.descontos || []).length) log.push(`Desconto de ${x.nome}: ${(x.descontos).map(d => `${d.tipo === "PCT" ? d.valor + "%" : "R$ " + (d.valor / 100).toFixed(2)} de ${d.de} a ${d.ate}`).join("; ")}`);
    }
  }
  // Ativos que não estão na Central (duplicados ou que saíram): encerrados (dá para reativar) e sem cobranças futuras.
  for (const l of existentes.filter(l => l.ativo && !usados.has(l.id))) {
    await run("UPDATE adm_locatarios SET ativo=0 WHERE id=?", l.id);
    await apagarLanc(await all("SELECT * FROM fin_lanc WHERE org_id=? AND locatario_id=? AND pago=0 AND competencia>=? AND origem IN ('aluguel','central')", org, l.id, A_PARTIR), null);
    log.push(`Lojista encerrado (não está na Central ou estava duplicado): ${l.nome}${l.unidade ? " (" + l.unidade + ")" : ""}`);
  }
  // Cobranças em aberto de dez/2026 em diante: uma por mês (ou por semana), com o valor certo; mês isento, nenhuma.
  const mesesFuturos = []; for (let m = A_PARTIR, i = 0; i < 14; i++) { mesesFuturos.push(m); const y = +m.slice(0, 4), mm = +m.slice(5, 7); m = mm === 12 ? `${y + 1}-01` : `${y}-${String(mm + 1).padStart(2, "0")}`; }
  for (const [x, l] of mapa) {
    const abertas = await all("SELECT * FROM fin_lanc WHERE org_id=? AND locatario_id=? AND pago=0 AND origem IN ('aluguel','central') AND COALESCE(competencia, substr(data,1,7))>=?", org, l.id, A_PARTIR);
    const isentos = new Set((await all("SELECT mes FROM adm_isencoes WHERE org_id=? AND locatario_id=?", org, l.id)).map(r => r.mes));
    const grupos = new Map();
    for (const a of abertas) {
      const mes = a.competencia || a.data.slice(0, 7);
      // Mensal: uma por mês. Semanal: uma por data. Quem mudou de semanal para mensal (Mateus): as semanais futuras saem.
      const k = x.semanal ? a.data : mes;
      if (!grupos.has(k)) grupos.set(k, []);
      grupos.get(k).push(a);
    }
    let removidas = 0, acertadas = 0;
    for (const [k, gs] of grupos) {
      const mes = k.slice(0, 7);
      if (isentos.has(mes)) { await apagarLanc(gs, null); removidas += gs.length; continue; }
      const semanalAntiga = !x.semanal && gs.every(g => /semanal/i.test(g.descricao) || /^alug:\d+:\d{4}-\d{2}-\d{2}$/.test(g.chave_externa || ""));
      if (semanalAntiga) { await apagarLanc(gs, null); removidas += gs.length; continue; }
      const chaveCerta = x.semanal ? `alug:${l.id}:${k}` : `alug:${l.id}:${mes}`;
      gs.sort((a, b) => (b.chave_externa === chaveCerta) - (a.chave_externa === chaveCerta) || (b.origem === "aluguel") - (a.origem === "aluguel") || a.id - b.id);
      const [fica, ...resto] = gs;
      if (resto.length) { await apagarLanc(resto, null); removidas += resto.length; }
      const total = valorComDesconto((l.aluguel_cent || 0) + (l.condominio_cent || 0) + (l.outras_cent || 0), l, (await descontosDoMes(env, org, mes)).get(l.id));
      const data = x.semanal ? fica.data : `${mes}-${String(Math.min(l.dia_venc, ultimoDiaMes(mes))).padStart(2, "0")}`;
      const campos = {};
      if (fica.valor_cent !== total) campos.valor_cent = total;
      if (fica.data !== data) campos.data = data;
      if (fica.chave_externa !== chaveCerta && !(await env.DB.prepare("SELECT 1 FROM fin_lanc WHERE org_id=? AND chave_externa=?").bind(org, chaveCerta).first())) { campos.chave_externa = chaveCerta; campos.origem = "aluguel"; campos.competencia = mes; }
      if (Object.keys(campos).length) { await mudarLanc(fica, campos); acertadas++; }
    }
    if (removidas || acertadas) log.push(`${l.nome}: ${acertadas} cobrança(s) futura(s) acertada(s)${removidas ? `, ${removidas} duplicada(s)/isenta(s)/semanal(is) antiga(s) removida(s)` : ""}`);
  }

  // 2) Acordo do Ronny (Infonerd): os 2 aluguéis atrasados viram parcelas semanais de R$ 500.
  const infonerd = [...mapa].find(([x]) => x.infonerd)?.[1];
  if (infonerd) {
    const atrasadas = await all(`SELECT * FROM fin_lanc WHERE org_id=? AND locatario_id=? AND pago=0 AND origem IN ('aluguel','central') AND COALESCE(competencia, substr(data,1,7)) IN (${ACORDO.meses.map(() => "?").join(",")})`, org, infonerd.id, ...ACORDO.meses);
    const divida = c(3874.77) * ACORDO.meses.length;
    await apagarLanc(atrasadas, "Infonerd out e nov/2026 (viraram o acordo semanal do Ronny)");
    const nParc = Math.ceil(divida / ACORDO.parcela);
    for (let i = 0; i < nParc; i++) {
      const valor = i === nParc - 1 ? divida - ACORDO.parcela * (nParc - 1) : ACORDO.parcela, data = somarDiasTxt(ACORDO.primeira, 7 * i);
      await run(`INSERT OR IGNORE INTO fin_lanc(org_id,tipo,descricao,valor_cent,categoria,data,pago,contato,locatario_id,competencia,origem,chave_externa,obs,criado_por,criado_ms,atualizado_ms)
        VALUES(?,'ENTRADA',?,?,'Aluguéis recebidos',?,0,?,?,?,'acordo',?,?,'Ajuste dez/2026',?,?)`,
        org, `Acordo Ronny — aluguéis atrasados Infonerd (out e nov/2026) — parcela ${i + 1}/${nParc}`, valor, data, infonerd.nome, infonerd.id, data.slice(0, 7), `acordo:infonerd:202612:${i + 1}`,
        `Dívida de ${(divida / 100).toFixed(2)} (2 aluguéis de 3.874,77) paga em ${nParc} semanas de 500,00. O aluguel do dia 15 continua normal.`, agoraMs, agoraMs);
    }
    log.push(`Acordo do Ronny: dívida de R$ ${(divida / 100).toFixed(2)} em ${nParc} parcelas semanais (R$ 500,00, a última R$ ${((divida - ACORDO.parcela * (nParc - 1)) / 100).toFixed(2)}), de ${ACORDO.primeira.split("-").reverse().join("/")} a ${somarDiasTxt(ACORDO.primeira, 7 * (nParc - 1)).split("-").reverse().join("/")}`);
  }

  // 3) Contas fixas a pagar
  const recs = await all("SELECT * FROM fin_recorrente WHERE org_id=? AND tipo='SAIDA'", org);
  backup.recorrentes = recs;
  const usadosR = new Set();
  for (const x of CONTAS) {
    const cand = recs.filter(r => !usadosR.has(r.id) && (x.chave.test(n0(r.descricao)) || (!CONTAS.some(y => y !== x && y.chave.test(n0(r.descricao))) && x.chave.test(n0(r.contato)))))
      .filter(r => x.chave.source !== "limpeza" || !/material/.test(n0(r.descricao)))
      .sort((a, b) => (b.ativo - a.ativo) || Math.abs(a.dia - x.dia) - Math.abs(b.dia - x.dia) || a.id - b.id);
    let r = cand[0];
    const valor = c(x.valor), freq = x.freq || "mensal";
    if (r) {
      usadosR.add(r.id);
      const mudou = r.valor_cent !== valor || r.dia !== x.dia || !r.ativo || (r.freq || "mensal") !== freq;
      await run("UPDATE fin_recorrente SET descricao=?, valor_cent=?, dia=?, ativo=1, freq=?, contato=?, ate_mes=NULL, inicio_mes=COALESCE(?, inicio_mes), ultimo_mes=CASE WHEN ultimo_mes IS NULL OR ultimo_mes < '2026-11' THEN '2026-11' ELSE ultimo_mes END WHERE id=?", x.desc, valor, x.dia, freq, x.contato || r.contato || null, x.inicio || null, r.id);
      if (mudou) log.push(`Conta fixa ${x.desc} (${x.contato || "—"}): ${(r.valor_cent / 100).toFixed(2)} dia ${r.dia}${r.ativo ? "" : " (pausada)"} → ${x.valor.toFixed(2)} dia ${x.dia}${freq !== "mensal" ? " " + freq : ""}`);
    } else {
      r = await env.DB.prepare("INSERT INTO fin_recorrente(org_id,tipo,descricao,valor_cent,categoria,dia,ativo,ultimo_mes,criado_ms,freq,inicio_mes,contato) VALUES(?,'SAIDA',?,?,?,?,1,?,?,?,?,?) RETURNING *")
        .bind(org, x.desc, valor, null, x.dia, "2026-11", agoraMs, freq, x.inicio || A_PARTIR, x.contato || null).first();
      usadosR.add(r.id);
      log.push(`Conta fixa cadastrada: ${x.desc} (${x.contato || "—"}), ${x.valor.toFixed(2)} dia ${x.dia}${freq !== "mensal" ? " " + freq : ""}`);
    }
    // Em aberto deste mês em diante: uma por mês, com o valor e o dia certos.
    const abertas = await all("SELECT * FROM fin_lanc WHERE org_id=? AND recorrente_id=? AND pago=0 AND data>=?", org, r.id, A_PARTIR + "-01");
    const porMes = new Map(); for (const a of abertas) { const m = a.data.slice(0, 7); if (!porMes.has(m)) porMes.set(m, []); porMes.get(m).push(a); }
    for (const [m, gs] of porMes) {
      gs.sort((a, b) => a.id - b.id);
      const [fica, ...resto] = gs; if (resto.length) await apagarLanc(resto, null);
      const data = `${m}-${String(Math.min(x.dia, ultimoDiaMes(m))).padStart(2, "0")}`;
      if (fica.valor_cent !== valor || fica.data !== data) await mudarLanc(fica, { valor_cent: valor, data });
    }
  }
  for (const r of recs.filter(r => r.ativo && !usadosR.has(r.id))) {
    await run("UPDATE fin_recorrente SET ativo=0 WHERE id=?", r.id);
    await apagarLanc(await all("SELECT * FROM fin_lanc WHERE org_id=? AND recorrente_id=? AND pago=0 AND data>=?", org, r.id, A_PARTIR + "-01"), null);
    log.push(`Conta fixa pausada (não está na Central ou estava duplicada): ${r.descricao} ${(r.valor_cent / 100).toFixed(2)} dia ${r.dia}`);
  }

  // 4) 15% Lojas Thiago: já terminou (pedido do fundador, 11/12/2026) — ver encerrar15Thiago.
  await encerrar15Thiago(env, org, agoraMs, backup, log, apagarLanc);

  // 5) Cria o que faltar de dezembro (cobranças e contas) com o cadastro novo.
  await gerarCobrancas(env, org, A_PARTIR, agoraMs).catch(() => 0);
  await gerarRecorrentes(env, org, A_PARTIR, agoraMs).catch(() => 0);

  const resumo = { org, feito_ms: agoraMs, mudancas: log };
  await run("INSERT OR REPLACE INTO plt_meta(chave,valor) VALUES(?,?)", CHAVE + "_backup", JSON.stringify(backup));
  await run("INSERT OR REPLACE INTO plt_meta(chave,valor) VALUES(?,?)", CHAVE, JSON.stringify(resumo));
  await run("INSERT INTO adm_historico(org_id,tipo,item_id,acao,titulo,detalhe,por,por_id,canal,ms) VALUES(?,?,?,?,?,?,?,?,?,?)",
    org, "FINANCEIRO", null, "AJUSTE", "Cadastro acertado com a Central Administrativa (11/12/2026)", log.join("\n").slice(0, 20000), "DENIA", null, "sistema", agoraMs).catch(() => { });
  return resumo;
}

// O 15% das lojas do Thiago terminou: a conta fixa de entrada é pausada e o que estava em aberto de dez/2026 em diante sai.
async function encerrar15Thiago(env, org, agoraMs, backup, log, apagarLanc) {
  const ents = (await env.DB.prepare("SELECT * FROM fin_recorrente WHERE org_id=? AND tipo='ENTRADA'").bind(org).all()).results || [];
  const t15 = ents.filter(r => /15 ?%|lojas thiago/.test(n0(r.descricao)));
  backup.recorrentes.push(...t15);
  for (const r of t15) {
    if (r.ativo) { await env.DB.prepare("UPDATE fin_recorrente SET ativo=0 WHERE id=?").bind(r.id).run(); log.push(`Encerrado (já terminou): ${r.descricao}`); }
    await apagarLanc((await env.DB.prepare("SELECT * FROM fin_lanc WHERE org_id=? AND recorrente_id=? AND pago=0 AND data>=?").bind(org, r.id, A_PARTIR + "-01").all()).results || [], `${r.descricao}`);
  }
  // Avulsos trazidos da Central com o mesmo nome.
  await apagarLanc((await env.DB.prepare("SELECT * FROM fin_lanc WHERE org_id=? AND tipo='ENTRADA' AND pago=0 AND data>=? AND recorrente_id IS NULL AND (lower(descricao) LIKE '%15%%' AND lower(descricao) LIKE '%thiago%')").bind(org, A_PARTIR + "-01").all()).results || [], "15% Lojas Thiago (avulsos)");
}
// Para quando o ajuste principal já rodou antes desta correção: roda uma vez, na mesma empresa.
export async function ajusteInfomix15(env, agoraMs = Date.now()) {
  const K = "ajuste_infomix_202612_15thiago";
  if (await env.DB.prepare("SELECT 1 FROM plt_meta WHERE chave=?").bind(K).first().catch(() => null)) return { ja: true };
  const principal = await env.DB.prepare("SELECT valor FROM plt_meta WHERE chave=?").bind(CHAVE).first().catch(() => null);
  if (!principal) return { esperando: true }; // o principal ainda não rodou (e ele já encerra o 15%)
  const org = JSON.parse(principal.valor).org;
  const backup = { recorrentes: [], lancamentos_apagados: [] }, log = [];
  const apagarLanc = async (rows, motivo) => {
    for (const r of rows) { backup.lancamentos_apagados.push(r); await env.DB.prepare("DELETE FROM fin_lanc WHERE id=?").bind(r.id).run(); }
    if (rows.length && motivo) log.push(`${motivo}: ${rows.length} lançamento(s) em aberto removido(s)`);
  };
  await encerrar15Thiago(env, org, agoraMs, backup, log, apagarLanc);
  await env.DB.prepare("INSERT OR REPLACE INTO plt_meta(chave,valor) VALUES(?,?)").bind(K, JSON.stringify({ org, feito_ms: agoraMs, mudancas: log, backup })).run();
  await env.DB.prepare("INSERT INTO adm_historico(org_id,tipo,item_id,acao,titulo,detalhe,por,por_id,canal,ms) VALUES(?,?,?,?,?,?,?,?,?,?)")
    .bind(org, "FINANCEIRO", null, "AJUSTE", "15% Lojas Thiago encerrado (já terminou)", log.join("\n") || "Nada em aberto para remover.", "DENIA", null, "sistema", agoraMs).run().catch(() => { });
  return { org, mudancas: log };
}
