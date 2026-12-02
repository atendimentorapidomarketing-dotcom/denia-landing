// Agenda profissional: Google Agenda nos dois sentidos (Google simulado) e alarme de conta a pagar / em atraso.
import test from "node:test";
import assert from "node:assert/strict";
import { BancoD1 } from "../servidor/banco.mjs";
import { garantirAdmin } from "../src/administracao.js";
import { cronAgendaEquipe, publicoCelular } from "../src/agendaequipe.js";
import { sincronizarAgendaGoogle, paraEvento, doEvento, alertas } from "../src/gagenda.js";

const AGORA = Date.parse("2026-12-02T13:00:00Z"); // 10:00 em Brasília
const kit = env => ({ env, agora: () => AGORA, decifrar: async (_e, v) => v, cifrar: async (_e, v) => v });

test("Agenda: alertas por prioridade e conversão de/para o Google", () => {
  assert.deepEqual(alertas({ hora: "10:00", prioridade: "EXTREMA", aviso_min: 15 }), [60, 15, 0]);
  assert.deepEqual(alertas({ hora: "10:00", prioridade: "ALTA", aviso_min: 30 }), [30, 0]);
  assert.deepEqual(alertas({ hora: "10:00", prioridade: "BAIXA" }), []);
  const ev = paraEvento({ id: 7, org_id: 3, titulo: "Reunião no Senado", data: "2026-12-03", hora: "14:30", duracao_min: 90, prioridade: "EXTREMA", aviso_min: 30, local: "Brasília" }, "Empresa A");
  assert.equal(ev.start.dateTime, "2026-12-03T14:30:00");
  assert.equal(ev.end.dateTime, "2026-12-03T16:00:00");
  assert.match(ev.summary, /🚨 Reunião no Senado — Empresa A/);
  assert.deepEqual(ev.reminders.overrides.map(r => r.minutes), [60, 30, 0]);
  assert.equal(ev.extendedProperties.private.deniaId, "7");
  const v = doEvento({ id: "x", summary: "Dentista", start: { dateTime: "2026-12-05T17:00:00Z" }, end: { dateTime: "2026-12-05T18:00:00Z" }, reminders: { overrides: [{ method: "popup", minutes: 45 }] } });
  assert.deepEqual([v.data, v.hora, v.duracao_min, v.aviso_min], ["2026-12-05", "14:00", 60, 45], "converte para o horário de Brasília");
  assert.equal(doEvento({ id: "y", summary: "Recusado", start: { date: "2026-12-05" }, attendees: [{ self: true, responseStatus: "declined" }] }), null);
});

