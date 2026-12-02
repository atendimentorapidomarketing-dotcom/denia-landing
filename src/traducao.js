// DENIA — tradução automática da interface.
//
// Os dicionários fixos (public/assets/i18n/<idioma>.json) cobrem só parte dos textos. O resto é traduzido aqui,
// aos poucos, pela IA da plataforma (modelo barato, uma vez por texto e idioma: custo único de poucos dólares),
// guardado no banco e servido em GET /api/i18n/<idioma>. O navegador junta: o dicionário fixo vale primeiro.
// Só textos do catálogo (src/i18n-fonte.js, gerado por scripts/i18n.mjs) entram: ninguém consegue pedir
// tradução de texto qualquer, nem gastar a IA de fora.
import FONTE from "./i18n-fonte.js";

export const IDIOMAS_AUTO = ["en", "es", "fr", "de", "it", "ja", "hi"];
const NOMES = { en: "English (US)", es: "Spanish (Latin America)", fr: "French (France)", de: "German", it: "Italian", ja: "Japanese", hi: "Hindi" };
const MODELO = "gpt-5-mini";
const LOTE = 50;          // textos por chamada
const PARALELO = 6;       // chamadas ao mesmo tempo, por rodada do cron
const MAX_ERROS = 3;      // depois disso o texto fica em português (não gasta mais)

const DDL = "CREATE TABLE IF NOT EXISTS plt_i18n (idioma TEXT NOT NULL, tipo TEXT NOT NULL, chave TEXT NOT NULL, traducao TEXT, erros INTEGER NOT NULL DEFAULT 0, criado_ms INTEGER NOT NULL, PRIMARY KEY (idioma, tipo, chave))";
const prontos = new WeakSet();
async function garantir(env) {
  if (prontos.has(env.DB)) return;
  await env.DB.prepare(DDL).run();
  prontos.add(env.DB);
}

