// DENIA Platform — Administração financeira da empresa (entradas, saídas, contas a pagar e a receber).
// Valores guardados em centavos (inteiros): nada de arredondamento de ponto flutuante nos totais.
// Extrato do banco: importa OFX (padrão dos bancos brasileiros) e CSV, sem repetir o que já entrou.
// Relatório do mês em PDF com gráficos e, se a empresa quiser, por e-mail no dia 1.
import { gerarPdf } from "./pdf.js";
import { gerarXlsx as gerarXlsxF } from "./planilha.js";

export const DDL_FINANCEIRO = [
  `CREATE TABLE IF NOT EXISTS fin_lanc (id INTEGER PRIMARY KEY AUTOINCREMENT, org_id INTEGER NOT NULL, tipo TEXT NOT NULL, descricao TEXT NOT NULL,
    valor_cent INTEGER NOT NULL, categoria TEXT, data TEXT NOT NULL, pago INTEGER NOT NULL DEFAULT 0, pago_em TEXT, forma TEXT, contato TEXT,
    obs TEXT, recorrente_id INTEGER, origem TEXT, chave_externa TEXT, criado_por TEXT, criado_ms INTEGER, atualizado_ms INTEGER)`,
  "CREATE INDEX IF NOT EXISTS fin_lanc_org_data ON fin_lanc(org_id, data)",
  "CREATE UNIQUE INDEX IF NOT EXISTS fin_lanc_externa ON fin_lanc(org_id, chave_externa)",
  `CREATE TABLE IF NOT EXISTS fin_recorrente (id INTEGER PRIMARY KEY AUTOINCREMENT, org_id INTEGER NOT NULL, tipo TEXT NOT NULL, descricao TEXT NOT NULL,
    valor_cent INTEGER NOT NULL, categoria TEXT, dia INTEGER NOT NULL DEFAULT 5, ativo INTEGER NOT NULL DEFAULT 1, ultimo_mes TEXT, criado_ms INTEGER)`,
  `CREATE TABLE IF NOT EXISTS fin_config (org_id INTEGER PRIMARY KEY, email_mensal INTEGER NOT NULL DEFAULT 1, emails TEXT, moeda TEXT DEFAULT 'BRL',
    ultimo_envio TEXT, atualizado_ms INTEGER)`
];

export const CATEGORIAS = {
  ENTRADA: ["Vendas e serviços", "Locação / diárias", "Aluguéis recebidos", "Comissões", "Outras receitas"],
  SAIDA: ["Fornecedores e peças", "Salários e comissões", "Aluguel e condomínio", "Água, luz, internet e telefone", "Impostos e taxas",
    "Marketing e anúncios", "Sistemas e assinaturas", "Transporte e combustível", "Manutenção", "Tarifas bancárias", "Retirada dos sócios", "Transferências", "Outras despesas"]
};
// Categorias por perfil de administração (Administração → Ajustes): somam-se às padrão.
export const CATEGORIAS_PERFIL = {
  comercial: { ENTRADA: ["Aluguéis recebidos", "Condomínio recebido", "Multas e juros recebidos", "Outras receitas"],
    SAIDA: ["Funcionários: salários", "Funcionários: encargos (INSS / FGTS)", "Energia", "Água e esgoto", "Internet e telefone", "Limpeza e material de limpeza", "Segurança e portaria", "Manutenção", "IPTU", "Impostos e taxas", "Contabilidade", "Seguro do prédio", "Tarifas bancárias", "Retirada dos sócios", "Transferências", "Outras despesas"] },
  pessoal: { ENTRADA: ["Aluguéis recebidos", "Salário e pró-labore", "Outras receitas"],
    SAIDA: ["Condomínio", "IPTU", "Energia", "Água", "Internet e telefone", "Escola e educação", "Saúde e plano", "Pensão", "Cartão de crédito", "Empréstimo e financiamento", "Funcionários domésticos", "Veículo", "Manutenção de imóvel", "Advogado e custas", "Seguro", "Despesas pessoais", "Outras despesas"] },
  temporada: { ENTRADA: ["Locação / diárias", "Taxa de limpeza", "Taxa de administração", "Outras receitas"],
    SAIDA: ["Limpeza e faxina", "Lavanderia", "Enxoval e reposição", "Manutenção", "Condomínio", "Energia", "Água", "Internet e TV", "Taxas das plataformas", "Repasse ao proprietário", "Impostos e taxas", "Outras despesas"] },
  mei: { ENTRADA: ["Serviços prestados", "Outras receitas"], SAIDA: ["DAS do MEI", "Contador", "Celular e internet", "Transporte", "Material de trabalho", "Cursos", "Outras despesas"] }
};
const FORMAS = ["Pix", "Dinheiro", "Cartão de crédito", "Cartão de débito", "Boleto", "Transferência", "Débito automático", "Cheque", "Outro"];
const MOEDAS = { BRL: "pt-BR", USD: "en-US", EUR: "de-DE", GBP: "en-GB", ARS: "es-AR", CLP: "es-CL", MXN: "es-MX", COP: "es-CO", PEN: "es-PE", UYU: "es-UY", PYG: "es-PY" };

// Pagamento em mais de uma forma (parte Pix, parte dinheiro…), categorias da empresa, mês fechado, orçamento e histórico.
const DDL_FIN_EXTRA = [
  "CREATE TABLE IF NOT EXISTS fin_partes (id INTEGER PRIMARY KEY AUTOINCREMENT, org_id INTEGER NOT NULL, lanc_id INTEGER NOT NULL, forma TEXT, valor_cent INTEGER NOT NULL, conta_id INTEGER)",
  "CREATE INDEX IF NOT EXISTS fin_partes_lanc ON fin_partes(org_id, lanc_id)",
  "CREATE TABLE IF NOT EXISTS fin_categorias (org_id INTEGER NOT NULL, tipo TEXT NOT NULL, nome TEXT NOT NULL, oculta INTEGER NOT NULL DEFAULT 0, criado_ms INTEGER, PRIMARY KEY (org_id, tipo, nome))",
  "CREATE TABLE IF NOT EXISTS fin_fechamento (org_id INTEGER NOT NULL, mes TEXT NOT NULL, fechado INTEGER NOT NULL DEFAULT 1, obs TEXT, por TEXT, ms INTEGER, PRIMARY KEY (org_id, mes))",
  "CREATE TABLE IF NOT EXISTS fin_orcamento (org_id INTEGER NOT NULL, tipo TEXT NOT NULL, categoria TEXT NOT NULL, valor_cent INTEGER NOT NULL, PRIMARY KEY (org_id, tipo, categoria))",
  "CREATE TABLE IF NOT EXISTS fin_log (id INTEGER PRIMARY KEY AUTOINCREMENT, org_id INTEGER NOT NULL, lanc_id INTEGER, acao TEXT NOT NULL, detalhe TEXT, por TEXT, ms INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS fin_log_org ON fin_log(org_id, ms)",
  "CREATE INDEX IF NOT EXISTS fin_lanc_pago ON fin_lanc(org_id, pago_em)",
  // Comprovantes e notas anexados ao lançamento (até 3 MB cada).
  "CREATE TABLE IF NOT EXISTS fin_anexos (id INTEGER PRIMARY KEY AUTOINCREMENT, org_id INTEGER NOT NULL, lanc_id INTEGER NOT NULL, nome TEXT, tipo TEXT NOT NULL, tamanho INTEGER, dados TEXT NOT NULL, por TEXT, ms INTEGER)",
  "CREATE INDEX IF NOT EXISTS fin_anexos_lanc ON fin_anexos(org_id, lanc_id)",
  // Grupo de cada categoria na DRE (a empresa ou o contador ajusta; sem ajuste, vale a sugestão automática).
  "CREATE TABLE IF NOT EXISTS fin_dre_grupos (org_id INTEGER NOT NULL, tipo TEXT NOT NULL, categoria TEXT NOT NULL, grupo TEXT NOT NULL, PRIMARY KEY (org_id, tipo, categoria))"
];
const prontos = new WeakSet();
export async function garantirFinanceiro(env) {
  if (prontos.has(env.DB)) return;
  for (const s of DDL_FINANCEIRO) await env.DB.prepare(s).run();
  // Colunas da Administração: conta (banco/caixa), locatário, competência, valor efetivamente pago e centro de custo.
  for (const c of ["conta_id INTEGER", "locatario_id INTEGER", "competencia TEXT", "valor_pago_cent INTEGER", "centro TEXT", "fora_conta INTEGER", "responsavel_id INTEGER", "prioridade TEXT", "aviso_dias INTEGER", "confirmado_por TEXT", "confirmado_ms INTEGER", "avisado_antes TEXT", "avisado_dia TEXT"]) await env.DB.prepare("ALTER TABLE fin_lanc ADD COLUMN " + c).run().catch(() => { });
  for (const c of ["freq TEXT", "inicio_mes TEXT", "inicio_data TEXT", "dia_semana INTEGER", "ate_mes TEXT", "forma TEXT", "contato TEXT", "centro TEXT", "conta_id INTEGER"]) await env.DB.prepare("ALTER TABLE fin_recorrente ADD COLUMN " + c).run().catch(() => { });
  for (const s of DDL_FIN_EXTRA) await env.DB.prepare(s).run();
  prontos.add(env.DB);
}