test("Agenda: sincroniza com o Google Agenda nos dois sentidos", async () => {
  const env = { DB: new BancoD1(":memory:"), GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "seg" };
  await garantirAdmin(env);
  // Google simulado: agenda principal em memória.
  const agenda = new Map([["g1", { id: "g1", summary: "Almoço com o senador", start: { dateTime: "2026-12-04T15:00:00Z" }, end: { dateTime: "2026-12-04T16:30:00Z" }, status: "confirmed" }]]);
  let seq = 0;
  const original = globalThis.fetch;
  globalThis.fetch = async (url, op = {}) => {
    const u = new URL(url), metodo = op.method || "GET";
    if (u.hostname === "oauth2.googleapis.com") return new Response(JSON.stringify({ access_token: "tk", expires_in: 3600 }), { status: 200 });
    const m = /\/calendars\/primary\/events(?:\/([^/?]+))?/.exec(u.pathname);
    assert.ok(m, "só a agenda principal");
    const id = m[1] && decodeURIComponent(m[1]);
    if (metodo === "GET") return new Response(JSON.stringify({ items: [...agenda.values()] }), { status: 200 });
    if (metodo === "POST") { const ev = { ...JSON.parse(op.body), id: "d" + ++seq }; agenda.set(ev.id, ev); return new Response(JSON.stringify(ev), { status: 200 }); }
    if (metodo === "PATCH") { if (!agenda.has(id)) return new Response("{}", { status: 404 }); agenda.set(id, { ...agenda.get(id), ...JSON.parse(op.body) }); return new Response(JSON.stringify(agenda.get(id)), { status: 200 }); }
    if (metodo === "DELETE") { agenda.delete(id); return new Response(null, { status: 204 }); }
    throw new Error("inesperado " + metodo);
  };
  try {
    await env.DB.prepare("INSERT INTO adm_gcal(org_id,usuario_id,email,token_cifrado,trazer,criado_ms) VALUES(1,1,'eu@gmail.com','refresh',1,?)").bind(AGORA).run();
    await env.DB.prepare("INSERT INTO adm_agenda(org_id,titulo,data,hora,duracao_min,prioridade,aviso_min,criado_ms) VALUES(1,'Audiência','2026-12-03','09:00',60,'ALTA',30,?)").bind(AGORA).run();
    const c = () => env.DB.prepare("SELECT * FROM adm_gcal WHERE org_id=1").first();
    let r = await sincronizarAgendaGoogle(env, kit(env), await c(), AGORA);
    assert.equal(r.erro, undefined);
    assert.equal(r.enviados, 1); assert.equal(r.trazidos, 1);
    const enviado = [...agenda.values()].find(e => e.extendedProperties?.private?.denia === "1");
    assert.match(enviado.summary, /Audiência/);
    assert.deepEqual(enviado.reminders.overrides.map(x => x.minutes), [30, 0]);
    const trazido = await env.DB.prepare("SELECT * FROM adm_agenda WHERE externo='gapi:g1'").first();
    assert.deepEqual([trazido.titulo, trazido.data, trazido.hora, trazido.duracao_min], ["Almoço com o senador", "2026-12-04", "12:00", 90]);
    // Rodar de novo sem mudanças não escreve nada.
    r = await sincronizarAgendaGoogle(env, kit(env), await c(), AGORA);
    assert.deepEqual([r.enviados, r.trazidos, r.removidos], [0, 0, 0]);
    // Mudou na DENIA → muda no Google; mudou no Google → muda na DENIA; apagou no Google → sai da DENIA.
    await env.DB.prepare("UPDATE adm_agenda SET hora='10:00' WHERE titulo='Audiência'").run();
    agenda.get("g1").summary = "Almoço com o senador (remarcado)";
    r = await sincronizarAgendaGoogle(env, kit(env), await c(), AGORA);
    assert.equal(agenda.get(enviado.id).start.dateTime, "2026-12-03T10:00:00");
    assert.equal((await env.DB.prepare("SELECT titulo FROM adm_agenda WHERE externo='gapi:g1'").first()).titulo, "Almoço com o senador (remarcado)");
    // Editou na DENIA um evento que veio do Google → vai para o Google.
    await env.DB.prepare("UPDATE adm_agenda SET local='Gabinete 12' WHERE externo='gapi:g1'").run();
    await sincronizarAgendaGoogle(env, kit(env), await c(), AGORA);
    assert.equal(agenda.get("g1").location, "Gabinete 12");
    agenda.delete("g1");
    r = await sincronizarAgendaGoogle(env, kit(env), await c(), AGORA);
    assert.equal(await env.DB.prepare("SELECT 1 FROM adm_agenda WHERE externo='gapi:g1'").first(), null);
    // Apagou na DENIA → sai do Google.
    await env.DB.prepare("DELETE FROM adm_agenda WHERE titulo='Audiência'").run();
    await sincronizarAgendaGoogle(env, kit(env), await c(), AGORA);
    assert.equal(agenda.size, 0);
    assert.equal((await c()).erro, null);
  } finally { globalThis.fetch = original; }
});

test("Agenda: conta a pagar toca no celular antes, no dia e todo dia enquanto estiver em atraso", async () => {
  const env = { DB: new BancoD1(":memory:") };
  await garantirAdmin(env);
  const ins = (desc, data, tipo = "SAIDA") => env.DB.prepare("INSERT INTO fin_lanc(org_id,tipo,descricao,valor_cent,data,pago,criado_ms) VALUES(1,?,?,?,?,0,?)").bind(tipo, desc, 15000, data, AGORA).run();
  await ins("Luz", "2026-12-02"); await ins("Aluguel", "2026-11-25"); await ins("Internet", "2026-11-30"); await ins("Água", "2026-12-04");
  const alarmes = [];
  const k = { agora: () => AGORA, pushAgenda: async (org, resp, cont, dados) => { alarmes.push(dados); return 1; } };
  await cronAgendaEquipe(env, k, null);
  const titulos = alarmes.map(a => a.titulo);
  assert.ok(titulos.some(t => /Pagar: Luz/.test(t)), "vence hoje");
  assert.ok(titulos.some(t => /Pagar: Água/.test(t)), "vence em 2 dias (aviso antes)");
  assert.ok(titulos.some(t => /2 contas em atraso/.test(t)), "atrasadas, num alarme só");
  // Na mesma rodada do dia não repete; no dia seguinte toca de novo.
  alarmes.length = 0; await cronAgendaEquipe(env, k, null);
  assert.equal(alarmes.filter(a => /atraso/.test(a.titulo)).length, 0);
  const amanha = AGORA + 86400000; alarmes.length = 0;
  await cronAgendaEquipe(env, { ...k, agora: () => amanha }, null);
  assert.ok(alarmes.some(a => /3 contas em atraso/.test(a.titulo)), "Luz entrou no atraso no dia seguinte");
});

