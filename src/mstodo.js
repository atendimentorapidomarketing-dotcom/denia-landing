// Microsoft To Do pela API oficial (Microsoft Graph, de graça), nos dois sentidos, para cada empresa:
// - To Do → DENIA: as tarefas de TODAS as listas do To Do entram nas Tarefas da empresa (a lista vira a categoria).
//   Concluídas há mais de 30 dias que nunca vieram não são trazidas (para não encher de coisa velha).
// - DENIA → To Do: as tarefas criadas na DENIA (painel, WhatsApp, Telegram, voz) vão para a lista "DENIA" do To Do.
// - Mudou de um lado → muda do outro (título, prazo, lembrete, prioridade, observação e concluída).
//   Mudou dos dois lados entre duas rodadas: vale a mudança mais recente.
// - Apagou no To Do → some da DENIA (se veio do To Do) ou só deixa de sincronizar (se nasceu na DENIA).
//   Apagou na DENIA → apaga no To Do.
// Precisa de MS_CLIENT_ID e MS_CLIENT_SECRET (registro gratuito de app no portal do Azure), com o endereço de
// retorno <site>/api/microsoft/retorno.
import { concluirItem } from "./agendaequipe.js";

const GRAPH = "https://graph.microsoft.com/v1.0";
const LOGIN = "https://login.microsoftonline.com/common/oauth2/v2.0";
const ESCOPOS = "offline_access openid email profile User.Read Tasks.ReadWrite";
const FUSO_MS = "E. South America Standard Time";
const A_CADA_MS = 2 * 60000, MAX_ESCRITAS = 60, VALIDADE_STATE_MS = 15 * 60000;
const re = (s, n = 200) => String(s ?? "").replace(/[\u0000-\u0008\u000B-\u001F]/g, " ").trim().slice(0, n);
const POR = { id: null, nome: "Microsoft To Do" };

export const msTodoConfigurado = env => Boolean(String(env.MS_CLIENT_ID || "").trim() && String(env.MS_CLIENT_SECRET || "").trim());
const faltando = env => ["MS_CLIENT_ID", "MS_CLIENT_SECRET"].filter(n => !String(env[n] || "").trim());
const baseDe = (request, env) => {
  const site = String(env?.SITE_URL || "").trim().replace(/\/+$/, "");
  if (/^https:\/\/[^/\s]+$/.test(site)) return site;
  const u = new URL(request.url);
  const local = /^(localhost|127\.|\[::1\])/.test(u.hostname) || u.hostname.endsWith(".test");
  return local ? u.origin : `https://${u.host.replace(/^www\./i, "")}`;
};

export const DDL_MSTODO = [
  `CREATE TABLE IF NOT EXISTS adm_mstodo (org_id INTEGER PRIMARY KEY, usuario_id INTEGER, email TEXT, token_cifrado TEXT NOT NULL, lista_id TEXT,
    trazer INTEGER NOT NULL DEFAULT 1, ultimo_ms INTEGER, erro TEXT, enviados INTEGER NOT NULL DEFAULT 0, trazidos INTEGER NOT NULL DEFAULT 0, criado_ms INTEGER)`,
  // Tarefa apagada na DENIA que estava no To Do: apaga lá na próxima rodada.
  "CREATE TABLE IF NOT EXISTS adm_mstodo_apagar (id INTEGER PRIMARY KEY AUTOINCREMENT, org_id INTEGER NOT NULL, lista_id TEXT NOT NULL, ms_id TEXT NOT NULL, ms INTEGER)",
  `CREATE TRIGGER IF NOT EXISTS adm_tarefas_mstodo_apagar AFTER DELETE ON adm_tarefas WHEN old.ms_id IS NOT NULL AND old.ms_id <> '' AND old.ms_lista IS NOT NULL
    BEGIN INSERT INTO adm_mstodo_apagar(org_id, lista_id, ms_id, ms) VALUES(old.org_id, old.ms_lista, old.ms_id, CAST(strftime('%s','now') AS INTEGER) * 1000); END`
];
export const ALTERS_MSTODO = ["ms_id TEXT", "ms_lista TEXT", "ms_hash TEXT", "origem TEXT"].map(c => "ALTER TABLE adm_tarefas ADD COLUMN " + c);

