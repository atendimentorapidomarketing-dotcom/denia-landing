// Ambiente de teste: D1 real (SQLite), KV em memória e mocks de Meta, OpenAI e Telegram.
import { DatabaseSync } from "node:sqlite";
import { createHmac } from "node:crypto";

let contadorModulo = 0;
// DENIA_BANCO_TESTE=servidor roda os mesmos testes no banco do servidor Node (Hostinger) em vez do imitador do D1.
const SERVIDOR = process.env.DENIA_BANCO_TESTE === "servidor" ? await import("../../servidor/banco.mjs") : null;

class Stmt {
  constructor(h, sql, args = []) { this.h = h; this.sql = sql; this.args = args; }
  bind(...a) { return new Stmt(this.h, this.sql, a); }
  _a() { this.h.checar(); if (this.h.estrito) this.args.forEach((v, i) => { if (v === undefined) throw new Error(`D1_TYPE_ERROR: Type 'undefined' not supported for value 'undefined' (parâmetro ${i + 1} de: ${this.sql.slice(0, 120)})`); }); return this.args.map(v => v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : v); }
  async first() { const r = this.h.db.prepare(this.sql).get(...this._a()); return r ? { ...r } : null; }
  async all() { return { results: this.h.db.prepare(this.sql).all(...this._a()).map(r => ({ ...r })) }; }
  async run() {
    const st = this.h.db.prepare(this.sql);
    if (/\breturning\b/i.test(this.sql) || /^\s*select\b/i.test(this.sql)) { const rows = st.all(...this._a()); return { meta: { changes: rows.length }, results: rows }; }
    const r = st.run(...this._a());
    return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }
}
export class D1Fake {
  constructor() { this.real = SERVIDOR ? new SERVIDOR.BancoD1(":memory:") : null; this.db = this.real ? this.real.db : new DatabaseSync(":memory:"); this.falhar = false; }
  checar() { if (this.falhar) throw new Error("D1_ERROR: account exceeded the free-tier daily row-read limit"); }
  prepare(sql) { if (this.real) { this.checar(); return this.real.prepare(sql); } return new Stmt(this, sql); }
  async batch(sts) { if (this.real) { this.checar(); return this.real.batch(sts); } return Promise.all(sts.map(s => s.run())); }
  async exec(sql) { this.checar(); return this.real ? this.real.exec(sql) : (this.db.exec(sql), { count: 1 }); }
  q(sql, ...a) { return this.db.prepare(sql).all(...a).map(r => ({ ...r })); }
}
export class KVFake {
  constructor(relogio = () => Date.now()) {
    this.m = new Map(); this.puts = 0; this.relogio = relogio;
    if (SERVIDOR) {
      const kv = new SERVIDOR.MemoriaKV(":memory:", () => this.relogio());
      Object.assign(this, { get: (...a) => kv.get(...a), put: (...a) => { this.puts++; return kv.put(...a); }, delete: (...a) => kv.delete(...a), list: (...a) => kv.list(...a) });
    }
  }
  async get(k) { const e = this.m.get(k); if (!e) return null; if (e.ate && this.relogio() > e.ate) { this.m.delete(k); return null; } return e.v; }
  async put(k, v, op = {}) { this.puts++; this.m.set(k, { v: String(v), ate: op.expirationTtl ? this.relogio() + op.expirationTtl * 1000 : 0 }); }
  async delete(k) { this.m.delete(k); }
}