test("Agenda: no iPhone, a conta em atraso aparece hoje no calendário e vira alarme no Atalhos", async () => {
  const env = { DB: new BancoD1(":memory:") };
  await garantirAdmin(env);
  await env.DB.prepare("INSERT INTO plt_usuarios(id,email,nome,ativo,super_admin) VALUES(1,'a@b.c','Ana',1,1)").run().catch(async () => {
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS plt_usuarios (id INTEGER PRIMARY KEY, email TEXT, nome TEXT, ativo INTEGER, super_admin INTEGER)").run();
    await env.DB.prepare("INSERT INTO plt_usuarios(id,email,nome,ativo,super_admin) VALUES(1,'a@b.c','Ana',1,1)").run();
  });
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS plt_organizacoes (id INTEGER PRIMARY KEY, nome TEXT, status TEXT)").run();
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS plt_membros (org_id INTEGER, usuario_id INTEGER, papel TEXT)").run();
  await env.DB.prepare("INSERT INTO plt_organizacoes(id,nome,status) VALUES(1,'Empresa A','ATIVA')").run();
  await env.DB.prepare("INSERT INTO plt_membros(org_id,usuario_id,papel) VALUES(1,1,'OWNER')").run();
  await env.DB.prepare("INSERT INTO fin_lanc(org_id,tipo,descricao,valor_cent,data,pago,criado_ms) VALUES(1,'SAIDA','Condomínio',90000,'2026-10-10',0,?)").bind(AGORA).run();
  const token = "t".repeat(30);
  await env.DB.prepare("INSERT INTO adm_alarme_tokens(token,usuario_id) VALUES(?,1)").bind(token).run();
  const cedo = Date.parse("2026-12-02T10:00:00Z"); // 07:00 em Brasília
  const ics = await (await publicoCelular(env, `/adm/ical/p/${token}.ics`, new URL("https://x/"), cedo)).text();
  assert.match(ics, /EM ATRASO — Pagar: Condomínio/);
  assert.match(ics, /DTSTART;VALUE=DATE:20261202/, "vencida há 2 meses, aparece hoje");
  const al = await (await publicoCelular(env, `/adm/alarmes/${token}.json`, new URL("https://x/"), cedo)).json();
  assert.ok(al.alarmes.some(a => a.hora_alarme === "09:00" && /Conta em atraso: Condomínio/.test(a.rotulo)));
});

test("Agenda: fala livre pela Siri vira compromisso (a IA traduz) e responde em voz, sem códigos", async () => {
  const { vozDaSiri } = await import("../src/agendaequipe.js");
  const env = { DB: new BancoD1(":memory:") };
  await garantirAdmin(env);
  for (const sql of ["CREATE TABLE IF NOT EXISTS plt_usuarios (id INTEGER PRIMARY KEY, email TEXT, nome TEXT, ativo INTEGER, super_admin INTEGER)", "CREATE TABLE IF NOT EXISTS plt_organizacoes (id INTEGER PRIMARY KEY, nome TEXT, status TEXT)", "CREATE TABLE IF NOT EXISTS plt_membros (org_id INTEGER, usuario_id INTEGER, papel TEXT)"])
    await env.DB.prepare(sql).run();
  await env.DB.prepare("INSERT OR REPLACE INTO plt_usuarios(id,email,nome,ativo,super_admin) VALUES(1,'a@b.c','Ana',1,0)").run();
  await env.DB.prepare("INSERT INTO plt_organizacoes(id,nome,status) VALUES(1,'Empresa A','ATIVA')").run();
  await env.DB.prepare("INSERT INTO plt_membros(org_id,usuario_id,papel) VALUES(1,1,'OWNER')").run();
  const token = "v".repeat(30);
  await env.DB.prepare("INSERT INTO adm_alarme_tokens(token,usuario_id) VALUES(?,1)").bind(token).run();
  const pedidos = [];
  const k = { agora: () => AGORA, comIA: async () => ({ OPENAI_API_KEY: "sk" }), openai: async (_e, rota, corpo) => { pedidos.push(corpo); return { output_text: JSON.stringify({ comando: "MARCAR reunião com o contador dia 03/12 às 10:00" }) }; } };
  const req = new Request("https://x/adm/voz/" + token, { method: "POST", body: "marca pra mim uma reunião com o contador amanhã às dez" });
  const r = await vozDaSiri(env, k, "/adm/voz/" + token, req, AGORA);
  const fala = await r.text();
  assert.match(pedidos[0].instructions, /quarta, 02\/12\/2026/, "a IA sabe o dia de hoje");
  const a = await env.DB.prepare("SELECT * FROM adm_agenda WHERE org_id=1").first();
  assert.deepEqual([a.data, a.hora, a.criado_por], ["2026-12-03", "10:00", "Ana"]);
  assert.match(a.titulo, /contador/i);
  assert.doesNotMatch(fala, /\[C\d+\]|\*|CANCELAR/, "resposta limpa para falar");
  assert.match(fala, /reuni/i);
  // Link errado: responde em voz, não quebra.
  assert.match(await (await vozDaSiri(env, k, "/adm/voz/" + "x".repeat(30), new Request("https://x/", { method: "POST", body: "oi" }), AGORA)).text(), /não está mais ligado/);
});