const re = (s, n = 200) => String(s ?? "").replace(/[\u0000-\u001F]/g, " ").trim().slice(0, n);
export const dataValida = d => /^\d{4}-\d{2}-\d{2}$/.test(String(d || "")) && !Number.isNaN(Date.parse(d + "T12:00:00Z"));
export const mesValido = m => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m || ""));
// "1.234,56", "1234.56", "R$ -12,30", 1234.5 → centavos (inteiro). Devolve null se não for número.
export function centavos(v) {
  if (typeof v === "number") return Number.isFinite(v) ? Math.round(v * 100) : null;
  const bruto = String(v ?? "");
  let s = bruto.replace(/[^\d,.\-]/g, "");
  if (!s || !/\d/.test(s)) return null;
  // Negativo com sinal ou entre parênteses, como muitos extratos e planilhas mostram: (1.234,56).
  const neg = s.includes("-") || /^\s*\(.*\)\s*$/.test(bruto); s = s.replace(/-/g, "");
  const ul = Math.max(s.lastIndexOf(","), s.lastIndexOf("."));
  // Último separador com 1 ou 2 dígitos depois dele é o decimal; os outros são de milhar.
  if (ul >= 0 && s.length - ul - 1 <= 2) s = s.slice(0, ul).replace(/[.,]/g, "") + "." + s.slice(ul + 1);
  else s = s.replace(/[.,]/g, "");
  const n = Number(s);
  return Number.isFinite(n) ? (neg ? -1 : 1) * Math.round(n * 100) : null;
}
export function dinheiro(cent, moeda = "BRL") {
  const m = MOEDAS[moeda] ? moeda : "BRL";
  return new Intl.NumberFormat(MOEDAS[m], { style: "currency", currency: m }).format((Number(cent) || 0) / 100);
}
const mesDe = d => String(d).slice(0, 7);
const somarDiasF = (d, n) => new Date(Date.parse(d + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);
function somarMes(mes, n) { const [a, m] = mes.split("-").map(Number); const t = new Date(Date.UTC(a, m - 1 + n, 1)); return t.toISOString().slice(0, 7); }
const NOMES_MES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const MES_LONGO = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
export const nomeMes = mes => `${MES_LONGO[Number(mes.slice(5, 7)) - 1]} de ${mes.slice(0, 4)}`;
const ultimoDia = mes => { const [a, m] = mes.split("-").map(Number); return new Date(Date.UTC(a, m, 0)).getUTCDate(); };
const hojeLocal = agoraMs => new Date(agoraMs - 3 * 3600000).toISOString().slice(0, 10);

// ---------------------------------------------------------------------------
// Extrato do banco
// ---------------------------------------------------------------------------

// No OFX o valor vem sempre com o separador decimal (ponto ou vírgula), sem milhar: "-50.000" é R$ 50,00, não 50 mil.
function valorOfx(t) {
  const s = String(t || "").trim().replace(/\s/g, "");
  if (/^[+-]?\d+([.,]\d+)?$/.test(s)) { const n = Number(s.replace(",", ".")); return Number.isFinite(n) ? Math.round(n * 100) : null; }
  return centavos(s);
}
// Mesma data, valor e descrição duas vezes no mesmo arquivo (dois Pix iguais no dia) são dois lançamentos:
// a 2ª ganha ":2" na chave. Importar o mesmo arquivo de novo gera as mesmas chaves, então nada duplica.
function chavesUnicas(itens) {
  const vistas = new Map();
  for (const it of itens) { const n = (vistas.get(it.chave) || 0) + 1; vistas.set(it.chave, n); if (n > 1) it.chave += ":" + n; }
  return itens;
}
// OFX (SGML ou XML): cada <STMTTRN> vira um lançamento; FITID evita duplicar ao importar de novo.
export function lerOfx(texto) {
  const t = String(texto || "");
  const itens = [];
  for (const bloco of t.split(/<STMTTRN>/i).slice(1)) {
    const corpo = bloco.split(/<\/STMTTRN>/i)[0];
    const campo = n => { const m = corpo.match(new RegExp(`<${n}>([^<\\r\\n]*)`, "i")); return m ? m[1].trim() : ""; };
    const d = campo("DTPOSTED"), v = valorOfx(campo("TRNAMT"));
    if (!/^\d{8}/.test(d) || v === null || v === 0) continue;
    const data = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
    if (!dataValida(data)) continue;
    const desc = re(campo("MEMO") || campo("NAME") || "Lançamento do banco", 160);
    const id = campo("FITID");
    itens.push({ data, valor_cent: v, descricao: desc, chave: id ? "ofx:" + id : `ofx:${data}:${v}:${desc}` });
  }
  return chavesUnicas(itens);
}
// CSV de banco/planilha: acha as colunas de data, descrição e valor (ou crédito/débito) pelo cabeçalho.
export function lerCsv(texto) {
  const linhas = String(texto || "").replace(/^﻿/, "").split(/\r?\n/).filter(l => l.trim());
  if (linhas.length < 2) return [];
  const sep = [";", "\t", ","].map(s => [s, linhas[0].split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const partir = l => { const out = []; let cur = "", q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === sep && !q) { out.push(cur); cur = ""; } else cur += ch; } out.push(cur); return out.map(x => x.trim()); };
  const cab = partir(linhas[0]).map(c => c.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""));
  const achar = (...ps) => cab.findIndex(c => ps.some(p => c.includes(p)));
  const iData = achar("data", "date"), iDesc = achar("descri", "historico", "lancamento", "memo", "detalhe", "description"),
    iValor = achar("valor", "value", "amount", "quantia"), iCred = achar("credito", "entrada"), iDeb = achar("debito", "saida");
  if (iData < 0 || (iValor < 0 && iCred < 0 && iDeb < 0)) return [];
  const itens = [];
  for (const l of linhas.slice(1)) {
    const c = partir(l);
    let data = c[iData] || "";
    let m;
    if ((m = data.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})/))) data = `${m[3].length === 2 ? "20" + m[3] : m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    else data = data.slice(0, 10);
    if (!dataValida(data)) continue;
    let v = iValor >= 0 ? centavos(c[iValor]) : null;
    // Bancos que marcam a saída com "D" no fim do valor (ex.: 150,00 D).
    if (v > 0 && /\d\s*D\s*$/i.test(c[iValor] || "")) v = -v;
    if (v === null || v === 0) { const cr = iCred >= 0 ? centavos(c[iCred]) || 0 : 0, db = iDeb >= 0 ? centavos(c[iDeb]) || 0 : 0; v = cr ? Math.abs(cr) : db ? -Math.abs(db) : null; }
    if (!v) continue;
    const descricao = re(iDesc >= 0 ? c[iDesc] : "Lançamento do extrato", 160) || "Lançamento do extrato";
    // Linhas de saldo ("SALDO ANTERIOR", "S A L D O", "Saldo do dia") não são entradas nem saídas.
    if (/^s\s*a\s*l\s*d\s*o\b/i.test(descricao.normalize("NFD").replace(/[\u0300-\u036f]/g, ""))) continue;
    itens.push({ data, valor_cent: v, descricao, chave: `csv:${data}:${v}:${descricao}` });
  }
  return chavesUnicas(itens);
}
// Categoria provável pela descrição (o dono pode trocar depois).
export function categoriaProvavel(descricao, tipo) {
  const d = String(descricao || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  const regras = tipo === "ENTRADA" ? [[/aluguel|airbnb|booking|vrbo|diaria|hosped/, "Locação / diárias"], [/comiss/, "Comissões"], [/pix|ted|doc|receb|venda|servico|conserto|reparo|manutenc|instalac|orcamento|cliente|cartao|stone|cielo|rede|getnet|pagseguro|mercado ?pago|sumup/, "Vendas e serviços"]]
    : [[/fornecedor|peca|compra|mercadoria|estoque|atacado|distribuidora/, "Fornecedores e peças"], [/salario|folha|comiss|vale|ferias|13/, "Salários e comissões"], [/aluguel|condominio|iptu/, "Aluguel e condomínio"], [/luz|energia|light|enel|cemig|agua|cedae|sabesp|internet|vivo|claro|tim|oi |telefone/, "Água, luz, internet e telefone"],
      [/das|simples|darf|gps|inss|fgts|iss|icms|imposto|taxa|tributo/, "Impostos e taxas"], [/facebook|meta|google ads|instagram|anuncio|marketing/, "Marketing e anúncios"], [/tarifa|iof|juros|manutencao conta|pacote/, "Tarifas bancárias"],
      [/posto|combust|gasolina|uber|99|estacion|pedagio/, "Transporte e combustível"], [/assinatura|software|sistema|openai|hostinger|microsoft|adobe|canva/, "Sistemas e assinaturas"], [/pro.?labore|retirada|socio/, "Retirada dos sócios"]];
  for (const [r, c] of regras) if (r.test(d)) return c;
  return tipo === "ENTRADA" ? "Outras receitas" : "Outras despesas";
}

// ---------------------------------------------------------------------------
// Resumo do mês
// ---------------------------------------------------------------------------

export async function resumoDoMes(env, orgId, mes, agoraMs) {
  await garantirFinanceiro(env);
  const de = mes + "-01", ate = mes + "-" + String(ultimoDia(mes)).padStart(2, "0");
  // Regime de caixa, igual à lista de lançamentos e ao extrato: o que foi pago/recebido conta no mês em que o dinheiro
  // entrou ou saiu (pago_em), pelo valor efetivamente pago; o que está em aberto conta no mês do vencimento.
  const lanc = (await env.DB.prepare("SELECT * FROM fin_lanc WHERE org_id=? AND ((data BETWEEN ? AND ?) OR (pago=1 AND pago_em BETWEEN ? AND ?)) ORDER BY data, id").bind(orgId, de, ate, de, ate).all()).results || [];
  const hoje = hojeLocal(agoraMs);
  const noMes = d => d >= de && d <= ate;
  const t = { entradas: 0, saidas: 0, a_receber: 0, a_pagar: 0, vencidas_pagar: 0, vencidas_receber: 0 };
  const cats = {};
  for (const l of lanc) {
    if (l.fora_conta) continue; // pago fora da conta da empresa: não entra nos números
    const ent = l.tipo === "ENTRADA";
    if (l.pago) {
      if (!noMes(l.pago_em || l.data)) continue; // vencia neste mês, mas foi pago em outro: conta lá
      const v = l.valor_pago_cent ?? l.valor_cent;
      t[ent ? "entradas" : "saidas"] += v; const k = (ent ? "E|" : "S|") + (l.categoria || (ent ? "Outras receitas" : "Outras despesas")); cats[k] = (cats[k] || 0) + v;
    } else {
      if (!noMes(l.data)) continue; t[ent ? "a_receber" : "a_pagar"] += l.valor_cent; if (l.data < hoje) t[ent ? "vencidas_receber" : "vencidas_pagar"] += l.valor_cent; }
  }
  t.saldo = t.entradas - t.saidas;
  t.margem = t.entradas ? Math.round(1000 * t.saldo / t.entradas) / 10 : null;
  const categorias = Object.entries(cats).map(([k, v]) => ({ tipo: k[0] === "E" ? "ENTRADA" : "SAIDA", categoria: k.slice(2), valor_cent: v })).sort((a, b) => b.valor_cent - a.valor_cent);
  // Últimos 6 meses (só o que foi pago/recebido), para o gráfico e a comparação.
  const ini = somarMes(mes, -5) + "-01";
  const serieR = (await env.DB.prepare("SELECT substr(COALESCE(pago_em,data),1,7) AS mes, tipo, SUM(COALESCE(valor_pago_cent,valor_cent)) AS v FROM fin_lanc WHERE org_id=? AND pago=1 AND COALESCE(fora_conta,0)=0 AND COALESCE(pago_em,data) BETWEEN ? AND ? GROUP BY 1,2").bind(orgId, ini, ate).all()).results || [];
  const serie = [];
  for (let i = -5; i <= 0; i++) {
    const m = somarMes(mes, i);
    const e = serieR.find(x => x.mes === m && x.tipo === "ENTRADA")?.v || 0, s = serieR.find(x => x.mes === m && x.tipo === "SAIDA")?.v || 0;
    serie.push({ mes: m, rotulo: NOMES_MES[Number(m.slice(5)) - 1] + "/" + m.slice(2, 4), entradas: e, saidas: s, saldo: e - s });
  }
  const ant = serie[4];
  const variacao = (a, b) => b ? Math.round(1000 * (a - b) / Math.abs(b)) / 10 : null;
  const comparativo = { entradas: variacao(t.entradas, ant.entradas), saidas: variacao(t.saidas, ant.saidas), saldo: variacao(t.saldo, ant.saldo) };
  const proximas = (await env.DB.prepare("SELECT * FROM fin_lanc WHERE org_id=? AND pago=0 AND COALESCE(fora_conta,0)=0 AND data <= date(?, '+15 day') ORDER BY data LIMIT 30").bind(orgId, hoje).all()).results || [];
  // Últimos 12 meses para os gráficos (queda, alta e comparação com a média).
  const ini12 = somarMes(mes, -11) + "-01";
  const s12 = (await env.DB.prepare("SELECT substr(COALESCE(pago_em,data),1,7) AS mes, tipo, SUM(COALESCE(valor_pago_cent,valor_cent)) AS v FROM fin_lanc WHERE org_id=? AND pago=1 AND COALESCE(fora_conta,0)=0 AND COALESCE(pago_em,data) BETWEEN ? AND ? GROUP BY 1,2").bind(orgId, ini12, ate).all()).results || [];
  const serie12 = [];
  for (let i = -11; i <= 0; i++) {
    const m = somarMes(mes, i);
    const e = s12.find(x => x.mes === m && x.tipo === "ENTRADA")?.v || 0, s = s12.find(x => x.mes === m && x.tipo === "SAIDA")?.v || 0;
    serie12.push({ mes: m, rotulo: NOMES_MES[Number(m.slice(5)) - 1] + "/" + m.slice(2, 4), entradas: e, saidas: s, saldo: e - s });
  }
  const tres = serie12.slice(-4, -1), media = k => Math.round(tres.reduce((a, x) => a + x[k], 0) / 3);
  const media3 = { entradas: media("entradas"), saidas: media("saidas"), saldo: media("saldo") };
  const vsMedia = { entradas: variacao(t.entradas, media3.entradas), saidas: variacao(t.saidas, media3.saidas), saldo: variacao(t.saldo, media3.saldo) };
  // Previsto do mês: o que já entrou/saiu + o que está em aberto + as contas fixas que ainda vão ser geradas.
  let fixasE = 0, fixasS = 0;
  try { for (const p of await previstosDoMes(env, orgId, mes)) { if (p.tipo === "ENTRADA") fixasE += p.valor_cent; else fixasS += p.valor_cent; } } catch { /* sem contas fixas */ }
  const previsto = {
    receber: t.entradas + t.a_receber + fixasE, pagar: t.saidas + t.a_pagar + fixasS, fixas_receber: fixasE, fixas_pagar: fixasS,
    resultado: (t.entradas + t.a_receber + fixasE) - (t.saidas + t.a_pagar + fixasS),
  };
  return { mes, nome: nomeMes(mes), totais: t, categorias, serie, serie12, media3, vs_media: vsMedia, previsto, comparativo, lancamentos: lanc.length, proximas, hoje };
}

// Recorrentes: cria a conta de cada ocorrência uma vez só (aluguel, internet, salário...).
// Frequências: semanal (no dia da semana), mensal, bimestral, trimestral, semestral e anual (contando do mês de início).
export const FREQUENCIAS = { semanal: "Toda semana", mensal: "Todo mês", bimestral: "A cada 2 meses", trimestral: "A cada 3 meses", semestral: "A cada 6 meses", anual: "Todo ano" };
const PASSO = { mensal: 1, bimestral: 2, trimestral: 3, semestral: 6, anual: 12 };
const mesesEntre = (a, b) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));
export function ocorrencias(r, mes) {
  const freq = FREQUENCIAS[r.freq] ? r.freq : "mensal", inicio = r.inicio_mes || (r.criado_ms ? new Date(r.criado_ms - 3 * 3600000).toISOString().slice(0, 7) : mes);
  if (mes < inicio || (r.ate_mes && mes > r.ate_mes)) return [];
  if (freq === "semanal") {
    const ds = [], alvo = Number.isInteger(r.dia_semana) ? r.dia_semana : 1;
    for (let d = 1; d <= ultimoDia(mes); d++) { const x = `${mes}-${String(d).padStart(2, "0")}`; if (new Date(x + "T12:00:00Z").getUTCDay() === alvo && !(r.inicio_data && x < r.inicio_data)) ds.push(x); }
    return ds;
  }
  if (mesesEntre(inicio, mes) % PASSO[freq]) return [];
  return [`${mes}-${String(Math.min(Math.max(1, r.dia || 1), ultimoDia(mes))).padStart(2, "0")}`];
}
const chaveRec = (r, data) => r.freq === "semanal" ? `rec:${r.id}:${data}` : `rec:${r.id}:${data.slice(0, 7)}`;
export async function gerarRecorrentes(env, orgId, mes, agoraMs) {
  await garantirFinanceiro(env);
  const rs = (await env.DB.prepare("SELECT * FROM fin_recorrente WHERE org_id=? AND ativo=1 AND (ultimo_mes IS NULL OR ultimo_mes < ?)").bind(orgId, mes).all()).results || [];
  let n = 0;
  for (const r of rs) {
    // Se algum mês ficou para trás (servidor parado, mês aberto fora de ordem), cria os que faltam — até 12 meses.
    const meses = [];
    if (r.ultimo_mes && mesValido(r.ultimo_mes)) for (let m = somarMes(r.ultimo_mes, 1); m < mes && meses.length < 12; m = somarMes(m, 1)) meses.push(m);
    meses.push(mes);
    for (const data of meses.flatMap(m => ocorrencias(r, m))) {
      if (r.freq !== "semanal" && await env.DB.prepare("SELECT 1 FROM fin_lanc WHERE org_id=? AND recorrente_id=? AND substr(data,1,7)=?").bind(orgId, r.id, data.slice(0, 7)).first()) continue;
      const x = await env.DB.prepare(`INSERT OR IGNORE INTO fin_lanc(org_id,tipo,descricao,valor_cent,categoria,data,pago,recorrente_id,origem,chave_externa,criado_por,criado_ms,forma,contato,centro,conta_id)
        VALUES(?,?,?,?,?,?,0,?,'recorrente',?,'DENIA',?,?,?,?,?)`).bind(orgId, r.tipo, r.descricao, r.valor_cent, r.categoria, data, r.id, chaveRec(r, data), agoraMs, r.forma || null, r.contato || null, r.centro || null, r.conta_id || null).run();
      if (x.meta?.changes) n++;
    }
    await env.DB.prepare("UPDATE fin_recorrente SET ultimo_mes=? WHERE id=?").bind(mes, r.id).run();
  }
  return n;
}
// Meses futuros: o que já está programado (contas fixas e aluguéis) aparece como previsto, sem criar nada.
export async function previstosDoMes(env, orgId, mes) {
  await garantirFinanceiro(env);
  const out = [];
  const rs = (await env.DB.prepare("SELECT * FROM fin_recorrente WHERE org_id=? AND ativo=1").bind(orgId).all()).results || [];
  for (const r of rs) for (const data of ocorrencias(r, mes)) {
    // Já existe neste mês (criada pela DENIA ou trazida de outro sistema e ligada à conta fixa)?
    const ja = await env.DB.prepare("SELECT 1 FROM fin_lanc WHERE org_id=? AND (chave_externa=? OR (recorrente_id=? AND substr(data,1,7)=?))").bind(orgId, chaveRec(r, data), r.id, data.slice(0, 7)).first();
    if (!ja) out.push({ id: null, previsto: true, origem: "recorrente", recorrente_id: r.id, tipo: r.tipo, descricao: r.descricao, valor_cent: r.valor_cent, categoria: r.categoria, data, pago: 0, contato: r.contato || null, forma: r.forma || null });
  }
  try {
    const fim = `${mes}-${String(ultimoDia(mes)).padStart(2, "0")}`;
    const ls = (await env.DB.prepare("SELECT * FROM adm_locatarios WHERE org_id=? AND ativo=1 AND (inicio IS NULL OR inicio <= ?) AND (fim IS NULL OR fim = '' OR fim >= ?)").bind(orgId, fim, mes + "-01").all()).results || [];
    const isentos = new Set(((await env.DB.prepare("SELECT locatario_id FROM adm_isencoes WHERE org_id=? AND mes=?").bind(orgId, mes).all().catch(() => null))?.results || []).map(x => x.locatario_id));
    const descontos = new Map();
    for (const d of (await env.DB.prepare("SELECT * FROM adm_descontos WHERE org_id=? AND de_mes<=? AND ate_mes>=?").bind(orgId, mes, mes).all().catch(() => null))?.results || []) { if (!descontos.has(d.locatario_id)) descontos.set(d.locatario_id, []); descontos.get(d.locatario_id).push(d); }
    for (const l of ls) {
      let total = (l.aluguel_cent || 0) + (l.condominio_cent || 0) + (l.outras_cent || 0);
      for (const d of descontos.get(l.id) || []) total -= d.tipo === "PCT" ? Math.round((l.aluguel_cent || 0) * d.valor / 100) : Math.round(d.valor);
      total = Math.max(0, total);
      if (total <= 0 || isentos.has(l.id)) continue;
      const datas = l.periodicidade === "semanal" ? ocorrencias({ freq: "semanal", dia_semana: l.dia_semana ?? 1, inicio_mes: mes }, mes) : [`${mes}-${String(Math.min(Math.max(1, l.dia_venc || 5), ultimoDia(mes))).padStart(2, "0")}`];
      for (const data of datas) {
        const chave = l.periodicidade === "semanal" ? `alug:${l.id}:${data}` : `alug:${l.id}:${mes}`;
        if (await env.DB.prepare("SELECT 1 FROM fin_lanc WHERE org_id=? AND chave_externa=?").bind(orgId, chave).first()) continue;
        out.push({ id: null, previsto: true, origem: "aluguel", tipo: "ENTRADA", descricao: `Aluguel${l.unidade ? " — " + l.unidade : ""} — ${l.nome}`, valor_cent: l.periodicidade === "semanal" ? Math.round(total) : total, categoria: "Aluguéis recebidos", data, pago: 0, contato: l.nome, locatario_id: l.id });
      }
    }
  } catch { /* sem administração */ }
  return out.sort((a, b) => a.data.localeCompare(b.data));
}

// ---------------------------------------------------------------------------
// Relatório (texto, PDF e análise da IA)
// ---------------------------------------------------------------------------

const paraBase64 = b => { let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
const pct = v => v === null || v === undefined ? "—" : `${v > 0 ? "+" : ""}${String(v).replace(".", ",")}%`;
export function textoDoRelatorio(r, empresa, moeda = "BRL") {
  const f = c => dinheiro(c, moeda), t = r.totais;
  const linhas = [
    `Resumo financeiro de ${r.nome}${empresa ? " — " + empresa : ""}`, "",
    `Entradas recebidas: ${f(t.entradas)} (${pct(r.comparativo.entradas)} sobre o mês anterior)`,
    `Saídas pagas: ${f(t.saidas)} (${pct(r.comparativo.saidas)})`,
    `Resultado do mês: ${f(t.saldo)}${t.margem !== null ? ` — margem de ${String(t.margem).replace(".", ",")}%` : ""}`,
    `A receber em aberto: ${f(t.a_receber)}${t.vencidas_receber ? ` (${f(t.vencidas_receber)} já vencido)` : ""}`,
    `A pagar em aberto: ${f(t.a_pagar)}${t.vencidas_pagar ? ` (${f(t.vencidas_pagar)} já vencido)` : ""}`
  ];
  const gastos = r.categorias.filter(c => c.tipo === "SAIDA").slice(0, 5);
  if (gastos.length) linhas.push("", "Onde o dinheiro foi:", ...gastos.map(c => `• ${c.categoria}: ${f(c.valor_cent)}${t.saidas ? ` (${Math.round(100 * c.valor_cent / t.saidas)}%)` : ""}`));
  return linhas.join("\n");
}
export function pdfDoRelatorio(r, empresa, moeda = "BRL", analise = "") {
  const f = c => dinheiro(c, moeda), t = r.totais;
  const blocos = [
    { tipo: "metricas", itens: [
      { rotulo: "Entradas", valor: f(t.entradas), nota: `${pct(r.comparativo.entradas)} vs. mês anterior`, cor: "#16a34a" },
      { rotulo: "Saídas", valor: f(t.saidas), nota: `${pct(r.comparativo.saidas)} vs. mês anterior`, cor: "#dc2626" },
      { rotulo: "Resultado", valor: f(t.saldo), nota: t.margem !== null ? `Margem ${String(t.margem).replace(".", ",")}%` : "Sem entradas no mês", cor: t.saldo >= 0 ? "#2563eb" : "#dc2626" },
      { rotulo: "Em aberto", valor: f(t.a_receber - t.a_pagar), nota: `Receber ${f(t.a_receber)} · Pagar ${f(t.a_pagar)}`, cor: "#9333ea" }] },
    { tipo: "titulo", texto: "Entradas e saídas nos últimos 6 meses" },
    { tipo: "barras", rotulos: r.serie.map(s => s.rotulo), series: [{ nome: "Entradas", cor: "#16a34a", valores: r.serie.map(s => s.entradas) }, { nome: "Saídas", cor: "#dc2626", valores: r.serie.map(s => s.saidas) }], formato: c => f(c) }
  ];
  const gastos = r.categorias.filter(c => c.tipo === "SAIDA");
  if (gastos.length) blocos.push({ tipo: "titulo", texto: "Para onde foi o dinheiro" },
    { tipo: "tabela", colunas: ["Categoria", "Valor", "% das saídas"], larguras: [3, 1.4, 1], linhas: gastos.map(c => [c.categoria, f(c.valor_cent), t.saidas ? `${Math.round(100 * c.valor_cent / t.saidas)}%` : "—"]) });
  const receitas = r.categorias.filter(c => c.tipo === "ENTRADA");
  if (receitas.length) blocos.push({ tipo: "titulo", texto: "De onde veio o dinheiro" },
    { tipo: "tabela", colunas: ["Categoria", "Valor", "% das entradas"], larguras: [3, 1.4, 1], linhas: receitas.map(c => [c.categoria, f(c.valor_cent), t.entradas ? `${Math.round(100 * c.valor_cent / t.entradas)}%` : "—"]) });
  if (r.proximas.length) blocos.push({ tipo: "titulo", texto: "Contas dos próximos 15 dias e vencidas" },
    { tipo: "tabela", colunas: ["Vencimento", "Descrição", "Tipo", "Valor"], larguras: [1, 3, 1, 1.3], linhas: r.proximas.map(l => [l.data.split("-").reverse().join("/"), l.descricao, l.tipo === "ENTRADA" ? "Receber" : "Pagar", f(l.valor_cent)]) });
  if (analise) blocos.push({ tipo: "titulo", texto: "Leitura da DENIA" }, { tipo: "texto", texto: analise });
  if (!r.lancamentos) blocos.push({ tipo: "texto", texto: "Nenhum lançamento neste mês. Cadastre entradas e saídas ou importe o extrato do banco (OFX ou CSV) em Administração → Financeiro." });
  return gerarPdf({ titulo: "Relatório financeiro", subtitulo: `${empresa ? empresa + " · " : ""}${r.nome}`, rodape: "DENIA · valores conforme lançados na plataforma (pagos/recebidos no mês)", corPrincipal: "#0f766e", blocos });
}
// A IA lê só os números (sem nomes de clientes) e escreve 3 a 5 pontos práticos. Nada inventado.
export async function analiseDaIA(envIA, openai, r, moeda = "BRL") {
  if (!String(envIA.OPENAI_API_KEY || "").trim()) return "";
  const dados = { mes: r.nome, totais: r.totais, comparativo_pct: r.comparativo, categorias: r.categorias, ultimos_6_meses: r.serie, moeda };
  const d = await openai(envIA, "responses", {
    model: String(envIA.OPENAI_MODEL || "gpt-5.6-luna").trim(),
    instructions: "Você é a analista financeira da DENIA para pequenas empresas. Valores em centavos. Escreva em português simples, de 3 a 5 pontos curtos (cada um começando com '• '), só com base nos números recebidos: o que melhorou, o que piorou, o maior gasto e uma ação prática para o próximo mês. Não invente dados, não dê conselho jurídico ou tributário, não cite números que não estejam nos dados. Se houver poucos dados, diga isso.",
    input: JSON.stringify(dados), max_output_tokens: 700
  }, { timeout: 40000 });
  return re(d?.output_text || (d?.output || []).flatMap(o => o.content || []).map(c => c.text || "").join("\n"), 2500);
}

// ---------------------------------------------------------------------------
// Rotas: /api/orgs/:id/fin/...
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// DRE (Demonstração do Resultado) mês a mês, por competência ou por caixa, com os grupos que o contador usa.
// ---------------------------------------------------------------------------
export const GRUPOS_DRE = {
  RECEITA: "Receita bruta", DEDUCOES: "(−) Impostos sobre a receita", CUSTOS: "(−) Custos dos serviços e mercadorias", PESSOAL: "(−) Pessoal e encargos",
  ADMINISTRATIVAS: "(−) Despesas administrativas e operacionais", COMERCIAIS: "(−) Despesas comerciais e marketing", FINANCEIRAS: "(−) Resultado financeiro (tarifas e juros)",
  RECEITAS_FINANCEIRAS: "(+) Receitas financeiras", NAO_OPERACIONAL: "Movimentações fora do resultado (sócios, transferências, empréstimos)"
};
export function grupoSugerido(tipo, categoria) {
  const c = String(categoria || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (/transfer|retirada|socio|distribui|aporte|emprestimo|financiamento|aplicac|resgate|investimento/.test(c)) return "NAO_OPERACIONAL";
  if (tipo === "ENTRADA") return /juros|rendimento|multa/.test(c) ? "RECEITAS_FINANCEIRAS" : "RECEITA";
  if (/das\b|simples|iss|icms|pis|cofins|imposto sobre|impostos e taxas|impostos/.test(c)) return "DEDUCOES";
  if (/tarifa|banc|juros|iof|multa/.test(c)) return "FINANCEIRAS";
  if (/salari|encargo|funcionari|pro.?labore|ferias|13|fgts|inss|vale|beneficio|domestic/.test(c)) return "PESSOAL";
  if (/marketing|anuncio|propaganda|publicidade|comiss/.test(c)) return "COMERCIAIS";
  if (/fornecedor|peca|material|mercadoria|repasse|insumo|terceir|estoque|cmv|limpeza e faxina|lavanderia|enxoval/.test(c)) return "CUSTOS";
  return "ADMINISTRATIVAS";
}
export async function dreDoPeriodo(env, orgId, de, ate, regime = "competencia") {
  const meses = []; for (let m = de; m <= ate && meses.length < 24; m = somarMes(m, 1)) meses.push(m);
  const ajustes = new Map(((await env.DB.prepare("SELECT * FROM fin_dre_grupos WHERE org_id=?").bind(orgId).all()).results || []).map(x => [`${x.tipo}|${x.categoria}`, x.grupo]));
  const caixa = regime === "caixa";
  const mesSql = caixa ? "substr(pago_em,1,7)" : "COALESCE(NULLIF(competencia,''), substr(data,1,7))";
  const linhas = (await env.DB.prepare(`SELECT tipo, COALESCE(categoria,'Sem categoria') categoria, ${mesSql} mes, SUM(${caixa ? "COALESCE(valor_pago_cent, valor_cent)" : "valor_cent"}) v, COUNT(*) n
    FROM fin_lanc WHERE org_id=? AND COALESCE(fora_conta,0)=0 ${caixa ? "AND pago=1 AND pago_em IS NOT NULL" : ""} AND ${mesSql} BETWEEN ? AND ? GROUP BY 1,2,3`).bind(orgId, de, ate).all()).results || [];
  const cats = new Map();
  for (const l of linhas) {
    const ch = `${l.tipo}|${l.categoria}`, grupo = ajustes.get(ch) || grupoSugerido(l.tipo, l.categoria);
    if (!cats.has(ch)) cats.set(ch, { tipo: l.tipo, categoria: l.categoria, grupo, ajustado: ajustes.has(ch), meses: Object.fromEntries(meses.map(m => [m, 0])), total: 0, lancamentos: 0 });
    const e = cats.get(ch), sinal = l.tipo === "ENTRADA" ? 1 : -1;
    e.meses[l.mes] = (e.meses[l.mes] || 0) + sinal * l.v; e.total += sinal * l.v; e.lancamentos += l.n;
  }
  const porGrupo = g => [...cats.values()].filter(c => c.grupo === g);
  const somaG = (g, m) => porGrupo(g).reduce((t, c) => t + (m ? c.meses[m] || 0 : c.total), 0);
  const linha = (chave, nome, f) => ({ chave, nome, meses: Object.fromEntries(meses.map(m => [m, f(m)])), total: f(null) });
  const receita = m => somaG("RECEITA", m), liquida = m => receita(m) + somaG("DEDUCOES", m), bruto = m => liquida(m) + somaG("CUSTOS", m);
  const operacional = m => bruto(m) + somaG("PESSOAL", m) + somaG("ADMINISTRATIVAS", m) + somaG("COMERCIAIS", m);
  const liquido = m => operacional(m) + somaG("FINANCEIRAS", m) + somaG("RECEITAS_FINANCEIRAS", m);
  const g = (chave) => ({ ...linha(chave, GRUPOS_DRE[chave], m => somaG(chave, m)), grupo: true, contas: porGrupo(chave).sort((a, b) => Math.abs(b.total) - Math.abs(a.total)) });
  const pct = (a, b) => b ? Math.round(a / b * 1000) / 10 : null;
  return {
    de, ate, regime, meses,
    estrutura: [g("RECEITA"), g("DEDUCOES"), { ...linha("LIQUIDA", "(=) Receita líquida", liquida), resultado: true }, g("CUSTOS"), { ...linha("BRUTO", "(=) Lucro bruto", bruto), resultado: true },
      g("PESSOAL"), g("ADMINISTRATIVAS"), g("COMERCIAIS"), { ...linha("OPERACIONAL", "(=) Resultado operacional", operacional), resultado: true },
      g("FINANCEIRAS"), g("RECEITAS_FINANCEIRAS"), { ...linha("LIQUIDO", "(=) Resultado líquido do período", liquido), resultado: true, final: true }, g("NAO_OPERACIONAL")],
    margens: { bruta: pct(bruto(null), liquida(null)), operacional: pct(operacional(null), liquida(null)), liquida: pct(liquido(null), liquida(null)) },
    grupos: GRUPOS_DRE
  };
}

export async function rotasFinanceiro(request, env, k, orgId, papel, resto) {
  const { json, lerCorpo, pode, agora } = k;
  // O contador da empresa consulta tudo e baixa os relatórios, mas não altera nada.
  if (papel === "CONTADOR" && request.method !== "GET") return json({ erro: "O acesso do contador é somente leitura." }, 403);
  if (!pode(papel, "ADMIN") && papel !== "CONTADOR") return json({ erro: "O financeiro é visível só para o dono e os administradores da empresa." }, 403);
  await garantirFinanceiro(env);
  const url = new URL(request.url), metodo = request.method, partes = resto.split("/").slice(1);
  const ms = agora(env), hoje = hojeLocal(ms);
  const config = async () => (await env.DB.prepare("SELECT * FROM fin_config WHERE org_id=?").bind(orgId).first()) || { org_id: orgId, email_mensal: 1, emails: "", moeda: "BRL" };
  const empresa = async () => (await env.DB.prepare("SELECT nome FROM plt_organizacoes WHERE id=?").bind(orgId).first().catch(() => null))?.nome || "";
  const mesPedido = () => mesValido(url.searchParams.get("mes")) ? url.searchParams.get("mes") : hoje.slice(0, 7);
  const validar = c => {
    const tipo = c.tipo === "ENTRADA" ? "ENTRADA" : c.tipo === "SAIDA" ? "SAIDA" : null;
    const v = centavos(c.valor);
    if (!tipo) return "Escolha se é entrada ou saída.";
    if (!re(c.descricao)) return "Escreva uma descrição (ex.: Aluguel da loja).";
    if (v === null || v <= 0) return "Informe um valor maior que zero.";
    if (v > 1e13) return "Valor alto demais.";
    if (!dataValida(c.data)) return "Data inválida.";
    return { tipo, valor_cent: Math.abs(v), descricao: re(c.descricao, 160), categoria: re(c.categoria, 60) || categoriaProvavel(c.descricao, tipo), data: c.data,
      pago: c.pago ? 1 : 0, pago_em: c.pago ? (dataValida(c.pago_em) ? c.pago_em : c.data <= hoje ? c.data : hoje) : null, forma: re(c.forma, 30) || null, contato: re(c.contato, 120) || null, obs: re(c.obs, 500) || null,
      conta_id: Number(c.conta_id) > 0 ? Number(c.conta_id) : null, centro: re(c.centro, 60) || null, fora_conta: c.fora_conta ? 1 : 0 };
  };

  const quem = k.sessao?.usuario?.email || null;
  const quemNome = k.sessao?.usuario?.nome || quem;
  // Controle: responsável, prioridade (baixa, normal, alta, extrema) e dias de aviso antes do vencimento.
  const PRIOS = ["BAIXA", "NORMAL", "ALTA", "EXTREMA"];
  const gravarControle = async (ids, c) => {
    if (c.responsavel_id === undefined && c.prioridade === undefined && c.aviso_dias === undefined) return;
    let resp = c.responsavel_id === undefined ? undefined : Number(c.responsavel_id) || null;
    if (resp) { const ok = await env.DB.prepare("SELECT 1 FROM plt_membros WHERE org_id=? AND usuario_id=? UNION SELECT 1 FROM plt_usuarios WHERE id=? AND super_admin=1").bind(orgId, resp, resp).first(); if (!ok) resp = null; }
    const prio = c.prioridade === undefined ? undefined : PRIOS.includes(String(c.prioridade).toUpperCase()) ? String(c.prioridade).toUpperCase() : "NORMAL";
    const aviso = c.aviso_dias === undefined ? undefined : c.aviso_dias === null || c.aviso_dias === "" ? null : Math.max(0, Math.min(60, Math.round(Number(c.aviso_dias)) || 0));
    for (const id of ids) {
      if (resp !== undefined) await env.DB.prepare("UPDATE fin_lanc SET responsavel_id=? WHERE id=? AND org_id=?").bind(resp, id, orgId).run();
      if (prio !== undefined) await env.DB.prepare("UPDATE fin_lanc SET prioridade=? WHERE id=? AND org_id=?").bind(prio, id, orgId).run();
      if (aviso !== undefined) await env.DB.prepare("UPDATE fin_lanc SET aviso_dias=?, avisado_antes=NULL WHERE id=? AND org_id=?").bind(aviso, id, orgId).run();
    }
  };
  // Histórico: quem fez o quê, quando (não dá para apagar pela tela).
  const registrar = (acao, lancId, detalhe) => env.DB.prepare("INSERT INTO fin_log(org_id,lanc_id,acao,detalhe,por,ms) VALUES(?,?,?,?,?,?)").bind(orgId, lancId || null, acao, re(typeof detalhe === "string" ? detalhe : JSON.stringify(detalhe), 1500), quem, ms).run().catch(() => { });
  // Mês fechado: ninguém altera lançamentos daquele mês até reabrir (com motivo).
  const fechados = new Set(((await env.DB.prepare("SELECT mes FROM fin_fechamento WHERE org_id=? AND fechado=1").bind(orgId).all()).results || []).map(x => x.mes));
  const travado = (...datas) => { const m = datas.filter(Boolean).map(d => String(d).slice(0, 7)).find(x => fechados.has(x)); return m ? json({ erro: `O mês de ${nomeMes(m)} está fechado. Para alterar, reabra em Financeiro → Fechamento do mês (com o motivo).`, codigo: "MES_FECHADO" }, 409) : null; };
  // Partes do pagamento: [{forma, valor, conta_id}] — várias formas no mesmo recebimento ou pagamento.
  const lerPartes = lista => {
    if (!Array.isArray(lista)) return null;
    const ps = lista.map(x => ({ forma: re(x.forma, 30) || null, valor_cent: centavos(x.valor), conta_id: Number(x.conta_id) > 0 ? Number(x.conta_id) : null })).filter(x => x.valor_cent);
    if (ps.some(x => x.valor_cent < 0)) return "Valor inválido numa das formas de pagamento.";
    return ps.length ? ps : null;
  };
  const gravarPartes = async (lancId, ps) => {
    await env.DB.prepare("DELETE FROM fin_partes WHERE org_id=? AND lanc_id=?").bind(orgId, lancId).run();
    if (!ps || ps.length < 2) return;
    for (const x of ps) await env.DB.prepare("INSERT INTO fin_partes(org_id,lanc_id,forma,valor_cent,conta_id) VALUES(?,?,?,?,?)").bind(orgId, lancId, x.forma, x.valor_cent, x.conta_id).run();
  };
  const formaDasPartes = ps => [...new Set(ps.map(x => x.forma || "Outro"))].join(" + ");
  const comPartes = async lista => {
    const ids = lista.filter(l => l.id && /\+/.test(l.forma || "")).map(l => l.id);
    if (!ids.length) return lista;
    const ps = (await env.DB.prepare(`SELECT * FROM fin_partes WHERE org_id=? AND lanc_id IN (${ids.map(() => "?").join(",")})`).bind(orgId, ...ids).all()).results || [];
    return lista.map(l => ({ ...l, partes: ps.filter(x => x.lanc_id === l.id) }));
  };
  const categoriasDa = async () => {
    const cats = { ENTRADA: [...CATEGORIAS.ENTRADA], SAIDA: [...CATEGORIAS.SAIDA] };
    const perfilCats = CATEGORIAS_PERFIL[(await env.DB.prepare("SELECT perfil FROM adm_config WHERE org_id=?").bind(orgId).first().catch(() => null))?.perfil];
    if (perfilCats) for (const t of ["ENTRADA", "SAIDA"]) cats[t] = [...new Set([...perfilCats[t].filter(c => !/^Outr/.test(c)), ...cats[t]])];
    const proprias = (await env.DB.prepare("SELECT * FROM fin_categorias WHERE org_id=?").bind(orgId).all()).results || [];
    const usadas = (await env.DB.prepare("SELECT DISTINCT tipo, categoria FROM fin_lanc WHERE org_id=? AND categoria IS NOT NULL LIMIT 400").bind(orgId).all()).results || [];
    for (const u of [...proprias.filter(x => !x.oculta).map(x => ({ tipo: x.tipo, categoria: x.nome })), ...usadas]) if (cats[u.tipo] && !cats[u.tipo].includes(u.categoria)) cats[u.tipo].push(u.categoria);
    for (const x of proprias.filter(x => x.oculta)) if (cats[x.tipo]) cats[x.tipo] = cats[x.tipo].filter(c => c !== x.nome);
    return cats;
  };

  if (partes[0] === "opcoes" && metodo === "GET") {
    const contas = (await env.DB.prepare("SELECT id, nome, tipo, padrao FROM adm_contas WHERE org_id=? AND ativo=1 ORDER BY padrao DESC, tipo, id").bind(orgId).all().catch(() => null))?.results || [];
    const centros = (await env.DB.prepare("SELECT id, nome, subtipo FROM adm_cadastros WHERE org_id=? AND tipo='CENTRO' AND ativo=1 ORDER BY nome").bind(orgId).all().catch(() => null))?.results || [];
    const fornecedores = (await env.DB.prepare("SELECT id, nome, subtipo FROM adm_cadastros WHERE org_id=? AND tipo='FORNECEDOR' AND ativo=1 ORDER BY nome LIMIT 500").bind(orgId).all().catch(() => null))?.results || [];
    const perfil = (await env.DB.prepare("SELECT perfil FROM adm_config WHERE org_id=?").bind(orgId).first().catch(() => null))?.perfil || null;
    return json({ categorias: await categoriasDa(), formas: FORMAS, frequencias: FREQUENCIAS, moedas: Object.keys(MOEDAS), config: await config(), hoje, contas, centros, fornecedores, perfil, fechados: [...fechados].sort() });
  }
  if (partes[0] === "resumo" && metodo === "GET") {
    const mes = mesPedido();
    if (mes <= hoje.slice(0, 7)) await gerarRecorrentes(env, orgId, mes, ms);
    const r = await resumoDoMes(env, orgId, mes, ms);
    // Mês futuro: soma o que já está programado (contas fixas e aluguéis) como previsto.
    if (mes > hoje.slice(0, 7)) {
      const prev = await previstosDoMes(env, orgId, mes);
      r.totais.previsto_receber = prev.filter(x => x.tipo === "ENTRADA").reduce((a, x) => a + x.valor_cent, 0);
      r.totais.previsto_pagar = prev.filter(x => x.tipo === "SAIDA").reduce((a, x) => a + x.valor_cent, 0);
      r.totais.a_receber += r.totais.previsto_receber; r.totais.a_pagar += r.totais.previsto_pagar;
    }
    const orc = (await env.DB.prepare("SELECT * FROM fin_orcamento WHERE org_id=?").bind(orgId).all()).results || [];
    r.orcamento = orc.map(o => ({ ...o, realizado: (r.categorias.find(c => c.tipo === o.tipo && c.categoria === o.categoria) || {}).valor_cent || 0 }));
    return json({ ...r, fechado: fechados.has(mes), moeda: (await config()).moeda || "BRL" });
  }
  if (partes[0] === "lancamentos" && !partes[1]) {
    if (metodo === "GET") {
      // Cadastrados: tudo o que está em aberto e não é conta fixa nem aluguel (avulsos programados, parcelas de acordo...).
      if (url.searchParams.get("avulsos_abertos") === "1") {
        const ls = (await env.DB.prepare("SELECT * FROM fin_lanc WHERE org_id=? AND pago=0 AND recorrente_id IS NULL AND COALESCE(origem,'') NOT IN ('aluguel','recorrente') ORDER BY data, id LIMIT 1500").bind(orgId).all()).results || [];
        return json({ lancamentos: ls });
      }
      const mes = mesPedido(), tipo = url.searchParams.get("tipo"), status = url.searchParams.get("status"), q = re(url.searchParams.get("q"), 60);
      let sql = "SELECT * FROM fin_lanc WHERE org_id=? AND data BETWEEN ? AND ?"; const args = [orgId, mes + "-01", mes + "-" + ultimoDia(mes)];
      if (tipo === "ENTRADA" || tipo === "SAIDA") { sql += " AND tipo=?"; args.push(tipo); }
      if (status === "aberto") sql += " AND pago=0"; else if (status === "pago") sql += " AND pago=1"; else if (status === "vencido") { sql += " AND pago=0 AND data<?"; args.push(hoje); }
      if (q) { sql += " AND (descricao LIKE ? OR categoria LIKE ? OR contato LIKE ?)"; args.push(`%${q}%`, `%${q}%`, `%${q}%`); }
      let lista = await comPartes((await env.DB.prepare(sql + " ORDER BY data DESC, id DESC LIMIT 2000").bind(...args).all()).results || []);
      // Pagos neste mês mas lançados (vencidos) em outro: aparecem também, para o mês bater com o caixa.
      const pagosAqui = status === "aberto" ? [] : (await env.DB.prepare("SELECT * FROM fin_lanc WHERE org_id=? AND pago=1 AND pago_em BETWEEN ? AND ? AND data NOT BETWEEN ? AND ? ORDER BY pago_em DESC LIMIT 500").bind(orgId, mes + "-01", mes + "-" + ultimoDia(mes), mes + "-01", mes + "-" + ultimoDia(mes)).all()).results || [];
      if (!q && !tipo) lista = lista.concat((await comPartes(pagosAqui)).map(l => ({ ...l, de_outro_mes: true })));
      const ids = lista.map(l => l.id).filter(Boolean);
      if (ids.length) {
        const comAnexo = new Map();
        for (let i = 0; i < ids.length; i += 200) { const pd = ids.slice(i, i + 200); for (const x of (await env.DB.prepare(`SELECT lanc_id, COUNT(*) n FROM fin_anexos WHERE org_id=? AND lanc_id IN (${pd.map(() => "?").join(",")}) GROUP BY lanc_id`).bind(orgId, ...pd).all()).results || []) comAnexo.set(x.lanc_id, x.n); }
        lista = lista.map(l => comAnexo.has(l.id) ? { ...l, anexos: comAnexo.get(l.id) } : l);
      }
      const previstos = mes > hoje.slice(0, 7) && status !== "pago" ? await previstosDoMes(env, orgId, mes) : [];
      return json({ lancamentos: lista, previstos, hoje, fechado: fechados.has(mes) });
    }
    if (metodo === "POST") {
      const { corpo, erro } = await lerCorpo(request); if (erro) return erro;
      const v = validar(corpo); if (typeof v === "string") return json({ erro: v }, 400);
      const parcelas = Math.min(Math.max(1, Number(corpo.parcelas) || 1), 60);
      const ps = lerPartes(corpo.partes); if (typeof ps === "string") return json({ erro: ps }, 400);
      const t = travado(v.data, v.pago_em); if (t) return t;
      const ids = [];
      for (let i = 0; i < parcelas; i++) {
        const [a, m, d] = v.data.split("-").map(Number);
        const mesI = somarMes(`${a}-${String(m).padStart(2, "0")}`, i), data = `${mesI}-${String(Math.min(d, ultimoDia(mesI))).padStart(2, "0")}`;
        const pagoAqui = i === 0 && v.pago, multi = pagoAqui && ps && ps.length > 1;
        const pagoTotal = multi ? ps.reduce((a0, x) => a0 + x.valor_cent, 0) : null;
        const valor = parcelas > 1 ? Math.round(v.valor_cent / parcelas) + (i === 0 ? v.valor_cent - Math.round(v.valor_cent / parcelas) * parcelas : 0) : v.valor_cent;
        const r = await env.DB.prepare(`INSERT INTO fin_lanc(org_id,tipo,descricao,valor_cent,categoria,data,pago,pago_em,forma,contato,obs,origem,criado_por,criado_ms,atualizado_ms,conta_id,centro,valor_pago_cent,fora_conta)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,'${corpo.rapido ? "rapido" : "manual"}',?,?,?,?,?,?,${v.fora_conta})`).bind(orgId, v.tipo, parcelas > 1 ? `${v.descricao} (${i + 1}/${parcelas})` : v.descricao, valor,
          v.categoria, data, pagoAqui ? 1 : 0, pagoAqui ? v.pago_em : null, multi ? formaDasPartes(ps) : v.forma, v.contato, v.obs, quem, ms, ms, v.conta_id, v.centro, multi && pagoTotal !== valor ? pagoTotal : null).run();
        const id = r.meta?.last_row_id; ids.push(id);
        if (multi) await gravarPartes(id, ps);
      }
      const freq = FREQUENCIAS[corpo.frequencia] ? corpo.frequencia : corpo.repetir_todo_mes ? "mensal" : null;
      if (freq && parcelas === 1) {
        // Semanal: as próximas semanas do mês também precisam nascer (o mês fica "a gerar"), a partir do dia escolhido.
        const rr = await env.DB.prepare("INSERT INTO fin_recorrente(org_id,tipo,descricao,valor_cent,categoria,dia,ativo,ultimo_mes,criado_ms,freq,inicio_mes,dia_semana,ate_mes,forma,contato,centro,conta_id,inicio_data) VALUES(?,?,?,?,?,?,1,?,?,?,?,?,?,?,?,?,?,?)")
          .bind(orgId, v.tipo, v.descricao, v.valor_cent, v.categoria, Number(v.data.slice(8)), freq === "semanal" ? null : mesDe(v.data), ms, freq, mesDe(v.data), new Date(v.data + "T12:00:00Z").getUTCDay(), mesValido(corpo.ate_mes) ? corpo.ate_mes : null, v.forma, v.contato, v.centro, v.conta_id, v.data).run();
        // O lançamento de hoje já é a primeira ocorrência: liga ao recorrente para não duplicar.
        const prim = { id: rr.meta?.last_row_id, freq };
        await env.DB.prepare("UPDATE fin_lanc SET recorrente_id=?, chave_externa=? WHERE id=?").bind(prim.id, chaveRec(prim, v.data), ids[0]).run().catch(() => { });
        if (freq === "semanal") await gerarRecorrentes(env, orgId, mesDe(v.data), ms);
      }
      await gravarControle(ids, corpo);
      if (v.pago) await env.DB.prepare("UPDATE fin_lanc SET confirmado_por=?, confirmado_ms=? WHERE id=?").bind(quemNome, ms, ids[0]).run();
      await registrar("criou", ids[0], { tipo: v.tipo, descricao: v.descricao, valor: v.valor_cent, data: v.data, pago: v.pago, parcelas, freq });
      return json({ ok: true, ids }, 201);
    }
  }
  if (partes[0] === "lancamentos" && /^\d+$/.test(partes[1] || "")) {
    const id = Number(partes[1]);
    const atual = await env.DB.prepare("SELECT * FROM fin_lanc WHERE id=? AND org_id=?").bind(id, orgId).first();
    if (!atual) return json({ erro: "Lançamento não encontrado." }, 404);
    if (partes[2] === "pagar" && metodo === "POST") {
      const { corpo } = await lerCorpo(request);
      const pago = corpo?.desfazer ? 0 : 1, quando = pago ? (dataValida(corpo?.data) ? corpo.data : hoje) : null;
      if (quando && quando > somarDiasF(hoje, 1)) return json({ erro: "A data do pagamento não pode ser no futuro." }, 400);
      const t = travado(atual.pago_em, quando); if (t) return t;
      const ps = pago ? lerPartes(corpo?.partes) : null; if (typeof ps === "string") return json({ erro: ps }, 400);
      const multi = ps && ps.length > 1;
      const vp = multi ? ps.reduce((a0, x) => a0 + x.valor_cent, 0) : pago && corpo?.valor_pago !== undefined && corpo.valor_pago !== "" ? centavos(corpo.valor_pago) : null;
      const forma = multi ? formaDasPartes(ps) : re(corpo?.forma, 30) || (ps && ps[0]?.forma) || null;
      await env.DB.prepare("UPDATE fin_lanc SET pago=?, pago_em=?, forma=COALESCE(?,forma), valor_pago_cent=?, conta_id=COALESCE(?, conta_id), atualizado_ms=? WHERE id=? AND org_id=?")
        .bind(pago, quando, forma, vp !== null && vp > 0 && vp !== atual.valor_cent ? Math.abs(vp) : null, pago && Number(corpo?.conta_id) > 0 ? Number(corpo.conta_id) : !multi && ps && ps[0]?.conta_id ? ps[0].conta_id : null, ms, id, orgId).run();
      await gravarPartes(id, multi ? ps : null);
      await env.DB.prepare("UPDATE fin_lanc SET confirmado_por=?, confirmado_ms=? WHERE id=?").bind(pago ? quemNome : null, pago ? ms : null, id).run();
      await registrar(pago ? (atual.tipo === "ENTRADA" ? "recebeu" : "pagou") : "desfez pagamento", id, { descricao: atual.descricao, data: quando, forma, valor: vp ?? atual.valor_cent });
      return json({ ok: true });
    }
    if (partes[2] === "historico" && metodo === "GET") return json({ historico: (await env.DB.prepare("SELECT * FROM fin_log WHERE org_id=? AND lanc_id=? ORDER BY ms DESC LIMIT 100").bind(orgId, id).all()).results || [] });
    if (metodo === "PUT" && !partes[2]) {
      const { corpo, erro } = await lerCorpo(request); if (erro) return erro;
      const v = validar({ ...atual, valor: atual.valor_cent / 100, ...corpo, forma: corpo.forma !== undefined ? corpo.forma : atual.forma }); if (typeof v === "string") return json({ erro: v }, 400);
      const t = travado(atual.data, atual.pago_em, v.data, v.pago_em); if (t) return t;
      if (corpo.fora_conta === undefined) v.fora_conta = atual.fora_conta ? 1 : 0;
      await env.DB.prepare("UPDATE fin_lanc SET tipo=?,descricao=?,valor_cent=?,categoria=?,data=?,pago=?,pago_em=?,forma=?,contato=?,obs=?,conta_id=?,centro=?,fora_conta=?,atualizado_ms=? WHERE id=? AND org_id=?")
        .bind(v.tipo, v.descricao, v.valor_cent, v.categoria, v.data, v.pago, v.pago_em, v.forma, v.contato, v.obs, v.conta_id, v.centro, v.fora_conta, ms, id, orgId).run();
      if (!v.pago) await gravarPartes(id, null);
      await gravarControle([id], corpo);
      if (v.pago && !atual.pago) await env.DB.prepare("UPDATE fin_lanc SET confirmado_por=?, confirmado_ms=? WHERE id=?").bind(quemNome, ms, id).run();
      else if (!v.pago && atual.pago) await env.DB.prepare("UPDATE fin_lanc SET confirmado_por=NULL, confirmado_ms=NULL WHERE id=?").bind(id).run();
      const mudou = Object.fromEntries(["descricao", "valor_cent", "categoria", "data", "pago", "pago_em", "forma", "contato"].filter(c => String(atual[c] ?? "") !== String(v[c] ?? "")).map(c => [c, [atual[c], v[c]]]));
      await registrar("editou", id, mudou);
      return json({ ok: true });
    }
    if (metodo === "DELETE" && !partes[2]) {
      const t = travado(atual.data, atual.pago_em); if (t) return t;
      await env.DB.prepare("DELETE FROM fin_lanc WHERE id=? AND org_id=?").bind(id, orgId).run();
      await env.DB.prepare("DELETE FROM fin_anexos WHERE org_id=? AND lanc_id=?").bind(orgId, id).run();
      await gravarPartes(id, null);
      await registrar("apagou", id, { descricao: atual.descricao, valor: atual.valor_cent, data: atual.data, pago: atual.pago });
      return json({ ok: true });
    }
  }
  // Sugestões: contas que já existiram (para lançar de novo sem digitar tudo).
  if (partes[0] === "sugestoes" && metodo === "GET") {
    const ls = (await env.DB.prepare("SELECT tipo, descricao, categoria, contato, valor_cent, forma, centro, data FROM fin_lanc WHERE org_id=? ORDER BY data DESC, id DESC LIMIT 1500").bind(orgId).all()).results || [];
    const vistos = new Map();
    for (const l of ls) { const d = l.descricao.replace(/\s*\(\d+\/\d+\)$/, "").replace(/\s*\((dinheiro|pix|cartão|cartao|transferência|boleto)[^)]*\)$/i, ""); const k = l.tipo + "|" + d.toLowerCase(); if (!vistos.has(k)) vistos.set(k, { ...l, descricao: d }); }
    return json({ sugestoes: [...vistos.values()].slice(0, 400) });
  }
  // Categorias próprias: criar, renomear (leva junto os lançamentos) e ocultar.
  if (partes[0] === "categorias") {
    if (metodo === "GET") {
      const uso = (await env.DB.prepare("SELECT tipo, categoria, COUNT(*) n, SUM(valor_cent) v FROM fin_lanc WHERE org_id=? GROUP BY tipo, categoria").bind(orgId).all()).results || [];
      const ocultas = (await env.DB.prepare("SELECT tipo, nome FROM fin_categorias WHERE org_id=? AND oculta=1").bind(orgId).all()).results || [];
      const cats = await categoriasDa();
      return json({ categorias: Object.fromEntries(["ENTRADA", "SAIDA"].map(t => [t, cats[t].map(nome => ({ nome, uso: (uso.find(u => u.tipo === t && u.categoria === nome) || {}).n || 0 }))])), ocultas });
    }
    const { corpo, erro } = await lerCorpo(request); if (erro) return erro;
    const tipo = corpo.tipo === "ENTRADA" ? "ENTRADA" : corpo.tipo === "SAIDA" ? "SAIDA" : null, nome = re(corpo.nome, 60);
    if (!tipo) return json({ erro: "Escolha se a categoria é de entrada ou de saída." }, 400);
    if (metodo === "POST") {
      if (!nome) return json({ erro: "Escreva o nome da categoria." }, 400);
      await env.DB.prepare("INSERT INTO fin_categorias(org_id,tipo,nome,oculta,criado_ms) VALUES(?,?,?,0,?) ON CONFLICT(org_id,tipo,nome) DO UPDATE SET oculta=0").bind(orgId, tipo, nome, ms).run();
      return json({ ok: true }, 201);
    }
    if (metodo === "PUT") {
      const de = re(corpo.de, 60), para = nome;
      if (!de || !para) return json({ erro: "Informe o nome atual e o novo." }, 400);
      const meses = (await env.DB.prepare("SELECT DISTINCT substr(COALESCE(pago_em,data),1,7) m FROM fin_lanc WHERE org_id=? AND tipo=? AND categoria=?").bind(orgId, tipo, de).all()).results || [];
      const f = meses.map(x => x.m).find(m => fechados.has(m)); if (f) return json({ erro: `Há lançamentos dessa categoria em ${nomeMes(f)}, que está fechado. Reabra o mês para renomear.`, codigo: "MES_FECHADO" }, 409);
      const n = await env.DB.prepare("UPDATE fin_lanc SET categoria=? WHERE org_id=? AND tipo=? AND categoria=?").bind(para, orgId, tipo, de).run();
      await env.DB.prepare("UPDATE fin_recorrente SET categoria=? WHERE org_id=? AND tipo=? AND categoria=?").bind(para, orgId, tipo, de).run();
      await env.DB.prepare("UPDATE OR REPLACE fin_orcamento SET categoria=? WHERE org_id=? AND tipo=? AND categoria=?").bind(para, orgId, tipo, de).run();
      await env.DB.prepare("INSERT INTO fin_categorias(org_id,tipo,nome,oculta,criado_ms) VALUES(?,?,?,0,?) ON CONFLICT(org_id,tipo,nome) DO UPDATE SET oculta=0").bind(orgId, tipo, para, ms).run();
      await env.DB.prepare("INSERT INTO fin_categorias(org_id,tipo,nome,oculta,criado_ms) VALUES(?,?,?,1,?) ON CONFLICT(org_id,tipo,nome) DO UPDATE SET oculta=1").bind(orgId, tipo, de, ms).run();
      await registrar("renomeou categoria", null, { tipo, de, para, lancamentos: n.meta?.changes || 0 });
      return json({ ok: true, alterados: n.meta?.changes || 0 });
    }
    if (metodo === "DELETE") {
      await env.DB.prepare("INSERT INTO fin_categorias(org_id,tipo,nome,oculta,criado_ms) VALUES(?,?,?,1,?) ON CONFLICT(org_id,tipo,nome) DO UPDATE SET oculta=1").bind(orgId, tipo, nome, ms).run();
      return json({ ok: true });
    }
  }
  // Fechamento do mês: trava o mês conferido; reabrir exige motivo e fica no histórico.
  if (partes[0] === "fechamento") {
    if (metodo === "GET") return json({ meses: (await env.DB.prepare("SELECT * FROM fin_fechamento WHERE org_id=? ORDER BY mes DESC").bind(orgId).all()).results || [],
      historico: (await env.DB.prepare("SELECT * FROM fin_log WHERE org_id=? AND acao IN ('fechou o mês','reabriu o mês') ORDER BY ms DESC LIMIT 50").bind(orgId).all()).results || [] });
    if (metodo === "POST") {
      const { corpo, erro } = await lerCorpo(request); if (erro) return erro;
      const mes = mesValido(corpo.mes) ? corpo.mes : null;
      if (!mes) return json({ erro: "Escolha o mês." }, 400);
      if (corpo.reabrir) {
        if (re(corpo.motivo).length < 5) return json({ erro: "Escreva o motivo para reabrir (fica registrado)." }, 400);
        await env.DB.prepare("UPDATE fin_fechamento SET fechado=0, obs=?, por=?, ms=? WHERE org_id=? AND mes=?").bind(re(corpo.motivo, 300), quem, ms, orgId, mes).run();
        await registrar("reabriu o mês", null, { mes, motivo: re(corpo.motivo, 300) });
        return json({ ok: true });
      }
      if (mes >= hoje.slice(0, 7)) return json({ erro: "Só dá para fechar um mês que já terminou." }, 400);
      await env.DB.prepare("INSERT INTO fin_fechamento(org_id,mes,fechado,obs,por,ms) VALUES(?,?,1,?,?,?) ON CONFLICT(org_id,mes) DO UPDATE SET fechado=1, obs=excluded.obs, por=excluded.por, ms=excluded.ms").bind(orgId, mes, re(corpo.obs, 300) || null, quem, ms).run();
      await registrar("fechou o mês", null, { mes, obs: re(corpo.obs, 300) });
      return json({ ok: true });
    }
  }
  // Orçamento mensal por categoria.
  if (partes[0] === "orcamento") {
    if (metodo === "GET") return json({ itens: (await env.DB.prepare("SELECT * FROM fin_orcamento WHERE org_id=? ORDER BY tipo DESC, categoria").bind(orgId).all()).results || [] });
    if (metodo === "PUT") {
      const { corpo, erro } = await lerCorpo(request); if (erro) return erro;
      await env.DB.prepare("DELETE FROM fin_orcamento WHERE org_id=?").bind(orgId).run();
      let n = 0;
      for (const x of (Array.isArray(corpo.itens) ? corpo.itens : []).slice(0, 200)) {
        const v = centavos(x.valor), tipo = x.tipo === "ENTRADA" ? "ENTRADA" : "SAIDA";
        if (!re(x.categoria) || !v || v <= 0) continue;
        await env.DB.prepare("INSERT OR REPLACE INTO fin_orcamento(org_id,tipo,categoria,valor_cent) VALUES(?,?,?,?)").bind(orgId, tipo, re(x.categoria, 60), v).run(); n++;
      }
      return json({ ok: true, itens: n });
    }
  }
  // ----- Comprovantes anexados
  if (partes[0] === "lancamentos" && /^\d+$/.test(partes[1] || "") && partes[2] === "anexos") {
    const id = Number(partes[1]);
    if (!(await env.DB.prepare("SELECT 1 FROM fin_lanc WHERE id=? AND org_id=?").bind(id, orgId).first())) return json({ erro: "Lançamento não encontrado." }, 404);
    if (metodo === "GET") return json({ anexos: (await env.DB.prepare("SELECT id, nome, tipo, tamanho, por, ms FROM fin_anexos WHERE org_id=? AND lanc_id=? ORDER BY id").bind(orgId, id).all()).results || [] });
    if (metodo === "POST") {
      const { corpo, erro } = await lerCorpo(request, 4_500_000); if (erro) return erro;
      const tipo = String(corpo.tipo || ""), dados = String(corpo.base64 || "").replace(/^data:[^,]+,/, "");
      if (!/^(image\/(jpeg|png|webp|heic)|application\/pdf)$/.test(tipo)) return json({ erro: "Envie foto (JPG, PNG) ou PDF." }, 400);
      if (!/^[A-Za-z0-9+/=\s]+$/.test(dados) || dados.length < 40) return json({ erro: "Arquivo inválido." }, 400);
      const tamanho = Math.floor(dados.replace(/\s/g, "").length * 3 / 4);
      if (tamanho > 3_000_000) return json({ erro: "Arquivo grande demais (máximo 3 MB)." }, 413);
      const n = (await env.DB.prepare("SELECT COUNT(*) n FROM fin_anexos WHERE org_id=? AND lanc_id=?").bind(orgId, id).first())?.n || 0;
      if (n >= 10) return json({ erro: "No máximo 10 arquivos por lançamento." }, 400);
      const r = await env.DB.prepare("INSERT INTO fin_anexos(org_id,lanc_id,nome,tipo,tamanho,dados,por,ms) VALUES(?,?,?,?,?,?,?,?)").bind(orgId, id, re(corpo.nome, 120) || "comprovante", tipo, tamanho, dados.replace(/\s/g, ""), quem, ms).run();
      await registrar("anexou comprovante", id, { nome: re(corpo.nome, 120), tamanho });
      return json({ ok: true, id: r.meta?.last_row_id }, 201);
    }
  }
  if (partes[0] === "anexos" && /^\d+$/.test(partes[1] || "")) {
    const a0 = await env.DB.prepare("SELECT * FROM fin_anexos WHERE id=? AND org_id=?").bind(Number(partes[1]), orgId).first();
    if (!a0) return json({ erro: "Arquivo não encontrado." }, 404);
    if (metodo === "DELETE") { await env.DB.prepare("DELETE FROM fin_anexos WHERE id=?").bind(a0.id).run(); await registrar("apagou comprovante", a0.lanc_id, { nome: a0.nome }); return json({ ok: true }); }
    const bin = Uint8Array.from(atob(a0.dados), c => c.charCodeAt(0));
    return new Response(bin, { headers: { "content-type": a0.tipo, "content-disposition": `inline; filename="${String(a0.nome).replace(/[^\w.\- ]/g, "_")}"`, "cache-control": "private, max-age=300", "x-content-type-options": "nosniff" } });
  }
  // ----- Extrato ou comprovante por foto: a IA lê e devolve as linhas para a pessoa conferir antes de lançar.
  if (partes[0] === "ler-foto" && metodo === "POST") {
    const { corpo, erro } = await lerCorpo(request, 6_000_000); if (erro) return erro;
    const tipo = String(corpo.tipo || ""), dados = String(corpo.base64 || "").replace(/^data:[^,]+,/, "").replace(/\s/g, "");
    if (!/^(image\/(jpeg|png|webp)|application\/pdf)$/.test(tipo)) return json({ erro: "Envie a foto (JPG ou PNG) ou o PDF do extrato ou comprovante." }, 400);
    if (dados.length > 5_500_000) return json({ erro: "Arquivo grande demais (máximo 4 MB)." }, 413);
    const envIA = await k.comIA(env, orgId);
    if (!String(envIA.OPENAI_API_KEY || "").trim()) return json({ erro: "A inteligência ainda não foi ligada (falta a chave da OpenAI em Integrações)." }, 400);
    const arquivo = tipo === "application/pdf" ? { type: "input_file", filename: "extrato.pdf", file_data: `data:application/pdf;base64,${dados}` } : { type: "input_image", image_url: `data:${tipo};base64,${dados}` };
    let d;
    try {
      d = await k.openai(envIA, "responses", { model: String(envIA.OPENAI_MODEL || "gpt-5.6-luna").trim(), max_output_tokens: 4000,
        instructions: `Você lê extratos bancários e comprovantes (Pix, TED, boleto) de empresas brasileiras. Devolva SÓ JSON: {"itens":[{"data":"AAAA-MM-DD","descricao":"texto curto","valor":123.45,"tipo":"ENTRADA"|"SAIDA","contato":"quem pagou ou recebeu, se aparecer","id_transacao":"se aparecer"}],"aviso":"algo que a pessoa deve conferir, ou vazio"}. Entrada = dinheiro que entrou na conta; saída = que saiu. Não invente: se não der para ler um valor ou data, deixe o item de fora e explique no aviso. Ano atual: ${hoje.slice(0, 4)}.`,
        input: [{ role: "user", content: [{ type: "input_text", text: "Leia os lançamentos deste arquivo." }, arquivo] }] }, { timeout: 90000 });
    } catch (e) { return json({ erro: e.message || "A IA não conseguiu ler agora. Tente de novo." }, 502); }
    const bruto = String(d?.output_text || (d?.output || []).flatMap(o => o.content || []).map(c => c.text || "").join(""));
    let r0; try { r0 = JSON.parse(bruto.slice(bruto.indexOf("{"), bruto.lastIndexOf("}") + 1)); } catch { return json({ erro: "Não consegui entender o arquivo. Tente uma foto mais nítida, reta e com boa luz." }, 422); }
    const itens = (Array.isArray(r0.itens) ? r0.itens : []).slice(0, 300).map(x => ({ data: dataValida(x.data) ? x.data : null, descricao: re(x.descricao, 160), valor_cent: Math.abs(centavos(x.valor) || 0), tipo: x.tipo === "ENTRADA" ? "ENTRADA" : "SAIDA", contato: re(x.contato, 120) || null, id_transacao: re(x.id_transacao, 80) || null }))
      .filter(x => x.data && x.descricao && x.valor_cent > 0);
    // Já lançado? (mesmo valor e data, ou mesmo número da transação)
    for (const x of itens) {
      const ja = await env.DB.prepare("SELECT id, descricao FROM fin_lanc WHERE org_id=? AND tipo=? AND COALESCE(valor_pago_cent, valor_cent)=? AND (COALESCE(pago_em, data)=? OR (? IS NOT NULL AND chave_externa=?)) LIMIT 1").bind(orgId, x.tipo, x.valor_cent, x.data, x.id_transacao, "foto:" + x.id_transacao).first();
      if (ja) x.ja_lancado = ja.descricao;
      x.categoria = categoriaProvavel(x.descricao, x.tipo);
    }
    return json({ itens, aviso: re(r0.aviso, 500) });
  }
  if (partes[0] === "importar-itens" && metodo === "POST") {
    const { corpo, erro } = await lerCorpo(request, 400000); if (erro) return erro;
    let novos = 0, repetidos = 0, travados = 0;
    for (const x of (Array.isArray(corpo.itens) ? corpo.itens : []).slice(0, 300)) {
      const v = validar({ tipo: x.tipo, descricao: x.descricao, valor: (Number(x.valor_cent) || 0) / 100, data: x.data, categoria: x.categoria, pago: true, pago_em: x.data, contato: x.contato, forma: x.forma });
      if (typeof v === "string") continue;
      if (fechados.has(v.data.slice(0, 7))) { travados++; continue; }
      const chave = x.id_transacao ? "foto:" + re(x.id_transacao, 80) : `foto:${v.tipo}:${v.data}:${v.valor_cent}:${v.descricao.toLowerCase().slice(0, 40)}`;
      const r = await env.DB.prepare(`INSERT OR IGNORE INTO fin_lanc(org_id,tipo,descricao,valor_cent,categoria,data,pago,pago_em,forma,contato,origem,chave_externa,criado_por,criado_ms,atualizado_ms) VALUES(?,?,?,?,?,?,1,?,?,?,'extrato',?,?,?,?)`)
        .bind(orgId, v.tipo, v.descricao, v.valor_cent, v.categoria, v.data, v.data, v.forma, v.contato, chave, quem, ms, ms).run();
      if (r.meta?.changes) novos++; else repetidos++;
    }
    await registrar("importou por foto", null, { novos, repetidos });
    return json({ ok: true, novos, repetidos, meses_fechados: travados });
  }
  // ----- Fluxo de caixa dos próximos meses: saldo de hoje + o que está para entrar e sair (lançado ou programado).
  if (partes[0] === "fluxo" && metodo === "GET") {
    const n = Math.min(24, Math.max(3, Number(url.searchParams.get("meses")) || 12));
    let saldoIni = null;
    try {
      const contas = (await env.DB.prepare("SELECT id FROM adm_contas WHERE org_id=? AND ativo=1").bind(orgId).all()).results || [];
      if (contas.length) { const { saldosNa } = await import("./administracao.js"); saldoIni = (await saldosNa(env, orgId, hoje)).reduce((a, x) => a + x.saldo_cent, 0); }
    } catch { saldoIni = null; }
    const meses = [];
    let saldo = saldoIni ?? 0;
    for (let i = 0; i < n; i++) {
      const mes = somarMes(hoje.slice(0, 7), i), fim = `${mes}-${String(ultimoDia(mes)).padStart(2, "0")}`;
      // Mês atual: inclui o que está vencido e não foi pago (ainda vai ter que entrar ou sair).
      const abertos = (await env.DB.prepare(`SELECT tipo, SUM(valor_cent) v FROM fin_lanc WHERE org_id=? AND pago=0 AND COALESCE(fora_conta,0)=0 AND data <= ? ${i ? "AND data >= ?" : ""} GROUP BY tipo`).bind(...(i ? [orgId, fim, mes + "-01"] : [orgId, fim])).all()).results || [];
      const prev = i ? await previstosDoMes(env, orgId, mes) : [];
      const ent = (abertos.find(x => x.tipo === "ENTRADA")?.v || 0) + prev.filter(x => x.tipo === "ENTRADA").reduce((a, x) => a + x.valor_cent, 0);
      const sai = (abertos.find(x => x.tipo === "SAIDA")?.v || 0) + prev.filter(x => x.tipo === "SAIDA").reduce((a, x) => a + x.valor_cent, 0);
      saldo += ent - sai;
      meses.push({ mes, rotulo: NOMES_MES[Number(mes.slice(5)) - 1] + "/" + mes.slice(2, 4), entradas: ent, saidas: sai, resultado: ent - sai, saldo_fim: saldoIni === null ? null : saldo });
    }
    const negativo = saldoIni === null ? null : meses.find(m0 => m0.saldo_fim < 0) || null;
    return json({ hoje, saldo_hoje: saldoIni, meses, primeiro_mes_negativo: negativo ? negativo.mes : null });
  }
  if (partes[0] === "historico" && metodo === "GET") return json({ historico: (await env.DB.prepare("SELECT * FROM fin_log WHERE org_id=? ORDER BY ms DESC LIMIT 300").bind(orgId).all()).results || [] });

  // Ganhos e gastos fixos: os que a empresa cadastrou (qualquer ramo) e, onde existirem, os aluguéis recebidos.
  if (partes[0] === "fixos" && metodo === "GET") {
    const rec = (await env.DB.prepare("SELECT * FROM fin_recorrente WHERE org_id=? AND ativo=1 ORDER BY tipo, descricao").bind(orgId).all()).results || [];
    const alug = (await env.DB.prepare("SELECT id, nome, unidade, aluguel_cent, condominio_cent, outras_cent, dia_venc, periodicidade, ativo FROM adm_locatarios WHERE org_id=? AND ativo=1 ORDER BY nome").bind(orgId).all().catch(() => null))?.results || [];
    const itens = [...rec.map(r0 => ({ origem: "fixo", id: r0.id, tipo: r0.tipo, nome: r0.descricao, valor_cent: r0.valor_cent, dia: r0.dia, freq: r0.freq || "mensal", dia_semana: r0.dia_semana, categoria: r0.categoria, contato: r0.contato, ate_mes: r0.ate_mes })),
      ...alug.map(a => ({ origem: "aluguel", id: a.id, tipo: "ENTRADA", nome: `Aluguel — ${a.nome}${a.unidade ? " (" + a.unidade + ")" : ""}`, valor_cent: (a.aluguel_cent || 0) + (a.condominio_cent || 0) + (a.outras_cent || 0), dia: a.dia_venc, freq: a.periodicidade === "semanal" ? "semanal" : "mensal", categoria: "Aluguéis recebidos", contato: a.nome }))];
    const mensal = i => i.freq === "semanal" ? i.valor_cent * 52 / 12 : i.freq === "quinzenal" ? i.valor_cent * 2 : i.freq === "bimestral" ? i.valor_cent / 2 : i.freq === "trimestral" ? i.valor_cent / 3 : i.freq === "semestral" ? i.valor_cent / 6 : i.freq === "anual" ? i.valor_cent / 12 : i.valor_cent;
    const somaM = t => Math.round(itens.filter(i => i.tipo === t).reduce((a, i) => a + mensal(i), 0));
    return json({ itens, por_mes: { ganhos: somaM("ENTRADA"), gastos: somaM("SAIDA"), saldo: somaM("ENTRADA") - somaM("SAIDA") } });
  }
  if (partes[0] === "recorrentes") {
    if (metodo === "GET" && !partes[1]) {
      // Cadastro das contas fixas: cada uma com quantos lançamentos já gerou, o último e o próximo em aberto.
      const rs = (await env.DB.prepare(`SELECT r.*, (SELECT COUNT(*) FROM fin_lanc l WHERE l.org_id=r.org_id AND l.recorrente_id=r.id) AS lancados,
        (SELECT MAX(COALESCE(l.pago_em,l.data)) FROM fin_lanc l WHERE l.org_id=r.org_id AND l.recorrente_id=r.id AND l.pago=1) AS ultimo_pago,
        (SELECT MIN(l.data) FROM fin_lanc l WHERE l.org_id=r.org_id AND l.recorrente_id=r.id AND l.pago=0) AS proximo_aberto
        FROM fin_recorrente r WHERE r.org_id=? ORDER BY r.ativo DESC, r.tipo DESC, r.descricao`).bind(orgId).all()).results || [];
      return json({ recorrentes: rs, frequencias: FREQUENCIAS });
    }
    if (metodo === "POST" && !partes[1]) {
      const { corpo, erro } = await lerCorpo(request); if (erro) return erro;
      const v = validar({ ...corpo, data: hoje }); if (typeof v === "string") return json({ erro: v }, 400);
      const dia = Math.min(Math.max(1, Number(corpo.dia) || 5), 31);
      const freq = FREQUENCIAS[corpo.frequencia] ? corpo.frequencia : "mensal";
      const inicioMes = mesValido(corpo.inicio_mes) ? corpo.inicio_mes : hoje.slice(0, 7);
      // Semanal começando neste mês: só de hoje em diante (não cria semanas que já passaram como contas vencidas).
      const inicioData = inicioMes <= hoje.slice(0, 7) ? hoje : inicioMes + "-01";
      const r = await env.DB.prepare("INSERT INTO fin_recorrente(org_id,tipo,descricao,valor_cent,categoria,dia,ativo,criado_ms,freq,inicio_mes,dia_semana,ate_mes,forma,contato,centro,inicio_data) VALUES(?,?,?,?,?,?,1,?,?,?,?,?,?,?,?,?)")
        .bind(orgId, v.tipo, v.descricao, v.valor_cent, v.categoria, dia, ms, freq, inicioMes, Number.isInteger(Number(corpo.dia_semana)) && corpo.dia_semana !== "" ? Math.min(6, Math.max(0, Number(corpo.dia_semana))) : 1,
          mesValido(corpo.ate_mes) ? corpo.ate_mes : null, v.forma, v.contato, v.centro, inicioData).run();
      await gerarRecorrentes(env, orgId, hoje.slice(0, 7), ms);
      return json({ ok: true, id: r.meta?.last_row_id }, 201);
    }
    if (/^\d+$/.test(partes[1] || "") && (metodo === "DELETE" || metodo === "PUT")) {
      const id = Number(partes[1]);
      const atual = await env.DB.prepare("SELECT * FROM fin_recorrente WHERE id=? AND org_id=?").bind(id, orgId).first();
      if (!atual) return json({ erro: "Não encontrado." }, 404);
      const corpo = metodo === "PUT" ? (await lerCorpo(request)).corpo || {} : {};
      // Voltou a valer depois de pausado: segue do mês atual; os meses em que ficou pausado não viram contas.
      const pularPausa = async rid => { const ant = somarMes(hoje.slice(0, 7), -1); await env.DB.prepare("UPDATE fin_recorrente SET ultimo_mes=CASE WHEN ultimo_mes IS NULL OR ultimo_mes < ? THEN ? ELSE ultimo_mes END WHERE id=?").bind(ant, ant, rid).run(); };
      // Editar o ganho ou gasto fixo (vale para os próximos meses; o que já foi lançado não muda).
      if (metodo === "PUT" && corpo.descricao !== undefined) {
        const v = validar({ tipo: atual.tipo, descricao: corpo.descricao, valor: corpo.valor, data: hoje, categoria: corpo.categoria ?? atual.categoria, contato: corpo.contato ?? atual.contato });
        if (typeof v === "string") return json({ erro: v }, 400);
        const dia = Math.min(Math.max(1, Number(corpo.dia) || atual.dia || 5), 31);
        await env.DB.prepare("UPDATE fin_recorrente SET descricao=?, valor_cent=?, categoria=?, contato=?, dia=?, ate_mes=?, ativo=1 WHERE id=?").bind(v.descricao, v.valor_cent, v.categoria, v.contato, dia, mesValido(corpo.ate_mes) ? corpo.ate_mes : null, id).run();
        if (FREQUENCIAS[corpo.frequencia]) await env.DB.prepare("UPDATE fin_recorrente SET freq=? WHERE id=?").bind(corpo.frequencia, id).run();
        if (corpo.dia_semana !== undefined && corpo.dia_semana !== "" && Number.isInteger(Number(corpo.dia_semana))) await env.DB.prepare("UPDATE fin_recorrente SET dia_semana=? WHERE id=?").bind(Math.min(6, Math.max(0, Number(corpo.dia_semana))), id).run();
        if (corpo.forma !== undefined) await env.DB.prepare("UPDATE fin_recorrente SET forma=? WHERE id=?").bind(re(corpo.forma, 40) || null, id).run();
        // Contas em aberto que ainda vão vencer seguem o novo valor (as pagas e as vencidas não mudam).
        if (corpo.atualizar_abertas) await env.DB.prepare("UPDATE fin_lanc SET valor_cent=?, descricao=?, categoria=? WHERE org_id=? AND recorrente_id=? AND pago=0 AND data >= ?").bind(v.valor_cent, v.descricao, v.categoria, orgId, id, hoje).run();
        if (!atual.ativo) await pularPausa(id);
        await registrar("editou ganho/gasto fixo", null, { de: { descricao: atual.descricao, valor: atual.valor_cent, dia: atual.dia }, para: { descricao: v.descricao, valor: v.valor_cent, dia } });
        return json({ ok: true });
      }
      // Excluir de vez: some do cadastro e das contas futuras em aberto; o que já foi pago (e o que venceu) fica no histórico.
      if (metodo === "DELETE" && url.searchParams.get("excluir") === "1") {
        const fut = await env.DB.prepare("DELETE FROM fin_lanc WHERE org_id=? AND recorrente_id=? AND pago=0 AND data >= ?").bind(orgId, id, hoje).run();
        await env.DB.prepare("UPDATE fin_lanc SET recorrente_id=NULL WHERE org_id=? AND recorrente_id=?").bind(orgId, id).run();
        await env.DB.prepare("DELETE FROM fin_recorrente WHERE id=? AND org_id=?").bind(id, orgId).run();
        await registrar("excluiu ganho/gasto fixo", null, { de: { descricao: atual.descricao, valor: atual.valor_cent } });
        return json({ ok: true, removidas: fut.meta?.changes || 0 });
      }
      const ativo = metodo === "PUT" ? (corpo.ativo ? 1 : 0) : 0;
      await env.DB.prepare("UPDATE fin_recorrente SET ativo=? WHERE id=? AND org_id=?").bind(ativo, id, orgId).run();
      if (ativo && !atual.ativo) await pularPausa(id);
      return json({ ok: true });
    }
  }
  if (partes[0] === "importar" && metodo === "POST") {
    const { corpo, erro } = await lerCorpo(request, 3_000_000); if (erro) return erro;
    const texto = String(corpo.conteudo || "");
    const itens = /<OFX>|<STMTTRN>/i.test(texto) ? lerOfx(texto) : lerCsv(texto);
    if (!itens.length) return json({ erro: "Não encontrei lançamentos neste arquivo. Use o extrato em OFX (Money/Quicken) ou CSV com colunas de data, descrição e valor." }, 400);
    let novos = 0, repetidos = 0, fechadosIgnorados = 0;
    for (const it of itens.slice(0, 5000)) {
      if (fechados.has(it.data.slice(0, 7))) { fechadosIgnorados++; continue; }
      const tipo = it.valor_cent > 0 ? "ENTRADA" : "SAIDA";
      const r = await env.DB.prepare(`INSERT OR IGNORE INTO fin_lanc(org_id,tipo,descricao,valor_cent,categoria,data,pago,pago_em,origem,chave_externa,criado_por,criado_ms,atualizado_ms)
        VALUES(?,?,?,?,?,?,1,?,'extrato',?,?,?,?)`).bind(orgId, tipo, it.descricao, Math.abs(it.valor_cent), categoriaProvavel(it.descricao, tipo), it.data, it.data, it.chave, k.sessao?.usuario?.email || null, ms, ms).run();
      if (r.meta?.changes) novos++; else repetidos++;
    }
    await registrar("importou extrato", null, { lidos: itens.length, novos, repetidos });
    return json({ ok: true, lidos: itens.length, novos, repetidos, meses_fechados: fechadosIgnorados });
  }
  if (partes[0] === "config" && metodo === "PUT") {
    const { corpo, erro } = await lerCorpo(request); if (erro) return erro;
    const emails = String(corpo.emails || "").split(/[\s,;]+/).filter(e => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)).slice(0, 5).join(", ");
    const moeda = MOEDAS[corpo.moeda] ? corpo.moeda : "BRL";
    await env.DB.prepare(`INSERT INTO fin_config(org_id,email_mensal,emails,moeda,atualizado_ms) VALUES(?,?,?,?,?)
      ON CONFLICT(org_id) DO UPDATE SET email_mensal=excluded.email_mensal, emails=excluded.emails, moeda=excluded.moeda, atualizado_ms=excluded.atualizado_ms`).bind(orgId, corpo.email_mensal ? 1 : 0, emails, moeda, ms).run();
    return json({ ok: true, emails, moeda });
  }
  if (partes[0] === "analise" && metodo === "POST") {
    const mes = mesPedido(), r = await resumoDoMes(env, orgId, mes, ms);
    if (!r.lancamentos) return json({ analise: "Ainda não há lançamentos neste mês para analisar." });
    try { return json({ analise: await analiseDaIA(await k.comIA(env, orgId), k.openai, r, (await config()).moeda) || "A inteligência ainda não foi ligada (falta a chave da OpenAI em Integrações)." }); }
    catch (e) { return json({ erro: e.message || "A IA não respondeu agora. Tente de novo." }, 502); }
  }
  if (partes[0] === "relatorio.pdf" && metodo === "GET") {
    const mes = mesPedido(), r = await resumoDoMes(env, orgId, mes, ms), c = await config();
    const pdf = pdfDoRelatorio(r, await empresa(), c.moeda || "BRL", "");
    return new Response(pdf, { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="financeiro-${mes}.pdf"`, "cache-control": "no-store" } });
  }
  if (partes[0] === "exportar.csv" && metodo === "GET") {
    const mes = mesPedido();
    const lista = (await env.DB.prepare("SELECT * FROM fin_lanc WHERE org_id=? AND data BETWEEN ? AND ? ORDER BY data, id").bind(orgId, mes + "-01", mes + "-" + ultimoDia(mes)).all()).results || [];
    const esc = v => { const s = String(v ?? ""); return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const linhas = ["Data;Tipo;Descrição;Categoria;Valor;Situação;Pago em;Forma;Contato", ...lista.map(l => [l.data.split("-").reverse().join("/"), l.tipo === "ENTRADA" ? "Entrada" : "Saída", l.descricao, l.categoria, (l.valor_cent / 100).toFixed(2).replace(".", ","), l.pago ? "Pago" : "Em aberto", l.pago_em ? l.pago_em.split("-").reverse().join("/") : "", l.forma, l.contato].map(esc).join(";"))];
    return new Response("﻿" + linhas.join("\r\n"), { headers: { "content-type": "text/csv; charset=UTF-8", "content-disposition": `attachment; filename="financeiro-${mes}.csv"` } });
  }
  // ----- DRE mês a mês e o pacote para o contador.
  if (partes[0] === "dre" && !partes[1] && metodo === "GET") {
    const ate = mesValido(url.searchParams.get("ate")) ? url.searchParams.get("ate") : hoje.slice(0, 7);
    const de = mesValido(url.searchParams.get("de")) ? url.searchParams.get("de") : somarMes(ate, -5);
    if (de > ate) return json({ erro: "O mês inicial é depois do final." }, 400);
    return json({ ...(await dreDoPeriodo(env, orgId, de, ate, url.searchParams.get("regime") === "caixa" ? "caixa" : "competencia")), moeda: (await config()).moeda || "BRL" });
  }
  if (partes[0] === "dre" && partes[1] === "grupo" && metodo === "PUT") {
    const { corpo, erro } = await lerCorpo(request); if (erro) return erro;
    const tipo = corpo.tipo === "ENTRADA" ? "ENTRADA" : "SAIDA", cat = re(corpo.categoria, 60);
    if (!cat || !GRUPOS_DRE[corpo.grupo]) return json({ erro: "Escolha a categoria e o grupo." }, 400);
    await env.DB.prepare("INSERT INTO fin_dre_grupos(org_id,tipo,categoria,grupo) VALUES(?,?,?,?) ON CONFLICT(org_id,tipo,categoria) DO UPDATE SET grupo=excluded.grupo").bind(orgId, tipo, cat, corpo.grupo).run();
    await registrar("mudou o grupo da DRE", null, `${cat}: ${GRUPOS_DRE[corpo.grupo]}`);
    return json({ ok: true });
  }
  if (partes[0] === "contador" && metodo === "GET") {
    const ate = mesValido(url.searchParams.get("ate")) ? url.searchParams.get("ate") : mesValido(url.searchParams.get("mes")) ? url.searchParams.get("mes") : hoje.slice(0, 7);
    const de = mesValido(url.searchParams.get("de")) ? url.searchParams.get("de") : ate;
    const dreC = await dreDoPeriodo(env, orgId, de, ate, "competencia"), dreX = await dreDoPeriodo(env, orgId, de, ate, "caixa");
    const v = c => c == null ? "" : Math.round(c) / 100;
    const linhasDre = d => [["Conta", ...d.meses.map(m => nomeMes(m)), "Total"], ...d.estrutura.flatMap(l => [[l.nome, ...d.meses.map(m => v(l.meses[m])), v(l.total)], ...(l.contas || []).map(c0 => ["    " + c0.categoria, ...d.meses.map(m => v(c0.meses[m])), v(c0.total)])])];
    const ini = de + "-01", fim = ate + "-" + ultimoDia(ate);
    const lancs = (await env.DB.prepare(`SELECT l.*, (SELECT COUNT(*) FROM fin_anexos a WHERE a.org_id=l.org_id AND a.lanc_id=l.id) AS anexos, c.nome AS conta_nome FROM fin_lanc l LEFT JOIN adm_contas c ON c.id=l.conta_id
      WHERE l.org_id=? AND ((l.data BETWEEN ? AND ?) OR (l.pago_em BETWEEN ? AND ?) OR (COALESCE(l.competencia,'') BETWEEN ? AND ?)) ORDER BY l.data, l.id LIMIT 20000`).bind(orgId, ini, fim, ini, fim, de, ate).all().catch(async () => (await env.DB.prepare(`SELECT l.*, 0 AS anexos, NULL AS conta_nome FROM fin_lanc l WHERE l.org_id=? AND ((l.data BETWEEN ? AND ?) OR (l.pago_em BETWEEN ? AND ?)) ORDER BY l.data LIMIT 20000`).bind(orgId, ini, fim, ini, fim).all()))).results || [];
    const ajustes = new Map(((await env.DB.prepare("SELECT * FROM fin_dre_grupos WHERE org_id=?").bind(orgId).all()).results || []).map(x => [`${x.tipo}|${x.categoria}`, x.grupo]));
    const grupoDe = l => GRUPOS_DRE[ajustes.get(`${l.tipo}|${l.categoria || "Sem categoria"}`) || grupoSugerido(l.tipo, l.categoria)];
    const data = d => d ? String(d).slice(0, 10).split("-").reverse().join("/") : "";
    const abertas = lancs.filter(l => !l.pago);
    const xlsx = gerarXlsxF([
      { nome: "DRE competência", titulo: "DRE — regime de competência", subtitulo: de === ate ? nomeMes(de) : `${nomeMes(de)} a ${nomeMes(ate)}`, moeda: "numeros", linhas: linhasDre(dreC), larguras: [48, ...dreC.meses.map(() => 16), 16] },
      { nome: "DRE caixa", titulo: "DRE — regime de caixa", subtitulo: de === ate ? nomeMes(de) : `${nomeMes(de)} a ${nomeMes(ate)}`, moeda: "numeros", linhas: linhasDre(dreX), larguras: [48, ...dreX.meses.map(() => 16), 16] },
      { nome: "Lançamentos", titulo: "Lançamentos", colunasTexto: [1], linhas: [["ID", "Competência", "Vencimento", "Pagamento", "Tipo", "Categoria", "Grupo na DRE", "Descrição", "Cliente/fornecedor", "Centro de custo", "Conta", "Forma", "Valor previsto", "Valor pago", "Situação", "Fora da conta", "Anexos", "Lançado por", "Confirmado por", "Observação"],
        ...lancs.map(l => [l.id, l.competencia || String(l.data).slice(0, 7), data(l.data), data(l.pago_em), l.tipo === "ENTRADA" ? "Entrada" : "Saída", l.categoria || "", grupoDe(l), l.descricao, l.contato || "", l.centro || "", l.conta_nome || "", l.forma || "",
          v(l.valor_cent), l.pago ? v(l.valor_pago_cent ?? l.valor_cent) : "", l.pago ? (l.tipo === "ENTRADA" ? "Recebido" : "Pago") : (l.data < hoje ? "Vencido" : "Em aberto"), l.fora_conta ? "sim" : "", l.anexos || 0, l.criado_por || "", l.confirmado_por || "", l.obs || ""])],
        larguras: [8, 11, 11, 11, 8, 26, 34, 44, 26, 18, 16, 14, 13, 13, 11, 8, 8, 24, 24, 30] },
      { nome: "Em aberto", titulo: "Contas em aberto", linhas: [["Vencimento", "Tipo", "Descrição", "Cliente/fornecedor", "Valor", "Situação"], ...abertas.map(l => [data(l.data), l.tipo === "ENTRADA" ? "A receber" : "A pagar", l.descricao, l.contato || "", v(l.valor_cent), l.data < hoje ? "Vencido" : "Em aberto"])], larguras: [12, 11, 44, 26, 13, 11] }
    ], { empresa: (await env.DB.prepare("SELECT nome FROM plt_organizacoes WHERE id=?").bind(orgId).first().catch(() => null))?.nome || "", subtitulo: de === ate ? nomeMes(de) : `${nomeMes(de)} a ${nomeMes(ate)}` });
    await registrar("baixou o pacote do contador", null, `${de} a ${ate}`);
    return new Response(xlsx, { headers: { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "content-disposition": `attachment; filename="contabilidade-${de === ate ? de : de + "_" + ate}.xlsx"`, "cache-control": "no-store" } });
  }
  return json({ erro: "Rota não encontrada." }, 404);
}