// Impressão digital (FNV-1a) do que os dois lados têm em comum.
export function digital(obj) {
  let h = 0x811c9dc5;
  for (const c of JSON.stringify(obj)) { h ^= c.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
}
const faixa = p => p === "EXTREMA" || p === "ALTA" ? "high" : p === "BAIXA" ? "low" : "normal";
// Forma comum (DENIA e To Do), para saber quem mudou desde a última rodada.
export const comumDenia = t => ({ titulo: re(t.titulo, 200), prazo: t.prazo || null, lembrete: t.acompanhar_em || null, prioridade: faixa(t.prioridade || "NORMAL"), obs: re(t.obs, 1500) || null, feito: t.feito ? 1 : 0 });

// Data (AAAA-MM-DD, horário de Brasília) de um dateTimeTimeZone da Microsoft.
export function dataDoMs(dt) {
  if (!dt?.dateTime) return null;
  const s = String(dt.dateTime);
  if (/^utc$/i.test(String(dt.timeZone || "UTC"))) { const ms = Date.parse(s.slice(0, 19) + "Z"); return Number.isFinite(ms) ? new Date(ms - 3 * 3600000).toISOString().slice(0, 10) : null; }
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}
const textoDoCorpo = b => re(String(b?.content || "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n"), 1500) || null;

// Tarefa do To Do → forma comum.
export function doMs(t) {
  return { titulo: re(t.title || "(sem título)", 200), prazo: dataDoMs(t.dueDateTime), lembrete: t.isReminderOn ? dataDoMs(t.reminderDateTime) : null,
    prioridade: ["low", "high"].includes(t.importance) ? t.importance : "normal", obs: textoDoCorpo(t.body), feito: t.status === "completed" ? 1 : 0 };
}
// Forma comum → corpo para o To Do.
export function paraMs(v) {
  return {
    title: v.titulo, importance: v.prioridade, status: v.feito ? "completed" : "notStarted",
    body: { content: v.obs || "", contentType: "text" },
    dueDateTime: v.prazo ? { dateTime: `${v.prazo}T00:00:00`, timeZone: FUSO_MS } : null,
    isReminderOn: Boolean(v.lembrete), reminderDateTime: v.lembrete ? { dateTime: `${v.lembrete}T09:00:00`, timeZone: FUSO_MS } : null
  };
}

async function trocarToken(env, campos) {
  const corpo = new URLSearchParams({ client_id: String(env.MS_CLIENT_ID).trim(), client_secret: String(env.MS_CLIENT_SECRET).trim(), scope: ESCOPOS, ...campos });
  const r = await fetch(LOGIN + "/token", { method: "POST", signal: AbortSignal.timeout(20000), headers: { "content-type": "application/x-www-form-urlencoded" }, body: corpo.toString() });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(re(d.error_description || d.error || `a Microsoft respondeu ${r.status}`, 300)); e.status = r.status; e.reconectar = ["invalid_grant", "interaction_required", "consent_required"].includes(d.error); throw e; }
  return d;
}

// Token de acesso de uma empresa. A Microsoft troca o token permanente a cada uso: o novo é guardado (cifrado).
const cache = new Map();
export async function tokenMsTodo(env, k, c) {
  const x = cache.get(c.org_id);
  if (x && x.ref === c.token_cifrado && x.ate > k.agora(env) + 60000) return x.token;
  const refresh = await k.decifrar(env, c.token_cifrado);
  if (!refresh) throw Object.assign(new Error("O acesso ao Microsoft To Do não pôde ser lido. Conecte de novo."), { reconectar: true });
  const d = await trocarToken(env, { grant_type: "refresh_token", refresh_token: refresh });
  let ref = c.token_cifrado;
  if (d.refresh_token && d.refresh_token !== refresh) {
    ref = await k.cifrar(env, d.refresh_token);
    await env.DB.prepare("UPDATE adm_mstodo SET token_cifrado=? WHERE org_id=?").bind(ref, c.org_id).run();
    c.token_cifrado = ref;
  }
  cache.set(c.org_id, { token: d.access_token, ref, ate: k.agora(env) + Number(d.expires_in || 3600) * 1000 });
  return d.access_token;
}