// Marcadores {0}, {1}… e tags HTML (com os links) precisam voltar iguais.
const marcadores = s => (String(s).match(/\{\d+\}/g) || []).sort().join(",");
const tags = s => (String(s).match(/<\/?[a-z][a-z0-9]*\b[^>]*>/gi) || []).map(t => t.replace(/\s+/g, " ").replace(/\s(class|style|target|rel)="[^"]*"/g, "").toLowerCase()).sort().join("|");
export function traducaoValida(tipo, original, traducao) {
  if (typeof traducao !== "string") return false;
  const t = traducao.trim();
  if (!t || t.length > Math.max(80, original.length * 4)) return false;
  if (marcadores(original) !== marcadores(t)) return false;
  if (tipo === "h") { if (tags(original) !== tags(t)) return false; }
  else if (/<[a-z/][^>]*>/i.test(t) && !/<[a-z/][^>]*>/i.test(original)) return false;
  return true;
}

const INSTRUCOES = idioma => `You translate the user interface of DENIA, a Brazilian SaaS platform (AI assistant for WhatsApp, marketing, Google Business Profile, scheduling, finance) from Brazilian Portuguese to ${NOMES[idioma]}.
Rules:
- Return a JSON object with exactly the same keys as the input, each value being the translation of that text.
- Keep it short and natural, as in a modern app UI. Keep the same tone and capitalization style, and the same punctuation at the end.
- Keep placeholders like {0}, {1} exactly as they are. Keep HTML tags and their attributes exactly as they are; translate only the visible text.
- Do not translate: DENIA, WhatsApp, Instagram, Facebook, Google, Meta, Telegram, Pix, CPF, CNPJ, LGPD, OpenAI, URLs, e-mails, code.
- Brazilian money stays as R$. Do not add explanations.`;

// Escolhe os próximos textos sem tradução (inglês e espanhol primeiro) e traduz alguns lotes.
export async function traduzirPendentes(env, { openai, idiomas = IDIOMAS_AUTO, lotes = PARALELO } = {}) {
  if (!String(env.OPENAI_API_KEY || "").trim() || typeof openai !== "function") return { traduzidos: 0, motivo: "sem_openai" };
  await garantir(env);
  const tarefas = [];
  for (const idioma of idiomas) {
    if (tarefas.length >= lotes) break;
    const feitos = new Set(((await env.DB.prepare("SELECT tipo, chave FROM plt_i18n WHERE idioma=? AND (traducao IS NOT NULL OR erros>=?)").bind(idioma, MAX_ERROS).all())?.results || []).map(r => r.tipo + "\u0001" + r.chave));
    const pendentes = (FONTE.faltam[idioma] || []).map(i => FONTE.itens[i]).filter(x => x && !feitos.has(x[0] + "\u0001" + x[1]));
    for (let i = 0; i < pendentes.length && tarefas.length < lotes; i += LOTE) tarefas.push({ idioma, itens: pendentes.slice(i, i + LOTE) });
  }
  if (!tarefas.length) return { traduzidos: 0, motivo: "completo" };
  const resultados = await Promise.all(tarefas.map(t => traduzirLote(env, openai, t.idioma, t.itens).catch(e => { console.error("tradução", t.idioma, e?.message); return 0; })));
  return { traduzidos: resultados.reduce((a, b) => a + b, 0), lotes: tarefas.length };
}

async function traduzirLote(env, openai, idioma, itens) {
  const entrada = Object.fromEntries(itens.map((x, i) => [String(i + 1), x[2]]));
  const corpo = {
    model: MODELO, instructions: INSTRUCOES(idioma), reasoning: { effort: "minimal" },
    input: [{ role: "user", content: [{ type: "input_text", text: "Translate the values of this JSON:\n" + JSON.stringify(entrada) }] }],
    text: { format: { type: "json_object" } }, max_output_tokens: 12000, store: false
  };
  const d = await openai(env, "responses", corpo, { timeout: 120000 });
  let saida = {};
  try { saida = JSON.parse(textoDe(d)) || {}; } catch { saida = {}; }
  const t = Date.now();
  let ok = 0;
  const comandos = itens.map((x, i) => {
    const tr = saida[String(i + 1)];
    if (traducaoValida(x[0], x[2], tr)) {
      ok++;
      return env.DB.prepare("INSERT OR REPLACE INTO plt_i18n(idioma,tipo,chave,traducao,erros,criado_ms) VALUES(?,?,?,?,0,?)").bind(idioma, x[0], x[1], tr.trim(), t);
    }
    return env.DB.prepare("INSERT INTO plt_i18n(idioma,tipo,chave,traducao,erros,criado_ms) VALUES(?,?,?,NULL,1,?) ON CONFLICT(idioma,tipo,chave) DO UPDATE SET erros=erros+1").bind(idioma, x[0], x[1], t);
  });
  await env.DB.batch(comandos);
  return ok;
}
function textoDe(d) {
  if (typeof d?.output_text === "string" && d.output_text) return d.output_text;
  const partes = [];
  for (const o of d?.output || []) for (const c of o?.content || []) if (typeof c?.text === "string") partes.push(c.text);
  return partes.join("");
}

// O que já foi traduzido pela IA para um idioma, no formato dos dicionários ({t, h, p}).
export async function traducoesDoIdioma(env, idioma) {
  if (!IDIOMAS_AUTO.includes(idioma)) return null;
  await garantir(env);
  const d = { t: {}, h: {}, p: {} };
  const linhas = (await env.DB.prepare("SELECT tipo, chave, traducao FROM plt_i18n WHERE idioma=? AND traducao IS NOT NULL").bind(idioma).all())?.results || [];
  for (const r of linhas) if (d[r.tipo]) d[r.tipo][r.chave] = r.traducao;
  return d;
}

// Progresso por idioma (para o painel do administrador e para conferir).
export async function progressoDaTraducao(env) {
  await garantir(env);
  const feitos = Object.fromEntries(((await env.DB.prepare("SELECT idioma, COUNT(*) n FROM plt_i18n WHERE traducao IS NOT NULL GROUP BY idioma").all())?.results || []).map(r => [r.idioma, r.n]));
  return Object.fromEntries(IDIOMAS_AUTO.map(l => [l, { faltavam: (FONTE.faltam[l] || []).length, traduzidos: feitos[l] || 0 }]));
}