export async function criarAmbiente({ inicio = "2026-10-07T14:00:00-03:00", env: extra = {} } = {}) {
  const mod = await import(new URL("../worker.js?t=" + (++contadorModulo), import.meta.url).href);
  const worker = mod.default;
  const amb = {
    agora: Date.parse(inicio), DB: Object.assign(new D1Fake(), { estrito: true }), KV: null,
    enviados: [], telegram: [], telegramMsgs: [], llm: [], plataforma: [], crmConsultas: [], crmResposta: null, llmCliente: null, llmPrestador: null, metaFalha: null, contador: 0, transcricoes: {}
  };
  amb.KV = new KVFake(() => amb.agora);
  amb.env = {
    DB: amb.DB, MEMORIA: amb.KV, OPENAI_API_KEY: "sk-test", WHATSAPP_TOKEN: "tok", WHATSAPP_VERIFY_TOKEN: "verify",
    PAINEL_SENHA: "senha-de-teste-123", TELEGRAM_BOT_TOKEN: "tg", TELEGRAM_CHAT_ID: "1", JANELA_AGRUPAMENTO_MS: "0",
    // Testes rodam como no plano pago (limite alto); o teste do limite usa LIMITE_CHAMADAS baixo.
    LIMITE_CHAMADAS: "1000",
    // Os cenários antigos testam o caminho do marceneiro; os da média pela tabela ligam com MARCENARIA_ESTIMATIVA: "sim".
    MARCENARIA_ESTIMATIVA: "nao", __agora: () => amb.agora, ...extra
  };
  amb.registro = [];
  globalThis.fetch = async (url, op = {}) => {
    url = String(url);
    // Ligação (Twilio): registra para quem e o que a DENIA falou.
    if (url.startsWith("https://api.twilio.com/")) { const f = new URLSearchParams(String(op.body || "")); amb.registro.push({ canal: "ligacao", para: String(f.get("To") || "").replace(/\D/g, ""), texto: String(f.get("Twiml") || "").replace(/<[^>]+>/g, " ") }); return new Response(JSON.stringify({ sid: "CA1" }), { status: 201, headers: { "content-type": "application/json" } }); }
    const corpo = op.body && typeof op.body === "string" ? JSON.parse(op.body) : op.body;
    const resp = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
    if (url.includes("/messages") && url.includes("graph.facebook.com")) {
      const falha = amb.metaFalha?.(corpo);
      if (falha) return resp({ error: falha }, 400);
      const id = "wamid.out." + (++amb.contador);
      amb.enviados.push({ id, to: corpo.to, type: corpo.type, texto: corpo.text?.body || corpo.template?.name || corpo[corpo.type]?.id, corpo });
      return resp({ messages: [{ id }] });
    }
    if (url.includes("graph.facebook.com") && url.endsWith("/media") && op.method === "POST") { amb.uploads = (amb.uploads || 0) + 1; return resp({ id: "media-up-" + amb.uploads }); }
    if (url.includes("/audio/speech")) { (amb.tts = amb.tts || []).push(JSON.parse(op.body)); return new Response(new Uint8Array([9, 9, 9]), { status: 200, headers: { "content-type": "audio/ogg" } }); }
    if (url.includes("graph.facebook.com")) return resp({ url: "https://media.test/" + url.split("/").pop(), mime_type: "audio/ogg" });
    if (url.startsWith("https://media.test/")) return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "audio/ogg" } });
    if (url.includes("/audio/transcriptions")) return resp({ text: amb.transcricaoAtual || "áudio" });
    if (url.includes("api.openai.com/v1/responses") && !corpo.instructions) {
      // Estudo na internet (web_search): texto livre, sem JSON.
      amb.llm.push({ papel: "web", entrada: String(corpo.input), modelo: corpo.model, ferramentas: corpo.tools });
      return resp({ output_text: amb.llmWeb ? amb.llmWeb(String(corpo.input)) : "- Regra de teste com tamanho suficiente." });
    }
    if (url.includes("api.openai.com/v1/responses") && amb.openaiRecusa?.(corpo)) return resp({ error: { message: amb.openaiRecusa(corpo) } }, 400);
    if (url.includes("api.openai.com/v1/responses")) {
      const entrada = corpo.input[0].content[0].text;
      const papel = corpo.instructions.startsWith("Você é a DENIA") ? "cliente" : corpo.instructions.startsWith("Você trabalha") ? "prestador" : "outro";
      amb.llm.push({ papel, entrada, modelo: corpo.model, instrucoes: corpo.instructions, esforco: corpo.reasoning && corpo.reasoning.effort });
      const fn = papel === "cliente" ? amb.llmCliente : papel === "prestador" ? amb.llmPrestador : (corpo.instructions.startsWith("Você analisa conversas") && amb.llmAprendizado) || (corpo.instructions.startsWith("Você cuida do acompanhamento") && amb.llmRevisao) || (corpo.instructions.startsWith("Você é a memória") && amb.llmMemoria) || (corpo.instructions.startsWith("Você é da equipe da Central") && amb.llmProfAgendado) || (corpo.instructions.startsWith("Você é a mentora") && amb.llmAtendentes) || (corpo.instructions.startsWith("Você é a supervisora") && amb.llmEstudo) || (corpo.instructions.startsWith("Você é a atendente virtual do guia") && amb.llmGuia) || (corpo.instructions.startsWith("Você coordena a Central") && amb.llmEquipe) || (corpo.instructions.startsWith("Você identifica de qual atendimento") && amb.llmIdentifica) || (corpo.instructions.startsWith("Você é uma avaliadora") && amb.llmAvaliador) || (corpo.instructions.startsWith("Você é a REVISORA") && amb.llmRevisora) || (corpo.instructions.startsWith("Você é a treinadora") && amb.llmTreinadora) || (corpo.instructions.startsWith("Você interpreta um CLIENTE") && amb.llmClienteSimulado) || (corpo.instructions.startsWith("Você é a juíza") && amb.llmJuiza) || (corpo.instructions.startsWith("Você é a estrategista") && amb.llmEstrategista) || (() => ({ analise: "ok", descricao: "ok" }));
      if (!fn) throw new Error("LLM não esperado: " + papel);
      const out = fn(entrada);
      if (out instanceof Error) return resp({ error: { message: out.message } }, 500);
      return resp({ output: [{ content: [{ type: "output_text", text: JSON.stringify(out) }] }] });
    }
    if (url.startsWith("https://plataforma.test/")) { amb.plataforma.push({ headers: op.headers, corpo }); return resp({ ok: true, cliente_id: 77, os_id: 88 }); }
    if (url.startsWith("https://crm.test/")) { amb.crmConsultas.push(url); return resp(amb.crmResposta || {}); }
    if (url.includes("api.telegram.org")) {
      const metodo = url.split("/").pop();
      if (metodo === "getWebhookInfo") return resp({ ok: true, result: { url: amb.tgWebhook || "" } });
      if (metodo === "getMe") return resp({ ok: true, result: { username: "denia_central_bot", can_read_all_group_messages: !amb.tgPrivacidade } });
      if (metodo.startsWith("getChat")) return resp({ ok: true, result: { title: "Central" } });
      if (metodo === "setWebhook") { amb.tgWebhook = corpo.url; amb.tgSegredo = corpo.secret_token; return resp({ ok: true }); }
      const id = 9000 + amb.telegram.length;
      amb.telegram.push(corpo.text); amb.telegramMsgs.push({ id, texto: corpo.text, responde: corpo.reply_to_message_id || null });
      return resp({ ok: true, result: { message_id: id } });
    }
    throw new Error("fetch inesperado: " + url);
  };
  const executar = async (req) => {
    const pend = [];
    const ctx = { waitUntil: p => pend.push(p) };
    const r = await worker.fetch(req, amb.env, ctx);
    while (pend.length) await pend.shift();
    return r;
  };
  amb.passo = 40000; // cada mensagem chega 40 s depois da anterior, como numa conversa real
  amb.webhook = async (value, { headers = {}, assinar } = {}) => {
    amb.agora += amb.passo;
    const body = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: value.message_echoes ? "smb_message_echoes" : "messages", value: { metadata: { phone_number_id: "473474732510163" }, ...value } }] }] });
    const h = { "content-type": "application/json", ...headers };
    if (assinar) h["x-hub-signature-256"] = "sha256=" + createHmac("sha256", assinar).update(body).digest("hex");
    return executar(new Request("https://denia.test/webhook", { method: "POST", headers: h, body }));
  };
  let n = 0;
  amb.msg = (de, texto, extra = {}) => ({
    contacts: [{ wa_id: de, profile: { name: extra.nome || "" } }],
    messages: [{ id: "wamid.in." + (++n) + "." + Math.random().toString(36).slice(2), from: de, timestamp: String(Math.floor((extra.ts ?? amb.agora) / 1000)), type: extra.type || "text", text: { body: texto }, ...(extra.raw || {}) }]
  });
  amb.cliente = (de, texto, extra) => amb.webhook(amb.msg(de, texto, extra));
  amb.eco = (para, texto, extra = {}) => amb.webhook({ message_echoes: [{ id: "wamid.eco." + (++n), from: "5521000000000", to: para, timestamp: String(Math.floor(amb.agora / 1000)), type: extra.type || "text", text: { body: texto }, ...(extra.raw || {}) }] });
  amb.cron = () => worker.scheduled({}, amb.env, { waitUntil() { } });
  amb.http = (caminho, op = {}) => executar(new Request("https://denia.test" + caminho, { ...op, headers: { authorization: "Basic " + btoa("x:senha-de-teste-123"), "content-type": "application/json", ...(op.headers || {}) } }));
  amb.para = tel => amb.enviados.filter(e => e.to === tel);
  amb.ultimoPara = tel => amb.para(tel).at(-1)?.texto?.replace(/\u00a0/g, " ");
  amb.avancar = ms => { amb.agora += ms; };
  // Avisos não urgentes: não vão ao Telegram; ficam no registro (a plataforma mostra em Problemas).
  amb.avisos = async () => ((await amb.DB.prepare("SELECT descricao FROM d30_eventos WHERE tipo='AVISO_PAINEL' ORDER BY id").all())?.results || []).map(r => r.descricao);
  let upd = 0;
  // A equipe escreve no grupo do Telegram da Central (opcionalmente respondendo um aviso).
  amb.equipe = (texto, { responde = null, chat = amb.env.TELEGRAM_CHAT_ID, segredo = amb.tgSegredo, de = "Ana" } = {}) => executar(new Request("https://denia.test/telegram", {
    method: "POST", headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": segredo || "" },
    body: JSON.stringify({ update_id: ++upd + 1000, message: { message_id: 500 + upd, chat: { id: Number(chat), type: "supergroup" }, from: { first_name: de, is_bot: false }, text: texto, ...(responde ? { reply_to_message: { message_id: responde, text: "" } } : {}) } })
  }));
  amb.worker = worker;
  return amb;
}
