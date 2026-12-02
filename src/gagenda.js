// Google Agenda pela API oficial (de graça), nos dois sentidos, para cada empresa:
// - DENIA → Google: cada compromisso vira um evento na agenda principal da conta conectada, com os alertas
//   (o Google Agenda e o calendário do iPhone ligado à conta do Google tocam o alerta na hora certa).
//   Mudou na DENIA → muda no Google; apagou na DENIA → some do Google.
// - Google → DENIA: os eventos marcados direto no Google (ou no iPhone, na conta do Google) entram na agenda da
//   empresa; mudou ou apagou lá → muda ou sai daqui. Só a agenda principal e só eventos não recusados.
// Quem cuida de várias empresas com a mesma conta do Google: os eventos do Google entram só numa delas
// (a primeira conectada; dá para trocar), e os da DENIA levam o nome da empresa no título.
import { tokenAgendaGoogle } from "./google.js";

const API = "https://www.googleapis.com/calendar/v3";
const TZ = "America/Sao_Paulo";
const JANELA_ANTES = 30, JANELA_DEPOIS = 365, MAX_ESCRITAS = 60, A_CADA_MS = 2 * 60000;
const hojeLocal = ms => new Date(ms - 3 * 3600000).toISOString().slice(0, 10);
const somarDias = (d, n) => new Date(Date.parse(d + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const re = (s, n = 200) => String(s ?? "").replace(/[\u0000-\u0008\u000B-\u001F]/g, " ").trim().slice(0, n);

// Impressão digital (FNV-1a) do que importa de um compromisso: muda → precisa enviar de novo.
export function digital(obj) {
  let h = 0x811c9dc5;
  for (const c of JSON.stringify(obj)) { h ^= c.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
}
const camposDenia = a => [a.titulo, a.data, a.hora || "", a.duracao_min || 60, a.local || "", a.obs || "", a.quem || "", a.prioridade || "NORMAL", a.aviso_min ?? null, a.feito ? 1 : 0];
const camposGoogle = a => [a.titulo, a.data, a.hora || "", a.duracao_min || 60, a.local || "", a.obs || ""];

// Alertas por prioridade (iguais aos do calendário do celular): extrema = 3, alta = 2, normal = o "avisar antes", baixa = nenhum.
export function alertas(a) {
  const p = a.prioridade || "NORMAL", aviso = Math.max(0, Math.min(40320, Number(a.aviso_min ?? 15) || 0));
  if (!a.hora) return p === "BAIXA" ? [] : p === "EXTREMA" ? [15 * 60, 24 * 60 + 15 * 60] : [15 * 60]; // dia todo: 9h do dia anterior
  if (p === "EXTREMA") return [...new Set([Math.max(aviso, 60), aviso, 0])];
  if (p === "ALTA") return [...new Set([aviso, 0])];
  if (p === "NORMAL") return [aviso];
  return [];
}

// Compromisso da DENIA → evento do Google.
export function paraEvento(a, empresa) {
  const p = a.prioridade || "NORMAL";
  const titulo = `${p === "EXTREMA" ? "🚨 " : p === "ALTA" ? "⚠️ " : ""}${a.feito ? "✓ " : ""}${a.titulo}${empresa ? " — " + empresa : ""}`;
  const desc = [a.quem ? "Com: " + a.quem : "", a.obs || "", `Código na DENIA: C${a.id}`].filter(Boolean).join("\n");
  let inicio, fim;
  if (a.hora) {
    const ini = Date.parse(`${a.data}T${a.hora}:00Z`), f = new Date(ini + Math.max(5, a.duracao_min || 60) * 60000).toISOString();
    inicio = { dateTime: `${a.data}T${a.hora}:00`, timeZone: TZ }; fim = { dateTime: f.slice(0, 19), timeZone: TZ };
  } else { inicio = { date: a.data }; fim = { date: somarDias(a.data, 1) }; }
  return {
    summary: re(titulo, 300), description: re(desc, 4000) || undefined, location: a.local ? re(a.local, 300) : undefined, start: inicio, end: fim,
    reminders: { useDefault: false, overrides: (a.feito ? [] : alertas(a)).slice(0, 5).map(minutes => ({ method: "popup", minutes })) },
    colorId: p === "EXTREMA" ? "11" : p === "ALTA" ? "6" : undefined,
    extendedProperties: { private: { denia: "1", deniaId: String(a.id), deniaOrg: String(a.org_id) } }
  };
}

// Evento do Google → campos da agenda da DENIA (null = ignorar).
export function doEvento(ev) {
  if (!ev || ev.status === "cancelled" || !ev.start) return null;
  if ((ev.attendees || []).some(x => x.self && x.responseStatus === "declined")) return null;
  if (ev.eventType && !["default", "fromGmail"].includes(ev.eventType)) return null; // fora do escritório, foco, local de trabalho
  let data, hora = null, duracao = 60;
  if (ev.start.date) data = ev.start.date;
  else {
    // dateTime vem com o fuso (ex.: 2026-12-03T14:00:00-03:00): converte para o horário de Brasília.
    const ms = Date.parse(ev.start.dateTime); if (!Number.isFinite(ms)) return null;
    const local = new Date(ms - 3 * 3600000).toISOString();
    data = local.slice(0, 10); hora = local.slice(11, 16);
    const fimMs = Date.parse(ev.end?.dateTime || ""); if (Number.isFinite(fimMs)) duracao = Math.max(5, Math.min(24 * 60, Math.round((fimMs - ms) / 60000)));
  }
  const pop = (ev.reminders?.overrides || []).filter(r => r.method === "popup").map(r => r.minutes).sort((x, y) => y - x);
  return { titulo: re(ev.summary || "(sem título)", 160), data, hora, duracao_min: duracao, local: re(ev.location, 120) || null, obs: re(String(ev.description || "").replace(/<[^>]+>/g, " "), 800) || null, aviso_min: pop.length ? pop[0] : 30 };
}

async function chamar(metodo, caminho, token, corpo) {
  const r = await fetch(API + caminho, { method: metodo, signal: AbortSignal.timeout(20000), headers: { authorization: "Bearer " + token, ...(corpo ? { "content-type": "application/json" } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined });
  if (r.status === 204) return {};
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(d?.error?.message || `o Google respondeu ${r.status}`); e.status = r.status; throw e; }
  return d;
}

// Uma rodada de sincronização de uma empresa. Devolve { enviados, trazidos, removidos }.
export async function sincronizarAgendaGoogle(env, k, c, ms) {
  const q = async (sql, ...a) => (await env.DB.prepare(sql).bind(...a).all()).results || [];
  const org = c.org_id, cal = encodeURIComponent(c.calendario || "primary"), hoje = hojeLocal(ms);
  const de = somarDias(hoje, -JANELA_ANTES), ate = somarDias(hoje, JANELA_DEPOIS);
  const out = { enviados: 0, trazidos: 0, removidos: 0 };
  let token;
  try { token = await tokenAgendaGoogle(env, k, c); }
  catch (e) {
    await env.DB.prepare("UPDATE adm_gcal SET ultimo_ms=?, erro=? WHERE org_id=?").bind(ms, e.reconectar ? "O Google cancelou o acesso. Toque em Reconectar." : re("Não consegui entrar no Google: " + e.message, 300), org).run();
    return { ...out, erro: e.message };
  }
  try {
    // Nome da empresa no título quando a mesma conta do Google recebe várias empresas.
    const varias = c.email ? ((await env.DB.prepare("SELECT COUNT(*) n FROM adm_gcal WHERE email=?").bind(c.email).first())?.n || 0) > 1 : false;
    const empresa = varias ? (await env.DB.prepare("SELECT nome FROM plt_organizacoes WHERE id=?").bind(org).first())?.nome || "" : "";
    // 1) DENIA → Google: o que é novo ou mudou.
    let escritas = 0;
    for (const a of await q("SELECT * FROM adm_agenda WHERE org_id=? AND data BETWEEN ? AND ? AND COALESCE(origem,'') <> 'google' ORDER BY data LIMIT 3000", org, de, ate)) {
      if (escritas >= MAX_ESCRITAS) break;
      const dig = digital([...camposDenia(a), empresa]);
      if (a.gapi_id && a.gapi_hash === dig) continue;
      const ev = paraEvento(a, empresa);
      let id = a.gapi_id;
      try {
        if (id) await chamar("PATCH", `/calendars/${cal}/events/${encodeURIComponent(id)}`, token, ev);
        else id = (await chamar("POST", `/calendars/${cal}/events`, token, ev)).id;
      } catch (e) {
        if (!(e.status === 404 || e.status === 410) || !a.gapi_id) throw e;
        id = (await chamar("POST", `/calendars/${cal}/events`, token, ev)).id; // apagado lá: cria de novo
      }
      await env.DB.prepare("UPDATE adm_agenda SET gapi_id=?, gapi_hash=? WHERE id=?").bind(id, dig, a.id).run();
      escritas++; out.enviados++;
    }
    // Eventos do Google que vieram de lá e foram mudados aqui (título, data, hora, local…): leva a mudança para lá.
    for (const a of await q("SELECT * FROM adm_agenda WHERE org_id=? AND origem='google' AND externo LIKE 'gapi:%' AND gapi_hash IS NOT NULL AND data BETWEEN ? AND ? LIMIT 3000", org, de, ate)) {
      if (escritas >= MAX_ESCRITAS) break;
      const dig = digital(camposGoogle(a)); if (dig === a.gapi_hash) continue;
      const corpo = { summary: a.titulo, location: a.local || "", description: a.obs || "",
        ...(a.hora ? { start: { dateTime: `${a.data}T${a.hora}:00`, timeZone: TZ }, end: { dateTime: new Date(Date.parse(`${a.data}T${a.hora}:00Z`) + (a.duracao_min || 60) * 60000).toISOString().slice(0, 19), timeZone: TZ } } : { start: { date: a.data }, end: { date: somarDias(a.data, 1) } }) };
      await chamar("PATCH", `/calendars/${cal}/events/${encodeURIComponent(a.externo.slice(5))}`, token, corpo).catch(e => { if (e.status !== 404 && e.status !== 410) throw e; });
      await env.DB.prepare("UPDATE adm_agenda SET gapi_hash=? WHERE id=?").bind(dig, a.id).run();
      escritas++; out.enviados++;
    }
    // 2) Lê a agenda do Google na janela (eventos repetidos já vêm abertos, um por dia).
    const eventos = [];
    let pagina = "";
    for (let i = 0; i < 8; i++) {
      const p = new URLSearchParams({ timeMin: `${de}T00:00:00-03:00`, timeMax: `${ate}T23:59:59-03:00`, singleEvents: "true", maxResults: "2500", showDeleted: "false" });
      if (pagina) p.set("pageToken", pagina);
      const d = await chamar("GET", `/calendars/${cal}/events?${p}`, token);
      eventos.push(...(d.items || []));
      if (!(pagina = d.nextPageToken)) break;
    }
    // 3) Apagado na DENIA → apaga no Google (só os eventos desta empresa que a DENIA criou).
    const daDenia = eventos.filter(e => e.extendedProperties?.private?.denia === "1");
    for (const e of daDenia.filter(e => e.extendedProperties.private.deniaOrg === String(org))) {
      if (escritas >= MAX_ESCRITAS) break;
      const id = Number(e.extendedProperties.private.deniaId);
      const ainda = await env.DB.prepare("SELECT gapi_id FROM adm_agenda WHERE id=? AND org_id=?").bind(id, org).first();
      if (ainda && (!ainda.gapi_id || ainda.gapi_id === e.id)) continue;
      await chamar("DELETE", `/calendars/${cal}/events/${encodeURIComponent(e.id)}`, token).catch(x => { if (x.status !== 404 && x.status !== 410) throw x; });
      escritas++; out.removidos++;
    }
    // 4) Google → DENIA (se esta empresa recebe os eventos do Google).
    if (c.trazer) {
      const vistos = new Set();
      for (const e of eventos) {
        if (e.extendedProperties?.private?.denia === "1") continue;
        const v = doEvento(e); if (!v) continue;
        const ext = "gapi:" + e.id; vistos.add(ext);
        const atual = await env.DB.prepare("SELECT id, titulo, data, hora, duracao_min, local, obs, gapi_hash FROM adm_agenda WHERE org_id=? AND externo=?").bind(org, ext).first();
        const dig = digital(camposGoogle(v));
        if (atual && atual.gapi_hash === dig) continue;
        if (atual) await env.DB.prepare("UPDATE adm_agenda SET titulo=?, data=?, hora=?, duracao_min=?, local=?, obs=?, gapi_hash=?, avisado_ms=CASE WHEN data<>? OR COALESCE(hora,'')<>COALESCE(?,'') THEN NULL ELSE avisado_ms END WHERE id=?")
          .bind(v.titulo, v.data, v.hora, v.duracao_min, v.local, v.obs, dig, v.data, v.hora, atual.id).run();
        else await env.DB.prepare("INSERT INTO adm_agenda(org_id,titulo,data,hora,duracao_min,local,obs,aviso_min,externo,origem,criado_ms,criado_por,gapi_hash) VALUES(?,?,?,?,?,?,?,?,?,'google',?,'Google Agenda',?)")
          .bind(org, v.titulo, v.data, v.hora, v.duracao_min, v.local, v.obs, v.aviso_min, ext, ms, dig).run();
        out.trazidos++;
      }
      // Sumiu do Google (apagado, cancelado ou recusado) → sai da DENIA. Só dentro da janela lida.
      for (const a of await q("SELECT id, externo FROM adm_agenda WHERE org_id=? AND externo LIKE 'gapi:%' AND data BETWEEN ? AND ?", org, de, ate))
        if (!vistos.has(a.externo)) { await env.DB.prepare("DELETE FROM adm_agenda WHERE id=?").bind(a.id).run(); out.removidos++; }
    }
    await env.DB.prepare("UPDATE adm_gcal SET ultimo_ms=?, erro=NULL, enviados=enviados+?, trazidos=trazidos+? WHERE org_id=?").bind(ms, out.enviados, out.trazidos, org).run();
    return out;
  } catch (e) {
    const msg = e.status === 401 || e.status === 403 ? "O Google recusou o acesso à agenda. Toque em Reconectar e marque a caixa da agenda." : "Não consegui sincronizar com o Google Agenda: " + e.message;
    await env.DB.prepare("UPDATE adm_gcal SET ultimo_ms=?, erro=? WHERE org_id=?").bind(ms, re(msg, 300), org).run();
    return { ...out, erro: msg };
  }
}

// Cron: cada empresa conectada, a cada 2 minutos (até 15 por rodada).
export async function cronAgendaGoogle(env, k) {
  const ms = k.agora(env);
  const lista = (await env.DB.prepare("SELECT * FROM adm_gcal WHERE COALESCE(ultimo_ms,0) < ? ORDER BY COALESCE(ultimo_ms,0) LIMIT 15").bind(ms - A_CADA_MS).all().catch(() => null))?.results || [];
  for (const c of lista) await sincronizarAgendaGoogle(env, k, c, ms).catch(e => console.error("google agenda", c.org_id, e?.message));
  return lista.length;
}

// Desconectar: tira os eventos que a DENIA criou na agenda do Google (se ainda tiver acesso) e esquece a conexão.
export async function desconectarAgendaGoogle(env, k, orgId, limpar) {
  const c = await env.DB.prepare("SELECT * FROM adm_gcal WHERE org_id=?").bind(orgId).first();
  if (!c) return { ok: true };
  let apagados = 0;
  if (limpar) {
    try {
      const token = await tokenAgendaGoogle(env, k, c), cal = encodeURIComponent(c.calendario || "primary");
      for (const a of ((await env.DB.prepare("SELECT gapi_id FROM adm_agenda WHERE org_id=? AND gapi_id IS NOT NULL LIMIT 400").bind(orgId).all()).results || [])) {
        await chamar("DELETE", `/calendars/${cal}/events/${encodeURIComponent(a.gapi_id)}`, token).catch(() => { }); apagados++;
      }
    } catch { /* sem acesso: só esquece */ }
  }
  await env.DB.prepare("UPDATE adm_agenda SET gapi_id=NULL, gapi_hash=NULL WHERE org_id=? AND gapi_id IS NOT NULL").bind(orgId).run();
  await env.DB.prepare("DELETE FROM adm_agenda WHERE org_id=? AND externo LIKE 'gapi:%'").bind(orgId).run();
  await env.DB.prepare("DELETE FROM adm_gcal WHERE org_id=?").bind(orgId).run();
  return { ok: true, apagados };
}