test("Agenda: áudio no WhatsApp ('DENIA, …') de quem está na agenda vira tarefa; conversa comum de cliente não", async () => {
  const { comandoEquipeZap } = await import("../src/agendaequipe.js");
  const env = { DB: new BancoD1(":memory:") };
  await garantirAdmin(env);
  for (const sql of ["CREATE TABLE IF NOT EXISTS plt_usuarios (id INTEGER PRIMARY KEY, email TEXT, nome TEXT, ativo INTEGER, super_admin INTEGER)", "CREATE TABLE IF NOT EXISTS plt_organizacoes (id INTEGER PRIMARY KEY, nome TEXT, status TEXT)", "CREATE TABLE IF NOT EXISTS plt_membros (org_id INTEGER, usuario_id INTEGER, papel TEXT)"])
    await env.DB.prepare(sql).run();
  await env.DB.prepare("INSERT OR REPLACE INTO plt_usuarios(id,email,nome,ativo,super_admin) VALUES(1,'a@b.c','Ana',1,0)").run();
  await env.DB.prepare("INSERT INTO plt_organizacoes(id,nome,status) VALUES(1,'Empresa A','ATIVA')").run();
  await env.DB.prepare("INSERT INTO plt_membros(org_id,usuario_id,papel) VALUES(1,1,'OWNER')").run();
  await env.DB.prepare("INSERT INTO adm_config(org_id, zap_agenda) VALUES(1,1)").run().catch(async () => { await env.DB.prepare("UPDATE adm_config SET zap_agenda=1 WHERE org_id=1").run(); });
  await env.DB.prepare("INSERT INTO adm_pessoas(org_id,usuario_id,telefone,ativo) VALUES(1,1,'5521999998888',1)").run();
  let chamadas = 0;
  const k = { agora: () => AGORA, comIA: async () => ({ OPENAI_API_KEY: "sk" }), openai: async () => { chamadas++; return { output_text: JSON.stringify({ comando: "TAREFA pagar o IPTU até 04/12" }) }; } };
  const respostas = [];
  const ok = await comandoEquipeZap(env, k, 1, "5521999998888", "[Áudio transcrito] DENIA, preciso lembrar de pagar o IPTU até sexta", async t => { respostas.push(t); return true; });
  assert.ok(ok);
  const t = await env.DB.prepare("SELECT * FROM adm_tarefas WHERE org_id=1").first();
  assert.equal(t.prazo, "2026-12-04"); assert.match(t.titulo, /IPTU/);
  assert.match(respostas[0], /✅/);
  // Número que não está na agenda: segue o atendimento normal, sem gastar IA.
  chamadas = 0;
  assert.equal(await comandoEquipeZap(env, k, 1, "5511911112222", "[Áudio transcrito] quero marcar uma limpeza de sofá amanhã", async () => true), false);
  assert.equal(chamadas, 0);
});