async function chamar(metodo, caminho, token, corpo) {
  const r = await fetch(caminho.startsWith("https://") ? caminho : GRAPH + caminho, { method: metodo, signal: AbortSignal.timeout(20000),
    headers: { authorization: "Bearer " + token, prefer: `outlook.timezone="${FUSO_MS}"`, ...(corpo ? { "content-type": "application/json" } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined });
  if (r.status === 204) return {};
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(re(d?.error?.message || `a Microsoft respondeu ${r.status}`, 300)); e.status = r.status; throw e; }
  return d;
}
// Todas as páginas. completo=false quando passou do limite (aí nada é considerado apagado nesta rodada).
async function todas(caminho, token, limite = 50) {
  const out = []; let url = caminho;
  for (let i = 0; url && i < limite; i++) { const d = await chamar("GET", url, token); out.push(...(d.value || [])); url = d["@odata.nextLink"] || ""; }
  out.completo = !url;
  return out;
}

// ----- Conectar: /api/orgs/:id/adm/mstodo/conectar → tela da Microsoft → /api/microsoft/retorno
export async function conectarMsTodo(request, env, k, orgId, usuarioId) {
  if (!msTodoConfigurado(env)) return k.json({ erro: `A conexão com a Microsoft ainda não foi configurada: falta ${faltando(env).join(" e ")} nas variáveis do servidor.` }, 503);
  const nonce = k.b64url(crypto.getRandomValues(new Uint8Array(24)));
  await env.DB.prepare("INSERT OR REPLACE INTO plt_meta(chave,valor) VALUES(?,?)").bind("ms_n_" + nonce, await k.cifrar(env, JSON.stringify({ o: orgId, u: usuarioId, e: k.agora(env) + VALIDADE_STATE_MS }))).run();
  const d = new URL(LOGIN + "/authorize");
  d.searchParams.set("client_id", String(env.MS_CLIENT_ID).trim());
  d.searchParams.set("response_type", "code");
  d.searchParams.set("redirect_uri", baseDe(request, env) + "/api/microsoft/retorno");
  d.searchParams.set("response_mode", "query");
  d.searchParams.set("scope", ESCOPOS);
  d.searchParams.set("prompt", "select_account");
  d.searchParams.set("state", nonce);
  return new Response(null, { status: 302, headers: { location: d.toString() } });
}

// ----- Volta da Microsoft (sem sessão: vale o pedido guardado, de uso único e com validade).
export async function retornoMicrosoft(request, env, k) {
  const url = new URL(request.url);
  const esc = t => String(t).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const pagina = (titulo, texto) => new Response(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(titulo)} — DENIA</title><link rel="stylesheet" href="/assets/css/base.css"><script src="/assets/js/i18n.js"></script></head><body class="retorno-meta"><main><h1>${esc(titulo)}</h1><p>${esc(texto)}</p><p><a class="btn btn-primario" id="seguir" href="/app#/admin/ajustes">Continuar</a></p></main><script src="/assets/js/retorno.js" defer></script></body></html>`, { headers: { "content-type": "text/html; charset=UTF-8" } });
  const nonce = String(url.searchParams.get("state") || "");
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(nonce)) return pagina("Conexão expirada", "Volte à plataforma e clique em Conectar Microsoft To Do de novo.");
  const salvo = await env.DB.prepare("SELECT valor FROM plt_meta WHERE chave=?").bind("ms_n_" + nonce).first().catch(() => null);
  await env.DB.prepare("DELETE FROM plt_meta WHERE chave=?").bind("ms_n_" + nonce).run().catch(() => { });
  let reg = null; try { reg = salvo ? JSON.parse(await k.decifrar(env, salvo.valor)) : null; } catch { reg = null; }
  if (!reg || !reg.o || reg.e < k.agora(env)) return pagina("Conexão expirada", "Este pedido de conexão já foi usado ou expirou. Clique em Conectar Microsoft To Do de novo.");
  if (url.searchParams.get("error")) return pagina("Conexão cancelada", "A conexão com a Microsoft foi cancelada. Nada foi alterado.");
  const code = String(url.searchParams.get("code") || "");
  if (!code) return pagina("Conexão não concluída", "A Microsoft não devolveu a autorização. Tente de novo.");
  try {
    const t = await trocarToken(env, { grant_type: "authorization_code", code, redirect_uri: baseDe(request, env) + "/api/microsoft/retorno" });
    if (!t.refresh_token) return pagina("Conexão não concluída", "A Microsoft não liberou o acesso permanente. Conecte de novo e aceite todas as permissões.");
    if (!/Tasks\.ReadWrite/i.test(String(t.scope || ""))) return pagina("Falta uma permissão", "Na tela da Microsoft, aceite o acesso às suas tarefas e conecte de novo.");
    const eu = await chamar("GET", "/me?$select=mail,userPrincipalName", t.access_token).catch(() => ({}));
    const email = re(eu.mail || eu.userPrincipalName || "", 200);
    await env.DB.prepare(`INSERT INTO adm_mstodo(org_id,usuario_id,email,token_cifrado,trazer,criado_ms) VALUES(?,?,?,?,1,?)
      ON CONFLICT(org_id) DO UPDATE SET usuario_id=excluded.usuario_id, email=excluded.email, token_cifrado=excluded.token_cifrado, erro=NULL, ultimo_ms=NULL`)
      .bind(reg.o, reg.u || null, email || null, await k.cifrar(env, t.refresh_token), k.agora(env)).run();
    cache.delete(reg.o);
    return pagina("Microsoft To Do conectado", `Pronto! ${email ? email + ": " : ""}as tarefas de todas as suas listas do To Do entram nas Tarefas da DENIA, e as tarefas da DENIA vão para a lista "DENIA" do To Do. Mudou ou concluiu de um lado, muda do outro. A primeira sincronização leva até 2 minutos.`);
  } catch (e) {
    console.error("microsoft retorno", e?.message);
    return pagina("Conexão não concluída", e.message || "Não foi possível falar com a Microsoft. Tente de novo.");
  }
}

// Lista "DENIA" do To Do (criada na primeira vez). Várias empresas na mesma conta: uma lista por empresa.
async function listaDaDenia(env, token, c, listas) {
  if (c.lista_id && listas.some(l => l.id === c.lista_id)) return c.lista_id;
  const varias = c.email ? ((await env.DB.prepare("SELECT COUNT(*) n FROM adm_mstodo WHERE email=?").bind(c.email).first())?.n || 0) > 1 : false;
  const empresa = varias ? (await env.DB.prepare("SELECT nome FROM plt_organizacoes WHERE id=?").bind(c.org_id).first())?.nome || "" : "";
  const nome = re(empresa ? `DENIA — ${empresa}` : "DENIA", 120);
  const existente = listas.find(l => l.displayName === nome);
  const id = existente ? existente.id : (await chamar("POST", "/me/todo/lists", token, { displayName: nome })).id;
  if (!existente) listas.push({ id, displayName: nome });
  await env.DB.prepare("UPDATE adm_mstodo SET lista_id=? WHERE org_id=?").bind(id, c.org_id).run();
  c.lista_id = id;
  return id;
}

// Aplica na DENIA o que veio do To Do (só os campos comuns).
async function aplicarNaDenia(env, org, t, v, ms) {
  await env.DB.prepare("UPDATE adm_tarefas SET titulo=?, prazo=?, acompanhar_em=?, obs=?, prioridade=CASE WHEN ?='high' THEN (CASE WHEN prioridade IN ('ALTA','EXTREMA') THEN prioridade ELSE 'ALTA' END) WHEN ?='low' THEN 'BAIXA' ELSE (CASE WHEN prioridade IN ('ALTA','EXTREMA','BAIXA') THEN 'NORMAL' ELSE prioridade END) END, avisado=NULL, alterado_por='Microsoft To Do', alterado_ms=? WHERE id=?")
    .bind(v.titulo, v.prazo, v.lembrete, v.obs, v.prioridade, v.prioridade, ms, t.id).run();
  if (v.feito && !t.feito) await concluirItem(env, org, "TAREFA", t.id, POR, ms, "mstodo");
  else if (!v.feito && t.feito) await concluirItem(env, org, "TAREFA", t.id, POR, ms, "mstodo", true);
}

// Uma rodada de uma empresa. Devolve { enviados, trazidos, removidos }.
export async function sincronizarMsTodo(env, k, c, ms) {
  const q = async (sql, ...a) => (await env.DB.prepare(sql).bind(...a).all()).results || [];
  const org = c.org_id, out = { enviados: 0, trazidos: 0, removidos: 0 };
  const falhou = async msg => { await env.DB.prepare("UPDATE adm_mstodo SET ultimo_ms=?, erro=? WHERE org_id=?").bind(ms, re(msg, 300), org).run(); return { ...out, erro: msg }; };
  let token;
  try { token = await tokenMsTodo(env, k, c); }
  catch (e) { return falhou(e.reconectar ? "A Microsoft cancelou o acesso. Toque em Reconectar." : "Não consegui entrar na Microsoft: " + e.message); }
  try {
    let escritas = 0;
    // 1) Apagadas na DENIA → apaga no To Do.
    for (const x of await q("SELECT * FROM adm_mstodo_apagar WHERE org_id=? ORDER BY id LIMIT 40", org)) {
      if (escritas >= MAX_ESCRITAS) break;
      await chamar("DELETE", `/me/todo/lists/${encodeURIComponent(x.lista_id)}/tasks/${encodeURIComponent(x.ms_id)}`, token).catch(e => { if (e.status !== 404) throw e; });
      await env.DB.prepare("DELETE FROM adm_mstodo_apagar WHERE id=?").bind(x.id).run();
      escritas++; out.removidos++;
    }
    // 2) Lê todas as listas e tarefas do To Do (e-mails sinalizados não são tarefas: ficam de fora).
    const todasListas = await todas("/me/todo/lists?$top=100", token);
    const listas = todasListas.filter(l => l.wellknownListName !== "flaggedEmails");
    listas.completo = todasListas.completo;
    const lista = await listaDaDenia(env, token, c, listas);
    const remotas = new Map(); // ms_id → { t, lista }
    let completo = listas.completo !== false;
    for (const l of listas) { const ts = await todas(`/me/todo/lists/${encodeURIComponent(l.id)}/tasks?$top=100`, token); if (!ts.completo) completo = false; for (const t of ts) remotas.set(t.id, { t, lista: l }); }

    // 3) Tarefas ligadas: quem mudou desde a última rodada leva a mudança para o outro lado.
    const ligadas = await q("SELECT * FROM adm_tarefas WHERE org_id=? AND ms_id IS NOT NULL AND ms_id <> '' LIMIT 5000", org);
    const conhecidas = new Set();
    for (const t of ligadas) {
      conhecidas.add(t.ms_id);
      const r = remotas.get(t.ms_id);
      if (!r) {
        if (!completo) continue; // leitura incompleta: não dá para saber se foi apagada
        // Apagada no To Do: a que veio de lá sai daqui; a que nasceu aqui só deixa de sincronizar.
        if (t.origem === "mstodo") await env.DB.batch([env.DB.prepare("UPDATE adm_tarefas SET ms_id='' WHERE id=?").bind(t.id), env.DB.prepare("DELETE FROM adm_tarefas WHERE id=?").bind(t.id)]);
        else await env.DB.prepare("UPDATE adm_tarefas SET ms_id='', ms_lista=NULL, ms_hash=NULL WHERE id=?").bind(t.id).run();
        out.removidos++; continue;
      }
      const vLocal = comumDenia(t), vRemoto = doMs(r.t);
      const hLocal = digital(vLocal), hRemoto = digital(vRemoto);
      const mudouAqui = hLocal !== t.ms_hash, mudouLa = hRemoto !== t.ms_hash;
      if (!mudouAqui && !mudouLa) continue;
      if (hLocal === hRemoto) { await env.DB.prepare("UPDATE adm_tarefas SET ms_hash=? WHERE id=?").bind(hLocal, t.id).run(); continue; }
      const quandoAqui = Math.max(Number(t.alterado_ms || 0), Number(t.feito_ms || 0), Number(t.criado_ms || 0));
      const quandoLa = Date.parse(r.t.lastModifiedDateTime || "") || 0;
      const levaParaLa = mudouAqui && (!mudouLa || quandoAqui >= quandoLa);
      if (levaParaLa) {
        if (escritas >= MAX_ESCRITAS) continue;
        await chamar("PATCH", `/me/todo/lists/${encodeURIComponent(r.lista.id)}/tasks/${encodeURIComponent(t.ms_id)}`, token, paraMs(vLocal));
        await env.DB.prepare("UPDATE adm_tarefas SET ms_hash=?, ms_lista=? WHERE id=?").bind(hLocal, r.lista.id, t.id).run();
        escritas++; out.enviados++;
      } else {
        await aplicarNaDenia(env, org, t, vRemoto, ms);
        const nova = await env.DB.prepare("SELECT * FROM adm_tarefas WHERE id=?").bind(t.id).first();
        await env.DB.prepare("UPDATE adm_tarefas SET ms_hash=?, ms_lista=?, categoria=CASE WHEN origem='mstodo' THEN ? ELSE categoria END WHERE id=?").bind(digital(comumDenia(nova || t)), r.lista.id, re(r.lista.displayName, 40) || null, t.id).run();
        out.trazidos++;
      }
    }

    // 4) Novas no To Do → entram na DENIA (se esta empresa recebe as tarefas do To Do).
    if (c.trazer) {
      const limiteVelhas = ms - 30 * 86400000;
      for (const [id, { t, lista: l }] of remotas) {
        if (conhecidas.has(id)) continue;
        if (t.status === "completed" && (Date.parse(t.completedDateTime?.dateTime ? t.completedDateTime.dateTime.slice(0, 19) + "Z" : t.lastModifiedDateTime || "") || 0) < limiteVelhas) continue;
        const v = doMs(t);
        const prio = v.prioridade === "high" ? "ALTA" : v.prioridade === "low" ? "BAIXA" : "NORMAL";
        const r = await env.DB.prepare("INSERT INTO adm_tarefas(org_id,titulo,prazo,acompanhar_em,checklist,prioridade,obs,criado_por,criado_ms,categoria,origem,ms_id,ms_lista) VALUES(?,?,?,?,'[]',?,?,'Microsoft To Do',?,?,'mstodo',?,?)")
          .bind(org, v.titulo, v.prazo, v.lembrete, prio, v.obs, ms, l.id === lista ? null : re(l.displayName, 40) || null, id, l.id).run();
        const novo = r.meta?.last_row_id;
        if (v.feito && novo) await concluirItem(env, org, "TAREFA", novo, POR, ms, "mstodo");
        const linha = novo ? await env.DB.prepare("SELECT * FROM adm_tarefas WHERE id=?").bind(novo).first() : null;
        if (linha) await env.DB.prepare("UPDATE adm_tarefas SET ms_hash=? WHERE id=?").bind(digital(comumDenia(linha)), novo).run();
        out.trazidos++;
      }
    }

    // 5) Novas na DENIA → lista "DENIA" do To Do (abertas, ou concluídas nos últimos 7 dias).
    for (const t of await q("SELECT * FROM adm_tarefas WHERE org_id=? AND ms_id IS NULL AND COALESCE(origem,'') <> 'mstodo' AND (feito=0 OR COALESCE(feito_ms,0) > ?) ORDER BY id LIMIT 200", org, ms - 7 * 86400000)) {
      if (escritas >= MAX_ESCRITAS) break;
      const v = comumDenia(t);
      const criado = await chamar("POST", `/me/todo/lists/${encodeURIComponent(lista)}/tasks`, token, paraMs(v));
      await env.DB.prepare("UPDATE adm_tarefas SET ms_id=?, ms_lista=?, ms_hash=? WHERE id=?").bind(criado.id, lista, digital(v), t.id).run();
      escritas++; out.enviados++;
    }
    await env.DB.prepare("UPDATE adm_mstodo SET ultimo_ms=?, erro=NULL, enviados=enviados+?, trazidos=trazidos+? WHERE org_id=?").bind(ms, out.enviados, out.trazidos, org).run();
    return out;
  } catch (e) {
    return falhou(e.status === 401 || e.status === 403 ? "A Microsoft recusou o acesso às tarefas. Toque em Reconectar e aceite as permissões." : "Não consegui sincronizar com o Microsoft To Do: " + e.message);
  }
}

// Cron: cada empresa conectada, a cada 2 minutos (até 10 por rodada).
export async function cronMsTodo(env, k) {
  if (!msTodoConfigurado(env)) return 0;
  const ms = k.agora(env);
  const lista = (await env.DB.prepare("SELECT * FROM adm_mstodo WHERE COALESCE(ultimo_ms,0) < ? ORDER BY COALESCE(ultimo_ms,0) LIMIT 10").bind(ms - A_CADA_MS).all().catch(() => null))?.results || [];
  for (const c of lista) await sincronizarMsTodo(env, k, c, ms).catch(e => console.error("microsoft to do", c.org_id, e?.message));
  return lista.length;
}

// Desconectar: opcionalmente apaga a lista "DENIA" do To Do; as tarefas que vieram do To Do saem da DENIA
// (continuam no To Do); as da DENIA ficam aqui.
export async function desconectarMsTodo(env, k, orgId, limpar) {
  const c = await env.DB.prepare("SELECT * FROM adm_mstodo WHERE org_id=?").bind(orgId).first();
  if (!c) return { ok: true };
  if (limpar && c.lista_id) {
    try { const token = await tokenMsTodo(env, k, c); await chamar("DELETE", `/me/todo/lists/${encodeURIComponent(c.lista_id)}`, token); } catch { /* sem acesso: só esquece */ }
  }
  await env.DB.prepare("DELETE FROM adm_mstodo_apagar WHERE org_id=?").bind(orgId).run();
  await env.DB.prepare("UPDATE adm_tarefas SET ms_id=NULL, ms_lista=NULL, ms_hash=NULL WHERE org_id=? AND COALESCE(origem,'') <> 'mstodo'").bind(orgId).run();
  // Sem o gatilho de apagar lá: as que vieram do To Do só saem daqui.
  await env.DB.prepare("UPDATE adm_tarefas SET ms_id=NULL WHERE org_id=? AND origem='mstodo'").bind(orgId).run();
  await env.DB.prepare("DELETE FROM adm_tarefas WHERE org_id=? AND origem='mstodo'").bind(orgId).run();
  await env.DB.prepare("DELETE FROM adm_mstodo WHERE org_id=?").bind(orgId).run();
  cache.delete(orgId);
  return { ok: true };
}
