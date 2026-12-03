// Microsoft To Do nos dois sentidos (Microsoft Graph simulado).
import test from "node:test";
import assert from "node:assert/strict";
import { BancoD1 } from "../servidor/banco.mjs";
import { garantirAdmin } from "../src/administracao.js";
import { sincronizarMsTodo, doMs, paraMs, dataDoMs, desconectarMsTodo } from "../src/mstodo.js";

const AGORA = Date.parse("2026-12-02T13:00:00Z"); // 10:00 em Brasília
const kit = env => ({ env, agora: () => AGORA, decifrar: async (_e, v) => v, cifrar: async (_e, v) => v });

test("To Do: conversão de datas, prioridade e concluída", () => {
  assert.equal(dataDoMs({ dateTime: "2026-12-05T03:00:00.0000000", timeZone: "UTC" }), "2026-12-05", "meia-noite de Brasília em UTC");
  assert.equal(dataDoMs({ dateTime: "2026-12-05T00:00:00.0000000", timeZone: "E. South America Standard Time" }), "2026-12-05");
  const v = doMs({ title: "Pagar IPTU", importance: "high", status: "completed", body: { content: "<p>Guia no e-mail</p>", contentType: "html" }, dueDateTime: { dateTime: "2026-12-10T00:00:00", timeZone: "E. South America Standard Time" } });
  assert.deepEqual([v.titulo, v.prazo, v.prioridade, v.feito, v.obs], ["Pagar IPTU", "2026-12-10", "high", 1, "Guia no e-mail"]);
  const c = paraMs({ titulo: "X", prazo: "2026-12-10", lembrete: "2026-12-09", prioridade: "low", obs: null, feito: 0 });
  assert.equal(c.dueDateTime.dateTime, "2026-12-10T00:00:00");
  assert.equal(c.reminderDateTime.dateTime, "2026-12-09T09:00:00");
  assert.deepEqual([c.importance, c.status, c.isReminderOn], ["low", "notStarted", true]);
});