test("Financeiro: a importação da Central cria as contas fixas (série) sem duplicar os meses importados", async () => {
  const { importarCentral } = await import("../src/administracao.js");
  const { gerarRecorrentes, previstosDoMes } = await import("../src/financeiro.js");
  const env = { DB: new BancoD1(":memory:") };
  await garantirAdmin(env);
  const conta = (id, venc, status) => ({ id, serie: "luz1", freq: "mensal", desc: "Conta de luz", valor: 450.5, venc, categoria: "Energia", fornecedor: "Light", status });
  const dados = { contas: [conta("a", "2026-10-10", "paga"), conta("b", "2026-11-10", "paga"), conta("c", "2026-12-10", "aberta"), { id: "d", desc: "Pintura", valor: 900, venc: "2026-12-15", status: "aberta" }],
    receber: [{ id: "r1", serie: "est", freq: "mensal", desc: "Estacionamento", valor: 300, venc: "2026-12-05", status: "aberta" }] };
  const n = await importarCentral(env, 1, dados, "Teste", AGORA);
  assert.equal(n.fixas, 2);
  const rec = await env.DB.prepare("SELECT * FROM fin_recorrente WHERE org_id=1 AND tipo='SAIDA'").first();
  assert.deepEqual([rec.descricao, rec.valor_cent, rec.dia, rec.ultimo_mes, rec.freq], ["Conta de luz", 45050, 10, "2026-12", "mensal"]);
  // Dezembro já foi importado: não cria outro; janeiro nasce sozinho; previsto de dezembro não duplica.
  assert.equal(await gerarRecorrentes(env, 1, "2026-12", AGORA), 0);
  assert.equal((await previstosDoMes(env, 1, "2026-12")).filter(x => x.descricao === "Conta de luz").length, 0);
  assert.equal(await gerarRecorrentes(env, 1, "2027-01", AGORA), 2);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) n FROM fin_lanc WHERE org_id=1 AND descricao='Conta de luz'").first()).n, 4);
  // Importar de novo não duplica nada.
  const n2 = await importarCentral(env, 1, dados, "Teste", AGORA);
  assert.equal(n2.fixas, 0);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) n FROM fin_recorrente WHERE org_id=1").first()).n, 2);
});

test("Financeiro: cadastro das contas fixas edita (com as abertas), pausa e exclui sem apagar o que já foi pago", async () => {
  const { rotasFinanceiro, gerarRecorrentes } = await import("../src/financeiro.js");
  const env = { DB: new BancoD1(":memory:"), AGORA_MS: AGORA };
  await garantirAdmin(env);
  const k = { json: (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json" } }), pode: () => true, agora: () => AGORA,
    lerCorpo: async r => { try { return { corpo: await r.json() }; } catch { return { corpo: {} }; } }, sessao: { usuario: { id: 1, nome: "Dono" } } };
  const chamar = async (metodo, caminho, corpo) => (await rotasFinanceiro(new Request("http://x/api/orgs/1/fin" + caminho, { method: metodo, headers: { "content-type": "application/json" }, body: corpo ? JSON.stringify(corpo) : undefined }), env, k, 1, "OWNER", caminho.split("?")[0])).json();
  const novo = await chamar("POST", "/recorrentes", { tipo: "SAIDA", descricao: "Internet", valor: "120,00", dia: 20, frequencia: "mensal", inicio_mes: "2026-11" });
  assert.ok(novo.id);
  await env.DB.prepare("UPDATE fin_lanc SET pago=1, pago_em='2026-12-01' WHERE recorrente_id=? AND data < '2027-01-01'").bind(novo.id).run();
  await gerarRecorrentes(env, 1, "2027-01", AGORA); await gerarRecorrentes(env, 1, "2027-02", AGORA);
  const lista = await chamar("GET", "/recorrentes");
  const r0 = lista.recorrentes.find(x => x.id === novo.id);
  assert.ok(r0.lancados >= 2 && r0.proximo_aberto);
  // Editar com "atualizar as abertas": as futuras mudam, a paga não.
  await chamar("PUT", `/recorrentes/${novo.id}`, { descricao: "Internet fibra", valor: "150,00", dia: 20, frequencia: "mensal", atualizar_abertas: true });
  const ls = (await env.DB.prepare("SELECT valor_cent, pago FROM fin_lanc WHERE recorrente_id=? ORDER BY data").bind(novo.id).all()).results;
  assert.ok(ls.filter(x => x.pago).every(x => x.valor_cent === 12000));
  assert.ok(ls.filter(x => !x.pago).every(x => x.valor_cent === 15000));
  // Excluir: some do cadastro e das futuras em aberto; a paga fica no histórico.
  const ex = await chamar("DELETE", `/recorrentes/${novo.id}?excluir=1`);
  assert.ok(ex.ok, JSON.stringify(ex)); assert.ok(ex.removidas >= 1, JSON.stringify(ex));
  assert.equal((await env.DB.prepare("SELECT COUNT(*) n FROM fin_recorrente WHERE id=?").bind(novo.id).first()).n, 0);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) n FROM fin_lanc WHERE descricao LIKE 'Internet%' AND pago=1").first()).n, 1);
});