// Cron diário: recorrentes do mês e, no dia 1 (a partir das 8h), o relatório do mês anterior por e-mail com o PDF.
export async function financeiroDoCron(env, k) {
  await garantirFinanceiro(env);
  const ms = k.agora(env), hoje = hojeLocal(ms), mes = hoje.slice(0, 7);
  const orgs = (await env.DB.prepare("SELECT DISTINCT org_id FROM fin_recorrente WHERE ativo=1 AND (ultimo_mes IS NULL OR ultimo_mes < ?) LIMIT 200").bind(mes).all()).results || [];
  for (const { org_id } of orgs) await gerarRecorrentes(env, org_id, mes, ms).catch(e => console.error("fin recorrentes", e?.message));
  const horaLocal = new Date(ms - 3 * 3600000).getUTCHours();
  if (hoje.slice(8) !== "01" || horaLocal < 8 || !k.emailConfigurado()) return { recorrentes: orgs.length, enviados: 0 };
  const anterior = somarMes(mes, -1);
  // Só empresas que usam o financeiro (têm lançamento no mês anterior) e ainda não receberam este relatório.
  const alvos = (await env.DB.prepare(`SELECT DISTINCT l.org_id FROM fin_lanc l LEFT JOIN fin_config c ON c.org_id=l.org_id
    WHERE l.data BETWEEN ? AND ? AND COALESCE(c.email_mensal,1)=1 AND COALESCE(c.ultimo_envio,'') < ? LIMIT 10`).bind(anterior + "-01", anterior + "-31", anterior).all()).results || [];
  let enviados = 0;
  for (const { org_id } of alvos) {
    try {
      const c = (await env.DB.prepare("SELECT * FROM fin_config WHERE org_id=?").bind(org_id).first()) || {};
      const moeda = c.moeda || "BRL", empresa = (await env.DB.prepare("SELECT nome FROM plt_organizacoes WHERE id=?").bind(org_id).first().catch(() => null))?.nome || "";
      const r = await resumoDoMes(env, org_id, anterior, ms);
      const analise = await analiseDaIA(await k.comIA(env, org_id), k.openai, r, moeda).catch(() => "");
      const pdf = pdfDoRelatorio(r, empresa, moeda, analise);
      const para = String(c.emails || "").split(/,\s*/).filter(Boolean);
      const destinos = para.length ? para : await k.responsaveis(org_id);
      const texto = textoDoRelatorio(r, empresa, moeda) + (analise ? "\n\nLeitura da DENIA:\n" + analise : "") + (k.base ? `\n\nVeja no painel: ${k.base}/app#/financeiro` : "") + "\n\nO relatório completo, com os gráficos, está no PDF anexo.";
      const anexo = { nome: `financeiro-${anterior}.pdf`, base64: paraBase64(pdf) };
      for (const e of destinos) if (await k.enviarEmail(e, `DENIA — resumo financeiro de ${r.nome}${empresa ? " (" + empresa + ")" : ""}`, texto, [anexo])) enviados++;
      await env.DB.prepare(`INSERT INTO fin_config(org_id,email_mensal,ultimo_envio,atualizado_ms) VALUES(?,1,?,?) ON CONFLICT(org_id) DO UPDATE SET ultimo_envio=excluded.ultimo_envio`).bind(org_id, anterior, ms).run();
    } catch (e) { console.error("fin relatório", org_id, e?.message); }
  }
  return { recorrentes: orgs.length, enviados };
}