test("To Do: puxa todas as listas, envia as da DENIA e sincroniza mudanças, conclusões e exclusões", async () => {
  const env = { DB: new BancoD1(":memory:"), MS_CLIENT_ID: "id", MS_CLIENT_SECRET: "seg" };
  await garantirAdmin(env);
  // Microsoft simulada: listas e tarefas em memória.
  const listas = new Map([["L1", { id: "L1", displayName: "Tarefas", wellknownListName: "defaultList" }], ["L2", { id: "L2", displayName: "Compras", wellknownListName: "none" }], ["LF", { id: "LF", displayName: "E-mails sinalizados", wellknownListName: "flaggedEmails" }]]);
  const tarefas = new Map([
    ["t1", { lista: "L1", t: { id: "t1", title: "Renovar alvará", status: "notStarted", importance: "high", body: { content: "", contentType: "text" }, dueDateTime: { dateTime: "2026-12-05T03:00:00.0000000", timeZone: "UTC" }, lastModifiedDateTime: "2026-12-01T10:00:00Z" } }],
    ["t2", { lista: "L2", t: { id: "t2", title: "Comprar toner", status: "notStarted", importance: "normal", body: { content: "", contentType: "text" }, lastModifiedDateTime: "2026-12-01T10:00:00Z" } }],
    ["tv", { lista: "L1", t: { id: "tv", title: "Coisa velha", status: "completed", importance: "normal", completedDateTime: { dateTime: "2026-01-01T00:00:00", timeZone: "UTC" }, lastModifiedDateTime: "2026-01-01T00:00:00Z" } }],
    ["tf", { lista: "LF", t: { id: "tf", title: "E-mail sinalizado", status: "notStarted", importance: "normal" } }]
  ]);
  let seq = 0, tokenTrocas = 0;
  const original = globalThis.fetch;
  const resp = (o, s = 200) => new Response(o === null ? null : JSON.stringify(o), { status: s });
  globalThis.fetch = async (url, op = {}) => {
    const u = new URL(url), metodo = op.method || "GET";
    if (u.hostname === "login.microsoftonline.com") { tokenTrocas++; return resp({ access_token: "tk", expires_in: 3600, refresh_token: "refresh-" + tokenTrocas }); }
    assert.equal(u.hostname, "graph.microsoft.com");
    if (u.pathname === "/v1.0/me/todo/lists" && metodo === "GET") return resp({ value: [...listas.values()] });
    if (u.pathname === "/v1.0/me/todo/lists" && metodo === "POST") { const l = { id: "LD", ...JSON.parse(op.body), wellknownListName: "none" }; listas.set(l.id, l); return resp(l, 201); }
    const m = /^\/v1\.0\/me\/todo\/lists\/([^/]+)\/tasks(?:\/([^/]+))?$/.exec(u.pathname);
    assert.ok(m, "rota inesperada " + u.pathname);
    const lista = decodeURIComponent(m[1]), id = m[2] && decodeURIComponent(m[2]);
    if (metodo === "GET") return resp({ value: [...tarefas.values()].filter(x => x.lista === lista).map(x => x.t) });
    if (metodo === "POST") { const t = { ...JSON.parse(op.body), id: "n" + ++seq, lastModifiedDateTime: new Date(AGORA).toISOString() }; tarefas.set(t.id, { lista, t }); return resp(t, 201); }
    if (metodo === "PATCH") { const x = tarefas.get(id); if (!x) return resp({ error: { message: "nf" } }, 404); x.t = { ...x.t, ...JSON.parse(op.body), lastModifiedDateTime: new Date(AGORA).toISOString() }; return resp(x.t); }
    if (metodo === "DELETE") { tarefas.delete(id); return resp(null, 204); }
    throw new Error("inesperado " + metodo);
  };
  try {
    await env.DB.prepare("INSERT INTO adm_mstodo(org_id,usuario_id,email,token_cifrado,trazer,criado_ms) VALUES(1,1,'eu@outlook.com','refresh-0',1,?)").bind(AGORA).run();
    await env.DB.prepare("INSERT INTO adm_tarefas(org_id,titulo,prazo,prioridade,criado_ms,criado_por) VALUES(1,'Ligar para o contador','2026-12-03','EXTREMA',?,'Ana')").bind(AGORA).run();
    const c = () => env.DB.prepare("SELECT * FROM adm_mstodo WHERE org_id=1").first();
    const tarefa = titulo => env.DB.prepare("SELECT * FROM adm_tarefas WHERE titulo=?").bind(titulo).first();
    let r = await sincronizarMsTodo(env, kit(env), await c(), AGORA);
    assert.equal(r.erro, undefined, r.erro);
    assert.equal((await c()).token_cifrado, "refresh-1", "guarda o token novo que a Microsoft devolve");
    assert.deepEqual([r.enviados, r.trazidos], [1, 2], "a da DENIA foi; as duas abertas vieram (a velha concluída e o e-mail sinalizado não)");
    assert.equal(listas.get("LD").displayName, "DENIA");
    const enviada = [...tarefas.values()].find(x => x.lista === "LD").t;
    assert.deepEqual([enviada.title, enviada.importance, enviada.dueDateTime.dateTime], ["Ligar para o contador", "high", "2026-12-03T00:00:00"]);
    const alvara = await tarefa("Renovar alvará");
    assert.deepEqual([alvara.prazo, alvara.prioridade, alvara.categoria, alvara.origem], ["2026-12-05", "ALTA", "Tarefas", "mstodo"]);
    assert.equal((await tarefa("Comprar toner")).categoria, "Compras", "a lista vira a categoria");
    assert.equal(await tarefa("Coisa velha"), null);
    // Sem mudanças: nada acontece.
    r = await sincronizarMsTodo(env, kit(env), await c(), AGORA);
    assert.deepEqual([r.enviados, r.trazidos, r.removidos], [0, 0, 0]);
    // Concluiu no To Do → conclui na DENIA; mudou o prazo na DENIA → muda no To Do.
    tarefas.get("t1").t.status = "completed"; tarefas.get("t1").t.lastModifiedDateTime = new Date(AGORA).toISOString();
    await env.DB.prepare("UPDATE adm_tarefas SET prazo='2026-12-04', alterado_ms=? WHERE titulo='Ligar para o contador'").bind(AGORA).run();
    r = await sincronizarMsTodo(env, kit(env), await c(), AGORA);
    assert.equal((await tarefa("Renovar alvará")).feito, 1);
    assert.equal(tarefas.get(enviada.id).t.dueDateTime.dateTime, "2026-12-04T00:00:00");
    // Concluiu na DENIA → conclui no To Do.
    await env.DB.prepare("UPDATE adm_tarefas SET feito=1, feito_ms=? WHERE titulo='Comprar toner'").bind(AGORA + 1000).run();
    await sincronizarMsTodo(env, kit(env), await c(), AGORA + 2000);
    assert.equal(tarefas.get("t2").t.status, "completed");
    // Nova no To Do entra; apagada no To Do sai; apagada na DENIA sai do To Do.
    tarefas.set("t3", { lista: "L1", t: { id: "t3", title: "Agendar vistoria", status: "notStarted", importance: "low", lastModifiedDateTime: new Date(AGORA).toISOString() } });
    tarefas.delete("t2");
    await env.DB.prepare("DELETE FROM adm_tarefas WHERE titulo='Ligar para o contador'").run();
    r = await sincronizarMsTodo(env, kit(env), await c(), AGORA + 3000);
    assert.equal((await tarefa("Agendar vistoria")).prioridade, "BAIXA");
    assert.equal(await tarefa("Comprar toner"), null);
    assert.equal(tarefas.has(enviada.id), false);
    assert.equal((await c()).erro, null);
    // Desconectar: as que vieram do To Do saem daqui (sem apagar nada lá).
    const antes = tarefas.size;
    await desconectarMsTodo(env, kit(env), 1, false);
    assert.equal(tarefas.size, antes);
    assert.equal((await env.DB.prepare("SELECT COUNT(*) n FROM adm_tarefas WHERE origem='mstodo'").first()).n, 0);
    assert.equal((await env.DB.prepare("SELECT COUNT(*) n FROM adm_mstodo_apagar").first()).n, 0);
  } finally { globalThis.fetch = original; }
});
