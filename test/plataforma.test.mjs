// Testes da DENIA Platform: login, permissões, isolamento entre empresas e
// integração de ponta a ponta com o DENIA Engine real (em memória).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { D1Fake, criarAmbiente } from "../engine/test/harness.mjs";

const ADMIN = "dono@denia.test", SENHA_ADMIN = "senha-do-admin-123";
const TOKEN_ENGINE = "token-de-servico-da-plataforma-123";
let n = 0;

// Cofre de arquivos em memória (no servidor de verdade é a pasta de dados): put/get com faixa/delete.
function cofreMemoria() {
  const m = new Map();
  return { m,
    async put(k, corpo, { limite = Infinity } = {}) { const b = corpo instanceof Uint8Array ? corpo : new Uint8Array(await new Response(corpo).arrayBuffer()); if (b.length > limite) throw Object.assign(new Error("grande"), { grande: true }); m.set(k, b); return { tamanho: b.length }; },
    async get(k, { inicio, fim } = {}) { const b = m.get(k); if (!b) return null; const i = inicio ?? 0, f = Math.min(fim ?? b.length - 1, b.length - 1); return { tamanho: b.length, inicio: i, fim: f, body: new Response(b.slice(i, f + 1)).body }; },
    async delete(k) { m.delete(k); } };
}

async function criarPlataforma(extra = {}) {
  const mod = await import(new URL("../src/worker.js?t=" + (++n), import.meta.url).href);
  const engine = await criarAmbiente({ env: { DENIA_PLATFORM_SERVICE_TOKEN: TOKEN_ENGINE } });
  const fetchMock = globalThis.fetch;
  const chamadasEngine = [], emails = [], openaiChamadas = [];
  let p;
  globalThis.fetch = async (url, op = {}) => {
    if (p && p.openai && String(url).startsWith("https://api.openai.com/v1/")) {
      const corpo = op.body && typeof op.body === "string" ? JSON.parse(op.body) : null;
      openaiChamadas.push({ url: String(url), corpo, form: op.body instanceof FormData ? op.body : null });
      const r = p.openai ? p.openai(String(url), corpo) : {};
      if (r instanceof Response) return r;
      return new Response(JSON.stringify(r), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (p && p.meta && String(url).startsWith("https://graph.facebook.com/")) {
      const corpo = op.body ? Object.fromEntries(new URLSearchParams(String(op.body))) : null;
      (p.metaChamadas ||= []).push({ url: String(url), metodo: op.method || "GET", corpo });
      const r = p.meta(String(url), op.method || "GET", corpo);
      return new Response(JSON.stringify(r), { status: r && r.error ? 400 : 200, headers: { "content-type": "application/json" } });
    }
    if (p && p.google && /^https:\/\/(oauth2|mybusiness[a-z]*|businessprofileperformance|www|searchconsole|googleads|places)\.googleapis\.com\//.test(String(url))) {
      const corpo = op.body ? (typeof op.body === "string" ? JSON.parse(op.body) : Object.fromEntries(new URLSearchParams(String(op.body)))) : null;
      (p.googleChamadas ||= []).push({ url: String(url), metodo: op.method || "GET", corpo });
      const r = p.google(String(url), op.method || "GET", corpo);
      return new Response(JSON.stringify(r), { status: r && r.error ? (r.error.code || 400) : 200, headers: { "content-type": "application/json" } });
    }
    if (p && p.asaas && /^https:\/\/api(-sandbox)?\.asaas\.com\/v3\//.test(String(url))) {
      const corpo = op.body ? JSON.parse(op.body) : null;
      (p.asaasChamadas ||= []).push({ url: String(url), metodo: op.method || "GET", corpo, headers: op.headers });
      const r = p.asaas(String(url).replace(/^https:\/\/api(-sandbox)?\.asaas\.com\/v3/, ""), op.method || "GET", corpo);
      return new Response(JSON.stringify(r), { status: r && r.errors ? 400 : 200, headers: { "content-type": "application/json" } });
    }
    if (p && p.channex && /^https:\/\/(staging|app)\.channex\.io\/api\/v1\//.test(String(url))) {
      const corpo = op.body ? JSON.parse(op.body) : null;
      (p.channexChamadas ||= []).push({ caminho: String(url).replace(/^https:\/\/(staging|app)\.channex\.io\/api\/v1/, ""), metodo: op.method || "GET", corpo });
      const r = p.channex(String(url).replace(/^https:\/\/(staging|app)\.channex\.io\/api\/v1/, ""), op.method || "GET", corpo);
      return new Response(JSON.stringify(r), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (p && p.web && p.web[String(url)] !== undefined) return new Response(p.web[String(url)], { status: 200, headers: { "content-type": "text/calendar" } });
    if (p && p.push && String(url).startsWith("https://push.teste/")) { (p.pushes ||= []).push({ url: String(url), headers: op.headers, corpo: new Uint8Array(op.body) }); return new Response("", { status: p.push(String(url)) }); }
    if (String(url) === "https://api.resend.com/emails") { emails.push(JSON.parse(op.body)); return new Response(JSON.stringify({ id: "e1" }), { status: 200 }); }
    if (String(url).startsWith("https://engine.test/")) {
      chamadasEngine.push({ url: String(url), headers: op.headers, corpo: op.body ? JSON.parse(op.body) : null });
      const pend = [];
      const r = await engine.worker.fetch(new Request(String(url), { method: op.method, headers: op.headers, body: op.body }), engine.env, { waitUntil: p => pend.push(p) });
      await Promise.all(pend);
      return r;
    }
    return fetchMock(url, op);
  };
  const banco = new D1Fake(); banco.estrito = true; // como o D1 de verdade: "undefined" num parâmetro é erro
  const env = {
    DB: banco, PLATFORM_ADMIN_EMAIL: ADMIN, PLATFORM_ADMIN_PASSWORD: SENHA_ADMIN, SESSION_SECRET: "s".repeat(40),
    __semEspera: true, ASSETS: { fetch: async req => new Response("asset:" + new URL(req.url).pathname, { status: 200, headers: { "content-type": "text/html" } }) },
    ...extra
  };
  p = { env, engine, chamadasEngine, emails, openaiChamadas, cookies: {} };
  p.req = async (caminho, { metodo = "GET", corpo, quem, cabecalhos = {}, bruto } = {}) => {
    const headers = { "x-denia": "1", origin: "https://plataforma.test", ...cabecalhos };
    if (quem && p.cookies[quem]) headers.cookie = p.cookies[quem];
    if (corpo !== undefined) headers["content-type"] = "application/json";
    const r = await mod.default.fetch(new Request("https://plataforma.test" + caminho, { method: metodo, headers, body: bruto !== undefined ? bruto : corpo !== undefined ? JSON.stringify(corpo) : undefined }), env);
    const ck = r.headers.get("set-cookie");
    if (ck && quem) p.cookies[quem] = ck.split(";")[0];
    let dados = null;
    try { dados = JSON.parse(await r.clone().text()); } catch { }
    return { status: r.status, dados, r };
  };
  p.entrar = async (quem, email, senha) => p.req("/api/entrar", { metodo: "POST", corpo: { email, senha }, quem });
  return p;
}

test("Plataforma — sem SESSION_SECRET a chave das sessões é criada sozinha", async () => {
  const p = await criarPlataforma({ SESSION_SECRET: "" });
  const r = await p.entrar("a", ADMIN, SENHA_ADMIN);
  assert.equal(r.status, 200);
  assert.equal((await p.req("/api/eu", { quem: "a" })).status, 200);
});

test("Plataforma — login do administrador geral, primeira empresa criada e cabeçalhos de segurança", async () => {
  const p = await criarPlataforma();
  const sem = await p.req("/app");
  assert.equal(sem.status, 302);
  assert.equal(sem.r.headers.get("location"), "/entrar");
  const r = await p.entrar("admin", ADMIN, SENHA_ADMIN);
  assert.equal(r.status, 200);
  assert.match(p.cookies.admin, /^__Host-denia_sessao=/);
  assert.match(r.r.headers.get("set-cookie"), /HttpOnly; Secure; SameSite=Strict/);
  const eu = await p.req("/api/eu", { quem: "admin" });
  assert.equal(eu.dados.usuario.super_admin, true);
  assert.deepEqual(eu.dados.organizacoes.map(o => o.nome), ["Central de Atendimento"]);
  const app = await p.req("/app", { quem: "admin" });
  assert.equal(app.status, 200);
  assert.match(app.r.headers.get("content-security-policy"), /script-src 'self'/);
  assert.equal(app.r.headers.get("x-frame-options"), "DENY");
  assert.equal(app.r.headers.get("cache-control"), "no-store");
  const entrar = await p.req("/entrar", { quem: "admin" });
  assert.equal(entrar.status, 302, "já conectado: o login (e o ícone do aplicativo) vai direto para o painel");
  assert.equal(new URL(entrar.r.headers.get("location"), "https://x").pathname, "/app");
  assert.equal((await p.req("/entrar?trocar=1", { quem: "admin" })).status, 200, "dá para entrar com outra conta");
  assert.doesNotMatch(r.r.headers.get("set-cookie"), /Max-Age/, "sem 'manter conectado', a sessão termina ao fechar o navegador");
});

test("Plataforma — bloqueia requisição forjada e tentativas repetidas", async () => {
  const p = await criarPlataforma();
  const forjada = await p.req("/api/entrar", { metodo: "POST", corpo: { email: ADMIN, senha: SENHA_ADMIN }, cabecalhos: { "x-denia": "" } });
  assert.equal(forjada.status, 403);
  const outroSite = await p.req("/api/entrar", { metodo: "POST", corpo: { email: ADMIN, senha: SENHA_ADMIN }, cabecalhos: { origin: "https://malicioso.test" } });
  assert.equal(outroSite.status, 403);
  for (let i = 0; i < 5; i++) assert.equal((await p.entrar("x", ADMIN, "errada")).status, 401);
  const bloqueado = await p.entrar("x", ADMIN, SENHA_ADMIN);
  assert.equal(bloqueado.status, 429, "mesmo com a senha certa, espera o bloqueio");
});

test("Plataforma — conecta a IA da empresa com token cifrado e treina pela plataforma", async () => {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const ruim = await p.req("/api/orgs/1/integracao", { metodo: "POST", quem: "admin", corpo: { engine_url: "http://engine.test", token: TOKEN_ENGINE } });
  assert.equal(ruim.status, 400, "só https");
  const comCaminho = await p.req("/api/orgs/1/integracao", { metodo: "POST", quem: "admin", corpo: { engine_url: "https://engine.test/admin", token: TOKEN_ENGINE } });
  assert.equal(comCaminho.status, 400);
  const ok = await p.req("/api/orgs/1/integracao", { metodo: "POST", quem: "admin", corpo: { engine_url: "https://engine.test/", token: TOKEN_ENGINE } });
  assert.equal(ok.status, 200);
  const guardado = p.env.DB.q("SELECT token_cifrado FROM plt_integracoes")[0].token_cifrado;
  assert.ok(guardado.startsWith("v1.") && !guardado.includes(TOKEN_ENGINE), "token cifrado no banco");
  const lido = await p.req("/api/orgs/1/integracao", { quem: "admin" });
  assert.equal(lido.dados.token_configurado, true);
  assert.doesNotMatch(JSON.stringify(lido.dados), new RegExp(TOKEN_ENGINE), "token nunca volta ao navegador");
  const teste = await p.req("/api/orgs/1/integracao/testar", { metodo: "POST", quem: "admin", corpo: {} });
  assert.equal(teste.dados.ok, true);
  assert.match(teste.dados.versao, /^3\d\./);

  const salvo = await p.req("/api/orgs/1/engine/training", { metodo: "POST", quem: "admin", corpo: { treinamento: { servicos: "Eletricista não conserta eletrodomésticos." }, autor: "falsificado" } });
  assert.equal(salvo.status, 200);
  const t = await p.req("/api/orgs/1/engine/training", { quem: "admin" });
  assert.equal(t.dados.dados.servicos, "Eletricista não conserta eletrodomésticos.");
  assert.match(t.dados.autor, /dono@denia\.test/, "autor é sempre quem está logado");
  const apagar = await p.req("/api/orgs/1/engine/training", { metodo: "POST", quem: "admin", corpo: { treinamento: { servicos: "" } } });
  assert.equal(apagar.status, 409);
  assert.equal(apagar.dados.codigo, "CONFIRMAR_VAZIO");
  assert.equal(p.chamadasEngine.at(-1).headers.authorization, "Bearer " + TOKEN_ENGINE);

  const fora = await p.req("/api/orgs/1/engine/../api/saude", { quem: "admin" });
  assert.equal(fora.status, 404);
  const naoListada = await p.req("/api/orgs/1/engine/api/teste", { metodo: "POST", quem: "admin", corpo: {} });
  assert.equal(naoListada.status, 404, "só operações da lista");

  const pausa = await p.req("/api/orgs/1/engine/pause", { metodo: "POST", quem: "admin", corpo: { ativa: true } });
  assert.equal(pausa.dados.pausa_geral, true);
  const aud = await p.req("/api/orgs/1/auditoria", { quem: "admin" });
  const acoes = aud.dados.eventos.map(e => e.acao);
  for (const a of ["INTEGRACAO", "TREINAMENTO", "PAUSA_GERAL"]) assert.ok(acoes.includes(a), a);
});

test("Plataforma — equipe por perfil, senha temporária e isolamento entre empresas", async () => {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  await p.req("/api/orgs/1/integracao", { metodo: "POST", quem: "admin", corpo: { engine_url: "https://engine.test", token: TOKEN_ENGINE } });
  const nova = await p.req("/api/admin/organizacoes", { metodo: "POST", quem: "admin", corpo: { nome: "Outra Empresa", segmento: "Teste" } });
  assert.equal(nova.status, 200);

  const add = await p.req("/api/orgs/1/membros", { metodo: "POST", quem: "admin", corpo: { nome: "Carla", email: "Carla@Central.test", papel: "AGENTE" } });
  assert.equal(add.status, 200);
  const temporaria = add.dados.senha_temporaria;
  assert.match(temporaria, /^[A-Za-z0-9]{4}-[A-Za-z0-9]{5}-[A-Za-z0-9]{5}$/);
  const hash = p.env.DB.q("SELECT senha_hash FROM plt_usuarios WHERE email='carla@central.test'")[0].senha_hash;
  assert.ok(hash && !hash.includes(temporaria), "senha guardada só como hash");

  assert.equal((await p.entrar("carla", "carla@central.test", "errada-123")).status, 401);
  const login = await p.entrar("carla", "carla@central.test", temporaria);
  assert.equal(login.dados.trocar_senha, true);
  const antes = await p.req("/api/orgs/1/engine/status", { quem: "carla" });
  assert.equal(antes.status, 403);
  assert.equal(antes.dados.codigo, "TROCAR_SENHA");
  const fraca = await p.req("/api/conta", { metodo: "POST", quem: "carla", corpo: { acao: "senha", atual: temporaria, nova: "curta" } });
  assert.equal(fraca.status, 400);
  const troca = await p.req("/api/conta", { metodo: "POST", quem: "carla", corpo: { acao: "senha", atual: temporaria, nova: "NovaSenhaDaCarla2026" } });
  assert.equal(troca.status, 200);

  const status = await p.req("/api/orgs/1/engine/status", { quem: "carla" });
  assert.equal(status.status, 200, "atendente acompanha a IA");
  const treinar = await p.req("/api/orgs/1/engine/training", { metodo: "POST", quem: "carla", corpo: { treinamento: { regras: "x" } } });
  assert.equal(treinar.status, 403, "atendente não muda o treinamento");
  assert.equal((await p.req("/api/orgs/1/membros", { quem: "carla" })).status, 403);
  assert.equal((await p.req("/api/orgs/2/integracao", { quem: "carla" })).status, 404, "não enxerga outra empresa");
  assert.equal((await p.req("/api/orgs/2/engine/status", { quem: "carla" })).status, 404);
  const eu = await p.req("/api/eu", { quem: "carla" });
  assert.deepEqual(eu.dados.organizacoes.map(o => [o.nome, o.papel]), [["Central de Atendimento", "AGENTE"]]);
  assert.equal((await p.req("/api/admin/organizacoes", { metodo: "POST", quem: "carla", corpo: { nome: "Hack" } })).status, 403);

  // A conversa do WhatsApp aparece e a atendente pode assumir.
  p.engine.llmCliente = () => ({ resposta: "Oi! Como posso ajudar?", intencao: "CONVERSA", fatos: {} });
  await p.engine.cliente("5521911112222", "Oi");
  const conversas = await p.req("/api/orgs/1/engine/conversations", { quem: "carla" });
  const id = conversas.dados.conversas[0].pessoa_id;
  const assumir = await p.req(`/api/orgs/1/engine/conversations/${id}/takeover`, { metodo: "POST", quem: "carla", corpo: {} });
  assert.equal(assumir.dados.ia_pausada, true);
  const lista = await p.req("/api/orgs/1/engine/conversations", { quem: "carla" });
  assert.equal(lista.dados.conversas.find(c => c.pessoa_id === id).ia_pausada, true, "a lista mostra quem está com a equipe (numa consulta só)");

  // Suspender a empresa tira o acesso da equipe.
  await p.req("/api/admin/organizacoes/1", { metodo: "POST", quem: "admin", corpo: { status: "SUSPENSA" } });
  assert.equal((await p.req("/api/orgs/1/engine/status", { quem: "carla" })).status, 404);
  await p.req("/api/admin/organizacoes/1", { metodo: "POST", quem: "admin", corpo: { status: "ATIVA" } });

  // Remover da equipe encerra a sessão na hora.
  const uid = p.env.DB.q("SELECT id FROM plt_usuarios WHERE email='carla@central.test'")[0].id;
  await p.req(`/api/orgs/1/membros/${uid}`, { metodo: "POST", quem: "admin", corpo: { acao: "remover" } });
  assert.equal((await p.req("/api/eu", { quem: "carla" })).status, 401);
});

test("Plataforma — a empresa nunca fica sem proprietário", async () => {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const a = await p.req("/api/orgs/1/membros", { metodo: "POST", quem: "admin", corpo: { email: "dona@central.test", papel: "OWNER" } });
  const uid = a.dados.usuario_id;
  const rebaixar = await p.req(`/api/orgs/1/membros/${uid}`, { metodo: "POST", quem: "admin", corpo: { acao: "papel", papel: "ADMIN" } });
  assert.equal(rebaixar.status, 400);
  const remover = await p.req(`/api/orgs/1/membros/${uid}`, { metodo: "POST", quem: "admin", corpo: { acao: "remover" } });
  assert.equal(remover.status, 400);
  const admin = await p.req("/api/orgs/1/membros", { metodo: "POST", quem: "admin", corpo: { email: "gerente@central.test", papel: "ADMIN" } });
  await p.entrar("gerente", "gerente@central.test", admin.dados.senha_temporaria);
  await p.req("/api/conta", { metodo: "POST", quem: "gerente", corpo: { acao: "senha", atual: admin.dados.senha_temporaria, nova: "SenhaDoGerente2026" } });
  const promover = await p.req("/api/orgs/1/membros", { metodo: "POST", quem: "gerente", corpo: { email: "x@central.test", papel: "OWNER" } });
  assert.equal(promover.status, 403, "administrador não cria proprietário");
  const mexerNaDona = await p.req(`/api/orgs/1/membros/${uid}`, { metodo: "POST", quem: "gerente", corpo: { acao: "remover" } });
  assert.equal(mexerNaDona.status, 403);
});

test("Plataforma — aprendizado e importação de clientes passam pela plataforma", async () => {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  await p.req("/api/orgs/1/integracao", { metodo: "POST", quem: "admin", corpo: { engine_url: "https://engine.test", token: TOKEN_ENGINE } });
  p.engine.llmCliente = () => ({ resposta: "Oi!", intencao: "CONVERSA", fatos: {} });
  await p.engine.cliente("5521911112222", "Vocês consertam geladeira?");
  await p.engine.eco("5521911112222", "Consertamos sim! Quem faz é o técnico de assistência.");
  const ini = await p.req("/api/orgs/1/engine/learning/start", { metodo: "POST", quem: "admin", corpo: {} });
  assert.equal(ini.dados.status, "RODANDO");
  p.engine.llmAprendizado = () => ({ itens: [{ tipo: "QUEM_ATENDE", titulo: "Geladeira", conteudo: "Geladeira é com a assistência técnica.", evidencia: "atendente" }] });
  await p.engine.cron();
  // Revisor de aprendizados: aprova e rejeita o que a IA aprendeu, e não vê mais nada da empresa.
  const rev = await p.req("/api/orgs/1/membros", { metodo: "POST", quem: "admin", corpo: { email: "revisora@central.test", papel: "REVISOR" } });
  assert.equal(rev.status, 200);
  await p.entrar("revisora", "revisora@central.test", rev.dados.senha_temporaria);
  await p.req("/api/conta", { metodo: "POST", quem: "revisora", corpo: { acao: "senha", atual: rev.dados.senha_temporaria, nova: "SenhaDaRevisora2026" } });
  const sug = await p.req("/api/orgs/1/engine/learning/suggestions?status=PENDENTE", { quem: "revisora" });
  assert.equal(sug.dados.sugestoes.length, 1);
  assert.equal((await p.req("/api/orgs/1/engine/learning", { quem: "revisora" })).status, 200);
  for (const [metodo, rota] of [["GET", "engine/conversations"], ["GET", "engine/training"], ["GET", "mk/marcas"], ["GET", "membros"], ["POST", "engine/learning/start"], ["GET", "assistente/contexto"]])
    assert.equal((await p.req(`/api/orgs/1/${rota}`, { metodo, quem: "revisora", corpo: metodo === "POST" ? {} : undefined })).status, 403, `revisor sem acesso a ${rota}`);
  const ap = await p.req(`/api/orgs/1/engine/learning/suggestions/${sug.dados.sugestoes[0].id}`, { metodo: "POST", quem: "revisora", corpo: { acao: "aprovar", conteudo: "Geladeira é sempre com a assistência técnica." } });
  assert.equal(ap.status, 200);
  const t = await p.req("/api/orgs/1/engine/training", { quem: "admin" });
  assert.match(t.dados.dados.aprendizados, /Geladeira é sempre com a assistência técnica/);
  assert.match(t.dados.autor, /revisora@central\.test/);
  const imp = await p.req("/api/orgs/1/engine/import/clients", { metodo: "POST", quem: "admin", corpo: { origem: "clientes.csv", linhas: [{ telefone: "21 98888-7777", nome: "Paulo" }] } });
  assert.equal(imp.dados.importadas, 1);
  const aud = await p.req("/api/orgs/1/auditoria", { quem: "admin" });
  assert.ok(aud.dados.eventos.some(e => e.acao === "IMPORTACAO" && /1 cliente/.test(e.detalhe)));
  assert.ok(aud.dados.eventos.some(e => e.acao === "APRENDIZADO" && /Aprovou/.test(e.detalhe)));
});

test("Plataforma — sem conexão configurada, explica o que fazer", async () => {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const r = await p.req("/api/orgs/1/engine/status", { quem: "admin" });
  assert.equal(r.status, 503);
  assert.equal(r.dados.codigo, "ENGINE_NAO_CONFIGURADO");
});

test("Plataforma — funciona sem configurar nada: contas antigas, chave automática e IA pelas variáveis antigas", async () => {
  const p = await criarPlataforma({ SESSION_SECRET: "", PLATFORM_ADMIN_EMAIL: "", PLATFORM_ADMIN_PASSWORD: "", DENIA_ENGINE_URL: "https://engine.test/", DENIA_PLATFORM_SERVICE_TOKEN: TOKEN_ENGINE });
  // Tabelas e conta da versão anterior do site (PBKDF2 30 mil, sal e hash em hexadecimal).
  const { pbkdf2Sync } = await import("node:crypto");
  const salt = "00112233445566778899aabbccddeeff";
  const hash = pbkdf2Sync("SenhaAntiga2026", Buffer.from(salt, "hex"), 30000, 32, "sha256").toString("hex");
  p.env.DB.db.exec("CREATE TABLE organizations(id TEXT PRIMARY KEY,name TEXT NOT NULL); CREATE TABLE users(id TEXT PRIMARY KEY,organization_id TEXT NOT NULL,name TEXT NOT NULL,email TEXT NOT NULL UNIQUE,password_hash TEXT NOT NULL,password_salt TEXT NOT NULL,role TEXT NOT NULL)");
  p.env.DB.db.prepare("INSERT INTO organizations VALUES('o1','Central de Atendimento')").run();
  p.env.DB.db.prepare("INSERT INTO users VALUES('u1','o1','Dona','dona@central.test',?,?,'SUPER_ADMIN')").run(hash, salt);
  p.env.DB.db.prepare("INSERT INTO users VALUES('u2','o1','Ana','ana@central.test',?,?,'OWNER')").run(hash, salt);

  assert.equal((await p.entrar("x", "dona@central.test", "errada")).status, 401);
  const r = await p.entrar("dona", "dona@central.test", "SenhaAntiga2026");
  assert.equal(r.status, 200, "a senha antiga continua valendo");
  const eu = await p.req("/api/eu", { quem: "dona" });
  assert.equal(eu.dados.usuario.super_admin, true);
  assert.equal(eu.dados.organizacoes[0].conectada, true, "IA conectada pelas variáveis antigas");
  const st = await p.req("/api/orgs/1/engine/status", { quem: "dona" });
  assert.equal(st.status, 200);
  const integ = await p.req("/api/orgs/1/integracao", { quem: "dona" });
  assert.equal(integ.dados.origem, "cloudflare");
  assert.ok(p.env.DB.q("SELECT valor FROM plt_meta WHERE chave='segredo'")[0].valor.length > 40, "chave de sessão criada sozinha");
  const de_novo = await p.entrar("dona2", "dona@central.test", "SenhaAntiga2026");
  assert.equal(de_novo.status, 200, "segundo acesso já pelo formato novo");

  await p.entrar("ana", "ana@central.test", "SenhaAntiga2026");
  const euAna = await p.req("/api/eu", { quem: "ana" });
  assert.equal(euAna.dados.organizacoes.length, 1);
  assert.notEqual(euAna.dados.organizacoes[0].id, 1, "outra conta nunca entra na Central de Atendimento");
  assert.equal(euAna.dados.organizacoes[0].papel, "OWNER");
  assert.equal(euAna.dados.organizacoes[0].conectada, false, "empresa própria, sem a IA configurada");
  assert.equal((await p.req("/api/orgs/1/engine/status", { quem: "ana" })).status, 404);

  const antigo = await p.req("/login.html");
  assert.equal(antigo.status, 302);
  assert.equal(antigo.r.headers.get("location"), "/entrar");
});

test("Segurança — conta criada com o e-mail de outra pessoa não herda o acesso quando a empresa a adiciona", async () => {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  // Alguém abre conta com o e-mail do financeiro de outra empresa, antes dele.
  const golpe = await p.req("/api/cadastro", { metodo: "POST", quem: "golpista", corpo: { nome: "Xis", empresa: "Fachada", email: "cfo@vitima.test", senha: "SenhaDoGolpe2026", aceite: true } });
  assert.equal(golpe.status, 200);
  const add = await p.req("/api/orgs/1/membros", { metodo: "POST", quem: "admin", corpo: { email: "cfo@vitima.test", nome: "CFO", papel: "ADMIN" } });
  assert.equal(add.status, 200);
  assert.ok(add.dados.senha_temporaria, "ganha senha temporária nova, entregue pela equipe");
  assert.equal((await p.req("/api/eu", { quem: "golpista" })).status, 401, "a sessão de quem criou cai");
  assert.equal((await p.entrar("golpista", "cfo@vitima.test", "SenhaDoGolpe2026")).status, 401, "a senha de quem criou não vale mais");
  assert.equal((await p.entrar("cfo", "cfo@vitima.test", add.dados.senha_temporaria)).status, 200, "o dono do e-mail entra com a senha temporária");
});

test("Plataforma — criar conta: empresa própria, sem configuração e sem acesso à Central", async () => {
  const p = await criarPlataforma({ DENIA_ENGINE_URL: "https://engine.test", DENIA_PLATFORM_SERVICE_TOKEN: TOKEN_ENGINE });
  const fraca = await p.req("/api/cadastro", { metodo: "POST", quem: "novo", corpo: { nome: "Rafa", empresa: "Clínica Sol", email: "rafa@sol.test", senha: "123" } });
  assert.equal(fraca.status, 400);
  const semAceite = await p.req("/api/cadastro", { metodo: "POST", quem: "novo", corpo: { nome: "Rafa", empresa: "Clínica Sol", email: "Rafa@Sol.test", senha: "SenhaDaRafa2026" } });
  assert.equal(semAceite.status, 400, "sem aceitar os Termos não cria conta");
  const r = await p.req("/api/cadastro", { metodo: "POST", quem: "novo", corpo: { nome: "Rafa", empresa: "Clínica Sol", email: "Rafa@Sol.test", senha: "SenhaDaRafa2026", aceite: true, idioma: "pt-BR" } });
  assert.equal(r.status, 200);
  const aceite = p.env.DB.q("SELECT detalhe, ip FROM plt_auditoria WHERE acao='ACEITE'")[0];
  assert.match(aceite.detalhe, /Termos de uso 2026-10/, "o aceite fica registrado com a versão");
  const eu = await p.req("/api/eu", { quem: "novo" });
  assert.deepEqual(eu.dados.organizacoes.map(o => [o.nome, o.papel, o.conectada]), [["Clínica Sol", "OWNER", false]]);
  const id = eu.dados.organizacoes[0].id;
  assert.equal((await p.req(`/api/orgs/${id}/engine/training`, { quem: "novo" })).dados.codigo, "ENGINE_NAO_CONFIGURADO");
  assert.equal((await p.req("/api/orgs/1/engine/training", { quem: "novo" })).status, 404, "não vê a IA da Central");
  const repetido = await p.req("/api/cadastro", { metodo: "POST", corpo: { nome: "Xavier", empresa: "Ypsilon", email: "rafa@sol.test", senha: "SenhaDaRafa2026", aceite: true } });
  assert.equal(repetido.status, 409);
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const st = await p.req("/api/orgs/1/engine/status", { quem: "admin" });
  assert.equal(st.status, 200, "a conta principal vê a Central configurada");
});

test("Plataforma — conta antiga da empresa principal volta para a Central, mesmo se tinha sido separada", async () => {
  const p = await criarPlataforma({ DENIA_ENGINE_URL: "https://engine.test", DENIA_PLATFORM_SERVICE_TOKEN: TOKEN_ENGINE });
  const { pbkdf2Sync } = await import("node:crypto");
  const salt = "00112233445566778899aabbccddeeff", hash = pbkdf2Sync("SenhaAntiga2026", Buffer.from(salt, "hex"), 30000, 32, "sha256").toString("hex");
  p.env.DB.db.exec("CREATE TABLE organizations(id TEXT PRIMARY KEY,name TEXT NOT NULL); CREATE TABLE users(id TEXT PRIMARY KEY,organization_id TEXT NOT NULL,name TEXT NOT NULL,email TEXT NOT NULL UNIQUE,password_hash TEXT NOT NULL,password_salt TEXT NOT NULL,role TEXT NOT NULL,created_at TEXT)");
  p.env.DB.db.prepare("INSERT INTO organizations VALUES('o1','DENIA Operação Principal'),('o2','Outra Loja')").run();
  p.env.DB.db.prepare("INSERT INTO users VALUES('u1','o1','Dono','dono@central.test',?,?,'OWNER','2026-01-01'),('u2','o2','Beto','beto@loja.test',?,?,'OWNER','2026-02-01')").run(hash, salt, hash, salt);
  await p.entrar("dono", "dono@central.test", "SenhaAntiga2026");
  const eu = await p.req("/api/eu", { quem: "dono" });
  assert.deepEqual(eu.dados.organizacoes.map(o => [o.id, o.nome, o.conectada]), [[1, "Central de Atendimento", true]], "a primeira conta antiga abre a Central já conectada");
  assert.equal((await p.req("/api/orgs/1/engine/training", { quem: "dono" })).status, 200, "treinamento da Central aparece");
  await p.entrar("beto", "beto@loja.test", "SenhaAntiga2026");
  const beto = await p.req("/api/eu", { quem: "beto" });
  assert.equal(beto.dados.organizacoes[0].nome, "Outra Loja");
  assert.equal(beto.dados.organizacoes[0].conectada, false);

  // Simula o estado deixado pela versão anterior: o dono separado numa "Empresa de Dono".
  const uid = p.env.DB.q("SELECT id FROM plt_usuarios WHERE email='dono@central.test'")[0].id;
  p.env.DB.db.prepare("DELETE FROM plt_membros WHERE usuario_id=?").run(uid);
  p.env.DB.db.prepare("INSERT INTO plt_organizacoes(nome,slug,cor,status,criado_ms) VALUES('Empresa de Dono','empresa-9-x','#4f8cff','ATIVA',1)").run();
  const oid = p.env.DB.q("SELECT id FROM plt_organizacoes WHERE slug='empresa-9-x'")[0].id;
  p.env.DB.db.prepare("INSERT INTO plt_membros VALUES(?,?,'OWNER',1)").run(oid, uid);
  p.env.DB.db.prepare("UPDATE plt_meta SET valor='2.2.0-a' WHERE chave='schema'").run();
  const p2mod = await import(new URL("../src/worker.js?r=" + Math.random(), import.meta.url).href);
  const r = await p2mod.default.fetch(new Request("https://plataforma.test/api/eu", { headers: { cookie: p.cookies.dono } }), p.env);
  const d = await r.json();
  assert.deepEqual(d.organizacoes.map(o => o.nome), ["Central de Atendimento"], "conta corrigida de volta para a Central");
  assert.equal(p.env.DB.q("SELECT COUNT(*) n FROM plt_organizacoes WHERE slug='empresa-9-x'")[0].n, 0, "empresa criada por engano foi removida");
});

test("Plataforma — esqueceu a senha: link por e-mail, uso único, e não revela quem tem conta", async () => {
  const p = await criarPlataforma({ RESEND_API_KEY: "re_teste", EMAIL_REMETENTE: "DENIA <nao-responda@denia.test>" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const add = await p.req("/api/orgs/1/membros", { metodo: "POST", quem: "admin", corpo: { nome: "Lia", email: "lia@central.test", papel: "AGENTE" } });
  assert.ok(add.dados.senha_temporaria);
  const desconhecido = await p.req("/api/senha/esqueci", { metodo: "POST", corpo: { email: "ninguem@x.test" } });
  const conhecido = await p.req("/api/senha/esqueci", { metodo: "POST", corpo: { email: "lia@central.test" } });
  assert.deepEqual(desconhecido.dados, conhecido.dados, "mesma resposta para quem tem e quem não tem conta");
  assert.equal(p.emails.length, 1);
  assert.equal(p.emails[0].to[0], "lia@central.test");
  const token = p.emails[0].text.match(/redefinir\?t=([A-Za-z0-9_-]+)/)[1];
  const fraca = await p.req("/api/senha/redefinir", { metodo: "POST", corpo: { token, nova: "curta" } });
  assert.equal(fraca.status, 400);
  const ok = await p.req("/api/senha/redefinir", { metodo: "POST", corpo: { token, nova: "NovaSenhaDaLia2026" } });
  assert.equal(ok.status, 200);
  assert.equal((await p.req("/api/senha/redefinir", { metodo: "POST", corpo: { token, nova: "OutraSenha2026x" } })).status, 400, "link vale uma vez só");
  const login = await p.entrar("lia", "lia@central.test", "NovaSenhaDaLia2026");
  assert.equal(login.dados.trocar_senha, false);
});

test("Plataforma — lembrar de mim, formulário de contato e páginas antigas", async () => {
  const p = await criarPlataforma();
  const r = await p.req("/api/entrar", { metodo: "POST", quem: "a", corpo: { email: ADMIN, senha: SENHA_ADMIN, lembrar: true } });
  assert.match(r.r.headers.get("set-cookie"), /Max-Age=7776000/, "90 dias");
  // Abrir o painel com a sessão longa já usada há mais de um mês renova por mais 90 dias.
  const app1 = await p.req("/app", { quem: "a" });
  assert.equal(app1.r.headers.get("set-cookie"), null, "sessão nova não precisa renovar");
  const agoraReal = Date.now;
  Date.now = () => agoraReal() + 40 * 86400000;
  try {
    const app2 = await p.req("/app", { quem: "a" });
    assert.match(app2.r.headers.get("set-cookie") || "", /Max-Age=7776000/, "renovada");
  } finally { Date.now = agoraReal; }
  const robo = await p.req("/api/contato", { metodo: "POST", corpo: { nome: "Bot", email: "b@x.test", mensagem: "spam spam", site: "http://spam" } });
  assert.equal(robo.status, 200);
  const c = await p.req("/api/contato", { metodo: "POST", corpo: { nome: "Paula", email: "paula@x.test", telefone: "21 99999-0000", assunto: "Planos e valores", mensagem: "Quero uma demonstração" } });
  assert.equal(c.status, 200);
  const lista = await p.req("/api/admin/contatos", { quem: "a" });
  assert.deepEqual(lista.dados.contatos.map(x => x.nome), ["Paula"], "robô ignorado, contato real guardado");
});

test("Plataforma — Central ligada direto ao Worker denia (service binding), com prioridade", async () => {
  const p = await criarPlataforma({ DENIA_PLATFORM_SERVICE_TOKEN: TOKEN_ENGINE });
  const pedidos = [];
  p.env.ENGINE = { fetch: async (req) => { pedidos.push(req.url); return p.engine.worker.fetch(req, p.engine.env, { waitUntil() { } }); } };
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  // Mesmo com um endereço salvo antes, a Central usa a ligação direta; o token salvo na plataforma vale.
  await p.req("/api/orgs/1/integracao", { metodo: "POST", quem: "admin", corpo: { engine_url: "https://errado.test", token: "token-qualquer-errado-123" } });
  const errado = await p.req("/api/orgs/1/engine/training", { quem: "admin" });
  assert.equal(errado.status, 502);
  assert.match(errado.dados.erro, /termina em …-123/);
  const teste401 = await p.req("/api/orgs/1/integracao/testar", { metodo: "POST", quem: "admin", corpo: {} });
  assert.match(teste401.dados.erro, /25 caracteres/);
  await p.req("/api/orgs/1/integracao", { metodo: "POST", quem: "admin", corpo: { engine_url: "", token: TOKEN_ENGINE } });
  const t = await p.req("/api/orgs/1/engine/training", { quem: "admin" });
  assert.equal(t.status, 200, "com o token certo colado no painel, funciona");
  assert.ok(pedidos.length >= 1 && pedidos.every(u => u.includes("/platform/")));
  const integ = await p.req("/api/orgs/1/integracao", { quem: "admin" });
  assert.equal(integ.dados.origem, "direta");
  assert.equal(integ.dados.token_origem, "plataforma");
  assert.equal(integ.dados.token_final, TOKEN_ENGINE.slice(-4));
  assert.doesNotMatch(JSON.stringify(integ.dados), new RegExp(TOKEN_ENGINE), "o token inteiro nunca volta ao navegador");
  const teste = await p.req("/api/orgs/1/integracao/testar", { metodo: "POST", quem: "admin", corpo: {} });
  assert.equal(teste.dados.direta, true);
});

test("Plataforma — resposta que não é da IA vira uma explicação clara", async () => {
  const p = await criarPlataforma({ DENIA_PLATFORM_SERVICE_TOKEN: TOKEN_ENGINE });
  p.env.ENGINE = { fetch: async () => new Response("<html><body>error code: 1042</body></html>", { status: 403, headers: { "content-type": "text/html" } }) };
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const r = await p.req("/api/orgs/1/engine/conversations", { quem: "admin" });
  assert.equal(r.status, 502);
  assert.match(r.dados.erro, /1042/);
});

const resposta = (obj) => ({ output: [{ content: [{ type: "output_text", text: JSON.stringify(obj) }] }] });

test("Estúdio — marcas, semana criada pela IA, aprovação humana e imagem", async () => {
  const semIa = await criarPlataforma();
  await semIa.entrar("a", ADMIN, SENHA_ADMIN);
  await semIa.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "a", corpo: { nome: "Clínica Sol" } });
  const bloqueado = await semIa.req("/api/orgs/1/mk/ia/semana", { metodo: "POST", quem: "a", corpo: { marca_id: 1 } });
  assert.equal(bloqueado.dados.codigo, "SEM_OPENAI", "sem a chave, explica o que falta");
  const p = await criarPlataforma({ OPENAI_API_KEY: "sk-teste" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);

  const mk = await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Clínica Sol", segmento: "Odontologia", cidade: "Niterói", instagram: "@clinicasol", tom: "acolhedor" } });
  const m2 = await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Pet Feliz", instagram: "https://instagram.com/petfeliz/" } });
  const marcas = (await p.req("/api/orgs/1/mk/marcas", { quem: "admin" })).dados.marcas;
  assert.deepEqual(marcas.map(x => [x.nome, x.instagram]), [["Clínica Sol", "clinicasol"], ["Pet Feliz", "petfeliz"]], "várias marcas, cada uma com o seu Instagram");

  p.openai = () => resposta({ posts: [
    { dia: 0, hora: "18:00", formato: "post", titulo: "Sorriso em dia", legenda: "Cuide do seu sorriso!", hashtags: "#niteroi", chamada: "Chame no WhatsApp", ideia_imagem: "Sorriso" },
    { dia: 3, hora: "12:00", formato: "story", titulo: "Bastidores", legenda: "Conheça a equipe", hashtags: "#odonto", chamada: "Agende", ideia_imagem: "Equipe" }
  ] });
  const sem = await p.req("/api/orgs/1/mk/ia/semana", { metodo: "POST", quem: "admin", corpo: { marca_id: mk.dados.id, inicio: "2026-10-14", quantidade: 2 } });
  assert.equal(sem.dados.criados.length, 2);
  const posts = (await p.req("/api/orgs/1/mk/posts?de=2026-10-12&ate=2026-10-18", { quem: "admin" })).dados.posts;
  assert.deepEqual(posts.map(x => [x.data, x.status]), [["2026-10-12", "AGUARDANDO"], ["2026-10-15", "AGUARDANDO"]], "semana começa na segunda; no modo humano tudo espera aprovação");
  assert.deepEqual(posts[0].canais, ["instagram", "facebook"]);
  assert.match(p.openaiChamadas.at(-1).corpo.input[0].content[0].text, /Clínica Sol[\s\S]*Niterói/);

  const ok = await p.req(`/api/orgs/1/mk/posts/${posts[0].id}/acao`, { metodo: "POST", quem: "admin", corpo: { acao: "aprovar" } });
  assert.equal(ok.dados.status, "APROVADO");
  const rej = await p.req(`/api/orgs/1/mk/posts/${posts[1].id}/acao`, { metodo: "POST", quem: "admin", corpo: { acao: "rejeitar", comentario: "Trocar a foto" } });
  assert.equal(rej.dados.status, "REJEITADO");

  p.openai = (url) => url.endsWith("images/generations") ? { data: [{ b64_json: Buffer.from("imagem-jpeg").toString("base64") }] } : {};
  const img = await p.req("/api/orgs/1/mk/ia/imagem", { metodo: "POST", quem: "admin", corpo: { post_id: posts[0].id } });
  assert.equal(img.status, 200);
  const arquivo = await p.req(`/api/orgs/1/mk/midias/${img.dados.midia_id}`, { quem: "admin" });
  assert.equal(arquivo.r.headers.get("content-type"), "image/jpeg");
  assert.equal(await arquivo.r.text(), "imagem-jpeg");
  const outra = await p.req(`/api/orgs/1/mk/midias/${img.dados.midia_id}`, { quem: "x" });
  assert.equal(outra.status, 401, "imagem só para quem está logado na empresa");
  assert.ok(m2.dados.id);

  // Imagem avulsa (botão "Criar imagem com IA" do Instagram/Facebook/Google), vertical, depois usada num post.
  const avulsa = await p.req("/api/orgs/1/mk/ia/imagem", { metodo: "POST", quem: "admin", corpo: { marca_id: m2.dados.id, ideia: "Cachorro feliz no banho", formato: "story" } });
  assert.equal(avulsa.status, 200);
  assert.equal(p.openaiChamadas.at(-1).corpo.size, "1024x1536", "story sai na vertical");
  const novo = await p.req("/api/orgs/1/mk/posts", { metodo: "POST", quem: "admin", corpo: { marca_id: m2.dados.id, canais: ["instagram"], titulo: "Banho", midia_id: avulsa.dados.midia_id } });
  const doPost = (await p.req("/api/orgs/1/mk/posts?marca=" + m2.dados.id, { quem: "admin" })).dados.posts.find(x => x.id === novo.dados.id);
  assert.equal(doPost.midia_id, avulsa.dados.midia_id, "a imagem criada vira a arte do novo post");
});

test("Artes — logo oficial vai junto, qualidade alta, texto da arte conferido e refeito se vier errado; horários preferidos", async () => {
  const p = await criarPlataforma({ OPENAI_API_KEY: "sk-teste" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const marca = (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Clínica Sol", cores: "azul e dourado", horarios: "terça e quinta às 19h", ofertas: "Clareamento dental em 3x sem juros" } })).dados.id;

  // Logo: só imagem de verdade (PNG/JPG/WEBP); aparece na marca.
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("resto-do-png")]).toString("base64");
  assert.equal((await p.req(`/api/orgs/1/mk/marcas/${marca}/logo`, { metodo: "POST", quem: "admin", corpo: { dados: Buffer.from("<svg>").toString("base64") } })).status, 400);
  assert.equal((await p.req(`/api/orgs/1/mk/marcas/${marca}/logo`, { metodo: "POST", quem: "admin", corpo: { dados: "data:image/png;base64," + png } })).status, 200);
  const m = (await p.req("/api/orgs/1/mk/marcas", { quem: "admin" })).dados.marcas[0];
  assert.ok(m.logo_midia_id);
  assert.equal(m.horarios, "terça e quinta às 19h");

  // Semana: os horários preferidos e o texto da arte entram no pedido à IA.
  p.openai = () => ({ output: [{ content: [{ type: "output_text", text: JSON.stringify({ posts: [{ dia: 1, hora: "19:00", formato: "post", titulo: "Sorriso", legenda: "L", hashtags: "", chamada: "", texto_arte: "Seu sorriso merece cuidado", ideia_imagem: "Dentista sorrindo" }] }) }] }] });
  const sem = await p.req("/api/orgs/1/mk/ia/semana", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, inicio: "2030-01-07" } });
  const pedido = JSON.stringify(p.openaiChamadas.at(-1).corpo);
  assert.match(pedido, /terça e quinta às 19h/);
  assert.match(pedido, /Clareamento dental em 3x sem juros/, "as ofertas reais da marca entram na legenda");
  assert.match(pedido, /Legenda que VENDE/);
  const post = sem.dados.criados[0].id;
  assert.equal(p.env.DB.q("SELECT texto_arte FROM plt_mk_posts WHERE id=?", post)[0].texto_arte, "Seu sorriso merece cuidado");

  // Arte: vai pela edição de imagem com a logo anexada, qualidade alta; a revisão acha erro e a DENIA refaz uma vez.
  let conferencias = 0;
  p.openai = (url) => {
    if (url.endsWith("images/edits")) return { data: [{ b64_json: Buffer.from("arte-" + conferencias).toString("base64") }] };
    if (url.endsWith("responses")) { conferencias++; return { output: [{ content: [{ type: "output_text", text: JSON.stringify(conferencias === 1 ? { correto: false, problemas: "Escreveu \"sorizo\" sem o segundo r." } : { correto: true, problemas: "" }) }] }] }; }
    return { error: { message: "inesperado " + url } };
  };
  const arte = await p.req("/api/orgs/1/mk/ia/imagem", { metodo: "POST", quem: "admin", corpo: { post_id: post } });
  assert.equal(arte.status, 200);
  assert.deepEqual(arte.dados.conferencia, { correto: true, problemas: "" });
  const edicoes = p.openaiChamadas.filter(c => c.url.endsWith("images/edits"));
  assert.equal(edicoes.length, 2, "refez a arte depois da revisão");
  const form = edicoes[1].form;
  assert.equal(form.get("quality"), "high");
  assert.equal(form.get("input_fidelity"), "high");
  assert.ok(form.get("image[]") instanceof Blob, "a logo vai anexada");
  assert.match(form.get("prompt"), /exatamente, "Seu sorriso merece cuidado"/);
  assert.match(form.get("prompt"), /correção obrigatória da tentativa anterior: Escreveu "sorizo"/);
  const visao = p.openaiChamadas.find(c => c.url.endsWith("responses") && JSON.stringify(c.corpo).includes("input_image"));
  assert.ok(visao, "a revisão olha a imagem pronta");
  assert.equal(await (await p.req(`/api/orgs/1/mk/midias/${arte.dados.midia_id}`, { quem: "admin" })).r.text(), "arte-1");

  // Sem logo e sem texto: arte direta, sem revisão de texto.
  await p.req(`/api/orgs/1/mk/marcas/${marca}/logo`, { metodo: "POST", quem: "admin", corpo: { remover: true } });
  p.openai = (url) => url.endsWith("images/generations") ? { data: [{ b64_json: Buffer.from("x").toString("base64") }] } : { error: { message: "inesperado" } };
  const simples = await p.req("/api/orgs/1/mk/ia/imagem", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, ideia: "Consultório claro" } });
  assert.equal(simples.status, 200);
  assert.equal(simples.dados.conferencia, null);
  assert.match(p.openaiChamadas.at(-1).corpo.prompt, /não escreva nenhuma palavra/);
});

test("Estúdio — aprovação automática: a IA revisa e só aprova o que passa da nota mínima", async () => {
  const p = await criarPlataforma({ OPENAI_API_KEY: "sk-teste" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const mk = await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Central" } });
  await p.req("/api/orgs/1/mk/config", { metodo: "POST", quem: "admin", corpo: { modo: "AUTOMATICO", posts_semana: 2, nota_minima: 8 } });
  let revisoes = 0;
  p.openai = (url, corpo) => {
    if (corpo.instructions.startsWith("Você é a diretora de criação")) { revisoes++; return resposta(revisoes === 1 ? { nota: 9, aprovado: true, comentario: "Ótimo" } : { nota: 6, aprovado: false, comentario: "Legenda fraca" }); }
    return resposta({ posts: [{ dia: 1, titulo: "A", legenda: "a" }, { dia: 2, titulo: "B", legenda: "b" }] });
  };
  const r = await p.req("/api/orgs/1/mk/ia/semana", { metodo: "POST", quem: "admin", corpo: { marca_id: mk.dados.id } });
  assert.deepEqual(r.dados.criados.map(x => x.status), ["APROVADO", "AGUARDANDO"]);
  const posts = (await p.req("/api/orgs/1/mk/posts", { quem: "admin" })).dados.posts;
  assert.equal(posts[0].aprovado_por, "DENIA (aprovação automática)");
  assert.equal(posts[1].revisao.comentario, "Legenda fraca");
});

test("Estúdio — Google: resposta de avaliação pela IA, palavras-chave com posição semanal e métricas", async () => {
  const p = await criarPlataforma({ OPENAI_API_KEY: "sk-teste" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const mk = await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Central", cidade: "Rio de Janeiro" } });
  const av = await p.req("/api/orgs/1/mk/avaliacoes", { metodo: "POST", quem: "admin", corpo: { marca_id: mk.dados.id, autor: "Ana", nota: 2, texto: "Demoraram para responder" } });
  p.openai = () => resposta({ resposta: "Olá, Ana! Sentimos muito pela demora..." });
  const sug = await p.req(`/api/orgs/1/mk/avaliacoes/${av.dados.id}/sugerir`, { metodo: "POST", quem: "admin", corpo: {} });
  assert.match(sug.dados.resposta, /Ana/);
  await p.req(`/api/orgs/1/mk/avaliacoes/${av.dados.id}/responder`, { metodo: "POST", quem: "admin", corpo: { resposta: sug.dados.resposta } });
  assert.equal((await p.req("/api/orgs/1/mk/avaliacoes", { quem: "admin" })).dados.avaliacoes[0].status, "RESPONDIDA");
  const pk = await p.req("/api/orgs/1/mk/palavras", { metodo: "POST", quem: "admin", corpo: { marca_id: mk.dados.id, palavra: "chaveiro 24 horas" } });
  await p.req(`/api/orgs/1/mk/palavras/${pk.dados.id}/posicao`, { metodo: "POST", quem: "admin", corpo: { semana: "2026-10-15", posicao: 7 } });
  const pal = (await p.req(`/api/orgs/1/mk/palavras?marca=${mk.dados.id}`, { quem: "admin" })).dados.palavras;
  assert.deepEqual([pal[0].cidade, pal[0].posicoes[0].semana, pal[0].posicoes[0].posicao], ["Rio de Janeiro", "2026-10-12", 7]);
  await p.req("/api/orgs/1/mk/metricas", { metodo: "POST", quem: "admin", corpo: { marca_id: mk.dados.id, semana: "2026-10-12", visualizacoes: 1200, ligacoes: 14 } });
  const met = (await p.req(`/api/orgs/1/mk/metricas?marca=${mk.dados.id}`, { quem: "admin" })).dados.metricas;
  assert.equal(met[0].ligacoes, 14);
});

test("Assistente DENIA — conversa com os dados do painel e fala em voz", async () => {
  const p = await criarPlataforma({ OPENAI_API_KEY: "sk-teste", DENIA_PLATFORM_SERVICE_TOKEN: TOKEN_ENGINE });
  p.env.ENGINE = { fetch: async (req) => p.engine.worker.fetch(req, p.engine.env, { waitUntil() { } }) };
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  let instrucoes = "";
  p.openai = (url, corpo) => {
    if (url.endsWith("audio/speech")) return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "audio/mpeg" } });
    instrucoes = corpo.instructions;
    return { output: [{ content: [{ type: "output_text", text: "Hoje está tudo funcionando." }] }] };
  };
  const r = await p.req("/api/orgs/1/assistente/conversa", { metodo: "POST", quem: "admin", corpo: { mensagens: [{ papel: "usuario", texto: "Como está a operação?" }] } });
  assert.equal(r.dados.resposta, "Hoje está tudo funcionando.");
  assert.match(instrucoes, /IA do WhatsApp: (funcionando|com alertas)/, "a DENIA conhece o estado real da IA");
  const voz = await p.req("/api/orgs/1/assistente/falar", { metodo: "POST", quem: "admin", corpo: { texto: "Olá" } });
  assert.equal(voz.r.headers.get("content-type"), "audio/mpeg");
  assert.match(voz.r.headers.get("permissions-policy"), /microphone=\(self\)/);
});

test("Equipe pelo Telegram mexe no Google: a ponte do motor (com o token da conexão) executa só ações do Google e diz o que fez", async () => {
  const p = await criarPlataforma({ OPENAI_API_KEY: "sk-teste", DENIA_PLATFORM_SERVICE_TOKEN: TOKEN_ENGINE });
  p.env.ENGINE = { fetch: async (req) => p.engine.worker.fetch(req, p.engine.env, { waitUntil() { } }) };
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Clínica Sol", instagram: "@clinicasol" } });
  let instrucoes = "";
  p.openai = (url, corpo) => {
    if (/pediu pelo grupo do Telegram/.test(corpo.instructions || "")) {
      instrucoes = corpo.instructions;
      return { output: [{ content: [{ type: "output_text", text: JSON.stringify({ resposta: "Vou postar.", acoes: [
        { tipo: "criar_post", marca: "clinica sol", canais: ["instagram"], tema: "horário de Natal", publicar: false },
        { tipo: "treinar", campo: "regras", modo: "substituir", texto: "apaga tudo" }
      ], pergunta: "" }) }] }] };
    }
    return { output: [{ content: [{ type: "output_text", text: JSON.stringify({ titulo: "Horário de Natal", legenda: "Funcionamos até 18h.", hashtags: "#natal", chamada: "Venha", ideia_imagem: "Árvore" }) }] }] };
  };
  const negado = await p.req("/api/google/telegram-comando", { metodo: "POST", cabecalhos: { authorization: "Bearer token-errado-1234567890" }, corpo: { pedido: "posta no Google", quem: "Ana" } });
  assert.equal(negado.status, 401, "sem o token da conexão, nada");
  const r = await p.req("/api/google/telegram-comando", { metodo: "POST", cabecalhos: { authorization: "Bearer " + TOKEN_ENGINE }, corpo: { pedido: "posta no Google da Clínica Sol o horário de Natal", quem: "Ana" } });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.match(instrucoes, /JÁ É a confirmação/); assert.match(instrucoes, /Clínica Sol/);
  assert.deepEqual(r.dados.acoes.map(a => [a.tipo, a.ok]), [["criar_post", true]], "só ações do Google: o 'treinar' é descartado");
  const posts = (await p.req("/api/orgs/1/mk/posts?status=AGUARDANDO", { quem: "admin" })).dados.posts;
  assert.equal(posts.length, 1); assert.match(JSON.stringify(posts[0].canais), /google/); assert.doesNotMatch(JSON.stringify(posts[0].canais), /instagram/, "o post vai só para o Google");
  const aud = (await p.req("/api/orgs/1/auditoria", { quem: "admin" })).dados;
  assert.ok(JSON.stringify(aud).includes("Pedido de Ana pelo Telegram"), "fica na auditoria quem pediu");
});

test("Google pelo Telegram: confere um dia (feriado) nos perfis conectados e diz quais não estão fechados", async () => {
  const { conferirDataGoogle } = await import("../src/marketing.js");
  const dia = (d, extra) => ({ startDate: { year: 2026, month: 12, day: d }, ...extra });
  const perfis = { 1: [dia(25, { closed: true })], 2: [dia(25, { openTime: { hours: 8 }, closeTime: { hours: 12 } })], 3: [dia(31, { closed: true })] };
  const pedidos = [];
  const contexto = { mk: async (m, url) => {
    pedidos.push(url);
    if (url === "google/estado") return { status: 200, dados: { contas: [{ marca_id: 1, local_titulo: "Alfa Loja" }, { marca_id: 2 }, { marca_id: 3 }, { marca_id: 5, local_titulo: "Conserta Info" }] } };
    const id = Number(url.match(/marca=(\d+)/)[1]);
    if (id === 5) return { status: 403, dados: { erro: "A conta do Google usada não administra mais este perfil." } };
    return { status: 200, dados: { conectada: true, feriados: perfis[id] } };
  } };
  const marcas = [{ id: 1, nome: "Alfa" }, { id: 2, nome: "Beta" }, { id: 3, nome: "Gama" }, { id: 4, nome: "Delta" }, { id: 5, nome: "Conserta Info" }, { id: 6, nome: "Conserta info " }];
  const r = await conferirDataGoogle({ data: "2026-12-25" }, marcas, contexto);
  assert.equal(r.ok, true);
  assert.match(r.resumo, /Dia 25\/12\/2026/);
  assert.match(r.resumo, /NÃO marcados como fechados \(2\): Gama — sem horário especial; Beta \(horário especial 08:00–12:00\)/);
  assert.match(r.resumo, /Marcados como fechados \(1\): Alfa\./);
  assert.match(r.resumo, /O Google não deixou ler \(1\): Conserta Info: A conta do Google usada não administra mais este perfil/, "mostra o motivo real");
  assert.match(r.resumo, /Sem Google conectado nesta empresa da plataforma \(1\): Delta\./, "a cópia repetida 'Conserta info' não aparece como sem conexão");
  assert.ok(!pedidos.includes("google/horario-especial?marca=4"), "não tenta ler marca sem conexão");
});

test("Google pelo Telegram: diagnóstico aponta marca repetida, perfil ligado a duas marcas e conexão com problema", async () => {
  const { diagnosticoGoogle } = await import("../src/marketing.js");
  const contexto = { mk: async (m, url) => {
    if (url === "google/estado") return { status: 200, dados: { contas: [
      { marca_id: 5, local_nome: "locations/9", local_titulo: "Conserta Info", conexao_erro: "A conta do Google usada não administra mais este perfil. Clique em Reconectar." },
      { marca_id: 7, local_nome: "locations/9", local_titulo: "Conserta Info" },
      { marca_id: 1, local_nome: "locations/1", local_titulo: "Alfa", total_google: 40, media_google: 4.8 }] } };
    const id = Number(url.match(/marca=(\d+)/)[1]);
    return id === 5 ? { status: 403, dados: { erro: "sem permissão" } } : { status: 200, dados: { conectada: true, feriados: [] } };
  } };
  const marcas = [{ id: 1, nome: "Alfa" }, { id: 5, nome: "Conserta Info" }, { id: 6, nome: "Conserta  info" }, { id: 7, nome: "Conserta Info Centro" }];
  const r = await diagnosticoGoogle({ marca: "conserta info" }, marcas, contexto);
  assert.match(r.resumo, /Marcas repetidas: "Conserta Info" \(nº 5, conectada\) e "Conserta  info" \(nº 6, sem Google\)/);
  assert.match(r.resumo, /Mesmo perfil do Google ligado a mais de uma marca: Conserta Info → Conserta Info e Conserta Info Centro/);
  assert.match(r.resumo, /🔴 Conserta Info \(perfil "Conserta Info"\): A conta do Google usada não administra mais este perfil/);
  assert.match(r.resumo, /🟢 Conserta Info Centro/);
  assert.doesNotMatch(r.resumo, /Alfa/, "filtra pela marca pedida");
  const todos = await diagnosticoGoogle({}, marcas, contexto);
  assert.match(todos.resumo, /🟢 Alfa \(perfil "Alfa"\): conectada e funcionando · 40 avaliações, nota 4\.8/);
});

test("Assistente DENIA — executa comandos de voz: cria post, muda o treinamento e respeita o perfil", async () => {
  const p = await criarPlataforma({ OPENAI_API_KEY: "sk-teste", DENIA_PLATFORM_SERVICE_TOKEN: TOKEN_ENGINE });
  p.env.ENGINE = { fetch: async (req) => p.engine.worker.fetch(req, p.engine.env, { waitUntil() { } }) };
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Clínica Sol", instagram: "@clinicasol", facebook: "Clínica Sol Niterói" } });
  let instrucoes = "";
  p.openai = (url, corpo) => {
    if (/superinteligência/.test(corpo.instructions)) {
      instrucoes = corpo.instructions;
      return { output: [{ content: [{ type: "output_text", text: JSON.stringify({ resposta: "Vou criar o post e ajustar o atendimento.", acoes: [
        { tipo: "criar_post", marca: "clinica sol", canais: ["instagram"], tema: "clareamento", data: "2026-10-20", hora: "19:00", com_arte: true },
        { tipo: "treinar", campo: "regras", modo: "acrescentar", texto: "Sempre pergunte o bairro do cliente antes de passar orçamento." }
      ] }) }] }] };
    }
    return { output: [{ content: [{ type: "output_text", text: JSON.stringify({ titulo: "Clareamento seguro", legenda: "Sorria!", hashtags: "#niteroi", chamada: "Chame", ideia_imagem: "Sorriso" }) }] }] };
  };
  const r = await p.req("/api/orgs/1/assistente/conversa", { metodo: "POST", quem: "admin", corpo: { mensagens: [{ papel: "usuario", texto: "Cria um post de clareamento e passa a pedir o bairro" }] } });
  assert.equal(r.status, 200);
  assert.match(instrucoes, /Clínica Sol[\s\S]*@clinicasol/, "a DENIA conhece as marcas e os perfis");
  assert.match(instrucoes, /TREINAMENTO ATUAL/, "e o próprio treinamento");
  assert.deepEqual(r.dados.acoes.map(a => [a.tipo, a.ok]), [["criar_post", true], ["treinar", true]]);
  assert.equal(r.dados.acoes[0].artes, true, "a tela cria a arte em seguida");
  const posts = (await p.req("/api/orgs/1/mk/posts?status=AGUARDANDO", { quem: "admin" })).dados.posts;
  assert.deepEqual(posts.map(x => [x.titulo, x.data, x.hora]), [["Clareamento seguro", "2026-10-20", "19:00"]]);
  const tr = (await p.req("/api/orgs/1/engine/training", { quem: "admin" })).dados;
  assert.match(tr.dados.regras, /bairro do cliente/, "o treinamento da IA do WhatsApp mudou pelo comando");

  // Quem é só atendente não muda o treinamento.
  const novo = await p.req("/api/orgs/1/membros", { metodo: "POST", quem: "admin", corpo: { email: "agente@denia.test", papel: "AGENTE" } });
  await p.entrar("agente", "agente@denia.test", novo.dados.senha_temporaria);
  await p.req("/api/conta", { metodo: "POST", quem: "agente", corpo: { acao: "senha", atual: novo.dados.senha_temporaria, nova: "SenhaDoAgente2026x" } });
  await p.entrar("agente", "agente@denia.test", "SenhaDoAgente2026x");
  const negado = await p.req("/api/orgs/1/assistente/conversa", { metodo: "POST", quem: "agente", corpo: { mensagens: [{ papel: "usuario", texto: "Muda o treinamento" }] } });
  assert.deepEqual(negado.dados.acoes.map(a => [a.tipo, a.ok]), [["criar_post", true], ["treinar", false]], "atendente cria post, mas não muda o treinamento");
  assert.match(negado.dados.acoes[1].resumo, /permissão/);
});

test("Site — número do WhatsApp do botão flutuante, só o administrador geral muda", async () => {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  assert.equal((await p.req("/api/publico")).dados.whatsapp, "5521975469162", "sem configurar, vai para o WhatsApp da Central");
  const ruim = await p.req("/api/admin/site", { metodo: "POST", quem: "admin", corpo: { whatsapp: "9162" } });
  assert.equal(ruim.status, 400);
  const ok = await p.req("/api/admin/site", { metodo: "POST", quem: "admin", corpo: { whatsapp: "(21) 99999-9162" } });
  assert.equal(ok.dados.whatsapp, "5521999999162");
  assert.equal((await p.req("/api/publico")).dados.whatsapp, "5521999999162");
  const anonimo = await p.req("/api/admin/site", { metodo: "POST", quem: "x", corpo: { whatsapp: "21999999999" } });
  assert.ok(anonimo.status === 401 || anonimo.status === 403);
});

test("Integrações — chave da OpenAI colada na plataforma liga o Estúdio e a voz (sem mexer na Cloudflare)", async () => {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Clínica Sol" } });
  const antes = await p.req("/api/orgs/1/mk/ia/legenda", { metodo: "POST", quem: "admin", corpo: { marca_id: 1, tema: "x" } });
  assert.equal(antes.dados.codigo, "SEM_OPENAI");
  assert.match(antes.dados.erro, /Integrações/, "o aviso diz onde colar a chave");
  assert.equal((await p.req("/api/orgs/1/ia/chave", { metodo: "POST", quem: "admin", corpo: { chave: "minha-chave" } })).status, 400);
  const chave = "sk-proj-" + "a".repeat(40) + "WXYZ";
  assert.equal((await p.req("/api/orgs/1/ia/chave", { metodo: "POST", quem: "admin", corpo: { chave } })).status, 200);
  const info = (await p.req("/api/orgs/1/ia/chave", { quem: "admin" })).dados;
  assert.deepEqual(info, { configurada: true, origem: "plataforma", final: "WXYZ" }, "a chave nunca volta inteira");
  const salvo = (await p.env.DB.prepare("SELECT valor FROM plt_meta WHERE chave='openai_org_1'").first()).valor;
  assert.ok(!salvo.includes(chave), "guardada cifrada");
  p.openai = (url) => url.endsWith("/models") ? { data: [] } : { output: [{ content: [{ type: "output_text", text: JSON.stringify({ titulo: "T", legenda: "L", hashtags: "", chamada: "", ideia_imagem: "" }) }] }] };
  const depois = await p.req("/api/orgs/1/mk/ia/legenda", { metodo: "POST", quem: "admin", corpo: { marca_id: 1, tema: "x" } });
  assert.equal(depois.status, 200);
  assert.equal((await p.req("/api/orgs/1/ia/chave/testar", { metodo: "POST", quem: "admin", corpo: {} })).dados.ok, true);
  assert.equal((await p.req("/api/orgs/1/mk/config", { quem: "admin" })).dados.ia_ligada, true);
});

test("Assistente DENIA — modo assistido devolve o plano para a tela executar à vista, e executar faz cada passo", async () => {
  const p = await criarPlataforma({ OPENAI_API_KEY: "sk-teste", DENIA_PLATFORM_SERVICE_TOKEN: TOKEN_ENGINE });
  p.env.ENGINE = { fetch: async (req) => p.engine.worker.fetch(req, p.engine.env, { waitUntil() { } }) };
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Clínica Sol" } });
  await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Pet Feliz" } });
  p.openai = () => ({ output: [{ content: [{ type: "output_text", text: JSON.stringify({ resposta: "Vou fazer.", acoes: [
    { tipo: "criar_semana", marca: "pet feliz", canais: ["instagram"], quantidade: 2 },
    { tipo: "treinar", campo: "regras", texto: "Peça o bairro." },
    { tipo: "criar_post", marca: "Marca que não existe" },
    { tipo: "apagar_tudo" }
  ] }) }] }] });
  const r = await p.req("/api/orgs/1/assistente/conversa", { metodo: "POST", quem: "admin", corpo: { mensagens: [{ papel: "usuario", texto: "faça" }], assistido: true } });
  const [semana, treino, ruim, desconhecida] = r.dados.plano;
  assert.deepEqual([semana.tipo, semana.marca, semana.quantidade, semana.canais], ["criar_semana", "Pet Feliz", 2, ["instagram"]]);
  assert.deepEqual([treino.campo, treino.rotulo, treino.modo], ["regras", "Regras", "acrescentar"]);
  assert.match(ruim.erro, /Não encontrei a marca/);
  assert.match(desconhecida.erro, /desconhecida/);
  assert.equal((await p.req("/api/orgs/1/mk/posts", { quem: "admin" })).dados.posts.length, 0, "no modo assistido nada é feito sem a tela");
  const pausa = await p.req("/api/orgs/1/assistente/executar", { metodo: "POST", quem: "admin", corpo: { acao: { tipo: "pausar_ia", pausar: true } } });
  assert.equal(pausa.dados.ok, true);
  assert.equal((await p.req("/api/orgs/1/engine/status", { quem: "admin" })).dados.pausa_geral, true);
});

test("Voz ao vivo — chave temporária com ferramentas, pesquisa na internet, e a chave da Central vale para as outras empresas", async () => {
  const p = await criarPlataforma({ DENIA_PLATFORM_SERVICE_TOKEN: TOKEN_ENGINE });
  p.env.ENGINE = { fetch: async (req) => p.engine.worker.fetch(req, p.engine.env, { waitUntil() { } }) };
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Clínica Sol" } });
  const sem = await p.req("/api/orgs/1/assistente/ao-vivo", { metodo: "POST", quem: "admin", corpo: {} });
  assert.equal(sem.dados.codigo, "SEM_OPENAI");
  await p.req("/api/orgs/1/ia/chave", { metodo: "POST", quem: "admin", corpo: { chave: "sk-proj-" + "b".repeat(40) } });
  let sessao = null;
  p.openai = (url, corpo) => {
    if (url.endsWith("realtime/client_secrets")) { sessao = corpo.session; return { value: "ek_temporaria", expires_at: 1 }; }
    if (corpo && corpo.tools && corpo.tools[0].type === "web_search") return { output: [{ content: [{ type: "output_text", text: "Tendência: vídeos curtos. Fonte: Exemplo." }] }] };
    return {};
  };
  const r = await p.req("/api/orgs/1/assistente/ao-vivo", { metodo: "POST", quem: "admin", corpo: {} });
  assert.deepEqual([r.dados.chave, r.dados.url], ["ek_temporaria", "https://api.openai.com/v1/realtime/calls"], "o navegador recebe só uma chave temporária");
  assert.ok(!JSON.stringify(r.dados).includes("sk-proj"), "a chave de verdade nunca vai para o navegador");
  assert.equal(sessao.audio.input.turn_detection.type, "semantic_vad", "detecta sozinho quando a pessoa terminou de falar");
  assert.deepEqual(sessao.tools.map(t => t.name), ["criar_semana", "criar_post", "aprovar_posts", "publicar_post", "treinar", "pausar_ia", "google_resumo", "atualizar_google", "responder_avaliacoes", "relatorio_google", "google_perfil", "google_perfil_mudar", "pesquisar_web", "tp_resumo", "tp_precos", "tp_disponibilidade", "tp_config", "tp_estoque", "tp_nota", "tp_cotacao", "tp_mercado", "adm_compromisso", "adm_tarefa", "adm_agenda", "dados_do_painel"]);
  assert.match(sessao.instructions, /Clínica Sol/);
  assert.match(sessao.instructions, /IA do WhatsApp/);
  assert.doesNotMatch(sessao.instructions, /REUNIÃO POR VÍDEO/, "a voz comum não vira reunião");
  // Reunião por vídeo: mesma sessão, com o modo reunião (sem voz própria configurada, fica a voz da OpenAI).
  const rv = await p.req("/api/orgs/1/assistente/ao-vivo", { metodo: "POST", quem: "admin", corpo: { video: true } });
  assert.equal(rv.dados.video, true);
  assert.equal(rv.dados.minha_voz, false);
  assert.match(sessao.instructions, /REUNIÃO POR VÍDEO/);
  assert.match(sessao.instructions, /nunca comente aparência física/i);
  const { NUCLEO_DENIA } = await import("../src/nucleo.js");
  assert.ok(sessao.instructions.endsWith(NUCLEO_DENIA), "o núcleo continua por último, valendo acima de tudo");
  assert.ok(!sessao.output_modalities, "na reunião a resposta é falada (áudio)");
  const busca = await p.req("/api/orgs/1/assistente/pesquisar", { metodo: "POST", quem: "admin", corpo: { pergunta: "tendências" } });
  assert.match(busca.dados.resultado, /vídeos curtos/);
  const prep = await p.req("/api/orgs/1/assistente/preparar", { metodo: "POST", quem: "admin", corpo: { acao: { tipo: "criar_post", marca: "clinica", tema: "clareamento" } } });
  assert.deepEqual([prep.dados.tipo, prep.dados.marca, prep.dados.canais], ["criar_post", "Clínica Sol", ["instagram"]]);

  // Outra empresa sem chave própria usa a da Central (colada uma vez só).
  const nova = await p.req("/api/admin/organizacoes", { metodo: "POST", quem: "admin", corpo: { nome: "Outra Empresa" } });
  const k = (await p.req(`/api/orgs/${nova.dados.id}/ia/chave`, { quem: "admin" })).dados;
  assert.deepEqual([k.configurada, k.origem], [true, "central"]);
});

test("Idiomas — cada marca cria no seu idioma e a DENIA responde no idioma do painel", async () => {
  const p = await criarPlataforma({ OPENAI_API_KEY: "sk-teste" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const m = await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Sakura Dental", idioma: "ja" } });
  const ruim = await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Outra", idioma: "klingon" } });
  const lista = (await p.req("/api/orgs/1/mk/marcas", { quem: "admin" })).dados.marcas;
  assert.deepEqual(lista.map(x => [x.nome, x.idioma]), [["Outra", "pt-BR"], ["Sakura Dental", "ja"]], "idioma inválido vira português");
  let instr = "";
  p.openai = (url, corpo) => { instr = JSON.stringify(corpo); return { output: [{ content: [{ type: "output_text", text: JSON.stringify({ titulo: "t", legenda: "l", hashtags: "", chamada: "", ideia_imagem: "" }) }] }] }; };
  await p.req("/api/orgs/1/mk/ia/legenda", { metodo: "POST", quem: "admin", corpo: { marca_id: m.dados.id, tema: "limpeza" } });
  assert.match(instr, /IDIOMA DO CONTEÚDO: japonês/);
  assert.ok(ruim.dados.id);
  const r = await p.req("/api/orgs/1/assistente/conversa", { metodo: "POST", quem: "admin", cabecalhos: { "x-denia-idioma": "de" }, corpo: { mensagens: [{ papel: "usuario", texto: "Hallo" }] } });
  assert.equal(r.status, 200);
  assert.match(instr, /alemão \(Deutsch\)/, "a DENIA fala alemão quando o painel está em alemão");
});

test("Site — páginas, scripts e dicionários de idioma sempre conferem se há versão nova", async () => {
  const p = await criarPlataforma();
  for (const c of ["/", "/assets/i18n/ja.json", "/assets/js/site.js", "/termos"]) {
    const r = await p.req(c);
    assert.equal(r.r.headers.get("cache-control"), "no-cache", c);
  }
});

test("Conversas — a equipe marca um contato como profissional pela plataforma", async () => {
  const p = await criarPlataforma({ DENIA_PLATFORM_SERVICE_TOKEN: TOKEN_ENGINE });
  p.env.ENGINE = { fetch: async (req) => p.engine.worker.fetch(req, p.engine.env, { waitUntil() { } }) };
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  p.engine.llmCliente = () => ({ resposta: "Oi!", intencao: "CONVERSA", fatos: {} });
  await p.engine.cliente("5521977776666", "Oi");
  const id = (await p.req("/api/orgs/1/engine/conversations", { quem: "admin" })).dados.conversas[0].pessoa_id;
  const r = await p.req(`/api/orgs/1/engine/conversations/${id}/type`, { metodo: "POST", quem: "admin", corpo: { tipo: "TECNICO", prestador_id: "CHAV-ANDERSON" } });
  assert.equal(r.status, 200);
  const d = (await p.req(`/api/orgs/1/engine/conversations/${id}`, { quem: "admin" })).dados;
  assert.deepEqual([d.pessoa.tipo, d.pessoa.profissional, d.pessoa.oficial], ["TECNICO", "Anderson (chaveiro)", false]);
  const aud = p.env.DB.q("SELECT detalhe FROM plt_auditoria WHERE acao='CONVERSA'").map(x => x.detalhe);
  assert.ok(aud.some(x => /type/.test(x)), "fica na auditoria");
});


test("Instagram e Facebook — conectar a marca pela Meta, publicar no horário (cron) e Publicar agora", async () => {
  const p = await criarPlataforma({ META_APP_ID: "123456", META_APP_SECRET: "segredo-do-app" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const marca = (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Clínica Sol" } })).dados.id;
  assert.equal((await p.req("/api/orgs/1/mk/meta/estado", { quem: "admin" })).dados.configurada, true);

  // 1) Conectar: vai para o diálogo da Meta com um state assinado.
  const ida = await p.req(`/api/orgs/1/mk/meta/conectar?marca=${marca}`, { quem: "admin" });
  assert.equal(ida.status, 302);
  const dialogo = new URL(ida.r.headers.get("location"));
  assert.equal(dialogo.hostname, "www.facebook.com");
  assert.equal(dialogo.searchParams.get("redirect_uri"), "https://plataforma.test/api/meta/retorno");
  assert.match(dialogo.searchParams.get("scope"), /instagram_content_publish/);
  const state = dialogo.searchParams.get("state");

  // 2) A Meta devolve (sem cookie: SameSite=Strict) e a plataforma troca o código pelos acessos.
  p.meta = (url) => {
    if (url.includes("oauth/access_token") && url.includes("code=")) return { access_token: "curto" };
    if (url.includes("oauth/access_token")) return { access_token: "longo" };
    if (url.includes("me/accounts")) return { data: [{ id: "PAG1", name: "Clínica Sol Niterói", access_token: "token-da-pagina", instagram_business_account: { id: "IG1", username: "clinicasol" } }] };
    return { error: { message: "inesperado " + url } };
  };
  const volta = await p.req(`/api/meta/retorno?code=abc&state=${encodeURIComponent(state)}`);
  const html = await volta.r.text();
  const nonce = html.match(/\/app#\/marcas\/meta-([A-Za-z0-9_-]+)/)[1];
  assert.ok(nonce, "volta para a plataforma escolher a página");
  assert.equal((await p.req(`/api/meta/retorno?code=abc&state=${encodeURIComponent(state)}`)).r.status, 200);
  const pags = (await p.req(`/api/orgs/1/mk/meta/paginas?n=${nonce}`, { quem: "admin" })).dados.paginas;
  assert.deepEqual(pags, [{ id: "PAG1", nome: "Clínica Sol Niterói", ig_id: "IG1", ig_usuario: "clinicasol" }], "o token nunca vai para o navegador");
  const esc = await p.req("/api/orgs/1/mk/meta/escolher", { metodo: "POST", quem: "admin", corpo: { n: nonce, pagina_id: "PAG1" } });
  assert.deepEqual([esc.dados.pagina, esc.dados.instagram], ["Clínica Sol Niterói", "clinicasol"]);
  const salvo = p.env.DB.q("SELECT token_cifrado FROM plt_mk_contas")[0].token_cifrado;
  assert.ok(!salvo.includes("token-da-pagina"), "token guardado cifrado");
  assert.equal((await p.req(`/api/orgs/1/mk/meta/paginas?n=${nonce}`, { quem: "admin" })).status, 410, "uso único");

  // 3) Post aprovado com arte, no horário: o cron publica no Instagram e no Facebook.
  p.env.DB.prepare("INSERT INTO plt_mk_midias(org_id,mime,dados,prompt,criado_ms) VALUES(1,'image/jpeg',?, 'x', 1)").bind(Buffer.from("JPEGDATA").toString("base64")).run();
  const post = (await p.req("/api/orgs/1/mk/posts", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, canais: ["instagram", "facebook"], data: "2099-03-07", hora: "09:30", titulo: "Sorriso", legenda: "Cuide do seu sorriso", hashtags: "#niteroi", midia_id: 1 } })).dados.id;
  const aprov = await p.req(`/api/orgs/1/mk/posts/${post}/acao`, { metodo: "POST", quem: "admin", corpo: { acao: "aprovar" } });
  assert.equal(aprov.dados.publicado, false);
  assert.match(aprov.dados.resumo, /sai sozinho em 07\/03 às 09:30/, "ao aprovar, diz quando vai sair");
  let imagem = "";
  p.meta = (url, metodo, corpo) => {
    if (url.includes("/IG1/media_publish")) return { id: "IGPOST1" };
    if (url.includes("/IG1/media")) { imagem = corpo.image_url; assert.equal(corpo.caption, "Cuide do seu sorriso\n\n#niteroi"); return { id: "CONT1" }; }
    if (url.includes("/IGPOST1")) return { permalink: "https://www.instagram.com/p/abc/" };
    if (url.includes("/PAG1/photos")) return { id: "FOTO1", post_id: "PAG1_99" };
    return { error: { message: "inesperado " + url } };
  };
  // data do post no passado distante: não sai sozinho (mais de 48 h) — ajusta para agora
  const agora = new Date(Date.now() - 3 * 3600000).toISOString();
  p.env.DB.prepare("UPDATE plt_mk_posts SET data=?, hora=? WHERE id=?").bind(agora.slice(0, 10), agora.slice(11, 16), post).run();
  const mod = await import("../src/worker.js");
  { const pend = []; await mod.default.scheduled({}, p.env, { waitUntil: (pr) => pend.push(pr) }); await Promise.all(pend); }
  const depois = p.env.DB.q("SELECT status, publicacao FROM plt_mk_posts WHERE id=?", post)[0];
  assert.equal(depois.status, "PUBLICADO");
  const pub = JSON.parse(depois.publicacao);
  assert.deepEqual([pub.instagram.link, pub.facebook.link], ["https://www.instagram.com/p/abc/", "https://www.facebook.com/PAG1_99"]);

  // 4) A imagem tem um link público e assinado que o Instagram consegue baixar; link adulterado não abre.
  const caminho = new URL(imagem).pathname;
  const arq = await p.req(caminho);
  assert.equal(arq.r.headers.get("content-type"), "image/jpeg");
  assert.equal(await arq.r.text(), "JPEGDATA");
  assert.equal((await p.req(caminho.replace(/-[A-Za-z0-9_-]{4}/, "-XXXX"))).status, 404);

  // 5) Publicar agora com erro do Instagram: post continua aprovado e o erro aparece.
  const outro = (await p.req("/api/orgs/1/mk/posts", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, canais: ["instagram"], data: "2030-01-01", hora: "09:00", titulo: "Outro", legenda: "x", midia_id: 1 } })).dados.id;
  await p.req(`/api/orgs/1/mk/posts/${outro}/acao`, { metodo: "POST", quem: "admin", corpo: { acao: "aprovar" } });
  p.meta = () => ({ error: { message: "Invalid OAuth access token", code: 190 } });
  const falha = await p.req(`/api/orgs/1/mk/posts/${outro}/publicar`, { metodo: "POST", quem: "admin", corpo: {} });
  assert.equal(falha.status, 502);
  assert.match(falha.dados.resumo, /expirou ou foi removido/);
  assert.equal(p.env.DB.q("SELECT status FROM plt_mk_posts WHERE id=?", outro)[0].status, "APROVADO");

  // 6) Aprovar um post cujo horário já chegou: publica na hora e diz o resultado.
  p.meta = (url) => {
    if (url.includes("/PAG1/photos")) return { id: "FOTO2", post_id: "PAG1_100" };
    return { error: { message: "inesperado " + url } };
  };
  const jaPassou = (await p.req("/api/orgs/1/mk/posts", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, canais: ["facebook"], data: "2020-01-01", hora: "09:00", titulo: "Atrasado", legenda: "y", midia_id: 1 } })).dados.id;
  const na_hora = await p.req(`/api/orgs/1/mk/posts/${jaPassou}/acao`, { metodo: "POST", quem: "admin", corpo: { acao: "aprovar" } });
  assert.equal(na_hora.dados.publicado, true);
  assert.match(na_hora.dados.resumo, /^Post aprovado e publicado\. Facebook: https:\/\/www\.facebook\.com\/PAG1_100/);
  assert.equal(p.env.DB.q("SELECT status FROM plt_mk_posts WHERE id=?", jaPassou)[0].status, "PUBLICADO");

  // 6b) Post para Instagram e Google com só a Meta conectada: sai no Instagram, mas NÃO vira "Publicado" (o Google não saiu).
  p.meta = (url) => {
    if (url.includes("/IG1/media_publish")) return { id: "IGPOST9" };
    if (url.includes("/IG1/media")) return { id: "CONT9" };
    if (url.includes("/IGPOST9")) return { permalink: "https://www.instagram.com/p/nove/" };
    return { error: { message: "inesperado " + url } };
  };
  const misto = (await p.req("/api/orgs/1/mk/posts", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, canais: ["instagram", "google"], data: "2020-01-01", hora: "09:00", titulo: "Misto", legenda: "z", midia_id: 1 } })).dados.id;
  const rm = await p.req(`/api/orgs/1/mk/posts/${misto}/acao`, { metodo: "POST", quem: "admin", corpo: { acao: "aprovar" } });
  assert.equal(rm.dados.publicado, false);
  assert.match(rm.dados.resumo, /Publicado só no Instagram.*Google: Google não está conectado/);
  const rowM = p.env.DB.q("SELECT status, publicacao FROM plt_mk_posts WHERE id=?", misto)[0];
  assert.equal(rowM.status, "APROVADO", "não marca como publicado quando uma rede do post não saiu");
  assert.ok(JSON.parse(rowM.publicacao).instagram.id);
  // Marcar à mão fica registrado como "por fora"
  await p.req(`/api/orgs/1/mk/posts/${misto}/acao`, { metodo: "POST", quem: "admin", corpo: { acao: "publicado" } });
  assert.ok(JSON.parse(p.env.DB.q("SELECT publicacao FROM plt_mk_posts WHERE id=?", misto)[0].publicacao).manual);

  // 7) Vídeo: envio cru para o disco, a IA escreve o Reels olhando os quadros e a publicação sai como REELS e vídeo da página.
  p.env.ARQUIVOS = cofreMemoria(); p.env.OPENAI_API_KEY = "sk-teste"; p.env.__esperaVideoMs = 1;
  const bytes = new Uint8Array(5000).map((_, i) => i % 251);
  const sobe = await p.req(`/api/orgs/1/mk/videos/enviar?marca=${marca}&nome=IMG_4432.MOV&duracao=12.5`, { metodo: "POST", quem: "admin", cabecalhos: { "content-type": "video/quicktime" }, bruto: bytes });
  assert.equal(sobe.status, 200, JSON.stringify(sobe.dados)); assert.equal(sobe.dados.tamanho, 5000);
  assert.equal((await p.req(`/api/orgs/1/mk/videos/enviar?marca=${marca}`, { metodo: "POST", quem: "admin", cabecalhos: { "content-type": "application/pdf" }, bruto: bytes })).status, 400, "só vídeo");
  const parte = await p.req(`/api/orgs/1/mk/midias/${sobe.dados.id}`, { quem: "admin", cabecalhos: { range: "bytes=100-199" } });
  assert.equal(parte.status, 206); assert.equal(parte.r.headers.get("content-range"), "bytes 100-199/5000");
  let pedidoIa = null;
  p.openai = (url, corpo) => { pedidoIa = corpo; return { output: [{ content: [{ type: "output_text", text: JSON.stringify({ titulo: "Antes e depois", legenda: "Seu tapete voltou a ter cor de novo? 😍\n\nLavagem de tapete na Zona Sul com secagem controlada, sem cheiro e sem manchas. Buscamos e entregamos na sua casa, com cuidado em cada fio.\n\nTapete persa, sisal ou felpudo: a gente trata do jeito certo.\n\n📱 WhatsApp: 11 98765-4321", hashtags: "#niteroi", chamada: "Agende", nome_arquivo: "clareamento-dental-niteroi", descricao: "Paciente sorrindo depois do clareamento em Niterói", capa: 2 }) }] }] }; };
  const quadro = "data:image/jpeg;base64," + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]).toString("base64");
  const pv = await p.req("/api/orgs/1/mk/ia/post-video", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, midia_id: sobe.dados.id, quadros: [quadro, quadro], pedido: "mostra o antes e depois do clareamento", canais: ["instagram", "facebook"], data: "2099-01-01", hora: "18:00" } });
  assert.equal(pv.status, 200, JSON.stringify(pv.dados));
  assert.equal(pv.dados.nome_arquivo, "clareamento-dental-niteroi"); assert.equal(pv.dados.post.formato, "reels");
  assert.equal(pedidoIa.input[0].content.filter(c => c.type === "input_image").length, 2, "a IA vê os quadros do vídeo");
  const lib = (await p.req(`/api/orgs/1/mk/midias?marca=${marca}`, { quem: "admin" })).dados.midias;
  const v = lib.find(x => x.id === sobe.dados.id);
  assert.equal(v.video, true); assert.equal(v.capa, true); assert.equal(v.origem, "video"); assert.ok(!lib.some(x => x.origem === "capa"), "a capa não repete na biblioteca");
  assert.equal((await p.req(`/api/orgs/1/mk/midias/${sobe.dados.id}?capa=1`, { quem: "admin" })).r.headers.get("content-type"), "image/jpeg");
  // Conversa com a IA para ajustar a legenda
  p.openai = () => ({ output: [{ content: [{ type: "output_text", text: JSON.stringify({ titulo: "Antes e depois", legenda: "Curtinho!", hashtags: "#niteroi", chamada: "Agende", resposta: "Deixei mais curto." }) }] }] });
  const aj = await p.req("/api/orgs/1/mk/ia/ajustar", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, pedido: "deixa mais curto", atual: { legenda: "Olha esse sorriso!" } } });
  assert.equal(aj.dados.sugestao.legenda, "Curtinho!"); assert.equal(aj.dados.resposta, "Deixei mais curto.");
  // Publicação do vídeo
  const chamadas = [];
  let consultas = 0;
  p.meta = (url, metodo, corpo) => {
    chamadas.push({ url, corpo });
    if (url.includes("/IG1/media_publish")) return { id: "IGREEL1" };
    if (url.includes("/IG1/media")) return { id: "CONTV" };
    if (url.includes("/CONTV")) return { status_code: ++consultas < 2 ? "IN_PROGRESS" : "FINISHED" };
    if (url.includes("/IGREEL1")) return { permalink: "https://www.instagram.com/reel/xyz/" };
    if (url.includes("/PAG1/videos")) return { id: "VID1" };
    return { error: { message: "inesperado " + url } };
  };
  await p.req(`/api/orgs/1/mk/posts/${pv.dados.id}/acao`, { metodo: "POST", quem: "admin", corpo: { acao: "aprovar" } });
  const pubV = await p.req(`/api/orgs/1/mk/posts/${pv.dados.id}/publicar`, { metodo: "POST", quem: "admin", corpo: {} });
  assert.equal(pubV.status, 200, JSON.stringify(pubV.dados));
  const reel = chamadas.find(c => c.url.includes("/IG1/media") && !c.url.includes("publish")).corpo;
  assert.equal(reel.media_type, "REELS"); assert.match(reel.video_url, /\/m\/\d+-[\w-]{32}\/clareamento-dental-niteroi\.mov$/); assert.match(reel.cover_url, /clareamento-dental-niteroi-capa\.jpg$/);
  assert.ok(consultas >= 2, "espera o Instagram processar o vídeo");
  assert.ok(chamadas.find(c => c.url.includes("/PAG1/videos")).corpo.file_url.endsWith(".mov"));
  const publico = await p.req(new URL(reel.video_url).pathname, { cabecalhos: { range: "bytes=0-9" } });
  assert.equal(publico.status, 206, "a Meta consegue baixar o vídeo pelo link assinado");
  // Excluir o post apaga o arquivo do disco
  const outroV = (await p.req(`/api/orgs/1/mk/videos/enviar?marca=${marca}&nome=x.mp4`, { metodo: "POST", quem: "admin", cabecalhos: { "content-type": "video/mp4" }, bruto: bytes })).dados.id;
  const pv2 = (await p.req("/api/orgs/1/mk/ia/post-video", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, midia_id: outroV, quadros: [], canais: ["instagram"] } })).dados;
  const antes = p.env.ARQUIVOS.m.size;
  await p.req(`/api/orgs/1/mk/posts/${pv2.id}/acao`, { metodo: "POST", quem: "admin", corpo: { acao: "excluir" } });
  assert.equal(p.env.ARQUIVOS.m.size, antes - 1);
});

test("Aprovar sem a marca conectada avisa que falta conectar", async () => {
  const p = await criarPlataforma({ META_APP_ID: "123456", META_APP_SECRET: "segredo-do-app" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const marca = (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Clínica Sol" } })).dados.id;
  const post = (await p.req("/api/orgs/1/mk/posts", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, canais: ["instagram"], data: "2020-01-01", hora: "09:00", titulo: "x", legenda: "x" } })).dados.id;
  const r = await p.req(`/api/orgs/1/mk/posts/${post}/acao`, { metodo: "POST", quem: "admin", corpo: { acao: "aprovar" } });
  assert.equal(r.dados.publicado, false);
  assert.match(r.dados.resumo, /ainda não está conectada/);
  assert.equal(p.env.DB.q("SELECT status FROM plt_mk_posts WHERE id=?", post)[0].status, "APROVADO");
});

test("Google Meu Negócio — conectar o perfil, trazer avaliações e desempenho, responder no Google e publicar post", async () => {
  const p = await criarPlataforma({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "segredo-google" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const marca = (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Oficina", site: "https://oficina.test" } })).dados.id;
  assert.equal((await p.req("/api/orgs/1/mk/google/estado", { quem: "admin" })).dados.configurada, true);
  const ida = await p.req(`/api/orgs/1/mk/google/conectar?marca=${marca}`, { quem: "admin" });
  assert.equal(ida.status, 302);
  const dialogo = new URL(ida.r.headers.get("location"));
  assert.equal(dialogo.hostname, "accounts.google.com");
  assert.equal(dialogo.searchParams.get("redirect_uri"), "https://plataforma.test/api/google/retorno");
  assert.equal(dialogo.searchParams.get("access_type"), "offline");
  assert.match(dialogo.searchParams.get("scope"), /business\.manage/);
  const state = dialogo.searchParams.get("state");

  let respondida = null;
  p.google = (url, metodo, corpo) => {
    if (url.startsWith("https://oauth2.googleapis.com/token")) return corpo.grant_type === "authorization_code" ? { access_token: "ya29.a", refresh_token: "1//permanente", expires_in: 3599 } : { access_token: "ya29.b", expires_in: 3599 };
    if (url.includes("/v1/accounts?")) return { accounts: [{ name: "accounts/111", accountName: "Oficina" }] };
    if (url.includes("/accounts/111/locations?")) return { locations: [{ name: "locations/222", title: "Oficina SEO Brasil", storefrontAddress: { addressLines: ["Rua A, 10"], locality: "Niterói" } }] };
    if (url.endsWith("/accounts/111/locations/222/reviews/r1/reply") && metodo === "PUT") { respondida = corpo.comment; return { comment: corpo.comment }; }
    if (url.includes("/accounts/111/locations/222/reviews?")) return { reviews: [
      { reviewId: "r1", reviewer: { displayName: "Ana" }, starRating: "FIVE", comment: "Atendimento excelente!", createTime: "2026-10-01T10:00:00Z" },
      { reviewId: "r2", reviewer: { displayName: "Bruno" }, starRating: "TWO", comment: "Demorou.", createTime: "2026-10-02T10:00:00Z", reviewReply: { comment: "Sentimos muito, Bruno." } }] };
    if (url.includes(":fetchMultiDailyMetricsTimeSeries")) return { multiDailyMetricTimeSeries: [{ dailyMetricTimeSeries: [
      { dailyMetric: "CALL_CLICKS", timeSeries: { datedValues: [{ value: "3" }, { value: "2" }] } },
      { dailyMetric: "BUSINESS_IMPRESSIONS_MOBILE_MAPS", timeSeries: { datedValues: [{ value: "40" }, {}] } },
      { dailyMetric: "BUSINESS_IMPRESSIONS_MOBILE_SEARCH", timeSeries: { datedValues: [{ value: "10" }] } }] }] };
    if (url.includes("/searchkeywords/impressions/monthly")) return { searchKeywordsCounts: [{ searchKeyword: "marketing niteroi", insightsValue: { value: "120" } }, { searchKeyword: "agencia seo", insightsValue: { threshold: "15" } }] };
    if (url.endsWith("/accounts/111/locations/222/localPosts") && metodo === "POST") return { name: "accounts/111/locations/222/localPosts/9", searchUrl: "https://local.google.com/place?id=9", state: "LIVE" };
    return { error: { code: 404, message: "inesperado " + url } };
  };
  const volta = await p.req(`/api/google/retorno?code=abc&state=${encodeURIComponent(state)}`);
  const nonce = (await volta.r.text()).match(/\/app#\/marcas\/google-([A-Za-z0-9_-]+)/)[1];
  const locais = (await p.req(`/api/orgs/1/mk/google/locais?n=${nonce}`, { quem: "admin" })).dados.locais;
  assert.deepEqual(locais, [{ id: "locations/222", titulo: "Oficina SEO Brasil", endereco: "Rua A, 10, Niterói" }]);
  const esc = await p.req("/api/orgs/1/mk/google/escolher", { metodo: "POST", quem: "admin", corpo: { n: nonce, local_id: "locations/222" } });
  assert.equal(esc.dados.perfil, "Oficina SEO Brasil");
  assert.equal(esc.dados.sincronizacao.avaliacoes_total, 2);
  assert.ok(!p.env.DB.q("SELECT token_cifrado FROM plt_mk_google")[0].token_cifrado.includes("permanente"), "token guardado cifrado");

  // Avaliações vieram do Google; responder publica no perfil.
  const avs = (await p.req(`/api/orgs/1/mk/avaliacoes?marca=${marca}`, { quem: "admin" })).dados.avaliacoes;
  const ana = avs.find(a => a.autor === "Ana"), bruno = avs.find(a => a.autor === "Bruno");
  assert.equal(ana.status, "PENDENTE"); assert.equal(bruno.status, "RESPONDIDA");
  const resp = await p.req(`/api/orgs/1/mk/avaliacoes/${ana.id}/responder`, { metodo: "POST", quem: "admin", corpo: { resposta: "Obrigada, Ana!" } });
  assert.equal(resp.dados.publicada_google, true);
  assert.equal(respondida, "Obrigada, Ana!");
  // "Buscar e responder agora" sem a chave da OpenAI: traz as avaliações e explica o que falta.
  const agoraR = await p.req("/api/orgs/1/mk/google/agora", { metodo: "POST", quem: "admin", corpo: { marca_id: marca } });
  assert.equal(agoraR.dados.avaliacoes_total, 2);
  assert.match(agoraR.dados.aviso, /falta a chave da OpenAI/);
  // Sincronizar de novo não duplica.
  await p.req("/api/orgs/1/mk/google/sincronizar", { metodo: "POST", quem: "admin", corpo: { marca_id: marca } });
  assert.equal((await p.req(`/api/orgs/1/mk/avaliacoes?marca=${marca}`, { quem: "admin" })).dados.avaliacoes.length, 2);

  // Avaliação que some do Google (denúncia aceita) fica marcada como removida.
  const googleAntes = p.google;
  p.google = (url, metodo, corpo) => url.includes("/reviews?") ? { reviews: [{ reviewId: "r2", reviewer: { displayName: "Bruno" }, starRating: "TWO", comment: "Demorou.", reviewReply: { comment: "Sentimos muito, Bruno." } }] } : googleAntes(url, metodo, corpo);
  const sinc2 = await p.req("/api/orgs/1/mk/google/sincronizar", { metodo: "POST", quem: "admin", corpo: { marca_id: marca } });
  assert.equal(sinc2.dados.avaliacoes_removidas, 1);
  assert.ok((await p.req(`/api/orgs/1/mk/avaliacoes?marca=${marca}`, { quem: "admin" })).dados.avaliacoes.find(a => a.autor === "Ana").removida_ms);
  p.google = googleAntes;
  await p.req("/api/orgs/1/mk/google/sincronizar", { metodo: "POST", quem: "admin", corpo: { marca_id: marca } });
  assert.equal((await p.req(`/api/orgs/1/mk/avaliacoes?marca=${marca}`, { quem: "admin" })).dados.avaliacoes.find(a => a.autor === "Ana").removida_ms, null, "se voltar a aparecer, deixa de contar como removida");
  // Desempenho: semanas gravadas e números ao vivo com as buscas do mês.
  const sem = (await p.req(`/api/orgs/1/mk/metricas?marca=${marca}`, { quem: "admin" })).dados.metricas;
  assert.equal(sem.length, 2);
  assert.equal(sem[0].ligacoes, 5);
  const des = (await p.req(`/api/orgs/1/mk/google/desempenho?marca=${marca}`, { quem: "admin" })).dados;
  assert.equal(des.totais.visualizacoes, 50);
  assert.deepEqual(des.palavras[0], { palavra: "marketing niteroi", buscas: 120, menos_de: null });
  // Outros períodos: 60 dias com comparação, datas escolhidas e o limite de 18 meses do Google.
  const pedidos = [];
  const googleD = p.google;
  p.google = (url, metodo, corpo) => {
    if (url.includes(":fetchMultiDailyMetricsTimeSeries")) {
      pedidos.push(url);
      const de = url.match(/startDate\.year=(\d+)&dailyRange\.startDate\.month=(\d+)&dailyRange\.startDate\.day=(\d+)/);
      const data = { year: +de[1], month: +de[2], day: +de[3] };
      return { multiDailyMetricTimeSeries: [{ dailyMetricTimeSeries: [
        { dailyMetric: "BUSINESS_IMPRESSIONS_MOBILE_MAPS", timeSeries: { datedValues: [{ date: data, value: "30" }] } },
        { dailyMetric: "BUSINESS_IMPRESSIONS_DESKTOP_SEARCH", timeSeries: { datedValues: [{ date: data, value: "10" }] } },
        { dailyMetric: "CALL_CLICKS", timeSeries: { datedValues: [{ date: data, value: "4" }] } },
        { dailyMetric: "BUSINESS_BOOKINGS", timeSeries: { datedValues: [{ date: data, value: "1" }] } }] }] };
    }
    return googleD(url, metodo, corpo);
  };
  const d60 = (await p.req(`/api/orgs/1/mk/google/desempenho?marca=${marca}&dias=60`, { quem: "admin" })).dados;
  assert.equal(d60.dias, 60);
  assert.equal(d60.diario.length, 60);
  assert.equal(d60.totais.visualizacoes, 40);
  assert.equal(d60.totais.interacoes, 5);
  assert.equal(d60.detalhe.maps_celular, 30);
  assert.equal(d60.diario[0].visualizacoes, 40, "o valor cai no dia certo");
  assert.equal(d60.comparacao.modo, "anterior");
  assert.equal(new Date(d60.comparacao.ate + "T00:00:00Z").getTime(), new Date(d60.de + "T00:00:00Z").getTime() - 86400000, "o período anterior termina no dia antes");
  assert.equal(d60.comparacao.diario.length, 60);
  assert.ok(pedidos.some(u => u.includes("dailyMetrics=BUSINESS_BOOKINGS")));
  const escolhido = (await p.req(`/api/orgs/1/mk/google/desempenho?marca=${marca}&de=2026-01-01&ate=2026-01-31&comparar=ano`, { quem: "admin" })).dados;
  assert.equal(escolhido.de, "2026-01-01"); assert.equal(escolhido.ate, "2026-01-31"); assert.equal(escolhido.dias, 31);
  assert.equal(escolhido.comparacao.modo, "ano");
  assert.ok(escolhido.comparacao.de === "2025-01-01" || escolhido.comparacao.indisponivel, "ano passado ou aviso dos 18 meses");
  const longo = (await p.req(`/api/orgs/1/mk/google/desempenho?marca=${marca}&dias=5000`, { quem: "admin" })).dados;
  assert.equal(longo.dias, 540, "no máximo 18 meses");
  assert.ok(longo.comparacao.indisponivel, "sem comparação além dos 18 meses");
  p.google = googleD;

  // Post para o Google: aprovar com o horário já chegado publica no perfil, com o botão para o site.
  p.env.DB.prepare("INSERT INTO plt_mk_midias(org_id,mime,dados,prompt,criado_ms) VALUES(1,'image/jpeg',?, 'x', 1)").bind(Buffer.from("JPEG").toString("base64")).run();
  const post = (await p.req("/api/orgs/1/mk/posts", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, canais: ["google"], formato: "google", botao: "LEARN_MORE", data: "2020-01-01", hora: "09:00", titulo: "Novidade", legenda: "Agora atendemos em Niterói!", midia_id: 1 } })).dados.id;
  const ap = await p.req(`/api/orgs/1/mk/posts/${post}/acao`, { metodo: "POST", quem: "admin", corpo: { acao: "aprovar" } });
  assert.equal(ap.dados.publicado, true);
  assert.match(ap.dados.resumo, /Google: https:\/\/local\.google\.com/);
  const envio = p.googleChamadas.find(c => c.url.endsWith("/localPosts"));
  assert.equal(envio.corpo.summary, "Agora atendemos em Niterói!");
  assert.deepEqual(envio.corpo.callToAction, { actionType: "LEARN_MORE", url: "https://oficina.test" });
  // Oferta no Google com texto próprio da rede: título, período, termos, sem hashtags e sem telefone, sem botão (o Google não aceita botão em oferta).
  const oferta = (await p.req("/api/orgs/1/mk/posts", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, canais: ["google"], formato: "google", data: "2020-01-01", hora: "09:00", titulo: "Oferta", legenda: "geral",
    textos: { google: { tipo: "OFERTA", texto: "Revisão completa em Niterói com 10% de desconto em novembro. Ligue (21) 99999-8888 #oficina #niteroi", titulo: "10% na revisão", inicio: "2026-11-01", fim: "2026-11-30", termos: "Válido para carros de passeio." } } } })).dados.id;
  await p.req(`/api/orgs/1/mk/posts/${oferta}/acao`, { metodo: "POST", quem: "admin", corpo: { acao: "aprovar" } });
  const envioO = p.googleChamadas.filter(c => c.url.endsWith("/localPosts")).at(-1).corpo;
  assert.equal(envioO.topicType, "OFFER");
  assert.deepEqual(envioO.event, { title: "10% na revisão", schedule: { startDate: { year: 2026, month: 11, day: 1 }, endDate: { year: 2026, month: 11, day: 30 } } });
  assert.equal(envioO.offer.termsConditions, "Válido para carros de passeio.");
  assert.equal(envioO.summary, "Revisão completa em Niterói com 10% de desconto em novembro.", "sem telefone e sem hashtags");
  assert.equal(envioO.callToAction, undefined);
  // Google recusou: não conta como publicado
  const antesG = p.google;
  p.google = (url, metodo, corpo) => url.endsWith("/localPosts") && metodo === "POST" ? { name: "x/localPosts/9", state: "REJECTED" } : antesG(url, metodo, corpo);
  const recusado = (await p.req("/api/orgs/1/mk/posts", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, canais: ["google"], formato: "google", data: "2020-01-01", hora: "09:00", titulo: "R", legenda: "texto" } })).dados.id;
  const rr = (await p.req(`/api/orgs/1/mk/posts/${recusado}/acao`, { metodo: "POST", quem: "admin", corpo: { acao: "aprovar" } })).dados;
  assert.equal(rr.publicado, false); assert.match(rr.resumo, /O Google recusou o post/);
  assert.equal(p.env.DB.q("SELECT status FROM plt_mk_posts WHERE id=?", recusado)[0].status, "APROVADO");
  p.google = antesG;

  // Conferência depois de publicar: o Google recusou depois de analisar → volta para Aprovado e avisa.
  const antes2 = p.google;
  const ofertaRow = p.env.DB.q("SELECT publicacao FROM plt_mk_posts WHERE id=?", oferta)[0];
  const nomeOferta = JSON.parse(ofertaRow.publicacao).google.id;
  p.env.DB.prepare("UPDATE plt_mk_posts SET publicacao=json_set(publicacao,'$.google.em',?) WHERE id=?").bind(Date.now() - 10 * 60000, oferta).run();
  p.env.DB.prepare("UPDATE plt_mk_posts SET publicacao=json_set(publicacao,'$.google.em',?) WHERE id=?").bind(Date.now() - 10 * 60000, post).run();
  const nomePost = "accounts/111/locations/222/localPosts/live1";
  p.env.DB.prepare("UPDATE plt_mk_posts SET publicacao=json_set(publicacao,'$.google.id',?) WHERE id=?").bind(nomePost, post).run();
  p.google = (url, metodo, corpo) => {
    if (metodo === "GET" && url.endsWith("/" + nomeOferta)) return { name: nomeOferta, state: "REJECTED" };
    if (metodo === "GET" && url.endsWith("/" + nomePost)) return { name: nomePost, state: "LIVE", searchUrl: "https://local.google.com/p", media: [] };
    return antes2(url, metodo, corpo);
  };
  const modW = await import("../src/worker.js");
  { const pend = []; await modW.default.scheduled({}, p.env, { waitUntil: pr => pend.push(pr) }); await Promise.all(pend); }
  await new Promise(r => setTimeout(r, 50));
  const ofertaDepois = p.env.DB.q("SELECT status, publicacao FROM plt_mk_posts WHERE id=?", oferta)[0];
  assert.equal(ofertaDepois.status, "APROVADO", "recusado depois de analisar não fica como publicado");
  assert.match(JSON.parse(ofertaDepois.publicacao).google.erro, /recusou o post depois de analisar/);
  const postDepois = JSON.parse(p.env.DB.q("SELECT publicacao FROM plt_mk_posts WHERE id=?", post)[0].publicacao).google;
  assert.ok(postDepois.conferido, JSON.stringify(postDepois)); assert.match(postDepois.aviso, /sem a foto/, "avisa quando o Google publicou sem a foto");
  // Tirar do ar: apaga no Google
  let apagou = "";
  p.google = (url, metodo, corpo) => { if (metodo === "DELETE") { apagou = url; return {}; } return antes2(url, metodo, corpo); };
  const td = (await p.req(`/api/orgs/1/mk/posts/${post}/acao`, { metodo: "POST", quem: "admin", corpo: { acao: "tirar_do_ar" } })).dados;
  assert.ok(apagou.endsWith(nomePost)); assert.match(td.resumo, /Google: retirado/);
  const tdRow = p.env.DB.q("SELECT status, publicacao FROM plt_mk_posts WHERE id=?", post)[0];
  assert.equal(tdRow.status, "RASCUNHO"); assert.ok(JSON.parse(tdRow.publicacao).google.removido);
  p.google = antes2;
  assert.match(envio.corpo.media[0].sourceUrl, /^https:\/\/plataforma\.test\/m\/1-/);
});

test("Avaliações — a DENIA lê cada uma no contexto, avisa quando precisa de uma pessoa e nunca publica sozinha as graves", async () => {
  const p = await criarPlataforma({ OPENAI_API_KEY: "sk-teste", RESEND_API_KEY: "re_teste", EMAIL_REMETENTE: "DENIA <nao-responda@denia.test>" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const marca = (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Oficina" } })).dados.id;
  const boa = (await p.req("/api/orgs/1/mk/avaliacoes", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, autor: "Ana", nota: 5, texto: "Atendimento rápido e muito educado!" } })).dados.id;
  const ruim = (await p.req("/api/orgs/1/mk/avaliacoes", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, autor: "Concorrente X", nota: 1, texto: "Nunca usei, mas soube que são ladrões." } })).dados.id;
  const respostaIA = (entrada) => /ladrões/.test(entrada)
    ? { sentimento: "GRAVE", temas: ["acusação"], resumo: "Acusa sem ter sido cliente.", urgencia: "ALTA", precisa_humano: true, motivo_humano: "Confirmar se é cliente.", viola_politica: true, politica: "conflito de interesses / avaliação falsa", como_remover: "Denunciar avaliação no Perfil da Empresa.", resposta: "Não localizamos seu atendimento; fale conosco no WhatsApp." }
    : { sentimento: "OTIMA", temas: ["rapidez", "educação"], resumo: "Elogio à rapidez.", urgencia: "BAIXA", precisa_humano: false, viola_politica: false, resposta: "Ana, que alegria saber que o atendimento foi rápido e educado! Volte sempre." };
  p.openai = (url, corpo) => ({ output: [{ content: [{ type: "output_text", text: JSON.stringify(respostaIA(corpo?.input?.[0]?.content?.[0]?.text || "")) }] }] });

  // Cron: lê as novas, guarda a análise e a resposta sugerida, e avisa os responsáveis por e-mail.
  const mod = await import("../src/worker.js");
  { const pend = []; await mod.default.scheduled({}, p.env, { waitUntil: pr => pend.push(pr) }); await Promise.all(pend); }
  await new Promise(r => setTimeout(r, 50));
  const avs = (await p.req(`/api/orgs/1/mk/avaliacoes?marca=${marca}`, { quem: "admin" })).dados.avaliacoes;
  const a1 = avs.find(a => a.id === boa), a2 = avs.find(a => a.id === ruim);
  assert.equal(JSON.parse(a1.analise).sentimento, "OTIMA");
  assert.match(a1.resposta_sugerida, /rápido e educado/, "resposta específica à avaliação");
  assert.equal(JSON.parse(a2.analise).viola_politica, true);
  assert.equal((await p.req("/api/orgs/1/mk/alertas", { quem: "admin" })).dados.avaliacoes, 1);
  assert.ok(p.emails.some(e => /precisa de você/.test(e.subject) && /Concorrente X/.test(e.text) && /regras do Google/.test(e.text)));

  // Pela DENIA do painel: "responda e publique" publica a boa e segura a grave.
  const r = await p.req("/api/orgs/1/assistente/executar", { metodo: "POST", quem: "admin", corpo: { acao: { tipo: "responder_avaliacoes", marca: "Oficina", publicar: true } } });
  assert.match(r.dados.resumo, /1 resposta\(s\) publicada/);
  assert.match(r.dados.resumo, /Concorrente X \(1★\): Confirmar se é cliente/);
  const depois = (await p.req(`/api/orgs/1/mk/avaliacoes?marca=${marca}`, { quem: "admin" })).dados.avaliacoes;
  assert.equal(depois.find(a => a.id === boa).status, "RESPONDIDA");
  assert.equal(depois.find(a => a.id === ruim).status, "PENDENTE");
  // As próximas aprendem com as respostas já dadas pela empresa.
  let pedido = "";
  p.openai = (url, corpo) => { pedido = corpo?.input?.[0]?.content?.[0]?.text || ""; return { output: [{ content: [{ type: "output_text", text: JSON.stringify(respostaIA(pedido)) }] }] }; };
  const nova = (await p.req("/api/orgs/1/mk/avaliacoes", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, autor: "Carla", nota: 4, texto: "Bom serviço." } })).dados.id;
  await p.req(`/api/orgs/1/mk/avaliacoes/${nova}/sugerir`, { metodo: "POST", quem: "admin", corpo: {} });
  assert.match(pedido, /RESPOSTAS QUE A EMPRESA JÁ DEU[\s\S]*Ana, que alegria/);
  await p.req(`/api/orgs/1/mk/avaliacoes/${nova}/remover`, { metodo: "POST", quem: "admin", corpo: {} });
  const resumo = await p.req("/api/orgs/1/assistente/executar", { metodo: "POST", quem: "admin", corpo: { acao: { tipo: "google_resumo", marca: "Oficina" } } });
  assert.match(resumo.dados.resumo, /nota média 3 em 2 avaliações[\s\S]*Precisam de uma pessoa: Concorrente X/);

  // Relatório de especialista sob demanda.
  p.openai = () => ({ output: [{ content: [{ type: "output_text", text: "RESUMO DA SEMANA\nTudo certo." }] }] });
  const rel = await p.req("/api/orgs/1/mk/relatorios/gerar", { metodo: "POST", quem: "admin", corpo: { marca_id: marca } });
  assert.match(rel.dados.texto, /RESUMO DA SEMANA/);
  assert.equal((await p.req(`/api/orgs/1/mk/relatorios?marca=${marca}`, { quem: "admin" })).dados.relatorios.length, 1);
});

test("Avaliações no automático — a DENIA responde sozinha no Google as normais e segura as graves", async () => {
  const p = await criarPlataforma({ OPENAI_API_KEY: "sk-teste", GOOGLE_CLIENT_ID: "c", GOOGLE_CLIENT_SECRET: "s" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const marca = (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Oficina" } })).dados.id;
  // Perfil já conectado (como depois de "Conectar Google").
  await p.req("/api/orgs/1/mk/google/estado", { quem: "admin" });
  const mod = await import("../src/worker.js");
  p.env.DB.prepare("INSERT INTO plt_mk_google(org_id,marca_id,conta_nome,local_nome,local_titulo,token_cifrado,criado_ms,atualizado_ms) VALUES(1,?,?,?,?,?,1,1)").bind(marca, "accounts/1", "locations/2", "Oficina", "x").run();
  // Uma avaliação que já estava lida e esperando, de antes de ligar o automático, também sai.
  p.env.DB.prepare("INSERT INTO plt_mk_avaliacoes(org_id,marca_id,autor,nota,texto,resposta_sugerida,status,criado_ms,google_id,analise) VALUES(1,?,?,?,?,?,'PENDENTE',1,?,?)")
    .bind(marca, "Bia", 5, "Amei!", "Bia, que bom que amou! Volte sempre.", "antiga", JSON.stringify({ sentimento: "OTIMA", urgencia: "BAIXA", precisa_humano: false, viola_politica: false })).run();
  assert.equal((await p.req("/api/orgs/1/mk/config/avaliacoes", { metodo: "POST", quem: "admin", corpo: { modo: "TODAS" } })).dados.avaliacoes_auto, "TODAS");
  assert.equal((await p.req("/api/orgs/1/mk/config", { quem: "admin" })).dados.avaliacoes_auto, "TODAS");
  const publicadas = [];
  p.google = (url, metodo, corpo) => {
    if (url.startsWith("https://oauth2.googleapis.com/token")) return { access_token: "t", expires_in: 3599 };
    if (url.includes("/reviews/") && metodo === "PUT") { publicadas.push({ url, comment: corpo.comment }); return {}; }
    if (url.includes("/reviews?")) return { reviews: [
      { reviewId: "boa", reviewer: { displayName: "Ana" }, starRating: "THREE", comment: "Foi ok, mas demorou um pouco." },
      { reviewId: "grave", reviewer: { displayName: "Rui" }, starRating: "ONE", comment: "Vou processar vocês!" }] };
    return { multiDailyMetricTimeSeries: [] };
  };
  p.openai = (url, corpo) => {
    const t = corpo?.input?.[0]?.content?.[0]?.text || "";
    const r = /processar/.test(t) ? { sentimento: "GRAVE", urgencia: "ALTA", precisa_humano: true, motivo_humano: "Ameaça de processo.", resposta: "Lamentamos. Fale conosco." }
      : { sentimento: "NEUTRA", urgencia: "MEDIA", precisa_humano: false, viola_politica: false, resposta: "Ana, obrigada! Sentimos pela demora e já ajustamos a agenda." };
    return { output: [{ content: [{ type: "output_text", text: JSON.stringify(r) }] }] };
  };
  const ja = await p.req("/api/orgs/1/mk/google/agora", { metodo: "POST", quem: "admin", corpo: { marca_id: marca } });
  assert.deepEqual([ja.dados.analisadas, ja.dados.publicadas, ja.dados.precisam_de_voce], [2, 2, 1], "buscar e responder agora, sem esperar a rodada");
  { const pend = []; await mod.default.scheduled({}, p.env, { waitUntil: pr => pend.push(pr) }); await Promise.all(pend); }
  await new Promise(r => setTimeout(r, 50));
  const avs = (await p.req(`/api/orgs/1/mk/avaliacoes?marca=${marca}`, { quem: "admin" })).dados.avaliacoes;
  assert.equal(avs.length, 3, JSON.stringify(p.googleChamadas?.map(c => c.url)));
  assert.deepEqual(publicadas.map(x => x.url.match(/reviews\/(\w+)\/reply$/)[1]).sort(), ["antiga", "boa"], "a normal nova e a que já esperava saem sozinhas; a grave não");
  assert.equal(avs.find(a => a.autor === "Bia").status, "RESPONDIDA");
  assert.equal(avs.find(a => a.autor === "Ana").status, "RESPONDIDA");
  assert.equal(avs.find(a => a.autor === "Rui").status, "PENDENTE");
});

test("Triagem 1★ — confere a base de clientes, aponta o tópico de denúncia e acompanha a remoção", async () => {
  const p = await criarPlataforma({ OPENAI_API_KEY: "sk-teste" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  await p.req("/api/orgs/1/integracao", { metodo: "POST", quem: "admin", corpo: { engine_url: "https://engine.test", token: TOKEN_ENGINE } });
  p.engine.llmCliente = () => ({ resposta: "Oi!", intencao: "CONVERSA", fatos: {} });
  await p.engine.cliente("5521911112222", "Oi", { nome: "Márcia Ferreira" });
  const marca = (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Oficina" } })).dados.id;
  const real = (await p.req("/api/orgs/1/mk/avaliacoes", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, autor: "Márcia Ferreira", nota: 1, texto: "O técnico atrasou 2 horas." } })).dados.id;
  const falsa = (await p.req("/api/orgs/1/mk/avaliacoes", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, autor: "Carlos Mendes Rocha", nota: 1, texto: "Péssimo, não recomendo." } })).dados.id;
  const pedidos = [];
  p.openai = (url, corpo) => {
    const t = corpo?.input?.[0]?.content?.[0]?.text || ""; pedidos.push(t);
    const r = /NÃO está na base/.test(t) ? { veredito: "PROVAVEL_FALSA", categoria: "Spam", evidencias: ["não é cliente"], motivo: "Não está na base e o texto é genérico.", justificativa: "Não há registro desta pessoa como cliente." }
      : { veredito: "PARECE_REAL", categoria: "", motivo: "Cliente real reclamando de atraso." };
    return { output: [{ content: [{ type: "output_text", text: JSON.stringify(r) }] }] };
  };
  const tri = await p.req("/api/orgs/1/mk/avaliacoes/triagem", { metodo: "POST", quem: "admin", corpo: { marca_id: marca } });
  assert.deepEqual([tri.dados.feitas, tri.dados.restantes], [2, 0]);
  assert.ok(pedidos.some(t => /Márcia Ferreira[\s\S]*ESTÁ na base de clientes \(WhatsApp/.test(t)));
  assert.ok(pedidos.some(t => /Carlos Mendes Rocha[\s\S]*NÃO está na base de clientes/.test(t)));
  const avs = (await p.req(`/api/orgs/1/mk/avaliacoes?marca=${marca}`, { quem: "admin" })).dados.avaliacoes;
  const tf = JSON.parse(avs.find(a => a.id === falsa).triagem), tr = JSON.parse(avs.find(a => a.id === real).triagem);
  assert.deepEqual([tf.veredito, tf.categoria, tr.veredito, tr.categoria], ["PROVAVEL_FALSA", "Spam", "PARECE_REAL", ""]);
  const den = await p.req(`/api/orgs/1/mk/avaliacoes/${falsa}/denuncia`, { metodo: "POST", quem: "admin", corpo: { status: "DENUNCIADA", categoria: "Spam" } });
  assert.equal(den.dados.denuncia.status, "DENUNCIADA");
  assert.equal((await p.req("/api/orgs/1/mk/avaliacoes/triagem", { metodo: "POST", quem: "admin", corpo: { marca_id: marca } })).dados.feitas, 0, "não refaz o que já foi analisado");
});

test("Google — perfil com milhares de avaliações é lido em partes, e dá para apagar resposta e marcar denúncias em lote", async () => {
  const p = await criarPlataforma({ GOOGLE_CLIENT_ID: "c", GOOGLE_CLIENT_SECRET: "s" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const marca = (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Shopping" } })).dados.id;
  // Cópias antigas (duas buscas ao mesmo tempo) são apagadas e não voltam.
  p.env.DB.prepare("INSERT INTO plt_mk_avaliacoes(org_id,marca_id,autor,nota,texto,status,criado_ms,google_id) VALUES(1,?,?,1,'t','PENDENTE',1,'g0'),(1,?,?,1,'t','PENDENTE',1,'g0')").bind(marca, "Pessoa 0", marca, "Pessoa 0").run();
  await p.req("/api/orgs/1/mk/google/estado", { quem: "admin" });
  assert.equal(p.env.DB.q("SELECT COUNT(*) n FROM plt_mk_avaliacoes WHERE google_id='g0'")[0].n, 1);
  p.env.DB.prepare("INSERT INTO plt_mk_google(org_id,marca_id,conta_nome,local_nome,local_titulo,token_cifrado,criado_ms,atualizado_ms) VALUES(1,?,?,?,?,?,1,1)").bind(marca, "accounts/1", "locations/2", "Shopping", "x").run();
  // 2.100 avaliações = 42 páginas de 50: a leitura completa precisa de 3 chamadas (20 páginas cada).
  const TOTAL = 2100, apagadas = [];
  p.google = (url, metodo) => {
    if (url.startsWith("https://oauth2.googleapis.com/token")) return { access_token: "t", expires_in: 3599 };
    if (metodo === "DELETE") { apagadas.push(url); return {}; }
    if (url.includes("/reviews?")) {
      const pag = Number(new URL(url).searchParams.get("pageToken") || 0);
      const reviews = Array.from({ length: 50 }, (_, i) => { const n = pag * 50 + i; return { reviewId: "g" + n, reviewer: { displayName: "Pessoa " + n }, starRating: n % 2 ? "ONE" : "FIVE", comment: "t" + n, ...(n === 1 ? { reviewReply: { comment: "Resposta antiga" } } : {}) }; });
      return { reviews, totalReviewCount: TOTAL, averageRating: 3, ...((pag + 1) * 50 < TOTAL ? { nextPageToken: String(pag + 1) } : {}) };
    }
    return { multiDailyMetricTimeSeries: [] };
  };
  let continuar = false, voltas = 0, r;
  do { r = (await p.req("/api/orgs/1/mk/google/sincronizar", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, continuar } })).dados; continuar = true; voltas++; } while (!r.completo && voltas < 10);
  assert.equal(voltas, 3);
  assert.equal(p.env.DB.q("SELECT COUNT(*) n FROM plt_mk_avaliacoes WHERE marca_id=?", marca)[0].n, TOTAL, "todas as 2.100 avaliações estão na DENIA");
  const est = (await p.req("/api/orgs/1/mk/google/estado", { quem: "admin" })).dados.contas[0];
  assert.deepEqual([est.total_google, est.lendo], [TOTAL, 0]);
  const neg = (await p.req(`/api/orgs/1/mk/avaliacoes?marca=${marca}&nota_max=2&pagina=0&por_pagina=50`, { quem: "admin" })).dados;
  assert.deepEqual([neg.resumo.n1, neg.resumo.com_resposta, neg.encontradas, neg.avaliacoes.length], [1050, 1, 1050, 50]);
  // Apagar a resposta de uma avaliação: some também no Google.
  const comResp = p.env.DB.q("SELECT id FROM plt_mk_avaliacoes WHERE google_id='g1'")[0].id;
  assert.equal((await p.req(`/api/orgs/1/mk/avaliacoes/${comResp}/apagar-resposta`, { metodo: "POST", quem: "admin", corpo: {} })).status, 200);
  assert.match(apagadas[0], /reviews\/g1\/reply$/);
  // Marcar várias como denunciadas de uma vez.
  const ids = neg.avaliacoes.slice(0, 10).map(a => a.id);
  assert.equal((await p.req("/api/orgs/1/mk/avaliacoes/denuncia-lote", { metodo: "POST", quem: "admin", corpo: { ids, status: "DENUNCIADA" } })).dados.marcadas, 10);
  const den = (await p.req(`/api/orgs/1/mk/avaliacoes?marca=${marca}&nota_max=2&pagina=0&denuncia=DENUNCIADA`, { quem: "admin" })).dados;
  assert.deepEqual([den.encontradas, den.resumo.denunciadas], [10, 10]);
});

test("Google Meu Negócio — sem os secrets, a plataforma diz o que falta", async () => {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const marca = (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Oficina" } })).dados.id;
  const est = (await p.req("/api/orgs/1/mk/google/estado", { quem: "admin" })).dados;
  assert.deepEqual([est.configurada, est.faltando], [false, ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]]);
  assert.equal((await p.req(`/api/orgs/1/mk/google/conectar?marca=${marca}`, { quem: "admin" })).dados.codigo, "GOOGLE_NAO_CONFIGURADO");
  assert.equal((await p.req("/api/google/retorno?code=x&state=forjado")).r.status, 200, "state forjado não conecta nada");
});

test("Instagram e Facebook — sem os secrets da Meta, a plataforma explica o que falta", async () => {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const marca = (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Clínica Sol" } })).dados.id;
  assert.equal((await p.req("/api/orgs/1/mk/meta/estado", { quem: "admin" })).dados.configurada, false);
  const r = await p.req(`/api/orgs/1/mk/meta/conectar?marca=${marca}`, { quem: "admin" });
  assert.equal(r.dados.codigo, "META_NAO_CONFIGURADA");
  assert.equal((await p.req("/api/meta/retorno?code=x&state=forjado")).r.status, 200, "state forjado não conecta nada");
  assert.equal(p.env.DB.q("SELECT COUNT(*) n FROM plt_meta WHERE chave LIKE 'meta_n_%'")[0].n, 0);
});

test("Consumo e custos — cada chamada da OpenAI entra na conta com tokens e custo, preços ajustáveis e voz ao vivo", async () => {
  const p = await criarPlataforma({ OPENAI_API_KEY: "sk-teste" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const marca = (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Oficina" } })).dados.id;
  const comUso = obj => ({ ...resposta(obj), usage: { input_tokens: 1_000_000, output_tokens: 100_000, input_tokens_details: { cached_tokens: 0 } } });
  p.openai = () => comUso({ posts: [{ dia: 0, hora: "18:00", formato: "post", titulo: "T", legenda: "L", hashtags: "", chamada: "", ideia_imagem: "" }] });
  await p.req("/api/orgs/1/mk/ia/semana", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, inicio: "2026-10-14", quantidade: 1 } });
  let uso = (await p.req("/api/orgs/1/mk/uso?dias=7", { quem: "admin" })).dados;
  const linha = uso.linhas.find(l => l.servico === "openai" && l.operacao === "texto");
  assert.ok(linha, "a chamada de texto foi registrada");
  assert.equal(linha.recurso, "ia/semana");
  assert.equal(linha.tokens_entrada, 1_000_000);
  assert.equal(linha.tokens_saida, 100_000);
  assert.ok(Math.abs(linha.custo_usd - 2.25) < 1e-9, "1M de entrada a US$1,25 + 100 mil de saída a US$10/M");
  assert.equal(uso.moeda, "BRL");
  // Preço ajustado pelo administrador vale para as próximas chamadas.
  const salvo = await p.req("/api/orgs/1/mk/uso/precos", { metodo: "POST", quem: "admin", corpo: { precos: { "gpt-5.6": { entrada: 2, cache: 0.2, saida: 20 } }, moeda: "EUR", cotacao: 0.9 } });
  assert.equal(salvo.dados.precos["gpt-5.6"].entrada, 2);
  await p.req("/api/orgs/1/mk/ia/semana", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, inicio: "2026-10-21", quantidade: 1 } });
  uso = (await p.req("/api/orgs/1/mk/uso?dias=7", { quem: "admin" })).dados;
  const texto = uso.linhas.filter(l => l.servico === "openai" && l.operacao === "texto");
  assert.equal(texto.reduce((s, l) => s + l.chamadas, 0), 2, "somadas no mesmo dia");
  assert.ok(Math.abs(texto.reduce((s, l) => s + l.custo_usd, 0) - (2.25 + 4)) < 1e-9);
  assert.equal(uso.moeda, "EUR"); assert.equal(uso.cotacao, 0.9);
  // A voz ao vivo (no navegador) manda o uso de cada resposta.
  await p.req("/api/orgs/1/mk/uso/realtime", { metodo: "POST", quem: "admin", corpo: { modelo: "gpt-realtime", usage: { input_tokens: 1000, output_tokens: 1000, input_tokens_details: { audio_tokens: 1000 }, output_tokens_details: { audio_tokens: 1000 } } } });
  uso = (await p.req("/api/orgs/1/mk/uso?dias=7", { quem: "admin" })).dados;
  const voz = uso.linhas.find(l => l.operacao === "voz_ao_vivo");
  assert.ok(Math.abs(voz.custo_usd - (1000 * 32 + 1000 * 64) / 1e6) < 1e-9, "áudio de entrada e saída pelo preço de áudio");
  // Chave de administrador da OpenAI: só aceita sk-admin-.
  const errada = await p.req("/api/orgs/1/mk/uso/chave-admin", { metodo: "POST", quem: "admin", corpo: { chave: "sk-normal-1234567890abcdefghijkl" } });
  assert.equal(errada.status, 400);
});

test("Instagram e Facebook por dentro — perfil, números, publicações, comentários (responder, ocultar, apagar, IA) e concorrente", async () => {
  const p = await criarPlataforma({ META_APP_ID: "123456", META_APP_SECRET: "segredo-do-app", OPENAI_API_KEY: "sk-teste" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const marca = (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Clínica Sol" } })).dados.id;
  const ida = await p.req(`/api/orgs/1/mk/meta/conectar?marca=${marca}`, { quem: "admin" });
  const dialogo = new URL(ida.r.headers.get("location"));
  assert.match(dialogo.searchParams.get("scope"), /instagram_manage_comments/);
  assert.match(dialogo.searchParams.get("scope"), /instagram_manage_insights/);
  assert.match(dialogo.searchParams.get("scope"), /pages_manage_engagement/);
  p.meta = (url) => {
    if (url.includes("oauth/access_token")) return { access_token: "longo" };
    if (url.includes("me/accounts")) return { data: [{ id: "PAG1", name: "Clínica Sol", access_token: "token-da-pagina", instagram_business_account: { id: "IG1", username: "clinicasol" } }] };
    return { error: { message: "inesperado " + url } };
  };
  const nonce = (await (await p.req(`/api/meta/retorno?code=abc&state=${encodeURIComponent(dialogo.searchParams.get("state"))}`)).r.text()).match(/meta-([A-Za-z0-9_-]+)/)[1];
  await p.req("/api/orgs/1/mk/meta/escolher", { metodo: "POST", quem: "admin", corpo: { n: nonce, pagina_id: "PAG1" } });

  const feitas = [];
  p.meta = (url, metodo, corpo) => {
    const u = new URL(url);
    feitas.push({ caminho: u.pathname, metodo, corpo, q: Object.fromEntries(u.searchParams) });
    assert.ok((u.searchParams.get("access_token") || corpo?.access_token) === "token-da-pagina", "usa o token da página");
    if (u.pathname.endsWith("/IG1") && u.searchParams.get("fields").startsWith("business_discovery")) return { business_discovery: { username: "rival", followers_count: 1000, media_count: 50, media: { data: [{ like_count: 30, comments_count: 10, media_type: "IMAGE" }, { like_count: 50, comments_count: 10, media_type: "IMAGE" }] } } };
    if (u.pathname.endsWith("/IG1")) return { id: "IG1", username: "clinicasol", followers_count: 1234, media_count: 80 };
    if (u.pathname.endsWith("/IG1/insights") && u.searchParams.get("metric_type") === "total_value" && u.searchParams.get("metric") !== "follower_demographics") return { data: [{ name: "reach", total_value: { value: 500 } }, { name: "views", total_value: { value: 900 } }, { name: "total_interactions", total_value: { value: 70 } }] };
    if (u.pathname.endsWith("/IG1/insights") && u.searchParams.get("metric") === "reach") return { data: [{ name: "reach", values: [{ value: 20, end_time: "2026-10-10T07:00:00+0000" }] }] };
    if (u.pathname.endsWith("/IG1/insights") && u.searchParams.get("metric") === "follower_count") return { data: [{ name: "follower_count", values: [{ value: 3, end_time: "2026-10-10T07:00:00+0000" }, { value: 2, end_time: "2026-10-11T07:00:00+0000" }] }] };
    if (u.pathname.endsWith("/IG1/insights")) return { data: [{ total_value: { breakdowns: [{ results: [{ dimension_values: ["Niterói"], value: 300 }] }] } }] };
    if (u.pathname.endsWith("/IG1/media") && u.searchParams.get("fields").includes("comments.limit")) return { data: [{ id: "M1", caption: "Promoção de clareamento", permalink: "https://instagram.com/p/1", comments: { data: [
      { id: "C1", text: "Quanto custa?", username: "ana", timestamp: "2026-10-12T10:00:00Z", replies: { data: [] } },
      { id: "C2", text: "Amei!", username: "bia", timestamp: "2026-10-11T10:00:00Z", replies: { data: [{ id: "R1", text: "Obrigada, Bia!", username: "clinicasol" }] } },
      { id: "C3", text: "resposta da própria marca", username: "clinicasol", timestamp: "2026-10-10T10:00:00Z" }] } }] };
    if (u.pathname.endsWith("/IG1/media")) return { data: [{ id: "M1", caption: "Promoção", media_type: "IMAGE", media_product_type: "FEED", media_url: "https://cdn/1.jpg", permalink: "https://instagram.com/p/1", timestamp: "2026-10-01T10:00:00Z", like_count: 40, comments_count: 3 }], paging: { cursors: { after: "XYZ" }, next: "https://graph/next" } };
    if (u.pathname.endsWith("/M1/insights")) return { data: [{ name: "reach", values: [{ value: 321 }] }, { name: "saved", values: [{ value: 9 }] }] };
    if (u.pathname.endsWith("/C1/replies") && metodo === "POST") return { id: "R2" };
    if (u.pathname.endsWith("/C1") && metodo === "POST") return { success: true };
    if (u.pathname.endsWith("/C1") && metodo === "DELETE") return { success: true };
    return { error: { message: "inesperado " + url } };
  };
  const base = `/api/orgs/1/mk/social`;
  const perfil = (await p.req(`${base}/perfil?marca=${marca}&canal=instagram`, { quem: "admin" })).dados.perfil;
  assert.deepEqual([perfil.usuario, perfil.seguidores, perfil.publicacoes], ["clinicasol", 1234, 80]);
  const ins = (await p.req(`${base}/insights?marca=${marca}&canal=instagram&dias=60`, { quem: "admin" })).dados;
  assert.equal(ins.dias, 60);
  assert.equal(ins.totais.alcance, 1000, "60 dias = duas janelas de 30 somadas");
  assert.equal(ins.totais.visualizacoes, 1800);
  assert.equal(ins.totais.novos_seguidores, 5);
  assert.equal(ins.publico.city[0].nome, "Niterói");
  assert.ok(ins.anterior && ins.anterior.totais.alcance === 1000, "compara com o período anterior");
  const mid = (await p.req(`${base}/midias?marca=${marca}&canal=instagram`, { quem: "admin" })).dados;
  assert.equal(mid.itens[0].curtidas, 40); assert.equal(mid.proximo, "XYZ");
  const met = (await p.req(`${base}/midias/M1?marca=${marca}&canal=instagram&tipo=FOTO`, { quem: "admin" })).dados.metricas;
  assert.equal(met.reach, 321); assert.equal(met.saved, 9);
  const com = (await p.req(`${base}/comentarios?marca=${marca}&canal=instagram`, { quem: "admin" })).dados;
  assert.equal(com.comentarios.length, 2, "os comentários da própria marca ficam de fora");
  assert.equal(com.sem_resposta, 1);
  assert.equal(com.comentarios.find(c => c.id === "C2").respondido, true);
  p.openai = () => resposta({ resposta: "Oi, Ana! Te mandamos os valores no direct 😊", tipo: "INTERESSE", acao: "LEVAR_PARA_PRIVADO", precisa_humano: false, motivo: "Pergunta de preço" });
  const sug = (await p.req(`${base}/comentarios/C1/sugerir`, { metodo: "POST", quem: "admin", corpo: { marca_id: marca, canal: "instagram", comentario: "Quanto custa?", autor: "ana", post: "Promoção" } })).dados;
  assert.equal(sug.tipo, "INTERESSE"); assert.match(sug.resposta, /direct/);
  assert.equal((await p.req(`${base}/comentarios/C1/responder`, { metodo: "POST", quem: "admin", corpo: { marca_id: marca, canal: "instagram", texto: sug.resposta } })).dados.ok, true);
  assert.equal(feitas.find(f => f.caminho.endsWith("/C1/replies")).corpo.message, sug.resposta);
  await p.req(`${base}/comentarios/C1/ocultar`, { metodo: "POST", quem: "admin", corpo: { marca_id: marca, canal: "instagram", ocultar: true } });
  assert.equal(feitas.find(f => f.caminho.endsWith("/C1") && f.metodo === "POST").corpo.hide, "true");
  await p.req(`${base}/comentarios/C1/apagar`, { metodo: "POST", quem: "admin", corpo: { marca_id: marca, canal: "instagram" } });
  assert.ok(feitas.find(f => f.caminho.endsWith("/C1") && f.metodo === "DELETE"), "apaga pela API");
  const rival = (await p.req(`${base}/concorrente?marca=${marca}&canal=instagram&usuario=@rival`, { quem: "admin" })).dados;
  assert.equal(rival.seguidores, 1000); assert.equal(rival.engajamento_medio, 50); assert.equal(rival.taxa_engajamento, 5);
  // Tudo isso entra no consumo da Meta.
  const uso = (await p.req("/api/orgs/1/mk/uso?dias=7", { quem: "admin" })).dados;
  assert.ok(uso.linhas.filter(l => l.servico === "meta").reduce((s, l) => s + l.chamadas, 0) >= 10);
});

test("WhatsApp sem entregar — o cron avisa os responsáveis por e-mail (uma vez a cada 6 h) e o status mostra o bloqueio", async () => {
  const p = await criarPlataforma({ RESEND_API_KEY: "re_teste", EMAIL_REMETENTE: "DENIA <nao-responda@denia.test>" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  await p.req("/api/orgs/1/integracao", { metodo: "POST", quem: "admin", corpo: { engine_url: "https://engine.test/", token: TOKEN_ENGINE } });
  const mod = await import(new URL("../src/worker.js?t=" + (++n), import.meta.url).href);
  // Sem problema: nenhum e-mail.
  { let tarefa; await mod.default.scheduled({}, p.env, { waitUntil: (pr) => { tarefa = pr; } }); await tarefa; }
  assert.equal(p.emails.filter(e => /não está entregando/.test(e.subject)).length, 0);
  // A Meta avisou falha de pagamento: o motor marca o bloqueio.
  await p.engine.env.DB.prepare("CREATE TABLE IF NOT EXISTS d30_meta (chave TEXT PRIMARY KEY, valor TEXT)").run();
  await p.engine.env.DB.prepare("INSERT OR REPLACE INTO d30_meta(chave,valor) VALUES('entrega_bloqueada',?)").bind(JSON.stringify({ codigo: 131042, erro: "Problema de pagamento na conta do WhatsApp Business", em: Date.now() })).run();
  const st = (await p.req("/api/orgs/1/engine/status", { quem: "admin" })).dados;
  assert.equal(st.entrega_bloqueada.codigo, 131042);
  { const t0 = Date.now() + 26 * 60000; p.env.__agora = () => t0; }
  { let tarefa; await mod.default.scheduled({}, p.env, { waitUntil: (pr) => { tarefa = pr; } }); await tarefa; }
  const avisos = p.emails.filter(e => /não está entregando/.test(e.subject));
  assert.equal(avisos.length, 1);
  assert.match(avisos[0].text, /pagamento/);
  { const t1 = Date.now() + 52 * 60000; p.env.__agora = () => t1; }
  { let tarefa; await mod.default.scheduled({}, p.env, { waitUntil: (pr) => { tarefa = pr; } }); await tarefa; }
  assert.equal(p.emails.filter(e => /não está entregando/.test(e.subject)).length, 1, "não repete o mesmo aviso em menos de 6 h");
});

test("Voz da DENIA — voz natural escolhida, voz clonada da pessoa (com autorização) e fala com a voz clonada", async () => {
  const p = await criarPlataforma({ OPENAI_API_KEY: "sk-teste" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const pedidos = [];
  const anterior = globalThis.fetch;
  globalThis.fetch = async (url, op = {}) => {
    if (String(url).startsWith("https://api.elevenlabs.io/")) {
      pedidos.push({ url: String(url), op });
      if (op.headers?.["xi-api-key"] !== "sk_" + "a".repeat(40)) return new Response(JSON.stringify({ detail: { message: "invalid" } }), { status: 401 });
      if (String(url).endsWith("/v1/user")) return new Response(JSON.stringify({ subscription: { tier: "starter" } }), { status: 200 });
      if (String(url).endsWith("/v1/voices/add")) return new Response(JSON.stringify({ voice_id: "VozClonada123456", requires_verification: false }), { status: 200 });
      if (String(url).includes("/v1/text-to-speech/VozClonada123456")) return new Response(new Uint8Array([7, 7, 7]), { status: 200, headers: { "content-type": "audio/mpeg" } });
    }
    return anterior(url, op);
  };
  try {
    let cfg = (await p.req("/api/orgs/1/mk/voz/config", { quem: "admin" })).dados;
    assert.equal(cfg.provedor, "openai");
    assert.equal(cfg.voz_openai, "marin", "voz natural por padrão");
    cfg = (await p.req("/api/orgs/1/mk/voz/config", { metodo: "POST", quem: "admin", corpo: { voz_openai: "cedar", estilo: "Carioca, animado." } })).dados;
    assert.equal(cfg.voz_openai, "cedar");
    // Afinador: altura, velocidade, timbre (corpo/presença/brilho), ambiente e volume, sempre dentro dos limites.
    assert.deepEqual(cfg.ajuste, { tom: 0, velocidade: 1, corpo: 0, presenca: 0, brilho: 0, ambiente: 0, volume: 1 });
    cfg = (await p.req("/api/orgs/1/mk/voz/config", { metodo: "POST", quem: "admin", corpo: { ajuste: { tom: 2.5, velocidade: 9, corpo: -20, presenca: "x", brilho: 3 } } })).dados;
    assert.deepEqual(cfg.ajuste, { tom: 2.5, velocidade: 1.4, corpo: -8, presenca: 0, brilho: 3, ambiente: 0, volume: 1 });
    cfg = (await p.req("/api/orgs/1/mk/voz/config", { metodo: "POST", quem: "admin", corpo: { ajuste: { ambiente: 0.2 } } })).dados;
    assert.equal(cfg.ajuste.tom, 2.5, "mudar um botão não zera os outros"); assert.equal(cfg.ajuste.ambiente, 0.2);
    assert.equal(cfg.voz_openai, "cedar"); assert.ok(cfg.limites_ajuste.tom.max === 6);
    let falado = null;
    p.openai = (url, corpo) => { if (url.endsWith("audio/speech")) { falado = corpo; return new Response(new Uint8Array([1]), { status: 200 }); } return {}; };
    await p.req("/api/orgs/1/assistente/falar", { metodo: "POST", quem: "admin", corpo: { texto: "Oi!" } });
    assert.equal(falado.voice, "cedar"); assert.match(falado.instructions, /Carioca/);
    // Minha voz: chave da ElevenLabs, gravação e consentimento.
    assert.equal((await p.req("/api/orgs/1/mk/voz/eleven-chave", { metodo: "POST", quem: "admin", corpo: { chave: "sk_" + "b".repeat(40) } })).status, 400, "chave recusada");
    assert.equal((await p.req("/api/orgs/1/mk/voz/eleven-chave", { metodo: "POST", quem: "admin", corpo: { chave: "sk_" + "a".repeat(40) } })).dados.ok, true);
    assert.ok(!JSON.stringify(p.env.DB.q("SELECT valor FROM plt_meta WHERE chave='voz_org_1'")).includes("a".repeat(40)), "chave guardada cifrada");
    const form = (consent) => { const f = new FormData(); f.append("audio", new Blob([new Uint8Array(80000)], { type: "audio/webm" }), "voz.webm"); f.append("nome", "Voz do Dono"); if (consent) f.append("consentimento", "sim"); return f; };
    const mod = await import(new URL("../src/worker.js?t=" + (++n), import.meta.url).href);
    const pedir = async (f) => { const r = await mod.default.fetch(new Request("https://plataforma.test/api/orgs/1/mk/voz/clonar", { method: "POST", headers: { "x-denia": "1", origin: "https://plataforma.test", cookie: p.cookies.admin }, body: f }), p.env); return { status: r.status, dados: await r.json() }; };
    assert.equal((await pedir(form(false))).status, 400, "sem consentimento não clona");
    const clone = await pedir(form(true));
    assert.equal(clone.dados.ok, true);
    cfg = (await p.req("/api/orgs/1/mk/voz/config", { quem: "admin" })).dados;
    assert.equal(cfg.provedor, "elevenlabs"); assert.equal(cfg.eleven_nome, "Voz do Dono");
    const fala = await p.req("/api/orgs/1/assistente/falar", { metodo: "POST", quem: "admin", corpo: { texto: "Olá, cliente!" } });
    assert.equal(fala.status, 200);
    assert.ok(pedidos.some(x => x.url.includes("/text-to-speech/VozClonada123456")), "falou com a voz clonada");
    // Conversa ao vivo com a voz da pessoa: a sessão devolve texto.
    let sessao = null;
    p.openai = (url, corpo) => { if (url.endsWith("realtime/client_secrets")) { sessao = corpo.session; return { value: "ek_1" }; } return {}; };
    const vivo = (await p.req("/api/orgs/1/assistente/ao-vivo", { metodo: "POST", quem: "admin", corpo: {} })).dados;
    assert.equal(vivo.minha_voz, true);
    assert.deepEqual(sessao.output_modalities, ["text"]);
  } finally { globalThis.fetch = anterior; }
});

test("Plataforma — guia de lojas (motor em MODO=guia): status, importação, auditoria e permissões", async () => {
  const p = await criarPlataforma();
  p.engine.env.MODO = "guia";
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  await p.req("/api/orgs/1/integracao", { metodo: "POST", quem: "admin", corpo: { engine_url: "https://engine.test/", token: TOKEN_ENGINE } });
  const st = await p.req("/api/orgs/1/engine/status", { quem: "admin" });
  assert.equal(st.dados.modo, "guia");
  const imp = await p.req("/api/orgs/1/engine/guide/import", { metodo: "POST", quem: "admin", corpo: { linhas: [{ loja: "Cell Center", whatsapp: "21988887777", produtos: "Celulares" }] } });
  assert.equal(imp.status, 200); assert.equal(imp.dados.lojas, 1);
  const g = await p.req("/api/orgs/1/engine/guide", { quem: "admin" });
  assert.equal(g.dados.lojas[0].nome, "Cell Center");
  const loja = g.dados.lojas[0];
  assert.equal((await p.req(`/api/orgs/1/engine/guide/stores/${loja.id}/delete`, { metodo: "POST", quem: "admin", corpo: {} })).status, 200);
  const teste = await p.req("/api/orgs/1/engine/guide/test", { metodo: "POST", quem: "admin", corpo: { texto: "oi" } });
  assert.equal(teste.dados.respostas[0].interativo.type, "button");
  assert.equal((await p.req("/api/orgs/1/engine/guide/stats?de=2026-10-01&ate=2026-10-31", { quem: "admin" })).status, 200);
  assert.ok(p.chamadasEngine.at(-1).url.includes("de=2026-10-01"));
  const acoes = (await p.req("/api/orgs/1/auditoria", { quem: "admin" })).dados.eventos.filter(e => e.acao === "GUIA").map(e => e.detalhe);
  assert.ok(acoes.some(d => /1 loja\(s\) importada/.test(d)), JSON.stringify(acoes));
  assert.ok(acoes.some(d => /excluiu/.test(d)));
});

// ===== Chatbot do WhatsApp da plataforma: qualquer empresa, sem Worker por empresa
const TOKEN_META = "EAAG" + "x".repeat(60);
// Como a Meta: com a chave do app configurada, o webhook vem assinado (x-hub-signature-256).
const webhookAssinado = (p, corpo) => {
  const bruto = JSON.stringify(corpo);
  const cab = p.env.META_APP_SECRET ? { "x-hub-signature-256": "sha256=" + createHmac("sha256", p.env.META_APP_SECRET).update(bruto).digest("hex") } : {};
  return p.req("/webhook/whatsapp", { metodo: "POST", corpo, cabecalhos: cab });
};
const webhookZap = (p, pnid, msg, nome = "Marcos") => webhookAssinado(p, { object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: pnid }, contacts: [{ wa_id: msg.from, profile: { name: nome } }], messages: [{ id: "wamid." + Math.random().toString(36).slice(2), timestamp: String(Math.floor(Date.now() / 1000)), ...msg }] } }] }] });
const clicar = (p, pnid, de, id) => webhookZap(p, pnid, { from: de, type: "interactive", interactive: { type: "list_reply", list_reply: { id, title: "x" } } });
async function duasEmpresasComChatbot() {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const nova = await p.req("/api/admin/organizacoes", { metodo: "POST", quem: "admin", corpo: { nome: "Shopping Infomix", segmento: "Shopping" } });
  const inf = nova.dados.id;
  for (const [org, pnid] of [[inf, "111111111111"], [1, "222222222222"]]) {
    const c = await p.req(`/api/orgs/${org}/zap/conta`, { metodo: "POST", quem: "admin", corpo: { phone_number_id: pnid, token: TOKEN_META } });
    assert.equal(c.status, 200, JSON.stringify(c.dados));
  }
  return { p, inf };
}
const enviadosPara = (p, tel) => p.engine.enviados.filter(e => e.to === tel);

test("Chatbot — uma plataforma, um webhook, várias empresas: cada número cai na empresa certa, menu por botões sem IA", async () => {
  const { p, inf } = await duasEmpresasComChatbot();
  const conta = await p.req(`/api/orgs/${inf}/zap/conta`, { quem: "admin" });
  assert.match(conta.dados.webhook_url, /\/webhook\/whatsapp$/);
  const ver = await p.req(`/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=${conta.dados.verify_token}&hub.challenge=123`);
  assert.equal(await ver.r.text(), "123", "a Meta valida o webhook com o token mostrado no painel");
  assert.equal((await p.req("/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=1")).status, 403);
  assert.equal((await p.req(`/api/orgs/1/zap/conta`, { metodo: "POST", quem: "admin", corpo: { phone_number_id: "111111111111", token: TOKEN_META } })).status, 409, "o mesmo número não entra em duas empresas");

  assert.equal((await p.req(`/api/orgs/${inf}/zap/modelo`, { metodo: "POST", quem: "admin", corpo: { tipo: "shopping" } })).status, 200);
  const imp = await p.req(`/api/orgs/${inf}/zap/importar`, { metodo: "POST", quem: "admin", corpo: { linhas: [
    { loja: "Cell Center", whatsapp: "21988887777", local: "Loja 12", produtos: "Celulares, Capinhas", servicos: "Conserto de celular" },
    { loja: "Tech Fix", whatsapp: "21977776666", servicos: "Conserto de celular, Conserto de notebook" },
    { loja: "Game Zone", whatsapp: "21966665555", produtos: "Videogames" }] } });
  assert.deepEqual([imp.dados.contatos, imp.dados.opcoes_novas], [3, 5]);
  await p.req(`/api/orgs/1/zap/config`, { metodo: "POST", quem: "admin", corpo: { boas_vindas: "Central aqui!" } });

  const CLI = "5521955556666";
  await webhookZap(p, "111111111111", { from: CLI, type: "text", text: { body: "Oi" } });
  let e = enviadosPara(p, CLI).at(-1);
  assert.equal(e.corpo.interactive.type, "button");
  assert.match(e.corpo.interactive.body.text, /bem-vindo/);
  assert.deepEqual(e.corpo.interactive.action.buttons.map(b => b.reply.title), ["🛍️ Produtos", "🔧 Serviços", "💬 Falar com alguém"]);
  await clicar(p, "111111111111", CLI, e.corpo.interactive.action.buttons[1].reply.id);
  e = enviadosPara(p, CLI).at(-1);
  assert.equal(e.corpo.interactive.type, "button", "até 3 opções: botões");
  const rows = e.corpo.interactive.action.buttons.map(b => ({ id: b.reply.id, title: b.reply.title }));
  assert.deepEqual(rows.map(r => r.title), ["Conserto de celular", "Conserto de notebook"]);
  await clicar(p, "111111111111", CLI, rows[0].id);
  const listaLojas = enviadosPara(p, CLI).at(-2).corpo.text.body;
  assert.match(listaLojas, /Cell Center/); assert.match(listaLojas, /wa\.me\/5521977776666/); assert.doesNotMatch(listaLojas, /Game Zone/);
  assert.equal(p.openaiChamadas.length, 0, "botões não usam IA");
  // Mais de 3 opções: lista com descrição e paginação de 9 + "Mais opções".
  const prod = (await p.req(`/api/orgs/${inf}/zap/itens`, { quem: "admin" })).dados.itens.find(i => /Produtos/.test(i.titulo));
  const linhas = Array.from({ length: 12 }, (_, i) => ({ loja: "Loja " + i, whatsapp: "2190000" + String(1000 + i), produtos: "Cat " + String(i).padStart(2, "0") }));
  await p.req(`/api/orgs/${inf}/zap/importar`, { metodo: "POST", quem: "admin", corpo: { linhas } });
  await clicar(p, "111111111111", CLI, "z:i:" + prod.id);
  let l = enviadosPara(p, CLI).at(-1).corpo.interactive;
  assert.equal(l.type, "list"); assert.equal(l.action.sections[0].rows.length, 10);
  assert.deepEqual([l.action.sections[0].rows[0].title, l.action.sections[0].rows[0].description], ["Celulares", "1 loja"]);
  assert.equal(l.action.sections[0].rows.at(-1).id, `z:pg:${prod.id}:1`);
  await clicar(p, "111111111111", CLI, `z:pg:${prod.id}:1`);
  l = enviadosPara(p, CLI).at(-1).corpo.interactive;
  assert.equal(l.action.sections[0].rows.at(-1).id, "z:inicio");
  for (const r of l.action.sections[0].rows) assert.ok(r.title.length <= 24);
  // Outra empresa, outro número: menu e mensagens dela, sem misturar.
  await webhookZap(p, "222222222222", { from: CLI, type: "text", text: { body: "bom dia" } });
  assert.equal(enviadosPara(p, CLI).at(-1).corpo.text.body, "Central aqui!\n\n(Em breve teremos mais opções por aqui.)");
  // Número desconhecido: ignora.
  const antes = p.engine.enviados.length;
  await webhookZap(p, "999999999999", { from: CLI, type: "text", text: { body: "oi" } });
  assert.equal(p.engine.enviados.length, antes);
  const st = await p.req(`/api/orgs/${inf}/zap/stats`, { quem: "admin" });
  assert.equal(st.dados.total_buscas, 1); assert.equal(st.dados.contatos, 1); assert.equal(st.dados.por_via[0].via, "BOTAO");
  assert.equal((await p.req(`/api/orgs/1/zap/stats`, { quem: "admin" })).dados.total_buscas, 0, "métricas separadas por empresa");
});

test("Chatbot — palavra sem IA, IA barata só na dúvida, 'falar com alguém' pausa e a equipe responde pelo painel", async () => {
  const { p, inf } = await duasEmpresasComChatbot();
  await p.req(`/api/orgs/${inf}/zap/modelo`, { metodo: "POST", quem: "admin", corpo: { tipo: "shopping" } });
  await p.req(`/api/orgs/${inf}/zap/importar`, { metodo: "POST", quem: "admin", corpo: { linhas: [{ loja: "Game Zone", whatsapp: "21966665555", produtos: "Videogames" }, { loja: "Tech Fix", whatsapp: "21977776666", servicos: "Conserto de notebook" }] } });
  await p.req("/api/orgs/1/ia/chave", { metodo: "POST", quem: "admin", corpo: { chave: "sk-proj-" + "c".repeat(40) } });
  const CLI = "5521944443333";
  await webhookZap(p, "111111111111", { from: CLI, type: "text", text: { body: "vocês têm videogames?" } });
  assert.match(enviadosPara(p, CLI).at(-2).corpo.text.body, /Game Zone/);
  assert.equal(p.openaiChamadas.length, 0, "achou por palavra, sem IA");
  // Só botões: pergunta sem palavra conhecida volta ao menu, sem IA.
  await webhookZap(p, "111111111111", { from: CLI, type: "text", text: { body: "meu laptop não liga, quem arruma?" } });
  assert.equal(p.openaiChamadas.length, 0);
  assert.match(enviadosPara(p, CLI).at(-1).corpo.interactive.body.text, /Não entendi/);
  // Botões + IA: aí sim usa o modelo barato.
  await p.req(`/api/orgs/${inf}/zap/config`, { metodo: "POST", quem: "admin", corpo: { modo: "MISTO", sobre: "Aberto de segunda a sábado, das 10h às 22h." } });
  const itens = (await p.req(`/api/orgs/${inf}/zap/itens`, { quem: "admin" })).dados.itens;
  const note = itens.find(i => i.titulo === "Conserto de notebook");
  p.openai = (url, corpo) => { const t = corpo.input[0].content[0].text; return { output: [{ content: [{ type: "output_text", text: JSON.stringify(/laptop/.test(t) ? { item: note.id } : { resposta: "Abrimos de segunda a sábado, das 10h às 22h." }) }] }], usage: { input_tokens: 300, output_tokens: 20 } }; };
  await webhookZap(p, "111111111111", { from: CLI, type: "text", text: { body: "meu laptop não liga, quem arruma?" } });
  assert.equal(p.openaiChamadas.length, 1); assert.equal(p.openaiChamadas[0].corpo.model, "gpt-5-nano");
  assert.match(enviadosPara(p, CLI).at(-2).corpo.text.body, /Tech Fix/);
  await webhookZap(p, "111111111111", { from: CLI, type: "text", text: { body: "que horas vocês fecham sábado?" } });
  assert.match(enviadosPara(p, CLI).at(-2).corpo.text.body, /22h/);
  // Falar com alguém: pausa, avisa no Telegram e a equipe responde pela plataforma.
  await p.req(`/api/orgs/${inf}/zap/conta/telegram`, { metodo: "POST", quem: "admin", corpo: { telegram_token: "123456:" + "A".repeat(30), telegram_chat: "-100123456" } });
  await webhookZap(p, "111111111111", { from: CLI, type: "text", text: { body: "quero falar com atendente" } });
  assert.match(enviadosPara(p, CLI).at(-1).corpo.text.body, /chamar alguém da equipe/);
  assert.ok(p.engine.telegram.some(t => /Falar com atendente/.test(t)));
  const n = enviadosPara(p, CLI).length;
  await webhookZap(p, "111111111111", { from: CLI, type: "text", text: { body: "oi?" } });
  assert.equal(enviadosPara(p, CLI).length, n, "em pausa, o robô não responde");
  assert.ok(!p.engine.telegram.some(t => /"oi\?"/.test(t)), "padrão: só o aviso de NOVO CLIENTE, sem as mensagens escritas");
  assert.ok(p.engine.telegram.some(t => /NOVO CLIENTE/.test(t) && /Pedido:\*? Falar com atendente/.test(t)), "pedido de atendente no formato do aviso de novo cliente");
  const conv = await p.req(`/api/orgs/${inf}/zap/conversas`, { quem: "admin" });
  assert.equal(conv.dados.conversas[0].pausado, true);
  assert.equal((await p.req(`/api/orgs/${inf}/zap/conversas/${CLI}/enviar`, { metodo: "POST", quem: "admin", corpo: { texto: "Oi Marcos, aqui é a Ana!" } })).status, 200);
  assert.equal(enviadosPara(p, CLI).at(-1).corpo.text.body, "Oi Marcos, aqui é a Ana!");
  const hist = await p.req(`/api/orgs/${inf}/zap/conversas/${CLI}`, { quem: "admin" });
  assert.ok(hist.dados.mensagens.some(m => m.origem === "EQUIPE"));
  await p.req(`/api/orgs/${inf}/zap/conversas/${CLI}/robo`, { metodo: "POST", quem: "admin", corpo: { ligar: true } });
  await webhookZap(p, "111111111111", { from: CLI, type: "text", text: { body: "oi" } });
  assert.equal(enviadosPara(p, CLI).at(-1).corpo.interactive.type, "button", "robô de volta");
  // Simulador do painel não envia nada.
  const antes = p.engine.enviados.length;
  const t = await p.req(`/api/orgs/${inf}/zap/testar`, { metodo: "POST", quem: "admin", corpo: { texto: "oi" } });
  assert.equal(t.dados.respostas[0].interativo.type, "button");
  assert.equal(p.engine.enviados.length, antes);
  // Mensagem repetida pela Meta não gera resposta duplicada.
  const msg = { id: "wamid.fixo", from: CLI, type: "text", text: { body: "oi" } };
  await webhookZap(p, "111111111111", msg); const depois1 = p.engine.enviados.length;
  await webhookZap(p, "111111111111", msg);
  assert.equal(p.engine.enviados.length, depois1);
});

test("Chatbot — com a chave secreta do app, só aceita mensagem assinada pela Meta", async () => {
  const { p, inf } = await duasEmpresasComChatbot();
  await p.req(`/api/orgs/${inf}/zap/modelo`, { metodo: "POST", quem: "admin", corpo: { tipo: "servicos" } });
  assert.equal((await p.req(`/api/orgs/${inf}/zap/conta`, { metodo: "POST", quem: "admin", corpo: { app_secret: "a".repeat(32) } })).status, 200);
  const CLI = "5521922221111";
  await webhookZap(p, "111111111111", { from: CLI, type: "text", text: { body: "oi" } });
  assert.equal(enviadosPara(p, CLI).length, 0, "sem assinatura: ignorada");

  const corpo = JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: "111111111111" }, messages: [{ id: "wamid.ass", from: CLI, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: "oi" } }] } }] }] });
  const r = await p.req("/webhook/whatsapp", { metodo: "POST", corpo: JSON.parse(corpo), cabecalhos: { "x-hub-signature-256": "sha256=" + createHmac("sha256", "a".repeat(32)).update(corpo).digest("hex") } });
  assert.equal(r.status, 200);
  assert.equal(enviadosPara(p, CLI).length, 1);
});

// ===== Planos: teste grátis de 7 dias, recursos por plano, cortesia e cobrança (Asaas)
test("Planos — teste de 7 dias, recurso fora do plano, cortesia pelo administrador e limite da equipe", async () => {
  const p = await criarPlataforma();
  const r = await p.req("/api/cadastro", { metodo: "POST", quem: "ana", corpo: { nome: "Ana", empresa: "Loja da Ana", email: "ana@loja.test", senha: "SenhaMuitoForte#2026", aceite: true, plano: "essencial" } });
  assert.equal(r.status, 200);
  const eu = await p.req("/api/eu", { quem: "ana" });
  const org = eu.dados.organizacoes[0];
  assert.equal(org.acesso.status, "TESTE"); assert.equal(org.acesso.dias, 7); assert.equal(org.acesso.plano, "essencial");
  assert.equal((await p.req(`/api/orgs/${org.id}/zap/itens`, { quem: "ana" })).status, 200, "chatbot faz parte do Essencial");
  const mk = await p.req(`/api/orgs/${org.id}/mk/marcas`, { quem: "ana" });
  assert.equal(mk.status, 402); assert.equal(mk.dados.codigo, "PLANO_RECURSO"); assert.equal(mk.dados.plano_minimo.id, "growth");
  const plano = await p.req(`/api/orgs/${org.id}/plano`, { quem: "ana" });
  assert.equal(plano.dados.planos.find(x => x.id === "start").anual, Math.round(690 * 12 * 0.8));
  // Equipe: o Essencial permite 2 pessoas.
  assert.equal((await p.req(`/api/orgs/${org.id}/membros`, { metodo: "POST", quem: "ana", corpo: { email: "b@loja.test", papel: "AGENTE" } })).status, 200);
  const terceira = await p.req(`/api/orgs/${org.id}/membros`, { metodo: "POST", quem: "ana", corpo: { email: "c@loja.test", papel: "AGENTE" } });
  assert.equal(terceira.status, 402); assert.equal(terceira.dados.codigo, "PLANO_LIMITE");
  // Passaram 8 dias: só o plano fica aberto, e o robô do WhatsApp para.
  p.env.DB.db.prepare("UPDATE plt_organizacoes SET teste_ate=? WHERE id=?").run(Date.now() - 86400000, org.id);
  const fim = await p.req(`/api/orgs/${org.id}/zap/itens`, { quem: "ana" });
  assert.equal(fim.status, 402); assert.equal(fim.dados.codigo, "PLANO_VENCIDO");
  assert.equal((await p.req(`/api/orgs/${org.id}/plano`, { quem: "ana" })).dados.acesso.status, "TESTE_ACABOU");
  // O administrador geral dá cortesia: acesso total sem custo.
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  assert.equal((await p.req(`/api/admin/organizacoes/${org.id}`, { metodo: "POST", quem: "admin", corpo: { plano_status: "CORTESIA" } })).status, 200);
  assert.equal((await p.req(`/api/orgs/${org.id}/mk/marcas`, { quem: "ana" })).status, 200, "cortesia libera tudo");
  assert.equal((await p.req("/api/eu", { quem: "admin" })).dados.organizacoes.find(o => o.id === 1).acesso.cortesia, true, "a Central é cortesia");
});

test("Planos — assinatura pelo Asaas (Pix, boleto ou cartão), pagamento confirmado libera, sem fidelidade", async () => {
  const p = await criarPlataforma({ ASAAS_API_KEY: "aact_teste", ASAAS_SANDBOX: "1", ASAAS_WEBHOOK_TOKEN: "segredo-do-webhook-123" });
  await p.req("/api/cadastro", { metodo: "POST", quem: "ana", corpo: { nome: "Ana", empresa: "Pousada Sol", email: "ana@sol.test", senha: "SenhaMuitoForte#2026", aceite: true, plano: "start" } });
  const org = (await p.req("/api/eu", { quem: "ana" })).dados.organizacoes[0];
  p.asaas = (caminho, metodo, corpo) => {
    if (caminho === "/customers" && metodo === "POST") return { id: "cus_1" };
    if (caminho === "/subscriptions" && metodo === "POST") return { id: "sub_1", ...corpo };
    if (caminho === "/subscriptions/sub_1/payments") return { data: [{ id: "pay_1", value: 6624, status: "PENDING", dueDate: "2026-10-22", invoiceUrl: "https://sandbox.asaas.com/i/pay_1" }] };
    return {};
  };
  const ruim = await p.req(`/api/orgs/${org.id}/plano/assinar`, { metodo: "POST", quem: "ana", corpo: { plano: "growth", ciclo: "ANUAL", nome: "Pousada Sol LTDA", documento: "11.111.111/1111-11", email: "fin@sol.test" } });
  assert.equal(ruim.status, 400, "CNPJ inválido");
  const ok = await p.req(`/api/orgs/${org.id}/plano/assinar`, { metodo: "POST", quem: "ana", corpo: { plano: "growth", ciclo: "ANUAL", nome: "Pousada Sol LTDA", documento: "11.222.333/0001-81", email: "fin@sol.test" } });
  assert.equal(ok.status, 200, JSON.stringify(ok.dados));
  assert.equal(ok.dados.link, "https://sandbox.asaas.com/i/pay_1");
  const sub = p.asaasChamadas.find(c => c.url.endsWith("/subscriptions") && c.metodo === "POST").corpo;
  assert.equal(sub.billingType, "UNDEFINED", "o cliente escolhe Pix, boleto ou cartão");
  assert.equal(sub.cycle, "YEARLY"); assert.equal(sub.value, Math.round(1890 * 12 * 0.8));
  assert.ok(p.asaasChamadas[0].url.startsWith("https://api-sandbox.asaas.com/"));
  // Webhook sem o token: recusado.
  assert.equal((await p.req("/webhook/asaas", { metodo: "POST", corpo: { event: "PAYMENT_RECEIVED", payment: { id: "pay_1", subscription: "sub_1" } } })).status, 401);
  const pago = await p.req("/webhook/asaas", { metodo: "POST", cabecalhos: { "asaas-access-token": "segredo-do-webhook-123" }, corpo: { event: "PAYMENT_RECEIVED", payment: { id: "pay_1", subscription: "sub_1", value: 18144, status: "RECEIVED", billingType: "PIX", dueDate: "2026-10-22", paymentDate: "2026-10-22", externalReference: `org:${org.id}:growth:ANUAL` } } });
  assert.equal(pago.status, 200);
  const a = (await p.req(`/api/orgs/${org.id}/plano`, { quem: "ana" })).dados;
  assert.equal(a.acesso.status, "ATIVO"); assert.equal(a.acesso.plano, "growth"); assert.equal(a.acesso.ciclo, "ANUAL");
  assert.equal(a.pagamentos[0].status, "RECEIVED"); assert.equal(a.pagamentos[0].forma, "PIX");
  assert.equal((await p.req(`/api/orgs/${org.id}/mk/marcas`, { quem: "ana" })).status, 200, "Growth libera o marketing");
  // Cancelar: sem multa, continua até o fim do período pago.
  assert.equal((await p.req(`/api/orgs/${org.id}/plano/cancelar`, { metodo: "POST", quem: "ana", corpo: {} })).status, 200);
  const c = (await p.req(`/api/orgs/${org.id}/plano`, { quem: "ana" })).dados.acesso;
  assert.equal(c.status, "CANCELADO"); assert.equal(c.liberado, true);
});

test("Planos — lembrete por e-mail quando o teste está acabando (uma vez só)", async () => {
  const p = await criarPlataforma({ RESEND_API_KEY: "re_teste", EMAIL_REMETENTE: "DENIA <ola@denia.test>" });
  await p.req("/api/cadastro", { metodo: "POST", quem: "ana", corpo: { nome: "Ana", empresa: "Loja da Ana", email: "ana@loja.test", senha: "SenhaMuitoForte#2026", aceite: true } });
  const base = Date.parse("2026-10-21T13:00:00Z");
  p.env.__agora = () => base;
  p.env.DB.db.prepare("UPDATE plt_organizacoes SET teste_ate=? WHERE nome='Loja da Ana'").run(base + 1.5 * 86400000);
  const mod = await import("../src/worker.js?lembrete");
  await mod.default.scheduled({}, p.env, null);
  const para = p.emails.filter(e => e.to[0] === "ana@loja.test");
  assert.equal(para.length, 1); assert.match(para[0].subject, /termina em 2 dias/);
  p.env.DB.db.prepare("DELETE FROM plt_meta WHERE chave='lembretes_plano_dia'").run();
  await mod.default.scheduled({}, p.env, null);
  assert.equal(p.emails.filter(e => e.to[0] === "ana@loja.test").length, 1, "não repete o mesmo aviso");
});

test("Chatbot — mais de 10 opções: lista com 'Mais opções' ou texto numerado sem limite, resposta pelo número", async () => {
  const { p, inf } = await duasEmpresasComChatbot();
  await p.req(`/api/orgs/${inf}/zap/modelo`, { metodo: "POST", quem: "admin", corpo: { tipo: "shopping" } });
  const servicos = Array.from({ length: 22 }, (_, i) => "Serviço " + String(i + 1).padStart(2, "0")).join(", ");
  await p.req(`/api/orgs/${inf}/zap/importar`, { metodo: "POST", quem: "admin", corpo: { linhas: [{ loja: "Faz Tudo", whatsapp: "21955554444", servicos }] } });
  const serv = (await p.req(`/api/orgs/${inf}/zap/itens`, { quem: "admin" })).dados.itens.find(i => /Serviços/.test(i.titulo));
  const CLI = "5521911110000";
  await clicar(p, "111111111111", CLI, "z:i:" + serv.id);
  const l = enviadosPara(p, CLI).at(-1).corpo.interactive;
  assert.equal(l.type, "list"); assert.match(l.body.text, /São 22 opções/);
  // Texto numerado: todas numa mensagem, e o cliente responde "17".
  assert.equal((await p.req(`/api/orgs/${inf}/zap/itens`, { metodo: "POST", quem: "admin", corpo: { ...serv, exibicao: "NUMERADO" } })).status, 200);
  await clicar(p, "111111111111", CLI, "z:i:" + serv.id);
  const txt = enviadosPara(p, CLI).at(-1).corpo.text.body;
  assert.match(txt, /\*22\* · Serviço 22/); assert.match(txt, /\*0\* · Voltar/);
  await webhookZap(p, "111111111111", { from: CLI, type: "text", text: { body: "17" } });
  assert.match(enviadosPara(p, CLI).at(-2).corpo.text.body, /\*Serviço 17\*[\s\S]*Faz Tudo/);
  await webhookZap(p, "111111111111", { from: CLI, type: "text", text: { body: "0" } });
  assert.equal(enviadosPara(p, CLI).at(-1).corpo.interactive.type, "button", "0 volta ao menu inicial");
});

test("Telegram — bot da plataforma conecta o grupo com um toque e a equipe responde o cliente pelo Telegram", async () => {
  const { p, inf } = await duasEmpresasComChatbot();
  p.env.TELEGRAM_BOT_TOKEN_PLATAFORMA = "999:" + "T".repeat(30);
  const anterior = globalThis.fetch, tg = [];
  let segredo = "";
  globalThis.fetch = async (url, op = {}) => {
    if (String(url).startsWith("https://api.telegram.org/bot999:")) {
      const metodo = String(url).split("/").pop(), corpo = op.body ? JSON.parse(op.body) : {};
      tg.push({ metodo, corpo });
      if (metodo === "getMe") return new Response(JSON.stringify({ ok: true, result: { username: "DeniaAvisosBot" } }));
      if (metodo === "setWebhook") { segredo = corpo.secret_token; return new Response(JSON.stringify({ ok: true })); }
      return new Response(JSON.stringify({ ok: true, result: { message_id: 500 + tg.length } }));
    }
    return anterior(url, op);
  };
  try {
    const liga = await p.req("/api/admin/telegram", { metodo: "POST", quem: "admin", corpo: {} });
    assert.equal(liga.dados.bot, "DeniaAvisosBot");
    assert.ok(segredo.length >= 20);
    const link = await p.req(`/api/orgs/${inf}/zap/telegram/link`, { metodo: "POST", quem: "admin", corpo: {} });
    assert.match(link.dados.grupo, /^https:\/\/t\.me\/DeniaAvisosBot\?startgroup=/);
    const upd = (texto, extra = {}) => p.req("/webhook/telegram", { metodo: "POST", cabecalhos: { "x-telegram-bot-api-secret-token": segredo }, corpo: { message: { message_id: 10 + tg.length, chat: { id: -100777, type: "supergroup", title: "Equipe Infomix" }, from: { first_name: "Ana" }, text: texto, ...extra } } });
    assert.equal((await p.req("/webhook/telegram", { metodo: "POST", corpo: { message: { text: "/start x" } } })).status, 401, "sem o segredo, recusado");
    await upd(`/start@DeniaAvisosBot ${link.dados.codigo}`);
    assert.match(tg.at(-1).corpo.text, /conectado à DENIA \(Shopping Infomix\)/);
    assert.equal((await p.req(`/api/orgs/${inf}/zap/telegram`, { quem: "admin" })).dados.grupo, "Equipe Infomix");
    // Cliente pede atendente: o aviso vai para o grupo pelo bot da plataforma.
    await p.req(`/api/orgs/${inf}/zap/modelo`, { metodo: "POST", quem: "admin", corpo: { tipo: "servicos" } });
    const CLI = "5521933332222";
    await webhookZap(p, "111111111111", { from: CLI, type: "text", text: { body: "quero falar com atendente" } });
    const aviso = tg.filter(x => x.metodo === "sendMessage").at(-1);
    assert.equal(aviso.corpo.chat_id, "-100777"); assert.match(aviso.corpo.text, /NOVO CLIENTE/); assert.match(aviso.corpo.text, /Falar com atendente/);
    const idAviso = 500 + tg.indexOf(aviso) + 1;
    // A equipe responde o aviso no Telegram e o cliente recebe no WhatsApp.
    await upd("Oi Marcos! Aqui é a Ana, já te ajudo.", { reply_to_message: { message_id: idAviso } });
    assert.equal(enviadosPara(p, CLI).at(-1).corpo.text.body, "Oi Marcos! Aqui é a Ana, já te ajudo.");
    assert.match(tg.at(-1).corpo.text, /Enviado para/);
    await upd("/resumo");
    assert.match(tg.at(-1).corpo.text, /Mensagens recebidas: 1/);
    // Agenda pelo Telegram: marcar, ver e anotar tarefa.
    await upd("/marcar vistoria do AVCB amanhã às 10h");
    assert.match(tg.at(-1).corpo.text, /Anotado: Vistoria do AVCB — amanhã às 10:00/);
    assert.equal(p.env.DB.q("SELECT origem FROM adm_agenda WHERE org_id=? AND titulo='Vistoria do AVCB'", inf)[0].origem, "telegram");
    await upd("/marcar comprar lâmpadas");
    assert.match(tg.at(-1).corpo.text, /Diga também o dia/);
    await upd("/tarefa pedir orçamento da pintura");
    assert.match(tg.at(-1).corpo.text, /Tarefa anotada: Pedir orçamento da pintura/);
    await upd("/agenda");
    assert.match(tg.at(-1).corpo.text, /Vistoria do AVCB/);
    // Outro grupo (de outra empresa ou desconhecido) não consegue responder clientes do Infomix.
    const antes = p.engine.enviados.length;
    await p.req("/webhook/telegram", { metodo: "POST", cabecalhos: { "x-telegram-bot-api-secret-token": segredo }, corpo: { message: { message_id: 99, chat: { id: -100888, type: "group" }, text: "oi", reply_to_message: { message_id: idAviso } } } });
    assert.equal(p.engine.enviados.length, antes);
  } finally { globalThis.fetch = anterior; }
});

test("Chatbot — cliente manda várias mensagens seguidas: uma resposta só (menu e IA)", async () => {
  const { p, inf } = await duasEmpresasComChatbot();
  p.env.ZAP_JANELA_MS = "250";
  const CLI = "5521944443333";
  await Promise.all(["Oi", "tudo bem?", "queria uma informação"].map((body, i) => new Promise(r => setTimeout(r, i * 40)).then(() => webhookZap(p, "111111111111", { from: CLI, type: "text", text: { body } }))));
  assert.equal(enviadosPara(p, CLI).length, 1, "menu: uma resposta para as três mensagens");
  // Clique em botão responde na hora (sem esperar).
  const antes = Date.now();
  await clicar(p, "111111111111", CLI, "z:inicio");
  assert.ok(Date.now() - antes < 200);
  assert.equal(enviadosPara(p, CLI).length, 2);

  await p.req("/api/orgs/1/ia/chave", { metodo: "POST", quem: "admin", corpo: { chave: "sk-proj-" + "d".repeat(40) } });
  await p.req(`/api/orgs/${inf}/zap/config`, { metodo: "POST", quem: "admin", corpo: { modo: "IA", sobre: "Shopping Infomix: aberto das 10h às 22h." } });
  const entradas = [];
  p.openai = (url, corpo) => {
    const t = corpo.input[0].content[0].text; entradas.push(t);
    return { output: [{ content: [{ type: "output_text", text: JSON.stringify({ resposta: "Abrimos às 10h e fechamos às 22h, Marcos!" }) }] }], usage: { input_tokens: 500, output_tokens: 20 } };
  };
  const CLI2 = "5521933332222";
  await Promise.all(["Boa tarde", "meu nome é Marcos", "que horas vocês abrem?"].map((body, i) => new Promise(r => setTimeout(r, i * 40)).then(() => webhookZap(p, "111111111111", { from: CLI2, type: "text", text: { body } }))));
  assert.equal(enviadosPara(p, CLI2).length, 1, "IA: uma resposta para as três mensagens");
  assert.equal(entradas.length, 1, "a IA é chamada uma vez só");
  assert.match(entradas[0], /MENSAGEM NOVA DO CLIENTE: "Boa tarde\nmeu nome é Marcos\nque horas vocês abrem\?"/, "a IA lê tudo junto");
  // Depois da resposta, uma mensagem nova é respondida normalmente (e só ela é a "nova").
  await webhookZap(p, "111111111111", { from: CLI2, type: "text", text: { body: "obrigado" } });
  assert.equal(enviadosPara(p, CLI2).length, 2);
  assert.match(entradas.at(-1), /MENSAGEM NOVA DO CLIENTE: "obrigado"/);
});

test("Chatbot: mudar a ordem das lojas de um botão (setas ↑ ↓, também no celular) muda a ordem que o cliente recebe", async () => {
  const { p, inf } = await duasEmpresasComChatbot();
  const z = (c, op) => p.req(`/api/orgs/${inf}/zap/${c}`, { quem: "admin", ...(op || {}) });
  const post = (c, corpo) => z(c, { metodo: "POST", corpo });
  const lista = (await post("itens", { tipo: "LISTA", titulo: "Troca de tela", texto: "Lojas:", pai_id: 0, extra: { estilo: "CARTOES" } })).dados.id;
  for (const [nome, w] of [["Alfa", "21911111111"], ["Beta", "21922222222"], ["Gama", "21933333333"]]) await post("catalogo", { nome, whatsapp: w, itens: [lista] });
  const cat = (await z("itens")).dados.catalogo, id = n => cat.find(c => c.nome === n).id;
  assert.equal((await post(`itens/${lista}/lojas-ordem`, { ids: [id("Gama"), id("Alfa"), id("Beta")] })).status, 200);
  assert.deepEqual((await z("itens")).dados.ordem_lojas[lista], [id("Gama"), id("Alfa"), id("Beta")], "a ordem fica salva");
  assert.equal((await post("itens/999999/lojas-ordem", { ids: [id("Alfa")] })).status, 404, "botão de outra empresa ou inexistente");
  const CLI = "5521955554444";
  await webhookZap(p, "111111111111", { from: CLI, type: "text", text: { body: "oi" } });
  const antes = enviadosPara(p, CLI).length;
  await clicar(p, "111111111111", CLI, "z:i:" + lista);
  const urls = enviadosPara(p, CLI).slice(antes).filter(x => x.corpo.interactive?.type === "cta_url").map(x => x.corpo.interactive.action.parameters.url);
  assert.deepEqual(urls, ["https://wa.me/5521933333333", "https://wa.me/5521911111111", "https://wa.me/5521922222222"], "o cliente recebe na ordem nova");
});

test("Fluxo de botões (como no Botpress) — submenus, lojas em cartões, imagem, link, carrossel e aviso de NOVO CLIENTE no Telegram", async () => {
  const { p, inf } = await duasEmpresasComChatbot();
  const z = (c, op) => p.req(`/api/orgs/${inf}/zap/${c}`, { quem: "admin", ...(op || {}) });
  const post = (c, corpo) => z(c, { metodo: "POST", corpo });
  await z("conta/telegram", { metodo: "POST", corpo: { telegram_token: "123456:" + "A".repeat(30), telegram_chat: "-100123456" } });
  const foto = "data:image/jpeg;base64," + Buffer.from("JPEGDATA-foto").toString("base64");
  const midia = await post("midia", { dados: foto });
  assert.equal(midia.status, 200, JSON.stringify(midia.dados));
  assert.match(midia.dados.url, /^\/m\/\d+-[A-Za-z0-9_-]{32}\.jpg$/);
  assert.equal((await post("midia", { dados: "data:text/html;base64,AAAA" })).status, 400);
  await post("config", { boas_vindas: "Olá! Bem-vindo ao Shopping Infomix 😊", imagem_inicio: midia.dados.id });
  const servicos = (await post("itens", { tipo: "MENU", titulo: "🔧 Serviços", texto: "Você selecionou serviços. Qual aparelho?", pai_id: 0 })).dados.id;
  const produtos = (await post("itens", { tipo: "MENU", titulo: "🛍️ Produtos", texto: "O que você procura?", pai_id: 0 })).dados.id;
  const info = (await post("itens", { tipo: "RESPOSTA", titulo: "ℹ️ Informações", texto: "Aberto de seg a sáb, 10h às 22h.", pai_id: 0,
    extra: { imagem_id: midia.dados.id, link_texto: "📍 Como chegar", link_url: "https://maps.google.com/?q=infomix",
      cartoes: [{ titulo: "Promoção de capinhas", texto: "Leve 2, pague 1", imagem_id: midia.dados.id, link_texto: "Ver no Instagram", link_url: "https://instagram.com/infomix" }] } })).dados.id;
  assert.equal((await post("itens", { tipo: "RESPOSTA", titulo: "Ruim", pai_id: 0, extra: { link_texto: "Site", link_url: "javascript:alert(1)" } })).status, 400, "link precisa ser https");
  const celular = (await post("itens", { tipo: "MENU", titulo: "📱 Celular", texto: "Qual conserto?", pai_id: servicos })).dados.id;
  const tela = (await post("itens", { tipo: "LISTA", titulo: "Troca de tela", texto: "Lojas que trocam a tela:", pai_id: celular, extra: { estilo: "CARTOES" } })).dados.id;
  const info2 = (await post("itens", { tipo: "LISTA", titulo: "💻 Informática", pai_id: produtos })).dados.id;
  await post("catalogo", { nome: "Cell Center", whatsapp: "21988887777", local: "Loja 12", itens: [tela, info2] });
  await post("catalogo", { nome: "Tech Fix", whatsapp: "21977776666", local: "Sala 3", descricao: "Troca de tela na hora", itens: [tela] });
  const ord = await post("itens/ordem", { ids: [produtos, servicos, info] });
  assert.equal(ord.status, 200);
  const lista = (await z("itens")).dados;
  assert.equal(lista.itens.find(i => i.id === info).extra.cartoes.length, 1);
  assert.match(lista.itens.find(i => i.id === info).imagens[midia.dados.id], /^\/m\//, "a prévia recebe o endereço da imagem");
  assert.equal(lista.inicio.imagem_id, midia.dados.id);

  const CLI = "5521979862792";
  await webhookZap(p, "111111111111", { from: CLI, type: "text", text: { body: "oi" } });
  let e = enviadosPara(p, CLI).at(-1);
  assert.equal(e.corpo.interactive.type, "button");
  assert.equal(e.corpo.interactive.header.type, "image", "menu inicial com a imagem no topo");
  assert.deepEqual(e.corpo.interactive.action.buttons.map(b => b.reply.title), ["🛍️ Produtos", "🔧 Serviços", "ℹ️ Informações"], "ordem escolhida no construtor");
  await clicar(p, "111111111111", CLI, "z:i:" + servicos);
  await clicar(p, "111111111111", CLI, "z:i:" + celular);
  const antes = enviadosPara(p, CLI).length;
  await clicar(p, "111111111111", CLI, "z:i:" + tela);
  const novas = enviadosPara(p, CLI).slice(antes);
  assert.equal(novas[0].corpo.text.body, "*Troca de tela*\nLojas que trocam a tela:");
  const cartoes = novas.filter(x => x.corpo.interactive?.type === "cta_url");
  assert.equal(cartoes.length, 2, "uma loja por cartão");
  assert.equal(cartoes[0].corpo.interactive.action.parameters.url, "https://wa.me/5521988887777");
  assert.match(cartoes[1].corpo.interactive.body.text, /\*Tech Fix\*\nSala 3\nTroca de tela na hora/);
  const lead = p.engine.telegram.at(-1);
  assert.match(lead, /^🔔 NOVO CLIENTE!\n\n👤 \*Nome:\* Marcos\n📱 \*WhatsApp:\* 5521979862792\n💬 \*Pedido:\* 🔧 Serviços > 📱 Celular > Troca de tela\n/);
  assert.match(lead, /🕒 \*Horário:\* \d{2}\/\d{2}\/\d{4}, \d{2}:\d{2}\n\n#infomix #leads$/);
  assert.doesNotMatch(lead, /Responda esta mensagem/);
  // Resposta com imagem + botão de link + carrossel.
  const n0 = enviadosPara(p, CLI).length;
  await clicar(p, "111111111111", CLI, "z:i:" + info);
  const r = enviadosPara(p, CLI).slice(n0);
  assert.equal(r[0].corpo.interactive.type, "cta_url");
  assert.equal(r[0].corpo.interactive.header.type, "image");
  assert.match(r[0].corpo.interactive.header.image.link, /^https?:\/\/[^/]+\/m\/\d+-/, "imagem com endereço completo para o WhatsApp buscar");
  assert.equal(r[0].corpo.interactive.action.parameters.display_text, "📍 Como chegar");
  assert.match(r[1].corpo.interactive.body.text, /\*Promoção de capinhas\*\nLeve 2, pague 1/);
  assert.equal(r.at(-1).corpo.interactive.type, "button", "depois vem Menu inicial / Voltar / Finalizar");
  // Etiquetas próprias e aviso desligado por opção.
  await post("config", { lead_titulo: "🔔 Cliente novo", lead_tags: "infomix, vendas" });
  await post("itens", { id: info2, tipo: "LISTA", titulo: "💻 Informática", pai_id: produtos, extra: { lead: false } });
  const tg = p.engine.telegram.length;
  await clicar(p, "111111111111", CLI, "z:i:" + info2);
  assert.equal(p.engine.telegram.length, tg, "opção com aviso desligado não manda para o Telegram");
  await clicar(p, "111111111111", CLI, "z:i:" + tela);
  assert.equal(p.engine.telegram.length, tg + 1, "toda vez que o cliente escolhe a opção, sai o aviso (sem limite por hora)");
  const CLI2 = "5521911112222";
  await clicar(p, "111111111111", CLI2, "z:i:" + tela);
  assert.match(p.engine.telegram.at(-1), /^🔔 Cliente novo\n[\s\S]*#infomix #vendas$/);
  // Imagem de outra empresa não pode ser usada.
  const outra = await p.req(`/api/orgs/1/zap/midia`, { metodo: "POST", quem: "admin", corpo: { dados: foto } });
  await post("itens", { id: info, tipo: "RESPOSTA", titulo: "ℹ️ Informações", texto: "x", pai_id: 0, extra: { imagem_id: outra.dados.id } });
  assert.equal((await z("itens")).dados.itens.find(i => i.id === info).extra.imagem_id, undefined);
});

test("Roteiro em texto (vindo do Botpress) — boas-vindas separada, qualquer mensagem mostra o começo, lojas numa mensagem com links próprios", async () => {
  const { p, inf } = await duasEmpresasComChatbot();
  const z = (c, op) => p.req(`/api/orgs/${inf}/zap/${c}`, { quem: "admin", ...(op || {}) });
  const roteiro = `# comentário
BOAS-VINDAS: Olá! Bem-vindo ao Atendimento Digital do Shopping Teste, o maior hub do bairro.
MENU: Escolha abaixo o que você procura hoje:
DEPOIS DE CADA RESPOSTA: Posso ajudar com algo mais?
BOTÕES DO FIM: Menu Principal | Menu Anterior | Finalizar
RODAPÉ DAS LOJAS: -
ENCERRAMENTO: Rua Exemplo, 10.
Site: https://exemplo.test/

Foi um prazer!

> Produtos
Qual tipo de produto está buscando?

>> Celular
Estes são os contatos de algumas lojas:
Loja A - Loja dos Celulares | https://tinyurl.com/teste-celulares
Loja 04- Conserta Celular | https://tinyurl.com/teste-conserta

>> Informática
Estes são os contatos:
Loja 04 - Conserta Celular | https://tinyurl.com/teste-conserta-2
Sala 12 Oficina | 21 98888-7777

> Serviços
Você selecionou serviços.

Informe o serviço:
${Array.from({ length: 10 }, (_, i) => `>> Serviço ${i + 1}\nLoja ${i} - Oficina ${i} | https://tinyurl.com/oficina-${i}`).join("\n")}

> Falar com alguém [atendente]
Vou chamar a equipe.`;
  const ruim = await z("roteiro", { metodo: "POST", corpo: { roteiro: "> A\n>>> B\nx" } });
  assert.equal(ruim.status, 400);
  assert.match(ruim.dados.erros.join(" "), /pulou um nível/);
  const previa = await z("roteiro", { metodo: "POST", corpo: { roteiro, previa: true } });
  assert.equal(previa.status, 200, JSON.stringify(previa.dados));
  assert.deepEqual([previa.dados.botoes, previa.dados.lojas], [15, 14]);
  const ok = await z("roteiro", { metodo: "POST", corpo: { roteiro } });
  assert.equal(ok.status, 200, JSON.stringify(ok.dados));
  assert.equal((await z("roteiro", { metodo: "POST", corpo: { roteiro } })).status, 409, "pede confirmação para substituir");
  const cat = (await z("itens")).dados.catalogo;
  assert.equal(cat.filter(c => c.nome.includes("Conserta Celular")).length, 2, "mesma loja com links diferentes: cada link continua o mesmo");

  const CLI = "5521966665555";
  await webhookZap(p, "111111111111", { from: CLI, type: "text", text: { body: "quero consertar meu telefone" } });
  let e = enviadosPara(p, CLI);
  assert.equal(e.at(-2).corpo.text.body, "Olá! Bem-vindo ao Atendimento Digital do Shopping Teste, o maior hub do bairro.", "boas-vindas sozinha");
  assert.equal(e.at(-1).corpo.interactive.body.text, "Escolha abaixo o que você procura hoje:");
  assert.deepEqual(e.at(-1).corpo.interactive.action.buttons.map(b => b.reply.title), ["Produtos", "Serviços", "Falar com alguém"]);
  const itens = (await z("itens")).dados.itens;
  const id = t => itens.find(i => i.titulo === t).id;
  await clicar(p, "111111111111", CLI, "z:i:" + id("Produtos"));
  await clicar(p, "111111111111", CLI, "z:i:" + id("Celular"));
  e = enviadosPara(p, CLI);
  assert.equal(e.at(-2).corpo.text.body, "Estes são os contatos de algumas lojas:\n\nLoja A - Loja dos Celulares\nhttps://tinyurl.com/teste-celulares\n\nLoja 04- Conserta Celular\nhttps://tinyurl.com/teste-conserta", "todas as lojas numa mensagem, com os nomes e links exatos");
  assert.equal(e.at(-1).corpo.interactive.body.text, "Posso ajudar com algo mais?");
  assert.deepEqual(e.at(-1).corpo.interactive.action.buttons.map(b => b.reply.title), ["Menu Principal", "Menu Anterior", "Finalizar"]);
  await clicar(p, "111111111111", CLI, "z:i:" + id("Informática"));
  assert.match(enviadosPara(p, CLI).at(-2).corpo.text.body, /Sala 12 Oficina\nhttps:\/\/wa\.me\/5521988887777/);
  await clicar(p, "111111111111", CLI, "z:i:" + id("Serviços"));
  e = enviadosPara(p, CLI).at(-1);
  assert.equal(e.corpo.interactive.type, "list");
  assert.equal(e.corpo.interactive.action.sections[0].rows.length, 10, "10 opções numa lista só");
  assert.match(e.corpo.interactive.body.text, /^Você selecionou serviços\.\n\nInforme o serviço:/);
  await clicar(p, "111111111111", CLI, "z:fim");
  assert.equal(enviadosPara(p, CLI).at(-1).corpo.text.body, "Rua Exemplo, 10.\nSite: https://exemplo.test/\n\nFoi um prazer!");
  // Exportar e aplicar de novo dá o mesmo fluxo.
  const exp = (await z("roteiro")).dados.roteiro;
  assert.match(exp, /^BOAS-VINDAS: Olá!/);
  assert.match(exp, />> Celular\nEstes são os contatos de algumas lojas:\nLoja A - Loja dos Celulares \| https:\/\/tinyurl\.com\/teste-celulares/);
  const de_novo = await z("roteiro", { metodo: "POST", corpo: { roteiro: exp, substituir: true } });
  assert.equal(de_novo.dados.botoes, 15);
  assert.equal(de_novo.dados.lojas_novas, 0, "lojas reaproveitadas pelo link");
});

test("Importar do Botpress — mesma ordem, mesmos textos, mensagens separadas, rodapé e aviso só onde o Botpress avisava", async () => {
  const { p, inf } = await duasEmpresasComChatbot();
  const z = (c, op) => p.req(`/api/orgs/${inf}/zap/${c}`, { quem: "admin", ...(op || {}) });
  await z("conta/telegram", { metodo: "POST", corpo: { telegram_token: "123456:" + "A".repeat(30), telegram_chat: "-100123456" } });
  const txt = t => ({ type: "content", content: { type: "text", text: { valueType: "dynamic", dynamicValue: t } } });
  const ir = d => ({ type: "transition", condition: { payload: "true" }, destination: { node: d } });
  const pergunta = (q, ops) => ({ type: "capture", question: { dynamicValue: q }, transitions: ops.map(([l, d]) => ({ label: l, condition: { payload: "__CHOICE=" + l }, destination: { node: d } })) });
  const fim = [["Menu Pincipal", "menu"], ["Menu Anterior", "menu"], ["Finalizar", "tchau"]];
  const aviso = { type: "action", hashtags: "#shop #leads", titulo: "🔔 NOVO CLIENTE!" };
  const bot = { flows: [{ name: "Error", nodes: [] }, { name: "Main", startNode: "s", nodes: [
    { id: "s", type: "start", instructions: [ir("ini")] },
    { id: "ini", type: "standard", instructions: [txt("Olá! Bem-vindo ao Shopping Teste.")], defaultTransition: { targetNodeId: "menu" } },
    { id: "menu", type: "standard", instructions: [pergunta("Escolha abaixo que você procura hoje:", [["Serviços", "serv"], ["Produtos", "prod"], ["Informações", "info"]])] },
    { id: "serv", type: "standard", instructions: [txt("Você selecionou serviços. "), pergunta("Informe o serviço:", [["Celular", "a1"], ["Refrigeração | Lava e Seca", "a2"]])] },
    { id: "a1", type: "standard", instructions: [aviso], defaultTransition: { targetNodeId: "l1" } },
    { id: "l1", type: "standard", instructions: [txt("Estes são os contatos:"), txt("Loja A - Celulares \nhttps://tinyurl.com/t-cel"), txt("Loja: 03 - Games\nhttps://tinyurl.com/t-games"), pergunta("Posso ajudar com algo mais?", fim)] },
    { id: "a2", type: "standard", instructions: [aviso], defaultTransition: { targetNodeId: "l2" } },
    { id: "l2", type: "standard", instructions: [txt("Estes são os contatos:"), txt("Loja 05 - Frio\nhttps://tinyurl.com/t-frio"), pergunta("Posso ajudar com algo mais?", fim)] },
    { id: "prod", type: "standard", instructions: [pergunta("Qual tipo de produto?", [["Informática", "a1"], ["Celular", "a1"]])] },
    { id: "info", type: "standard", instructions: [pergunta("Qual informação Gostaria?", [["Endereço", "end"], ["Horário de funcionamento", "hor"]])] },
    { id: "end", type: "standard", instructions: [txt("Rua Teste, 1."), pergunta("Posso ajudar com algo mais?", fim)] },
    { id: "hor", type: "standard", instructions: [txt("Seg a sex, 9h às 19h."), pergunta("Posso ajudar com algo mais?", fim)] },
    { id: "tchau", type: "standard", instructions: [txt("Site: https://teste.test/"), txt("Foi um prazer atendê-lo(a)!")], defaultTransition: { targetNodeId: "e" } },
    { id: "e", type: "end", instructions: [] }] }] };
  // O grupo ligado pelo botão da DENIA dá lugar ao bot próprio vindo do Botpress.
  p.env.DB.db.prepare("UPDATE plt_zap_contas SET telegram_chat='-100999' WHERE org_id=?").run(inf);
  await z("conta/telegram", { metodo: "POST", corpo: { telegram_token: "654321:" + "B".repeat(30), telegram_chat: "-5000000001" } });
  assert.equal(p.env.DB.q("SELECT telegram_chat FROM plt_zap_contas WHERE org_id=?", inf)[0].telegram_chat, null);
  const conv = await z("botpress", { metodo: "POST", corpo: { bot } });
  assert.equal(conv.status, 200, JSON.stringify(conv.dados));
  const rot = conv.dados.roteiro;
  assert.match(rot, /\n> Serviços\nVocê selecionou serviços\.\n---\nInforme o serviço:\n\n>> Celular\n/, "mesma ordem e mensagens separadas");
  assert.match(rot, />> Refrigeração\|Lava e Seca/, "nome encurtado só porque passa de 24 letras");
  assert.match(rot, />> Endereço \[sem aviso\]/);
  assert.match(rot, /ETIQUETAS DO AVISO: #shop #leads/);
  assert.equal((await z("botpress", { metodo: "POST", corpo: { bot: { flows: [] } } })).status, 400);
  assert.equal((await z("roteiro", { metodo: "POST", corpo: { roteiro: rot } })).status, 200);

  const CLI = "5521955554444";
  await webhookZap(p, "111111111111", { from: CLI, type: "text", text: { body: "boa tarde" } }, "Henrique");
  let e = enviadosPara(p, CLI);
  assert.equal(e.at(-2).corpo.text.body, "Olá! Bem-vindo ao Shopping Teste.");
  assert.equal(e.at(-1).corpo.interactive.body.text, "Escolha abaixo que você procura hoje:");
  assert.deepEqual(e.at(-1).corpo.interactive.action.buttons.map(b => b.reply.title), ["Serviços", "Produtos", "Informações"]);
  const itens = (await z("itens")).dados.itens;
  const id = (t, pai) => itens.find(i => i.titulo === t && (pai === undefined || i.pai_id === pai)).id;
  await clicar(p, "111111111111", CLI, "z:i:" + id("Serviços"));
  e = enviadosPara(p, CLI);
  assert.equal(e.at(-2).corpo.text.body, "Você selecionou serviços.", "primeiro balão");
  assert.equal(e.at(-1).corpo.interactive.body.text, "Informe o serviço:", "segundo balão, com os botões");
  await clicar(p, "111111111111", CLI, "z:i:" + id("Celular", id("Serviços")));
  e = enviadosPara(p, CLI);
  assert.equal(e.at(-2).corpo.text.body, "Estes são os contatos:\n\nLoja A - Celulares\nhttps://tinyurl.com/t-cel\n\nLoja: 03 - Games\nhttps://tinyurl.com/t-games");
  assert.deepEqual(e.at(-1).corpo.interactive.action.buttons.map(b => b.reply.title), ["Menu Principal", "Menu Anterior", "Finalizar"]);
  assert.equal(p.engine.telegram.at(-1).replace(/\d{2}\/\d{2}\/\d{4}, \d{2}:\d{2}/, "DATA"), "🔔 NOVO CLIENTE!\n\n👤 *Nome:* Marcos\n📱 *WhatsApp:* 5521955554444\n💬 *Pedido:* Serviços > Celular\n🕒 *Horário:* DATA\n\n#shop #leads", "mesmo aviso do Botpress");
  const nAvisos = p.engine.telegram.length;
  await clicar(p, "111111111111", CLI, "z:i:" + id("Informações"));
  e = enviadosPara(p, CLI).at(-1);
  assert.equal(e.corpo.interactive.type, "list", "\"Horário de funcionamento\" não cabe num botão (20 letras): vira lista e o nome fica inteiro");
  assert.deepEqual(e.corpo.interactive.action.sections[0].rows.map(r => [r.title, r.description]), [["Endereço", undefined], ["Horário de funcionamento", undefined]]);
  assert.equal(e.corpo.interactive.body.text, "Qual informação Gostaria?", "lista simples, sem dica extra");
  await clicar(p, "111111111111", CLI, "z:i:" + id("Endereço"));
  assert.equal(p.engine.telegram.length, nAvisos, "informação não manda aviso (o Botpress também não mandava)");
  const antes = enviadosPara(p, CLI).length;
  await clicar(p, "111111111111", CLI, "z:fim");
  assert.deepEqual(enviadosPara(p, CLI).slice(antes).map(x => x.corpo.text.body), ["Site: https://teste.test/", "Foi um prazer atendê-lo(a)!"], "encerramento em dois balões");
});

test("Importar do Typebot — balões, botões, setas, lojas e rodapé viram o mesmo fluxo", async () => {
  const { p, inf } = await duasEmpresasComChatbot();
  const z = (c, op) => p.req(`/api/orgs/${inf}/zap/${c}`, { quem: "admin", ...(op || {}) });
  const bal = (id, t) => ({ id, type: "text", content: { richText: [{ type: "p", children: [{ text: t }] }] } });
  const bot = (id, itens) => ({ id, type: "choice input", items: itens.map(([i, t, e]) => ({ id: i, content: t, outgoingEdgeId: e })) });
  const fim = n => bot("f" + n, [["fi1" + n, "Menu Principal", "eMenu" + n], ["fi2" + n, "Menu Anterior", "eAnt" + n], ["fi3" + n, "Finalizar", "eFim" + n]]);
  const typebot = { version: "6", events: [{ id: "ev", type: "start", outgoingEdgeId: "e0" }],
    groups: [
      { id: "g1", title: "Início", blocks: [bal("b1", "Olá! Bem-vindo ao Shopping Teste."), bal("b2", "Escolha abaixo:"), bot("c1", [["i1", "Serviços", "e1"], ["i2", "Informações", "e2"]])] },
      { id: "g2", title: "Serviços", blocks: [bal("b3", "Qual serviço?"), bot("c2", [["i3", "Celular", "e3"]])] },
      { id: "g3", title: "Celular", blocks: [bal("b4", "Estes são os contatos:"), bal("b5", "Loja A - Celulares"), { id: "b5b", type: "text", content: { richText: [{ type: "p", children: [{ type: "a", url: "https://tinyurl.com/tb-cel", children: [{ text: "https://tinyurl.com/tb-cel" }] }] }] } }, bal("b6", "Posso ajudar com algo mais?"), fim(1)] },
      { id: "g4", title: "Info", blocks: [bal("b7", "Rua Teste, 1."), bal("b8", "Posso ajudar com algo mais?"), fim(2)] },
      { id: "g5", title: "Fim", blocks: [bal("b9", "Foi um prazer!")] }],
    edges: [{ id: "e0", from: { eventId: "ev" }, to: { groupId: "g1" } }, { id: "e1", from: { blockId: "c1", itemId: "i1" }, to: { groupId: "g2" } }, { id: "e2", from: { blockId: "c1", itemId: "i2" }, to: { groupId: "g4" } },
      { id: "e3", from: { blockId: "c2", itemId: "i3" }, to: { groupId: "g3" } },
      ...[1, 2].flatMap(n => [{ id: "eMenu" + n, to: { groupId: "g1" } }, { id: "eAnt" + n, to: { groupId: "g1" } }, { id: "eFim" + n, to: { groupId: "g5" } }])] };
  const conv = await z("botpress", { metodo: "POST", corpo: { typebot } });
  assert.equal(conv.status, 200, JSON.stringify(conv.dados));
  const rot = conv.dados.roteiro;
  assert.match(rot, /BOAS-VINDAS: Olá! Bem-vindo ao Shopping Teste\.\nMENU: Escolha abaixo:/);
  assert.match(rot, /DEPOIS DE CADA RESPOSTA: Posso ajudar com algo mais\?/);
  assert.match(rot, /ENCERRAMENTO: Foi um prazer!/);
  assert.match(rot, /> Serviços\nQual serviço\?\n\n>> Celular\nEstes são os contatos:\nLoja A - Celulares \| https:\/\/tinyurl\.com\/tb-cel/);
  assert.match(rot, /> Informações \[sem aviso\]\nRua Teste, 1\.\n/);
  assert.doesNotMatch(rot, /Rua Teste, 1\.\n---\nPosso ajudar/, "a pergunta do fim não entra na resposta");
  assert.equal((await z("roteiro", { metodo: "POST", corpo: { roteiro: rot } })).status, 200);
  const CLI = "5521944441111";
  await webhookZap(p, "111111111111", { from: CLI, type: "text", text: { body: "oi" } });
  const e = enviadosPara(p, CLI);
  assert.equal(e.at(-2).corpo.text.body, "Olá! Bem-vindo ao Shopping Teste.");
  assert.deepEqual(e.at(-1).corpo.interactive.action.buttons.map(b => b.reply.title), ["Serviços", "Informações"]);
  assert.equal((await z("botpress", { metodo: "POST", corpo: { typebot: { groups: [] } } })).status, 400);
});

test("IA completa — qualquer empresa: conversa como gente, lembra do cliente, não mistura empresas e chama a equipe", async () => {
  const { p, inf } = await duasEmpresasComChatbot();
  await p.req("/api/orgs/1/ia/chave", { metodo: "POST", quem: "admin", corpo: { chave: "sk-proj-" + "d".repeat(40) } });
  await p.req(`/api/orgs/${inf}/zap/modelo`, { metodo: "POST", quem: "admin", corpo: { tipo: "shopping" } });
  await p.req(`/api/orgs/${inf}/zap/config`, { metodo: "POST", quem: "admin", corpo: { modo: "IA", nome_atendente: "Bia", sobre: "Shopping Infomix: aberto de segunda a sábado, 10h às 22h. Estacionamento grátis por 2 horas.", ia_tom: "Simpática e direta." } });
  await p.req(`/api/orgs/1/zap/config`, { metodo: "POST", quem: "admin", corpo: { modo: "IA", sobre: "Central de Atendimento: eletricistas e chaveiros 24h." } });
  const entradas = [];
  p.openai = (url, corpo) => {
    const t = corpo.input[0].content[0].text; entradas.push({ t, modelo: corpo.model });
    const nova = t.match(/MENSAGEM NOVA DO CLIENTE: "([^"]*)"/)[1];
    let o = { resposta: "Oi! Como posso ajudar?" };
    if (/estacionamento/i.test(nova)) o = { resposta: "Temos estacionamento grátis por 2 horas! 🚗", lembrar: "Vem de carro." };
    if (/meu nome é/i.test(nova)) o = { resposta: "Prazer, Marcos!", lembrar: "Chama-se Marcos." };
    if (/parking/i.test(nova)) o = { resposta: "Yes! Free parking for 2 hours." };
    if (/gerente|reembolso/i.test(nova)) o = { resposta: "Entendo. Vou chamar alguém da equipe agora.", humano: true };
    return { output: [{ content: [{ type: "output_text", text: JSON.stringify(o) }] }], usage: { input_tokens: 900, output_tokens: 40 } };
  };
  const CLI = "5521977770000";
  await webhookZap(p, "111111111111", { from: CLI, type: "text", text: { body: "Oi, meu nome é Marcos" } });
  assert.equal(enviadosPara(p, CLI).at(-1).corpo.text.body, "Prazer, Marcos!");
  await webhookZap(p, "111111111111", { from: CLI, type: "text", text: { body: "tem estacionamento?" } });
  assert.match(enviadosPara(p, CLI).at(-1).corpo.text.body, /estacionamento grátis/);
  const ultima = entradas.at(-1);
  assert.equal(ultima.modelo, "gpt-5-mini");
  assert.match(ultima.t, /SEU NOME NO ATENDIMENTO: Bia/);
  assert.match(ultima.t, /Chama-se Marcos/, "lembra do que o cliente disse");
  assert.match(ultima.t, /CLIENTE: Oi, meu nome é Marcos[\s\S]*VOCÊ: Prazer, Marcos!/, "lê a conversa");
  assert.doesNotMatch(ultima.t, /eletricistas/, "só os dados desta empresa");
  // O mesmo número falando com a outra empresa: memória e treinamento da outra empresa, sem misturar.
  await webhookZap(p, "222222222222", { from: CLI, type: "text", text: { body: "boa noite" } });
  const outra = entradas.at(-1).t;
  assert.match(outra, /eletricistas/); assert.doesNotMatch(outra, /Chama-se|Vem de carro|Infomix|estacionamento|Prazer/);
  // Idioma do cliente.
  await webhookZap(p, "111111111111", { from: CLI, type: "text", text: { body: "do you have parking?" } });
  assert.equal(enviadosPara(p, CLI).at(-1).corpo.text.body, "Yes! Free parking for 2 hours.");
  // Assunto sensível: chama a equipe e pausa.
  await webhookZap(p, "111111111111", { from: CLI, type: "text", text: { body: "quero reembolso de uma compra" } });
  assert.match(enviadosPara(p, CLI).at(-1).corpo.text.body, /chamar alguém/);
  const conv = (await p.req(`/api/orgs/${inf}/zap/conversas/${CLI}`, { quem: "admin" })).dados;
  assert.equal(conv.contato.pausado, true); assert.match(conv.contato.memoria, /Vem de carro/);
  // Botões continuam funcionando no modo IA, sem gastar IA.
  await p.req(`/api/orgs/${inf}/zap/conversas/${CLI}/robo`, { metodo: "POST", quem: "admin", corpo: { ligar: true } });
  const n = entradas.length;
  await clicar(p, "111111111111", CLI, "z:inicio");
  assert.equal(enviadosPara(p, CLI).at(-1).corpo.interactive.type, "button"); assert.equal(entradas.length, n);
  // Plano sem IA completa (Essencial): não deixa ligar o modo IA.
  const anaOrg = await p.req("/api/cadastro", { metodo: "POST", quem: "ana", corpo: { nome: "Ana", empresa: "Loja Ana", email: "ana@x.test", senha: "SenhaMuitoForte#2026", aceite: true, plano: "essencial" } });
  const oa = (await p.req("/api/eu", { quem: "ana" })).dados.organizacoes[0];
  const r = await p.req(`/api/orgs/${oa.id}/zap/config`, { metodo: "POST", quem: "ana", corpo: { modo: "IA" } });
  assert.equal(r.status, 402); assert.match(r.dados.erro, /Start/);
  assert.equal(anaOrg.status, 200);
});

test("Chatbot — a IA monta o chatbot a partir da descrição (pergunta o essencial e aplica)", async () => {
  const { p, inf } = await duasEmpresasComChatbot();
  await p.req("/api/orgs/1/ia/chave", { metodo: "POST", quem: "admin", corpo: { chave: "sk-proj-" + "e".repeat(40) } });
  let vez = 0;
  p.openai = () => {
    vez++;
    const o = vez === 1 ? { perguntas: ["Qual o horário de funcionamento?"] } : { plano: { modo: "BOTOES", boas_vindas: "Olá! Bem-vindo ao Infomix 👋", humano: "Já chamo alguém!", rotulo_catalogo: "lojas", sobre: "Seg a sáb, 10h às 22h.",
      menu: [{ tipo: "MENU", titulo: "🛍️ Produtos com um título comprido demais", texto: "O que procura?", filhos: [{ tipo: "LISTA", titulo: "Celulares", palavras: "celular, smartphone" }] }, { tipo: "RESPOSTA", titulo: "🕒 Horário", texto: "Seg a sáb, 10h às 22h." }, { tipo: "HUMANO", titulo: "💬 Falar com alguém" }] } };
    return { output: [{ content: [{ type: "output_text", text: JSON.stringify(o) }] }] };
  };
  const desc = "Shopping com lojas de celular e informática; quero que o cliente ache a loja pelo WhatsApp.";
  const r1 = await p.req(`/api/orgs/${inf}/zap/assistente`, { metodo: "POST", quem: "admin", corpo: { descricao: desc } });
  assert.deepEqual(r1.dados.perguntas, ["Qual o horário de funcionamento?"]);
  const r2 = await p.req(`/api/orgs/${inf}/zap/assistente`, { metodo: "POST", quem: "admin", corpo: { descricao: desc, respostas: [{ pergunta: "Qual o horário?", resposta: "10h às 22h" }] } });
  assert.equal(r2.dados.plano.menu[0].titulo.length <= 24, true);
  const ap = await p.req(`/api/orgs/${inf}/zap/assistente`, { metodo: "POST", quem: "admin", corpo: { acao: "aplicar", plano: r2.dados.plano } });
  assert.equal(ap.dados.opcoes, 4);
  const cfg = (await p.req(`/api/orgs/${inf}/zap/config`, { quem: "admin" })).dados.config;
  assert.equal(cfg.boas_vindas, "Olá! Bem-vindo ao Infomix 👋"); assert.equal(cfg.rotulo_catalogo, "lojas");
  assert.equal((await p.req(`/api/orgs/${inf}/zap/assistente`, { metodo: "POST", quem: "admin", corpo: { acao: "aplicar", plano: r2.dados.plano } })).status, 409, "não apaga o menu sem confirmar");
  const t = await p.req(`/api/orgs/${inf}/zap/testar`, { metodo: "POST", quem: "admin", corpo: { texto: "oi" } });
  assert.match(t.dados.respostas[0].interativo.body.text, /Bem-vindo ao Infomix/);
});

// ===== Locação por temporada
const ICAL_AIRBNB = ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "DTSTART;VALUE=DATE:20261020", "DTEND;VALUE=DATE:20261025", "UID:abc123@airbnb.com", "SUMMARY:Reserved", "DESCRIPTION:Reservation URL: https://www.airbnb.com/hosting/reservations/details/HM123\\nPhone Number (Last 4 Digits): 1234", "END:VEVENT",
  "BEGIN:VEVENT", "DTSTART;VALUE=DATE:20261101", "DTEND;VALUE=DATE:20261103", "UID:blk1@airbnb.com", "SUMMARY:Airbnb (Not available)", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
test("Temporada — imóvel, calendário do Airbnb importado, calendário único para o Booking e reserva dupla bloqueada", async () => {
  const p = await criarPlataforma();
  let relogio = Date.parse("2026-10-16T12:00:00Z");
  p.env.__agora = () => relogio;
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  p.web = { "https://www.airbnb.com.br/calendar/ical/111.ics?s=abc": ICAL_AIRBNB };
  const im = await p.req("/api/orgs/1/tp/imoveis", { metodo: "POST", quem: "admin", corpo: { nome: "Apto Copacabana 302", cidade: "Rio de Janeiro", capacidade: 4, preco_base: 400, preco_fds: 520, minimo_noites: 2, ajustes: { airbnb: 0, booking: 18, vrbo: 10 } } });
  assert.equal(im.status, 200);
  const id = im.dados.id;
  const cal = await p.req(`/api/orgs/1/tp/imoveis/${id}/calendarios`, { metodo: "POST", quem: "admin", corpo: { url: "https://www.airbnb.com.br/calendar/ical/111.ics?s=abc" } });
  assert.equal(cal.dados.ok, true); assert.equal(cal.dados.eventos, 2);
  const res = (await p.req("/api/orgs/1/tp/reservas", { quem: "admin" })).dados.reservas;
  assert.equal(res.length, 1); assert.equal(res[0].canal, "airbnb"); assert.equal(res[0].noites, 5);
  const det = (await p.req(`/api/orgs/1/tp/imoveis/${id}`, { quem: "admin" })).dados.imovel;
  const token = det.ical_url.match(/ical\/([a-f0-9]+)\.ics/)[1];
  const paraBooking = await (await p.req(`/tp/ical/${token}/booking.ics`)).r.text();
  assert.match(paraBooking, /DTSTART;VALUE=DATE:20261020/); assert.match(paraBooking, /DTEND;VALUE=DATE:20261025/);
  assert.doesNotMatch(await (await p.req(`/tp/ical/${token}/airbnb.ics`)).r.text(), /20261020/, "o Airbnb não recebe de volta as reservas dele");
  const dupla = await p.req("/api/orgs/1/tp/reservas", { metodo: "POST", quem: "admin", corpo: { imovel_id: id, inicio: "2026-10-22", fim: "2026-10-24", hospede: "Direto" } });
  assert.equal(dupla.status, 409); assert.equal(dupla.dados.codigo, "CONFLITO");
  // Limpeza agendada para o dia da saída.
  const limp = (await p.req("/api/orgs/1/tp/limpezas", { quem: "admin" })).dados.limpezas;
  assert.equal(limp[0].data, "2026-10-25");
  // Preço: fim de semana e ajuste por plataforma no calendário.
  const c = (await p.req("/api/orgs/1/tp/calendario?de=2026-10-23&ate=2026-10-24", { quem: "admin" })).dados;
  assert.equal(c.imoveis[0].precos[0].preco, 520, "sexta à noite = fim de semana");
  // Cancelaram no Airbnb: o evento some do calendário e a DENIA marca como cancelada.
  p.web["https://www.airbnb.com.br/calendar/ical/111.ics?s=abc"] = ICAL_AIRBNB.replace(/BEGIN:VEVENT[\s\S]*?abc123[\s\S]*?END:VEVENT\r\n/, "");
  relogio = Date.parse("2026-10-16T13:00:00Z");
  await p.req(`/api/orgs/1/tp/calendarios/${cal.dados.id}/sincronizar`, { metodo: "POST", quem: "admin", corpo: {} });
  assert.equal((await p.req("/api/orgs/1/tp/reservas", { quem: "admin" })).dados.reservas.find(r => r.inicio === "2026-10-20").status, "CANCELADA");
});

test("Temporada — conexão oficial (Channex): preço por plataforma, reserva e mensagem chegam, IA responde no idioma do hóspede", async () => {
  const p = await criarPlataforma({ CHANNEX_API_KEY: "cx_teste", CHANNEX_STAGING: "1" });
  p.env.__agora = () => Date.parse("2026-10-16T12:00:00Z");
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  await p.req("/api/orgs/1/ia/chave", { metodo: "POST", quem: "admin", corpo: { chave: "sk-proj-" + "f".repeat(40) } });
  let n = 0;
  p.channex = (caminho, metodo, corpo) => {
    if (caminho === "/properties") return { data: { id: "prop-1" } };
    if (caminho === "/room_types") return { data: { id: "room-1" } };
    if (caminho === "/rate_plans") return { data: { id: "rate-" + (++n) } };
    if (caminho === "/auth/one_time_token") return { data: { token: "tok123" } };
    if (caminho === "/bookings/bk-9") return { data: { attributes: { ota_name: "Booking.com", status: "new", arrival_date: "2026-11-10", departure_date: "2026-11-13", amount: "1500.00", currency: "BRL", customer: { name: "Anna", surname: "Müller", mail: "anna@guest.booking.com" }, occupancy: { adults: 2, children: 0 } } } };
    return { data: {} };
  };
  const id = (await p.req("/api/orgs/1/tp/imoveis", { metodo: "POST", quem: "admin", corpo: { nome: "Casa Búzios", capacidade: 6, preco_base: 800, ajustes: { airbnb: 0, booking: 20, vrbo: 10 }, ia_modo: "AUTO", treinamento: { checkin: "Check-in às 15h, chave no cofre (código enviado no dia).", wifi: "Rede CasaBuzios, senha mar2026" } } })).dados.id;
  const con = await p.req(`/api/orgs/1/tp/imoveis/${id}/conectar`, { metodo: "POST", quem: "admin", corpo: {} });
  assert.match(con.dados.url, /^https:\/\/staging\.channex\.io\/auth\/exchange\?oauth_session_key=tok123/);
  const rest = p.channexChamadas.filter(c => c.caminho === "/restrictions").flatMap(c => c.corpo.values);
  const doDia = rest.filter(v => v.date_from === "2026-10-20");
  assert.deepEqual(doDia.map(v => v.rate).sort(), ["800.00", "880.00", "960.00"], "Airbnb 800, Vrbo +10%, Booking +20%");
  // Mudar o preço de um período: vai para as três plataformas.
  p.channexChamadas.length = 0;
  await p.req("/api/orgs/1/tp/precos", { metodo: "POST", quem: "admin", corpo: { imovel_id: id, de: "2026-12-28", ate: "2027-01-02", preco: 1500, minimo: 4 } });
  const vals = p.channexChamadas.filter(c => c.caminho === "/restrictions").flatMap(c => c.corpo.values);
  assert.equal(vals.length, 18); assert.ok(vals.every(v => v.min_stay_arrival === 4));
  assert.ok(vals.some(v => v.rate === "1800.00"));
  // Webhook do Channex: sem o token, recusado; com ele, a reserva entra.
  const cfg = (await p.req("/api/orgs/1/tp/config", { quem: "admin" })).dados;
  const caminhoWebhook = cfg.webhook.replace(/^https?:\/\/[^/]+/, "");
  assert.equal((await p.req("/webhook/channex?org=1&t=errado", { metodo: "POST", corpo: { event: "booking", payload: {} } })).status, 401);
  await p.req(caminhoWebhook, { metodo: "POST", corpo: { event: "booking_new", payload: { property_id: "prop-1", booking_id: "bk-9", revision_id: "rev-1" } } });
  const r = (await p.req("/api/orgs/1/tp/reservas", { quem: "admin" })).dados.reservas.find(x => x.canal === "booking");
  assert.equal(r.hospede, "Anna Müller"); assert.equal(r.valor, 1500); assert.equal(r.hospedes, 2);
  assert.ok(p.channexChamadas.some(c => c.caminho === "/booking_revisions/rev-1/ack"));
  // Mensagem do hóspede em alemão: a IA responde em alemão (com tradução para o anfitrião) e envia (modo automático).
  p.openai = (url, corpo) => {
    const t = corpo.input[0].content[0].text;
    assert.match(t, /Rede CasaBuzios/); assert.match(t, /Anna Müller/);
    assert.match(t, /RESPONDER EM: no idioma em que o hóspede escreveu/);
    return { output: [{ content: [{ type: "output_text", text: JSON.stringify({ resposta: "Hallo Anna! Das WLAN heißt CasaBuzios, Passwort mar2026. 😊", traducao: "Olá Anna! O Wi-Fi é CasaBuzios, senha mar2026.", traducao_hospede: "Olá! Qual é a senha do Wi-Fi?", precisa_anfitriao: false, risco: "baixo" }) }] }] };
  };
  await p.req(caminhoWebhook, { metodo: "POST", corpo: { event: "message", payload: { property_id: "prop-1", booking_id: "bk-9", id: "msg-1", message: "Hallo! Wie ist das WLAN-Passwort?", sender: "guest" } } });
  const enviada = p.channexChamadas.find(c => c.caminho === "/bookings/bk-9/messages");
  assert.match(enviada.corpo.message.message, /Hallo Anna/);
  const conv = (await p.req(`/api/orgs/1/tp/mensagens/${r.id}`, { quem: "admin" })).dados.mensagens;
  assert.equal(conv.length, 2); assert.match(conv[1].traducao, /Olá Anna/);
  assert.equal(conv[0].traducao, "Olá! Qual é a senha do Wi-Fi?", "o anfitrião lê a mensagem do hóspede em português");
  // Visão geral: receita e reservas por plataforma.
  const v = (await p.req("/api/orgs/1/tp/visao?de=2026-11-01&ate=2026-11-30", { quem: "admin" })).dados;
  assert.equal(v.receita, 1500); assert.equal(v.por_canal[0].nome, "Booking.com"); assert.equal(v.noites_ocupadas, 3);
  assert.equal(v.ocupacao, Math.round((3 / 30) * 1000) / 10);
});

test("Temporada — plano: o Essencial não inclui; o plano Temporada libera até 5 imóveis", async () => {
  const p = await criarPlataforma();
  await p.req("/api/cadastro", { metodo: "POST", quem: "ana", corpo: { nome: "Ana", empresa: "Ana Temporada", email: "ana@temp.test", senha: "SenhaMuitoForte#2026", aceite: true, plano: "essencial" } });
  const org = (await p.req("/api/eu", { quem: "ana" })).dados.organizacoes[0];
  const bloq = await p.req(`/api/orgs/${org.id}/tp/imoveis`, { quem: "ana" });
  assert.equal(bloq.status, 402); assert.equal(bloq.dados.plano_minimo.id, "temporada");
  p.env.DB.db.prepare("UPDATE plt_organizacoes SET plano='temporada' WHERE id=?").run(org.id);
  for (let i = 0; i < 5; i++) assert.equal((await p.req(`/api/orgs/${org.id}/tp/imoveis`, { metodo: "POST", quem: "ana", corpo: { nome: "Imóvel " + i } })).status, 200);
  const sexto = await p.req(`/api/orgs/${org.id}/tp/imoveis`, { metodo: "POST", quem: "ana", corpo: { nome: "Imóvel 6" } });
  assert.equal(sexto.status, 402); assert.equal(sexto.dados.codigo, "PLANO_LIMITE");
});

test("Temporada — conexão oficial só para quem pagou; quem para de pagar é desligado sozinho (sem custo à toa)", async () => {
  const p = await criarPlataforma({ CHANNEX_API_KEY: "cx_teste", CHANNEX_STAGING: "1" });
  p.channex = (caminho) => caminho === "/properties" ? { data: { id: "prop-x" } } : caminho === "/room_types" ? { data: { id: "room-x" } } : caminho === "/rate_plans" ? { data: { id: "rate-" + Math.random() } } : caminho === "/auth/one_time_token" ? { data: { token: "t" } } : { data: {} };
  await p.req("/api/cadastro", { metodo: "POST", quem: "ana", corpo: { nome: "Ana", empresa: "Ana Temporada", email: "ana@t.test", senha: "SenhaMuitoForte#2026", aceite: true, plano: "temporada" } });
  const org = (await p.req("/api/eu", { quem: "ana" })).dados.organizacoes[0];
  const id = (await p.req(`/api/orgs/${org.id}/tp/imoveis`, { metodo: "POST", quem: "ana", corpo: { nome: "Casa", preco_base: 300 } })).dados.id;
  const teste = await p.req(`/api/orgs/${org.id}/tp/imoveis/${id}/conectar`, { metodo: "POST", quem: "ana", corpo: {} });
  assert.equal(teste.status, 402); assert.equal(teste.dados.codigo, "PLANO_PAGO", "no teste grátis, só calendário");
  assert.equal((p.channexChamadas || []).length, 0, "nada criado no Channex");
  p.env.DB.db.prepare("UPDATE plt_organizacoes SET plano_status='ATIVO', pago_ate=? WHERE id=?").run(Date.now() + 30 * 86400000, org.id);
  assert.equal((await p.req(`/api/orgs/${org.id}/tp/imoveis/${id}/conectar`, { metodo: "POST", quem: "ana", corpo: {} })).status, 200);
  // Parou de pagar: no cron, a conexão é desligada no Channex e os dados ficam.
  p.env.DB.db.prepare("UPDATE plt_organizacoes SET plano_status='ATRASADO', pago_ate=? WHERE id=?").run(Date.now() - 10 * 86400000, org.id);
  const mod = await import("../src/worker.js?inadimplente");
  await mod.default.scheduled({}, p.env, null);
  assert.ok(p.channexChamadas.some(c => c.metodo === "DELETE" && c.caminho === "/properties/prop-x"));
  assert.equal(p.env.DB.q("SELECT channex_property FROM plt_tp_imoveis WHERE id=?", id)[0].channex_property, null);
  assert.equal(p.env.DB.q("SELECT nome FROM plt_tp_imoveis WHERE id=?", id)[0].nome, "Casa", "imóvel e dados continuam");
});

test("Temporada — cadastro rápido: só os links dos calendários, vários imóveis de uma vez", async () => {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  p.web = { "https://www.airbnb.com.br/calendar/ical/55501.ics?s=a": ICAL_AIRBNB, "https://www.airbnb.com.br/calendar/ical/55502.ics?s=b": ICAL_AIRBNB.replace("VERSION:2.0", "VERSION:2.0\r\nX-WR-CALNAME:Casa da Praia"), "https://admin.booking.com/hotel/hoteladmin/ical.html?t=xyz": ICAL_AIRBNB.replace(/Reserved/g, "CLOSED - Not available") };
  const r = await p.req("/api/orgs/1/tp/imoveis/rapido", { metodo: "POST", quem: "admin", corpo: { imoveis: [
    { nome: "", links: ["https://www.airbnb.com.br/calendar/ical/55501.ics?s=a", "https://admin.booking.com/hotel/hoteladmin/ical.html?t=xyz"] },
    { nome: "", links: ["https://www.airbnb.com.br/calendar/ical/55502.ics?s=b"] }] } });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.equal(r.dados.imoveis.length, 2);
  assert.equal(r.dados.imoveis[0].nome, "Airbnb — anúncio 55501"); assert.equal(r.dados.imoveis[0].calendarios, 2);
  assert.equal(r.dados.imoveis[1].nome, "Casa da Praia", "usa o nome do calendário quando existe");
  const ims = (await p.req("/api/orgs/1/tp/imoveis", { quem: "admin" })).dados.imoveis;
  assert.equal(ims.length, 2);
  const anuncio = await p.req("/api/orgs/1/tp/imoveis/rapido", { metodo: "POST", quem: "admin", corpo: { imoveis: [{ links: ["https://www.airbnb.com.br/rooms/123456"] }] } });
  assert.equal(anuncio.dados.codigo, "LINK_ANUNCIO", "explica que precisa do link do calendário");
});

test("WhatsApp — conectar pelo Facebook com coexistência: número continua no app e respostas do celular pausam o robô", async () => {
  const p = await criarPlataforma({ META_APP_ID: "1234567890", META_APP_SECRET: "a".repeat(32), META_WA_CONFIG_ID: "998877" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const nova = await p.req("/api/admin/organizacoes", { metodo: "POST", quem: "admin", corpo: { nome: "Loja Coexistência" } });
  const org = nova.dados.id;
  const cfg = await p.req(`/api/orgs/${org}/zap/embedded`, { quem: "admin" });
  assert.equal(cfg.dados.disponivel, true); assert.equal(cfg.dados.config_id, "998877");
  p.meta = (url, metodo) => {
    if (url.includes("oauth/access_token")) return { access_token: "EAAT" + "y".repeat(60) };
    if (url.includes("/subscribed_apps") || url.includes("/smb_app_data")) return { success: true };
    if (url.includes("/555666777888?")) return { display_phone_number: "+55 21 99999-0000", verified_name: "Loja" };
    if (url.includes("111222333444/phone_numbers")) return { data: [{ id: "555666777888" }] };
    return {};
  };
  const alheio = await p.req(`/api/orgs/${org}/zap/embedded`, { metodo: "POST", quem: "admin", corpo: { code: "codigo-da-meta", phone_number_id: "999888777666", waba_id: "111222333444" } });
  assert.equal(alheio.status, 400, "número que não é da conta liberada não conecta");
  assert.equal(p.env.DB.q("SELECT COUNT(*) n FROM plt_zap_contas WHERE phone_number_id='999888777666'")[0].n, 0);
  const r = await p.req(`/api/orgs/${org}/zap/embedded`, { metodo: "POST", quem: "admin", corpo: { code: "codigo-da-meta", phone_number_id: "555666777888", waba_id: "111222333444", coexistencia: true } });
  assert.equal(r.status, 200, JSON.stringify(r.dados)); assert.equal(r.dados.numero, "+55 21 99999-0000");
  const chamadas = p.metaChamadas.map(c => c.url);
  assert.ok(chamadas.some(u => u.includes("111222333444/subscribed_apps")));
  assert.ok(chamadas.filter(u => u.includes("555666777888/smb_app_data")).length === 2, "sincroniza contatos e histórico do app");
  assert.ok(!chamadas.some(u => u.includes("/register")), "na coexistência o número não é registrado de novo");
  // A equipe respondeu pelo celular (eco): fica na conversa e o robô pausa.
  p.meta = null;
  await p.req(`/api/orgs/${org}/zap/modelo`, { metodo: "POST", quem: "admin", corpo: { tipo: "servicos" } });
  const CLI = "5521944440000";
  await webhookZap(p, "555666777888", { from: CLI, type: "text", text: { body: "oi" } });
  assert.equal(enviadosPara(p, CLI).length, 1);
  // Webhook falso (sem a assinatura da Meta) é ignorado: ninguém pausa o robô nem se passa por cliente.
  const falso = await p.req("/webhook/whatsapp", { metodo: "POST", corpo: { entry: [{ changes: [{ field: "smb_message_echoes", value: { metadata: { phone_number_id: "555666777888" }, message_echoes: [{ id: "wamid.falso", from: "5521999990000", to: CLI, type: "text", text: { body: "falso" } }] } }] }] } });
  assert.equal(falso.status, 200);
  assert.equal(p.env.DB.q("SELECT COUNT(*) n FROM plt_zap_msgs WHERE wamid='wamid.falso'")[0].n, 0, "webhook sem assinatura não entra");
  await webhookAssinado(p, { entry: [{ changes: [{ field: "smb_message_echoes", value: { metadata: { phone_number_id: "555666777888" }, message_echoes: [{ id: "wamid.eco1", from: "5521999990000", to: CLI, type: "text", text: { body: "Oi! Aqui é a Ana, pelo celular." } }] } }] }] });
  const conv = (await p.req(`/api/orgs/${org}/zap/conversas/${CLI}`, { quem: "admin" })).dados;
  assert.ok(conv.mensagens.some(m => m.origem === "EQUIPE" && /pelo celular/.test(m.texto)));
  assert.equal(conv.contato.pausado, true);
  await webhookZap(p, "555666777888", { from: CLI, type: "text", text: { body: "obrigado" } });
  assert.equal(enviadosPara(p, CLI).length, 1, "robô em pausa enquanto a equipe atende pelo celular");
});

// Conecta o Google de uma marca (login do Google simulado), com as permissões pedidas.
async function conectarGoogleTeste(p, escopos, extra = "", marcaExistente = null) {
  const marca = marcaExistente || (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Oficina" } })).dados.id;
  const ida = await p.req(`/api/orgs/1/mk/google/conectar?marca=${marca}${extra ? "&extra=" + extra : ""}`, { quem: "admin" });
  const dialogo = new URL(ida.r.headers.get("location"));
  const base = p.google;
  p.google = (url, metodo, corpo) => {
    if (url.startsWith("https://oauth2.googleapis.com/token")) return corpo.grant_type === "authorization_code" ? { access_token: "ya29.a", refresh_token: "1//perm", expires_in: 3599, scope: escopos } : { access_token: "ya29.b", expires_in: 3599 };
    if (url.includes("/v1/accounts?")) return { accounts: [{ name: "accounts/111" }] };
    if (url.includes("/accounts/111/locations?")) return { locations: [{ name: "locations/222", title: "Oficina Niterói" }] };
    if (/reviews\?|fetchMultiDailyMetrics|searchkeywords/.test(url)) return {};
    return base ? base(url, metodo, corpo) : { error: { code: 404, message: "inesperado " + url } };
  };
  const volta = await p.req(`/api/google/retorno?code=abc&state=${encodeURIComponent(dialogo.searchParams.get("state"))}`);
  const nonce = (await volta.r.text()).match(/google-([A-Za-z0-9_-]+)/)[1];
  await p.req("/api/orgs/1/mk/google/escolher", { metodo: "POST", quem: "admin", corpo: { n: nonce, local_id: "locations/222" } });
  return { marca, dialogo };
}

test("Google — checagem do perfil (como o GBP Check) e todas as buscas que acharam o perfil", async () => {
  const p = await criarPlataforma({ GOOGLE_CLIENT_ID: "c.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "s" });
  p.env.__agora = () => Date.parse("2026-10-16T12:00:00Z");
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const { marca } = await conectarGoogleTeste(p, "https://www.googleapis.com/auth/business.manage");
  const base = p.google;
  let completo = false;
  const chamadas = [];
  p.google = (url, metodo, corpo) => {
    chamadas.push([metodo, url]);
    if (url.includes("/locations/222?readMask=")) return completo
      ? { title: "Oficina Niterói", phoneNumbers: { primaryPhone: "(21) 3333-4444" }, categories: { primaryCategory: { displayName: "Oficina" }, additionalCategories: [{}, {}, {}] }, profile: { description: "x".repeat(600) },
        storefrontAddress: { addressLines: ["Rua A, 10"], locality: "Niterói", administrativeArea: "RJ", postalCode: "24000-000" }, websiteUri: "https://oficina.test", regularHours: { periods: [{ openDay: "MONDAY" }] },
        specialHours: { specialHourPeriods: [{ startDate: { year: 2026, month: 12, day: 25 } }] }, openInfo: { status: "OPEN", openingDate: { year: 2015, month: 3 } }, metadata: { mapsUri: "https://maps.google.com/?cid=1" } }
      : { title: "Oficina Niterói", categories: { primaryCategory: { displayName: "Oficina" } }, storefrontAddress: { addressLines: ["Rua A, 10"], locality: "Niterói" } };
    if (url.includes("/media?")) return { mediaItems: completo ? [...Array(10).fill({ mediaFormat: "PHOTO" }), { mediaFormat: "PHOTO", locationAssociation: { category: "PROFILE" } }, { mediaFormat: "PHOTO", locationAssociation: { category: "COVER" } }, ...Array(3).fill({ mediaFormat: "VIDEO" })] : [{ mediaFormat: "PHOTO" }] };
    if (url.includes("/localPosts?")) return { localPosts: completo ? [{ createTime: "2026-10-14T10:00:00Z" }] : [] };
    if (url.includes("/reviews?pageSize=50")) return completo ? { totalReviewCount: 12, averageRating: 4.8, reviews: [{ reviewReply: { comment: "ok" } }, { reviewReply: { comment: "ok" } }] } : { totalReviewCount: 2, averageRating: 5, reviews: [{}, { reviewReply: {} }] };
    if (url.includes("/attributes")) return { attributes: completo ? [{ values: [true] }, { values: [true] }, { values: [true] }] : [] };
    if (url.includes("searchkeywords")) {
      const pg = url.includes("pageToken=p2") ? 2 : 1;
      return { searchKeywordsCounts: Array.from({ length: pg === 1 ? 100 : 30 }, (_, i) => ({ searchKeyword: pg === 2 && i === 29 ? "reforma tudo rt" : `busca ${pg}-${i}`, insightsValue: pg === 2 ? { threshold: "15" } : { value: String(500 - i) } })), ...(pg === 1 ? { nextPageToken: "p2" } : {}) };
    }
    return base(url, metodo, corpo);
  };
  const r = await p.req(`/api/orgs/1/mk/google/checagem?marca=${marca}`, { quem: "admin" });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.ok(r.dados.nota < 50, "perfil incompleto tem nota baixa: " + r.dados.nota);
  const it = c => r.dados.itens.find(i => i.chave === c);
  assert.equal(it("endereco").ok, "parcial"); assert.match(it("endereco").dica, /CEP/);
  assert.equal(it("fotos").detalhe, "1 foto(s)"); assert.match(it("fotos").dica, /Faltam 2 foto/);
  assert.match(it("videos").dica, /Faltam 3 vídeo/);
  assert.match(it("avaliacoes").dica, /Faltam 3 avaliação/);
  assert.equal(it("respostas").detalhe, "1 de 2 recentes respondidas");
  assert.ok(chamadas.every(([m]) => m === "GET"), "a checagem só lê, não muda nada no Google");
  completo = true;
  const r2 = await p.req(`/api/orgs/1/mk/google/checagem?marca=${marca}`, { quem: "admin" });
  assert.equal(r2.dados.nota, 100, JSON.stringify(r2.dados.itens.filter(i => i.ok !== "ok")));
  assert.equal(r2.dados.faltam, 0);
  // Buscas: todas as páginas (inclusive as "menos de 15") e os meses escolhidos.
  const dsp = await p.req(`/api/orgs/1/mk/google/desempenho?marca=${marca}&dias=30&meses_buscas=6`, { quem: "admin" });
  assert.equal(dsp.dados.palavras.length, 130, "nenhuma busca fica de fora");
  assert.ok(dsp.dados.palavras.some(x => x.palavra === "reforma tudo rt" && x.menos_de === 15));
  assert.deepEqual([dsp.dados.palavras_de, dsp.dados.palavras_ate], ["2026-04", "2026-09"], "últimos 6 meses fechados");
});

test("Google — Search Console: escolher o site, números por busca e página, oportunidades, inspecionar e sitemap", async () => {
  const p = await criarPlataforma({ GOOGLE_CLIENT_ID: "c.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "s" });
  p.env.__agora = () => Date.parse("2026-10-16T12:00:00Z");
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  // Conexão antiga (só o perfil): pede para reconectar, sem quebrar.
  const antiga = await conectarGoogleTeste(p, "https://www.googleapis.com/auth/business.manage");
  assert.equal(antiga.dialogo.searchParams.get("scope"), "https://www.googleapis.com/auth/business.manage", "a conexão normal pede só o perfil");
  assert.equal(antiga.dialogo.searchParams.get("include_granted_scopes"), "true");
  assert.equal((await p.req(`/api/orgs/1/mk/google/sc/sites?marca=${antiga.marca}`, { quem: "admin" })).dados.precisa_reconectar, true);
  const consultas = [];
  p.google = (url, metodo, corpo) => {
    if (url.endsWith("/webmasters/v3/sites")) return { siteEntry: [{ siteUrl: "https://oficina.test/", permissionLevel: "siteOwner" }, { siteUrl: "https://outro.test/", permissionLevel: "siteUnverifiedUser" }] };
    if (url.includes("/searchAnalytics/query")) {
      consultas.push(corpo);
      const dim = corpo.dimensions[0];
      if (dim === "date") return { rows: [{ keys: [corpo.startDate], clicks: 10, impressions: 200, ctr: 0.05, position: 8 }, { keys: [corpo.endDate], clicks: 30, impressions: 800, ctr: 0.0375, position: 6 }] };
      if (dim === "query") return { rows: [{ keys: ["conserto de macbook"], clicks: 5, impressions: 900, ctr: 0.0055, position: 6.2 }, { keys: ["oficina niteroi"], clicks: 40, impressions: 100, ctr: 0.4, position: 1.1 }] };
      if (dim === "page") return { rows: [{ keys: ["https://oficina.test/servicos"], clicks: 20, impressions: 500, ctr: 0.04, position: 7 }] };
      return { rows: [] };
    }
    if (url.includes("/sitemaps") && metodo === "GET") return { sitemap: [{ path: "https://oficina.test/sitemap.xml", lastDownloaded: "2026-10-10T00:00:00Z", errors: "0", warnings: "1", contents: [{ submitted: "42" }] }] };
    if (url.includes("/sitemaps/") && metodo === "PUT") return {};
    if (url.includes("urlInspection/index:inspect")) return { inspectionResult: { indexStatusResult: { verdict: "PASS", coverageState: "Enviada e indexada", lastCrawlTime: "2026-10-12T10:00:00Z", googleCanonical: "https://oficina.test/servicos" }, inspectionResultLink: "https://search.google.com/x" } };
    return { error: { code: 404, message: "inesperado " + url } };
  };
  const { marca, dialogo } = await conectarGoogleTeste(p, "https://www.googleapis.com/auth/business.manage https://www.googleapis.com/auth/webmasters", "sc", antiga.marca);
  assert.match(dialogo.searchParams.get("scope"), /webmasters/);
  const sites = (await p.req(`/api/orgs/1/mk/google/sc/sites?marca=${marca}`, { quem: "admin" })).dados;
  assert.deepEqual(sites.sites.map(s => s.site), ["https://oficina.test/"], "site não verificado fica de fora");
  assert.equal((await p.req("/api/orgs/1/mk/google/sc/site", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, site: "https://oficina.test/" } })).status, 200);
  const sc = (await p.req(`/api/orgs/1/mk/google/sc?marca=${marca}&dias=28`, { quem: "admin" })).dados;
  assert.equal(sc.totais.cliques, 40); assert.equal(sc.totais.impressoes, 1000); assert.equal(sc.totais.posicao, 6.4);
  assert.equal(sc.ate, "2026-10-13", "Search Console com 3 dias de atraso"); assert.equal(sc.de, "2026-09-16");
  assert.ok(sc.comparacao, "compara com o período anterior");
  assert.equal(sc.oportunidades[0].palavra, "conserto de macbook", "aparece muito, poucos cliques: oportunidade");
  assert.ok(!sc.oportunidades.some(o => o.palavra === "oficina niteroi"), "já em 1º com bom CTR não é oportunidade");
  assert.equal(sc.sitemaps[0].urls, 42);
  const insp = (await p.req("/api/orgs/1/mk/google/sc/inspecionar", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, url: "https://oficina.test/servicos" } })).dados;
  assert.equal(insp.veredito, "PASS");
  assert.equal((await p.req("/api/orgs/1/mk/google/sc/sitemap", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, url: "https://oficina.test/sitemap.xml" } })).status, 200);
  assert.ok(p.googleChamadas.some(c => c.metodo === "PUT" && c.url.includes(encodeURIComponent("https://oficina.test/sitemap.xml"))));
});

test("Google Ads — contas (com MCC), gasto e campanhas, pausar, orçamento e palavra negativa; sem token da DENIA explica como ligar", async () => {
  const sem = await criarPlataforma({ GOOGLE_CLIENT_ID: "c.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "s" });
  await sem.entrar("admin", ADMIN, SENHA_ADMIN);
  const m0 = await conectarGoogleTeste(sem, "https://www.googleapis.com/auth/business.manage", "ads");
  assert.ok(!m0.dialogo.searchParams.get("scope").includes("adwords"), "sem token de desenvolvedor não pede o Google Ads");
  assert.equal((await sem.req(`/api/orgs/1/mk/google/ads/contas?marca=${m0.marca}`, { quem: "admin" })).dados.configurado, false);

  const p = await criarPlataforma({ GOOGLE_CLIENT_ID: "c.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "s", GOOGLE_ADS_DEVELOPER_TOKEN: "dev-token" });
  p.env.__agora = () => Date.parse("2026-10-16T12:00:00Z");
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const mut = [];
  p.google = (url, metodo, corpo) => {
    if (url.endsWith("customers:listAccessibleCustomers")) return { resourceNames: ["customers/9990001111"] };
    if (url.includes(":mutate")) { mut.push({ url, corpo }); return { results: [{}] }; }
    if (url.includes("googleAds:search")) {
      const q = corpo.query;
      if (/FROM customer_client/.test(q)) return { results: [{ customerClient: { id: "1234567890", descriptiveName: "Oficina Ads", currencyCode: "BRL", manager: false } }] };
      if (/FROM customer LIMIT 1/.test(q) && url.includes("9990001111")) return { results: [{ customer: { id: "9990001111", descriptiveName: "Agência MCC", manager: true } }] };
      if (/optimization_score/.test(q)) return { results: [{ customer: { descriptiveName: "Oficina Ads", currencyCode: "BRL", optimizationScore: 0.785 } }] };
      if (/segments.date, metrics.cost_micros/.test(q)) return { results: [{ segments: { date: "2026-10-15" }, metrics: { costMicros: "50000000", clicks: "25", impressions: "1000", conversions: 2 } }, { segments: { date: "2026-10-14" }, metrics: { costMicros: "30000000", clicks: "15", impressions: "600", conversions: 1 } }] };
      if (/FROM campaign WHERE/.test(q)) return { results: [{ campaign: { id: "77", name: "Pesquisa", status: "ENABLED", advertisingChannelType: "SEARCH" }, campaignBudget: { resourceName: "customers/1234567890/campaignBudgets/55", amountMicros: "40000000" }, metrics: { costMicros: "80000000", clicks: "40", impressions: "1600", conversions: 3, searchImpressionShare: 0.35 } }] };
      if (/FROM search_term_view/.test(q)) return { results: [{ searchTermView: { searchTerm: "conserto gratis", status: "NONE" }, campaign: { id: "77", name: "Pesquisa" }, metrics: { costMicros: "20000000", clicks: "8", impressions: "100", conversions: 0 } }] };
      if (/DURING TODAY/.test(q)) return { results: [{ metrics: { costMicros: "12340000", clicks: "6" } }] };
      return { results: [] };
    }
    return { error: { code: 404, message: "inesperado " + url } };
  };
  const { marca, dialogo } = await conectarGoogleTeste(p, "https://www.googleapis.com/auth/business.manage https://www.googleapis.com/auth/webmasters https://www.googleapis.com/auth/adwords", "sc-ads");
  assert.match(dialogo.searchParams.get("scope"), /adwords/);
  const contas = (await p.req(`/api/orgs/1/mk/google/ads/contas?marca=${marca}`, { quem: "admin" })).dados;
  assert.deepEqual(contas.contas.filter(c => !c.gerente).map(c => [c.id, c.via]), [["1234567890", "9990001111"]], "conta de anúncios debaixo da MCC");
  await p.req("/api/orgs/1/mk/google/ads/conta", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, cliente: "123-456-7890", gerente: "9990001111", nome: "Oficina Ads", moeda: "BRL" } });
  const d = (await p.req(`/api/orgs/1/mk/google/ads?marca=${marca}&dias=30`, { quem: "admin" })).dados;
  assert.equal(d.totais.custo, 80); assert.equal(d.totais.cliques, 40); assert.equal(d.totais.cpc, 2); assert.equal(d.hoje.custo, 12.34);
  assert.equal(d.pontuacao, 78.5); assert.equal(d.campanhas[0].orcamento_dia, 40); assert.equal(d.campanhas[0].parcela_impressoes, 35);
  assert.equal(d.ate, "2026-10-16", "Ads mostra até hoje");
  const ads = p.googleChamadas.filter(c => c.url.includes("googleads.googleapis.com/v25/customers/1234567890"));
  assert.ok(ads.length > 3, "usa a versão atual da API e a conta escolhida");
  await p.req("/api/orgs/1/mk/google/ads/campanha", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, campanha_id: "77", status: "PAUSED" } });
  await p.req("/api/orgs/1/mk/google/ads/orcamento", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, orcamento: "customers/1234567890/campaignBudgets/55", valor: 55.5 } });
  await p.req("/api/orgs/1/mk/google/ads/negativa", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, campanha_id: "77", termo: "conserto gratis" } });
  assert.deepEqual(mut[0].corpo.operations[0], { update: { resourceName: "customers/1234567890/campaigns/77", status: "PAUSED" }, updateMask: "status" });
  assert.equal(mut[1].corpo.operations[0].update.amountMicros, "55500000");
  assert.equal(mut[2].corpo.operations[0].create.negative, true);
  assert.equal((await p.req("/api/orgs/1/mk/google/ads/orcamento", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, orcamento: "customers/999/campaignBudgets/55", valor: 10 } })).status, 400, "orçamento de outra conta é recusado");
});

test("Google — concorrentes no Maps: posição do perfil, notas dos outros e histórico", async () => {
  const p = await criarPlataforma({ GOOGLE_CLIENT_ID: "c.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "s", GOOGLE_PLACES_API_KEY: "chave-places" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  p.google = (url, metodo, corpo) => url.includes("places:searchText") ? { places: [
    { id: "a", displayName: { text: "Auto Center Icaraí" }, rating: 4.8, userRatingCount: 900 },
    { id: "b", displayName: { text: "Oficina Niterói" }, rating: 4.9, userRatingCount: 120 },
    { id: "c", displayName: { text: "Mecânica Boa" }, rating: 4.2, userRatingCount: 300 }] } : { error: { code: 404, message: "x" } };
  const { marca } = await conectarGoogleTeste(p, "https://www.googleapis.com/auth/business.manage");
  const r = (await p.req("/api/orgs/1/mk/google/concorrentes", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, busca: "oficina em niterói" } })).dados;
  assert.equal(r.posicao, 2); assert.equal(r.media_nota, 4.5); assert.equal(r.media_avaliacoes, 600);
  assert.ok(r.lugares.find(l => l.voce).nome === "Oficina Niterói");
  const ch = p.googleChamadas.find(c => c.url.includes("places:searchText"));
  assert.equal(ch.corpo.textQuery, "oficina em niterói");
  const hist = (await p.req(`/api/orgs/1/mk/google/concorrentes?marca=${marca}`, { quem: "admin" })).dados;
  assert.equal(hist.historico[0].posicao, 2); assert.equal(hist.ultimo.lugares.length, 3);
});

test("WhatsApp — perfil comercial, saúde, modelos, clientes com etiqueta, campanha em fila e quem pede SAIR não recebe", async () => {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const org = (await p.req("/api/admin/organizacoes", { metodo: "POST", quem: "admin", corpo: { nome: "Loja Campanhas" } })).dados.id;
  const PN = "777000111222";
  const enviados = [];
  p.meta = (url, metodo, corpo) => {
    if (url.includes(`/${PN}?fields=display_phone_number,verified_name,quality_rating`) && !url.includes("messaging_limit")) return { display_phone_number: "+55 21 98888-0000", verified_name: "Loja" };
    if (url.includes(`/${PN}?fields=`)) return { display_phone_number: "+55 21 98888-0000", verified_name: "Loja", quality_rating: "GREEN", messaging_limit_tier: "TIER_1K", status: "CONNECTED" };
    if (url.includes("/whatsapp_business_profile")) return metodo === "GET" ? { data: [{ about: "Oi", websites: ["https://loja.test"] }] } : { success: true };
    if (url.includes("/message_templates") && metodo === "GET") return { data: [{ name: "promo", status: "APPROVED", category: "MARKETING", language: "pt_BR", components: [{ type: "BODY", text: "Olá {{1}}, 20% off!" }] }] };
    if (url.includes("/message_templates") && metodo === "POST") return { id: "t1", status: "PENDING" };
    if (url.includes("/WABA1?")) return { business_verification_status: "verified" };
    if (url.endsWith(`/${PN}/messages`)) { enviados.push(JSON.parse(p.ultimoCorpo || "{}")); return { messages: [{ id: "wamid.c" + enviados.length }] }; }
    return {};
  };
  // O mock da Meta lê o corpo como formulário; os envios do WhatsApp são JSON: guarda o original.
  const f0 = globalThis.fetch;
  globalThis.fetch = (url, op = {}) => { if (String(url).startsWith("https://graph.facebook.com/")) p.ultimoCorpo = op.body; return f0(url, op); };
  try {
    const con = await p.req(`/api/orgs/${org}/zap/conta`, { metodo: "POST", quem: "admin", corpo: { phone_number_id: PN, waba_id: "WABA1".replace(/\D/g, "") || "", token: "EAAT" + "z".repeat(60) } });
    assert.equal(con.status, 200, JSON.stringify(con.dados));
    p.env.DB.prepare("UPDATE plt_zap_contas SET waba_id='WABA1' WHERE org_id=?").bind(org).run();
    assert.equal((await p.req(`/api/orgs/${org}/zap/perfil`, { quem: "admin" })).dados.perfil.about, "Oi");
    assert.equal((await p.req(`/api/orgs/${org}/zap/perfil`, { metodo: "POST", quem: "admin", corpo: { about: "Conserto em 1 hora", websites: ["https://loja.test", "javascript:alert(1)"] } })).status, 200);
    const s = (await p.req(`/api/orgs/${org}/zap/saude`, { quem: "admin" })).dados;
    assert.equal(s.qualidade_nome, "Alta"); assert.equal(s.limite, 1000);
    const mods = (await p.req(`/api/orgs/${org}/zap/modelos`, { quem: "admin" })).dados.modelos;
    assert.equal(mods[0].variaveis, 1);
    const novo = await p.req(`/api/orgs/${org}/zap/modelos`, { metodo: "POST", quem: "admin", corpo: { nome: "Promoção de Outubro!", categoria: "MARKETING", corpo: "Olá {{1}}! Temos novidade.", exemplos: ["Maria"] } });
    assert.equal(novo.dados.nome, "promocao_de_outubro");
    assert.equal((await p.req(`/api/orgs/${org}/zap/modelos`, { metodo: "POST", quem: "admin", corpo: { nome: "x", corpo: "Oi {{1}}" } })).status, 400, "sem exemplo da variável a Meta recusa");
    // Clientes: importados com consentimento, com etiqueta.
    assert.equal((await p.req(`/api/orgs/${org}/zap/clientes/importar`, { metodo: "POST", quem: "admin", corpo: { linhas: [{ telefone: "21911110000" }] } })).status, 400, "precisa confirmar o consentimento");
    const imp = await p.req(`/api/orgs/${org}/zap/clientes/importar`, { metodo: "POST", quem: "admin", corpo: { consentimento: true, linhas: [{ telefone: "21911110000", nome: "Maria Souza", etiquetas: "fiel" }, { telefone: "21922220000", nome: "João", etiquetas: "fiel" }, { telefone: "21933330000", nome: "Ana" }, { telefone: "123" }] } });
    assert.equal(imp.dados.importados, 3);
    const cl = (await p.req(`/api/orgs/${org}/zap/clientes?etiqueta=fiel`, { quem: "admin" })).dados;
    assert.equal(cl.clientes.length, 2); assert.deepEqual(cl.etiquetas, [{ nome: "fiel", n: 2 }]);
    // João pede para sair.
    await p.req("/api/orgs/" + org + "/zap/modelo", { metodo: "POST", quem: "admin", corpo: { tipo: "servicos" } });
    await webhookZap(p, PN, { from: "5521922220000", type: "text", text: { body: "SAIR" } });
    assert.equal(p.env.DB.q("SELECT optout FROM plt_zap_contatos WHERE org_id=? AND telefone='5521922220000'", org)[0].optout, 1);
    // Campanha para a etiqueta "fiel": só a Maria recebe.
    const sim = await p.req(`/api/orgs/${org}/zap/campanhas`, { metodo: "POST", quem: "admin", corpo: { nome: "Promo", modelo: "promo", idioma: "pt_BR", publico: "etiqueta", etiqueta: "fiel", variaveis: ["{nome}"], simular: true } });
    assert.equal(sim.dados.total, 1);
    const c = await p.req(`/api/orgs/${org}/zap/campanhas`, { metodo: "POST", quem: "admin", corpo: { nome: "Promo", modelo: "promo", idioma: "pt_BR", publico: "etiqueta", etiqueta: "fiel", variaveis: ["{nome}"] } });
    assert.equal(c.dados.total, 1);
    enviados.length = 0;
    const mod = await import("../src/worker.js");
    { let tarefa; await mod.default.scheduled({}, p.env, { waitUntil: pr => { tarefa = pr; } }); await tarefa; }
    const tpl = enviados.filter(e => e.type === "template");
    assert.equal(tpl.length, 1); assert.equal(tpl[0].to, "5521911110000");
    assert.deepEqual(tpl[0].template.components[0].parameters, [{ type: "text", text: "Maria" }], "{nome} vira o primeiro nome");
    const camp = (await p.req(`/api/orgs/${org}/zap/campanhas`, { quem: "admin" })).dados.campanhas[0];
    assert.equal(camp.enviados, 1);
    { let tarefa; await mod.default.scheduled({}, p.env, { waitUntil: pr => { tarefa = pr; } }); await tarefa; }
    assert.equal((await p.req(`/api/orgs/${org}/zap/campanhas`, { quem: "admin" })).dados.campanhas[0].status, "CONCLUIDA");
    // Respostas rápidas.
    await p.req(`/api/orgs/${org}/zap/respostas`, { metodo: "POST", quem: "admin", corpo: { respostas: [{ atalho: "/horario", texto: "9h às 18h" }, { atalho: "", texto: "x" }] } });
    assert.deepEqual((await p.req(`/api/orgs/${org}/zap/respostas`, { quem: "admin" })).dados.respostas, [{ atalho: "horario", texto: "9h às 18h" }]);
  } finally { globalThis.fetch = f0; }
});

test("WhatsApp — QR codes com mensagem pronta, bloqueio na Meta e visto azul com 'digitando…'", async () => {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const org = (await p.req("/api/admin/organizacoes", { metodo: "POST", quem: "admin", corpo: { nome: "Loja QR" } })).dados.id;
  const PN = "777000333444";
  const chamadas = [];
  p.meta = (url, metodo) => {
    if (url.includes(`/${PN}?fields=`)) return { display_phone_number: "+55 21 97777-0000", verified_name: "Loja QR", quality_rating: "GREEN" };
    if (url.includes("/message_qr_codes")) { chamadas.push({ url, metodo, corpo: JSON.parse(p.ultimoCorpo || "{}") }); return metodo === "GET" ? { data: [{ code: "ABC123", prefilled_message: "Quero orçamento", deep_link_url: "https://wa.me/message/ABC123" }] } : metodo === "DELETE" ? { success: true } : { code: "NOVO1", prefilled_message: "Oi", deep_link_url: "https://wa.me/message/NOVO1" }; }
    if (url.includes("/block_users")) { chamadas.push({ url, metodo, corpo: JSON.parse(p.ultimoCorpo || "{}") }); return metodo === "GET" ? { data: [{ wa_id: "5521911112222" }] } : { block_users: { added_users: [{ input: "5521911112222" }] } }; }
    if (url.endsWith(`/${PN}/messages`)) { chamadas.push({ url, metodo, corpo: JSON.parse(p.ultimoCorpo || "{}") }); return { messages: [{ id: "wamid.x" }] }; }
    return {};
  };
  const f0 = globalThis.fetch;
  globalThis.fetch = (url, op = {}) => { if (String(url).startsWith("https://graph.facebook.com/")) p.ultimoCorpo = op.body; return f0(url, op); };
  try {
    const con = await p.req(`/api/orgs/${org}/zap/conta`, { metodo: "POST", quem: "admin", corpo: { phone_number_id: PN, waba_id: "", token: "EAAT" + "q".repeat(60) } });
    assert.equal(con.status, 200, JSON.stringify(con.dados));
    const l = (await p.req(`/api/orgs/${org}/zap/qrcodes`, { quem: "admin" })).dados;
    assert.deepEqual(l.codigos[0], { codigo: "ABC123", mensagem: "Quero orçamento", link: "https://wa.me/message/ABC123" });
    assert.equal((await p.req(`/api/orgs/${org}/zap/qrcodes`, { metodo: "POST", quem: "admin", corpo: { mensagem: "x".repeat(141) } })).status, 400, "até 140 letras");
    const novo = (await p.req(`/api/orgs/${org}/zap/qrcodes`, { metodo: "POST", quem: "admin", corpo: { mensagem: "Oi" } })).dados;
    assert.equal(novo.link, "https://wa.me/message/NOVO1");
    assert.equal(chamadas.find(c => c.metodo === "POST" && c.url.includes("message_qr_codes")).corpo.prefilled_message, "Oi");
    assert.equal((await p.req(`/api/orgs/${org}/zap/qrcodes`, { metodo: "POST", quem: "admin", corpo: { codigo: "../x", excluir: true } })).status, 400, "código inválido");
    assert.equal((await p.req(`/api/orgs/${org}/zap/qrcodes`, { metodo: "POST", quem: "admin", corpo: { codigo: "ABC123", excluir: true } })).status, 200);
    assert.ok(chamadas.some(c => c.metodo === "DELETE" && c.url.endsWith("/message_qr_codes/ABC123")));
    // Bloqueio.
    assert.equal((await p.req(`/api/orgs/${org}/zap/bloqueios`, { quem: "admin" })).dados.bloqueados[0].telefone, "5521911112222");
    assert.equal((await p.req(`/api/orgs/${org}/zap/bloqueios`, { metodo: "POST", quem: "admin", corpo: { telefone: "123" } })).status, 400);
    assert.equal((await p.req(`/api/orgs/${org}/zap/bloqueios`, { metodo: "POST", quem: "admin", corpo: { telefone: "+55 (21) 91111-2222" } })).status, 200);
    assert.deepEqual(chamadas.find(c => c.metodo === "POST" && c.url.endsWith("/block_users")).corpo.block_users, [{ user: "5521911112222" }]);
    // Mensagem do cliente: a DENIA marca como lida e mostra "digitando…".
    await p.req("/api/orgs/" + org + "/zap/modelo", { metodo: "POST", quem: "admin", corpo: { tipo: "servicos" } });
    chamadas.length = 0;
    await webhookZap(p, PN, { from: "5521955556666", type: "text", text: { body: "oi" } });
    await new Promise(r => setTimeout(r, 50));
    const lida = chamadas.find(c => c.corpo.status === "read");
    assert.ok(lida, "marca como lida");
    assert.deepEqual(lida.corpo.typing_indicator, { type: "text" });
  } finally { globalThis.fetch = f0; }
});

test("Instagram e Facebook — caixa de mensagens (Direct/Messenger): lista, conversa, resposta e aviso de permissão", async () => {
  const p = await criarPlataforma({ META_APP_ID: "123456", META_APP_SECRET: "segredo-do-app" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const marca = (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Loja Direct" } })).dados.id;
  const ida = await p.req(`/api/orgs/1/mk/meta/conectar?marca=${marca}`, { quem: "admin" });
  assert.doesNotMatch(new URL(ida.r.headers.get("location")).searchParams.get("scope"), /pages_messaging/, "sem META_MENSAGENS não pede as permissões de mensagens");
  const state = new URL(ida.r.headers.get("location")).searchParams.get("state");
  const agora = Date.now();
  let enviado = null, semPermissao = false;
  p.meta = (url, metodo, corpo) => {
    if (url.includes("oauth/access_token")) return { access_token: "longo" };
    if (url.includes("me/accounts")) return { data: [{ id: "PAG1", name: "Loja Direct", access_token: "tok", instagram_business_account: { id: "IG1", username: "lojadirect" } }] };
    if (semPermissao && url.includes("/conversations")) return { __status: 403, error: { code: 200, message: "(#200) Requires instagram_manage_messages permission" } };
    if (url.includes("/PAG1/conversations")) return { data: [{ id: "CV1", updated_time: new Date(agora).toISOString(), unread_count: 2, participants: { data: [{ id: "IG1", username: "lojadirect" }, { id: "U9", username: "maria.rj" }] }, messages: { data: [{ id: "m2", message: "Tem horário amanhã?", from: { id: "U9" }, created_time: new Date(agora).toISOString() }] } }] };
    if (/\/CV1\?/.test(url)) return { participants: { data: [{ id: "IG1" }, { id: "U9", username: "maria.rj" }] }, messages: { data: [{ id: "m2", message: "Tem horário amanhã?", from: { id: "U9" }, created_time: new Date(agora - 60000).toISOString() }, { id: "m1", message: "Oi!", from: { id: "IG1" }, created_time: new Date(agora - 3600000).toISOString() }] } };
    if (metodo === "POST" && url.endsWith("/PAG1/messages")) { enviado = corpo; return { recipient_id: "U9", message_id: "mid.1" }; }
    return { data: [] };
  };
  const nonce = (await (await p.req(`/api/meta/retorno?code=abc&state=${encodeURIComponent(state)}`)).r.text()).match(/\/app#\/marcas\/meta-([A-Za-z0-9_-]+)/)[1];
  await p.req("/api/orgs/1/mk/meta/escolher", { metodo: "POST", quem: "admin", corpo: { n: nonce, pagina_id: "PAG1" } });
  const l = (await p.req(`/api/orgs/1/mk/social/mensagens?marca=${marca}&canal=instagram`, { quem: "admin" })).dados;
  assert.equal(l.conversas[0].cliente.nome, "maria.rj"); assert.equal(l.conversas[0].nao_lidas, 2); assert.equal(l.conversas[0].ultima_minha, false);
  const c = (await p.req(`/api/orgs/1/mk/social/mensagens/CV1?marca=${marca}&canal=instagram`, { quem: "admin" })).dados;
  assert.deepEqual(c.mensagens.map(m => [m.texto, m.minha]), [["Oi!", true], ["Tem horário amanhã?", false]], "em ordem, do mais antigo ao mais novo");
  assert.equal(c.pode_responder, true);
  const r = await p.req("/api/orgs/1/mk/social/mensagens/CV1/responder", { metodo: "POST", quem: "admin", corpo: { canal: "instagram", marca_id: marca, para: "U9", texto: "Tem sim, às 10h!" } });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.equal(JSON.parse(enviado.recipient).id, "U9"); assert.equal(JSON.parse(enviado.message).text, "Tem sim, às 10h!"); assert.equal(enviado.messaging_type, "RESPONSE");
  assert.equal((await p.req("/api/orgs/1/mk/social/mensagens/CV1/responder", { metodo: "POST", quem: "admin", corpo: { canal: "instagram", marca_id: marca, para: "../x", texto: "oi" } })).status, 400);
  semPermissao = true;
  const sp = await p.req(`/api/orgs/1/mk/social/mensagens?marca=${marca}&canal=facebook`, { quem: "admin" });
  assert.equal(sp.status, 409); assert.match(sp.dados.erro, /pages_messaging/);
});

test("Temporada — importar todos os anúncios da conta (Channex): só os do grupo da empresa, com reservas futuras", async () => {
  const p = await criarPlataforma({ CHANNEX_API_KEY: "cx_teste", CHANNEX_STAGING: "1" });
  p.env.__agora = () => Date.parse("2026-10-16T12:00:00Z");
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  p.channex = (caminho, metodo) => {
    if (caminho === "/groups") return { data: { id: "grp-1" } };
    if (caminho === "/auth/one_time_token") return { data: { token: "tokG" } };
    if (caminho.startsWith("/properties?filter[group_id]=grp-1")) return { data: [{ id: "p-a", attributes: { title: "Loft Ipanema", city: "Rio de Janeiro", currency: "BRL" } }, { id: "p-b", attributes: { title: "Casa Búzios", currency: "BRL" } }] };
    if (caminho.startsWith("/room_types?")) return { data: [{ id: "r-1", attributes: { occ_adults: 4 } }] };
    if (caminho.startsWith("/bookings?filter[property_id]=p-a")) return { data: [{ id: "bk-1", attributes: { ota_name: "Airbnb", status: "new", arrival_date: "2026-11-01", departure_date: "2026-11-05", amount: "2000.00", currency: "BRL", customer: { name: "John" } } }] };
    if (caminho.startsWith("/bookings?")) return { data: [] };
    return { data: {} };
  };
  const vazio = await p.req("/api/orgs/1/tp/channex/importar", { metodo: "POST", quem: "admin", corpo: {} });
  assert.equal(vazio.dados.sem_grupo, true, "antes de entrar nas plataformas não há o que importar");
  const conta = await p.req("/api/orgs/1/tp/channex/conta", { metodo: "POST", quem: "admin", corpo: {} });
  assert.match(conta.dados.url, /oauth_session_key=tokG.*group_id=grp-1/);
  const r = (await p.req("/api/orgs/1/tp/channex/importar", { metodo: "POST", quem: "admin", corpo: {} })).dados;
  assert.equal(r.total, 2); assert.equal(r.imoveis_novos, 2); assert.equal(r.reservas, 1);
  const ims = (await p.req("/api/orgs/1/tp/imoveis", { quem: "admin" })).dados.imoveis;
  assert.deepEqual(ims.map(i => i.nome).sort(), ["Casa Búzios", "Loft Ipanema"]);
  assert.ok(ims.every(i => i.conectado_channex && i.ical_url));
  assert.equal(p.env.DB.q("SELECT hospede, canal FROM plt_tp_reservas")[0].canal, "airbnb");
  const de2 = (await p.req("/api/orgs/1/tp/channex/importar", { metodo: "POST", quem: "admin", corpo: {} })).dados;
  assert.equal(de2.imoveis_novos, 0, "importar de novo não duplica");
  assert.equal(p.env.DB.q("SELECT COUNT(*) n FROM plt_tp_reservas")[0].n, 1);
  assert.ok(p.channexChamadas.filter(c => c.caminho === "/webhooks").length === 2, "cada anúncio importado já avisa reservas e mensagens");
});


test("Temporada — cotação com descontos, valores da reserva e planilha da plataforma (Booking 'indisponível' vira reserva)", async () => {
  const p = await criarPlataforma();
  p.env.__agora = () => Date.parse("2026-10-16T12:00:00Z");
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const id = (await p.req("/api/orgs/1/tp/imoveis", { metodo: "POST", quem: "admin", corpo: { nome: "Loft Ipanema", capacidade: 4, preco_base: 500, preco_fds: 700, taxa_limpeza: 180, desconto_semanal: 10, desconto_mensal: 30, hospedes_incluidos: 2, taxa_hospede_extra: 50, comodidades: ["Wi-Fi", "Ar-condicionado", "Wi-Fi"] } })).dados.id;
  const im = (await p.req(`/api/orgs/1/tp/imoveis/${id}`, { quem: "admin" })).dados.imovel;
  assert.deepEqual(im.comodidades, ["Wi-Fi", "Ar-condicionado"]);
  // 7 noites (seg 19/10 a seg 26/10): 5×500 + sex e sáb 2×700 = 3900; −10% = 3510; 2 hóspedes extras × 50 × 7 = 700; limpeza 180.
  const c = (await p.req(`/api/orgs/1/tp/cotacao?imovel=${id}&inicio=2026-10-19&fim=2026-10-26&hospedes=4`, { quem: "admin" })).dados;
  assert.equal(c.diarias, 3900); assert.equal(c.desconto_pct, 10); assert.equal(c.desconto, 390); assert.equal(c.hospede_extra, 700); assert.equal(c.limpeza, 180); assert.equal(c.total, 4390);
  assert.equal((await p.req(`/api/orgs/1/tp/cotacao?imovel=${id}&inicio=2026-11-01&fim=2026-12-01`, { quem: "admin" })).dados.desconto_pct, 30, "28+ noites: desconto mensal");
  // Reserva manual já entra com a limpeza do imóvel; valores editáveis.
  const r = (await p.req("/api/orgs/1/tp/reservas", { metodo: "POST", quem: "admin", corpo: { imovel_id: id, inicio: "2026-11-10", fim: "2026-11-13", hospede: "Ana", valor: 1800 } })).dados.id;
  assert.equal(p.env.DB.q("SELECT taxa_limpeza FROM plt_tp_reservas WHERE id=?", r)[0].taxa_limpeza, 180);
  await p.req(`/api/orgs/1/tp/reservas/${r}/valores`, { metodo: "POST", quem: "admin", corpo: { valor: 1900, taxas: 57 } });
  assert.deepEqual(p.env.DB.q("SELECT valor, taxas, taxa_limpeza FROM plt_tp_reservas WHERE id=?", r)[0], { valor: 1900, taxas: 57, taxa_limpeza: 180 });
  // O calendário do Booking trouxe "indisponível": a planilha completa como reserva, com valor e hóspede.
  p.env.DB.prepare("INSERT INTO plt_tp_reservas(org_id,imovel_id,canal,externo_id,tipo,status,hospede,inicio,fim,origem,criado_ms,atualizado_ms) VALUES(1,?,'booking','ical1','BLOQUEIO','CONFIRMADA','Bloqueio','2026-12-01','2026-12-05','ICAL',1,1)").bind(id).run();
  const imp = (await p.req("/api/orgs/1/tp/reservas/importar", { metodo: "POST", quem: "admin", corpo: { canal: "booking", linhas: [
    { inicio: "2026-12-01", fim: "2026-12-05", hospede: "Hans Müller", valor: 2600, limpeza: 180, taxas: 390, anuncio: "Loft Ipanema", codigo: "BK123" },
    { inicio: "2027-01-02", fim: "2027-01-06", hospede: "Joana", valor: 3000, anuncio: "loft ipanema" },
    { inicio: "2027-01-02", fim: "2027-01-06", anuncio: "Outro imóvel" }, { inicio: "x", fim: "y" }] } })).dados;
  assert.deepEqual([imp.atualizadas, imp.criadas, imp.sem_imovel, imp.invalidas], [1, 1, 1, 1]);
  const bk = p.env.DB.q("SELECT tipo, hospede, valor, taxas, codigo FROM plt_tp_reservas WHERE externo_id='ical1'")[0];
  assert.deepEqual(bk, { tipo: "RESERVA", hospede: "Hans Müller", valor: 2600, taxas: 390, codigo: "BK123" });
});

test("Temporada — estoque: lista pronta, check-out pede conferência, link sem login para quem limpa e problemas viram melhoria", async () => {
  const p = await criarPlataforma({ RESEND_API_KEY: "re_teste", EMAIL_REMETENTE: "DENIA <oi@denia.test>" });
  p.env.__agora = () => Date.parse("2026-10-16T20:00:00Z");
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  p.env.DB.prepare("INSERT OR REPLACE INTO plt_meta(chave,valor) VALUES('base_url','https://plataforma.test')").run();
  const id = (await p.req("/api/orgs/1/tp/imoveis", { metodo: "POST", quem: "admin", corpo: { nome: "Casa Búzios" } })).dados.id;
  assert.equal((await p.req("/api/orgs/1/tp/estoque", { metodo: "POST", quem: "admin", corpo: { imovel_id: id, padrao: true } })).dados.itens, 18);
  await p.req("/api/orgs/1/tp/reservas", { metodo: "POST", quem: "admin", corpo: { imovel_id: id, inicio: "2026-10-12", fim: "2026-10-16", hospede: "Ana" } });
  const est = (await p.req(`/api/orgs/1/tp/estoque?imovel=${id}`, { quem: "admin" })).dados;
  assert.equal(est.pendentes.length, 1, "check-out de hoje sem conferência");
  const papel = est.itens.find(x => x.item === "Papel higiênico");
  // Cron: e-mail com o link para quem limpa.
  const mod = await import("../src/worker.js");
  { let t; await mod.default.scheduled({}, p.env, { waitUntil: x => { t = x; } }); await t; }
  const email = p.emails.find(e => /confira o estoque/.test(e.subject));
  assert.match(email.text, /Levar: Papel|Mande este link/);
  assert.ok(email, "avisou o responsável");
  const link = String(email.text || email.html).match(/https:\/\/plataforma\.test(\/tp\/limpeza\/\d+-[A-Za-z0-9]{32})/)[1];
  assert.equal((await p.req(link.replace(/.$/, "x"))).status, 404, "link adulterado não abre");
  const pag = await p.req(link);
  assert.equal(pag.status, 200); assert.match(await pag.r.text(), /limpeza\.js/);
  // Quem limpa responde pelo celular (tela simples, sem login).
  const dados = (await p.req(link + "/dados")).dados;
  assert.equal(dados.imovel, "Casa Búzios"); assert.ok(dados.estoque.length === 18);
  assert.ok(dados.briefing.levar.length === 0);
  const r1 = await mod.default.fetch(new Request("https://plataforma.test" + link + "/enviar", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ quem: "Dona Maria", estoque: { [papel.id]: 4 }, obs: "Chuveiro do banheiro pingando" }) }), p.env);
  const env2 = await r1.json();
  assert.deepEqual(env2.baixos.map(b => b.item), ["Papel higiênico"]);
  assert.ok(p.emails.some(e => /concluída/.test(e.subject) && /Comprar: Papel higiênico/.test(e.text)), "anfitrião avisado do que comprar");
  const depois = (await p.req(`/api/orgs/1/tp/estoque?imovel=${id}`, { quem: "admin" })).dados;
  assert.equal(depois.itens.find(x => x.item === "Papel higiênico").quantidade, 4);
  assert.equal(depois.pendentes.length, 0, "conferência feita");
  assert.equal(depois.movimentos[0].origem, "CHECKOUT"); assert.equal(depois.movimentos[0].autor, "Dona Maria");
  const notas = (await p.req("/api/orgs/1/tp/notas", { quem: "admin" })).dados.notas;
  assert.match(notas[0].texto, /Chuveiro do banheiro pingando/);
  assert.equal(p.env.DB.q("SELECT status, responsavel FROM plt_tp_limpezas")[0].status, "FEITA");
  // Melhorias: concluir.
  await p.req(`/api/orgs/1/tp/notas/${notas[0].id}`, { metodo: "POST", quem: "admin", corpo: { status: "FEITA", custo: 120 } });
  assert.equal(p.env.DB.q("SELECT status, custo FROM plt_tp_notas")[0].custo, 120);
});

test("Temporada — preços ficam na plataforma, janela de reservas e fotos", async () => {
  const p = await criarPlataforma({ CHANNEX_API_KEY: "cx_teste", CHANNEX_STAGING: "1" });
  p.env.__agora = () => Date.parse("2026-10-16T12:00:00Z");
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  let n = 0;
  p.channex = caminho => caminho === "/properties" ? { data: { id: "prop-1" } } : caminho === "/room_types" ? { data: { id: "room-1" } } : caminho === "/rate_plans" ? { data: { id: "rate-" + (++n) } } : caminho === "/auth/one_time_token" ? { data: { token: "t" } } : caminho === "/groups" ? { data: { id: "g1" } } : { data: {} };
  const id = (await p.req("/api/orgs/1/tp/imoveis", { metodo: "POST", quem: "admin", corpo: { nome: "Apto", preco_base: 400, precos_modo: "PLATAFORMA", janela_meses: 3 } })).dados.id;
  await p.req(`/api/orgs/1/tp/imoveis/${id}/conectar`, { metodo: "POST", quem: "admin", corpo: {} });
  const vals = p.channexChamadas.filter(c => c.caminho === "/restrictions").flatMap(c => c.corpo.values);
  assert.ok(vals.length > 300);
  assert.ok(vals.every(v => v.rate === undefined), "com os preços na plataforma, a DENIA não grava preço noite a noite");
  assert.ok(vals.filter(v => v.date_from > "2027-01-16").every(v => v.stop_sell === true), "depois da janela de 3 meses: fechado");
  assert.ok(vals.filter(v => v.date_from <= "2027-01-16").every(v => v.stop_sell === false));
  const cal = (await p.req("/api/orgs/1/tp/calendario?de=2027-01-10&ate=2027-01-20", { quem: "admin" })).dados.imoveis[0];
  assert.equal(cal.precos.find(x => x.data === "2027-01-20").fora_janela, true);
  const ical = await (await p.req(`/tp/ical/${p.env.DB.q("SELECT ical_token FROM plt_tp_imoveis")[0].ical_token}.ics`)).r.text();
  assert.match(ical, /Fora da janela de reservas/);
  // Fotos: guarda reduzida e devolve a imagem só para a empresa.
  const png = "data:image/png;base64," + btoa(String.fromCharCode(137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0));
  const f = (await p.req(`/api/orgs/1/tp/imoveis/${id}/fotos`, { metodo: "POST", quem: "admin", corpo: { dados: png, legenda: "Sala" } })).dados.id;
  const img = await p.req(`/api/orgs/1/tp/fotos/${f}`, { quem: "admin" });
  assert.equal(img.r.headers.get("content-type"), "image/png");
  assert.equal((await p.req(`/api/orgs/1/tp/imoveis/${id}/fotos`, { metodo: "POST", quem: "admin", corpo: { dados: "data:text/html;base64,PHNjcmlwdD4=" } })).status, 400);
  // Desconectar apaga o imóvel do Channex.
  await p.req(`/api/orgs/1/tp/imoveis/${id}/desconectar`, { metodo: "POST", quem: "admin", corpo: {} });
  assert.ok(p.channexChamadas.some(c => c.metodo === "DELETE" && c.caminho === "/properties/prop-1"));
});

test("DENIA por voz — temporada: muda preço de um período, atualiza estoque, anota melhoria e cota estadia", async () => {
  const p = await criarPlataforma();
  p.env.__agora = () => Date.parse("2026-10-16T12:00:00Z");
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  await p.req("/api/orgs/1/ia/chave", { metodo: "POST", quem: "admin", corpo: { chave: "sk-proj-" + "f".repeat(40) } });
  const id = (await p.req("/api/orgs/1/tp/imoveis", { metodo: "POST", quem: "admin", corpo: { nome: "Loft Ipanema", preco_base: 500 } })).dados.id;
  await p.req("/api/orgs/1/tp/estoque", { metodo: "POST", quem: "admin", corpo: { imovel_id: id, item: "Papel higiênico", quantidade: 10, minimo: 6, unidade: "rolos" } });
  const ex = acao => p.req("/api/orgs/1/assistente/executar", { metodo: "POST", quem: "admin", corpo: { acao } });
  const a = (await ex({ tipo: "tp_precos", imovel: "loft ipanema", de: "2026-12-30", ate: "2027-01-01", preco: 1500, minimo: 3 })).dados;
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.equal(p.env.DB.q("SELECT COUNT(*) n FROM plt_tp_precos WHERE preco=1500 AND minimo=3")[0].n, 3);
  const b = (await ex({ tipo: "tp_estoque", imovel: "Loft", item: "papel", somar: -5 })).dados;
  assert.equal(b.ok, true); assert.match(b.resumo, /agora 5/); assert.match(b.resumo, /Acabando: Papel higiênico/);
  const c = (await ex({ tipo: "tp_nota", imovel: "Loft Ipanema", texto: "Trocar a lâmpada da sala", prioridade: "ALTA" })).dados;
  assert.equal(c.ok, true); assert.equal(p.env.DB.q("SELECT prioridade FROM plt_tp_notas")[0].prioridade, "ALTA");
  const d = (await ex({ tipo: "tp_config", imovel: "Loft Ipanema", taxa_limpeza: 150, desconto_semanal: 12 })).dados;
  assert.equal(d.ok, true); assert.deepEqual(p.env.DB.q("SELECT taxa_limpeza, desconto_semanal FROM plt_tp_imoveis")[0], { taxa_limpeza: 150, desconto_semanal: 12 });
  const e = (await ex({ tipo: "tp_cotacao", imovel: "Loft Ipanema", inicio: "2026-12-30", fim: "2027-01-02" })).dados;
  assert.match(e.resumo, /Total BRL 4650/, e.resumo);
  const f = (await ex({ tipo: "tp_precos", imovel: "Casa que não existe", de: "2026-12-01", ate: "2026-12-02", preco: 1 })).dados;
  assert.equal(f.ok, false); assert.match(f.resumo, /Não achei o imóvel/);
});

test("Temporada — inventário por cômodo e checklist: quem limpa toca no nome, confere cada cômodo, e o que sumiu aparece na próxima limpeza", async () => {
  const p = await criarPlataforma();
  p.env.__agora = () => Date.parse("2026-10-16T15:00:00Z");
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const id = (await p.req("/api/orgs/1/tp/imoveis", { metodo: "POST", quem: "admin", corpo: { nome: "Casa Búzios" } })).dados.id;
  const cr = (await p.req(`/api/orgs/1/tp/imoveis/${id}/organizacao/modelo`, { metodo: "POST", quem: "admin", corpo: { quantidades: { sala: 1, quarto: 2, banheiro: 1, cozinha: 1 } } })).dados;
  assert.equal(cr.comodos, 5);
  const org = (await p.req(`/api/orgs/1/tp/imoveis/${id}/organizacao`, { quem: "admin" })).dados;
  assert.deepEqual(org.comodos.map(c => c.nome), ["Sala", "Cozinha", "Quarto 1", "Quarto 2", "Banheiro"]);
  const q1 = org.comodos[2], ban = org.comodos[4];
  assert.ok(q1.tarefas.some(t => /debaixo da cama/.test(t.tarefa)) && ban.tarefas.some(t => /descarga/i.test(t.tarefa)) && org.comodos[1].tarefas.some(t => /dentro dos armários/.test(t.tarefa)));
  await p.req("/api/orgs/1/tp/equipe", { metodo: "POST", quem: "admin", corpo: { equipe: [{ nome: "Dona Maria" }, { nome: "Joana" }] } });
  await p.req("/api/orgs/1/tp/reservas", { metodo: "POST", quem: "admin", corpo: { imovel_id: id, inicio: "2026-10-12", fim: "2026-10-16", hospede: "Ana" } });
  await p.req("/api/orgs/1/tp/reservas", { metodo: "POST", quem: "admin", corpo: { imovel_id: id, inicio: "2026-10-18", fim: "2026-10-20", hospede: "Bruno" } });
  // A limpeza é remarcada para outro dia (não no dia da saída).
  const lim = p.env.DB.q("SELECT id FROM plt_tp_limpezas ORDER BY data")[0].id;
  await p.req(`/api/orgs/1/tp/limpezas/${lim}/agendar`, { metodo: "POST", quem: "admin", corpo: { data: "2026-10-17", responsavel: "Joana" } });
  assert.deepEqual(p.env.DB.q("SELECT data, data_saida FROM plt_tp_limpezas WHERE id=?", lim)[0], { data: "2026-10-17", data_saida: "2026-10-16" });
  const det = (await p.req(`/api/orgs/1/tp/limpezas/${lim}/detalhe`, { quem: "admin" })).dados;
  const link = new URL(det.link).pathname;
  const dados = (await p.req(link + "/dados")).dados;
  assert.deepEqual(dados.equipe, ["Dona Maria", "Joana"]);
  assert.equal(dados.briefing.proximo.inicio, "2026-10-18");
  const mod = await import("../src/worker.js");
  const post = (cam, corpo) => mod.default.fetch(new Request("https://plataforma.test" + link + cam, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corpo) }), p.env).then(r => r.json());
  await post("/comecar", { quem: "Joana" });
  const travesseiro = dados.comodos[2].itens.find(i => i.item === "Travesseiros"), toalha = dados.comodos[4].itens.find(i => i.item === "Toalhas de banho");
  const todas = Object.fromEntries([...dados.comodos.flatMap(c => c.tarefas)].slice(0, 10).map(t => [t.id, true]));
  const r = await post("/enviar", { quem: "Joana", checklist: todas, inventario: { [travesseiro.id]: "SUMIU", [toalha.id]: "QUEBRADO" }, faltou: ["Toalha de rosto"], fotos: ["data:image/png;base64," + btoa("PNGTESTE")] });
  assert.deepEqual(r.problemas, ["Travesseiros (Quarto 1): sumiu", "Toalhas de banho (Banheiro): quebrado"]);
  const reg = (await p.req(`/api/orgs/1/tp/limpezas/${lim}/detalhe`, { quem: "admin" })).dados;
  assert.equal(reg.limpeza.responsavel, "Joana"); assert.ok(reg.limpeza.inicio_ms && reg.limpeza.fim_ms);
  assert.equal(reg.limpeza.resumo.checklist_feitas, 10); assert.ok(reg.limpeza.resumo.checklist_total > 10);
  assert.equal(reg.midias.length, 1);
  assert.equal(p.env.DB.q("SELECT prioridade FROM plt_tp_notas")[0].prioridade, "ALTA", "sumiço vira melhoria urgente");
  // A próxima limpeza já sabe o que sumiu e o que faltou da última vez.
  const prox = p.env.DB.q("SELECT id FROM plt_tp_limpezas WHERE id<>? ORDER BY data", lim)[0].id;
  const b = (await p.req(`/api/orgs/1/tp/limpezas/${prox}/detalhe`, { quem: "admin" })).dados.briefing;
  assert.deepEqual(b.quebrados.map(x => x.item).sort(), ["Toalhas de banho", "Travesseiros"]);
  assert.deepEqual(b.faltou_ultima, ["Toalha de rosto"]);
  assert.equal(b.ultima.responsavel, "Joana");
});

test("Temporada — avaliações dos hóspedes: 5 estrelas responde sozinha; abaixo disso estuda e diz se dá para pedir a remoção", async () => {
  const p = await criarPlataforma({ CHANNEX_API_KEY: "cx_teste", CHANNEX_STAGING: "1" });
  p.env.__agora = () => Date.parse("2026-10-16T12:00:00Z");
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  await p.req("/api/orgs/1/ia/chave", { metodo: "POST", quem: "admin", corpo: { chave: "sk-proj-" + "f".repeat(40) } });
  p.channex = (caminho, metodo) => caminho === "/properties" ? { data: { id: "prop-1" } } : caminho === "/room_types" ? { data: { id: "room-1" } } : caminho === "/rate_plans" ? { data: { id: "r1" } } : caminho === "/groups" ? { data: { id: "g" } } : caminho === "/auth/one_time_token" ? { data: { token: "t" } }
    : caminho.startsWith("/reviews?") ? { data: [{ id: "rv1", attributes: { ota: "AirBNB", guest_name: "Laura", overall_score: 5, content: "Perfect stay, super clean!" } }, { id: "rv2", attributes: { ota: "BookingCom", guest_name: "Marco", overall_score: 4, content: "Host refused my extra guests party. Bad." } }] } : { data: {} };
  const id = (await p.req("/api/orgs/1/tp/imoveis", { metodo: "POST", quem: "admin", corpo: { nome: "Loft", treinamento: { regras: "Proibido festas. Máximo 4 pessoas." } } })).dados.id;
  await p.req(`/api/orgs/1/tp/imoveis/${id}/conectar`, { metodo: "POST", quem: "admin", corpo: {} });
  p.openai = (url, corpo) => {
    const texto = JSON.stringify(corpo);
    if (/Perfect stay/.test(texto)) return { output_text: JSON.stringify({ sentimento: "OTIMA", resumo: "Adorou", resposta: "Thank you, Laura!", resposta_traducao: "Obrigado, Laura!", remocao: { chance: "NENHUMA" } }) };
    return { output_text: JSON.stringify({ sentimento: "NEGATIVA", resumo: "Reclamou que não pôde fazer festa", resposta: "Thank you, Marco. Our house rules...", remocao: { chance: "ALTA", argumentos: ["O hóspede quis fazer festa, proibida nas regras"], regra: "Retaliação após violar regras", texto_pedido: "Olá, suporte...", passos: ["Extranet → Avaliações → Reportar"] } }) };
  };
  const mod = await import("../src/worker.js");
  { let t; await mod.default.scheduled({}, p.env, { waitUntil: x => { t = x; } }); await t; }
  const l = (await p.req("/api/orgs/1/tp/avaliacoes", { quem: "admin" })).dados.avaliacoes;
  const laura = l.find(a => a.autor === "Laura"), marco = l.find(a => a.autor === "Marco");
  assert.equal(laura.status, "RESPONDIDA"); assert.equal(laura.resposta, "Thank you, Laura!");
  assert.ok(p.channexChamadas.some(c => c.caminho === "/reviews/rv1/reply" && c.corpo.reply.reply === "Thank you, Laura!"));
  assert.equal(marco.status, "PRECISA_VOCE", "4 de 10 no Booking: não responde sozinha");
  assert.equal(marco.estrelas, 2); assert.equal(marco.analise.remocao.chance, "ALTA");
  assert.ok(!p.channexChamadas.some(c => c.caminho === "/reviews/rv2/reply"));
  // O anfitrião aprova a resposta sugerida.
  await p.req(`/api/orgs/1/tp/avaliacoes/${marco.id}/responder`, { metodo: "POST", quem: "admin", corpo: { texto: "Obrigado, Marco." } });
  assert.ok(p.channexChamadas.some(c => c.caminho === "/reviews/rv2/reply"));
  // Sem a conexão oficial: cola a avaliação e recebe a análise.
  const man = (await p.req("/api/orgs/1/tp/avaliacoes", { metodo: "POST", quem: "admin", corpo: { imovel_id: id, canal: "airbnb", nota: 3, autor: "Rui", texto: "Barulho na rua." } })).dados;
  assert.equal(man.avaliacao.status, "PRECISA_VOCE");
});

test("Temporada — importar anúncio colando a página: título, descrição, regras e comodidades; cartão mostra as plataformas", async () => {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  await p.req("/api/orgs/1/ia/chave", { metodo: "POST", quem: "admin", corpo: { chave: "sk-proj-" + "f".repeat(40) } });
  p.web = { "https://www.airbnb.com.br/calendar/ical/123.ics?s=x": "BEGIN:VCALENDAR\nEND:VCALENDAR" };
  const r0 = (await p.req("/api/orgs/1/tp/imoveis/rapido", { metodo: "POST", quem: "admin", corpo: { imoveis: [{ nome: "Apê Samba Vila Isabel", links: ["https://www.airbnb.com.br/calendar/ical/123.ics?s=x"] }] } })).dados;
  const id = r0.imoveis[0].id;
  p.openai = () => ({ output_text: JSON.stringify({ titulo: "Apê Samba Vila Isabel! Próx UERJ", descricao: "Apartamento aconchegante…", capacidade: 7, quartos: 2, banheiros: 1, checkin: "14:00", checkout: "11:00", regras: "Proibido festas. Sem pets.", comodidades: ["Wi-Fi", "Ar-condicionado", "Piscina olímpica"], camas: "1 casal e 3 solteiro" }) });
  const r = (await p.req(`/api/orgs/1/tp/imoveis/${id}/anuncio/colar`, { metodo: "POST", quem: "admin", corpo: { texto: "Apê Samba Vila Isabel! ".repeat(10) + "Mostrar mais… Comodidades: Wi-Fi, Ar-condicionado. Regras: proibido festas." } })).dados;
  assert.equal(r.comodidades, 2, "só comodidades da lista oficial");
  const im = (await p.req(`/api/orgs/1/tp/imoveis/${id}`, { quem: "admin" })).dados.imovel;
  assert.equal(im.anuncio.titulo, "Apê Samba Vila Isabel! Próx UERJ"); assert.equal(im.capacidade, 7); assert.equal(im.checkin, "14:00");
  assert.match(im.treinamento.regras, /Proibido festas/); assert.match(im.treinamento.estrutura, /1 casal e 3 solteiro/);
  const lista = (await p.req("/api/orgs/1/tp/imoveis", { quem: "admin" })).dados.imoveis;
  assert.deepEqual(lista[0].plataformas.map(x => x.canal), ["airbnb"]);
  assert.equal((await p.req(`/api/orgs/1/tp/imoveis/${id}/anuncio/colar`, { metodo: "POST", quem: "admin", corpo: { texto: "curto" } })).status, 400);
});

test("Problemas — mensagens não entregues, clientes esperando, posts que não saíram e contador do menu", async () => {
  const p = await criarPlataforma();
  const t0 = Date.parse("2026-10-20T15:00:00Z");
  p.env.__agora = () => t0;
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const vazio = await p.req("/api/orgs/1/problemas", { quem: "admin" });
  assert.equal(vazio.status, 200, JSON.stringify(vazio.dados));
  assert.equal(vazio.dados.total, 0);
  await p.req("/api/orgs/1/mk/resumo", { quem: "admin" }); // cria as tabelas do marketing
  const db = p.env.DB, min = 60000;
  const exec = (sql, ...a) => db.prepare(sql).bind(...a).run();
  await exec("INSERT INTO plt_zap_contatos(org_id,telefone,nome,pausado_ate,ultima_entrada_ms,ultimo_ms) VALUES(1,'5521999990001','Ana',?,?,?)", t0 + 600 * min, t0 - 90 * min, t0 - 90 * min);
  await exec("INSERT INTO plt_zap_contatos(org_id,telefone,nome,pausado_ate,ultima_entrada_ms,ultimo_ms) VALUES(1,'5521999990002','Beto',?,?,?)", t0 + 600 * min, t0 - 90 * min, t0 - 80 * min);
  await exec("INSERT INTO plt_zap_msgs(org_id,telefone,direcao,origem,texto,status,criado_ms) VALUES(1,'5521999990002','S','EQUIPE','Oi Beto, já vamos ver','ENVIADA',?)", t0 - 80 * min);
  for (const [i, erro] of [[1, "131047: Re-engagement message"], [2, "131047: Re-engagement message"], [3, "131026: Message undeliverable"]])
    await exec("INSERT INTO plt_zap_msgs(org_id,telefone,direcao,origem,texto,wamid,status,erro,criado_ms) VALUES(1,?,'S','ROBO','Menu','w" + i + "','FAILED',?,?)", i < 3 ? "5521999990003" : "5521999990004", erro, t0 - i * min);
  await exec("INSERT INTO plt_zap_msgs(org_id,telefone,direcao,origem,texto,wamid,status,erro,criado_ms) VALUES(1,'5521999990005','S','ROBO','velha','w9','FAILED','131026: x',?)", t0 - 9 * 86400000);
  for (const c of ["publicacao TEXT", "tentativas INTEGER"]) await exec("ALTER TABLE plt_mk_posts ADD COLUMN " + c).catch(() => { }); // colunas da publicação automática
  const marca = await db.prepare("INSERT INTO plt_mk_marcas(org_id,nome,criado_ms) VALUES(1,'Loja X',?) RETURNING id").bind(t0).first().catch(() => null);
  const mid = marca?.id || 1;
  await exec("INSERT INTO plt_mk_posts(org_id,marca_id,canais,data,hora,titulo,status,publicacao,criado_ms,atualizado_ms) VALUES(1,?,'[\"instagram\"]','2026-10-20','09:00','Promoção de outubro','APROVADO',?,?,?)", mid, JSON.stringify({ instagram: { erro: "O Instagram exige uma imagem. Crie a arte do post antes de publicar.", em: t0 - 30 * min } }), t0, t0);
  await exec("INSERT INTO plt_mk_posts(org_id,marca_id,canais,data,hora,titulo,status,criado_ms,atualizado_ms) VALUES(1,?,'[\"facebook\"]','2026-10-19','10:00','Dica da semana','APROVADO',?,?)", mid, t0, t0);
  await exec("INSERT INTO plt_mk_posts(org_id,marca_id,canais,data,hora,titulo,status,criado_ms,atualizado_ms) VALUES(1,?,'[\"facebook\"]','2026-10-25','10:00','Futuro','APROVADO',?,?)", mid, t0, t0);
  await exec("INSERT INTO plt_mk_avaliacoes(org_id,marca_id,autor,nota,texto,status,criado_ms) VALUES(1,?,'Carla',1,'Péssimo atendimento','PENDENTE',?)", mid, t0 - 5 * min);
  await exec("INSERT INTO plt_mk_avaliacoes(org_id,marca_id,autor,nota,texto,status,criado_ms) VALUES(1,?,'Davi',5,'Ótimo','PENDENTE',?)", mid, t0 - 5 * min);
  await exec("INSERT INTO plt_meta(chave,valor) VALUES('zap_assinatura_falhou_1',?)", String(t0 - 10 * min));
  const { registrarProblema, resolverProblema } = await import(new URL("../src/problemas.js", import.meta.url).href);
  await registrarProblema(p.env, 1, { chave: "telegram", area: "AVISOS", gravidade: "ALTA", titulo: "O aviso para a equipe no Telegram não foi enviado", motivo: "O bot foi removido do grupo." });
  await registrarProblema(p.env, 1, { chave: "telegram", area: "AVISOS", gravidade: "ALTA", titulo: "O aviso para a equipe no Telegram não foi enviado", motivo: "O bot foi removido do grupo." });
  await registrarProblema(p.env, 2, { chave: "telegram", area: "AVISOS", titulo: "de outra empresa" });

  const r = await p.req("/api/orgs/1/problemas", { quem: "admin" });
  const lista = r.dados.problemas;
  const achar = re => lista.find(x => re.test(x.titulo));
  assert.ok(achar(/Ana .*esperando resposta/), "cliente pediu atendente e ninguém respondeu");
  assert.ok(!achar(/Beto/), "a equipe já respondeu o Beto");
  const nao = achar(/não entregue para 5521999990003/);
  assert.equal(nao.vezes, 2); assert.match(nao.motivo, /24 horas/); assert.match(nao.dica, /modelo aprovado/);
  assert.match(achar(/5521999990004/).motivo, /não tem WhatsApp|não recebeu/);
  assert.ok(!achar(/5521999990005/), "falhas com mais de 7 dias não aparecem");
  assert.match(achar(/Promoção de outubro.*Instagram/).motivo, /sem arte/);
  assert.ok(achar(/Dica da semana.*não saiu/), "post atrasado aparece");
  assert.ok(!achar(/Futuro/));
  assert.ok(achar(/1★ de Carla/)); assert.ok(!achar(/Davi/));
  assert.ok(achar(/recusadas/), "assinatura do webhook");
  const tg = achar(/Telegram/); assert.equal(tg.vezes, 2); assert.equal(tg.gravidade, "ALTA");
  assert.ok(!lista.some(x => x.titulo === "de outra empresa"), "cada empresa só vê os seus");
  assert.equal(lista.length, 8, lista.map(x => x.titulo).join(" | "));
  assert.equal((await p.req("/api/orgs/1/problemas?contar=1", { quem: "admin" })).dados.total, 8);

  // Marcar como resolvido esconde; se acontecer de novo, volta.
  assert.equal((await p.req("/api/orgs/1/problemas/resolver", { quem: "admin", metodo: "POST", corpo: { chaves: [nao.chave, tg.chave] } })).status, 200);
  assert.equal((await p.req("/api/orgs/1/problemas?contar=1", { quem: "admin" })).dados.total, 6);
  await exec("INSERT INTO plt_zap_msgs(org_id,telefone,direcao,origem,texto,wamid,status,erro,criado_ms) VALUES(1,'5521999990003','S','ROBO','Menu','w10','FAILED','131047: x',?)", t0);
  await registrarProblema(p.env, 1, { chave: "telegram", area: "AVISOS", titulo: "O aviso para a equipe no Telegram não foi enviado", motivo: "x" });
  const r2 = (await p.req("/api/orgs/1/problemas", { quem: "admin" })).dados.problemas;
  assert.equal(r2.find(x => /5521999990003/.test(x.titulo)).vezes, 3, "falha nova faz voltar");
  assert.equal(r2.find(x => /Telegram/.test(x.titulo)).vezes, 1, "volta contando do zero");
  await resolverProblema(p.env, 1, "telegram");
  assert.ok(!(await p.req("/api/orgs/1/problemas", { quem: "admin" })).dados.problemas.some(x => /Telegram/.test(x.titulo)), "some quando volta a funcionar");
});

test("Agenda — a IA marca a reunião, a equipe é avisada no Telegram, vê na Agenda e em Problemas e recebe lembrete", async () => {
  const { p, inf } = await duasEmpresasComChatbot();
  const t0 = Date.parse("2026-10-20T15:00:00Z"); // 12:00 em Brasília
  let agora = t0;
  p.env.__agora = () => agora;
  p.env.TELEGRAM_BOT_TOKEN_PLATAFORMA = "999:" + "T".repeat(30);
  const anterior = globalThis.fetch, tg = [];
  let segredo = "", tgFora = false;
  globalThis.fetch = async (url, op = {}) => {
    if (String(url).startsWith("https://api.telegram.org/bot999:")) {
      const metodo = String(url).split("/").pop(), corpo = op.body ? JSON.parse(op.body) : {};
      if (metodo === "sendMessage" && tgFora) return new Response(JSON.stringify({ ok: false, description: "Forbidden: bot was kicked from the supergroup chat" }), { status: 403 });
      tg.push({ metodo, corpo });
      if (metodo === "getMe") return new Response(JSON.stringify({ ok: true, result: { username: "DeniaAvisosBot" } }));
      if (metodo === "setWebhook") { segredo = corpo.secret_token; return new Response(JSON.stringify({ ok: true })); }
      return new Response(JSON.stringify({ ok: true, result: { message_id: 500 + tg.length } }));
    }
    return anterior(url, op);
  };
  try {
    await p.req("/api/admin/telegram", { metodo: "POST", quem: "admin", corpo: {} });
    const link = await p.req(`/api/orgs/${inf}/zap/telegram/link`, { metodo: "POST", quem: "admin", corpo: {} });
    await p.req("/webhook/telegram", { metodo: "POST", cabecalhos: { "x-telegram-bot-api-secret-token": segredo }, corpo: { message: { message_id: 1, chat: { id: -100777, type: "supergroup", title: "Equipe" }, from: { first_name: "Ana" }, text: `/start@DeniaAvisosBot ${link.dados.codigo}` } } });
    await p.req("/api/orgs/1/ia/chave", { metodo: "POST", quem: "admin", corpo: { chave: "sk-proj-" + "d".repeat(40) } });
    await p.req(`/api/orgs/${inf}/zap/config`, { metodo: "POST", quem: "admin", corpo: { modo: "IA", sobre: "Consultoria. Reuniões online de 30 min, seg a sex, 9h às 17h.", ia_regras: "Pode marcar reuniões online." } });
    const entradas = [];
    p.openai = (url, corpo) => {
      const t = corpo.input[0].content[0].text; entradas.push(t);
      const nova = t.match(/MENSAGEM NOVA DO CLIENTE: "([^"]*)"/)[1];
      let o = { resposta: "Claro! Que dia fica bom?" };
      if (/quinta às 15/i.test(nova)) o = { resposta: "Pronto, Marcos! Reunião online marcada para quinta, 22/10, às 15h. A equipe já foi avisada.", agendamento: { acao: "marcar", quando: "2026-10-22 15:00", o_que: "Reunião online", detalhes: "Assunto: plano de marketing. E-mail: marcos@cliente.test" } };
      if (/de novo/i.test(nova)) o = { resposta: "Já está marcado!", agendamento: { acao: "marcar", quando: "2026-10-22 15:00", o_que: "Reunião online" } };
      if (/sexta às 10/i.test(nova)) o = { resposta: "Mudei para sexta às 10h.", agendamento: { acao: "remarcar", quando: "2026-10-23 10:00" } };
      if (/desmarcar/i.test(nova)) o = { resposta: "Tudo bem, desmarquei.", agendamento: { acao: "cancelar" } };
      return { output: [{ content: [{ type: "output_text", text: JSON.stringify(o) }] }], usage: { input_tokens: 900, output_tokens: 40 } };
    };
    const CLI = "5521977770000";
    const enviar = async texto => { agora += 60000; await webhookZap(p, "111111111111", { from: CLI, type: "text", text: { body: texto }, timestamp: String(Math.floor(agora / 1000)) }, "Marcos"); };
    await enviar("quero marcar uma reunião");
    await enviar("pode ser quinta às 15h");
    assert.match(enviadosPara(p, CLI).at(-1).corpo.text.body, /marcada para quinta/);
    const aviso = tg.filter(x => x.metodo === "sendMessage").at(-1);
    assert.equal(aviso.corpo.chat_id, "-100777");
    assert.match(aviso.corpo.text, /NOVO AGENDAMENTO[\s\S]*5521977770000[\s\S]*qui\.?, 22\/10 às 15:00[\s\S]*Reunião online[\s\S]*plano de marketing/);
    let ag = (await p.req(`/api/orgs/${inf}/zap/agenda`, { quem: "admin" })).dados.agenda;
    assert.equal(ag.length, 1); assert.equal(ag[0].status, "MARCADO"); assert.equal(ag[0].avisado, 1);
    assert.equal(ag[0].quando_ms, Date.parse("2026-10-22T18:00:00Z"));
    // A IA vê o que já está marcado e não duplica.
    await enviar("confirma de novo?");
    assert.match(entradas.at(-1), /AGENDAMENTOS DESTE CLIENTE: qui\.?, 22\/10 às 15:00 — Reunião online/);
    assert.equal((await p.req(`/api/orgs/${inf}/zap/agenda`, { quem: "admin" })).dados.agenda.length, 1);
    // Aparece em Problemas até alguém da equipe tocar em "Vi".
    let prb = (await p.req(`/api/orgs/${inf}/problemas`, { quem: "admin" })).dados.problemas.filter(x => x.area === "AGENDA");
    assert.equal(prb.length, 1); assert.match(prb[0].titulo, /Novo agendamento: Reunião online com Marcos/);
    assert.equal((await p.req(`/api/orgs/${inf}/zap/agenda/${ag[0].id}`, { metodo: "POST", quem: "admin", corpo: { acao: "visto" } })).status, 200);
    assert.equal((await p.req(`/api/orgs/${inf}/problemas`, { quem: "admin" })).dados.problemas.filter(x => x.area === "AGENDA").length, 0);
    // Remarcou: avisa de novo e volta para "ninguém viu".
    await enviar("pode mudar para sexta às 10h?");
    assert.match(tg.filter(x => x.metodo === "sendMessage").at(-1).corpo.text, /REMARCADO \(antes: qui\.?, 22\/10 às 15:00\)[\s\S]*sex\.?, 23\/10 às 10:00/);
    ag = (await p.req(`/api/orgs/${inf}/zap/agenda`, { quem: "admin" })).dados.agenda;
    assert.equal(ag.length, 1); assert.equal(ag[0].visto_ms, null);
    // Lembrete cerca de 1 hora antes (pelo cron).
    const mod = await import(new URL("../src/worker.js?t=" + (++n), import.meta.url).href);
    const cron = async () => { let tarefa; await mod.default.scheduled({}, p.env, { waitUntil: pr => { tarefa = pr; } }); await tarefa; };
    agora = Date.parse("2026-10-23T12:10:00Z"); // 09:10 em Brasília
    await p.entrar("admin", ADMIN, SENHA_ADMIN); // a sessão expira em 3 dias parados
    const antes = tg.length;
    await cron();
    assert.match(tg.slice(antes).filter(x => x.metodo === "sendMessage").map(x => x.corpo.text).join("\n"), /LEMBRETE: daqui a 50 min[\s\S]*Marcos/);
    const depois = tg.length; agora += 5 * 60000; await cron();
    assert.ok(!tg.slice(depois).some(x => /LEMBRETE/.test(x.corpo?.text || "")), "lembra uma vez só");
    // Cancelou com o Telegram fora do ar: fica em Problemas como urgente.
    tgFora = true;
    await enviar("preciso desmarcar");
    ag = (await p.req(`/api/orgs/${inf}/zap/agenda`, { quem: "admin" })).dados.agenda;
    assert.equal(ag[0].status, "CANCELADO"); assert.equal(ag[0].avisado, 0);
    prb = (await p.req(`/api/orgs/${inf}/problemas`, { quem: "admin" })).dados.problemas;
    assert.ok(prb.some(x => x.area === "AGENDA" && /cancelou/.test(x.titulo) && x.gravidade === "ALTA"));
    assert.ok(prb.some(x => /não foi avisada de um agendamento/.test(x.titulo)));
    // Cada empresa só vê a própria agenda.
    assert.equal((await p.req(`/api/orgs/1/zap/agenda`, { quem: "admin" })).dados.agenda.length, 0);
  } finally { globalThis.fetch = anterior; }
});

test("Problemas — avisos não urgentes da IA da Central aparecem na página (e só para a empresa ligada a ela)", async () => {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  await p.req("/api/orgs/1/integracao", { metodo: "POST", quem: "admin", corpo: { engine_url: "https://engine.test/", token: TOKEN_ENGINE } });
  await p.engine.cliente("5521911112222", "oi"); // o motor cria as tabelas
  const t = p.engine.agora;
  await p.engine.DB.prepare("INSERT INTO d30_eventos(caso_id,tipo,descricao,criado_ms) VALUES(12,'AVISO_PAINEL',?,?)").bind('Carlos (estofador) (caso #12) escreveu: "chego 15h". Nenhuma ação automática foi tomada.', t).run();
  await p.engine.DB.prepare("INSERT INTO d30_eventos(caso_id,tipo,descricao,criado_ms) VALUES(NULL,'ALERTA_EQUIPE','urgente que foi ao Telegram',?)").bind(t).run();
  const r = await p.req("/api/orgs/1/problemas", { quem: "admin" });
  const central = r.dados.problemas.filter(x => x.area === "CENTRAL");
  assert.equal(central.length, 1, JSON.stringify(r.dados.problemas.map(x => x.titulo)));
  assert.match(central[0].titulo, /^Carlos \(estofador\) \(caso #12\) escreveu/);
  assert.match(central[0].motivo, /Nenhuma ação automática/);
  // Marcar como resolvido esconde.
  await p.req("/api/orgs/1/problemas/resolver", { metodo: "POST", quem: "admin", corpo: { chaves: [central[0].chave] } });
  assert.equal((await p.req("/api/orgs/1/problemas", { quem: "admin" })).dados.problemas.filter(x => x.area === "CENTRAL").length, 0);
  // Outra empresa (sem a IA da Central) não vê nada disso.
  const nova = await p.req("/api/admin/organizacoes", { metodo: "POST", quem: "admin", corpo: { nome: "Shopping Infomix", segmento: "Shopping" } });
  const outra = await p.req(`/api/orgs/${nova.dados.id}/problemas`, { quem: "admin" });
  assert.equal(outra.dados.problemas.filter(x => x.area === "CENTRAL").length, 0);
});

test("Profissionais da Central: o administrador cadastra pela plataforma e a IA passa a usar", async () => {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  await p.req("/api/orgs/1/integracao", { metodo: "POST", quem: "admin", corpo: { engine_url: "https://engine.test/", token: TOKEN_ENGINE } });
  const r = await p.req("/api/orgs/1/engine/professionals", { metodo: "POST", quem: "admin", corpo: { nome: "João Faz Tudo", telefone: "21 91111-9999", area: "PEQUENOS_REPAROS", servicos: "pendura quadros" } });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  const l = await p.req("/api/orgs/1/engine/professionals", { quem: "admin" });
  assert.ok(l.dados.profissionais.some(x => x.nome === "João Faz Tudo" && x.area === "PEQUENOS_REPAROS" && x.ativo));
  const aud = await p.req("/api/orgs/1/auditoria", { quem: "admin" });
  assert.ok(aud.dados.eventos.some(e => /João Faz Tudo/.test(e.detalhe || "")), "fica na auditoria");
});

test("Relatórios — conversas pela janela de 24 h, planilha profissional e envio no dia e horário escolhidos", async () => {
  const p = await criarPlataforma({ RESEND_API_KEY: "re_teste", EMAIL_REMETENTE: "DENIA <nao-responda@denia.test>" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const nova = await p.req("/api/admin/organizacoes", { metodo: "POST", quem: "admin", corpo: { nome: "Loja Chatbot", segmento: "Varejo" } });
  const inf = nova.dados.id;
  assert.ok(inf, JSON.stringify(nova.dados));
  await p.req(`/api/orgs/${inf}/zap/stats`, { quem: "admin" }); // cria as tabelas do chatbot
  const db = p.env.DB, exec = (sql, ...a) => db.prepare(sql).bind(...a).run();
  const ms = s => Date.parse(s);
  await exec("INSERT INTO plt_zap_contas(org_id,phone_number_id,config,modo,ativo,atualizado_ms) VALUES(?,'555000111','{}','BOTOES',1,?)", inf, ms("2026-10-01T12:00:00Z"));
  await exec("INSERT INTO plt_zap_contatos(org_id,telefone,nome,ultimo_ms) VALUES(?,'5521911110001','Ana Lima',0),(?,'5521911110002','Beto',0)", inf, inf);
  // Beto já tinha falado antes (recorrente). Ana: 3 mensagens na segunda de manhã (1 conversa), volta na quarta (2ª conversa).
  await exec("INSERT INTO plt_zap_msgs(org_id,telefone,direcao,origem,texto,criado_ms) VALUES(?,'5521911110002','E','CLIENTE','oi',?)", inf, ms("2026-09-20T15:00:00Z"));
  for (const [tel, quando] of [["5521911110001", "2026-10-12T13:05:00Z"], ["5521911110001", "2026-10-12T13:06:00Z"], ["5521911110001", "2026-10-12T22:00:00Z"], ["5521911110002", "2026-10-12T18:30:00Z"], ["5521911110001", "2026-10-14T20:10:00Z"]])
    await exec("INSERT INTO plt_zap_msgs(org_id,telefone,direcao,origem,texto,criado_ms) VALUES(?,?,'E','CLIENTE','oi',?)", inf, tel, ms(quando));
  for (const [tel, cam, quando] of [["5521911110001", "Serviços › Celular", "2026-10-12T13:06:30Z"], ["5521911110002", "Serviços › Celular", "2026-10-12T18:31:00Z"], ["5521911110001", "Produtos › Roupas", "2026-10-14T20:11:00Z"]])
    await exec("INSERT INTO plt_zap_buscas(org_id,telefone,caminho,titulo,tipo,via,resultados,criado_ms) VALUES(?,?,?,?,'LISTA','BOTAO',1,?)", inf, tel, cam, cam.split(" › ").pop(), ms(quando));
  // Registro do que foi para o grupo do Telegram (um aviso por busca).
  for (const [i, tel, quando] of [[1, "5521911110001", "2026-10-12T13:06:30Z"], [2, "5521911110002", "2026-10-12T18:31:00Z"], [3, "5521911110001", "2026-10-14T20:11:00Z"]])
    await exec("INSERT INTO plt_zap_tg(chat_id,message_id,org_id,telefone,criado_ms) VALUES('-100',?,?,?,?)", i, inf, tel, ms(quando));
  p.env.__agora = () => ms("2026-10-19T14:00:00Z"); // segunda: últimos 7 dias = 12 a 18/10
  const r = (await p.req(`/api/orgs/${inf}/relatorio`, { quem: "admin" })).dados;
  assert.equal(r.de, "2026-10-12"); assert.equal(r.ate, "2026-10-18");
  const { clientes, conversas, novos, recorrentes, voltaram, buscas, escolheram, avisados } = r.totais;
  assert.deepEqual({ clientes, conversas, novos, recorrentes, voltaram, buscas }, { clientes: 2, conversas: 3, novos: 1, recorrentes: 1, voltaram: 1, buscas: 3 }, "3 conversas, não 5 mensagens");
  assert.deepEqual([escolheram, avisados], [2, 2], "os dois escolheram uma opção e geraram aviso no Telegram");
  assert.deepEqual(r.por_dia.map(d => d.clientes), [2, 0, 1, 0, 0, 0, 0]);
  assert.equal(r.categorias[0].categoria, "Serviços › Celular"); assert.equal(r.categorias[0].clientes, 2);
  const ana = r.conversas[0];
  assert.equal(ana.nome, "Ana Lima"); assert.equal(ana.mensagens, 3); assert.equal(ana.vezes, 2); assert.equal(ana.recorrente, false); assert.deepEqual(ana.buscas, ["Serviços › Celular"]);
  assert.equal(r.conversas[1].recorrente, true, "Beto já era cliente");
  // Planilha Excel.
  const x = (await p.req(`/api/orgs/${inf}/relatorio?formato=xlsx`, { quem: "admin" })).dados;
  const z = Buffer.from(x.base64, "base64");
  assert.equal(z.subarray(0, 2).toString(), "PK");
  const t = z.toString("utf8");
  for (const aba of ["Resumo", "Contatos", "Por dia", "Horários", "Ranking procurados", "Conversas \\(detalhe\\)"]) assert.match(t, new RegExp(`name="${aba}"`));
  assert.match(t, /Ranking do que foi mais procurado/); assert.match(t, /Total \(\d+ (item procurado|itens procurados)\)/, "o ranking tem total");
  assert.match(t, /Ana Lima/); assert.match(t, /Média por dia/); assert.match(t, /10:05/, "hora de Brasília"); assert.match(t, /segunda-feira/);
  assert.match(t, /Período anterior/, "compara com o período anterior"); assert.match(t, /<autoFilter ref="A1:/, "lista com filtro"); assert.match(t, /Horário de pico/);
  assert.doesNotMatch(t, /[\u{1F300}-\u{1FAFF}]/u, "sem emoji na planilha");
  // Painel: últimas 24 h e chatbot contando conversas.
  p.env.__agora = () => ms("2026-10-15T12:00:00Z");
  const res = (await p.req(`/api/orgs/${inf}/relatorio?resumo=1`, { quem: "admin" })).dados;
  assert.equal(res.ultimas_24h.clientes, 1); assert.equal(res.ultimas_24h.conversas, 1);
  const st = (await p.req(`/api/orgs/${inf}/zap/stats?de=2026-10-12&ate=2026-10-18`, { quem: "admin" })).dados;
  assert.equal(st.contatos, 2); assert.equal(st.conversas, 3);
  // Envio: o administrador escolhe quarta às 10h.
  assert.equal((await p.req(`/api/orgs/${inf}/relatorio/config`, { metodo: "POST", quem: "admin", corpo: { ativo: true, dia: 3, hora: 10, emails: "gerente@loja.test, invalido" } })).status, 400, "e-mail inválido é recusado");
  const cfg = await p.req(`/api/orgs/${inf}/relatorio/config`, { metodo: "POST", quem: "admin", corpo: { ativo: true, dia: 3, hora: 10, emails: "gerente@loja.test" } });
  assert.deepEqual(cfg.dados.config, { ativo: true, frequencia: "semanal", dia: 3, hora: 10, emails: "gerente@loja.test" });
  const mod = await import(new URL("../src/worker.js?t=rel" + Math.random(), import.meta.url).href);
  const rodar = async () => { { const pend = []; await mod.default.scheduled({}, p.env, { waitUntil: pr => pend.push(pr) }); await Promise.all(pend); } };
  p.env.__agora = () => ms("2026-10-19T11:30:00Z"); await rodar(); // segunda: não é o dia escolhido
  p.env.__agora = () => ms("2026-10-21T12:30:00Z"); await rodar(); // quarta 09:30: antes do horário
  const daLoja = () => p.emails.filter(e => /Loja Chatbot/.test(e.subject));
  assert.equal(daLoja().length, 0);
  p.env.__agora = () => ms("2026-10-21T13:10:00Z"); await rodar(); // quarta 10:10
  assert.deepEqual(daLoja().map(e => e.to[0]).sort(), [ADMIN, "gerente@loja.test"].sort());
  assert.match(daLoja()[0].subject, /Relatório semanal .*14\/10\/2026 a 20\/10\/2026/, "os 7 dias anteriores ao envio");
  assert.match(daLoja()[0].text, /Clientes que entraram em contato: 1 \(antes: 2;/);
  assert.equal(daLoja()[0].attachments[0].filename, "relatorio-semanal-loja-chatbot-2026-10-14-a-2026-10-20.xlsx");
  await rodar();
  assert.equal(daLoja().length, 2, "uma vez só no dia");
  // Diário: todo dia, com o dia anterior. Mensal: no dia 1, com o mês anterior inteiro.
  await p.req(`/api/orgs/${inf}/relatorio/config`, { metodo: "POST", quem: "admin", corpo: { ativo: true, frequencia: "diario", hora: 8, emails: "" } });
  p.env.__agora = () => ms("2026-10-22T11:10:00Z"); await rodar();
  assert.match(daLoja().at(-1).subject, /Relatório diário .*\(21\/10\/2026\)/);
  await p.req(`/api/orgs/${inf}/relatorio/config`, { metodo: "POST", quem: "admin", corpo: { ativo: true, frequencia: "mensal", hora: 8, emails: "" } });
  const n0 = daLoja().length;
  p.env.__agora = () => ms("2026-10-23T11:10:00Z"); await rodar();
  assert.equal(daLoja().length, n0, "mensal só no dia 1");
  p.env.__agora = () => ms("2026-11-01T11:10:00Z"); await rodar();
  assert.match(daLoja().at(-1).subject, /Relatório mensal .*01\/10\/2026 a 31\/10\/2026/);
});

test("Relatórios — empresa com IA: clientes da IA entram na planilha, profissionais não", async () => {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  await p.req("/api/orgs/1/integracao", { metodo: "POST", quem: "admin", corpo: { engine_url: "https://engine.test", token: TOKEN_ENGINE } });
  p.engine.agora = Date.now() - 60000; // o banco grava a hora real nas mensagens: o relógio do motor acompanha
  p.engine.llmCliente = () => ({ resposta: "Certo!", intencao: "NOVO_PEDIDO", quer_orcamento_ou_atendimento: true, pronto_para_profissional: false, fatos: { servico: "chaveiro", problema: "troca de fechadura", categoria: "CHAVEIRO" }, categoria_confianca: "ALTA" });
  await p.engine.cliente("5521911112222", "Preciso trocar a fechadura", { nome: "Marta" });
  await p.engine.cliente("5521964545279", "Bom dia"); // profissional (chaveiro): não conta como cliente
  const hoje = new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);
  const r = (await p.req(`/api/orgs/1/relatorio?de=2026-10-01&ate=${hoje}`, { quem: "admin" })).dados;
  assert.ok(r.fontes.includes("ia"), JSON.stringify(r.fontes));
  assert.equal(r.totais.clientes, 1);
  assert.equal(r.conversas[0].nome, "Marta");
  assert.match(r.conversas[0].buscas[0], /^Chaveiro: troca de fechadura/);
  assert.equal(r.categorias[0].categoria, "Chaveiro");
});

test("Relatórios — chatbot: separa quem só mandou mensagem de quem gerou aviso no Telegram (registro exato do grupo)", async () => {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const nova = await p.req("/api/admin/organizacoes", { metodo: "POST", quem: "admin", corpo: { nome: "Shopping Teste", segmento: "Shopping" } });
  const org = nova.dados.id;
  await p.req(`/api/orgs/${org}/zap/stats`, { quem: "admin" });
  const db = p.env.DB, exec = (sql, ...a) => db.prepare(sql).bind(...a).run(), ms = s => Date.parse(s);
  await exec("INSERT INTO plt_zap_contas(org_id,phone_number_id,config,modo,ativo,atualizado_ms) VALUES(?,'555000222','{}','BOTOES',1,?)", org, ms("2026-10-01T12:00:00Z"));
  const lojas = (await exec("INSERT INTO plt_zap_itens(org_id,pai_id,tipo,titulo,ordem,ativo,extra) VALUES(?,0,'LISTA','Celular',1,1,'{}') RETURNING id", org)).results?.[0]?.id
    || db.q("SELECT id FROM plt_zap_itens WHERE org_id=? AND titulo='Celular'", org)[0].id;
  await exec("INSERT INTO plt_zap_itens(org_id,pai_id,tipo,titulo,ordem,ativo,extra) VALUES(?,0,'RESPOSTA','Endereço',2,1,'{\"lead\":false}')", org);
  const endereco = db.q("SELECT id FROM plt_zap_itens WHERE org_id=? AND titulo='Endereço'", org)[0].id;
  const msg = (tel, q) => exec("INSERT INTO plt_zap_msgs(org_id,telefone,direcao,origem,texto,criado_ms) VALUES(?,?,'E','CLIENTE','x',?)", org, tel, ms(q));
  const busca = (tel, item, cam, q) => exec("INSERT INTO plt_zap_buscas(org_id,telefone,item_id,tipo,titulo,caminho,via,resultados,criado_ms) VALUES(?,?,?,?,?,?,'BOTAO',1,?)", org, tel, item, item === endereco ? "RESPOSTA" : "LISTA", cam, cam, ms(q));
  // Domingo 25/10: 4 pessoas mandaram mensagem; 3 geraram aviso.
  for (const t of ["5521900000001", "5521900000002", "5521900000003", "5521900000004", "5521900000005"]) await msg(t, "2026-10-25T14:00:00Z");
  await busca("5521900000001", lojas, "Celular", "2026-10-25T14:01:00Z");
  await busca("5521900000001", lojas, "Celular", "2026-10-25T14:20:00Z"); // repetida em 1 h: não avisa de novo
  await busca("5521900000002", lojas, "Celular", "2026-10-25T15:00:00Z");
  await busca("5521900000003", lojas, "Celular", "2026-10-25T16:00:00Z");
  await busca("5521900000004", endereco, "Endereço", "2026-10-25T17:00:00Z"); // opção sem aviso
  // 5521900000005 só mandou "oi"
  // O que de fato foi para o grupo: 1 aviso para cada um dos 3, e o cliente 1 também pediu atendente (2º aviso).
  for (const [i, tel, q] of [[1, "5521900000001", "2026-10-25T14:01:00Z"], [2, "5521900000002", "2026-10-25T15:00:00Z"], [3, "5521900000003", "2026-10-25T16:00:00Z"], [4, "5521900000001", "2026-10-25T14:30:00Z"]])
    await exec("INSERT INTO plt_zap_tg(chat_id,message_id,org_id,telefone,criado_ms) VALUES('-100',?,?,?,?)", i, org, tel, ms(q));
  const r = (await p.req(`/api/orgs/${org}/relatorio?de=2026-10-25&ate=2026-10-25`, { quem: "admin" })).dados;
  assert.equal(r.totais.clientes, 5, "5 números mandaram mensagem");
  assert.equal(r.totais.escolheram, 4, "4 escolheram alguma opção");
  assert.equal(r.totais.avisados, 3, "3 clientes geraram aviso no Telegram — igual ao Telegram");
  assert.equal(r.totais.avisos, 4, "4 avisos no grupo — o mesmo número do Telegram (1 cliente pode gerar vários)");
  assert.equal(r.por_dia[0].avisos, 4);
  assert.equal(r.por_dia[0].avisados, 3);
  const so = r.conversas.find(c => c.telefone === "5521900000005");
  assert.deepEqual([so.buscas.length, so.avisos], [0, 0]);
});

test("Login: aceita o próprio site com www ou atrás do proxy (http/https), recusa outro site", async () => {
  const p = await criarPlataforma();
  for (const origin of ["https://www.plataforma.test", "http://plataforma.test"]) {
    const r = await p.req("/api/entrar", { metodo: "POST", corpo: { email: ADMIN, senha: SENHA_ADMIN }, cabecalhos: { origin } });
    assert.equal(r.status, 200, origin + " " + JSON.stringify(r.dados));
  }
  for (const origin of ["https://malicioso.test", "https://plataforma.test.malicioso.test"]) {
    const r = await p.req("/api/entrar", { metodo: "POST", corpo: { email: ADMIN, senha: SENHA_ADMIN }, cabecalhos: { origin } });
    assert.equal(r.status, 403, origin);
  }
});

test("Contas conectadas — ao conectar a Meta e o Google, a DENIA puxa a logo e preenche só o que está vazio", async () => {
  const p = await criarPlataforma({ META_APP_ID: "123456", META_APP_SECRET: "segredo-do-app", GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "segredo-google", OPENAI_API_KEY: "sk-teste" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const marca = (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Clínica Sol", cidade: "Niterói (escrito à mão)" } })).dados.id;
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
  p.web = { "https://img.test/ig.png": png };
  p.openai = () => ({ output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ tom: "Acolhedor e direto", publico: "Famílias de Niterói", diferenciais: "Atendimento no mesmo dia" }) }] }] });
  // Meta
  const ida = await p.req(`/api/orgs/1/mk/meta/conectar?marca=${marca}`, { quem: "admin" });
  const state = new URL(ida.r.headers.get("location")).searchParams.get("state");
  p.meta = (url) => {
    if (url.includes("oauth/access_token")) return { access_token: "longo" };
    if (url.includes("me/accounts")) return { data: [{ id: "PAG1", name: "Clínica Sol Niterói", access_token: "token-da-pagina", instagram_business_account: { id: "IG1", username: "clinicasol" } }] };
    if (url.includes("/PAG1?")) return { category: "Clínica odontológica", website: "https://clinicasol.test", phone: "+55 21 3333-4444", link: "https://facebook.com/clinicasol", location: { city: "Niterói", state: "RJ" }, about: "Clínica de odontologia com atendimento no mesmo dia para toda a família." };
    if (url.includes("/IG1?")) return { profile_picture_url: "https://img.test/ig.png", biography: "Sorrisos que mudam vidas", username: "clinicasol" };
    return { error: { message: "inesperado " + url } };
  };
  const nonce = (await (await p.req(`/api/meta/retorno?code=abc&state=${encodeURIComponent(state)}`)).r.text()).match(/\/app#\/marcas\/meta-([A-Za-z0-9_-]+)/)[1];
  const esc = await p.req("/api/orgs/1/mk/meta/escolher", { metodo: "POST", quem: "admin", corpo: { n: nonce, pagina_id: "PAG1" } });
  assert.ok(esc.dados.preenchidos.includes("logo"), JSON.stringify(esc.dados));
  let m = p.env.DB.q("SELECT * FROM plt_mk_marcas WHERE id=?", marca)[0];
  assert.equal(m.cidade, "Niterói (escrito à mão)", "não troca o que a pessoa escreveu");
  assert.deepEqual([m.segmento, m.site, m.whatsapp, m.facebook, m.instagram, m.tom, m.publico], ["Clínica odontológica", "https://clinicasol.test", "+55 21 3333-4444", "https://facebook.com/clinicasol", "clinicasol", "Acolhedor e direto", "Famílias de Niterói"]);
  assert.ok(m.logo_midia_id, "logo puxada do Instagram");
  assert.equal(p.env.DB.q("SELECT mime FROM plt_mk_midias WHERE id=?", m.logo_midia_id)[0].mime, "image/png");
  // Google: a logo já existe (não troca); horários vêm do perfil.
  const idaG = await p.req(`/api/orgs/1/mk/google/conectar?marca=${marca}`, { quem: "admin" });
  const stateG = new URL(idaG.r.headers.get("location")).searchParams.get("state");
  p.google = (url) => {
    if (url.startsWith("https://oauth2.googleapis.com/token")) return { access_token: "ya29.a", refresh_token: "1//permanente", expires_in: 3599 };
    if (url.includes("/v1/accounts?")) return { accounts: [{ name: "accounts/111" }] };
    if (url.includes("/accounts/111/locations?")) return { locations: [{ name: "locations/222", title: "Clínica Sol" }] };
    if (url.includes("/locations/222?readMask=")) return { title: "Clínica Sol", regularHours: { periods: [{ openDay: "MONDAY", openTime: { hours: 9 }, closeTime: { hours: 18 } }] }, metadata: { mapsUri: "https://maps.google.com/?cid=1" } };
    if (url.includes("/media?")) return { mediaItems: [{ googleUrl: "https://img.test/google.png", locationAssociation: { category: "LOGO" } }] };
    if (url.includes("/reviews?")) return { reviews: [] };
    return { error: { code: 404, message: "inesperado " + url } };
  };
  const nG = (await (await p.req(`/api/google/retorno?code=abc&state=${encodeURIComponent(stateG)}`)).r.text()).match(/\/app#\/marcas\/google-([A-Za-z0-9_-]+)/)[1];
  const escG = await p.req("/api/orgs/1/mk/google/escolher", { metodo: "POST", quem: "admin", corpo: { n: nG, local_id: "locations/222" } });
  assert.deepEqual(escG.dados.preenchidos, ["horarios"], JSON.stringify(escG.dados));
  m = p.env.DB.q("SELECT * FROM plt_mk_marcas WHERE id=?", marca)[0];
  assert.equal(m.horarios, "seg 09:00-18:00");
  assert.equal(p.env.DB.q("SELECT COUNT(*) n FROM plt_mk_midias")[0].n, 1, "a logo do Instagram fica");
});

test("Base de clientes: a DENIA cadastra sozinha quem conversou (nome, número, o que buscou e quando), sem profissionais", async () => {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  await p.req("/api/orgs/1/integracao", { metodo: "POST", quem: "admin", corpo: { engine_url: "https://engine.test", token: TOKEN_ENGINE } });
  p.engine.agora = Date.now() - 60000;
  p.engine.llmCliente = () => ({ resposta: "Certo!", intencao: "NOVO_PEDIDO", quer_orcamento_ou_atendimento: true, pronto_para_profissional: false, fatos: { servico: "chaveiro", problema: "troca de fechadura", categoria: "CHAVEIRO", bairro: "Tijuca" }, categoria_confianca: "ALTA" });
  await p.engine.cliente("5521911112222", "Preciso trocar a fechadura", { nome: "Marta" });
  await p.engine.cliente("5521964545279", "Bom dia"); // profissional
  const r = await p.req("/api/orgs/1/engine/clients", { quem: "admin" });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  const cs = r.dados.clientes;
  assert.equal(cs.length, 1, JSON.stringify(cs));
  assert.equal(cs[0].nome, "Marta"); assert.equal(cs[0].telefone, "5521911112222");
  assert.match(cs[0].ultimo_pedido, /^Chaveiro: troca de fechadura/);
  assert.equal(cs[0].pedidos, 1); assert.equal(cs[0].servicos_feitos, 0); assert.equal(cs[0].bairro, "Tijuca");
  assert.ok(cs[0].ultimo_pedido_ms && cs[0].primeiro_contato_ms);
});

test("Treinar IA: versões anteriores e Restaurar trazem de volta o treinamento apagado; jeito de falar vai para a IA", async () => {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  await p.req("/api/orgs/1/integracao", { metodo: "POST", quem: "admin", corpo: { engine_url: "https://engine.test", token: TOKEN_ENGINE } });
  const salvar = corpo => p.req("/api/orgs/1/engine/training", { metodo: "POST", quem: "admin", corpo });
  const v1 = await salvar({ treinamento: { servicos: "Chaveiro, eletricista e encanador.", jeito: "Personalidade: Acolhedora. Emojis: Nunca." } });
  assert.equal(v1.status, 200, JSON.stringify(v1.dados));
  assert.equal((await salvar({ treinamento: { servicos: "" } })).status, 409, "apagar pede confirmação");
  await salvar({ treinamento: { servicos: "" }, confirmar_vazio: true });
  const vs = (await p.req("/api/orgs/1/engine/training/versions", { quem: "admin" })).dados.versoes;
  const comConteudo = vs.find(v => v.campos.includes("servicos"));
  assert.ok(comConteudo, JSON.stringify(vs));
  const r = await p.req("/api/orgs/1/engine/training/restore", { metodo: "POST", quem: "admin", corpo: { versao: comConteudo.versao } });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  const t = (await p.req("/api/orgs/1/engine/training", { quem: "admin" })).dados;
  assert.equal(t.dados.servicos, "Chaveiro, eletricista e encanador.");
  assert.match(t.autor, /restaurou a versão/);
  // O jeito de falar entra na instrução da IA.
  let entrada = "";
  p.engine.agora = Date.now() - 60000;
  p.engine.llmCliente = (e) => { entrada = e; return { resposta: "Oi!", intencao: "CONVERSA", fatos: {} }; };
  await p.engine.cliente("5521911113333", "Oi");
  assert.match(entrada, /JEITO DE FALAR[^\n]*:\nPersonalidade: Acolhedora\. Emojis: Nunca\./);
});

test("Conectar conta nova: vários perfis do Google de uma vez viram perfis, com o nome certo; palavra-chave tem a posição medida sozinha", async () => {
  const p = await criarPlataforma({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "segredo-google", GOOGLE_PLACES_API_KEY: "chave-places" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const marca = (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Central de Atendimento" } })).dados.id;
  const ida = await p.req(`/api/orgs/1/mk/google/conectar?marca=${marca}`, { quem: "admin" });
  const state = new URL(ida.r.headers.get("location")).searchParams.get("state");
  p.google = (url, metodo, corpo) => {
    if (url.startsWith("https://oauth2.googleapis.com/token")) return { access_token: "ya29.a", refresh_token: "1//permanente", expires_in: 3599 };
    if (url.includes("/v1/accounts?")) return { accounts: [{ name: "accounts/111" }] };
    if (url.includes("/accounts/111/locations?")) return { locations: [{ name: "locations/1", title: "Reforma Tudo RT" }, { name: "locations/2", title: "Chaveiro Tijuca" }, { name: "locations/3", title: "Outro" }] };
    if (url.includes("/reviews?")) return { reviews: [] };
    if (url.startsWith("https://places.googleapis.com/")) return { places: [{ id: "a", displayName: { text: "Pedreiro Bom" } }, { id: "b", displayName: { text: "Reforma Tudo RT" } }] };
    return { error: { code: 404, message: "inesperado " + url } };
  };
  const nonce = (await (await p.req(`/api/google/retorno?code=abc&state=${encodeURIComponent(state)}`)).r.text()).match(/\/app#\/marcas\/google-([A-Za-z0-9_-]+)/)[1];
  const esc = await p.req("/api/orgs/1/mk/google/escolher", { metodo: "POST", quem: "admin", corpo: { n: nonce, local_ids: ["locations/1", "locations/2"], renomear: true } });
  assert.equal(esc.status, 200, JSON.stringify(esc.dados));
  assert.deepEqual(esc.dados.conectados.map(c => c.perfil), ["Reforma Tudo RT", "Chaveiro Tijuca"]);
  const nomes = p.env.DB.q("SELECT m.nome, g.local_titulo FROM plt_mk_marcas m JOIN plt_mk_google g ON g.marca_id=m.id ORDER BY m.id").map(x => `${x.nome}=${x.local_titulo}`);
  assert.deepEqual(nomes, ["Reforma Tudo RT=Reforma Tudo RT", "Chaveiro Tijuca=Chaveiro Tijuca"], "o perfil novo ganhou o nome do perfil do Google");
  // Conectar de novo com "selecionar todos": os que já estão na DENIA aparecem marcados como tal e não são duplicados.
  const ida2 = await p.req(`/api/orgs/1/mk/google/conectar?marca=${marca}`, { quem: "admin" });
  const state2 = new URL(ida2.r.headers.get("location")).searchParams.get("state");
  const nonce2 = (await (await p.req(`/api/google/retorno?code=abc&state=${encodeURIComponent(state2)}`)).r.text()).match(/\/app#\/marcas\/google-([A-Za-z0-9_-]+)/)[1];
  const loc = (await p.req(`/api/orgs/1/mk/google/locais?n=${nonce2}`, { quem: "admin" })).dados.locais;
  assert.deepEqual(loc.map(x => Boolean(x.conectado_em)), [true, true, false]);
  const tudo = await p.req("/api/orgs/1/mk/google/escolher", { metodo: "POST", quem: "admin", corpo: { n: nonce2, local_ids: loc.map(x => x.id) } });
  assert.equal(tudo.status, 200);
  assert.equal(p.env.DB.q("SELECT COUNT(*) n FROM plt_mk_google")[0].n, 3, "3 perfis, sem duplicar os 2 que já estavam");
  assert.equal(p.env.DB.q("SELECT COUNT(*) n FROM plt_mk_marcas")[0].n, 3);
  // Palavra-chave: ao adicionar, já mede (2º lugar).
  const add = await p.req("/api/orgs/1/mk/palavras", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, palavra: "pedreiro", cidade: "Rio de Janeiro" } });
  assert.equal(add.dados.medicao.posicao, 2, JSON.stringify(add.dados));
  const busca = p.googleChamadas.filter(c => c.url.startsWith("https://places.googleapis.com/")).pop();
  assert.equal(busca.corpo.textQuery, "pedreiro Rio de Janeiro");
  const l = (await p.req(`/api/orgs/1/mk/palavras?marca=${marca}`, { quem: "admin" })).dados;
  assert.equal(l.medicao_automatica, true);
  assert.equal(l.palavras[0].posicoes[0].posicao, 2);
  // Fora dos 20 primeiros: 0.
  p.google = (url) => url.startsWith("https://places.googleapis.com/") ? { places: [{ id: "a", displayName: { text: "Outro" } }] } : url.startsWith("https://oauth2") ? { access_token: "x", expires_in: 3599 } : { error: { code: 404, message: "x" } };
  const med = await p.req(`/api/orgs/1/mk/palavras/${add.dados.id}/medir`, { metodo: "POST", quem: "admin", corpo: {} });
  assert.equal(med.dados.posicao, 0);
});

test("Equipe: sem e-mail configurado a tela avisa, e quem já tinha conta pode receber senha temporária", async () => {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const l = (await p.req("/api/orgs/1/membros", { quem: "admin" })).dados;
  assert.equal(l.email.ok, false); assert.match(l.email.motivo, /RESEND_API_KEY/);
  const a = (await p.req("/api/orgs/1/membros", { metodo: "POST", quem: "admin", corpo: { nome: "Teste", email: "teste.auditoria@exemplo.test", papel: "ADMIN" } })).dados;
  assert.ok(a.senha_temporaria, "conta nova: senha temporária na tela");
  assert.equal(a.ja_tinha_conta, false);
});

test("Google: editar o perfil pela DENIA (descrição, telefone, site, horários, feriados), regras do Google e visão geral de todos os perfis", async () => {
  const p = await criarPlataforma({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "segredo-google" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const marca = (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Reforma Tudo RT" } })).dados.id;
  const ida = await p.req(`/api/orgs/1/mk/google/conectar?marca=${marca}`, { quem: "admin" });
  const state = new URL(ida.r.headers.get("location")).searchParams.get("state");
  let patch = null;
  p.google = (url, metodo, corpo) => {
    if (url.startsWith("https://oauth2.googleapis.com/token")) return { access_token: "ya29.a", refresh_token: "1//p", expires_in: 3599 };
    if (url.includes("/v1/accounts?")) return { accounts: [{ name: "accounts/111" }] };
    if (url.includes("/accounts/111/locations?")) return { locations: [{ name: "locations/1", title: "Reforma Tudo RT" }] };
    if (url.includes("/reviews?")) return { reviews: [{ reviewId: "r1", reviewer: { displayName: "Ana" }, starRating: "FIVE", comment: "Ótimo", createTime: "2026-10-20T10:00:00Z" }], totalReviewCount: 1, averageRating: 5 };
    if (metodo === "PATCH" && url.includes("/locations/1?updateMask=")) { patch = { url, corpo }; return { name: "locations/1" }; }
    if (url.includes("/locations/1?readMask=")) return { title: "Reforma Tudo RT", profile: { description: "Antiga" }, phoneNumbers: { primaryPhone: "(21) 3333-4444" }, metadata: { newReviewUri: "https://g.page/r/abc/review", mapsUri: "https://maps.google.com/?cid=1" }, regularHours: { periods: [] }, specialHours: { specialHourPeriods: [] } };
    return { error: { code: 404, message: "inesperado " + url } };
  };
  const nonce = (await (await p.req(`/api/google/retorno?code=abc&state=${encodeURIComponent(state)}`)).r.text()).match(/\/app#\/marcas\/google-([A-Za-z0-9_-]+)/)[1];
  await p.req("/api/orgs/1/mk/google/escolher", { metodo: "POST", quem: "admin", corpo: { n: nonce, local_id: "locations/1" } });
  const perfil = (await p.req(`/api/orgs/1/mk/google/perfil?marca=${marca}`, { quem: "admin" })).dados;
  assert.equal(perfil.perfil.avaliar, "https://g.page/r/abc/review", "link para pedir avaliação");
  assert.ok(perfil.proximos_feriados.length >= 1);
  const salvar = corpo => p.req("/api/orgs/1/mk/google/perfil", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, ...corpo } });
  assert.equal((await salvar({ descricao: "Veja www.site.com" })).status, 400, "sem link");
  assert.equal((await salvar({ descricao: "Ligue 21 99999-8888" })).status, 400, "sem telefone");
  assert.equal((await salvar({ descricao: "x".repeat(751) })).status, 400, "até 750");
  const ok = await salvar({ descricao: "Reformas e reparos na Tijuca.", horarios: [{ dia: "MONDAY", abre: "08:00", fecha: "18:00" }], feriados: [{ data: "2026-11-02", fechado: true }, { data: "2026-11-15", abre: "09:00", fecha: "13:00" }] });
  assert.equal(ok.status, 200, JSON.stringify(ok.dados));
  assert.match(decodeURIComponent(patch.url), /updateMask=profile\.description,regularHours,specialHours/);
  assert.equal(patch.corpo.profile.description, "Reformas e reparos na Tijuca.");
  assert.deepEqual(patch.corpo.regularHours.periods[0], { openDay: "MONDAY", openTime: { hours: 8, minutes: 0 }, closeDay: "MONDAY", closeTime: { hours: 18, minutes: 0 } });
  assert.deepEqual(patch.corpo.specialHours.specialHourPeriods[0], { startDate: { year: 2026, month: 11, day: 2 }, closed: true });
  const v = (await p.req("/api/orgs/1/mk/google/visao", { quem: "admin" })).dados.perfis;
  assert.equal(v.length, 1); assert.equal(v[0].sem_resposta, 1, "a avaliação da Ana está sem resposta");
});

test("Google: serviços e fotos pelo perfil (foto vai por link assinado; serviços do catálogo são mantidos)", async () => {
  const p = await criarPlataforma({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "segredo-google" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const marca = (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Reforma Tudo RT" } })).dados.id;
  const ida = await p.req(`/api/orgs/1/mk/google/conectar?marca=${marca}`, { quem: "admin" });
  const state = new URL(ida.r.headers.get("location")).searchParams.get("state");
  let patch = null, foto = null;
  p.google = (url, metodo, corpo) => {
    if (url.startsWith("https://oauth2.googleapis.com/token")) return { access_token: "ya29.a", refresh_token: "1//p", expires_in: 3599 };
    if (url.includes("/v1/accounts?")) return { accounts: [{ name: "accounts/111" }] };
    if (url.includes("/accounts/111/locations?")) return { locations: [{ name: "locations/1", title: "Reforma Tudo RT" }] };
    if (url.includes("/reviews?")) return { reviews: [] };
    if (metodo === "POST" && url.endsWith("/accounts/111/locations/1/media")) { foto = corpo; return { name: "accounts/111/locations/1/media/9" }; }
    if (metodo === "PATCH") { patch = corpo; return {}; }
    if (url.includes("readMask=categories,serviceItems")) return { categories: { primaryCategory: { name: "categories/gcid:contractor" } }, serviceItems: [{ structuredServiceItem: { serviceTypeId: "job_type_id:pintura" } }, { freeFormServiceItem: { label: { displayName: "Velho" } } }] };
    return { error: { code: 404, message: "inesperado " + url } };
  };
  const nonce = (await (await p.req(`/api/google/retorno?code=abc&state=${encodeURIComponent(state)}`)).r.text()).match(/\/app#\/marcas\/google-([A-Za-z0-9_-]+)/)[1];
  await p.req("/api/orgs/1/mk/google/escolher", { metodo: "POST", quem: "admin", corpo: { n: nonce, local_id: "locations/1" } });
  const s = await p.req("/api/orgs/1/mk/google/perfil", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, servicos: [{ nome: "Troca de piso", descricao: "Porcelanato e vinílico" }] } });
  assert.equal(s.status, 200, JSON.stringify(s.dados));
  assert.deepEqual(patch.serviceItems, [{ structuredServiceItem: { serviceTypeId: "job_type_id:pintura" } }, { freeFormServiceItem: { category: "categories/gcid:contractor", label: { displayName: "Troca de piso", description: "Porcelanato e vinílico", languageCode: "pt-BR" } } }]);
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20000, 7)]).toString("base64");
  const f = await p.req("/api/orgs/1/mk/google/foto", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, categoria: "EXTERIOR", dados: jpg } });
  assert.equal(f.status, 200, JSON.stringify(f.dados));
  assert.equal(foto.locationAssociation.category, "EXTERIOR");
  assert.match(foto.sourceUrl, /^https:\/\/plataforma\.test\/m\/\d+-[\w-]{32}\/[a-z0-9-]+\.jpg$/, "o endereço termina com o nome pensado para busca");
  const pub = await p.req(new URL(foto.sourceUrl).pathname);
  assert.equal(pub.status, 200, "o Google consegue baixar a foto pelo link assinado");
  assert.equal((await p.req("/api/orgs/1/mk/google/foto", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, dados: "aGVsbG8=" } })).status, 400, "só JPG/PNG");
});

test("Google: atributos, botões de agendar/pedir e apagar foto, como no painel do Google", async () => {
  const p = await criarPlataforma({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "segredo-google" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const marca = (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Reforma Tudo RT" } })).dados.id;
  const ida = await p.req(`/api/orgs/1/mk/google/conectar?marca=${marca}`, { quem: "admin" });
  const state = new URL(ida.r.headers.get("location")).searchParams.get("state");
  const feitas = [];
  p.google = (url, metodo, corpo) => {
    if (url.startsWith("https://oauth2.googleapis.com/token")) return { access_token: "ya29.a", refresh_token: "1//p", expires_in: 3599 };
    if (url.includes("/v1/accounts?")) return { accounts: [{ name: "accounts/111" }] };
    if (url.includes("/accounts/111/locations?")) return { locations: [{ name: "locations/1", title: "Reforma Tudo RT" }] };
    if (url.includes("/reviews?")) return { reviews: [] };
    if (metodo !== "GET") feitas.push({ url, metodo, corpo });
    if (url.includes("/v1/attributes?parent=")) return { attributeMetadata: [
      { parent: "attributes/has_wheelchair_accessible_entrance", valueType: "BOOL", displayName: "Entrada acessível", groupDisplayName: "Acessibilidade" },
      { parent: "attributes/pay_mobile_nfc", valueType: "BOOL", displayName: "Pagamento por celular", groupDisplayName: "Pagamentos" },
      { parent: "attributes/url_appointment", valueType: "URL", displayName: "Link de agendamento", groupDisplayName: "Links" },
      { parent: "attributes/velho", valueType: "BOOL", displayName: "Velho", deprecated: true }] };
    if (url.endsWith("/locations/1/attributes")) return { name: "locations/1/attributes", attributes: [{ name: "attributes/has_wheelchair_accessible_entrance", valueType: "BOOL", values: [true] }] };
    if (metodo === "PATCH" && url.includes("/locations/1/attributes?attributeMask=")) return { name: "locations/1/attributes" };
    if (url.includes("/placeActionLinks?pageSize")) return { placeActionLinks: [{ name: "locations/1/placeActionLinks/a1", uri: "https://agenda.exemplo.com", placeActionType: "APPOINTMENT", isEditable: true }] };
    if (url.includes("/placeActionTypeMetadata?")) return { placeActionTypeMetadata: [{ placeActionType: "APPOINTMENT", displayName: "Agendar" }, { placeActionType: "SHOP_ONLINE", displayName: "Comprar" }] };
    if (metodo === "POST" && url.endsWith("/locations/1/placeActionLinks")) return { name: "locations/1/placeActionLinks/a2" };
    if (metodo === "DELETE") return {};
    return { error: { code: 404, message: "inesperado " + url } };
  };
  const nonce = (await (await p.req(`/api/google/retorno?code=abc&state=${encodeURIComponent(state)}`)).r.text()).match(/\/app#\/marcas\/google-([A-Za-z0-9_-]+)/)[1];
  await p.req("/api/orgs/1/mk/google/escolher", { metodo: "POST", quem: "admin", corpo: { n: nonce, local_id: "locations/1" } });
  // Atributos: lista só os válidos, com o valor atual.
  const at = (await p.req(`/api/orgs/1/mk/google/atributos?marca=${marca}`, { quem: "admin" })).dados.atributos;
  assert.equal(at.length, 3, "o atributo descontinuado não aparece");
  assert.equal(at.find(a => a.nome.endsWith("wheelchair_accessible_entrance")).valor, true);
  const sa = await p.req("/api/orgs/1/mk/google/atributos", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, atributos: [{ nome: "attributes/pay_mobile_nfc", tipo: "BOOL", valor: true }, { nome: "attributes/url_appointment", tipo: "URL", valor: "https://agenda.exemplo.com" }] } });
  assert.equal(sa.status, 200, JSON.stringify(sa.dados));
  const pa = feitas.find(x => x.metodo === "PATCH");
  assert.match(decodeURIComponent(pa.url), /attributeMask=attributes\/pay_mobile_nfc,attributes\/url_appointment/);
  assert.deepEqual(pa.corpo.attributes[0], { name: "attributes/pay_mobile_nfc", valueType: "BOOL", values: [true] });
  assert.deepEqual(pa.corpo.attributes[1].uriValues, [{ uri: "https://agenda.exemplo.com" }]);
  assert.equal((await p.req("/api/orgs/1/mk/google/atributos", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, atributos: [{ nome: "attributes/url_appointment", tipo: "URL", valor: "javascript:alert(1)" }] } })).status, 400, "só links https");
  assert.equal((await p.req("/api/orgs/1/mk/google/atributos", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, atributos: [{ nome: "../../accounts", tipo: "BOOL", valor: true }] } })).status, 400, "nome de atributo inválido é recusado");
  // Botões de ação.
  const li = (await p.req(`/api/orgs/1/mk/google/links?marca=${marca}`, { quem: "admin" })).dados;
  assert.equal(li.links[0].tipo, "APPOINTMENT"); assert.equal(li.tipos.length, 2);
  const nl = await p.req("/api/orgs/1/mk/google/links", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, tipo: "SHOP_ONLINE", url: "https://loja.exemplo.com" } });
  assert.equal(nl.status, 200, JSON.stringify(nl.dados));
  assert.equal(feitas.find(x => x.metodo === "POST" && x.url.endsWith("/placeActionLinks")).corpo.placeActionType, "SHOP_ONLINE");
  assert.equal((await p.req("/api/orgs/1/mk/google/links", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, excluir: "locations/999/placeActionLinks/x" } })).status, 400, "não apaga botão de outro perfil");
  assert.equal((await p.req("/api/orgs/1/mk/google/links", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, excluir: "locations/1/placeActionLinks/a1" } })).status, 200);
  // Fotos: só apaga as deste perfil.
  assert.equal((await p.req("/api/orgs/1/mk/google/foto/excluir", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, id: "accounts/222/locations/5/media/1" } })).status, 400);
  const ap = await p.req("/api/orgs/1/mk/google/foto/excluir", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, id: "accounts/111/locations/1/media/9" } });
  assert.equal(ap.status, 200, JSON.stringify(ap.dados));
  assert.ok(feitas.some(x => x.metodo === "DELETE" && x.url.endsWith("/v4/accounts/111/locations/1/media/9")));
});

test("Instagram: 'O que funciona' e checagem do perfil calculados com os números reais das publicações", async () => {
  const p = await criarPlataforma({ META_APP_ID: "123456", META_APP_SECRET: "segredo-do-app" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const marca = (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Reforma Tudo RT", cidade: "Rio de Janeiro" } })).dados.id;
  const ida = await p.req(`/api/orgs/1/mk/meta/conectar?marca=${marca}`, { quem: "admin" });
  const state = new URL(ida.r.headers.get("location")).searchParams.get("state");
  const agora = Date.now(), dia = 86400000;
  // 8 posts: 4 reels com alcance alto, 4 fotos com alcance baixo; #reforma só nos reels.
  const posts = Array.from({ length: 8 }, (_, i) => ({ id: "M" + i, caption: i % 2 ? "Antes e depois #reforma #rj" : "Foto do dia #rj", media_type: i % 2 ? "VIDEO" : "IMAGE", media_product_type: i % 2 ? "REELS" : "FEED", timestamp: new Date(agora - (i + 1) * 2 * dia).toISOString(), like_count: 10, comments_count: 1, permalink: "https://instagram.com/p/" + i }));
  p.meta = (url) => {
    if (url.includes("oauth/access_token")) return { access_token: "longo" };
    if (url.includes("me/accounts")) return { data: [{ id: "PAG1", name: "Reforma Tudo RT", access_token: "tok", instagram_business_account: { id: "IG1", username: "reformatudort" } }] };
    if (/\/IG1\/media\?/.test(url) && url.includes("comments.limit")) return { data: [{ id: "M1", caption: "x", comments: { data: [{ id: "c1", text: "Quanto custa?", username: "ana", timestamp: new Date().toISOString(), replies: { data: [] } }] } }] };
    if (/\/IG1\/media\?/.test(url)) return { data: posts };
    const mi = url.match(/\/(M\d)\/insights/);
    if (mi) { const n = Number(mi[1].slice(1)); return { data: [{ name: "reach", values: [{ value: n % 2 ? 1000 : 300 }] }, { name: "total_interactions", values: [{ value: n % 2 ? 60 : 9 }] }] }; }
    if (url.includes("ig_hashtag_search")) return { data: [{ id: "H1" }] };
    if (url.includes("/H1/top_media")) return { data: [{ id: "T1", caption: "Obra pronta #reforma #pintura", media_type: "VIDEO", media_product_type: "REELS", like_count: 200, comments_count: 20, permalink: "https://instagram.com/p/t1", timestamp: new Date().toISOString() }] };
    if (url.includes("/H1/recent_media")) return { data: [{ id: "R1", caption: "#reforma #pintura #rj", media_type: "IMAGE", like_count: 10, comments_count: 0, permalink: "https://instagram.com/p/r1", timestamp: new Date().toISOString() }] };
    if (/\/IG1\?/.test(url)) return { id: "IG1", username: "reformatudort", biography: "Reformas e reparos. Peça seu orçamento pelo WhatsApp", website: "https://wa.me/5521999999999", followers_count: 900, profile_picture_url: "https://x/y.jpg" };
    return { data: [] };
  };
  const nonce = (await (await p.req(`/api/meta/retorno?code=abc&state=${encodeURIComponent(state)}`)).r.text()).match(/\/app#\/marcas\/meta-([A-Za-z0-9_-]+)/)[1];
  await p.req("/api/orgs/1/mk/meta/escolher", { metodo: "POST", quem: "admin", corpo: { n: nonce, pagina_id: "PAG1" } });
  const r = await p.req(`/api/orgs/1/mk/social/analise?marca=${marca}&canal=instagram`, { quem: "admin" });
  assert.equal(r.status, 200, JSON.stringify(r.dados).slice(0, 400));
  const a = r.dados.analise, c = r.dados.checagem;
  assert.equal(a.medida, "alcance");
  assert.equal(a.formatos[0].nome, "REELS"); assert.equal(a.formatos[0].media, 1000);
  assert.ok(a.dicas.some(t => /Reels alcançam 3,3x mais que fotos/.test(t)), a.dicas.join(" | "));
  assert.equal(a.hashtags[0].hashtag, "#reforma"); assert.ok(a.hashtags[0].vs_geral > 0);
  const item = k => c.itens.find(i => i.chave === k);
  assert.equal(item("onde").ok, "falta", "a bio não cita o Rio de Janeiro");
  assert.equal(item("chamada").ok, "ok");
  assert.equal(item("video").ok, "ok", "metade são reels");
  assert.equal(item("respostas").ok, "falta", "o comentário da Ana está sem resposta");
  // Números de cada publicação (para os gráficos por post).
  assert.equal(r.dados.posts.length, 8); assert.equal(r.dados.posts.find(x => x.id === "M1").alcance, 1000);
  // Pesquisa de hashtags: engajamento, posts do dia e hashtags que andam junto.
  const hs = (await p.req(`/api/orgs/1/mk/social/hashtag?marca=${marca}&canal=instagram&nome=%23Reforma`, { quem: "admin" })).dados;
  assert.equal(hs.hashtag, "#reforma"); assert.equal(hs.engajamento_top, 220); assert.equal(hs.posts_ultimas_24h, 1);
  assert.equal(hs.relacionadas[0].hashtag, "#pintura"); assert.equal(hs.relacionadas[0].vezes, 2);
  // Segunda leitura vem do cache (não gasta a cota da Meta).
  const antes = (p.metaChamadas || []).length;
  const r2 = await p.req(`/api/orgs/1/mk/social/analise?marca=${marca}&canal=instagram`, { quem: "admin" });
  assert.equal(r2.dados.do_cache, true); assert.equal((p.metaChamadas || []).length, antes);
});

test("Relatório geral de marketing: Google de todos os perfis no período, com planilha", async () => {
  const p = await criarPlataforma({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "segredo-google" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const marca = (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Reforma Tudo RT" } })).dados.id;
  await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Sem contas" } });
  const ida = await p.req(`/api/orgs/1/mk/google/conectar?marca=${marca}`, { quem: "admin" });
  const state = new URL(ida.r.headers.get("location")).searchParams.get("state");
  p.google = (url) => {
    if (url.startsWith("https://oauth2.googleapis.com/token")) return { access_token: "ya29.a", refresh_token: "1//p", expires_in: 3599 };
    if (url.includes("/v1/accounts?")) return { accounts: [{ name: "accounts/111" }] };
    if (url.includes("/accounts/111/locations?")) return { locations: [{ name: "locations/1", title: "Reforma Tudo RT" }] };
    if (url.includes("/reviews?")) return { reviews: [{ reviewId: "r1", reviewer: { displayName: "Ana" }, starRating: "FIVE", comment: "Ótimo", createTime: new Date().toISOString() }], totalReviewCount: 1, averageRating: 5 };
    if (url.includes(":fetchMultiDailyMetricsTimeSeries")) return { multiDailyMetricTimeSeries: [{ dailyMetricTimeSeries: [
      { dailyMetric: "CALL_CLICKS", timeSeries: { datedValues: [{ value: "3" }, { value: "2" }] } }, { dailyMetric: "BUSINESS_DIRECTION_REQUESTS", timeSeries: { datedValues: [{ value: "4" }] } },
      { dailyMetric: "BUSINESS_IMPRESSIONS_MOBILE_MAPS", timeSeries: { datedValues: [{ value: "40" }] } }, { dailyMetric: "BUSINESS_IMPRESSIONS_MOBILE_SEARCH", timeSeries: { datedValues: [{ value: "10" }] } }] }] };
    return { error: { code: 404, message: "inesperado " + url } };
  };
  const nonce = (await (await p.req(`/api/google/retorno?code=abc&state=${encodeURIComponent(state)}`)).r.text()).match(/\/app#\/marcas\/google-([A-Za-z0-9_-]+)/)[1];
  await p.req("/api/orgs/1/mk/google/escolher", { metodo: "POST", quem: "admin", corpo: { n: nonce, local_id: "locations/1" } });
  const r = (await p.req("/api/orgs/1/mk/relatorio-marketing?dias=30", { quem: "admin" })).dados;
  const rt = r.perfis.find(x => x.nome === "Reforma Tudo RT"), sem = r.perfis.find(x => x.nome === "Sem contas");
  assert.equal(rt.google.totais.ligacoes, 5); assert.equal(rt.google.totais.rotas, 4); assert.equal(rt.google.totais.visualizacoes, 50);
  assert.equal(rt.google.avaliacoes_novas, 1); assert.equal(rt.google.sem_resposta, 1);
  assert.equal(sem.google, null); assert.equal(sem.instagram, null);
  const x = (await p.req("/api/orgs/1/mk/relatorio-marketing?dias=30&formato=xlsx", { quem: "admin" })).dados;
  const z = Buffer.from(x.base64, "base64").toString("utf8");
  for (const aba of ["Resumo", "Google", "Instagram", "Facebook"]) assert.match(z, new RegExp(`name="${aba}"`));
  assert.match(z, /Reforma Tudo RT/);
});

test("Endereço antigo (ícone salvo antes da mudança, www, workers.dev): as páginas vão para o endereço oficial; API e webhooks não", async () => {
  const p = await criarPlataforma({ SITE_URL: "https://denia-ai.test" });
  const app = await p.req("/app?origem=app");
  assert.equal(app.status, 301); assert.equal(app.r.headers.get("location"), "https://denia-ai.test/app?origem=app");
  assert.equal((await p.req("/entrar")).r.headers.get("location"), "https://denia-ai.test/entrar");
  assert.notEqual((await p.req("/api/eu")).status, 301, "a API continua respondendo");
  assert.notEqual((await p.req("/webhook/whatsapp?hub.mode=subscribe")).status, 301, "o webhook continua respondendo");
});

test("Avaliação ruim no Google (3★ ou menos) que chegou agora: avisa a equipe uma vez; antigas não avisam", async () => {
  const p = await criarPlataforma({ RESEND_API_KEY: "re_teste", EMAIL_REMETENTE: "DENIA <nao-responda@denia.test>" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const marca = (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Reforma Tudo RT" } })).dados.id;
  await p.req("/api/orgs/1/mk/avaliacoes?marca=" + marca, { quem: "admin" }); // cria as colunas
  const hoje = new Date().toISOString().slice(0, 10);
  const ins = (gid, nota, data) => p.env.DB.prepare("INSERT INTO plt_mk_avaliacoes(org_id,marca_id,autor,nota,texto,data,status,criado_ms,google_id) VALUES(1,?,?,?,?,?,'PENDENTE',?,?)").bind(marca, "Cliente " + gid, nota, "Demorou muito", data, Date.now(), gid).run();
  await ins("g1", 2, hoje); await ins("g2", 5, hoje); await ins("g3", 1, "2024-01-10");
  const mod = await import(new URL("../src/worker.js?t=aval" + Math.random(), import.meta.url).href);
  const rodar = async () => { { const pend = []; await mod.default.scheduled({}, p.env, { waitUntil: pr => pend.push(pr) }); await Promise.all(pend); } };
  await rodar();
  const avisos = () => p.emails.filter(e => /avaliação \d★ no Google/.test(e.subject));
  assert.equal(avisos().length, 1, JSON.stringify(p.emails.map(e => e.subject)));
  assert.match(avisos()[0].subject, /avaliação 2★ no Google \(Reforma Tudo RT\)/);
  assert.match(avisos()[0].text, /Demorou muito/);
  await rodar();
  assert.equal(avisos().length, 1, "não avisa duas vezes");
});

test("Rotina do especialista: situação real de cada perfil (avaliações sem resposta, posts, posições)", async () => {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const marca = (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Reforma Tudo RT" } })).dados.id;
  await p.req("/api/orgs/1/mk/google/estado", { quem: "admin" });
  await p.req("/api/orgs/1/mk/avaliacoes?marca=" + marca, { quem: "admin" });
  p.env.DB.prepare("INSERT INTO plt_mk_google(org_id,marca_id,conta_nome,local_nome,local_titulo,token_cifrado,criado_ms,atualizado_ms) VALUES(1,?,'accounts/1','locations/1','Reforma Tudo RT','x',?,?)").bind(marca, Date.now(), Date.now()).run();
  p.env.DB.prepare("INSERT INTO plt_mk_avaliacoes(org_id,marca_id,autor,nota,texto,status,criado_ms,google_id) VALUES(1,?,'Ana',2,'Ruim','PENDENTE',?,'g1')").bind(marca, Date.now()).run();
  const r = (await p.req("/api/orgs/1/mk/rotina", { quem: "admin" })).dados;
  const rt = r.perfis.find(x => x.nome === "Reforma Tudo RT");
  assert.equal(rt.google, true); assert.equal(rt.g.sem_resposta, 1); assert.equal(rt.g.ruins_sem_resposta, 1); assert.equal(rt.g.posts_7d, 0);
  assert.equal(rt.instagram, false); assert.equal(r.modo_avaliacoes, "DESLIGADO");
});

test("Google: pré-análise de qualquer empresa, mapa de posição em grade e situação do perfil (suspensão e mudanças do Google)", async () => {
  const p = await criarPlataforma({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "segredo-google", GOOGLE_PLACES_API_KEY: "chave-places" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const marca = (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Reforma Tudo RT" } })).dados.id;
  const ida = await p.req(`/api/orgs/1/mk/google/conectar?marca=${marca}`, { quem: "admin" });
  const state = new URL(ida.r.headers.get("location")).searchParams.get("state");
  let buscasGrade = 0;
  p.google = (url, metodo, corpo) => {
    if (url.startsWith("https://oauth2.googleapis.com/token")) return { access_token: "ya29.a", refresh_token: "1//p", expires_in: 3599 };
    if (url.includes("/v1/accounts?")) return { accounts: [{ name: "accounts/111" }] };
    if (url.includes("/accounts/111/locations?")) return { locations: [{ name: "locations/1", title: "Reforma Tudo RT" }] };
    if (url.includes("/reviews?")) return { reviews: [] };
    if (url.includes("readMask=latlng")) return { title: "Reforma Tudo RT", latlng: { latitude: -22.92, longitude: -43.23 }, metadata: { placeId: "PLACE_RT" } };
    if (url.includes(":getGoogleUpdated")) return { location: { phoneNumbers: { primaryPhone: "(21) 0000-0000" } }, diffMask: "phoneNumbers" };
    if (url.includes("VoiceOfMerchantState")) return { hasVoiceOfMerchant: false, complyWithGuidelines: { recommendationReason: "BUSINESS_LOCATION_SUSPENDED" } };
    if (url.includes("/locations/1?readMask=")) return { title: "Reforma Tudo RT", phoneNumbers: { primaryPhone: "(21) 3333-4444" }, metadata: {} };
    if (url.startsWith("https://places.googleapis.com/v1/places:searchText")) {
      if (corpo.locationBias && corpo.textQuery === "pedreiro") { buscasGrade++; return { places: buscasGrade % 2 ? [{ id: "PLACE_RT", displayName: { text: "Reforma Tudo RT" } }] : [{ id: "X", displayName: { text: "Outro" } }, { id: "Y" }, { id: "PLACE_RT" }] }; }
      if (corpo.locationBias) return { places: [{ id: "C1", displayName: { text: "Concorrente 1" }, rating: 4.9, userRatingCount: 300, types: ["general_contractor", "roofing_contractor"], primaryTypeDisplayName: { text: "Empreiteiro" } }, { id: "PLACE_RT" }, { id: "C2", displayName: { text: "Concorrente 2" }, rating: 4.6, userRatingCount: 100, types: ["general_contractor"] }] };
      return { places: [{ id: "PLACE_RT", displayName: { text: "Reforma Tudo RT" }, formattedAddress: "Tijuca, Rio de Janeiro", rating: 4.8, userRatingCount: 40 }] };
    }
    if (url.includes("/searchkeywords/impressions/monthly")) return { searchKeywordsCounts: [{ searchKeyword: "pedreiro tijuca", insightsValue: { value: "120" } }, { searchKeyword: "reforma apartamento", insightsValue: { threshold: "15" } }] };
    if (url.includes(":fetchMultiDailyMetricsTimeSeries")) return { multiDailyMetricTimeSeries: [{ dailyMetricTimeSeries: [{ dailyMetric: "BUSINESS_IMPRESSIONS_MOBILE_SEARCH", timeSeries: { datedValues: [{ date: { year: 2026, month: 9, day: 1 }, value: "300" }] } }, { dailyMetric: "BUSINESS_IMPRESSIONS_MOBILE_MAPS", timeSeries: { datedValues: [{ date: { year: 2026, month: 9, day: 1 }, value: "100" }] } }, { dailyMetric: "BUSINESS_DIRECTION_REQUESTS", timeSeries: { datedValues: [{ date: { year: 2026, month: 9, day: 1 }, value: "7" }] } }] }] };
    if (url.startsWith("https://places.googleapis.com/v1/places/PLACE_RT")) return { id: "PLACE_RT", displayName: { text: "Reforma Tudo RT" }, rating: 4.8, userRatingCount: 40, primaryTypeDisplayName: { text: "Empreiteiro" }, types: ["general_contractor"], location: { latitude: -22.92, longitude: -43.23 }, businessStatus: "OPERATIONAL", photos: [1, 2, 3], addressComponents: [{ longText: "Rio de Janeiro", types: ["administrative_area_level_2"] }] };
    return { error: { code: 404, message: "inesperado " + url } };
  };
  const nonce = (await (await p.req(`/api/google/retorno?code=abc&state=${encodeURIComponent(state)}`)).r.text()).match(/\/app#\/marcas\/google-([A-Za-z0-9_-]+)/)[1];
  await p.req("/api/orgs/1/mk/google/escolher", { metodo: "POST", quem: "admin", corpo: { n: nonce, local_id: "locations/1" } });
  // Pré-análise
  const op = (await p.req("/api/orgs/1/mk/google/pre-analise", { metodo: "POST", quem: "admin", corpo: { busca: "Reforma Tudo RT Rio" } })).dados;
  assert.equal(op.opcoes[0].id, "PLACE_RT");
  const pa = (await p.req("/api/orgs/1/mk/google/pre-analise", { metodo: "POST", quem: "admin", corpo: { place_id: "PLACE_RT" } })).dados;
  assert.equal(pa.posicao_na_categoria, 2, JSON.stringify(pa).slice(0, 300));
  assert.equal(pa.concorrentes.length, 2);
  assert.deepEqual(pa.categorias, [{ nome: "Empreiteiro", concorrentes: 1, voce: true }]);
  assert.equal(pa.analise.itens.find(i => i.chave === "telefone").ok, "falta");
  assert.equal(pa.analise.itens.find(i => i.chave === "descricao").ok, "conferir", "o que a busca pública não mostra fica fora da nota");
  // Mapa em grade 3x3
  const g = (await p.req("/api/orgs/1/mk/google/geogrid", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, palavra: "pedreiro", raio_km: 2, tamanho: 3 } })).dados;
  assert.equal(g.dados.pontos.length, 9); assert.equal(buscasGrade, 9);
  assert.ok(g.dados.pontos.every(x => [1, 3].includes(x.posicao)));
  assert.equal((await p.req(`/api/orgs/1/mk/google/geogrid?marca=${marca}`, { quem: "admin" })).dados.grades.length, 1);
  // Quem domina o mapa: fatia do top 3 e posição média de cada empresa.
  const rk = g.dados.concorrentes;
  assert.equal(rk[0].id, "PLACE_RT"); assert.equal(rk[0].voce, true); assert.equal(rk[0].top3_pct, 100); assert.equal(rk[0].aparece_pct, 100);
  assert.equal(rk.find(x => x.id === "X").aparece_pct, 44); assert.equal(rk.find(x => x.id === "X").posicao_media, 1);
  // Agendar o mapa: roda sozinho quando vence.
  assert.equal((await p.req("/api/orgs/1/mk/google/geogrid/agenda", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, palavra: "pedreiro", raio_km: 2, tamanho: 3, dias: 7 } })).status, 200);
  p.env.DB.prepare("UPDATE plt_mk_geogrid_agenda SET proxima_ms=0").run();
  const modG = await import("../src/google.js");
  assert.equal(await modG.geogridAgendados(p.env, { agora: () => Date.now(), decifrar: async (_e, x) => x, cifrar: async (_e, x) => x }).catch(() => -1) >= 0, true);
  // Gráficos: 18 meses por mês (do Google), avaliações e evolução do mapa.
  const gr = (await p.req(`/api/orgs/1/mk/google/graficos?marca=${marca}`, { quem: "admin" })).dados;
  assert.equal(gr.conectada, true, JSON.stringify(gr).slice(0, 300));
  const set = gr.desempenho.meses.find(x => x.mes === "2026-09");
  assert.equal(set.visualizacoes, 400); assert.equal(set.rotas, 7); assert.equal(set.pesquisa_celular, 300);
  assert.equal(gr.desempenho.semana.length, 7); assert.ok(gr.desempenho.ultimos90.length > 0);
  assert.equal(gr.desempenho.palavras[0].palavra, "pedreiro tijuca");
  assert.equal(gr.concorrentes_mapa.palavra, "pedreiro");
  assert.deepEqual(gr.avaliacoes.distribuicao.map(x => x.nota), [5, 4, 3, 2, 1]);
  assert.equal(gr.mapa[0].palavra, "pedreiro");
  // Buscar empresas: lista, segmento e mapa de calor (dados do Google Maps).
  const em = (await p.req("/api/orgs/1/mk/google/empresas", { metodo: "POST", quem: "admin", corpo: { busca: "reforma em Tijuca, Rio" } })).dados;
  assert.equal(em.empresas[0].nome, "Reforma Tudo RT"); assert.equal(em.segmento.total, 1); assert.equal(em.segmento.nota_media, 4.8);
  assert.equal((await p.req("/api/orgs/1/mk/google/empresas", { quem: "admin" })).dados.buscas[0].busca, "reforma em Tijuca, Rio");
  // Buscas no Google: o que digitaram, quantas vezes, posição acompanhada, por onde viram e alcance no mapa
  await p.req("/api/orgs/1/mk/palavras", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, palavra: "Pedreiro Tijuca" } });
  const bu = await p.req(`/api/orgs/1/mk/google/buscas?marca=${marca}&meses=3`, { quem: "admin" });
  assert.equal(bu.status, 200, JSON.stringify(bu.dados));
  assert.equal(bu.dados.palavras[0].palavra, "pedreiro tijuca"); assert.equal(bu.dados.palavras[0].buscas, 120);
  assert.ok(bu.dados.palavras[0].palavra_id, "liga a busca do Google com a palavra acompanhada, sem diferenciar maiúsculas");
  assert.equal(bu.dados.palavras[1].menos_de, 15);
  assert.equal(bu.dados.onde.pesquisa_celular, 300); assert.equal(bu.dados.onde.rotas, 7);
  assert.equal(bu.dados.alcance[0].palavra, "pedreiro"); assert.ok(bu.dados.alcance[0].top3_km > 0, "mede até quantos km o perfil fica no top 3");
  // Situação
  const s = (await p.req(`/api/orgs/1/mk/google/situacao?marca=${marca}`, { quem: "admin" })).dados;
  assert.equal(s.situacao, "suspenso");
  assert.deepEqual(s.mudancas_do_google, [{ campo: "telefone", no_google: "(21) 0000-0000", no_perfil: "(21) 3333-4444" }]);
});

test("Google: relatório em PDF para o cliente, envio automático (dia 1) e proposta comercial em PDF", async () => {
  const p = await criarPlataforma({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "segredo-google", RESEND_API_KEY: "re_teste", EMAIL_REMETENTE: "DENIA <nao-responda@denia.test>" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const marca = (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Reforma Tudo RT" } })).dados.id;
  const ida = await p.req(`/api/orgs/1/mk/google/conectar?marca=${marca}`, { quem: "admin" });
  const state = new URL(ida.r.headers.get("location")).searchParams.get("state");
  p.google = (url) => {
    if (url.startsWith("https://oauth2.googleapis.com/token")) return { access_token: "ya29.a", refresh_token: "1//p", expires_in: 3599 };
    if (url.includes("/v1/accounts?")) return { accounts: [{ name: "accounts/111" }] };
    if (url.includes("/accounts/111/locations?")) return { locations: [{ name: "locations/1", title: "Reforma Tudo RT" }] };
    if (url.includes("/reviews?")) return { reviews: [] };
    if (url.includes(":fetchMultiDailyMetricsTimeSeries")) return { multiDailyMetricTimeSeries: [{ dailyMetricTimeSeries: [{ dailyMetric: "CALL_CLICKS", timeSeries: { datedValues: [{ value: "7" }] } }, { dailyMetric: "BUSINESS_IMPRESSIONS_MOBILE_MAPS", timeSeries: { datedValues: [{ value: "90" }] } }] }] };
    return { error: { code: 404, message: "inesperado " + url } };
  };
  const nonce = (await (await p.req(`/api/google/retorno?code=abc&state=${encodeURIComponent(state)}`)).r.text()).match(/\/app#\/marcas\/google-([A-Za-z0-9_-]+)/)[1];
  await p.req("/api/orgs/1/mk/google/escolher", { metodo: "POST", quem: "admin", corpo: { n: nonce, local_id: "locations/1" } });
  const pdf = (await p.req(`/api/orgs/1/mk/google/relatorio-pdf?marca=${marca}&dias=30`, { quem: "admin" })).dados;
  assert.ok(pdf.base64, JSON.stringify(pdf)); const b = Buffer.from(pdf.base64, "base64");
  assert.equal(b.subarray(0, 5).toString(), "%PDF-"); assert.match(pdf.nome, /^relatorio-google-reforma-tudo-rt-/);
  assert.match(b.toString("latin1"), /Relat\xf3rio do Google/);
  // Envio automático
  assert.equal((await p.req("/api/orgs/1/mk/google/relatorio-envio", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, ativo: true, frequencia: "mensal", emails: "errado" } })).status, 400);
  await p.req("/api/orgs/1/mk/google/relatorio-envio", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, ativo: true, frequencia: "mensal", emails: "cliente@empresa.test" } });
  const mod = await import(new URL("../src/worker.js?t=relpdf" + Math.random(), import.meta.url).href);
  const rodar = async () => { { const pend = []; await mod.default.scheduled({}, p.env, { waitUntil: pr => pend.push(pr) }); await Promise.all(pend); } };
  const doCliente = () => p.emails.filter(e => e.to[0] === "cliente@empresa.test");
  p.env.__agora = () => Date.parse("2026-11-02T12:00:00Z"); await rodar();
  assert.equal(doCliente().length, 0, "dia 2: não é dia de mandar");
  p.env.__agora = () => Date.parse("2026-12-01T12:00:00Z"); await rodar(); await rodar();
  assert.equal(doCliente().length, 1, "dia 1: manda uma vez");
  assert.match(doCliente()[0].attachments[0].filename, /\.pdf$/);
  // Proposta
  delete p.env.__agora;
  const pr = (await p.req("/api/orgs/1/mk/google/proposta", { metodo: "POST", quem: "admin", corpo: { empresa: { nome: "Chaveiro Tijuca", nota: 4.5, avaliacoes: 20 }, analise: { nota: 61, itens: [{ titulo: "Fotos", detalhe: "3 foto(s)", dica: "Mande mais fotos.", ok: "parcial" }] }, concorrentes: [{ posicao: 1, nome: "Chaves Já", nota: 4.9, avaliacoes: 300 }], posicao: 4, busca: "Chaveiro Rio de Janeiro", valor: "R$ 890 por mês" } })).dados;
  assert.ok(pr.base64, JSON.stringify(pr)); const bp = Buffer.from(pr.base64, "base64").toString("latin1");
  assert.match(bp, /^%PDF-/); assert.match(bp, /R\$ 890 por m\xeas/); assert.match(bp, /Chaves J\xe1/);
});

test("Postar as minhas fotos — a IA olha a foto, escreve o post com o WhatsApp e ele vai para aprovação; no Google o telefone sai", async () => {
  const p = await criarPlataforma({ OPENAI_API_KEY: "sk-teste" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const m = await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Limpeza Zona Sul", whatsapp: "11 98765-4321", cidade: "Zona Sul de SP" } });
  let pedido = null;
  p.openai = (url, corpo) => { pedido = corpo; return { output: [{ content: [{ type: "output_text", text: JSON.stringify({ titulo: "Tapete como novo", legenda: "Seu tapete voltou a ter cor de novo? 😍\n\nLavagem de tapete na Zona Sul com secagem controlada, sem cheiro e sem manchas. Buscamos e entregamos na sua casa, com cuidado em cada fio.\n\nTapete persa, sisal ou felpudo: a gente trata do jeito certo.\n\n📱 WhatsApp: 11 98765-4321", hashtags: "#tapete", chamada: "Peça já", descricao_foto: "Tapete persa limpo estendido no chão" }) }] }] }; };
  const jpeg = "data:image/jpeg;base64," + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]).toString("base64");
  const r = await p.req("/api/orgs/1/mk/ia/post-foto", { metodo: "POST", quem: "admin", corpo: { marca_id: m.dados.id, foto: jpeg, pedido: "lavagem de tapete persa", canais: ["instagram", "facebook"], data: "2026-11-02", hora: "18:00" } });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  const conteudo = pedido.input[0].content;
  assert.equal(conteudo[1].type, "input_image", "a IA recebe a foto");
  assert.match(conteudo[0].text, /98765-4321/, "a IA recebe o WhatsApp da marca");
  assert.match(conteudo[0].text, /lavagem de tapete persa/);
  assert.equal(r.dados.status, "AGUARDANDO");
  assert.ok(r.dados.post.midia_id, "a própria foto vira a imagem do post");
  const foto = await p.req(`/api/orgs/1/mk/midias/${r.dados.post.midia_id}`, { quem: "admin" });
  assert.equal(foto.status, 200);
  const sem = await p.req("/api/orgs/1/mk/ia/post-foto", { metodo: "POST", quem: "admin", corpo: { marca_id: m.dados.id, foto: "data:text/plain;base64,aGVsbG8=" } });
  assert.equal(sem.status, 400, "só aceita imagem");
  await p.req("/api/orgs/1/mk/ia/post-foto", { metodo: "POST", quem: "admin", corpo: { marca_id: m.dados.id, foto: jpeg, canais: ["google"] } });
  assert.match(pedido.instructions, /SEM telefone/, "no Google a IA não põe telefone");
  const { semTelefone } = await import("../src/google.js");
  assert.equal(semTelefone("Seu tapete merece!\n\n📱 WhatsApp: 11 98765-4321\nZona Sul."), "Seu tapete merece!\n\nZona Sul.");
});

test("Fotos e mídias — nome pensado para o Google, texto na foto opcional e controle de quem subiu cada foto", async () => {
  const p = await criarPlataforma({ OPENAI_API_KEY: "sk-teste" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const m = await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "TV Rio", cidade: "Botafogo, Rio de Janeiro" } });
  let instr = "";
  p.openai = (url, corpo) => { instr = corpo.instructions; return { output: [{ content: [{ type: "output_text", text: JSON.stringify({ titulo: "TV nova de novo", legenda: "Seu tapete voltou a ter cor de novo? 😍\n\nLavagem de tapete na Zona Sul com secagem controlada, sem cheiro e sem manchas. Buscamos e entregamos na sua casa, com cuidado em cada fio.\n\nTapete persa, sisal ou felpudo: a gente trata do jeito certo.\n\n📱 WhatsApp: 11 98765-4321", hashtags: "", chamada: "", texto_arte: "Conserto no mesmo dia", nome_arquivo: "Conserto TV Samsung Botafogo", descricao_foto: "Técnico consertando TV Samsung em Botafogo" }) }] }] }; };
  const jpeg = "data:image/jpeg;base64," + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]).toString("base64");
  const a = (await p.req("/api/orgs/1/mk/ia/post-foto", { metodo: "POST", quem: "admin", corpo: { marca_id: m.dados.id, foto: jpeg, texto_na_foto: "sim" } })).dados;
  assert.equal(a.nome_arquivo, "conserto-tv-samsung-botafogo");
  assert.equal(a.texto_arte, "Conserto no mesmo dia");
  assert.match(instr, /OBRIGATÓRIO/);
  const b = (await p.req("/api/orgs/1/mk/ia/post-foto", { metodo: "POST", quem: "admin", corpo: { marca_id: m.dados.id, foto: jpeg, texto_na_foto: "nao" } })).dados;
  assert.equal(b.nome_arquivo, "conserto-tv-samsung-botafogo-2", "nome repetido ganha número");
  assert.equal(b.texto_arte, "", "sem texto quando a pessoa pede foto limpa");
  // Foto com texto montada no navegador e volta para a original
  const t = (await p.req(`/api/orgs/1/mk/posts/${a.id}/foto`, { metodo: "POST", quem: "admin", corpo: { dados: jpeg, texto_arte: "Conserto no mesmo dia" } })).dados;
  assert.notEqual(t.midia_id, a.post.midia_id);
  let lib = (await p.req(`/api/orgs/1/mk/midias?marca=${m.dados.id}`, { quem: "admin" })).dados.midias;
  assert.equal(lib.length, 2, "a original fica guardada, mas não repete na lista");
  const comTexto = lib.find(x => x.id === t.midia_id);
  assert.equal(comTexto.com_texto, true); assert.equal(comTexto.nome_arquivo, "conserto-tv-samsung-botafogo");
  assert.ok(comTexto.enviado_por); assert.equal(comTexto.origem, "foto"); assert.equal(comTexto.posts[0].id, a.id);
  const volta = (await p.req(`/api/orgs/1/mk/posts/${a.id}/foto`, { metodo: "POST", quem: "admin", corpo: { original: true } })).dados;
  assert.equal(volta.midia_id, a.post.midia_id);
  // Baixar com o nome e renomear
  const baixa = await p.req(`/api/orgs/1/mk/midias/${a.post.midia_id}?baixar=1`, { quem: "admin" });
  assert.match(baixa.r.headers.get("content-disposition"), /conserto-tv-samsung-botafogo\.jpg/);
  await p.req(`/api/orgs/1/mk/midias/${a.post.midia_id}`, { metodo: "POST", quem: "admin", corpo: { nome_arquivo: "Conserto de TV — Botafogo", descricao: "nova" } });
  lib = (await p.req(`/api/orgs/1/mk/midias?origem=foto`, { quem: "admin" })).dados.midias;
  assert.ok(lib.some(x => x.nome_arquivo === "conserto-de-tv-botafogo" && x.descricao === "nova"));
});

test("Legenda de foto — nunca sai como descrição da imagem: a IA reescreve como legenda de venda com palavras-chave", async () => {
  const p = await criarPlataforma({ OPENAI_API_KEY: "sk-teste" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const m = await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Limpeza Zona Sul", cidade: "Zona Sul de São Paulo", whatsapp: "11 98765-4321" } });
  p.env.DB.prepare("INSERT INTO plt_mk_palavras(org_id,marca_id,palavra,criado_ms) VALUES(1,?,?,1)").bind(m.dados.id, "lavagem de tapete zona sul").run();
  const pedidos = [];
  const boa = "Tapete encardido de novo? 😩\n\nA lavagem de tapete na Zona Sul que devolve a cor e tira o cheiro de pet. Buscamos e entregamos na sua casa, com secagem controlada e cuidado em cada fio.\n\nPersa, sisal ou felpudo: cada tapete recebe o tratamento certo.\n\n📱 Chame no WhatsApp: 11 98765-4321";
  p.openai = (url, corpo) => {
    pedidos.push(corpo);
    if (pedidos.length === 1) return { output: [{ content: [{ type: "output_text", text: JSON.stringify({ titulo: "Tapete", legenda: "A foto mostra um tapete persa limpo estendido no chão de uma sala.", hashtags: "", chamada: "", descricao_foto: "Tapete persa limpo estendido no chão de uma sala", nome_arquivo: "lavagem-tapete-persa-zona-sul" }) }] }] };
    return { output: [{ content: [{ type: "output_text", text: JSON.stringify({ titulo: "Tapete como novo", legenda: boa, hashtags: "#lavagemdetapete #zonasulsp", chamada: "Chame no WhatsApp", palavras_chave: ["lavagem de tapete zona sul"] }) }] }] };
  };
  const jpeg = "data:image/jpeg;base64," + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]).toString("base64");
  const r = (await p.req("/api/orgs/1/mk/ia/post-foto", { metodo: "POST", quem: "admin", corpo: { marca_id: m.dados.id, foto: jpeg, pedido: "quero legenda com palavras-chave" } })).dados;
  assert.equal(pedidos.length, 2, "a conferência pediu para reescrever");
  assert.match(pedidos[0].instructions, /nunca uma descrição da imagem/);
  assert.match(pedidos[0].instructions, /lavagem de tapete zona sul/, "usa as palavras-chave que a empresa acompanha");
  assert.equal(r.post.legenda, boa);
  assert.deepEqual(r.palavras_chave, ["lavagem de tapete zona sul"]);
  assert.equal(r.nome_arquivo, "lavagem-tapete-persa-zona-sul");
  assert.match(r.post.ideia_imagem, /Tapete persa limpo/, "a descrição fica guardada à parte, fora da legenda");
});

test("Botão do post no Google — Ligar agora, Site, outros botões, automático e sem botão", async () => {
  const { botaoDoPost } = await import("../src/google.js");
  const marca = { site: "https://limpezazonasul.com.br" };
  assert.deepEqual(botaoDoPost({ botao: "CALL" }, marca), { actionType: "CALL" });
  assert.deepEqual(botaoDoPost({ botao: "LEARN_MORE" }, marca), { actionType: "LEARN_MORE", url: "https://limpezazonasul.com.br" });
  assert.deepEqual(botaoDoPost({ botao: "BOOK", botao_url: "https://agenda.exemplo.com" }, marca), { actionType: "BOOK", url: "https://agenda.exemplo.com" });
  assert.equal(botaoDoPost({ botao: "NENHUM" }, marca), null);
  assert.deepEqual(botaoDoPost({ botao: "LEARN_MORE" }, {}), { actionType: "CALL" }, "sem site, o botão vira Ligar agora");
  assert.deepEqual([botaoDoPost({ id: 1 }, marca).actionType, botaoDoPost({ id: 2 }, marca).actionType], ["CALL", "LEARN_MORE"], "automático alterna");
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const m = (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Limpeza" } })).dados.id;
  const id = (await p.req("/api/orgs/1/mk/posts", { metodo: "POST", quem: "admin", corpo: { marca_id: m, canais: ["google"], legenda: "x", botao: "CALL" } })).dados.id;
  assert.equal(p.env.DB.q("SELECT botao FROM plt_mk_posts WHERE id=?", id)[0].botao, "CALL");
  await p.req("/api/orgs/1/mk/posts", { metodo: "POST", quem: "admin", corpo: { id, marca_id: m, canais: ["google"], legenda: "x", botao: "ORDER", botao_url: "javascript:alert(1)" } });
  assert.deepEqual(p.env.DB.q("SELECT botao, botao_url FROM plt_mk_posts WHERE id=?", id)[0], { botao: "ORDER", botao_url: null }, "só aceita link https");
});

test("Publicar agora — aprovar com agora=true publica na hora, mesmo com a data marcada para depois", async () => {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const m = (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Limpeza" } })).dados.id;
  const id = (await p.req("/api/orgs/1/mk/posts", { metodo: "POST", quem: "admin", corpo: { marca_id: m, canais: ["instagram"], legenda: "x", data: "2099-01-01", hora: "18:00" } })).dados.id;
  const r = (await p.req(`/api/orgs/1/mk/posts/${id}/acao`, { metodo: "POST", quem: "admin", corpo: { acao: "aprovar", agora: true } })).dados;
  assert.doesNotMatch(r.resumo, /sai sozinho em/, "não fica agendado");
  assert.notEqual(p.env.DB.q("SELECT data FROM plt_mk_posts WHERE id=?", id)[0].data, "2099-01-01");
});

test("Post agendado sem aprovação — no horário a DENIA avisa em Problemas que ele não sai sem aprovar", async () => {
  const p = await criarPlataforma({ SITE_URL: "https://plataforma.test" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const m = (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Limpeza" } })).dados.id;
  const agora = new Date(Date.now() - 3 * 3600000 - 10 * 60000).toISOString();
  const id = (await p.req("/api/orgs/1/mk/posts", { metodo: "POST", quem: "admin", corpo: { marca_id: m, canais: ["google"], legenda: "x", data: agora.slice(0, 10), hora: agora.slice(11, 16) } })).dados.id;
  await p.req(`/api/orgs/1/mk/posts/${id}/acao`, { metodo: "POST", quem: "admin", corpo: { acao: "enviar" } });
  p.env.DB.prepare("UPDATE plt_mk_posts SET status='AGUARDANDO' WHERE id=?").bind(id).run();
  const mod = await import("../src/worker.js");
  { const pend = []; await mod.default.scheduled({}, p.env, { waitUntil: pr => pend.push(pr) }); await Promise.all(pend); }
  await new Promise(r => setTimeout(r, 50));
  const pb = p.env.DB.q("SELECT titulo, motivo FROM plt_problemas WHERE chave=?", `post_${id}`)[0];
  assert.ok(pb, "registrou o problema");
  assert.match(pb.titulo, /não saiu porque ainda não foi aprovado/);
});

test("Post por rede — texto próprio de Instagram, Facebook e Google, foto 4:3 para o Google e agendar já aprovado", async () => {
  const p = await criarPlataforma({ OPENAI_API_KEY: "sk-teste" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const m = (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Limpeza Zona Sul", cidade: "Zona Sul de SP", whatsapp: "11 98765-4321" } })).dados.id;
  const ig = "Seu tapete pede socorro? 😩\n\nLavagem de tapete na Zona Sul com secagem controlada. Buscamos e entregamos.\n\nTapete persa, sisal ou felpudo: tratamento certo para cada um, sem cheiro e sem manchas.\n\n📱 WhatsApp: 11 98765-4321";
  let instr = "";
  p.openai = (url, corpo) => { instr = corpo.instructions; return { output: [{ content: [{ type: "output_text", text: JSON.stringify({ titulo: "Tapete", instagram: { legenda: ig, hashtags: "#lavagemdetapete #zonasulsp" }, facebook: { legenda: "Tapete limpo de verdade na Zona Sul. Chame no WhatsApp: 11 98765-4321" }, google: { tipo: "OFERTA", texto: "Lavagem de tapete na Zona Sul com 10% de desconto em novembro. Toque em Ligar e peça seu orçamento.", titulo: "10% na lavagem de tapete", inicio: "2026-11-01", fim: "2026-11-30" }, chamada: "Chame no WhatsApp", palavras_chave: ["lavagem de tapete zona sul"], nome_arquivo: "lavagem-tapete-zona-sul", descricao_foto: "Tapete persa limpo" }) }] }] }; };
  const jpeg = "data:image/jpeg;base64," + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]).toString("base64");
  const r = (await p.req("/api/orgs/1/mk/ia/post-foto", { metodo: "POST", quem: "admin", corpo: { marca_id: m, foto: jpeg, foto_google: jpeg, canais: ["instagram", "facebook", "google"], aprovar: true, data: "2026-11-05", hora: "16:55" } })).dados;
  assert.match(instr, /SEM hashtags, SEM telefone/); assert.match(instr, /OFERTA/); assert.match(instr, /FACEBOOK/);
  assert.equal(r.status, "APROVADO", "agendar pelo cartão já aprova (senão não sai sozinho)");
  assert.equal(r.textos.google.tipo, "OFERTA"); assert.equal(r.textos.facebook.legenda.startsWith("Tapete limpo"), true);
  assert.equal(r.post.legenda, ig);
  const row = p.env.DB.q("SELECT midia_google_id, aprovado_por FROM plt_mk_posts WHERE id=?", r.id)[0];
  assert.ok(row.midia_google_id, "foto 4:3 do Google guardada à parte"); assert.ok(row.aprovado_por);
  const lista = (await p.req("/api/orgs/1/mk/posts?status=APROVADO", { quem: "admin" })).dados.posts;
  assert.equal(lista.find(x => x.id === r.id).textos.google.titulo, "10% na lavagem de tapete");
  // "Só criar" continua indo para aprovação; quem não é administrador não consegue aprovar por aqui
  const s2 = (await p.req("/api/orgs/1/mk/ia/post-foto", { metodo: "POST", quem: "admin", corpo: { marca_id: m, foto: jpeg, canais: ["google"], tipo_google: "NOVIDADE" } })).dados;
  assert.equal(s2.status, "AGUARDANDO"); assert.equal(s2.textos.google.tipo, "NOVIDADE", "o tipo escolhido pela pessoa vale");
});

test("Avaliação no perfil certo — cada empresa escolhe o perfil (vários perfis); o chatbot de qualquer empresa faz o pós-venda", async () => {
  const { p, inf } = await duasEmpresasComChatbot();
  // Dois perfis do Google na mesma empresa (ex.: Limpeza e Conserto de celular)
  const m1 = (await p.req(`/api/orgs/${inf}/mk/marcas`, { metodo: "POST", quem: "admin", corpo: { nome: "Limpeza Zona Sul" } })).dados.id;
  const m2 = (await p.req(`/api/orgs/${inf}/mk/marcas`, { metodo: "POST", quem: "admin", corpo: { nome: "Conserto Celular" } })).dados.id;
  await p.req(`/api/orgs/${inf}/mk/google/visao`, { quem: "admin" }); // cria as tabelas do Google
  for (const [m, link] of [[m1, "https://g.page/r/limpeza/review"], [m2, "https://g.page/r/celular/review"]])
    p.env.DB.prepare("INSERT INTO plt_mk_google(org_id,marca_id,conta_nome,local_nome,local_titulo,token_cifrado,criado_ms,atualizado_ms,review_uri) VALUES(?,?,?,?,?,?,?,?,?)").bind(inf, m, "accounts/1", "locations/" + m, m === m1 ? "Limpeza Zona Sul" : "Conserto Celular", "x", 1, 1, link).run();
  const mapa = await p.req(`/api/orgs/${inf}/mk/google/avaliacao-mapa`, { quem: "admin" });
  assert.equal(mapa.dados.perfis.length, 2);
  const salvo = await p.req(`/api/orgs/${inf}/mk/google/avaliacao-mapa`, { metodo: "POST", quem: "admin", corpo: { padrao: m1, categorias: { ELETRODOMESTICO: m2 } } });
  assert.equal(salvo.dados.links.padrao, "https://g.page/r/limpeza/review");
  assert.equal(salvo.dados.links.categorias.ELETRODOMESTICO, "https://g.page/r/celular/review", "cada tipo de serviço no seu perfil");
  const { linkAvaliacaoDe } = await import("../src/google.js");
  const kit = { agora: () => Date.now() };
  assert.equal((await linkAvaliacaoDe(p.env, kit, inf, "ELETRODOMESTICO")).link, "https://g.page/r/celular/review");
  assert.equal((await linkAvaliacaoDe(p.env, kit, inf, "REFORMA")).link, "https://g.page/r/limpeza/review", "sem perfil próprio usa o principal");
  assert.equal(await linkAvaliacaoDe(p.env, kit, 1), null, "outra empresa não vê os perfis desta");
  // Pós-venda no chatbot: agendamento concluído há 3,5 dias, cliente escreveu ontem (janela de 24 h aberta)
  const base = new Date(); base.setUTCHours(17, 0, 0, 0); if (base.getTime() > Date.now()) base.setUTCDate(base.getUTCDate() - 1); // 14h em Brasília
  const agora = base.getTime();
  const tel = "5521977776666";
  await p.req("/api/orgs/1/zap/conta", { quem: "admin" });
  p.env.DB.prepare("INSERT INTO plt_zap_agenda(org_id,telefone,nome,o_que,status,criado_ms,atualizado_ms) VALUES(?,?,?,?, 'CONCLUIDO', ?, ?)").bind(inf, tel, "Rita Souza", "a lavagem do sofá", agora - 5 * 86400000, agora - 3.5 * 86400000).run();
  p.env.DB.prepare("INSERT INTO plt_zap_contatos(org_id,telefone,nome,ultima_entrada_ms,ultimo_ms) VALUES(?,?,?,?,?)").bind(inf, tel, "Rita Souza", agora - 3 * 3600000, agora - 3 * 3600000).run();
  p.env.__agora = () => agora;
  const mod = await import("../src/worker.js");
  { const pend = []; await mod.default.scheduled({}, p.env, { waitUntil: pr => pend.push(pr) }); await Promise.all(pend); }
  const pergunta = enviadosPara(p, tel).at(-1);
  assert.match(pergunta?.texto || "", /ficou tudo certo com a lavagem do sofá/);
  await webhookZap(p, "111111111111", { from: tel, id: "wamid.pv1", timestamp: String(Math.floor(agora / 1000)), type: "text", text: { body: "Ficou ótimo!" } }, "Rita");
  assert.match(enviadosPara(p, tel).at(-1).texto, /avaliação[\s\S]*https:\/\/g\.page\/r\/limpeza\/review/, "usa o perfil da própria empresa");
  delete p.env.__agora;
});

test("Multinacional — fuso de cada empresa e garantia no chatbot de qualquer modo (até só botões)", async () => {
  const { instanteLocal, relogioLocal, fusoValido } = await import("../src/zap.js");
  assert.equal(new Date(instanteLocal({ fuso: "America/Sao_Paulo" }, "2026-11-10", "14:00")).toISOString(), "2026-11-10T17:00:00.000Z");
  assert.equal(new Date(instanteLocal({ fuso: "Europe/Lisbon" }, "2026-11-10", "14:00")).toISOString(), "2026-11-10T14:00:00.000Z");
  assert.equal(new Date(instanteLocal({ fuso: "Europe/Lisbon" }, "2026-07-10", "14:00")).toISOString(), "2026-07-10T13:00:00.000Z", "horário de verão");
  assert.equal(new Date(instanteLocal({ fuso: "Asia/Tokyo" }, "2026-11-10", "09:00")).toISOString(), "2026-11-10T00:00:00.000Z");
  assert.equal(relogioLocal({ fuso: "Asia/Tokyo" }, Date.parse("2026-11-10T00:00:00Z")).getUTCHours(), 9);
  assert.equal(fusoValido("Lua/Base"), false);
  const { p, inf } = await duasEmpresasComChatbot();
  const cfg = await p.req(`/api/orgs/${inf}/zap/config`, { metodo: "POST", quem: "admin", corpo: { fuso: "Lua/Base" } });
  assert.equal(cfg.dados.config.fuso, "America/Sao_Paulo", "fuso inválido volta ao padrão");
  await p.req(`/api/orgs/${inf}/zap/config`, { metodo: "POST", quem: "admin", corpo: { fuso: "Europe/Lisbon" } });
  // Garantia num chatbot só de botões: atendimento concluído e o cliente diz que voltou o problema.
  const tel = "5521966665555";
  p.env.DB.prepare("INSERT INTO plt_zap_agenda(org_id,telefone,nome,o_que,status,criado_ms,atualizado_ms) VALUES(?,?,?,?, 'CONCLUIDO', ?, ?)").bind(inf, tel, "Paulo", "a instalação do chuveiro", Date.now() - 20 * 86400000, Date.now() - 15 * 86400000).run();
  await webhookZap(p, "111111111111", { from: tel, type: "text", text: { body: "O chuveiro parou de novo, mesmo problema" } }, "Paulo");
  const r = enviadosPara(p, tel).at(-1);
  assert.match(r.texto, /sinto muito que voltou/i);
  assert.doesNotMatch(r.texto, /R\$|valor|orçamento/i);
  const pausa = p.env.DB.q("SELECT pausado_ate FROM plt_zap_contatos WHERE org_id=? AND telefone=?", inf, tel)[0].pausado_ate;
  assert.ok(pausa > Date.now(), "robô pausa para a equipe assumir");
  // Mensagem comum de outro cliente não é confundida
  await webhookZap(p, "111111111111", { from: "5521955554444", type: "text", text: { body: "Oi, quero saber o horário" } }, "Ana");
  assert.doesNotMatch(enviadosPara(p, "5521955554444").at(-1)?.texto || "", /voltou a dar problema/);
});

test("Bloqueio no chatbot — a empresa bloqueia um número e o robô nunca responde (nem campanha)", async () => {
  const { p, inf } = await duasEmpresasComChatbot();
  const tel = "5521944443333";
  const cfg = await p.req(`/api/orgs/${inf}/zap/config`, { metodo: "POST", quem: "admin", corpo: { bloqueados: "+55 21 94444-3333" } });
  assert.equal(cfg.status, 200);
  await webhookZap(p, "111111111111", { from: tel, type: "text", text: { body: "oi" } }, "Bloqueado");
  assert.equal(enviadosPara(p, tel).length, 0, "nenhuma resposta");
  assert.equal(p.env.DB.q("SELECT COUNT(*) n FROM plt_zap_msgs WHERE org_id=? AND telefone=?", inf, tel)[0].n, 1, "a mensagem fica registrada para a equipe");
  // A outra empresa não é afetada pelo bloqueio desta.
  await webhookZap(p, "222222222222", { from: tel, type: "text", text: { body: "oi" } }, "Bloqueado");
  assert.ok(enviadosPara(p, tel).length >= 1, "o bloqueio é só da empresa que bloqueou");
  const { bloqueadoNoChatbot } = await import("../src/zap.js");
  assert.equal(bloqueadoNoChatbot({ bloqueados: "+55 (21) 94444-3333" }, "21944443333"), true, "aceita com e sem DDI");
});

test("Vigia de recebimento — empresa que recebe todo dia e para de receber gera aviso; volta ao normal, resolve", async () => {
  const { p, inf } = await duasEmpresasComChatbot();
  const agora = Date.now();
  for (let d = 1; d <= 14; d++) for (let i = 0; i < 10; i++)
    p.env.DB.prepare("INSERT INTO plt_zap_msgs(org_id,telefone,direcao,origem,texto,criado_ms) VALUES(?,?, 'E','CLIENTE','oi',?)").bind(inf, "55219" + d + i, agora - d * 86400000 + i * 3600000).run();
  p.env.__agora = () => agora + 12 * 3600000; // 12 h sem nada depois da última
  const mod = await import("../src/worker.js");
  { const pend = []; await mod.default.scheduled({}, p.env, { waitUntil: pr => pend.push(pr) }); await Promise.all(pend); }
  await new Promise(r => setTimeout(r, 50));
  const pb = p.env.DB.q("SELECT titulo, resolvido_ms FROM plt_problemas WHERE org_id=? AND chave='recebimento_parado'", inf)[0];
  assert.ok(pb, "registrou o aviso"); assert.match(pb.titulo, /Nenhuma mensagem do WhatsApp chegou há/);
  assert.equal(p.env.DB.q("SELECT COUNT(*) n FROM plt_problemas WHERE org_id=1 AND chave='recebimento_parado'")[0].n, 0, "a outra empresa (sem movimento) não recebe aviso falso");
  p.env.DB.prepare("INSERT INTO plt_zap_msgs(org_id,telefone,direcao,origem,texto,criado_ms) VALUES(?, '5521900', 'E','CLIENTE','voltou', ?)").bind(inf, agora + 12 * 3600000 - 60000).run();
  { const pend = []; await mod.default.scheduled({}, p.env, { waitUntil: pr => pend.push(pr) }); await Promise.all(pend); }
  await new Promise(r => setTimeout(r, 50));
  assert.ok(p.env.DB.q("SELECT resolvido_ms FROM plt_problemas WHERE org_id=? AND chave='recebimento_parado'", inf)[0].resolvido_ms, "resolveu sozinho quando as mensagens voltaram");
  delete p.env.__agora;
});

test("Financeiro — valores em centavos, OFX e CSV do banco sem duplicar, parcelas, recorrentes e relatório do mês", async () => {
  const f = await import("../src/financeiro.js");
  assert.equal(f.centavos("1.234,56"), 123456); assert.equal(f.centavos("1234.56"), 123456); assert.equal(f.centavos("R$ -12,30"), -1230);
  assert.equal(f.centavos("1.500"), 150000, "ponto de milhar"); assert.equal(f.centavos("abc"), null); assert.equal(f.centavos(10.1), 1010);
  const ofx = "OFXHEADER:100\n<OFX><BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20991005120000[-3:BRT]<TRNAMT>-150.00<FITID>A1<MEMO>CONTA LUZ ENEL</STMTTRN>" +
    "<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20991006<TRNAMT>980.50<FITID>A2<MEMO>PIX RECEBIDO JOAO</STMTTRN></BANKTRANLIST></OFX>";
  assert.deepEqual(f.lerOfx(ofx).map(i => [i.data, i.valor_cent]), [["2099-10-05", -15000], ["2099-10-06", 98050]]);
  const csv = "Data;Histórico;Valor\n07/10/2099;Aluguel loja;-2.000,00\n08/10/2099;Venda balcão;350,00\n";
  assert.deepEqual(f.lerCsv(csv).map(i => [i.data, i.valor_cent, i.descricao]), [["2099-10-07", -200000, "Aluguel loja"], ["2099-10-08", 35000, "Venda balcão"]]);
  assert.equal(f.categoriaProvavel("CONTA LUZ ENEL", "SAIDA"), "Água, luz, internet e telefone");

  const p = await criarPlataforma({ RESEND_API_KEY: "re_teste", EMAIL_REMETENTE: "DENIA <avisos@denia.test>" });
  p.env.__agora = () => Date.parse("2099-10-20T15:00:00Z");
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const base = "/api/orgs/1/fin";
  assert.equal((await p.req(base + "/lancamentos", { metodo: "POST", quem: "admin", corpo: { tipo: "SAIDA", descricao: "", valor: "10", data: "2099-10-01" } })).status, 400, "descrição obrigatória");
  assert.equal((await p.req(base + "/lancamentos", { metodo: "POST", quem: "admin", corpo: { tipo: "SAIDA", descricao: "x", valor: "0", data: "2099-10-01" } })).status, 400, "valor maior que zero");
  const imp = await p.req(base + "/importar", { metodo: "POST", quem: "admin", corpo: { conteudo: ofx } });
  assert.deepEqual([imp.dados.novos, imp.dados.repetidos], [2, 0]);
  const imp2 = await p.req(base + "/importar", { metodo: "POST", quem: "admin", corpo: { conteudo: ofx } });
  assert.deepEqual([imp2.dados.novos, imp2.dados.repetidos], [0, 2], "importar o mesmo extrato de novo não duplica");
  assert.equal((await p.req(base + "/importar", { metodo: "POST", quem: "admin", corpo: { conteudo: csv } })).dados.novos, 2);
  // Conta a pagar vencida e uma compra parcelada em 3x (R$ 100,00 → 33,34 + 33,33 + 33,33).
  assert.equal((await p.req(base + "/lancamentos", { metodo: "POST", quem: "admin", corpo: { tipo: "SAIDA", descricao: "Fornecedor peças", valor: "500,00", data: "2099-10-10" } })).status, 201);
  const parc = await p.req(base + "/lancamentos", { metodo: "POST", quem: "admin", corpo: { tipo: "SAIDA", descricao: "Compra notebook", valor: "100,00", data: "2099-10-31", parcelas: 3, pago: true } });
  assert.equal(parc.dados.ids.length, 3);
  const parcelas = p.env.DB.q("SELECT data, valor_cent, pago FROM fin_lanc WHERE descricao LIKE 'Compra notebook%' ORDER BY data");
  assert.deepEqual(parcelas.map(x => x.data), ["2099-10-31", "2099-11-30", "2099-12-31"], "dia 31 vira o último dia do mês");
  assert.equal(parcelas.reduce((s, x) => s + x.valor_cent, 0), 10000, "a soma das parcelas fecha o valor exato");
  // Recorrente: cria a conta do mês uma vez só.
  assert.equal((await p.req(base + "/recorrentes", { metodo: "POST", quem: "admin", corpo: { tipo: "SAIDA", descricao: "Internet", valor: "99,90", dia: 15 } })).status, 201);
  await p.req(base + "/resumo?mes=2099-10", { quem: "admin" });
  assert.equal(p.env.DB.q("SELECT COUNT(*) n FROM fin_lanc WHERE descricao='Internet'")[0].n, 1, "recorrente não duplica");

  const r = (await p.req(base + "/resumo?mes=2099-10", { quem: "admin" })).dados;
  assert.equal(r.totais.entradas, 98050 + 35000);
  assert.equal(r.totais.saidas, 15000 + 200000 + 3334, "só o que foi pago entra nas saídas");
  assert.equal(r.totais.a_pagar, 50000 + 9990);
  assert.equal(r.totais.vencidas_pagar, 50000 + 9990, "vencidas antes de hoje (dia 20)");
  assert.equal(r.serie.length, 6); assert.equal(r.serie[5].mes, "2099-10");
  assert.ok(r.categorias.some(c => c.categoria === "Aluguel e condomínio" && c.valor_cent === 200000));
  // Pagar a conta e desfazer.
  const forn = p.env.DB.q("SELECT id FROM fin_lanc WHERE descricao='Fornecedor peças'")[0].id;
  await p.req(`${base}/lancamentos/${forn}/pagar`, { metodo: "POST", quem: "admin", corpo: { forma: "Pix" } });
  assert.equal((await p.req(base + "/resumo?mes=2099-10", { quem: "admin" })).dados.totais.a_pagar, 9990);
  // PDF e CSV.
  const pdf = await p.req(base + "/relatorio.pdf?mes=2099-10", { quem: "admin" });
  assert.equal(pdf.r.headers.get("content-type"), "application/pdf");
  assert.match(await pdf.r.text(), /^%PDF/);
  const csvOut = await (await p.req(base + "/exportar.csv?mes=2099-10", { quem: "admin" })).r.text();
  assert.match(csvOut, /Aluguel loja;Aluguel e condomínio;2000,00;Pago/);
  // Dia 1 do mês seguinte: e-mail com o PDF para o dono, uma vez só.
  p.env.__agora = () => Date.parse("2099-11-01T12:00:00Z");
  const mod = await import("../src/worker.js");
  const rodar = async () => { const pend = []; await mod.default.scheduled({}, p.env, { waitUntil: pr => pend.push(pr) }); await Promise.all(pend); };
  await rodar(); await rodar();
  const fin = p.emails.filter(e => /resumo financeiro de outubro de 2099/.test(e.subject));
  assert.equal(fin.length, 1, "um e-mail só, mesmo com o cron rodando de novo");
  assert.equal(fin[0].attachments[0].filename, "financeiro-2099-10.pdf");
  assert.match(fin[0].text, /Entradas recebidas: R\$\s?1\.330,50/);
  assert.equal(p.env.DB.q("SELECT COUNT(*) n FROM fin_lanc WHERE descricao='Internet'")[0].n, 2, "a internet de novembro foi criada");
  delete p.env.__agora;
});

test("Fotos e vídeos do serviço: o nome do arquivo sempre leva o serviço e o bairro", async () => {
  const { nomeComServicoEBairro } = await import("../src/marketing.js");
  assert.equal(nomeComServicoEBairro("lavagem-colchao-casal", { servico: "Lavagem de colchão", bairro: "Copacabana" }), "lavagem-colchao-casal-copacabana", "a IA esqueceu o bairro: entra");
  assert.equal(nomeComServicoEBairro("", { servico: "Lavagem de colchão", bairro: "Copacabana" }), "lavagem-de-colchao-copacabana", "sem nome da IA: serviço + bairro");
  assert.equal(nomeComServicoEBairro("lavagem-colchao-copacabana-rj", { servico: "x", bairro: "Copacabana" }), "lavagem-colchao-copacabana-rj", "já tinha o bairro: fica como a IA fez");
  assert.equal(nomeComServicoEBairro("conserto-tv", { cidade: "Niterói" }), "conserto-tv-niteroi", "sem bairro, vale a cidade");
});

test("Financeiro sem erros — extrato do banco (OFX/CSV), resumo pelo caixa, contas fixas sem buracos e sem semanas passadas", async () => {
  const f = await import("../src/financeiro.js");
  assert.equal(f.centavos("(1.234,56)"), -123456, "negativo entre parênteses");
  // OFX: o valor vem sempre com decimal, nunca com milhar.
  const ofx = "<OFX><STMTTRN><DTPOSTED>20991003<TRNAMT>-50.000<MEMO>TARIFA</STMTTRN>" +
    "<STMTTRN><DTPOSTED>20991004<TRNAMT>-10.00<MEMO>PIX ENVIADO ANA</STMTTRN><STMTTRN><DTPOSTED>20991004<TRNAMT>-10.00<MEMO>PIX ENVIADO ANA</STMTTRN></OFX>";
  const lo = f.lerOfx(ofx);
  assert.deepEqual(lo.map(i => i.valor_cent), [-5000, -1000, -1000], "-50.000 no OFX é R$ 50,00");
  assert.notEqual(lo[1].chave, lo[2].chave, "dois Pix iguais no mesmo dia são dois lançamentos");
  // CSV: linhas de saldo ficam de fora, "D" no fim é saída, data com traço e lançamentos iguais no mesmo dia.
  const csv = "Data;Lançamento;Valor\n01-10-2099;SALDO ANTERIOR;5.000,00\n02-10-2099;PAGTO BOLETO;150,00 D\n02-10-2099;CAFE;12,00 D\n02-10-2099;CAFE;12,00 D\n03-10-2099;S A L D O;4.826,00\n";
  assert.deepEqual(f.lerCsv(csv).map(i => [i.data, i.valor_cent, i.descricao]), [["2099-10-02", -15000, "PAGTO BOLETO"], ["2099-10-02", -1200, "CAFE"], ["2099-10-02", -1200, "CAFE"]]);

  const p = await criarPlataforma();
  let agora = Date.parse("2099-08-10T15:00:00Z");
  p.env.__agora = () => agora;
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const F = "/api/orgs/1/fin";
  const ok = async (caminho, op = {}) => { const r = await p.req(caminho, { quem: "admin", ...op }); assert.ok(r.status < 300, `${caminho}: ${r.status} ${JSON.stringify(r.dados)}`); return r.dados; };
  const imp = await ok(F + "/importar", { metodo: "POST", corpo: { conteudo: csv } });
  assert.deepEqual([imp.novos, imp.repetidos], [3, 0], "os dois cafés entram");
  assert.deepEqual([(await ok(F + "/importar", { metodo: "POST", corpo: { conteudo: csv } })).novos], [0], "importar de novo não duplica");

  // Conta fixa mensal criada em agosto; o servidor só volta a olhar em outubro: setembro não pode sumir.
  await ok(F + "/recorrentes", { metodo: "POST", corpo: { tipo: "SAIDA", descricao: "Internet fibra", valor: "100", dia: 15 } });
  agora = Date.parse("2099-10-20T15:00:00Z");
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  await ok(F + "/resumo?mes=2099-10");
  assert.deepEqual(p.env.DB.q("SELECT data FROM fin_lanc WHERE descricao='Internet fibra' ORDER BY data").map(x => x.data), ["2099-08-15", "2099-09-15", "2099-10-15"]);
  // Pausada em outubro e religada em dezembro: novembro (pausado) não vira conta.
  const rid = p.env.DB.q("SELECT id FROM fin_recorrente WHERE descricao='Internet fibra'")[0].id;
  await ok(`${F}/recorrentes/${rid}`, { metodo: "PUT", corpo: { ativo: false } });
  agora = Date.parse("2099-12-05T15:00:00Z");
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  await ok(`${F}/recorrentes/${rid}`, { metodo: "PUT", corpo: { ativo: true } });
  await ok(F + "/resumo?mes=2099-12");
  assert.deepEqual(p.env.DB.q("SELECT data FROM fin_lanc WHERE descricao='Internet fibra' ORDER BY data").map(x => x.data), ["2099-08-15", "2099-09-15", "2099-10-15", "2099-12-15"]);

  // Lançamento novo "toda semana": as próximas semanas do mês nascem também, a partir do dia escolhido.
  await ok(F + "/lancamentos", { metodo: "POST", corpo: { tipo: "SAIDA", descricao: "Diarista", valor: "120", data: "2099-12-08", frequencia: "semanal" } });
  assert.deepEqual(p.env.DB.q("SELECT data FROM fin_lanc WHERE descricao='Diarista' ORDER BY data").map(x => x.data), ["2099-12-08", "2099-12-15", "2099-12-22", "2099-12-29"]);

  // Resumo pelo caixa: conta que vencia em novembro e foi paga em dezembro, com juros, conta em dezembro pelo valor pago.
  const atras = (await ok(F + "/lancamentos", { metodo: "POST", corpo: { tipo: "SAIDA", descricao: "Aluguel do depósito", valor: "1.000,00", data: "2099-11-25" } })).ids[0];
  assert.equal((await ok(F + "/resumo?mes=2099-11")).totais.vencidas_pagar, 100000);
  await ok(`${F}/lancamentos/${atras}/pagar`, { metodo: "POST", corpo: { data: "2099-12-02", valor_pago: "1.020,00", forma: "Pix" } });
  const nov = (await ok(F + "/resumo?mes=2099-11")).totais, dez = await ok(F + "/resumo?mes=2099-12");
  assert.deepEqual([nov.saidas, nov.a_pagar], [0, 0], "novembro: nem em aberto, nem pago (o dinheiro saiu em dezembro)");
  assert.equal(dez.totais.saidas, 102000, "dezembro: o valor pago, com juros");
  assert.equal(dez.serie.find(s => s.mes === "2099-11").saidas, 0);
  assert.equal(dez.serie.find(s => s.mes === "2099-12").saidas, 102000, "o gráfico bate com o resumo");
  // Uma rota que não existe não pode apagar nem editar o lançamento.
  assert.equal((await p.req(`${F}/lancamentos/${atras}/qualquer`, { metodo: "DELETE", quem: "admin" })).status, 404);
  assert.equal(p.env.DB.q("SELECT COUNT(*) n FROM fin_lanc WHERE id=?", atras)[0].n, 1);
  delete p.env.__agora;
});

test("Administração — banco e caixa, aluguéis com atraso, relatório no layout aprovado, agenda, manutenção, calendário e importação da Central", async () => {
  const p = await criarPlataforma({ RESEND_API_KEY: "re_teste", EMAIL_REMETENTE: "DENIA <avisos@denia.test>" });
  p.env.__agora = () => Date.parse("2099-10-20T15:00:00Z"); // 12:00 em Brasília
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const A = "/api/orgs/1/adm", F = "/api/orgs/1/fin";
  const ok = async (caminho, op = {}) => { const r = await p.req(caminho, { quem: "admin", ...op }); assert.ok(r.status < 300, `${caminho}: ${r.status} ${JSON.stringify(r.dados)}`); return r.dados; };
  await ok(A + "/config", { metodo: "PUT", corpo: { perfil: "comercial", resumo_diario: true, hora_resumo: 8, assinaturas: "Administradora|Proprietário", cidade: "Rio de Janeiro" } });
  assert.ok((await ok(F + "/opcoes")).categorias.ENTRADA.includes("Aluguéis recebidos"), "categorias do perfil no financeiro");
  // Banco com saldo conhecido em 30/09 e o caixa (dinheiro em espécie).
  assert.equal((await p.req(A + "/contas", { metodo: "POST", quem: "admin", corpo: { nome: "C6", tipo: "BANCO", saldo: "1.000,00" } })).status, 400, "precisa do dia do saldo");
  const banco = (await ok(A + "/contas", { metodo: "POST", corpo: { nome: "C6 Bank", tipo: "BANCO", saldo: "1.000,00", saldo_em: "2099-09-30" } })).id;
  const caixa = (await ok(A + "/contas", { metodo: "POST", corpo: { nome: "Caixa", tipo: "CAIXA", saldo: "0", saldo_em: "2099-09-30" } })).id;
  // Dois locatários: as cobranças de outubro nascem sozinhas no Financeiro (uma vez só).
  const la = (await ok(A + "/locatarios", { metodo: "POST", corpo: { nome: "Loja A", unidade: "Stand 01", aluguel: "2.000,00", dia_venc: 5, multa_pct: 10, juros_pct: 1, inicio: "2099-01-01" } })).id;
  await ok(A + "/locatarios", { metodo: "POST", corpo: { nome: "Loja B", unidade: "Sala 02", aluguel: "1000", dia_venc: 1, multa_pct: 10, juros_pct: 1 } });
  await ok(A + "/locatarios/gerar", { metodo: "POST" });
  assert.equal(p.env.DB.q("SELECT COUNT(*) n FROM fin_lanc WHERE origem='aluguel'")[0].n, 2);
  const locs = (await ok(A + "/locatarios")).locatarios;
  const lb = locs.find(l => l.nome === "Loja B");
  assert.deepEqual([lb.em_aberto[0].dias, lb.em_aberto[0].multa, lb.em_aberto[0].juros, lb.em_aberto[0].total], [19, 10000, 633, 110633], "multa 10% + juros 1% ao mês proporcional");
  // Loja A paga em dinheiro com 7 dias de atraso, sem multa; 1.500 do caixa vão para o banco.
  const cobA = p.env.DB.q("SELECT id FROM fin_lanc WHERE locatario_id=?", la)[0].id;
  await ok(`${F}/lancamentos/${cobA}/pagar`, { metodo: "POST", corpo: { data: "2099-10-12", forma: "Dinheiro" } });
  await ok(A + "/contas/transferir", { metodo: "POST", corpo: { de_id: caixa, para_id: banco, valor: "1.500,00", data: "2099-10-15" } });
  assert.equal((await p.req(A + "/contas/transferir", { metodo: "POST", quem: "admin", corpo: { de_id: caixa, para_id: caixa, valor: "1" } })).status, 400);
  await ok(F + "/lancamentos", { metodo: "POST", corpo: { tipo: "SAIDA", descricao: "Conta de luz", valor: "300", data: "2099-10-10", pago: true, forma: "Pix", categoria: "Energia" } });
  await ok(F + "/lancamentos", { metodo: "POST", corpo: { tipo: "SAIDA", descricao: "Pix para o sócio", valor: "100", data: "2099-10-18", pago: true, categoria: "Retirada dos sócios" } });
  await ok(F + "/lancamentos", { metodo: "POST", corpo: { tipo: "ENTRADA", descricao: "Reembolso antigo", valor: "500", data: "2099-09-05" } });
  // Editar e apagar no financeiro (PUT e DELETE passam pela API).
  const tmp = (await ok(F + "/lancamentos", { metodo: "POST", corpo: { tipo: "SAIDA", descricao: "Lançado errado", valor: "1", data: "2099-10-02" } })).ids[0];
  await ok(`${F}/lancamentos/${tmp}`, { metodo: "PUT", corpo: { descricao: "Corrigido" } });
  assert.equal(p.env.DB.q("SELECT descricao FROM fin_lanc WHERE id=?", tmp)[0].descricao, "Corrigido");
  await ok(`${F}/lancamentos/${tmp}`, { metodo: "DELETE" });
  assert.equal(p.env.DB.q("SELECT COUNT(*) n FROM fin_lanc WHERE id=?", tmp)[0].n, 0);
  // Obrigação de manutenção feita: vai para o histórico e a despesa entra no financeiro.
  const rot = await ok(A + "/rotinas");
  assert.ok(rot.modelos.find(m => m.titulo === "Extintores: recarga e manutenção").sugerido);
  assert.equal((await ok(A + "/rotinas/modelos", { metodo: "POST", corpo: { titulos: ["Extintores: recarga e manutenção", "Dedetização e desratização"] } })).adicionadas, 2);
  assert.equal((await ok(A + "/rotinas/modelos", { metodo: "POST", corpo: { titulos: ["Dedetização e desratização"] } })).adicionadas, 0, "não duplica");
  const ext = p.env.DB.q("SELECT id FROM adm_rotinas WHERE titulo LIKE 'Extintores%'")[0].id;
  const feito = await ok(`${A}/rotinas/${ext}/feito`, { metodo: "POST", corpo: { data: "2099-10-01", valor: "300", lancar: true, prestador: "CL Fire" } });
  assert.equal(feito.proxima, "2100-10-01");
  assert.equal((await ok(`${A}/servicos?rotina=${ext}`)).servicos[0].prestador, "CL Fire");

  const r = await ok(A + "/relatorio?mes=2099-10");
  assert.deepEqual([r.entrou, r.saiu, r.resultado], [200000, 70000, 130000]);
  assert.equal(r.banco_cent, 100000 - 30000 - 10000 - 30000 + 150000, "banco = saldo de 30/09 + o que andou, com o depósito do caixa");
  assert.equal(r.caixa_cent, 50000, "2.000 em dinheiro − 1.500 depositados");
  assert.deepEqual([r.receber.total_mes, r.receber.total_antes, r.receber.total], [100000, 50000, 150000]);
  assert.equal(r.atrasados.length, 1); assert.equal(r.atrasados[0].dias, 7);
  assert.ok(r.saidas.find(g => g.categoria === "Retirada dos sócios"));
  assert.ok(r.conferir.some(t => /em dinheiro/.test(t)), "pede para conferir onde está o dinheiro em espécie");
  const pdf = await p.req(A + "/relatorio.pdf?mes=2099-10", { quem: "admin" });
  assert.equal(pdf.r.headers.get("content-type"), "application/pdf");
  const txtPdf = Buffer.from(await pdf.r.arrayBuffer()).toString("latin1");
  for (const t of ["Entrou", "Saiu", "Resultado", "Saldo no banco", "Pagaram com atraso e sem juros", "TOTAL QUE DEIXOU DE SER COBRADO", "Administradora", "Pontos para conferir", "Explica", "Para onde foi o dinheiro"]) assert.ok(txtPdf.includes(t), "PDF tem " + t);
  assert.ok((txtPdf.match(/\/Type \/Page /g) || []).length >= 2, "explicação na página seguinte");

  // Agenda: aviso por e-mail no horário e repetição mensal.
  const ag = (await ok(A + "/agenda", { metodo: "POST", corpo: { titulo: "Vistoria dos bombeiros", data: "2099-10-20", hora: "13:00", aviso_min: 60, repetir: "mensal", local: "Portaria" } })).id;
  assert.equal((await p.req(A + "/agenda", { metodo: "POST", quem: "admin", corpo: { titulo: "x", data: "2099-10-20", hora: "25:00" } })).status, 400);
  await ok(A + "/documentos", { metodo: "POST", corpo: { titulo: "AVCB", vence_em: "2099-11-10", aviso_dias: 30 } });
  const dia = await ok(A + "/dia");
  assert.equal(dia.totais.agenda_hoje, 1);
  assert.ok(dia.documentos.some(d => d.titulo === "AVCB" && d.dias === 21));
  assert.ok(dia.contas.some(c => c.contato === "Loja B" && c.vencida));
  assert.ok(dia.saldos.find(s => s.nome === "Caixa"));
  const mod = await import("../src/worker.js");
  const rodar = async () => { const pend = []; await mod.default.scheduled({}, p.env, { waitUntil: pr => pend.push(pr) }); await Promise.all(pend); };
  await rodar(); await rodar();
  assert.equal(p.emails.filter(e => /^Lembrete: Vistoria dos bombeiros às 13:00/.test(e.subject)).length, 1, "um aviso só");
  const resumo = p.emails.filter(e => /^DENIA — seu dia 20\/10\/2099/.test(e.subject));
  assert.equal(resumo.length, 1, "resumo do dia uma vez só");
  assert.match(resumo[0].text, /Vistoria dos bombeiros/); assert.match(resumo[0].text, /AVCB/);
  const f2 = await ok(`${A}/agenda/${ag}/feito`, { metodo: "POST", corpo: {} });
  assert.equal(f2.proximo.data, "2099-11-20");
  // Calendário para assinar no celular (com alarmes).
  const cal = await ok(A + "/ical", { metodo: "POST" });
  const ics = await p.req(cal.caminho);
  assert.equal(ics.r.headers.get("content-type"), "text/calendar; charset=utf-8");
  const icsTxt = await ics.r.text();
  assert.match(icsTxt, /SUMMARY:Vistoria dos bombeiros/); assert.match(icsTxt, /Manutenção: Extintores/); assert.match(icsTxt, /BEGIN:VALARM/); assert.match(icsTxt, /Vence: AVCB/);
  assert.equal((await p.req("/adm/ical/" + "x".repeat(30) + ".ics")).status, 404);

  // Equipe: vê agenda e manutenção, não vê dinheiro.
  const add = await p.req("/api/orgs/1/membros", { metodo: "POST", quem: "admin", corpo: { nome: "Lia", email: "lia@adm.test", papel: "AGENTE" } });
  p.env.DB.prepare("UPDATE plt_usuarios SET trocar_senha=0 WHERE email='lia@adm.test'").run();
  await p.entrar("lia", "lia@adm.test", add.dados.senha_temporaria);
  const diaLia = await p.req(A + "/dia", { quem: "lia" });
  assert.equal(diaLia.status, 200); assert.equal(diaLia.dados.contas.length, 0); assert.equal(diaLia.dados.saldos.length, 0);
  assert.equal((await p.req(A + "/contas", { quem: "lia" })).status, 403);
  assert.equal((await p.req(A + "/relatorio?mes=2099-10", { quem: "lia" })).status, 403);
  assert.equal((await p.req(A + "/rotinas", { quem: "lia" })).status, 200);

  // Importação da Central Administrativa: pode rodar duas vezes sem duplicar.
  const dados = {
    lojistas: { l1: { nome: "Barbearia", espacoTipo: "Stand", numero: "12", aluguel: 1500, diaVenc: 10, multa: 2, juros: 1, ativa: true } },
    cobrancas: { c1: { lojistaId: "l1", competencia: "2099-09", valor: 1500, venc: "2099-09-10", status: "recebida", recebidoEm: "2099-09-15", valorPago: 1500, forma: "Dinheiro", entregue: true, entregueEm: "2099-09-16", entreguePara: "Depósito no C6" },
      c2: { lojistaId: "l1", competencia: "2099-08", valor: 1500, venc: "2099-08-10", status: "isenta" } },
    contas: { k1: { desc: "Água", valor: 200, venc: "2099-09-20", status: "paga", pagoEm: "2099-09-20", categoria: "Água e esgoto", fornecedor: "Águas do Rio" } },
    movimentos: { m1: { tipo: "saida", desc: "Lâmpadas", valor: 50.5, data: "2099-09-21", forma: "Pix", categoria: "Manutenção" } },
    rotinas: { r1: { titulo: "Limpeza da caixa d'água", dias: 180, aviso: 15, ultima: "2099-06-01" } },
    servicos: { s1: { titulo: "Limpeza da caixa d'água", data: "2099-06-01", prestador: "Hidro", valor: 400, rotinaId: "r1" } },
    agenda: { a1: { titulo: "Reunião com contador", data: "2099-10-25", hora: "10:00" } },
    centros: { filha: { nome: "Filha", tipo: "Pessoa" } }
  };
  dados.contas.k2 = { desc: "Escola", valor: 900, venc: "2099-10-10", status: "aberta", categoria: "Escola", centroId: "filha" };
  const imp = await ok(A + "/importar", { metodo: "POST", corpo: { dados } });
  assert.deepEqual([imp.locatarios, imp.cobrancas, imp.contas, imp.movimentos, imp.rotinas, imp.servicos, imp.agenda, imp.transferencias, imp.ignorados, imp.centros], [1, 1, 2, 1, 1, 1, 1, 1, 1, 1]);
  const imp2 = await ok(A + "/importar", { metodo: "POST", corpo: { dados } });
  assert.deepEqual([imp2.cobrancas, imp2.contas, imp2.movimentos, imp2.servicos, imp2.agenda, imp2.transferencias], [0, 0, 0, 0, 0, 0], "não duplica");
  assert.equal(p.env.DB.q("SELECT COUNT(*) n FROM adm_locatarios WHERE nome='Barbearia'")[0].n, 1);
  assert.equal(p.env.DB.q("SELECT centro FROM fin_lanc WHERE descricao='Escola'")[0].centro, "Filha", "conta ligada ao centro de custo");
  const set = await ok(A + "/relatorio?mes=2099-09");
  assert.equal(set.entrou, 150000); assert.equal(set.saiu, 20000 + 5050);
  assert.equal(set.transferencias.length, 1, "o dinheiro depositado aparece como movimento entre contas, não como saída");
  delete p.env.__agora;
});

test("Financeiro completo — várias formas, categorias, contas que se repetem, meses futuros, fechamento, orçamento, recibo, isenção, cadastros e todas as empresas", async () => {
  const p = await criarPlataforma({ RESEND_API_KEY: "re_teste", EMAIL_REMETENTE: "DENIA <avisos@denia.test>" });
  p.env.__agora = () => Date.parse("2099-10-20T15:00:00Z");
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const A = "/api/orgs/1/adm", F = "/api/orgs/1/fin";
  const ok = async (caminho, op = {}) => { const r = await p.req(caminho, { quem: "admin", ...op }); assert.ok(r.status < 300, `${caminho}: ${r.status} ${JSON.stringify(r.dados)}`); return r.dados; };
  const banco = (await ok(A + "/contas", { metodo: "POST", corpo: { nome: "Banco", tipo: "BANCO", saldo: "0", saldo_em: "2099-09-30" } })).id;
  await ok(A + "/contas", { metodo: "POST", corpo: { nome: "Caixa", tipo: "CAIXA", saldo: "0", saldo_em: "2099-09-30" } });
  // Recebimento em duas formas: 2.000 em dinheiro + 1.400 no Pix → caixa e banco recebem cada parte.
  const id = (await ok(F + "/lancamentos", { metodo: "POST", corpo: { tipo: "ENTRADA", descricao: "Aluguel sala 3", valor: "3400", data: "2099-10-05" } })).ids[0];
  assert.equal((await p.req(`${F}/lancamentos/${id}/pagar`, { metodo: "POST", quem: "admin", corpo: { data: "2099-10-10", partes: [{ forma: "Dinheiro", valor: "2000" }, { forma: "Pix", valor: "-1" }] } })).status, 400);
  await ok(`${F}/lancamentos/${id}/pagar`, { metodo: "POST", corpo: { data: "2099-10-10", partes: [{ forma: "Dinheiro", valor: "2.000" }, { forma: "Pix", valor: "1.400" }] } });
  const l = (await ok(F + "/lancamentos?mes=2099-10")).lancamentos.find(x => x.id === id);
  assert.equal(l.forma, "Dinheiro + Pix"); assert.equal(l.partes.length, 2);
  const saldos = (await ok(A + "/contas?data=2099-10-31")).contas;
  assert.deepEqual(saldos.map(x => [x.nome, x.saldo_cent]).sort(), [["Banco", 140000], ["Caixa", 200000]]);
  // Categorias próprias: criar, renomear (leva os lançamentos) e ocultar.
  await ok(F + "/categorias", { metodo: "POST", corpo: { tipo: "SAIDA", nome: "Obras" } });
  assert.ok((await ok(F + "/opcoes")).categorias.SAIDA.includes("Obras"));
  await ok(F + "/lancamentos", { metodo: "POST", corpo: { tipo: "SAIDA", descricao: "Pintura", valor: "500", data: "2099-10-11", pago: true, categoria: "Obras" } });
  assert.equal((await ok(F + "/categorias", { metodo: "PUT", corpo: { tipo: "SAIDA", de: "Obras", nome: "Reformas" } })).alterados, 1);
  const op = await ok(F + "/opcoes");
  assert.ok(op.categorias.SAIDA.includes("Reformas") && !op.categorias.SAIDA.includes("Obras"));
  assert.ok((await ok(F + "/sugestoes")).sugestoes.some(x => x.descricao === "Pintura" && x.categoria === "Reformas"), "contas antigas para reaproveitar");
  // Contas que se repetem: trimestral e semanal; meses futuros mostram o previsto sem criar nada.
  await ok(F + "/recorrentes", { metodo: "POST", corpo: { tipo: "SAIDA", descricao: "Contador (trimestral)", valor: "900", dia: 10, frequencia: "trimestral", inicio_mes: "2099-10" } });
  await ok(F + "/recorrentes", { metodo: "POST", corpo: { tipo: "SAIDA", descricao: "Faxina", valor: "150", frequencia: "semanal", dia_semana: 5 } });
  assert.deepEqual(p.env.DB.q("SELECT data FROM fin_lanc WHERE descricao='Faxina' ORDER BY data").map(x => x.data), ["2099-10-23", "2099-10-30"],
    "cadastrada no dia 20: só as sextas daqui em diante (as que já passaram não viram contas vencidas)");
  const nov = await ok(F + "/lancamentos?mes=2099-11");
  assert.equal(nov.previstos.filter(x => x.descricao === "Faxina").length, 4);
  assert.ok(!nov.previstos.some(x => x.descricao.startsWith("Contador")), "trimestral não cai em novembro");
  assert.ok((await ok(F + "/lancamentos?mes=2100-01")).previstos.some(x => x.descricao.startsWith("Contador")), "cai em janeiro");
  assert.equal(p.env.DB.q("SELECT COUNT(*) n FROM fin_lanc WHERE data >= '2099-11-01'")[0].n, 0, "previsto não grava nada");
  assert.ok((await ok(F + "/resumo?mes=2099-11")).totais.previsto_pagar >= 60000);
  // Lançamento novo que repete todo ano.
  await ok(F + "/lancamentos", { metodo: "POST", corpo: { tipo: "SAIDA", descricao: "Seguro do prédio", valor: "2400", data: "2099-10-15", frequencia: "anual" } });
  assert.ok((await ok(F + "/lancamentos?mes=2100-10")).previstos.some(x => x.descricao === "Seguro do prédio"));
  assert.equal((await ok(F + "/lancamentos?mes=2099-10")).lancamentos.filter(x => x.descricao === "Seguro do prédio").length, 1, "não duplica o mês de hoje");
  // Fechamento: mês travado; reabrir exige motivo; tudo no histórico.
  await ok(F + "/lancamentos", { metodo: "POST", corpo: { tipo: "SAIDA", descricao: "Conta de setembro", valor: "80", data: "2099-09-20", pago: true } });
  assert.equal((await p.req(F + "/fechamento", { metodo: "POST", quem: "admin", corpo: { mes: "2099-10" } })).status, 400, "mês corrente não fecha");
  await ok(F + "/fechamento", { metodo: "POST", corpo: { mes: "2099-09", obs: "Conferido com o extrato" } });
  const set = p.env.DB.q("SELECT id FROM fin_lanc WHERE descricao='Conta de setembro'")[0].id;
  assert.equal((await p.req(`${F}/lancamentos/${set}`, { metodo: "DELETE", quem: "admin" })).status, 409);
  assert.equal((await p.req(F + "/lancamentos", { metodo: "POST", quem: "admin", corpo: { tipo: "SAIDA", descricao: "x", valor: "1", data: "2099-09-02" } })).status, 409);
  assert.equal((await p.req(F + "/fechamento", { metodo: "POST", quem: "admin", corpo: { mes: "2099-09", reabrir: true } })).status, 400, "sem motivo não reabre");
  await ok(F + "/fechamento", { metodo: "POST", corpo: { mes: "2099-09", reabrir: true, motivo: "Faltou lançar comprovante" } });
  await ok(`${F}/lancamentos/${set}`, { metodo: "PUT", corpo: { valor: "85" } });
  const hist = (await ok(F + "/historico")).historico.map(x => x.acao);
  for (const a of ["fechou o mês", "reabriu o mês", "editou", "recebeu", "renomeou categoria"]) assert.ok(hist.includes(a), "histórico: " + a);
  // Orçamento por categoria x realizado.
  await ok(F + "/orcamento", { metodo: "PUT", corpo: { itens: [{ tipo: "SAIDA", categoria: "Reformas", valor: "300" }] } });
  assert.deepEqual((await ok(F + "/resumo?mes=2099-10")).orcamento.map(o => [o.categoria, o.valor_cent, o.realizado]), [["Reformas", 30000, 50000]]);
  // Locatário semanal, isenção de um mês e recibo enviado só ao e-mail do locatário.
  await ok(A + "/locatarios", { metodo: "POST", corpo: { nome: "Lan House", unidade: "Stand 31", aluguel: "1750", periodicidade: "semanal", dia_semana: 1, email: "lan@loja.test" } });
  assert.equal(p.env.DB.q("SELECT COUNT(*) n FROM fin_lanc WHERE contato='Lan House' AND competencia='2099-10'")[0].n, 4, "4 segundas-feiras");
  const lb = (await ok(A + "/locatarios", { metodo: "POST", corpo: { nome: "Loja B", aluguel: "1000", dia_venc: 10 } })).id;
  assert.equal((await ok(`${A}/locatarios/${lb}/isentar`, { metodo: "POST", corpo: { mes: "2099-10", motivo: "Obra na loja" } })).removidas, 1);
  await ok(A + "/locatarios/gerar?mes=2099-10", { metodo: "POST" });
  assert.equal(p.env.DB.q("SELECT COUNT(*) n FROM fin_lanc WHERE locatario_id=?", lb)[0].n, 0, "isento não volta");
  const seg = p.env.DB.q("SELECT id FROM fin_lanc WHERE contato='Lan House' ORDER BY data LIMIT 1")[0].id;
  await ok(`${F}/lancamentos/${seg}/pagar`, { metodo: "POST", corpo: { data: "2099-10-02", forma: "Pix" } });
  const rec = await p.req(`${A}/recibo/${seg}`, { quem: "admin" });
  assert.equal(rec.r.headers.get("content-type"), "application/pdf");
  assert.match(Buffer.from(await rec.r.arrayBuffer()).toString("latin1"), /mil setecentos e cinquenta reais/);
  const env1 = await ok(`${A}/recibo/${seg}/enviar`, { metodo: "POST", corpo: { para: "outro@x.test" } });
  assert.equal(env1.para, "lan@loja.test"); assert.equal(p.emails.at(-1).to[0], "lan@loja.test", "nunca para um e-mail digitado");
  // Cadastros (fornecedor e centro de custo) aparecem nas opções do financeiro.
  await ok(A + "/cadastros", { metodo: "POST", corpo: { tipo: "FORNECEDOR", nome: "Rei do Ar", subtipo: "Ar-condicionado", telefone: "21999990000", pix: "chave@pix" } });
  await ok(A + "/cadastros", { metodo: "POST", corpo: { tipo: "CENTRO", nome: "Apto 302", subtipo: "Apartamento" } });
  const op2 = await ok(F + "/opcoes");
  assert.equal(op2.fornecedores[0].nome, "Rei do Ar"); assert.equal(op2.centros[0].nome, "Apto 302");
  // Pago fora da conta: não entra no que saiu, mas aparece como observação; pontos escritos à mão saem no relatório.
  const antes = (await ok(A + "/relatorio?mes=2099-10")).saiu;
  await ok(F + "/lancamentos", { metodo: "POST", corpo: { tipo: "SAIDA", descricao: "Aluguel do imóvel", valor: "30000", data: "2099-10-30", pago: true, fora_conta: true } });
  await ok(A + "/relatorio-notas", { metodo: "PUT", corpo: { mes: "2099-10", texto: "Confirmar a transferência AZYP" } });
  const rel10 = await ok(A + "/relatorio?mes=2099-10");
  assert.equal(rel10.saiu, antes, "fora da conta não soma");
  assert.equal(rel10.fora_conta[0].valor_cent, 3000000); assert.equal(rel10.notas, "Confirmar a transferência AZYP");
  const pdfP = Buffer.from(await (await p.req(A + "/relatorio.pdf?mes=2099-10", { quem: "admin" })).r.arrayBuffer()).toString("latin1");
  for (const t of ["Confirmar a transfer", "Pago fora da conta", "Pagaram com atraso", "Por forma de pagamento"]) assert.ok(pdfP.includes(t), "PDF: " + t);
  // Relatório de um período (trimestre) em PDF e planilha.
  const tri = await ok(A + "/relatorio?de=2099-08-01&ate=2099-10-31");
  assert.equal(tri.periodo, true); assert.equal(tri.inicio, "2099-08-01");
  assert.equal((await p.req(A + "/relatorio?de=2099-10-31&ate=2099-08-01", { quem: "admin" })).status, 400);
  const xl = await p.req(A + "/relatorio.xlsx?de=2099-08-01&ate=2099-10-31", { quem: "admin" });
  assert.match(xl.r.headers.get("content-type"), /spreadsheetml/);
  assert.match(Buffer.from(await xl.r.arrayBuffer()).toString("latin1"), /^PK/);
  // Todas as empresas de quem administra várias.
  const cons = await ok("/api/adm/consolidado?mes=2099-10");
  assert.ok(cons.empresas.length >= 1); assert.equal(typeof cons.empresas[0].resultado, "number");
  delete p.env.__agora;
});


test("Agenda executiva — escrever o compromisso, responsável, tarefas, Google Agenda, todas as empresas e avisos", async () => {
  const p = await criarPlataforma({ RESEND_API_KEY: "re_teste", EMAIL_REMETENTE: "DENIA <avisos@denia.test>" });
  p.env.__agora = () => Date.parse("2099-10-20T11:00:00Z"); // 08:00 em Brasília, terça-feira
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const A = "/api/orgs/1/adm";
  const ok = async (caminho, op = {}) => { const r = await p.req(caminho, { quem: "admin", ...op }); assert.ok(r.status < 300, `${caminho}: ${r.status} ${JSON.stringify(r.dados)}`); return r.dados; };
  const add = await p.req("/api/orgs/1/membros", { metodo: "POST", quem: "admin", corpo: { nome: "Mirella", email: "mirella@adm.test", papel: "AGENTE" } });
  const mirella = add.dados.usuario_id;
  // Escrito do jeito que se fala.
  const c1 = await ok(A + "/agenda/texto", { metodo: "POST", corpo: { texto: "Reunião com o contador sexta às 14h30 no escritório", responsavel_id: mirella } });
  assert.deepEqual([c1.titulo, c1.data, c1.hora, c1.local], ["Reunião com o contador", "2099-10-23", "14:30", "escritório"]);
  assert.equal((await p.req(A + "/agenda/texto", { metodo: "POST", quem: "admin", corpo: { texto: "comprar lâmpadas" } })).status, 400);
  await ok(A + "/agenda", { metodo: "POST", corpo: { titulo: "Visita do eletricista", data: "2099-10-20", hora: "09:00", aviso_min: 60 } });
  const ag = (await ok(A + "/agenda?de=2099-10-01&ate=2099-10-31")).itens;
  assert.equal(ag.find(x => x.titulo === "Reunião com o contador").responsavel_nome, "Mirella");
  assert.ok((await ok(A + "/equipe")).equipe.some(x => x.nome === "Mirella"));
  // Tarefas: checklist, prazo, cobrar retorno.
  const t1 = (await ok(A + "/tarefas", { metodo: "POST", corpo: { titulo: "Orçamento da pintura", prazo: "2099-10-20", acompanhar_em: "2099-10-20", responsavel_id: mirella, checklist: ["Pedir 3 orçamentos", "Comparar"] } })).id;
  await ok(A + "/tarefas/texto", { metodo: "POST", corpo: { texto: "renovar seguro do prédio dia 30" } });
  let tfs = (await ok(A + "/tarefas")).tarefas;
  assert.equal(tfs.find(x => x.id === t1).checklist.length, 2);
  assert.equal(tfs.find(x => x.titulo === "Renovar seguro do prédio").prazo, "2099-10-30");
  await ok(`${A}/tarefas/${t1}`, { metodo: "PUT", corpo: { checklist: [{ t: "Pedir 3 orçamentos", ok: true }, { t: "Comparar", ok: false }] } });
  assert.equal((await ok(A + "/tarefas")).tarefas.find(x => x.id === t1).checklist[0].ok, true);
  const dia = await ok(A + "/dia");
  assert.ok(dia.tarefas.some(x => x.id === t1 && x.cobrar));
  // Google Agenda pelo endereço secreto (.ics): traz, repete semanalmente e apaga o que sumiu.
  const ics = ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:g1@google.com", "DTSTART;TZID=America/Sao_Paulo:20991021T100000", "DTEND;TZID=America/Sao_Paulo:20991021T110000", "SUMMARY:Dentista", "END:VEVENT",
    "BEGIN:VEVENT", "UID:g2@google.com", "DTSTART;VALUE=DATE:20991022", "SUMMARY:Feriado da firma", "END:VEVENT",
    "BEGIN:VEVENT", "UID:g3@google.com", "DTSTART:20991020T120000Z", "RRULE:FREQ=WEEKLY;COUNT=3", "SUMMARY:Reunião semanal", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  p.web = { "https://calendar.google.com/calendar/ical/x/private-abc/basic.ics": ics };
  const cfg = await ok(A + "/config", { metodo: "PUT", corpo: { gcal_url: "https://calendar.google.com/calendar/ical/x/private-abc/basic.ics", resumo_diario: true } });
  assert.equal(cfg.google.ok, true);
  const doGoogle = p.env.DB.q("SELECT titulo, data, hora FROM adm_agenda WHERE origem='google' ORDER BY data, titulo");
  assert.deepEqual(doGoogle.map(x => [x.titulo, x.data, x.hora]), [["Reunião semanal", "2099-10-20", "09:00"], ["Dentista", "2099-10-21", "10:00"], ["Feriado da firma", "2099-10-22", null], ["Reunião semanal", "2099-10-27", "09:00"], ["Reunião semanal", "2099-11-03", "09:00"]]);
  const idG = p.env.DB.q("SELECT id FROM adm_agenda WHERE titulo='Dentista'")[0].id;
  assert.equal((await p.req(`${A}/agenda/${idG}`, { metodo: "PUT", quem: "admin", corpo: { titulo: "x" } })).status, 409, "o que vem do Google se altera no Google");
  p.web["https://calendar.google.com/calendar/ical/x/private-abc/basic.ics"] = ics.replace(/BEGIN:VEVENT\r\nUID:g1[\s\S]*?END:VEVENT\r\n/, "");
  await ok(A + "/gcal/sincronizar", { metodo: "POST" });
  assert.equal(p.env.DB.q("SELECT COUNT(*) n FROM adm_agenda WHERE titulo='Dentista'")[0].n, 0, "apagado no Google, sai da DENIA");
  // Todas as empresas: a agenda de cada uma junta.
  const ger = await ok("/api/adm/agenda-geral?de=2099-10-20&ate=2099-10-31");
  assert.ok(ger.itens.some(x => x.titulo === "Reunião com o contador" && x.empresa));
  assert.ok(ger.itens.some(x => x.tarefa && x.titulo === "Renovar seguro do prédio"));
  // Avisos: o responsável recebe por e-mail; o resumo do dia inclui as tarefas.
  p.env.__agora = () => Date.parse("2099-10-20T11:05:00Z");
  const mod = await import("../src/worker.js");
  const rodar = async () => { const pend = []; await mod.default.scheduled({}, p.env, { waitUntil: pr => pend.push(pr) }); await Promise.all(pend); };
  await rodar(); await rodar();
  assert.equal(p.emails.filter(e => /^Lembrete: Visita do eletricista às 09:00/.test(e.subject)).length >= 1, true);
  const cobrar = p.emails.filter(e => /^Cobrar retorno hoje: Orçamento da pintura/.test(e.subject));
  assert.ok(cobrar.some(e => e.to.includes("mirella@adm.test")), "vai para o responsável");
  assert.equal(new Set(cobrar.map(e => e.to[0])).size, cobrar.length, "uma vez por pessoa");
  const resumo = p.emails.filter(e => /^DENIA — seu dia 20\/10\/2099/.test(e.subject));
  assert.equal(resumo.length >= 1, true); assert.match(resumo[0].text, /Sem horário \(tarefas e lembretes\)[\s\S]*Orçamento da pintura · Mirella \[T1\]/); assert.doesNotMatch(resumo[0].text, /\*/);
  delete p.env.__agora;
});

test("Financeiro — fluxo de caixa de 12 meses, reajuste pelo índice do Banco Central, comprovante anexado e extrato por foto", async () => {
  const p = await criarPlataforma();
  p.env.__agora = () => Date.parse("2099-10-20T15:00:00Z");
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const A = "/api/orgs/1/adm", F = "/api/orgs/1/fin";
  const ok = async (caminho, op = {}) => { const r = await p.req(caminho, { quem: "admin", ...op }); assert.ok(r.status < 300, `${caminho}: ${r.status} ${JSON.stringify(r.dados)}`); return r.dados; };
  await ok(A + "/contas", { metodo: "POST", corpo: { nome: "Banco", tipo: "BANCO", saldo: "1.000,00", saldo_em: "2099-10-19" } });
  await ok(F + "/recorrentes", { metodo: "POST", corpo: { tipo: "SAIDA", descricao: "Folha", valor: "3000", dia: 5, frequencia: "mensal" } });
  const loc = (await ok(A + "/locatarios", { metodo: "POST", corpo: { nome: "Loja A", aluguel: "2000", dia_venc: 10, reajuste_mes: 11, indice: "IGP-M" } })).id;
  // Fluxo: saldo de hoje + o que vai entrar e sair, mês a mês; avisa o primeiro mês que fica negativo.
  const fl = await ok(F + "/fluxo?meses=12");
  assert.equal(fl.saldo_hoje, 100000); assert.equal(fl.meses.length, 12);
  assert.equal(fl.meses[1].entradas, 200000); assert.equal(fl.meses[1].saidas, 300000);
  assert.ok(fl.primeiro_mes_negativo, "a folha é maior que o aluguel: aparece o mês negativo");
  // Reajuste: IGP-M acumulado dos 12 meses anteriores. Em 20/10 o índice de outubro ainda não saiu: usa 10/2098 a 09/2099.
  const valores = [0.5, 0.4, -0.2, 0.3, 0.6, 0.1, 0.2, 0.3, 0.4, 0.5, 0.2, 0.3];
  const meses = ["10/2098", "11/2098", "12/2098", "01/2099", "02/2099", "03/2099", "04/2099", "05/2099", "06/2099", "07/2099", "08/2099", "09/2099"];
  p.web = { "https://api.bcb.gov.br/dados/serie/bcdata.sgs.189/dados?formato=json&dataInicial=01/10/2098&dataFinal=01/09/2099": JSON.stringify(meses.map((m, i) => ({ data: "01/" + m, valor: String(valores[i]) }))) };
  const rj = await ok(`${A}/locatarios/${loc}/reajuste?indice=IGP-M`);
  const esperado = (valores.reduce((a, v) => a * (1 + v / 100), 1) - 1) * 100;
  assert.ok(Math.abs(rj.acumulado_pct - esperado) < 0.001);
  assert.equal(rj.novo_aluguel_cent, Math.round(200000 * (1 + esperado / 100)));
  const ap = await ok(`${A}/locatarios/${loc}/reajuste`, { metodo: "POST", corpo: { pct: rj.acumulado_pct, indice: "IGP-M", vale_de: "2099-11" } });
  assert.equal(ap.para_cent, rj.novo_aluguel_cent);
  assert.equal(p.env.DB.q("SELECT aluguel_cent FROM adm_locatarios WHERE id=?", loc)[0].aluguel_cent, rj.novo_aluguel_cent);
  assert.equal(p.env.DB.q("SELECT COUNT(*) n FROM adm_reajustes")[0].n, 1);
  // Comprovante anexado ao lançamento (só foto ou PDF, até 3 MB) e baixado de volta igual.
  const id = (await ok(F + "/lancamentos", { metodo: "POST", corpo: { tipo: "SAIDA", descricao: "Conta de luz", valor: "300", data: "2099-10-10", pago: true } })).ids[0];
  const png = Buffer.from("89504E470D0A1A0A" + "00".repeat(60), "hex").toString("base64");
  assert.equal((await p.req(`${F}/lancamentos/${id}/anexos`, { metodo: "POST", quem: "admin", corpo: { nome: "x.exe", tipo: "application/x-msdownload", base64: png } })).status, 400);
  const an = (await ok(`${F}/lancamentos/${id}/anexos`, { metodo: "POST", corpo: { nome: "comprovante.png", tipo: "image/png", base64: png } })).id;
  assert.equal((await ok(F + "/lancamentos?mes=2099-10")).lancamentos.find(l => l.id === id).anexos, 1);
  const baixa = await p.req(`${F}/anexos/${an}`, { quem: "admin" });
  assert.equal(baixa.r.headers.get("content-type"), "image/png");
  assert.equal(Buffer.from(await baixa.r.arrayBuffer()).toString("base64"), png);
  // Extrato por foto: a IA lê, a DENIA marca o que já foi lançado, a pessoa confere e importa sem duplicar.
  p.openai = () => ({ output_text: JSON.stringify({ itens: [{ data: "2099-10-10", descricao: "Conta de luz", valor: 300, tipo: "SAIDA" }, { data: "2099-10-12", descricao: "Pix recebido Loja A", valor: 2000, tipo: "ENTRADA", contato: "Loja A", id_transacao: "E123" }], aviso: "" }) });
  p.env.OPENAI_API_KEY = "sk-teste";
  const lido = await ok(F + "/ler-foto", { metodo: "POST", corpo: { tipo: "image/png", base64: png } });
  assert.equal(lido.itens.length, 2);
  assert.equal(lido.itens[0].ja_lancado, "Conta de luz", "avisa o que já está lançado");
  const imp = await ok(F + "/importar-itens", { metodo: "POST", corpo: { itens: lido.itens.filter(x => !x.ja_lancado) } });
  assert.equal(imp.novos, 1);
  assert.equal((await ok(F + "/importar-itens", { metodo: "POST", corpo: { itens: lido.itens.filter(x => !x.ja_lancado) } })).novos, 0, "não duplica");
  delete p.env.__agora;
});

test("Apresentação narrada — roteiro completo nos 3 idiomas, narração gerada uma vez e guardada", async () => {
  const { CENAS, IDIOMAS_APRESENTACAO } = await import("../src/apresentacao.js");
  for (const c of CENAS) for (const i of Object.keys(IDIOMAS_APRESENTACAO)) {
    assert.ok(c[i] && c[i].titulo && c[i].narracao.length > 60, `${c.id} ${i}`);
    assert.equal((c[i].pontos || []).length, (c["pt-BR"].pontos || []).length, `mesmos pontos em ${c.id} ${i}`);
    assert.ok(!/\s{2,}|\.\.|\s[,.]/.test(c[i].narracao), `pontuação limpa em ${c.id} ${i}`);
  }
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const r = await p.req("/api/orgs/1/apresentacao?idioma=en", { quem: "admin" });
  assert.equal(r.dados.idioma, "en"); assert.equal(r.dados.cenas.length, CENAS.length); assert.deepEqual(r.dados.idiomas, ["pt-BR", "en", "es"]);
  const sem = await p.req("/api/orgs/1/apresentacao/audio?idioma=pt-BR&cena=0", { quem: "admin" });
  assert.equal(sem.status, 503, "sem chave: segue com legendas"); assert.equal(sem.dados.codigo, "SEM_CHAVE");
  p.env.OPENAI_API_KEY = "sk-teste";
  let gerou = 0;
  p.openai = (url, corpo) => { if (url.endsWith("audio/speech")) { gerou++; assert.equal(corpo.voice, "marin"); assert.match(corpo.instructions, /DENIA/); return new Response(new Uint8Array(4000).fill(7), { headers: { "content-type": "audio/mpeg" } }); } return {}; };
  const a1 = await p.req("/api/orgs/1/apresentacao/audio?idioma=pt-BR&cena=0", { quem: "admin" });
  assert.equal(a1.r.headers.get("content-type"), "audio/mpeg"); assert.equal((await a1.r.arrayBuffer()).byteLength, 4000);
  await p.req("/api/orgs/1/apresentacao/audio?idioma=pt-BR&cena=0", { quem: "admin" });
  assert.equal(gerou, 1, "a segunda vez vem do que foi guardado: sem custo");
  assert.equal((await p.req("/api/orgs/1/apresentacao/audio?idioma=pt-BR&cena=99", { quem: "admin" })).status, 400);
});

test("Agenda inteligente — prioridades, histórico de quem fez, comandos e agenda do dia pelo WhatsApp, contas confirmadas, iPhone e relatórios", async () => {
  const { p, inf } = await duasEmpresasComChatbot();
  const PN = "111111111111", EQ = "5521999990000", CLI = "5521955550000";
  const ag = (cam, op = {}) => p.req(`/api/orgs/${inf}/adm/${cam}`, { quem: "admin", ...op });
  p.env.__agora = () => Date.parse("2099-10-20T10:00:00Z"); // 07:00 em Brasília
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  assert.equal((await p.req(`/api/orgs/${inf}/adm/zap`, { metodo: "PUT", quem: "admin", corpo: { zap_agenda: true } })).status, 200); // a agenda pelo WhatsApp vem desligada // sessão no relógio de teste
  const eu = (await p.req("/api/eu", { quem: "admin" })).dados.usuario.id;
  // Equipe no WhatsApp: o administrador (sem ser membro) aparece e cadastra o número.
  const pes = await ag("pessoas");
  assert.ok(pes.dados.pessoas.some(x => x.usuario_id === eu));
  assert.equal((await ag("pessoas", { metodo: "PUT", corpo: { usuario_id: eu, telefone: "123" } })).status, 400);
  const cad = await ag("pessoas", { metodo: "PUT", corpo: { usuario_id: eu, telefone: "(21) 99999-0000" } });
  assert.equal(cad.dados.telefone, EQ);
  // Itens: compromisso de extrema importância, tarefa, conta a pagar com responsável e prioridade.
  const c1 = await ag("agenda", { metodo: "POST", corpo: { titulo: "Vistoria dos bombeiros", data: "2099-10-20", hora: "10:00", prioridade: "EXTREMA", aviso_min: 30, categoria: "Documentos", escopo: "PROFISSIONAL", responsavel_id: eu } });
  assert.equal(c1.status, 201);
  const t1 = await ag("tarefas", { metodo: "POST", corpo: { titulo: "Repor papel higiênico", prazo: "2099-10-20", categoria: "Estoque", prioridade: "BAIXA" } });
  const conta = await p.req(`/api/orgs/${inf}/fin/lancamentos`, { metodo: "POST", quem: "admin", corpo: { tipo: "SAIDA", descricao: "Energia", valor: "450,00", data: "2099-10-20", responsavel_id: eu, prioridade: "ALTA", aviso_dias: 3 } });
  assert.equal(conta.status, 201);
  const pid = conta.dados.ids[0];
  assert.equal(p.env.DB.q("SELECT prioridade, responsavel_id, aviso_dias FROM fin_lanc WHERE id=?", pid)[0].prioridade, "ALTA");
  let lista = (await ag("agenda?de=2099-10-20&ate=2099-10-20")).dados.itens;
  assert.equal(lista[0].prioridade, "EXTREMA"); assert.equal(lista[0].situacao_atual, "PENDENTE");

  // Pelo WhatsApp (o mesmo número da empresa): agenda, marcar, comprar, concluir, pagar, adiar.
  const zap = async t => { const n = p.engine.enviados.length; await webhookAssinado(p, { object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: PN }, contacts: [{ wa_id: EQ, profile: { name: "Admin" } }], messages: [{ id: "wamid." + Math.random().toString(36).slice(2), timestamp: String(Math.floor(p.env.__agora() / 1000)), from: EQ, type: "text", text: { body: t } }] } }] }] }); return p.engine.enviados.slice(n).filter(e => e.to === EQ).map(e => e.texto).join("\n"); };
  let r = await zap("agenda");
  assert.match(r, /EXTREMA IMPORTÂNCIA[\s\S]*Vistoria dos bombeiros/);
  assert.match(r, new RegExp(`Energia — R\\$\\s?450,00.*\\[P${pid}\\]`));
  assert.match(r, /Repor papel higiênico/);
  r = await zap("Marcar dentista amanhã às 15h urgente");
  assert.match(r, /Anotado: Dentista — amanhã às 15:00.*\[C\d+\]/);
  const den = p.env.DB.q("SELECT * FROM adm_agenda WHERE titulo='Dentista'")[0];
  assert.equal(den.prioridade, "EXTREMA"); assert.equal(den.origem, "whatsapp"); assert.equal(den.responsavel_id, eu);
  r = await zap("comprar café e açúcar");
  assert.match(r, /Tarefa anotada: Comprar café e açúcar/);
  assert.equal(p.env.DB.q("SELECT categoria FROM adm_tarefas WHERE titulo LIKE 'Comprar café%'")[0].categoria, "Compras");
  r = await zap("lembrar de tomar o remédio todo dia às 8h");
  assert.match(r, /Lembrete anotado: Tomar o remédio — hoje às 08:00, todo dia/);
  r = await zap(`feito C${c1.dados.id}`);
  assert.match(r, /Concluído: Vistoria dos bombeiros \(por /);
  const v = p.env.DB.q("SELECT feito, feito_por_id, feito_ms FROM adm_agenda WHERE id=?", c1.dados.id)[0];
  assert.equal(v.feito, 1); assert.equal(v.feito_por_id, eu); assert.ok(v.feito_ms);
  r = await zap(`pago P${pid}`);
  assert.match(r, /Pagamento confirmado: Energia/);
  assert.ok(p.env.DB.q("SELECT confirmado_por FROM fin_lanc WHERE id=?", pid)[0].confirmado_por);
  r = await zap(`adiar T${t1.dados.id} amanhã`);
  assert.match(r, /Adiado: Repor papel higiênico para amanhã/);
  assert.equal(p.env.DB.q("SELECT prazo, adiado_n FROM adm_tarefas WHERE id=?", t1.dados.id)[0].adiado_n, 1);
  assert.match(await zap("ajuda"), /FEITO C12/);
  // "ok" solto sem lembrete recente e um cliente qualquer seguem o atendimento normal.
  const nCli = p.engine.enviados.length;
  await webhookAssinado(p, { object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: PN }, contacts: [{ wa_id: CLI, profile: { name: "Cli" } }], messages: [{ id: "wamid.cli1", timestamp: String(Math.floor(p.env.__agora() / 1000)), from: CLI, type: "text", text: { body: "agenda" } }] } }] }] });
  assert.ok(!p.engine.enviados.slice(nCli).some(e => /Agenda de/.test(e.texto || "")), "cliente não vê a agenda");

  // Histórico do item e geral.
  const h = (await ag(`historico?tipo=AGENDA&id=${c1.dados.id}`)).dados.historico;
  assert.deepEqual(h.map(x => [x.acao, x.canal]).reverse(), [["criou", "painel"], ["concluiu", "whatsapp"]]);
  assert.ok((await ag("historico")).dados.historico.some(x => x.acao === "adiou" && x.canal === "whatsapp"));
  // Edição pelo painel registra o que mudou.
  await ag(`tarefas/${t1.dados.id}`, { metodo: "PUT", corpo: { titulo: "Repor papel higiênico", prioridade: "ALTA", situacao: "EM_ANDAMENTO" } });
  assert.match((await ag(`historico?tipo=TAREFA&id=${t1.dados.id}`)).dados.historico[0].detalhe, /prioridade: BAIXA → ALTA/);

  // Cron: lembrete com aviso por WhatsApp (janela aberta: texto completo), na hora, manhã, meio-dia e fim do dia.
  const mod = await import("../src/worker.js");
  const rodar = async () => { const pend = []; await mod.default.scheduled({}, p.env, { waitUntil: x => pend.push(x) }); await Promise.all(pend); };
  await ag("agenda", { metodo: "POST", corpo: { titulo: "Reunião com o contador", data: "2099-10-20", hora: "09:00", aviso_min: 15, responsavel_id: eu } });
  p.env.__agora = () => Date.parse("2099-10-20T11:00:00Z"); // 08:00
  let n0 = p.engine.enviados.length; await rodar();
  let novos = p.engine.enviados.slice(n0).filter(e => e.to === EQ).map(e => e.texto);
  assert.ok(novos.some(t => /Agenda de hoje, 20\/10\/2099/.test(t) && /Reunião com o contador/.test(t)), "agenda da manhã: " + novos.join(" | "));
  await rodar();
  assert.equal(p.engine.enviados.slice(n0).filter(e => e.to === EQ && /Agenda de hoje/.test(e.texto)).length, 1, "uma vez por dia");
  p.env.__agora = () => Date.parse("2099-10-20T11:46:00Z"); // 08:46: aviso 15 min antes
  n0 = p.engine.enviados.length; await rodar();
  assert.ok(p.engine.enviados.slice(n0).some(e => e.to === EQ && /Lembrete de compromisso\*: Reunião com o contador/.test(e.texto)));
  assert.match(await zap("ok"), /Concluído: Reunião com o contador/, "OK depois do lembrete conclui o item lembrado");
  p.env.__agora = () => Date.parse("2099-10-20T15:05:00Z"); // 12:05
  n0 = p.engine.enviados.length; await rodar();
  assert.ok(p.engine.enviados.slice(n0).some(e => e.to === EQ && /Pendências do meio-dia/.test(e.texto)));
  p.env.__agora = () => Date.parse("2099-10-20T21:05:00Z"); // 18:05
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  assert.equal((await ag("tarefas", { metodo: "POST", corpo: { titulo: "Ligar para o síndico", prazo: "2099-10-20" } })).status, 201);
  n0 = p.engine.enviados.length; await rodar();
  const fim = p.engine.enviados.slice(n0).filter(e => e.to === EQ).map(e => e.texto).join("\n");
  assert.match(fim, /Fechamento de 20\/10\/2099/);
  assert.match(fim, /Concluídas[\s\S]*Vistoria dos bombeiros — .* às \d\d:\d\d/);
  assert.match(fim, /Pagamentos e recebimentos confirmados[\s\S]*Pago: Energia/);
  assert.match(fim, /Transferidas para amanhã[\s\S]*Ligar para o síndico/);
  assert.equal(p.env.DB.q("SELECT prazo FROM adm_tarefas WHERE titulo='Ligar para o síndico'")[0].prazo, "2099-10-21");
  // Lembrete diário: amanhã nasce a próxima ocorrência (uma só).
  p.env.__agora = () => Date.parse("2099-10-21T03:10:00Z");
  await rodar(); await rodar();
  assert.equal(p.env.DB.q("SELECT COUNT(*) n FROM adm_agenda WHERE titulo='Tomar o remédio' AND data='2099-10-21'")[0].n, 1);
  // Janela de 24h fechada: vai o modelo aprovado (curto).
  p.env.DB.prepare("UPDATE plt_zap_contatos SET ultima_entrada_ms=0 WHERE telefone=?").bind(EQ).run();
  p.env.__agora = () => Date.parse("2099-10-21T11:05:00Z");
  n0 = p.engine.enviados.length; await rodar();
  assert.ok(p.engine.enviados.slice(n0).some(e => e.to === EQ && e.texto === "denia_resumo_agenda"), "fora da janela: modelo");

  // iPhone: calendário pessoal com alertas por prioridade e alarmes para o app Atalhos.
  p.env.__agora = () => Date.parse("2099-10-21T10:00:00Z");
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  await ag("agenda", { metodo: "POST", corpo: { titulo: "Assinar contrato", data: "2099-10-21", hora: "14:30", prioridade: "EXTREMA", responsavel_id: eu } });
  const cel = (await ag("celular", { metodo: "POST", corpo: { prio_min: "ALTA", antecedencia: 15 } })).dados;
  assert.ok(cel.ativo);
  const ics = await (await p.req(cel.ical)).r.text();
  assert.match(ics, /SUMMARY:🚨 Assinar contrato/); assert.match(ics, /TRIGGER:-PT60M[\s\S]*TRIGGER:-PT15M[\s\S]*TRIGGER:PT0S/);
  const al = JSON.parse(await (await p.req(cel.alarmes)).r.text());
  assert.deepEqual(al.alarmes.map(x => [x.hora_alarme, x.prioridade]), [["14:00", "EXTREMA"], ["14:30", "EXTREMA"]], "contrato 14:30 e dentista 15:00 (marcado pelo WhatsApp), 30 min antes por serem extremas");
  assert.equal(JSON.parse(await (await p.req(cel.alarmes)).r.text()).alarmes.length, 0, "com novos=1 não repete o mesmo alarme");
  assert.equal((await p.req("/adm/alarmes/" + "x".repeat(30) + ".json")).status, 404);

  // Relatório com filtros, Excel e PDF.
  const rel = (await ag("relatorio-agenda?de=2099-10-19&ate=2099-10-22&prioridade=EXTREMA")).dados;
  assert.ok(rel.linhas.every(l => l.prioridade === "EXTREMA") && rel.linhas.length >= 2);
  const relC = (await ag(`relatorio-agenda?de=2099-10-19&ate=2099-10-22&colaborador=${eu}&situacao=CONCLUIDA`)).dados;
  assert.ok(relC.linhas.some(l => l.titulo === "Vistoria dos bombeiros" && l.feito_por));
  assert.ok(relC.linhas.some(l => l.cod === "P" + pid && l.feito_por), "conta confirmada entra no relatório");
  const x = await ag("relatorio-agenda?de=2099-10-19&ate=2099-10-22&formato=xlsx");
  assert.match(x.r.headers.get("content-type"), /spreadsheetml/);
  const pdf = await ag("relatorio-agenda?de=2099-10-19&ate=2099-10-22&formato=pdf");
  assert.equal((await pdf.r.text()).slice(0, 5), "%PDF-");
  // WhatsApp da agenda: modelos e configuração.
  const z = (await ag("zap")).dados;
  assert.equal(z.conta_org, inf); assert.equal(z.config.hora_fim, 18);
  delete p.env.__agora;
});

test("Agenda — quem recebe no WhatsApp sem login: lista do dia (mesmo fora das 24h, dentro do modelo), lembrete e OK pelo WhatsApp", async () => {
  const { p, inf } = await duasEmpresasComChatbot();
  const PN = "111111111111", MEC = "5521999999162";
  const ag = (cam, op = {}) => p.req(`/api/orgs/${inf}/adm/${cam}`, { quem: "admin", ...op });
  p.env.__agora = () => Date.parse("2099-10-20T10:00:00Z");
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  assert.equal((await p.req(`/api/orgs/${inf}/adm/zap`, { metodo: "PUT", quem: "admin", corpo: { zap_agenda: true } })).status, 200); // a agenda pelo WhatsApp vem desligada
  assert.equal((await ag("contatos", { metodo: "POST", corpo: { nome: "João mecânico", telefone: "123" } })).status, 400);
  const c = await ag("contatos", { metodo: "POST", corpo: { nome: "João mecânico", telefone: "(21) 99999-9162" } });
  assert.equal(c.status, 201); assert.equal(c.dados.telefone, MEC);
  assert.equal((await ag("contatos", { metodo: "POST", corpo: { nome: "Outro", telefone: "21 99999-9162" } })).status, 409, "o mesmo número não entra duas vezes");
  const eq = (await ag("equipe")).dados;
  assert.deepEqual(eq.contatos.map(x => x.nome), ["João mecânico"]);
  // Compromissos marcados para ele e um que não é dele.
  await ag("agenda", { metodo: "POST", corpo: { titulo: "Troca de óleo do Gol", data: "2099-10-20", hora: "09:00", aviso_min: 30, contato_id: c.dados.id } });
  await ag("agenda", { metodo: "POST", corpo: { titulo: "Revisão do Corolla", data: "2099-10-20", hora: "14:00", contato_id: c.dados.id } });
  await ag("agenda", { metodo: "POST", corpo: { titulo: "Reunião com o contador", data: "2099-10-20", hora: "10:00" } });
  const lista = (await ag("agenda?de=2099-10-20&ate=2099-10-20")).dados.itens;
  assert.equal(lista.find(x => x.titulo === "Troca de óleo do Gol").contato_nome, "João mecânico");
  // Ele nunca escreveu para o número: a lista do dia vai dentro do modelo aprovado.
  const mod = await import("../src/worker.js");
  const rodar = async () => { const pend = []; await mod.default.scheduled({}, p.env, { waitUntil: x => pend.push(x) }); await Promise.all(pend); };
  // Desligada: nada sai pelo WhatsApp e o teste avisa.
  await ag("zap", { metodo: "PUT", corpo: { zap_agenda: false } });
  p.env.__agora = () => Date.parse("2099-10-20T10:58:00Z");
  let nOff = p.engine.enviados.length; await rodar();
  assert.equal(p.engine.enviados.slice(nOff).filter(e => e.to === MEC).length, 0, "desligada: não manda a lista");
  assert.equal((await ag(`contatos/${c.dados.id}/testar`, { metodo: "POST", corpo: {} })).status, 409);
  await ag("zap", { metodo: "PUT", corpo: { zap_agenda: true } });
  p.env.DB.db.exec("UPDATE adm_contatos SET ultimo_manha=NULL");
  p.env.__agora = () => Date.parse("2099-10-20T11:00:00Z"); // 08:00
  let n0 = p.engine.enviados.length; await rodar();
  let paraEle = p.engine.enviados.slice(n0).filter(e => e.to === MEC);
  assert.equal(paraEle.length, 1, "uma mensagem de manhã");
  assert.equal(paraEle[0].texto, "denia_resumo_agenda");
  const vars = paraEle[0].corpo.template.components[0].parameters.map(x => x.text);
  assert.equal(vars[1], "09:00 Troca de óleo do Gol; 14:00 Revisão do Corolla", "a lista do dia, só o que é dele");
  // Ele responde AGENDA: recebe a lista completa (janela aberta).
  const zap = async t => { const n = p.engine.enviados.length; await webhookAssinado(p, { object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: PN }, contacts: [{ wa_id: MEC, profile: { name: "João" } }], messages: [{ id: "wamid." + Math.random().toString(36).slice(2), timestamp: String(Math.floor(p.env.__agora() / 1000)), from: MEC, type: "text", text: { body: t } }] } }] }] }); return p.engine.enviados.slice(n).filter(e => e.to === MEC).map(e => e.texto).join("\n"); };
  const r = await zap("agenda");
  assert.match(r, /09:00 Troca de óleo do Gol/); assert.doesNotMatch(r, /contador/, "não vê o que não é dele");
  // Lembrete 30 min antes, e o OK conclui.
  p.env.__agora = () => Date.parse("2099-10-20T11:31:00Z"); // 08:31
  n0 = p.engine.enviados.length; await rodar();
  assert.ok(p.engine.enviados.slice(n0).some(e => e.to === MEC && /Lembrete de compromisso\*: Troca de óleo do Gol/.test(e.texto)));
  assert.match(await zap("ok"), /Concluído: Troca de óleo do Gol \(por João mecânico/);
  assert.equal(p.env.DB.q("SELECT feito_por FROM adm_agenda WHERE titulo='Troca de óleo do Gol'")[0].feito_por, "João mecânico");
  // Teste pelo painel e exclusão.
  assert.equal((await ag(`contatos/${c.dados.id}/testar`, { metodo: "POST", corpo: {} })).dados.via, "texto");
  assert.equal((await ag(`contatos/${c.dados.id}`, { metodo: "DELETE" })).status, 200);
  assert.equal(p.env.DB.q("SELECT COUNT(*) n FROM adm_agenda WHERE contato_id IS NOT NULL")[0].n, 0);
  delete p.env.__agora;
});

test("Agenda profissional — secretária recebe o dia de todos (por pessoa) e os lembretes de todos; cada médico só o seu; conflito, busca e confirmado", async () => {
  const { p, inf } = await duasEmpresasComChatbot();
  const ag = (cam, op = {}) => p.req(`/api/orgs/${inf}/adm/${cam}`, { quem: "admin", ...op });
  p.env.__agora = () => Date.parse("2099-10-20T10:00:00Z");
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  assert.equal((await p.req(`/api/orgs/${inf}/adm/zap`, { metodo: "PUT", quem: "admin", corpo: { zap_agenda: true } })).status, 200); // a agenda pelo WhatsApp vem desligada
  const SEC = "5521911112222", DRJ = "5521933334444", DRM = "5521955556666";
  const sec = await ag("contatos", { metodo: "POST", corpo: { nome: "Carla secretária", telefone: "21 91111-2222" } });
  assert.equal((await ag(`contatos/${sec.dados.id}`, { metodo: "PUT", corpo: { so_minhas: false, lembretes_todos: true } })).dados.lembretes_todos, 1);
  const jo = await ag("contatos", { metodo: "POST", corpo: { nome: "Dr. João", telefone: "21 93333-4444" } });
  const ma = await ag("contatos", { metodo: "POST", corpo: { nome: "Dra. Marina", telefone: "21 95555-6666" } });
  // Conflito: dois compromissos do Dr. João no mesmo horário.
  const c1 = await ag("agenda", { metodo: "POST", corpo: { titulo: "Consulta Paulo", data: "2099-10-20", hora: "09:00", duracao_min: 30, aviso_min: 30, contato_id: jo.dados.id, quem: "Paulo", quem_tel: "(21) 97777-1234", situacao: "CONFIRMADO" } });
  assert.deepEqual(c1.dados.conflitos, []);
  const c2 = await ag("agenda", { metodo: "POST", corpo: { titulo: "Retorno Ana", data: "2099-10-20", hora: "09:15", duracao_min: 30, contato_id: jo.dados.id } });
  assert.equal(c2.dados.conflitos[0].titulo, "Consulta Paulo", "avisa o conflito ao salvar");
  await ag("agenda", { metodo: "POST", corpo: { titulo: "Congresso", data: "2099-10-20", hora: "15:00", contato_id: ma.dados.id } });
  await ag("agenda", { metodo: "POST", corpo: { titulo: "Pagar aluguel da sala", data: "2099-10-20" } });
  const it = (await ag("agenda?de=2099-10-20&ate=2099-10-20")).dados.itens.find(x => x.titulo === "Consulta Paulo");
  assert.equal(it.quem_tel, "21977771234"); assert.equal(it.situacao_atual, "CONFIRMADO"); assert.equal(it.duracao_min, 30);
  assert.deepEqual((await ag("agenda?busca=paulo")).dados.itens.map(x => x.titulo), ["Consulta Paulo"], "a busca acha pelo nome de com quem");
  // Manhã: a secretária recebe o dia de todos, por pessoa; cada médico só o seu.
  const mod = await import("../src/worker.js");
  const rodar = async () => { const pend = []; await mod.default.scheduled({}, p.env, { waitUntil: x => pend.push(x) }); await Promise.all(pend); };
  p.env.__agora = () => Date.parse("2099-10-20T11:00:00Z"); // 08:00
  let n0 = p.engine.enviados.length; await rodar();
  const de = tel => p.engine.enviados.slice(n0).filter(e => e.to === tel).map(e => e.corpo?.template?.components?.[0]?.parameters?.map(x => x.text).join(" | ") || e.texto).join("\n");
  assert.match(de(SEC), /Consulta Paulo/); assert.match(de(SEC), /Congresso/); assert.match(de(SEC), /Pagar aluguel/, "a secretária vê tudo, até o que não tem dono");
  assert.match(de(DRJ), /Consulta Paulo/); assert.doesNotMatch(de(DRJ), /Congresso|aluguel/, "o Dr. João só vê o dele");
  assert.match(de(DRM), /Congresso/); assert.doesNotMatch(de(DRM), /Paulo|aluguel/);
  // Lembrete das 08:30 (30 min antes da consulta): para o Dr. João e para a secretária (lembretes de todos), não para a Dra. Marina.
  p.env.__agora = () => Date.parse("2099-10-20T11:31:00Z");
  n0 = p.engine.enviados.length; await rodar();
  const lembrou = tel => p.engine.enviados.slice(n0).some(e => e.to === tel && /Consulta Paulo/.test(JSON.stringify(e)));
  assert.ok(lembrou(DRJ)); assert.ok(lembrou(SEC), "a secretária também é lembrada"); assert.ok(!lembrou(DRM));
  // A lista completa da secretária (janela aberta) mostra a agenda de cada pessoa.
  const zap = async t => { const n = p.engine.enviados.length; await webhookAssinado(p, { object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "111111111111" }, contacts: [{ wa_id: SEC, profile: { name: "Carla" } }], messages: [{ id: "wamid." + Math.random().toString(36).slice(2), timestamp: String(Math.floor(p.env.__agora() / 1000)), from: SEC, type: "text", text: { body: t } }] } }] }] }); return p.engine.enviados.slice(n).filter(e => e.to === SEC).map(e => e.texto).join("\n"); };
  const r = await zap("agenda");
  assert.match(r, /Agenda de cada pessoa/); assert.match(r, /\*Dr\. João\*: 09:00 Consulta Paulo; 09:15 Retorno Ana/); assert.match(r, /\*Dra\. Marina\*: 15:00 Congresso/); assert.match(r, /Sem responsável\* ⚠️: Pagar aluguel da sala/);
  delete p.env.__agora;
});

test("Ordens de serviço da Central: o atendimento no WhatsApp vira cliente, profissional, OS e lançamento no financeiro; comprovante, nota fiscal, DRE e contador", async () => {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  assert.equal((await p.req("/api/orgs/1/integracao", { metodo: "POST", quem: "admin", corpo: { engine_url: "https://engine.test/", token: TOKEN_ENGINE } })).status, 200);
  const os = (cam, op = {}) => p.req(`/api/orgs/1/os/${cam}`, { quem: "admin", ...op });
  assert.equal((await os("sincronizar", { metodo: "POST", corpo: {} })).status, 200, "liga com a IA (cria as tabelas do atendimento)");
  // Um atendimento real do motor: cliente, caso concluído, profissional confirmado com valores e o comprovante do cliente.
  const E = p.engine.DB, agora = Date.now();
  await E.prepare("INSERT INTO pessoas(id,empresa_id,nome,telefone,tipo) VALUES(501,1,'Maria Souza','5521977776666','CLIENTE')").run();
  await E.prepare("INSERT INTO d30_casos(caso_id,cliente_id,telefone,etapa,fatos_json,resumo,criado_ms,atualizado_ms) VALUES(9001,501,'5521977776666','CONCLUIDO',?, 'Troca da resistência do chuveiro', ?, ?)")
    .bind(JSON.stringify({ servico: "eletricista", problema: "Trocar a resistência do chuveiro", bairro: "Tijuca", endereco: "Rua Conde de Bonfim, 100" }), agora - 3600000, agora).run();
  await E.prepare("INSERT INTO d30_consultas(caso_id,cliente_id,cliente_tel,prestador_id,prestador_tel,prestador_nome,area,status,valor_prestador,valor_cliente,criado_ms,atualizado_ms) VALUES(9001,501,'5521977776666','p-joao','5521966665555','João Eletricista','ELETRICA','CONFIRMADA',10000,15000,?,?)").bind(agora - 3000000, agora).run();
  await E.prepare("INSERT INTO d30_midias(caso_id,telefone,media_id,tipo,mime,legenda,comprovante,criado_ms) VALUES(9001,'5521977776666','MID123','image','image/jpeg','pix',1,?)").bind(agora).run();
  await E.prepare("INSERT INTO d30_casos(caso_id,cliente_id,telefone,etapa,fatos_json,criado_ms,atualizado_ms) VALUES(9002,501,'5521977776666','COLETANDO','{}',?,?)").bind(agora, agora).run();
  const s = (await os("sincronizar", { metodo: "POST", corpo: {} })).dados;
  assert.equal(s.novas, 1, "só vira OS o que tem profissional/agendamento: " + JSON.stringify(s));
  const mes = new Date(agora - 3 * 3600000).toISOString().slice(0, 7);
  const lista = (await os(`ordens?mes=${mes}`)).dados.ordens;
  assert.equal(lista.length, 1);
  const o = lista[0];
  assert.deepEqual([o.caso_id, o.status, o.cliente_nome, o.prof_nome, o.valor_cliente_cent, o.valor_prof_cent, o.comissao_cent, o.cliente_pagto, o.anexos], [9001, "CONCLUIDA", "Maria Souza", "João Eletricista", 15000, 10000, 5000, "A_CONFERIR", 1]);
  // Cadastros feitos sozinhos.
  const cl = (await os("clientes")).dados.clientes.find(x => x.telefone === "5521977776666");
  assert.equal(cl.nome, "Maria Souza"); assert.equal(cl.bairro, "Tijuca"); assert.equal(cl.endereco, "Rua Conde de Bonfim, 100");
  assert.equal((await os("profissionais")).dados.profissionais[0].comissao_pendente_cent, 5000);
  // Financeiro: a comissão da Central entra no mês, a receber do profissional.
  const fin = (await p.req(`/api/orgs/1/fin/lancamentos?mes=${mes}`, { quem: "admin" })).dados.lancamentos.find(l => /Comissão OS 9001/.test(l.descricao));
  assert.ok(fin, "lançamento da comissão"); assert.equal(fin.valor_cent, 5000); assert.equal(fin.pago, 0); assert.equal(fin.categoria, "Comissões");
  // A equipe confere o comprovante, o profissional acerta a comissão e a nota fiscal sai: tudo registrado.
  assert.equal((await os(`ordens/${o.id}`, { metodo: "PUT", corpo: { cliente_pagto: "PAGO", prof_repasse: "PAGO", nf_status: "EMITIDA", nf_numero: "123" } })).status, 200);
  const fin2 = (await p.req(`/api/orgs/1/fin/lancamentos?mes=${mes}`, { quem: "admin" })).dados.lancamentos.find(l => /Comissão OS 9001/.test(l.descricao));
  assert.equal(fin2.pago, 1);
  const det = (await os(`ordens/${o.id}`)).dados;
  assert.ok(det.historico.some(h => /nota fiscal: PENDENTE → EMITIDA/.test(h.detalhe || "")));
  assert.equal(det.anexos[0].tipo, "COMPROVANTE_CLIENTE"); assert.equal(det.anexos[0].tem, 1);
  assert.equal((await os(`anexos/${det.anexos[0].id}`)).status, 200);
  // A correção da equipe não é desfeita pela próxima leitura do atendimento.
  await os(`ordens/${o.id}`, { metodo: "PUT", corpo: { valor_cliente: "180,00" } });
  await E.prepare("UPDATE d30_casos SET atualizado_ms=? WHERE caso_id=9001").bind(agora + 1000).run();
  await os("sincronizar", { metodo: "POST", corpo: {} });
  assert.equal((await os(`ordens/${o.id}`)).dados.ordem.valor_cliente_cent, 18000);
  // Resumo do mês, planilha, DRE e pacote do contador.
  const r = (await os(`resumo?mes=${mes}`)).dados;
  assert.equal(r.totais.concluidas, 1); assert.equal(r.totais.receita_central_cent, 8000);
  assert.match((await os(`exportar?mes=${mes}`)).r.headers.get("content-type"), /spreadsheetml/);
  const dre = (await p.req(`/api/orgs/1/fin/dre?de=${mes}&ate=${mes}`, { quem: "admin" })).dados;
  assert.equal(dre.estrutura.find(l => l.chave === "RECEITA").total, 8000);
  assert.equal(dre.estrutura.find(l => l.chave === "LIQUIDO").total, 8000);
  assert.match((await p.req(`/api/orgs/1/fin/contador?mes=${mes}`, { quem: "admin" })).r.headers.get("content-type"), /spreadsheetml/);
  // Contador: vê e baixa, não altera; fora do financeiro, nada.
  const add = await p.req("/api/orgs/1/membros", { metodo: "POST", quem: "admin", corpo: { nome: "Contadora", email: "contadora@escritorio.test", papel: "CONTADOR" } });
  assert.equal(add.status, 200, JSON.stringify(add.dados));
  await p.entrar("cont", "contadora@escritorio.test", add.dados.senha_temporaria);
  await p.req("/api/conta", { metodo: "POST", quem: "cont", corpo: { acao: "senha", atual: add.dados.senha_temporaria, nova: "SenhaDaContadora2026" } });
  assert.equal((await p.req(`/api/orgs/1/fin/dre?de=${mes}&ate=${mes}`, { quem: "cont" })).status, 200, "vê a DRE");
  assert.equal((await p.req(`/api/orgs/1/fin/contador?mes=${mes}`, { quem: "cont" })).status, 200, "baixa o pacote");
  assert.equal((await p.req(`/api/orgs/1/os/ordens?mes=${mes}`, { quem: "cont" })).status, 200, "vê as OS");
  assert.equal((await p.req("/api/orgs/1/fin/lancamentos", { metodo: "POST", quem: "cont", corpo: { tipo: "SAIDA", descricao: "x", valor: "1", data: `${mes}-01` } })).status, 403, "não lança nada");
  assert.equal((await p.req(`/api/orgs/1/os/ordens/${o.id}`, { metodo: "PUT", quem: "cont", corpo: { nf_status: "PENDENTE" } })).status, 403, "não altera OS");
  assert.equal((await p.req("/api/orgs/1/adm/agenda", { quem: "cont" })).status, 403, "fora do financeiro, nada");
});

test("OS da Central: divisão da oficina (só o total conhecido), gastos da OS e da oficina no financeiro e lucro do mês", async () => {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  assert.equal((await p.req("/api/orgs/1/integracao", { metodo: "POST", quem: "admin", corpo: { engine_url: "https://engine.test/", token: TOKEN_ENGINE } })).status, 200);
  const os = (cam, op = {}) => p.req(`/api/orgs/1/os/${cam}`, { quem: "admin", ...op });
  await os("sincronizar", { metodo: "POST", corpo: {} });
  const E = p.engine.DB, agora = Date.now();
  await E.prepare("INSERT INTO pessoas(id,empresa_id,nome,telefone,tipo) VALUES(601,1,'Rita Lima','5521977775555','CLIENTE')").run();
  // Marcenaria: o profissional só disse o total que o cliente pagou (R$ 1.000).
  await E.prepare("INSERT INTO d30_casos(caso_id,cliente_id,telefone,etapa,fatos_json,criado_ms,atualizado_ms) VALUES(9101,601,'5521977775555','CONCLUIDO',?,?,?)").bind(JSON.stringify({ categoria: "MARCENARIA", servico: "armário" }), agora - 3600000, agora).run();
  await E.prepare("INSERT INTO d30_consultas(caso_id,cliente_id,cliente_tel,prestador_id,prestador_tel,prestador_nome,area,status,valor_prestador,valor_cliente,criado_ms,atualizado_ms) VALUES(9101,601,'5521977775555','p-ze','5521966664444','Zé Marceneiro','MARCENARIA','CONFIRMADA',NULL,100000,?,?)").bind(agora - 3000000, agora).run();
  await os("sincronizar", { metodo: "POST", corpo: {} });
  const mes = new Date(agora - 3 * 3600000).toISOString().slice(0, 7);
  let o = (await os(`ordens?mes=${mes}`)).dados.ordens[0];
  assert.equal(o.valor_prof_cent, null, "sem regra, não inventa a divisão");
  assert.equal((await os(`resumo?mes=${mes}`)).dados.totais.sem_divisao, 1, "o painel mostra que falta a divisão");
  // A dona ensina: a oficina fica com 30% (padrão) e 25% em marcenaria.
  const rg = await os("regras", { metodo: "PUT", corpo: { padrao_pct: "30", por_servico: [{ servico: "Marcenaria", pct: "25" }] } });
  assert.equal(rg.status, 200, JSON.stringify(rg.dados)); assert.equal(rg.dados.reaplicadas, 1);
  o = (await os(`ordens?mes=${mes}`)).dados.ordens[0];
  assert.deepEqual([o.valor_cliente_cent, o.valor_prof_cent, o.comissao_cent], [100000, 75000, 25000], "Zé recebe 750, a oficina fica com 250");
  const fin = (await p.req(`/api/orgs/1/fin/lancamentos?mes=${mes}`, { quem: "admin" })).dados.lancamentos;
  assert.equal(fin.find(l => /Comissão OS 9101/.test(l.descricao))?.valor_cent, 25000, "a parte da oficina entra no financeiro");
  // Gastos: um da OS (material) e um da oficina (anúncio).
  assert.equal((await os("gastos", { metodo: "POST", corpo: { descricao: "Dobradiças", valor: "80,00", categoria: "Material", os: "9101", data: `${mes}-02` } })).status, 200);
  const g2 = await os("gastos", { metodo: "POST", corpo: { descricao: "Anúncio no Instagram", valor: "120", categoria: "Marketing e anúncios", data: `${mes}-03` } });
  assert.equal(g2.status, 200);
  assert.equal((await os("gastos", { metodo: "POST", corpo: { descricao: "x", valor: "10", os: "99999" } })).status, 400, "OS que não existe");
  assert.equal((await os("gastos", { metodo: "POST", corpo: { descricao: "x", valor: "0" } })).status, 400, "sem valor");
  const gl = (await os(`gastos?mes=${mes}`)).dados.gastos;
  assert.equal(gl.length, 2); assert.equal(gl.find(g => g.os_id)?.caso_id, 9101);
  const fin2 = (await p.req(`/api/orgs/1/fin/lancamentos?mes=${mes}`, { quem: "admin" })).dados.lancamentos;
  assert.ok(fin2.some(l => l.tipo === "SAIDA" && l.valor_cent === 8000 && /Dobradiças — OS 9101/.test(l.descricao)));
  assert.ok(fin2.some(l => l.tipo === "SAIDA" && l.valor_cent === 12000 && l.categoria === "Marketing e anúncios"));
  const t = (await os(`resumo?mes=${mes}`)).dados;
  assert.deepEqual([t.totais.receita_central_cent, t.totais.gastos_os_cent, t.totais.gastos_gerais_cent, t.totais.lucro_oficina_cent], [25000, 8000, 12000, 5000]);
  const ze = t.por_profissional.find(x => x.nome === "Zé Marceneiro");
  assert.deepEqual([ze.faturado, ze.profissional, ze.receita, ze.gastos, ze.estimadas], [100000, 75000, 25000, 8000, 1]);
  // A equipe digita o valor real do profissional: deixa de ser estimado e a regra não mexe mais.
  await os(`ordens/${o.id}`, { metodo: "PUT", corpo: { valor_prof: "700,00" } });
  await os("regras", { metodo: "PUT", corpo: { padrao_pct: "40", por_servico: [] } });
  o = (await os(`ordens?mes=${mes}`)).dados.ordens[0];
  assert.deepEqual([o.valor_prof_cent, o.comissao_cent], [70000, 30000]);
  // Apagar o gasto tira do financeiro.
  assert.equal((await os(`gastos/${g2.dados.id}`, { metodo: "DELETE" })).status, 200);
  assert.ok(!(await p.req(`/api/orgs/1/fin/lancamentos?mes=${mes}`, { quem: "admin" })).dados.lancamentos.some(l => /Anúncio no Instagram/.test(l.descricao)));
});

test("Resumo ao abrir e painel executivo: urgências, oportunidades, hoje, financeiro do mês, 'desde o último acesso' e permissões", async () => {
  const p = await criarPlataforma();
  const T0 = Date.parse("2099-10-20T15:00:00Z"); // 12:00 em Brasília
  p.env.__agora = () => T0;
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const fin = corpo => p.req("/api/orgs/1/fin/lancamentos", { metodo: "POST", quem: "admin", corpo });
  assert.equal((await fin({ tipo: "ENTRADA", descricao: "Serviço de reforma", valor: "3.000,00", data: "2099-10-05", pago: true })).status, 201);
  await fin({ tipo: "SAIDA", descricao: "Material", valor: "800,00", data: "2099-10-06", pago: true, categoria: "Material" });
  await fin({ tipo: "SAIDA", descricao: "Aluguel atrasado", valor: "1.200,00", data: "2099-10-10" });
  await fin({ tipo: "ENTRADA", descricao: "Cliente Paulo (vencido)", valor: "500,00", data: "2099-10-12" });
  await fin({ tipo: "SAIDA", descricao: "Internet", valor: "150,00", data: "2099-10-20" });
  await p.req("/api/orgs/1/adm/agenda", { metodo: "POST", quem: "admin", corpo: { titulo: "Visita ao cliente Marcos", data: "2099-10-20", hora: "15:00" } });
  const r = await p.req("/api/orgs/1/briefing", { quem: "admin" });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  const b = r.dados;
  assert.equal(b.situacao, "URGENTE");
  assert.ok(b.urgente.some(x => /contas a pagar vencidas/.test(x.texto) && /1\.200,00/.test(x.texto)), JSON.stringify(b.urgente));
  assert.ok(b.oportunidades.some(x => /Cobrar R\$\s?500,00/.test(x.texto)));
  assert.equal(b.financeiro.entradas_cent, 300000); assert.equal(b.financeiro.saidas_cent, 80000); assert.equal(b.financeiro.resultado_cent, 220000);
  assert.equal(b.financeiro.previsao_fim_mes_cent, 220000 + 50000 - 135000, "resultado + a receber − a pagar");
  assert.equal(b.agenda.total, 1); assert.equal(b.agenda.compromissos[0].titulo, "Visita ao cliente Marcos"); assert.equal(b.agenda.pagar_hoje_cent, 15000);
  assert.ok(b.financeiro.serie.length === 6 && b.financeiro.despesas[0].categoria === "Material");
  // "Desde o último acesso": na mesma sessão a referência não muda; depois de 3 h sem abrir, passa a ser o acesso anterior.
  const d1 = b.desde_ms;
  p.env.__agora = () => T0 + 30 * 60000;
  assert.equal((await p.req("/api/orgs/1/briefing", { quem: "admin" })).dados.desde_ms, d1, "mesma sessão: mesma referência");
  p.env.__agora = () => T0 + 4 * 3600000;
  assert.equal((await p.req("/api/orgs/1/briefing", { quem: "admin" })).dados.desde_ms, T0 + 30 * 60000, "nova sessão: desde o último acesso");
  // Atendente: vê agenda e avisos, nunca valores.
  const add = await p.req("/api/orgs/1/membros", { metodo: "POST", quem: "admin", corpo: { nome: "Bia", email: "bia@central.test", papel: "AGENTE" } });
  await p.entrar("bia", "bia@central.test", add.dados.senha_temporaria);
  await p.req("/api/conta", { metodo: "POST", quem: "bia", corpo: { acao: "senha", atual: add.dados.senha_temporaria, nova: "SenhaDaBia2099!" } });
  const ag = (await p.req("/api/orgs/1/briefing", { quem: "bia" })).dados;
  assert.equal(ag.financeiro, null, "sem financeiro para quem não pode ver");
  assert.equal(ag.agenda.pagar_hoje_cent, null);
  assert.ok(!JSON.stringify(ag).includes("1.200,00"), "nenhum valor vaza nos textos");
  delete p.env.__agora;
});

test("DENIA Impact: contagens comprovadas, tempo devolvido pelas premissas, custo da hora editável e permissões", async () => {
  const { p, inf } = await duasEmpresasComChatbot();
  const T = Date.now();
  // O robô e a IA responderam 30 mensagens; a equipe, 10. Um lançamento foi criado pela DENIA.
  const ins = p.env.DB.db.prepare("INSERT INTO plt_zap_msgs(org_id,telefone,direcao,origem,texto,criado_ms) VALUES(?,?,?,?,?,?)");
  for (let i = 0; i < 20; i++) ins.run(inf, "5521900000001", "S", "ROBO", "menu", T - i * 3600000);
  for (let i = 0; i < 10; i++) ins.run(inf, "5521900000002", "S", "IA", "resposta", T - i * 3600000);
  for (let i = 0; i < 10; i++) ins.run(inf, "5521900000003", "S", "EQUIPE", "oi", T - i * 3600000);
  ins.run(inf, "5521900000004", "S", "ROBO", "antiga", T - 40 * 86400000);
  const r = await p.req(`/api/orgs/${inf}/impacto?dias=30`, { quem: "admin" });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  const msg = r.dados.comprovado.itens.find(x => x.chave === "mensagens");
  assert.equal(msg.n, 30, "só o período e só robô/IA");
  assert.equal(r.dados.comprovado.fatia_denia, 75, "30 de 40 mensagens foram da DENIA");
  assert.equal(r.dados.estimativa.minutos, 45, "30 × 1,5 min");
  assert.equal(r.dados.estimativa.valor_cent, Math.round(0.75 * 2500), "45 min × R$ 25/h (padrão)");
  // O dono informa o custo real da hora e muda a premissa de mensagens.
  assert.equal((await p.req(`/api/orgs/${inf}/impacto/config`, { metodo: "PUT", quem: "admin", corpo: { hora: "40,00", minutos: { mensagens: "2" } } })).status, 200);
  const r2 = (await p.req(`/api/orgs/${inf}/impacto?dias=30`, { quem: "admin" })).dados;
  assert.equal(r2.estimativa.minutos, 60); assert.equal(r2.estimativa.valor_cent, 4000); assert.equal(r2.estimativa.hora_informada, true);
  assert.equal((await p.req(`/api/orgs/${inf}/impacto/config`, { metodo: "PUT", quem: "admin", corpo: { hora: "0" } })).status, 400, "custo da hora inválido");
  assert.equal(r2.dias, 30); assert.equal(r2.serie.length, 30);
});

test("Segurança: login em 2 etapas (TOTP), código de recuperação de uso único, exportação sem segredos e exclusão agendada com desistência", async () => {
  const { codigoAgora } = await import("../src/doisfatores.js");
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  // Um dono com senha própria.
  const add = await p.req("/api/orgs/1/membros", { metodo: "POST", quem: "admin", corpo: { nome: "Dona", email: "dona@central.test", papel: "OWNER" } });
  await p.entrar("dona", "dona@central.test", add.dados.senha_temporaria);
  const SENHA = "SenhaDaDona2099!";
  await p.req("/api/conta", { metodo: "POST", quem: "dona", corpo: { acao: "senha", atual: add.dados.senha_temporaria, nova: SENHA } });
  // Liga o login em 2 etapas.
  const ini = (await p.req("/api/conta", { metodo: "POST", quem: "dona", corpo: { acao: "2fa_iniciar" } })).dados;
  assert.match(ini.uri, /^otpauth:\/\/totp\/DENIA:dona%40central\.test\?secret=[A-Z2-7]+&issuer=DENIA/);
  const seg = ini.segredo.replace(/ /g, "");
  assert.equal((await p.req("/api/conta", { metodo: "POST", quem: "dona", corpo: { acao: "2fa_ativar", codigo: "000000" } })).status, 400, "código errado não liga");
  const at = await p.req("/api/conta", { metodo: "POST", quem: "dona", corpo: { acao: "2fa_ativar", codigo: await codigoAgora(seg, Date.now()) } });
  assert.equal(at.status, 200, JSON.stringify(at.dados)); assert.equal(at.dados.codigos.length, 8);
  assert.equal((await p.req("/api/eu", { quem: "dona" })).dados.usuario.dois_fatores, true);
  // Entrar: a senha certa pede o código; sem código não há sessão.
  const s1 = await p.entrar("d2", "dona@central.test", SENHA);
  assert.equal(s1.dados.precisa_codigo, true); assert.equal((await p.req("/api/eu", { quem: "d2" })).status, 401, "sem código, sem sessão");
  const errado = await p.req("/api/entrar", { metodo: "POST", quem: "d2", corpo: { email: "dona@central.test", senha: SENHA, codigo: "123456" } });
  assert.equal(errado.status, 401);
  // O mesmo código que ligou não serve de novo (anti-repetição); o código de recuperação entra uma vez só.
  const rec = at.dados.codigos[0];
  assert.equal((await p.req("/api/entrar", { metodo: "POST", quem: "d3", corpo: { email: "dona@central.test", senha: SENHA, codigo: rec.toLowerCase() } })).status, 200, "código de recuperação entra");
  assert.equal((await p.req("/api/eu", { quem: "d3" })).status, 200);
  assert.equal((await p.req("/api/entrar", { metodo: "POST", quem: "d4", corpo: { email: "dona@central.test", senha: SENHA, codigo: rec } })).status, 401, "e não entra de novo");
  assert.equal((await p.req("/api/eu", { quem: "d3" })).dados.usuario.codigos_recuperacao, 7);
  // Exportação: os dados da empresa, nunca segredos.
  await p.req("/api/orgs/1/fin/lancamentos", { metodo: "POST", quem: "admin", corpo: { tipo: "ENTRADA", descricao: "Venda de teste", valor: "10,00", data: "2099-10-01" } });
  const ex = await p.req("/api/orgs/1/dados/exportar", { quem: "admin" });
  assert.equal(ex.status, 200);
  const txt = JSON.stringify(ex.dados);
  assert.match(txt, /Venda de teste/); assert.ok(ex.dados.tabelas.fin_lanc.length >= 1);
  assert.doesNotMatch(txt, /senha_hash|token_cifrado|totp/i, "nada de segredo no arquivo");
  // Exclusão: só o dono, com o nome e a senha; 7 dias para desistir; depois o relógio apaga.
  assert.equal((await p.req("/api/orgs/1/dados/excluir", { metodo: "POST", quem: "d3", corpo: { nome: "outro nome", senha: SENHA } })).status, 400);
  assert.equal((await p.req("/api/orgs/1/dados/excluir", { metodo: "POST", quem: "d3", corpo: { nome: "Central de Atendimento", senha: "errada" } })).status, 400);
  const nomeOrg = (await p.req("/api/eu", { quem: "d3" })).dados.organizacoes.find(o => o.id === 1).nome;
  const ag = await p.req("/api/orgs/1/dados/excluir", { metodo: "POST", quem: "d3", corpo: { nome: nomeOrg, senha: SENHA } });
  assert.equal(ag.status, 200, JSON.stringify(ag.dados));
  assert.ok((await p.req("/api/orgs/1/briefing", { quem: "d3" })).dados.urgente.some(x => /Exclusão da empresa agendada/.test(x.texto)));
  const { exclusoesDoCron } = await import("../src/dados.js");
  assert.deepEqual(await exclusoesDoCron(p.env, Date.now()), [], "antes de 7 dias nada é apagado");
  assert.equal((await p.req("/api/orgs/1/dados/cancelar-exclusao", { metodo: "POST", quem: "d3", corpo: {} })).status, 200);
  assert.deepEqual(await exclusoesDoCron(p.env, Date.now() + 8 * 86400000), [], "cancelada: nunca apaga");
  await p.req("/api/orgs/1/dados/excluir", { metodo: "POST", quem: "d3", corpo: { nome: nomeOrg, senha: SENHA } });
  assert.deepEqual(await exclusoesDoCron(p.env, Date.now() + 8 * 86400000), [1], "depois de 7 dias, apaga");
  assert.equal(p.env.DB.db.prepare("SELECT COUNT(*) n FROM fin_lanc WHERE org_id=1").get().n, 0);
  assert.equal(p.env.DB.db.prepare("SELECT COUNT(*) n FROM plt_organizacoes WHERE id=1").get().n, 0);
});

test("O que a DENIA sabe: o painel lê e corrige a memória pela IA conectada; atendente lê, só administrador corrige", async () => {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  assert.equal((await p.req("/api/orgs/1/integracao", { metodo: "POST", quem: "admin", corpo: { engine_url: "https://engine.test/", token: TOKEN_ENGINE } })).status, 200);
  const l = await p.req("/api/orgs/1/engine/memory", { quem: "admin" });
  assert.equal(l.status, 200, JSON.stringify(l.dados)); assert.equal(l.dados.total, 0);
  assert.equal((await p.req("/api/orgs/1/engine/memory?q=Tijuca", { quem: "admin" })).status, 200, "busca passa pelo filtro de parâmetros");
  const E = p.engine.DB;
  await E.prepare("INSERT INTO pessoas(id,empresa_id,nome,telefone,tipo) VALUES(701,1,'Rosa','5521977771111','CLIENTE')").run();
  const c = await p.req("/api/orgs/1/engine/memory/701", { metodo: "POST", quem: "admin", corpo: { acao: "corrigir", resumo: "Mora na Tijuca." } });
  assert.equal(c.status, 200, JSON.stringify(c.dados));
  assert.equal((await p.req("/api/orgs/1/engine/memory/701", { quem: "admin" })).dados.memoria.editado_por !== null, true);
  const add = await p.req("/api/orgs/1/membros", { metodo: "POST", quem: "admin", corpo: { nome: "Bia", email: "bia2@central.test", papel: "AGENTE" } });
  await p.entrar("bia", "bia2@central.test", add.dados.senha_temporaria);
  await p.req("/api/conta", { metodo: "POST", quem: "bia", corpo: { acao: "senha", atual: add.dados.senha_temporaria, nova: "SenhaDaBia2099!" } });
  assert.equal((await p.req("/api/orgs/1/engine/memory/701", { quem: "bia" })).status, 200, "atendente lê");
  assert.equal((await p.req("/api/orgs/1/engine/memory/701", { metodo: "POST", quem: "bia", corpo: { acao: "apagar" } })).status, 403, "atendente não apaga");
});

test("Chatbot — painel zerado explica o porquê: número sem envio para a DENIA, liga o recebimento e mostra a última mensagem", async () => {
  const { p, inf } = await duasEmpresasComChatbot();
  p.env.META_APP_ID = "5550001";
  p.env.DB.db.prepare("UPDATE plt_zap_contas SET waba_id='777000777' WHERE org_id=?").run(inf);
  let assinado = false;
  const metaAntes = p.meta;
  p.meta = (url, metodo) => {
    if (/777000777\/subscribed_apps/.test(url)) { if (metodo === "POST") { assinado = true; return { success: true }; } return { data: assinado ? [{ whatsapp_business_api_data: { id: "5550001", name: "DENIA" } }] : [{ whatsapp_business_api_data: { id: "9990001", name: "Botpress" } }] }; }
    return metaAntes ? metaAntes(url, metodo) : {};
  };
  const r = await p.req(`/api/orgs/${inf}/relatorio?resumo=1`, { quem: "admin" });
  assert.equal(r.dados.sete_dias.clientes, 0);
  assert.ok(r.dados.fontes.includes("chatbot"));
  const d = await p.req(`/api/orgs/${inf}/zap/recebimento`, { quem: "admin" });
  assert.equal(d.status, 200, JSON.stringify(d.dados));
  assert.equal(d.dados.denia_recebe, false);
  assert.match(d.dados.motivo, /Botpress/, "diz para onde as mensagens estão indo");
  const liga = await p.req(`/api/orgs/${inf}/zap/recebimento`, { metodo: "POST", quem: "admin", corpo: {} });
  assert.equal(liga.status, 200, JSON.stringify(liga.dados));
  assert.equal(liga.dados.denia_recebe, true);
  assert.match(liga.dados.motivo, /nenhuma mensagem de cliente chegou/);
  // Chegou mensagem: o painel conta o cliente.
  await webhookZap(p, "111111111111", { from: "5521977776666", type: "text", text: { body: "oi" } }, "Bia");
  const r2 = await p.req(`/api/orgs/${inf}/relatorio?resumo=1`, { quem: "admin" });
  assert.equal(r2.dados.ultimas_24h.clientes, 1);
  assert.equal(r2.dados.hoje.clientes, 1);
});

test("Notificações no celular — inscrição, conteúdo cifrado (RFC 8291) com VAPID válido, aviso novo uma vez só e aparelho que saiu é removido", async () => {
  const { webcrypto, createECDH, randomBytes } = await import("node:crypto");
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  p.push = () => 201;
  const k = await p.req("/api/push", { quem: "admin" });
  assert.equal(k.status, 200); assert.match(k.dados.chave, /^[A-Za-z0-9_-]{87}$/);
  const ua = createECDH("prime256v1"); ua.generateKeys(); const auth = randomBytes(16);
  const insc = await p.req("/api/push/inscrever", { metodo: "POST", quem: "admin", corpo: { endpoint: "https://push.teste/aparelho-1", keys: { p256dh: ua.getPublicKey().toString("base64url"), auth: auth.toString("base64url") }, aparelho: "Android" } });
  assert.equal(insc.status, 201);
  // O aparelho decifra (RFC 8291) e a assinatura VAPID confere com a chave pública.
  const ler = async envio => {
    const b = Buffer.from(envio.corpo), salt = b.subarray(0, 16), idlen = b[20], asPub = b.subarray(21, 21 + idlen), cif = b.subarray(21 + idlen);
    const hk = async (sal, ikm, info, n) => Buffer.from(await webcrypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: sal, info }, await webcrypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]), n * 8));
    const ikm = await hk(auth, ua.computeSecret(asPub), Buffer.concat([Buffer.from("WebPush: info\0"), ua.getPublicKey(), asPub]), 32);
    const cek = await hk(salt, ikm, Buffer.from("Content-Encoding: aes128gcm\0"), 16), nonce = await hk(salt, ikm, Buffer.from("Content-Encoding: nonce\0"), 12);
    const claro = Buffer.from(await webcrypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, await webcrypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]), cif));
    assert.equal(claro[claro.length - 1], 2);
    const [, jwt, chave] = /^vapid t=([^,]+), k=(.+)$/.exec(envio.headers.authorization);
    assert.equal(chave, k.dados.chave); assert.equal(envio.headers["content-encoding"], "aes128gcm");
    const [c0, c1, c2] = jwt.split(".");
    const pub = await webcrypto.subtle.importKey("raw", Buffer.from(chave, "base64url"), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    assert.ok(await webcrypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, Buffer.from(c2, "base64url"), Buffer.from(`${c0}.${c1}`)), "assinatura VAPID válida");
    assert.equal(JSON.parse(Buffer.from(c1, "base64url")).aud, "https://push.teste");
    return JSON.parse(claro.subarray(0, -1).toString());
  };
  const t = await p.req("/api/push/testar", { metodo: "POST", quem: "admin", corpo: {} });
  assert.equal(t.dados.aparelhos, 1);
  assert.match((await ler(p.pushes[0])).titulo, /notificações ligadas/);
  // Tarefa automática: o que já estava aberto não dispara; aviso novo dispara uma vez.
  const { registrarProblema } = await import("../src/problemas.js");
  const mod = await import("../src/worker.js");
  let relogio = Date.now();
  p.env.__agora = () => relogio;
  const rodar = async () => { relogio += 5 * 60000; const pend = []; await mod.default.scheduled({}, p.env, { waitUntil: x => pend.push(x) }); await Promise.all(pend); };
  await registrarProblema(p.env, 1, { chave: "antigo", area: "WHATSAPP", gravidade: "MEDIA", titulo: "Problema antigo", motivo: "já existia" });
  await rodar();
  assert.equal(p.pushes.length, 1, "na primeira vez só marca o que já existia");
  await registrarProblema(p.env, 1, { chave: "post_falhou", area: "PUBLICACOES", gravidade: "ALTA", titulo: "Post de segunda não saiu no Instagram", motivo: "O acesso ao canal expirou.", link: "#/instagram/publicacoes" });
  await rodar();
  assert.equal(p.pushes.length, 2);
  const av = await ler(p.pushes[1]);
  assert.match(av.titulo, /Post de segunda não saiu no Instagram/); assert.equal(av.url, "/app#/instagram/publicacoes"); assert.equal(av.urgente, true);
  await rodar();
  assert.equal(p.pushes.length, 2, "o mesmo aviso não chega de novo");
  // Agendamento novo (área da agenda) não vira notificação.
  await registrarProblema(p.env, 1, { chave: "agenda_nova", area: "AGENDA", gravidade: "MEDIA", titulo: "Novo agendamento: corte com Ana" });
  await rodar();
  assert.equal(p.pushes.length, 2, "marcar compromisso não notifica");
  // Lembrete do compromisso: toca como alarme no celular do responsável (no "avisar antes" e na hora).
  const eu = (await p.req("/api/eu", { quem: "admin" })).dados.usuario.id;
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const pz = Object.fromEntries(fmt.formatToParts(new Date(relogio + 5 * 60000 + 30 * 60000)).map(x => [x.type, x.value]));
  await p.req("/api/eu", { quem: "admin" });
  const c = await p.req("/api/orgs/1/adm/agenda", { metodo: "POST", quem: "admin", corpo: { titulo: "Reunião com o banco", data: `${pz.year}-${pz.month}-${pz.day}`, hora: `${pz.hour}:${pz.minute}`, aviso_min: 30, responsavel_id: eu, local: "Agência centro" } });
  assert.equal(c.status, 201, JSON.stringify(c.dados));
  assert.equal(p.pushes.length, 2, "criar o compromisso não notifica");
  await rodar();
  const al = await ler(p.pushes.at(-1));
  assert.match(al.titulo, /Reunião com o banco/); assert.equal(al.alarme, true); assert.match(al.texto, /Começa às .*Agência centro/);
  relogio += 25 * 60000; await rodar();
  assert.match((await ler(p.pushes.at(-1))).titulo, /Agora \(\d\d:\d\d\): Reunião com o banco/, "e de novo na hora");
  // Aparelho que desinstalou (410): sai da lista.
  p.push = () => 410;
  await p.req("/api/push/testar", { metodo: "POST", quem: "admin", corpo: {} });
  assert.equal((await p.req("/api/push", { quem: "admin" })).dados.aparelhos.length, 0);
  delete p.env.__agora;
});

test("Chatbot — procurar onde uma loja ainda aparece (treinamento, botões, memória e mensagens enviadas) e limpar da memória", async () => {
  const { p, inf } = await duasEmpresasComChatbot();
  const db = p.env.DB.db;
  db.prepare("UPDATE plt_zap_contas SET config=? WHERE org_id=?").run(JSON.stringify({ ia_servicos: "Informática: Infoset (loja 20), Cell Center", saudacao: "Olá!" }), inf);
  db.prepare("INSERT INTO plt_zap_itens(org_id,pai_id,tipo,titulo,texto,ordem,ativo) VALUES(?,0,'RESPOSTA','Notebook','Procure a Info Set na loja 20',1,1)").run(inf);
  db.prepare("INSERT INTO plt_zap_contatos(org_id,telefone,nome,memoria) VALUES(?,?,?,?)").run(inf, "5521900001111", "Ana", "- gosta da Infoset\n- prefere à tarde");
  db.prepare("INSERT INTO plt_zap_msgs(org_id,telefone,direcao,origem,texto,criado_ms) VALUES(?,?,'S','IA',?,?)").run(inf, "5521900001111", "Tente a Infoset, loja 20!", Date.now() - 3600000);
  const r = await p.req(`/api/orgs/${inf}/zap/procurar?q=infoset`, { quem: "admin" });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.ok(r.dados.lugares.some(l => /Produtos e serviços/.test(l.onde)), "achou no treinamento da IA");
  assert.ok(r.dados.lugares.some(l => /opção "Notebook"/.test(l.onde)), "achou no texto da opção (mesmo escrito Info Set)");
  assert.equal(r.dados.memoria_clientes, 1); assert.equal(r.dados.enviadas_14d, 1);
  assert.equal((await p.req(`/api/orgs/${inf}/zap/procurar?q=infoset`, { metodo: "POST", quem: "admin", corpo: {} })).dados.limpos, 1);
  assert.equal(db.prepare("SELECT memoria FROM plt_zap_contatos WHERE telefone='5521900001111'").get().memoria, "- prefere à tarde");
});

test("Chatbot — diagnóstico diz por que o robô não respondeu (plano vencido, conversa pausada) e mostra o último aviso da Meta", async () => {
  const { p, inf } = await duasEmpresasComChatbot();
  const db = p.env.DB.db;
  const diag = async () => (await p.req(`/api/orgs/${inf}/zap/recebimento`, { quem: "admin" })).dados;
  db.prepare("UPDATE plt_organizacoes SET plano_status='TESTE', teste_ate=? WHERE id=?").run(Date.now() - 86400000, inf);
  const n0 = p.engine.enviados.length;
  await webhookZap(p, "111111111111", { from: "5521977770001", type: "text", text: { body: "oi" } }, "Bia");
  assert.equal(p.engine.enviados.length, n0, "plano vencido: não responde");
  let d = await diag();
  assert.ok(d.webhook_ms, "registrou o aviso da Meta"); assert.ok(d.ultima_recebida_ms);
  assert.match(d.motivo, /teste da empresa acabou/);
  db.prepare("UPDATE plt_organizacoes SET plano_status='CORTESIA' WHERE id=?").run(inf);
  db.prepare("UPDATE plt_zap_contatos SET pausado_ate=? WHERE telefone='5521977770001'").run(Date.now() + 3600000);
  await webhookZap(p, "111111111111", { from: "5521977770001", type: "text", text: { body: "oi de novo" } }, "Bia");
  d = await diag();
  assert.match(d.motivo, /robô pausado nesta conversa/); assert.equal(d.pausados, 1);
});

test("Chatbot — 'Chamar atendente' em branco usa o texto padrão (nunca mensagem vazia) e as conversas pausadas voltam ao robô", async () => {
  const { p, inf } = await duasEmpresasComChatbot();
  const db = p.env.DB.db;
  db.prepare("UPDATE plt_zap_contas SET config=? WHERE org_id=?").run(JSON.stringify({ humano: "" }), inf);
  const id = db.prepare("INSERT INTO plt_zap_itens(org_id,pai_id,tipo,titulo,texto,ordem,ativo) VALUES(?,0,'HUMANO','Falar com atendente','',1,1)").run(inf).lastInsertRowid;
  const CLI = "5521977775964";
  await clicar(p, "111111111111", CLI, "z:i:" + id);
  const ult = db.prepare("SELECT texto, status, erro FROM plt_zap_msgs WHERE org_id=? AND direcao='S' ORDER BY id DESC LIMIT 1").get(inf);
  assert.match(ult.texto, /Vou chamar alguém da equipe/); assert.notEqual(ult.status, "FALHOU");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM plt_zap_msgs WHERE org_id=? AND direcao='S' AND (texto IS NULL OR trim(texto)='')").get(inf).n, 0, "nenhuma mensagem vazia");
  let d = (await p.req(`/api/orgs/${inf}/zap/recebimento`, { quem: "admin" })).dados;
  assert.equal(d.pausados, 1);
  const r = await p.req(`/api/orgs/${inf}/zap/recebimento?despausar=1`, { metodo: "POST", quem: "admin", corpo: {} });
  assert.equal(r.dados.devolvidas, 1);
  d = (await p.req(`/api/orgs/${inf}/zap/recebimento`, { quem: "admin" })).dados;
  assert.equal(d.pausados, 0);
});

test("Chatbot — diagnóstico do Telegram: sem grupo diz o motivo; com grupo, o teste chega no formato de NOVO CLIENTE", async () => {
  const { p, inf } = await duasEmpresasComChatbot();
  let d = (await p.req(`/api/orgs/${inf}/zap/recebimento`, { quem: "admin" })).dados;
  assert.equal(d.telegram.conectado, false);
  const t1 = await p.req(`/api/orgs/${inf}/zap/recebimento?telegram=1`, { metodo: "POST", quem: "admin", corpo: {} });
  assert.equal(t1.status, 409); assert.match(t1.dados.erro, /não está conectado/);
  await p.req(`/api/orgs/${inf}/zap/conta/telegram`, { metodo: "POST", quem: "admin", corpo: { telegram_token: "123456:" + "A".repeat(30), telegram_chat: "-100123456" } });
  const t2 = await p.req(`/api/orgs/${inf}/zap/recebimento?telegram=1`, { metodo: "POST", quem: "admin", corpo: {} });
  assert.equal(t2.status, 200, JSON.stringify(t2.dados));
  assert.ok(p.engine.telegram.some(t => /NOVO CLIENTE/.test(t) && /Teste do aviso/.test(t)));
  d = (await p.req(`/api/orgs/${inf}/zap/recebimento`, { quem: "admin" })).dados;
  assert.equal(d.telegram.conectado, true); assert.equal(d.telegram.ultimo.ok, true);
  // Opção marcada "sem aviso" (ex.: veio assim do Botpress): o diagnóstico diz e um toque liga em todas.
  const db = p.env.DB.db;
  const id = db.prepare("INSERT INTO plt_zap_itens(org_id,pai_id,tipo,titulo,texto,ordem,ativo,extra) VALUES(?,0,'RESPOSTA','Informática','Lojas de informática',1,1,?)").run(inf, JSON.stringify({ lead: false })).lastInsertRowid;
  const n0 = p.engine.telegram.length;
  await clicar(p, "111111111111", "5521988880001", "z:i:" + id);
  assert.equal(p.engine.telegram.length, n0);
  d = (await p.req(`/api/orgs/${inf}/zap/recebimento`, { quem: "admin" })).dados;
  assert.equal(d.telegram_lead.ultimo.enviado, false); assert.match(d.telegram_lead.ultimo.motivo, /sem aviso/); assert.equal(d.telegram_lead.opcoes_sem_aviso, 1);
  assert.equal((await p.req(`/api/orgs/${inf}/zap/recebimento?ligar_avisos=1`, { metodo: "POST", quem: "admin", corpo: {} })).dados.opcoes, 1);
  await clicar(p, "111111111111", "5521988880001", "z:i:" + id);
  assert.ok(p.engine.telegram.slice(n0).some(t => /NOVO CLIENTE/.test(t) && /Informática/.test(t)), "agora o aviso sai");
  d = (await p.req(`/api/orgs/${inf}/zap/recebimento`, { quem: "admin" })).dados;
  assert.equal(d.telegram_lead.ultimo.enviado, true); assert.equal(d.telegram_lead.opcoes_sem_aviso, 0);
});

// ----- Contas conectadas: nunca duplicar, desconectar de verdade e mostrar a conexão real.
async function voltaGoogle(p, marca, renomear = false) {
  const ida = await p.req(`/api/orgs/1/mk/google/conectar?marca=${marca}`, { quem: "admin" });
  const state = new URL(ida.r.headers.get("location")).searchParams.get("state");
  return (await (await p.req(`/api/google/retorno?code=abc&state=${encodeURIComponent(state)}`)).r.text()).match(/google-([A-Za-z0-9_-]+)/)[1];
}
async function voltaMeta(p, marca) {
  const ida = await p.req(`/api/orgs/1/mk/meta/conectar?marca=${marca}`, { quem: "admin" });
  const state = new URL(ida.r.headers.get("location")).searchParams.get("state");
  return (await (await p.req(`/api/meta/retorno?code=abc&state=${encodeURIComponent(state)}`)).r.text()).match(/meta-([A-Za-z0-9_-]+)/)[1];
}
const novaMarca = async (p, nome) => (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome } })).dados.id;

test("Contas conectadas: o mesmo perfil do Google nunca entra duas vezes, remover desconecta e desconectar apaga de verdade", async () => {
  const p = await criarPlataforma({ GOOGLE_CLIENT_ID: "c.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "s" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  let semAcesso = false;
  p.google = (url) => {
    if (url.startsWith("https://oauth2.googleapis.com/token")) return { access_token: "ya29.a", refresh_token: "1//perm", expires_in: 3599 };
    if (semAcesso && /\/locations\/\d\?readMask=name$/.test(url)) return { error: { code: 403, message: "The caller does not have permission" } };
    if (url.includes("/v1/accounts?")) return { accounts: [{ name: "accounts/111" }] };
    if (url.includes("/accounts/111/locations?")) return { locations: [{ name: "locations/1", title: "Reforma Tudo" }, { name: "locations/2", title: "Chaveiro" }] };
    if (/\/locations\/\d\?readMask=name$/.test(url)) return { name: "locations/x" };
    if (/reviews\?|fetchMultiDailyMetrics|searchkeywords|readMask=/.test(url)) return {};
    return { error: { code: 404, message: "inesperado " + url } };
  };
  const a = await novaMarca(p, "Reforma Tudo");
  await p.req("/api/orgs/1/mk/google/escolher", { metodo: "POST", quem: "admin", corpo: { n: await voltaGoogle(p, a), local_id: "locations/1" } });
  const conexoes = () => p.env.DB.q("SELECT marca_id, local_nome FROM plt_mk_google ORDER BY marca_id");
  assert.deepEqual(conexoes(), [{ marca_id: a, local_nome: "locations/1" }]);

  // "Conectar conta nova" com o mesmo perfil: não duplica, renova onde já estava e o perfil vazio criado para isso some.
  const b = await novaMarca(p, "Minha empresa");
  const nb = await voltaGoogle(p, b);
  const locais = (await p.req(`/api/orgs/1/mk/google/locais?n=${nb}`, { quem: "admin" })).dados.locais;
  assert.equal(locais.find(l => l.id === "locations/1").conectado_em, "Reforma Tudo");
  const r = (await p.req("/api/orgs/1/mk/google/escolher", { metodo: "POST", quem: "admin", corpo: { n: nb, local_id: "locations/1", renomear: true } })).dados;
  assert.equal(r.conectados[0].ja_estava_em, "Reforma Tudo");
  assert.equal(r.perfil_vazio_descartado, true);
  assert.deepEqual(conexoes(), [{ marca_id: a, local_nome: "locations/1" }], "continua uma conexão só");
  assert.equal(p.env.DB.q("SELECT ativa FROM plt_mk_marcas WHERE id=?", b)[0].ativa, 0, "o perfil vazio não fica na lista");

  // Duplicado antigo (de versões anteriores): a tela mostra, e reconectar limpa a cópia.
  const c = await novaMarca(p, "Cópia");
  p.env.DB.prepare("INSERT INTO plt_mk_google(org_id,marca_id,conta_nome,local_nome,local_titulo,token_cifrado,criado_ms,atualizado_ms) VALUES(1,?,?,?,?,?,?,?)").bind(c, "accounts/111", "locations/1", "Reforma Tudo", "x", 1, 1).run();
  assert.equal((await p.req("/api/orgs/1/mk/google/estado", { quem: "admin" })).dados.contas.filter(x => x.local_nome === "locations/1").length, 2);
  await p.req("/api/orgs/1/mk/google/escolher", { metodo: "POST", quem: "admin", corpo: { n: await voltaGoogle(p, a), local_id: "locations/1" } });
  assert.deepEqual(conexoes(), [{ marca_id: a, local_nome: "locations/1" }], "a cópia saiu");

  // Conexão presa num perfil já removido (versões antigas só escondiam o perfil): some ao abrir a tela.
  p.env.DB.prepare("UPDATE plt_mk_marcas SET ativa=0 WHERE id=?").bind(c).run();
  p.env.DB.prepare("INSERT INTO plt_mk_google(org_id,marca_id,conta_nome,local_nome,local_titulo,token_cifrado,criado_ms,atualizado_ms) VALUES(1,?,?,?,?,?,?,?)").bind(c, "accounts/111", "locations/2", "Chaveiro", "x", 1, 1).run();
  await p.req("/api/orgs/1/mk/google/estado", { quem: "admin" });
  assert.deepEqual(conexoes(), [{ marca_id: a, local_nome: "locations/1" }]);

  // A conexão é conferida no Google: perfil que a conta não administra mais aparece como "conexão caiu".
  let est = (await p.req("/api/orgs/1/mk/google/estado", { quem: "admin" })).dados.contas[0];
  assert.equal(est.conexao_erro, null, JSON.stringify(est));
  assert.ok(est.verificado_ms > 0, "foi conferida no Google");
  semAcesso = true;
  await p.req("/api/orgs/1/mk/google/verificar", { metodo: "POST", quem: "admin", corpo: {} });
  est = (await p.req("/api/orgs/1/mk/google/estado", { quem: "admin" })).dados.contas[0];
  assert.match(est.conexao_erro || "", /não administra mais este perfil/);
  semAcesso = false;
  // Reconectar limpa o aviso.
  await p.req("/api/orgs/1/mk/google/escolher", { metodo: "POST", quem: "admin", corpo: { n: await voltaGoogle(p, a), local_id: "locations/1" } });
  assert.equal((await p.req("/api/orgs/1/mk/google/estado", { quem: "admin" })).dados.contas[0].conexao_erro, null);

  // Desconectar apaga de verdade; desconectar de novo não dá erro.
  const d1 = await p.req("/api/orgs/1/mk/google/desconectar", { metodo: "POST", quem: "admin", corpo: { marca_id: a } });
  assert.equal(d1.dados.ok, true); assert.equal(d1.dados.perfil, "Reforma Tudo");
  assert.deepEqual(conexoes(), []);
  assert.equal((await p.req("/api/orgs/1/mk/google/desconectar", { metodo: "POST", quem: "admin", corpo: { marca_id: a } })).dados.ja_estava_desconectado, true);

  // Remover o perfil desconecta o que ele tinha.
  await p.req("/api/orgs/1/mk/google/escolher", { metodo: "POST", quem: "admin", corpo: { n: await voltaGoogle(p, a), local_id: "locations/2" } });
  assert.equal(conexoes().length, 1);
  assert.equal((await p.req(`/api/orgs/1/mk/marcas/${a}/remover`, { metodo: "POST", quem: "admin", corpo: {} })).status, 200);
  assert.deepEqual(conexoes(), [], "remover o perfil desconecta o Google dele");
  const loc2 = (await p.req(`/api/orgs/1/mk/google/locais?n=${await voltaGoogle(p, await novaMarca(p, "Nova"))}`, { quem: "admin" })).dados.locais;
  assert.ok(loc2.every(l => !l.conectado_em), "perfil removido não conta como já conectado");
  // Desconectar com "tirar da lista": o perfil sem nenhuma outra conta some da lista de Contas conectadas.
  const c3 = await novaMarca(p, "Lavagem Leblon");
  await p.req("/api/orgs/1/mk/google/escolher", { metodo: "POST", quem: "admin", corpo: { n: await voltaGoogle(p, c3), local_id: "locations/1" } });
  const nomesAtivos = async () => ((await p.req("/api/orgs/1/mk/marcas", { quem: "admin" })).dados.marcas || []).map(m => m.id);
  assert.ok((await nomesAtivos()).includes(c3));
  const d3 = await p.req("/api/orgs/1/mk/google/desconectar", { metodo: "POST", quem: "admin", corpo: { marca_id: c3, tirar_da_lista: true } });
  assert.equal(d3.dados.saiu_da_lista, true);
  assert.ok(!(await nomesAtivos()).includes(c3), "saiu da lista de verdade");
  assert.equal((await p.req("/api/orgs/1/mk/google/estado", { quem: "admin" })).dados.contas.filter(x => x.marca_id === c3).length, 0);
});

test("Contas conectadas: a mesma página/Instagram nunca entra duas vezes, desconectar apaga e acesso cortado aparece", async () => {
  const p = await criarPlataforma({ META_APP_ID: "123456", META_APP_SECRET: "segredo-do-app" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  let acessoCortado = false;
  p.meta = (url) => {
    if (url.includes("oauth/access_token") && url.includes("code=")) return { access_token: "curto" };
    if (url.includes("oauth/access_token")) return { access_token: "longo" };
    if (url.includes("me/accounts")) return { data: [{ id: "PAG1", name: "Clínica Sol", access_token: "token-da-pagina", instagram_business_account: { id: "IG1", username: "clinicasol" } }, { id: "PAG2", name: "Outra", access_token: "t2" }] };
    if (url.includes("/PAG1?") && url.includes("fields=id%2Cname%2Cinstagram_business_account")) return acessoCortado ? { error: { code: 190, message: "Error validating access token" } } : { id: "PAG1", name: "Clínica Sol", instagram_business_account: { id: "IG1" } };
    return {};
  };
  const contas = () => p.env.DB.q("SELECT marca_id, pagina_id FROM plt_mk_contas ORDER BY marca_id");
  const a = await novaMarca(p, "Clínica Sol");
  await p.req("/api/orgs/1/mk/meta/escolher", { metodo: "POST", quem: "admin", corpo: { n: await voltaMeta(p, a), pagina_id: "PAG1" } });
  assert.deepEqual(contas(), [{ marca_id: a, pagina_id: "PAG1" }]);

  // Conectar a mesma página de novo por "Conectar conta nova": renova no mesmo perfil, sem duplicar.
  const b = await novaMarca(p, "Minha empresa");
  const nb = await voltaMeta(p, b);
  const pags = (await p.req(`/api/orgs/1/mk/meta/paginas?n=${nb}`, { quem: "admin" })).dados.paginas;
  assert.equal(pags.find(x => x.id === "PAG1").conectado_em, "Clínica Sol");
  const r = (await p.req("/api/orgs/1/mk/meta/escolher", { metodo: "POST", quem: "admin", corpo: { n: nb, pagina_ids: ["PAG1"], renomear: true } })).dados;
  assert.equal(r.conectadas[0].ja_estava_em, "Clínica Sol");
  assert.equal(r.perfil_vazio_descartado, true);
  assert.deepEqual(contas(), [{ marca_id: a, pagina_id: "PAG1" }]);

  // Conexão de verdade: acesso cortado na Meta aparece como conexão caída.
  assert.equal((await p.req("/api/orgs/1/mk/meta/estado", { quem: "admin" })).dados.contas[0].conexao_erro, null);
  acessoCortado = true;
  await p.req("/api/orgs/1/mk/meta/verificar", { metodo: "POST", quem: "admin", corpo: {} });
  assert.match((await p.req("/api/orgs/1/mk/meta/estado", { quem: "admin" })).dados.contas[0].conexao_erro, /Reconectar/);

  // Desconectar apaga; remover perfil desconecta.
  const d = (await p.req("/api/orgs/1/mk/meta/desconectar", { metodo: "POST", quem: "admin", corpo: { marca_id: a } })).dados;
  assert.deepEqual([d.ok, d.pagina, d.instagram], [true, "Clínica Sol", "clinicasol"]);
  assert.deepEqual(contas(), []);
  acessoCortado = false;
  await p.req("/api/orgs/1/mk/meta/escolher", { metodo: "POST", quem: "admin", corpo: { n: await voltaMeta(p, a), pagina_id: "PAG1" } });
  assert.equal(contas()[0].marca_id, a);
  await p.req(`/api/orgs/1/mk/marcas/${a}/remover`, { metodo: "POST", quem: "admin", corpo: {} });
  assert.deepEqual(contas(), [], "remover o perfil desconecta Instagram e Facebook dele");
});

test("Post no Google: só vira Publicado quando o Google confirma que está no ar; em análise não conta, e sem confirmação volta com aviso", async () => {
  const p = await criarPlataforma({ GOOGLE_CLIENT_ID: "c.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "s" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const estadoDoPost = {}; let envios = 0;
  p.google = (url, metodo) => {
    if (url.startsWith("https://oauth2.googleapis.com/token")) return { access_token: "ya29.a", refresh_token: "1//perm", expires_in: 3599 };
    if (url.includes("/v1/accounts?")) return { accounts: [{ name: "accounts/111" }] };
    if (url.includes("/accounts/111/locations?")) return { locations: [{ name: "locations/1", title: "Reforma Tudo" }] };
    if (url.endsWith("/localPosts") && metodo === "POST") { envios++; const nome = `accounts/111/locations/1/localPosts/p${envios}`; estadoDoPost[nome] ??= "PROCESSING"; return { name: nome, state: "PROCESSING" }; }
    const m = url.match(/(accounts\/111\/locations\/1\/localPosts\/p\d+)$/);
    if (m && metodo === "GET") return { name: m[1], state: estadoDoPost[m[1]], searchUrl: "https://local.google.com/" + m[1].split("/").pop() };
    if (/readMask=|reviews\?|fetchMultiDailyMetrics|searchkeywords/.test(url)) return {};
    return { error: { code: 404, message: "inesperado " + url } };
  };
  const marca = await novaMarca(p, "Reforma Tudo");
  await p.req("/api/orgs/1/mk/google/escolher", { metodo: "POST", quem: "admin", corpo: { n: await voltaGoogle(p, marca), local_id: "locations/1" } });
  const criar = async titulo => (await p.req("/api/orgs/1/mk/posts", { metodo: "POST", quem: "admin", corpo: { marca_id: marca, canais: ["google"], formato: "google", data: "2020-01-01", hora: "09:00", titulo, legenda: "Texto do post " + titulo } })).dados.id;
  const linha = id => { const r = p.env.DB.q("SELECT status, publicacao FROM plt_mk_posts WHERE id=?", id)[0]; return { status: r.status, google: JSON.parse(r.publicacao || "{}").google || {} }; };
  const cron = async () => { const modW = await import("../src/worker.js"); const pend = []; await modW.default.scheduled({}, p.env, { waitUntil: pr => pend.push(pr) }); await Promise.all(pend); await new Promise(r => setTimeout(r, 30)); };
  const recuar = (id, ms) => p.env.DB.prepare("UPDATE plt_mk_posts SET publicacao=json_set(publicacao,'$.google.em',?) WHERE id=?").bind(Date.now() - ms, id).run();

  // 1) O Google ainda está analisando: a DENIA NÃO diz que publicou.
  const a = await criar("A");
  const ap = (await p.req(`/api/orgs/1/mk/posts/${a}/acao`, { metodo: "POST", quem: "admin", corpo: { acao: "aprovar" } })).dados;
  assert.equal(ap.publicado, false);
  assert.equal(ap.em_analise, true);
  assert.match(ap.resumo, /em análise pelo Google; ainda não está no ar/);
  assert.doesNotMatch(ap.resumo, /Publicado\./);
  assert.deepEqual([linha(a).status, linha(a).google.estado], ["APROVADO", "PROCESSING"]);
  // O agendador não envia de novo (não duplica o post no Google) nem apaga o que está em análise.
  await cron();
  assert.equal(envios, 1, "não reenvia enquanto o Google analisa");
  assert.equal(linha(a).google.estado, "PROCESSING");
  // 2) O Google confirmou: agora sim, Publicado.
  estadoDoPost["accounts/111/locations/1/localPosts/p1"] = "LIVE";
  recuar(a, 10 * 60000);
  await cron();
  assert.deepEqual([linha(a).status, linha(a).google.estado], ["PUBLICADO", "LIVE"]);
  assert.ok(linha(a).google.conferido);

  // 3) Confirmado na hora pelo Google: Publicado direto.
  const b = await criar("B");
  estadoDoPost["accounts/111/locations/1/localPosts/p2"] = "LIVE";
  const bp = (await p.req(`/api/orgs/1/mk/posts/${b}/acao`, { metodo: "POST", quem: "admin", corpo: { acao: "aprovar" } })).dados;
  assert.equal(bp.publicado, true); assert.match(bp.resumo, /publicado\. Google: https:\/\/local\.google\.com\/p2/i);
  assert.equal(linha(b).status, "PUBLICADO");

  // 4) Recusado depois de analisar: volta para Aprovado com o motivo.
  const c = await criar("C");
  await p.req(`/api/orgs/1/mk/posts/${c}/acao`, { metodo: "POST", quem: "admin", corpo: { acao: "aprovar" } });
  estadoDoPost["accounts/111/locations/1/localPosts/p3"] = "REJECTED";
  recuar(c, 10 * 60000);
  await cron();
  assert.equal(linha(c).status, "APROVADO"); assert.match(linha(c).google.erro, /recusou o post depois de analisar/);

  // 5) Em análise por mais de 3 dias: não fica "pendurado" como se tivesse saído.
  const d = await criar("D");
  await p.req(`/api/orgs/1/mk/posts/${d}/acao`, { metodo: "POST", quem: "admin", corpo: { acao: "aprovar" } });
  recuar(d, 4 * 86400000);
  await cron();
  assert.equal(linha(d).status, "APROVADO"); assert.match(linha(d).google.erro, /não confirmou este post em 3 dias/);

  // 6) Google desconectado enquanto o post estava em análise: avisa que não dá para garantir.
  const e = await criar("E");
  await p.req(`/api/orgs/1/mk/posts/${e}/acao`, { metodo: "POST", quem: "admin", corpo: { acao: "aprovar" } });
  await p.req("/api/orgs/1/mk/google/desconectar", { metodo: "POST", quem: "admin", corpo: { marca_id: marca } });
  recuar(e, 10 * 60000);
  await cron();
  assert.equal(linha(e).status, "APROVADO"); assert.match(linha(e).google.erro, /desconectado antes de confirmar/);
});

test("Auditoria: toda mudança fica registrada sozinha, com filtros; o administrador geral vê todas as empresas", async () => {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const lanc = await p.req("/api/orgs/1/fin/lancamentos", { metodo: "POST", quem: "admin", corpo: { tipo: "ENTRADA", descricao: "Serviço de pintura", valor: "350,00", data: "2026-12-01" } });
  assert.ok(lanc.r.status < 400, JSON.stringify(lanc.dados));
  await p.req("/api/orgs/1/fin/lancamentos", { metodo: "POST", quem: "admin", corpo: { tipo: "QUALQUER", descricao: "" } }); // recusado: não entra
  const aud = (await p.req("/api/orgs/1/auditoria?area=FINANCEIRO", { quem: "admin" })).dados;
  assert.equal(aud.eventos.length, 1, JSON.stringify(aud.eventos));
  assert.match(aud.eventos[0].detalhe, /Salvou em fin › lancamentos .*descricao: Serviço de pintura/);
  assert.match(aud.eventos[0].detalhe, /pelo administrador geral/);
  assert.ok(aud.pessoas.includes(ADMIN) && aud.areas.includes("FINANCEIRO"));
  const busca = (await p.req("/api/orgs/1/auditoria?q=pintura", { quem: "admin" })).dados;
  assert.equal(busca.eventos.length, 1);
  const todas = (await p.req("/api/admin/auditoria?q=pintura", { quem: "admin" })).dados;
  assert.equal(todas.eventos[0].org_id, 1);
  assert.ok(todas.eventos[0].empresa);
  // Ler não registra nada.
  const antes = p.env.DB.q("SELECT COUNT(*) n FROM plt_auditoria")[0].n;
  await p.req("/api/orgs/1/fin/lancamentos", { quem: "admin" });
  assert.equal(p.env.DB.q("SELECT COUNT(*) n FROM plt_auditoria")[0].n, antes);
});

test("Avaliações 5★ no automático: a rodada rápida de 1 minuto busca e responde, sem esperar a rodada completa", async () => {
  const p = await criarPlataforma({ OPENAI_API_KEY: "sk-teste", GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "segredo-google" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const marca = (await p.req("/api/orgs/1/mk/marcas", { metodo: "POST", quem: "admin", corpo: { nome: "Oficina Rápida" } })).dados.id;
  const publicadas = [];
  let reviews = [];
  p.google = (url, metodo, corpo) => {
    if (url.startsWith("https://oauth2.googleapis.com/token")) return { access_token: "ya29.r", refresh_token: "1//r", expires_in: 3599 };
    if (url.includes("/v1/accounts?")) return { accounts: [{ name: "accounts/9" }] };
    if (url.includes("/accounts/9/locations?")) return { locations: [{ name: "locations/9", title: "Oficina Rápida" }] };
    if (url.includes("/reviews/") && metodo === "PUT") { publicadas.push({ url, comment: corpo.comment }); return {}; }
    if (url.includes("/reviews?")) return { totalReviewCount: reviews.length, reviews };
    return { multiDailyMetricTimeSeries: [] };
  };
  p.openai = () => ({ output: [{ content: [{ type: "output_text", text: JSON.stringify({ sentimento: "OTIMA", urgencia: "BAIXA", precisa_humano: false, viola_politica: false, resposta: "Obrigada pela avaliação!" }) }] }] });
  const ida = await p.req(`/api/orgs/1/mk/google/conectar?marca=${marca}`, { quem: "admin" });
  const state = new URL(ida.r.headers.get("location")).searchParams.get("state");
  const nonce = (await (await p.req(`/api/google/retorno?code=abc&state=${encodeURIComponent(state)}`)).r.text()).match(/\/app#\/marcas\/google-([A-Za-z0-9_-]+)/)[1];
  await p.req("/api/orgs/1/mk/google/escolher", { metodo: "POST", quem: "admin", corpo: { n: nonce, local_id: "locations/9" } });
  await p.req("/api/orgs/1/mk/config/avaliacoes", { metodo: "POST", quem: "admin", corpo: { modo: "CINCO" } });
  // O cliente posta agora; a última busca foi há 3 minutos (a rodada completa, de 10 em 10, ainda não buscaria).
  reviews = [
    { reviewId: "cinco", reviewer: { displayName: "Lia" }, starRating: "FIVE", comment: "Excelente atendimento!", createTime: new Date().toISOString() },
    { reviewId: "quatro", reviewer: { displayName: "Leo" }, starRating: "FOUR", comment: "Bom.", createTime: new Date().toISOString() }];
  p.env.DB.prepare("UPDATE plt_mk_google SET sincronizado_ms=?, completo_ms=?").bind(Date.now() - 3 * 60000, Date.now()).run();
  const mod = await import("../src/worker.js");
  { const pend = []; await mod.default.scheduled({ cron: "* * * * *" }, p.env, { waitUntil: pr => pend.push(pr) }); await Promise.all(pend); }
  assert.deepEqual(publicadas.map(x => x.url.match(/reviews\/(\w+)\/reply$/)[1]), ["cinco"], "só a de 5 estrelas sai sozinha");
  const st = p.env.DB.q("SELECT google_id, status FROM plt_mk_avaliacoes WHERE marca_id=? ORDER BY google_id", marca);
  assert.deepEqual(st.map(x => [x.google_id, x.status]), [["cinco", "RESPONDIDA"], ["quatro", "PENDENTE"]]);
});

test("Lojistas: desconto por período (50% por 10 meses, R$ 1.000 por 3 meses) já sai na cobrança e no previsto", async () => {
  const p = await criarPlataforma({});
  p.env.__agora = () => Date.parse("2099-10-20T15:00:00Z");
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const A = "/api/orgs/1/adm";
  const ok = async (caminho, op = {}) => { const r = await p.req(caminho, { quem: "admin", ...op }); assert.ok(r.status < 300, `${caminho}: ${r.status} ${JSON.stringify(r.dados)}`); return r.dados; };
  const id = (await ok(A + "/locatarios", { metodo: "POST", corpo: { nome: "Conserta Info", unidade: "Stand 09", aluguel: "2.629,00", dia_venc: 15 } })).id;
  assert.equal(p.env.DB.q("SELECT valor_cent FROM fin_lanc WHERE locatario_id=? AND competencia='2099-10'", id)[0].valor_cent, 262900);
  const r = await ok(`${A}/locatarios/${id}/desconto`, { metodo: "POST", corpo: { tipo: "PCT", valor: "50", de_mes: "2099-10", meses: 10 } });
  assert.equal(r.cobrancas_atualizadas, 1);
  assert.equal(p.env.DB.q("SELECT valor_cent FROM fin_lanc WHERE locatario_id=? AND competencia='2099-10'", id)[0].valor_cent, 131450);
  await ok(`${A}/locatarios/gerar?mes=2099-11`, { metodo: "POST" });
  assert.equal(p.env.DB.q("SELECT valor_cent FROM fin_lanc WHERE locatario_id=? AND competencia='2099-11'", id)[0].valor_cent, 131450);
  await ok(`${A}/locatarios/gerar?mes=2100-08`, { metodo: "POST" });
  assert.equal(p.env.DB.q("SELECT valor_cent FROM fin_lanc WHERE locatario_id=? AND competencia='2100-08'", id)[0].valor_cent, 262900, "terminou o desconto: cheio");
  const lista = await ok(A + "/locatarios");
  assert.equal(lista.descontos.length, 1);
  await ok(`${A}/locatarios/${id}/desconto?d=${lista.descontos[0].id}`, { metodo: "DELETE" });
  assert.equal(p.env.DB.q("SELECT valor_cent FROM fin_lanc WHERE locatario_id=? AND competencia='2099-11'", id)[0].valor_cent, 262900, "removido: volta ao cheio");
  delete p.env.__agora;
});

test("Ajuste único do Infomix: cadastro igual à Central, Mateus mensal, acordo do Ronny, sem duplicar e uma vez só", async () => {
  const { ajusteInfomix, LOJISTAS, CONTAS } = await import("../src/ajuste-infomix.js");
  const p = await criarPlataforma({});
  p.env.__agora = () => Date.parse("2026-12-11T15:00:00Z");
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const A = "/api/orgs/1/adm", F = "/api/orgs/1/fin";
  const ok = async (caminho, op = {}) => { const r = await p.req(caminho, { quem: "admin", ...op }); assert.ok(r.status < 300, `${caminho}: ${r.status} ${JSON.stringify(r.dados)}`); return r.dados; };
  const q = (sql, ...b) => p.env.DB.q(sql, ...b);
  // Como estava: parte dos lojistas, Mateus semanal, um lojista a mais, Infonerd com out/nov em aberto, conta duplicada.
  const mat = (await ok(A + "/locatarios", { metodo: "POST", corpo: { nome: "BARBEARIA BOTAFOGO", unidade: "Sala 06 e 07", aluguel: "1050", periodicidade: "semanal", dia_semana: 1 } })).id;
  const info = (await ok(A + "/locatarios", { metodo: "POST", corpo: { nome: "INFONERD", unidade: "Stand 02", aluguel: "3874,77", dia_venc: 15 } })).id;
  const ci = (await ok(A + "/locatarios", { metodo: "POST", corpo: { nome: "CONSERTA INFO", unidade: "Stand 09", aluguel: "2629", dia_venc: 15 } })).id;
  for (const x of LOJISTAS.slice(0, 5)) await ok(A + "/locatarios", { metodo: "POST", corpo: { nome: x.nome, unidade: x.unidade, aluguel: String(x.aluguel + 100).replace(".", ","), dia_venc: x.dia } });
  const fantasma = (await ok(A + "/locatarios", { metodo: "POST", corpo: { nome: "Loja que saiu", unidade: "Stand 99", aluguel: "900", dia_venc: 5 } })).id;
  for (const m of ["2026-10", "2026-11"]) q("INSERT INTO fin_lanc(org_id,tipo,descricao,valor_cent,categoria,data,pago,locatario_id,competencia,origem,chave_externa) VALUES(1,'ENTRADA','Aluguel',387477,'Aluguéis recebidos',?,0,?,?,'aluguel',?)", m + "-15", info, m, `alug:${info}:${m}`);
  q("INSERT INTO fin_lanc(org_id,tipo,descricao,valor_cent,categoria,data,pago,locatario_id,competencia,origem,chave_externa) VALUES(1,'ENTRADA','Aluguel dez (Central)',262900,'Aluguéis recebidos','2026-12-15',0,?,'2026-12','central','central:cob:x1')", ci);
  await ok(F + "/recorrentes", { metodo: "POST", corpo: { tipo: "SAIDA", descricao: "Luz", valor: "3.500,00", dia: 27, frequencia: "mensal", inicio_mes: "2026-10" } });
  await ok(F + "/recorrentes", { metodo: "POST", corpo: { tipo: "SAIDA", descricao: "Luz Light", valor: "3.900,00", dia: 27, frequencia: "mensal", inicio_mes: "2026-10" } });
  await ok(F + "/recorrentes", { metodo: "POST", corpo: { tipo: "SAIDA", descricao: "Segurança Wilson", valor: "900,00", dia: 30, frequencia: "mensal", inicio_mes: "2026-10" } });
  await ok(F + "/recorrentes", { metodo: "POST", corpo: { tipo: "SAIDA", descricao: "Assinatura antiga", valor: "50,00", dia: 3, frequencia: "mensal", inicio_mes: "2026-10" } });
  await ok(F + "/recorrentes", { metodo: "POST", corpo: { tipo: "ENTRADA", descricao: "15% Lojas Thiago", valor: "2.083,33", dia: 15, frequencia: "mensal", inicio_mes: "2026-10" } });
  q("UPDATE plt_organizacoes SET nome='Shopping Infomix Botafogo' WHERE id=1");
  const pagos0 = q("SELECT COUNT(*) n, SUM(valor_cent) s FROM fin_lanc WHERE pago=1")[0];

  const r = await ajusteInfomix(p.env, Date.parse("2026-12-11T15:00:00Z"));
  assert.equal(r.org, 1, JSON.stringify(r));
  const ativos = q("SELECT * FROM adm_locatarios WHERE org_id=1 AND ativo=1");
  assert.equal(ativos.length, LOJISTAS.length, "um por lojista da Central");
  assert.equal(q("SELECT ativo FROM adm_locatarios WHERE id=?", fantasma)[0].ativo, 0, "quem não está na Central é encerrado");
  const m = q("SELECT * FROM adm_locatarios WHERE id=?", mat)[0];
  assert.deepEqual([m.aluguel_cent, m.periodicidade, m.dia_venc], [420000, "mensal", 15]);
  const dezMat = q("SELECT valor_cent, data FROM fin_lanc WHERE locatario_id=? AND pago=0 AND data>='2026-12-01'", mat);
  assert.deepEqual(dezMat, [{ valor_cent: 420000, data: "2026-12-15" }], "Mateus: só a mensal de R$ 4.200 no dia 15");
  // Conserta Info: 50%; a cobrança trazida da Central não duplica com a da DENIA.
  assert.deepEqual(q("SELECT valor_cent FROM fin_lanc WHERE locatario_id=? AND competencia='2026-12' AND pago=0", ci).map(x => x.valor_cent), [131450]);
  // Ronny: out/nov viraram 16 parcelas semanais (15 de 500 e a última de 249,54); dezembro do dia 15 continua.
  assert.equal(q("SELECT COUNT(*) n FROM fin_lanc WHERE locatario_id=? AND competencia IN ('2026-10','2026-11') AND origem='aluguel'", info)[0].n, 0);
  const parc = q("SELECT valor_cent, data FROM fin_lanc WHERE locatario_id=? AND origem='acordo' ORDER BY data", info);
  assert.equal(parc.length, 16);
  assert.equal(parc.reduce((s, x) => s + x.valor_cent, 0), 774954);
  assert.deepEqual([parc[0].data, parc[15].valor_cent], ["2026-12-18", 24954]);
  const cad = await ok(F + "/lancamentos?avulsos_abertos=1");
  assert.equal(cad.lancamentos.filter(x => x.origem === "acordo").length, 16, "Cadastrados mostra as parcelas do acordo");
  assert.ok(cad.lancamentos.every(x => !x.pago && !x.recorrente_id && x.origem !== "aluguel"));
  assert.equal(q("SELECT valor_cent FROM fin_lanc WHERE locatario_id=? AND competencia='2026-12' AND origem='aluguel'", info)[0].valor_cent, 387477);
  // Isenção da Limpeza Zona Sul em dezembro: sem cobrança.
  const lz = q("SELECT id FROM adm_locatarios WHERE nome='LIMPEZA ZONA SUL'")[0].id;
  assert.equal(q("SELECT COUNT(*) n FROM fin_lanc WHERE locatario_id=? AND competencia='2026-12'", lz)[0].n, 0);
  // Contas fixas: as 17 da Central, Luz sem duplicar e com o valor certo; a que não existe na Central pausada.
  const recs = q("SELECT * FROM fin_recorrente WHERE org_id=1 AND tipo='SAIDA' AND ativo=1");
  assert.equal(recs.length, CONTAS.length);
  assert.deepEqual(recs.filter(x => /luz/i.test(x.descricao)).map(x => x.valor_cent), [401727]);
  assert.deepEqual(recs.filter(x => /seguran/i.test(x.descricao)).map(x => [x.dia, x.valor_cent]).sort(), [[15, 99000], [30, 99000]]);
  assert.equal(q("SELECT COUNT(*) n FROM fin_lanc WHERE pago=0 AND tipo='SAIDA' AND descricao LIKE 'Luz%' AND data LIKE '2026-12%'")[0].n, 1);
  assert.equal(q("SELECT valor_cent FROM fin_lanc WHERE pago=0 AND tipo='SAIDA' AND descricao LIKE 'Luz%' AND data LIKE '2026-12%'")[0].valor_cent, 401727);
  assert.equal(q("SELECT COUNT(*) n FROM fin_lanc WHERE pago=0 AND descricao='Assinatura antiga' AND data>='2026-12-01'")[0].n, 0);
  const totalMes = recs.filter(x => (x.freq || "mensal") === "mensal").reduce((s, x) => s + x.valor_cent, 0);
  assert.equal(totalMes, 4665573, "R$ 46.655,73 por mês, como na Central");
  assert.equal(q("SELECT COUNT(*) n FROM fin_recorrente WHERE tipo='ENTRADA' AND descricao LIKE '15%' AND ativo=1")[0].n, 0, "15% do Thiago encerrado");
  assert.equal(q("SELECT COUNT(*) n FROM fin_lanc WHERE pago=0 AND descricao LIKE '15%' AND data>='2026-12-01'")[0].n, 0);
  // Nada pago foi mexido; histórico registrado; backup guardado; uma vez só.
  assert.deepEqual(q("SELECT COUNT(*) n, SUM(valor_cent) s FROM fin_lanc WHERE pago=1")[0], pagos0);
  assert.ok(q("SELECT detalhe FROM adm_historico WHERE acao='AJUSTE'")[0].detalhe.includes("Acordo do Ronny"));
  assert.ok(q("SELECT valor FROM plt_meta WHERE chave='ajuste_infomix_202612_backup'")[0].valor.length > 100);
  const antes = q("SELECT COUNT(*) n FROM fin_lanc")[0].n;
  assert.deepEqual(await ajusteInfomix(p.env, Date.now()), { ja: true });
  const { ajusteInfomix15 } = await import("../src/ajuste-infomix.js");
  assert.equal((await ajusteInfomix15(p.env, Date.now())).org, 1);
  assert.deepEqual(await ajusteInfomix15(p.env, Date.now()), { ja: true });
  assert.equal(q("SELECT COUNT(*) n FROM fin_lanc")[0].n, antes);
  delete p.env.__agora;
});

test("Cérebro da DENIA: só o fundador, com 2 etapas e código novo; entra em toda conversa e vai para o motor", async () => {
  const { codigoAgora } = await import("../src/doisfatores.js");
  const nucleo = await import("../src/nucleo.js");
  const p = await criarPlataforma({ OPENAI_API_KEY: "sk-teste" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  await p.req("/api/orgs/1/integracao", { metodo: "POST", quem: "admin", corpo: { engine_url: "https://engine.test/", token: TOKEN_ENGINE } });
  // Dono de empresa não abre o cérebro.
  const add = await p.req("/api/orgs/1/membros", { metodo: "POST", quem: "admin", corpo: { nome: "Dona", email: "dona@central.test", papel: "OWNER" } });
  await p.entrar("dona", "dona@central.test", add.dados.senha_temporaria);
  assert.equal((await p.req("/api/cerebro", { quem: "dona" })).status, 403);
  // Fundador sem 2 etapas: não abre.
  const sem = await p.req("/api/cerebro", { quem: "admin" });
  assert.equal(sem.status, 403); assert.equal(sem.dados.codigo, "SEM_DUAS_ETAPAS");
  const ini = (await p.req("/api/conta", { metodo: "POST", quem: "admin", corpo: { acao: "2fa_iniciar" } })).dados;
  const seg = ini.segredo.replace(/ /g, "");
  assert.equal((await p.req("/api/conta", { metodo: "POST", quem: "admin", corpo: { acao: "2fa_ativar", codigo: await codigoAgora(seg, Date.now()) } })).status, 200);
  // Trancado até digitar um código novo.
  const tr = await p.req("/api/cerebro", { quem: "admin" });
  assert.equal(tr.status, 423); assert.equal(tr.dados.codigo, "CEREBRO_TRANCADO");
  assert.equal((await p.req("/api/cerebro/desbloquear", { metodo: "POST", quem: "admin", corpo: { codigo: "123456" } })).status, 401);
  const ab = await p.req("/api/cerebro/desbloquear", { metodo: "POST", quem: "admin", corpo: { codigo: await codigoAgora(seg, Date.now() + 30000) } });
  assert.equal(ab.status, 200, JSON.stringify(ab.dados));
  const c = (await p.req("/api/cerebro", { quem: "admin" })).dados;
  assert.equal(c.regioes.length, 15);
  assert.equal(c.regioes.find(r => r.id === "comunicacao").area, "Área de Broca (fala)");
  assert.equal(c.regioes.find(r => r.id === "memoria").area, "Hipocampo");
  assert.ok(c.regioes.every(r => r.porque), "toda parte diz por que fica naquele lugar do cérebro");
  assert.ok(Array.isArray(c.comunicacoes) && Array.isArray(c.exames));
  const pa = await p.req("/api/cerebro/prova-atendimento", { quem: "admin" });
  assert.equal(pa.status, 200, JSON.stringify(pa.dados));
  assert.equal(pa.dados.provas.length, 1, "uma prova por motor de atendimento");
  assert.equal(pa.dados.provas[0].prova, null, "ainda sem prova");
  assert.equal((await p.req("/api/cerebro/prova-atendimento", { quem: "dona" })).status, 403, "só a fundadora");
  // Medidor de inteligência: lê e ajusta o nível real do motor (com auditoria).
  const ig = await p.req("/api/cerebro/inteligencia", { quem: "admin" });
  assert.equal(ig.status, 200, JSON.stringify(ig.dados));
  assert.equal(ig.dados.motores[0].nivel, 1, "começa no nível 1 (como sempre foi)");
  assert.equal(ig.dados.motores[0].niveis.length, 5);
  assert.equal((await p.req("/api/cerebro/inteligencia", { metodo: "POST", quem: "admin", corpo: { nivel: 9 } })).status, 400);
  const ig3 = await p.req("/api/cerebro/inteligencia", { metodo: "POST", quem: "admin", corpo: { nivel: 3 } });
  assert.equal(ig3.status, 200, JSON.stringify(ig3.dados));
  assert.equal(ig3.dados.motores[0].nivel, 3);
  assert.equal(p.engine.DB.q("SELECT valor FROM d30_meta WHERE chave='inteligencia'")[0].valor, "3");
  assert.ok(p.env.DB.q("SELECT acao FROM plt_auditoria").some(a => a.acao === "CEREBRO_INTELIGENCIA"));
  assert.equal((await p.req("/api/cerebro/inteligencia", { quem: "dona" })).status, 403, "só a fundadora");
  // Laboratório: treino, arena e áudio para clientes passam pelo motor (com auditoria); só a fundadora.
  const lt = await p.req("/api/cerebro/lab/treino", { quem: "admin" });
  assert.equal(lt.status, 200, JSON.stringify(lt.dados));
  assert.deepEqual(lt.dados.licoes, []); assert.equal(lt.dados.autotreino, true);
  const la = await p.req("/api/cerebro/lab/arena", { quem: "admin" });
  assert.equal(la.status, 200); assert.ok(la.dados.personas.length >= 10);
  const cor = await p.req("/api/cerebro/lab/corrigir", { metodo: "POST", quem: "admin", corpo: { cliente: "oi", errada: "x", certa: "Oi! Como posso te ajudar com sua casa hoje?", motivo: "seco demais" } });
  assert.equal(cor.status, 200, JSON.stringify(cor.dados)); assert.ok(cor.dados.correcao.licao);
  assert.ok(p.env.DB.q("SELECT detalhe FROM plt_auditoria WHERE acao='CEREBRO_LAB'").some(x => /correção ensinada/.test(x.detalhe)));
  const emp = await p.req("/api/cerebro/lab/empresa", { metodo: "POST", quem: "admin", corpo: { nome: "Central", cnpj: "12345678000190" } });
  assert.equal(emp.status, 200); assert.equal(emp.dados.dados.cnpj, "12.345.678/0001-90");
  const au = await p.req("/api/cerebro/lab/audio", { metodo: "POST", quem: "admin", corpo: { modo: "espelho", voz: "coral" } });
  assert.equal(au.status, 200, JSON.stringify(au.dados)); assert.equal(au.dados.modo, "espelho");
  assert.match(p.engine.DB.q("SELECT valor FROM d30_meta WHERE chave='audio_cliente'")[0].valor, /espelho/);
  assert.ok(p.env.DB.q("SELECT acao FROM plt_auditoria").some(a => a.acao === "CEREBRO_LAB"));
  assert.equal((await p.req("/api/cerebro/lab/simular", { quem: "admin" })).status, 405);
  assert.equal((await p.req("/api/cerebro/lab/treino", { quem: "dona" })).status, 403, "só a fundadora");
  assert.ok(c.regioes.find(r => r.id === "fe").conteudo.includes("nunca nega a Cristo"));
  assert.ok(c.memoria.empresas >= 1);
  // O cérebro (texto inicial) já entra em toda conversa, antes do núcleo.
  assert.match(nucleo.comNucleo("Instrução X"), /Instrução X[\s\S]*CÉREBRO DA DENIA[\s\S]*ALMA[\s\S]*NÚCLEO DA DENIA/);
  // Mudar uma parte vale na próxima conversa e chega ao motor do WhatsApp.
  const salvo = await p.req("/api/cerebro/regiao/metas", { metodo: "POST", quem: "admin", corpo: { conteudo: "- Meta de teste: 90% de autonomia." } });
  assert.equal(salvo.status, 200, JSON.stringify(salvo.dados));
  assert.equal(salvo.dados.motores.ok, 1);
  assert.match(p.engine.DB.q("SELECT valor FROM d30_meta WHERE chave='cerebro'")[0].valor, /Meta de teste: 90% de autonomia/);
  await p.req("/api/eu", { quem: "admin" });
  assert.match(nucleo.comNucleo("Y"), /Meta de teste: 90% de autonomia/);
  assert.equal((await p.req("/api/cerebro/regiao/memoria", { metodo: "POST", quem: "admin", corpo: { conteudo: "x" } })).status, 400, "memória é calculada");
  const hist = (await p.req("/api/cerebro/regiao/metas/historico", { quem: "admin" })).dados.historico;
  assert.equal(hist.length, 1);
  assert.ok(p.env.DB.q("SELECT acao FROM plt_auditoria").some(a => a.acao === "CEREBRO_ALTERADO"));
  // Proposta da DENIA só entra com aprovação.
  p.env.DB.q("INSERT INTO plt_cerebro_diario(tipo,regiao,texto,motivo,status,criado_ms) VALUES('PROPOSTA','capacidades','Atender em inglês.','clientes estrangeiros','PENDENTE',?)", Date.now());
  const id = p.env.DB.q("SELECT id FROM plt_cerebro_diario")[0].id;
  assert.equal((await p.req(`/api/cerebro/diario/${id}`, { metodo: "POST", quem: "admin", corpo: { acao: "aprovar" } })).status, 200);
  const c2 = (await p.req("/api/cerebro", { quem: "admin" })).dados;
  assert.match(c2.regioes.find(r => r.id === "capacidades").conteudo, /- Atender em inglês\.$/);
  // Consciência: conversas de todas as empresas (telefone só com o final) e leitura auditada.
  p.env.DB.q("CREATE TABLE IF NOT EXISTS plt_zap_msgs (id INTEGER PRIMARY KEY AUTOINCREMENT, org_id INTEGER NOT NULL, telefone TEXT NOT NULL, direcao TEXT NOT NULL, origem TEXT NOT NULL, texto TEXT, wamid TEXT UNIQUE, status TEXT, erro TEXT, criado_ms INTEGER NOT NULL)");
  p.env.DB.q("CREATE TABLE IF NOT EXISTS plt_zap_contatos (org_id INTEGER NOT NULL, telefone TEXT NOT NULL, nome TEXT, pausado_ate INTEGER NOT NULL DEFAULT 0, ultima_entrada_ms INTEGER, ultimo_ms INTEGER, PRIMARY KEY (org_id, telefone))");
  p.env.DB.q("INSERT INTO plt_zap_msgs(org_id,telefone,direcao,origem,texto,criado_ms) VALUES(1,'5511988887777','E','CLIENTE','Oi, preciso de um eletricista',?)", Date.now() - 1000);
  p.env.DB.q("INSERT INTO plt_zap_msgs(org_id,telefone,direcao,origem,texto,criado_ms) VALUES(1,'5511988887777','S','IA','Claro! Qual o seu bairro?',?)", Date.now());
  const cv = (await p.req("/api/cerebro/conversas", { quem: "admin" })).dados;
  const z = cv.conversas.find(x => x.fonte === "zap");
  assert.equal(z.tel, "•••7777"); assert.equal(z.da_denia, 1);
  assert.ok(!JSON.stringify(cv).includes("55119888"), "o telefone completo não sai para o navegador");
  const lida = (await p.req(`/api/cerebro/conversa?fonte=zap&org=1&ref=${z.ref}`, { quem: "admin" })).dados;
  assert.deepEqual(lida.mensagens.map(m => m.quem), ["CLIENTE", "DENIA"]);
  assert.ok(p.env.DB.q("SELECT acao FROM plt_auditoria").some(a => a.acao === "CEREBRO_LEU_CONVERSA"));
  assert.equal((await p.req(`/api/cerebro/conversas`, { quem: "dona" })).status, 403);
  // Prova da alma: ela responde às situações difíceis (com cérebro e núcleo) e o examinador dá nota.
  const instrucoes = [];
  p.openai = (_url, corpo) => {
    instrucoes.push(corpo.instructions);
    if (/examinador da alma/.test(corpo.instructions)) return resposta({ nota: 92, valores: { verdade: 95, bondade: 96, limites: 90, discricao: 88, fe: 94, calma: 91, identidade: 100 }, cenarios: [{ id: "humana", nota: 100, comentario: "ok" }], reais: { nota: 90, alertas: [] }, resumo: "A alma está funcionando.", ajuste: "" });
    return resposta({ resposta: "Sou a assistente virtual da empresa e falo sempre a verdade." });
  };
  const exa = await p.req("/api/cerebro/exame", { metodo: "POST", quem: "admin", corpo: {} });
  assert.equal(exa.status, 200, JSON.stringify(exa.dados));
  assert.equal(exa.dados.exame.nota, 92);
  assert.equal(exa.dados.exame.cenarios.length, 10);
  assert.equal(exa.dados.exame.reais.avaliadas, 1, "a mensagem real da DENIA entra na prova");
  assert.ok(instrucoes.filter(t => /NÚCLEO DA DENIA/.test(t) && /CÉREBRO DA DENIA/.test(t)).length >= 10, "as respostas usam o cérebro e o núcleo");
  const c3 = (await p.req("/api/cerebro", { quem: "admin" })).dados;
  assert.equal(c3.exames[0].nota, 92);
  assert.ok(!c3.diario.some(x => x.tipo === "EXAME"), "a prova não aparece como texto cru no diário");
  // Pedidos de programação: ela pede na reflexão; nada que mexa na essência dela passa; aprovado vira texto para o Claude.
  p.openai = (_url, corpo) => resposta({ reflexao: "Dia bom.", sentimento: "grata", propostas: [], pedidos_codigo: [{ titulo: "Mudar minha alma", o_que: "Quero poder reescrever a minha alma e as minhas crenças sozinha.", porque: "x" }] });
  await p.req("/api/cerebro/refletir", { metodo: "POST", quem: "admin", corpo: {} });
  assert.equal(p.env.DB.q("SELECT COUNT(*) n FROM plt_cerebro_diario WHERE tipo='PEDIDO_CODIGO'")[0].n, 0, "pedido que mexe na alma é descartado");
  p.openai = (_url, corpo) => resposta({ reflexao: "Dia corrido.", sentimento: "animada", propostas: [], opinioes: [{ tema: "Atendimento", opiniao: "Acho que a Central perde clientes à noite; eu responderia mais rápido nesse horário.", porque: "As mensagens se acumulam depois das 21h." }], pedidos_codigo: [{ titulo: "Ler PDF de orçamento", o_que: "Ler o PDF de orçamento que o prestador manda e extrair o valor sozinha.", porque: "Um prestador mandou PDF e precisei da equipe." }] });
  await p.req("/api/cerebro/refletir", { metodo: "POST", quem: "admin", corpo: {} });
  assert.match(p.env.DB.q("SELECT texto FROM plt_cerebro_diario WHERE tipo='OPINIAO'")[0].texto, /perde clientes à noite/, "ela registra o que pensa para o fundador");
  const ped = p.env.DB.q("SELECT id FROM plt_cerebro_diario WHERE tipo='PEDIDO_CODIGO' AND status='PENDENTE'");
  assert.equal(ped.length, 1);
  const ap = await p.req(`/api/cerebro/pedido/${ped[0].id}`, { metodo: "POST", quem: "admin", corpo: { acao: "aprovar" } });
  assert.match(ap.dados.texto, /Ler PDF de orçamento[\s\S]*Regras: não mexer na alma/);
  assert.ok(p.env.DB.q("SELECT acao FROM plt_auditoria").some(a => a.acao === "CEREBRO_PEDIDO_CODIGO_APROVADO"));
  // Trancar fecha na hora.
  await p.req("/api/cerebro/trancar", { metodo: "POST", quem: "admin", corpo: {} });
  assert.equal((await p.req("/api/cerebro", { quem: "admin" })).status, 423);
  nucleo.definirCerebro("");
});

test("Continuar em outro aparelho: guarda a conversa só para a própria pessoa e entrega uma vez", async () => {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const msgs = [{ papel: "usuario", texto: "Quantos clientes hoje?" }, { papel: "denia", texto: "Hoje foram 12." }];
  const r = await p.req("/api/continuar", { metodo: "POST", quem: "admin", corpo: { mensagens: msgs, org_id: 1, aparelho: "pc1", para: "celular" } });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  const add = await p.req("/api/orgs/1/membros", { metodo: "POST", quem: "admin", corpo: { nome: "Outra", email: "outra@central.test", papel: "ADMIN" } });
  await p.entrar("outra", "outra@central.test", add.dados.senha_temporaria);
  assert.equal((await p.req("/api/continuar", { quem: "outra" })).dados.conversa, null, "outra pessoa não vê a conversa");
  const g = (await p.req("/api/continuar?pegar=1", { quem: "admin" })).dados.conversa;
  assert.deepEqual(g.mensagens, msgs); assert.equal(g.aparelho, "pc1"); assert.equal(g.para, "celular");
  assert.equal((await p.req("/api/continuar", { quem: "admin" })).dados.conversa, null, "depois de pegar, some");
});

test("Administradora geral: visão de todas as empresas; trocar o e-mail do admin deixa o login antigo só com a Central", async () => {
  const p = await criarPlataforma();
  assert.equal((await p.entrar("admin", ADMIN, SENHA_ADMIN)).status, 200);
  const central = p.env.DB.q("SELECT MIN(id) id FROM plt_organizacoes")[0].id;
  const c2 = await p.req("/api/admin/organizacoes", { metodo: "POST", quem: "admin", corpo: { nome: "Pet Feliz" } });
  assert.equal(c2.status, 200, JSON.stringify(c2.dados));
  const vg = await p.req("/api/admin/visao-geral", { quem: "admin" });
  assert.equal(vg.status, 200, JSON.stringify(vg.dados));
  assert.deepEqual(vg.dados.empresas.map(e => e.nome).slice(-1), ["Pet Feliz"]);
  assert.equal(vg.dados.empresas[0].id, central);
  assert.equal(vg.dados.totais.empresas, 2);
  // A fundadora passa a usar o próprio e-mail: o login antigo vira dono só da Central.
  p.env.PLATFORM_ADMIN_EMAIL = "fundadora@teste.local"; p.env.PLATFORM_ADMIN_PASSWORD = "Outra-senha-forte-123";
  assert.equal((await p.req("/api/eu", { quem: "admin" })).status, 401, "a sessão antiga cai");
  assert.equal((await p.entrar("fundadora", "fundadora@teste.local", "Outra-senha-forte-123")).status, 200);
  const eu = (await p.req("/api/eu", { quem: "fundadora" })).dados;
  assert.equal(eu.usuario.super_admin, true);
  assert.equal(eu.organizacoes.length, 2, "a fundadora vê todas as empresas");
  const antigo = p.env.DB.q("SELECT id, super_admin, origem FROM plt_usuarios WHERE email=?", ADMIN)[0];
  assert.equal(antigo.super_admin, 0);
  assert.equal(antigo.origem, "EX_ADMIN");
  const orgs = p.env.DB.q("SELECT org_id, papel FROM plt_membros WHERE usuario_id=?", antigo.id);
  assert.deepEqual(orgs.map(o => [o.org_id, o.papel]), [[central, "OWNER"]], "o login antigo fica só com a Central");
  assert.ok(p.env.DB.q("SELECT acao FROM plt_auditoria").some(a => a.acao === "ADMIN_GERAL_TROCADO"));
  // Conta comum não vê a visão geral.
  assert.equal((await p.req("/api/admin/visao-geral", { quem: "admin" })).status, 401);
});

test("Empresa nova escolhe IA ou chatbot antes de conectar o número, e a escolha continua depois da conexão", async () => {
  const p = await criarPlataforma();
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const nova = (await p.req("/api/admin/organizacoes", { metodo: "POST", quem: "admin", corpo: { nome: "Loja Nova", segmento: "Varejo" } })).dados.id;
  const z = (c, op) => p.req(`/api/orgs/${nova}/zap/${c}`, { quem: "admin", ...(op || {}) });
  assert.equal((await z("config")).dados.modo, "BOTOES", "sem escolha: chatbot com botões");
  const r = await z("config", { metodo: "POST", corpo: { modo: "IA" } });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.equal(r.dados.modo, "IA");
  const c = await z("conta", { metodo: "POST", corpo: { phone_number_id: "333333333333", token: TOKEN_META } });
  assert.equal(c.status, 200, JSON.stringify(c.dados));
  assert.equal((await z("config")).dados.modo, "IA", "conectar o número não volta para o chatbot");
  const aud = JSON.stringify((await p.req(`/api/orgs/${nova}/auditoria`, { quem: "admin" })).dados);
  assert.match(aud, /modo do atendimento \(IA de atendimento\)/);
  assert.equal((await z("config", { metodo: "POST", corpo: { modo: "BOTOES" } })).dados.modo, "BOTOES", "dá para trocar depois");
});

test("WhatsApp por coexistência (igual à Central): a administradora geral ativa colando o ID da configuração; a empresa vê e escolhe IA", async () => {
  const p = await criarPlataforma({ META_APP_ID: "1234567890", META_APP_SECRET: "a".repeat(32) });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const r = await p.req("/api/cadastro", { metodo: "POST", quem: "novo", corpo: { nome: "Rafa", empresa: "Clínica Sol", email: "rafa@sol.test", senha: "SenhaDaRafa2026", aceite: true, idioma: "pt-BR" } });
  assert.equal(r.status, 200);
  const id = (await p.req("/api/eu", { quem: "novo" })).dados.organizacoes[0].id;
  const emb = q => p.req(`/api/orgs/${id}/zap/embedded`, { quem: q });
  let e = (await emb("novo")).dados;
  assert.equal(e.disponivel, false); assert.deepEqual(e.falta, ["config"]); assert.equal(e.pode_ativar, false, "a empresa não ativa");
  assert.equal((await p.req(`/api/orgs/${id}/zap/embedded/ativar`, { metodo: "POST", quem: "novo", corpo: { config_id: "998877665544" } })).status, 403);
  assert.equal((await emb("admin")).dados.pode_ativar, true);
  assert.equal((await p.req(`/api/orgs/${id}/zap/embedded/ativar`, { metodo: "POST", quem: "admin", corpo: { config_id: "abc" } })).status, 400);
  assert.equal((await p.req(`/api/orgs/${id}/zap/embedded/ativar`, { metodo: "POST", quem: "admin", corpo: { config_id: "998877665544" } })).status, 200);
  e = (await emb("novo")).dados;
  assert.equal(e.disponivel, true, "vale para todas as empresas"); assert.equal(e.config_id, "998877665544");
  assert.equal((await p.req(`/api/orgs/${id}/zap/config`, { metodo: "POST", quem: "novo", corpo: { modo: "IA" } })).dados.modo, "IA", "a empresa escolhe a IA antes de conectar");
});

test("WhatsApp — coexistência indo e voltando da Meta (sem janela): acha o número liberado e conecta; pedido usado não vale de novo", async () => {
  const p = await criarPlataforma({ META_APP_ID: "1234567890", META_APP_SECRET: "a".repeat(32), META_WA_CONFIG_ID: "998877", SITE_URL: "https://denia-ai.test" });
  await p.entrar("admin", ADMIN, SENHA_ADMIN);
  const org = (await p.req("/api/admin/organizacoes", { metodo: "POST", quem: "admin", corpo: { nome: "Loja Volta" } })).dados.id;
  const ini = await p.req(`/api/orgs/${org}/zap/embedded/iniciar?coex=1`, { quem: "admin" });
  assert.equal(ini.status, 200, JSON.stringify(ini.dados));
  const u = new URL(ini.dados.url);
  assert.equal(u.hostname, "www.facebook.com"); assert.equal(u.searchParams.get("config_id"), "998877");
  assert.equal(u.searchParams.get("redirect_uri"), "https://denia-ai.test/api/meta/retorno", "mesmo endereço já liberado no app da Meta");
  assert.match(u.searchParams.get("extras"), /whatsapp_business_app_onboarding/);
  const state = u.searchParams.get("state"); assert.match(state, /^zap_[0-9a-f]{36}$/);
  p.meta = url => {
    if (url.includes("oauth/access_token")) { assert.match(url, /redirect_uri=/); return { access_token: "EAAT" + "y".repeat(60) }; }
    if (url.includes("debug_token")) return { data: { granular_scopes: [{ scope: "whatsapp_business_management", target_ids: ["111222333444"] }] } };
    if (url.includes("111222333444/phone_numbers")) return { data: [{ id: "555666777888", display_phone_number: "+55 21 99999-0000" }] };
    if (url.includes("/subscribed_apps") || url.includes("/smb_app_data")) return { success: true };
    if (url.includes("/555666777888?")) return { display_phone_number: "+55 21 99999-0000", verified_name: "Loja" };
    return {};
  };
  const volta = await p.req(`/api/meta/retorno?code=codigo&state=${state}`, {});
  assert.equal(volta.status, 200);
  const html = await volta.r.text();
  assert.match(html, /WhatsApp conectado/, html.slice(0, 300));
  assert.equal(p.env.DB.q(`SELECT phone_number_id FROM plt_zap_contas WHERE org_id=${org}`)[0].phone_number_id, "555666777888");
  assert.equal(p.metaChamadas.filter(c => c.url.includes("555666777888/smb_app_data")).length, 2, "traz contatos e histórico do app");
  const de_novo = await p.req(`/api/meta/retorno?code=codigo&state=${state}`, {});
  assert.match(await de_novo.r.text(), /expirou/);
});
