// DENIA Platform — Chatbot do WhatsApp para QUALQUER empresa, sem código e sem um Worker por empresa.
// Um só endereço de webhook (/webhook/whatsapp) recebe as mensagens de todos os números; cada mensagem
// chega com o phone_number_id, que diz de qual empresa ela é. Cada empresa monta no painel o próprio
// menu (botões e listas oficiais do WhatsApp), o catálogo de contatos (lojas, profissionais, setores) e
// escolhe o modo: só botões (sem IA, custo zero) ou botões + IA (a IA só entra quando a pessoa escreve
// algo que a busca por palavra não resolve, com o modelo mais barato).

import { openaiResposta } from "./marketing.js";
import { comNucleo, blindarTextoDaEmpresa } from "./nucleo.js";
import { acessoDa, lerPlanos } from "./planos.js";

const GRAPH = "https://graph.facebook.com/v21.0";
import { registrarProblema, resolverProblema, quandoBR } from "./problemas.js";
import { contarConversas, inicioDoDia } from "./relatorio.js";
import { compromissoPorTexto, tarefaPorTexto, agendaEmTexto } from "./administracao.js";
import { comandoEquipeZap, variantesTel, MODELO_LEMBRETE, MODELO_RESUMO } from "./agendaequipe.js";
export const DDL_ZAP = [
  `CREATE TABLE IF NOT EXISTS plt_zap_contas (org_id INTEGER PRIMARY KEY, phone_number_id TEXT UNIQUE, waba_id TEXT, numero TEXT, nome_verificado TEXT, token_cifrado TEXT, segredo_cifrado TEXT, telegram_cifrado TEXT, ativo INTEGER NOT NULL DEFAULT 1, modo TEXT NOT NULL DEFAULT 'BOTOES', config TEXT, atualizado_ms INTEGER)`,
  `CREATE TABLE IF NOT EXISTS plt_zap_itens (id INTEGER PRIMARY KEY AUTOINCREMENT, org_id INTEGER NOT NULL, pai_id INTEGER NOT NULL DEFAULT 0, tipo TEXT NOT NULL, titulo TEXT NOT NULL, descricao TEXT, texto TEXT, palavras TEXT, ordem INTEGER NOT NULL DEFAULT 0, ativo INTEGER NOT NULL DEFAULT 1)`,
  `CREATE INDEX IF NOT EXISTS idx_zap_itens_org ON plt_zap_itens(org_id, pai_id)`,
  `CREATE TABLE IF NOT EXISTS plt_zap_catalogo (id INTEGER PRIMARY KEY AUTOINCREMENT, org_id INTEGER NOT NULL, nome TEXT NOT NULL, telefone TEXT, whatsapp TEXT, local TEXT, descricao TEXT, destaque INTEGER NOT NULL DEFAULT 0, ativo INTEGER NOT NULL DEFAULT 1)`,
  `CREATE INDEX IF NOT EXISTS idx_zap_catalogo_org ON plt_zap_catalogo(org_id)`,
  `CREATE TABLE IF NOT EXISTS plt_zap_cat_itens (catalogo_id INTEGER NOT NULL, item_id INTEGER NOT NULL, PRIMARY KEY (catalogo_id, item_id))`,
  `CREATE TABLE IF NOT EXISTS plt_zap_contatos (org_id INTEGER NOT NULL, telefone TEXT NOT NULL, nome TEXT, pausado_ate INTEGER NOT NULL DEFAULT 0, ultima_entrada_ms INTEGER, ultimo_ms INTEGER, PRIMARY KEY (org_id, telefone))`,
  `CREATE TABLE IF NOT EXISTS plt_zap_msgs (id INTEGER PRIMARY KEY AUTOINCREMENT, org_id INTEGER NOT NULL, telefone TEXT NOT NULL, direcao TEXT NOT NULL, origem TEXT NOT NULL, texto TEXT, wamid TEXT UNIQUE, status TEXT, erro TEXT, criado_ms INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_zap_msgs_conversa ON plt_zap_msgs(org_id, telefone, id)`,
  `CREATE INDEX IF NOT EXISTS idx_zap_msgs_tempo ON plt_zap_msgs(org_id, criado_ms)`,
  `CREATE TABLE IF NOT EXISTS plt_zap_buscas (id INTEGER PRIMARY KEY AUTOINCREMENT, org_id INTEGER NOT NULL, telefone TEXT, nome TEXT, item_id INTEGER, tipo TEXT, titulo TEXT, caminho TEXT, texto TEXT, via TEXT, resultados INTEGER, criado_ms INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_zap_buscas_tempo ON plt_zap_buscas(org_id, criado_ms)`,
  `CREATE TABLE IF NOT EXISTS plt_zap_campanhas (id INTEGER PRIMARY KEY AUTOINCREMENT, org_id INTEGER NOT NULL, nome TEXT NOT NULL, modelo TEXT NOT NULL, idioma TEXT NOT NULL, variaveis TEXT, status TEXT NOT NULL, total INTEGER NOT NULL DEFAULT 0, enviados INTEGER NOT NULL DEFAULT 0, falhas INTEGER NOT NULL DEFAULT 0, agendada_ms INTEGER, criado_por TEXT, criado_ms INTEGER NOT NULL, fim_ms INTEGER)`,
  `CREATE TABLE IF NOT EXISTS plt_zap_envios (campanha_id INTEGER NOT NULL, org_id INTEGER NOT NULL, telefone TEXT NOT NULL, nome TEXT, status TEXT NOT NULL DEFAULT 'PENDENTE', wamid TEXT, erro TEXT, ms INTEGER, PRIMARY KEY (campanha_id, telefone))`,
  `CREATE INDEX IF NOT EXISTS plt_zap_envios_fila ON plt_zap_envios(status, campanha_id)`,
  // Imagens do fluxo usam a mesma tabela de mídias do Marketing (endereço público assinado /m/…).
  `CREATE TABLE IF NOT EXISTS plt_mk_midias (id INTEGER PRIMARY KEY AUTOINCREMENT, org_id INTEGER NOT NULL, mime TEXT NOT NULL, dados TEXT NOT NULL, prompt TEXT, criado_ms INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS plt_zap_agenda (id INTEGER PRIMARY KEY AUTOINCREMENT, org_id INTEGER NOT NULL, telefone TEXT NOT NULL, nome TEXT, quando_ms INTEGER, quando_txt TEXT, o_que TEXT, detalhes TEXT, status TEXT NOT NULL DEFAULT 'MARCADO', avisado INTEGER NOT NULL DEFAULT 0, lembrado_ms INTEGER, visto_ms INTEGER, visto_por TEXT, criado_ms INTEGER NOT NULL, atualizado_ms INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_zap_agenda ON plt_zap_agenda(org_id, status, quando_ms)`,
  `CREATE TABLE IF NOT EXISTS plt_zap_tg (chat_id TEXT NOT NULL, message_id INTEGER NOT NULL, org_id INTEGER NOT NULL, telefone TEXT NOT NULL, criado_ms INTEGER NOT NULL, PRIMARY KEY (chat_id, message_id))`
];

export const ZAP_PADRAO = {
  pos_venda_ativo: true, pos_venda_dias: 3, pos_venda_modelo: "", fuso: "America/Sao_Paulo", bloqueados: "",
  boas_vindas: "Olá! 👋 Seja bem-vindo(a)! Como posso te ajudar? Escolha uma opção:",
  nao_entendi: "Não entendi bem, mas te mostro as opções:",
  humano: "Certo! Vou chamar alguém da equipe para falar com você. Só um instante. 😊",
  encerramento: "Foi um prazer ajudar! Quando precisar, é só mandar um oi. 😊",
  rodape_lista: "É só chamar no WhatsApp e dizer que veio pelo nosso atendimento. 😉",
  rotulo_catalogo: "contatos",
  rede_nome: "", rede_url: "",
  sobre: "",
  modelo_ia: "gpt-5-nano",
  exibicao_inicio: "AUTO",
  // Treinamento da IA completa (modo IA): o jeito de atender e o que ela pode dizer desta empresa.
  nome_atendente: "", ia_tom: "", ia_servicos: "", ia_precos: "", ia_regras: "", ia_exemplos: "",
  modelo_conversa: "gpt-5-mini",
  limite_ia_dia: 300,
  // Listas "limpas" (como no Botpress): sem a dica "Toque em Ver opções" e sem a descrição automática.
  lista_simples: false,
  avisar_buscas: true,
  // Mensagens dos clientes no Telegram da equipe: "todas" (cada mensagem escrita), "conversa" (a primeira de cada
  // conversa de 24 h) ou "nao". Os toques em opções já viram o aviso de novo cliente (com o pedido).
  telegram_msgs: "nao",
  // Aviso de novo cliente no Telegram (quando ele chega numa loja/resposta do fluxo).
  // Boas-vindas em mensagem separada, antes da mensagem com os botões; e o que fazer com texto livre:
  // BUSCAR (procura pelas palavras-chave) ou INICIO (qualquer mensagem mostra o começo, como no Botpress).
  saudacao: "",
  texto_livre: "BUSCAR",
  // Depois de cada resposta: a pergunta e os três botões (Menu inicial, Voltar, Finalizar).
  rodape_pergunta: "Posso te ajudar com mais alguma coisa?",
  rotulo_menu: "🏠 Menu inicial", rotulo_voltar: "⬅️ Voltar", rotulo_fim: "✅ Finalizar",
  lead_titulo: "🔔 NOVO CLIENTE!",
  lead_tags: "",
  imagem_inicio: ""
};
const TIPOS = ["MENU", "RESPOSTA", "LISTA", "HUMANO"];
const PAUSA_HUMANO_MS = 12 * 3600000;
const JANELA_24H = 24 * 3600000;

const norm = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const digitos = s => String(s || "").replace(/\D/g, "");
const cortar = (t, n) => { t = String(t || "").trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t; };
function linkZap(tel) { const d = digitos(tel); return d.length >= 10 ? `wa.me/${d.length <= 11 ? "55" + d : d}` : ""; }
async function hmacHex(segredo, texto) {
  const e = new TextEncoder();
  const k = await crypto.subtle.importKey("raw", e.encode(segredo), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", k, e.encode(texto)))].map(b => b.toString(16).padStart(2, "0")).join("");
}
function iguais(a, b) { a = String(a); b = String(b); let d = a.length ^ b.length; for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0); return d === 0; }
const baseSite = (request, env) => {
  const site = String(env?.SITE_URL || "").trim().replace(/\/+$/, "");
  if (/^https:\/\/[^/\s]+$/.test(site)) return site;
  const u = new URL(request.url);
  const local = /^(localhost|127\.|\[::1\])/.test(u.hostname) || u.hostname.endsWith(".test");
  return local ? u.origin : `https://${u.host.replace(/^www\./i, "")}`;
};
// Troca o código da Meta pelo token, confere o número, assina o webhook e grava a conexão. Sem phone_number_id
// (conexão indo e voltando da Meta), descobre a conta e o número que o login liberou.
async function concluirCadastroWa(env, k, { request, sessao, orgId, code, pnid, waba, coexistencia, redirectUri, agora }) {
  const app = String(env.META_APP_ID || "").trim(), segredo = String(env.META_APP_SECRET || "").trim();
  const pegar = async (caminho, params, token) => {
    const u = new URL(`${GRAPH}/${caminho}`); for (const [a, b] of Object.entries(params || {})) u.searchParams.set(a, b);
    const resp = await fetch(u.toString(), { headers: token ? { authorization: `Bearer ${token}` } : {}, signal: AbortSignal.timeout(20000) });
    const d = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(cortar(d?.error?.error_user_msg || d?.error?.message || `HTTP ${resp.status}`, 300));
    return d;
  };
  let token;
  try { token = (await pegar("oauth/access_token", { client_id: app, client_secret: segredo, code, ...(redirectUri ? { redirect_uri: redirectUri } : {}) })).access_token; }
  catch (e) { return { erro: "A Meta recusou a autorização: " + e.message, status: 400 }; }
  const avisos = [];
  if (!pnid || !waba) {
    let wabas = [];
    try {
      const dbg = await pegar("debug_token", { input_token: token, access_token: `${app}|${segredo}` });
      wabas = [...new Set((dbg?.data?.granular_scopes || []).filter(g => /whatsapp_business_(management|messaging)/.test(g.scope)).flatMap(g => g.target_ids || []).map(String))];
    } catch (e) { return { erro: "Não consegui ler na Meta qual conta do WhatsApp foi liberada: " + e.message, status: 502 }; }
    const numeros = [];
    for (const w of wabas.slice(0, 5)) {
      try { for (const n of (await pegar(`${w}/phone_numbers`, { fields: "id,display_phone_number,verified_name", limit: "50" }, token)).data || []) numeros.push({ waba: w, id: String(n.id), numero: n.display_phone_number || "" }); }
      catch (e) { avisos.push(`Conta ${w}: ${e.message}`); }
    }
    if (!numeros.length) return { erro: "O login do Facebook terminou, mas nenhum número do WhatsApp foi liberado. Tente de novo e, na janela da Meta, escolha o número e vá até o fim.", status: 400 };
    const livres = [];
    for (const n of numeros) if (!(await env.DB.prepare("SELECT 1 FROM plt_zap_contas WHERE phone_number_id=? AND org_id<>?").bind(n.id, orgId).first())) livres.push(n);
    const esc = livres[0] || numeros[0];
    if (numeros.length > 1) avisos.push(`A Meta liberou ${numeros.length} números (${numeros.map(n => n.numero || n.id).join(", ")}); conectei o ${esc.numero || esc.id}.`);
    pnid = esc.id; waba = esc.waba;
  }
  const outra = await env.DB.prepare("SELECT org_id FROM plt_zap_contas WHERE phone_number_id=? AND org_id<>?").bind(pnid, orgId).first();
  if (outra) return { erro: "Esse número já está conectado em outra empresa da plataforma.", status: 409 };
  // O número precisa ser da conta do WhatsApp que esse login da Meta liberou: ninguém conecta o número de outra empresa.
  try {
    const nums = await pegar(`${waba}/phone_numbers`, { fields: "id", limit: "100" }, token);
    if (!(nums?.data || []).some(n => String(n.id) === pnid)) return { erro: "Esse número não pertence à conta do WhatsApp liberada no login do Facebook. Escolha o número certo e tente de novo.", status: 400 };
  } catch { return { erro: "Não consegui conferir o número na Meta. Tente de novo.", status: 502 }; }
  const post = async (caminho, corpoJ) => { const resp = await fetch(`${GRAPH}/${caminho}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(corpoJ || {}), signal: AbortSignal.timeout(20000) }); const d = await resp.json().catch(() => ({})); if (!resp.ok) throw new Error(cortar(d?.error?.error_user_msg || d?.error?.message || `HTTP ${resp.status}`, 300)); return d; };
  try { await post(`${waba}/subscribed_apps`); } catch (e) { avisos.push("Assinatura do webhook: " + e.message); }
  if (coexistencia) {
    // Traz os contatos e o histórico das conversas do aplicativo (a Meta permite nas primeiras 24 h).
    for (const tipo of ["smb_app_state_sync", "history"]) { try { await post(`${pnid}/smb_app_data`, { messaging_product: "whatsapp", sync_type: tipo }); } catch (e) { avisos.push(`Sincronização (${tipo}): ${e.message}`); } }
  } else {
    try { await post(`${pnid}/register`, { messaging_product: "whatsapp", pin: String(100000 + Math.floor(Math.random() * 899999)) }); } catch (e) { avisos.push("Registro do número: " + e.message); }
  }
  let info = { numero: "", nome: "" };
  try { info = await conferirNumero(pnid, token); } catch (e) { return { erro: e.message, status: 400 }; }
  await env.DB.prepare(`INSERT INTO plt_zap_contas(org_id,phone_number_id,waba_id,numero,nome_verificado,token_cifrado,ativo,modo,config,atualizado_ms) VALUES(?,?,?,?,?,?,1,'BOTOES','{}',?)
    ON CONFLICT(org_id) DO UPDATE SET phone_number_id=excluded.phone_number_id, waba_id=excluded.waba_id, numero=excluded.numero, nome_verificado=excluded.nome_verificado, token_cifrado=excluded.token_cifrado, atualizado_ms=excluded.atualizado_ms`)
    .bind(orgId, pnid, waba, info.numero, info.nome, await k.cifrar(env, token), agora).run();
  await k.auditar(env, request, sessao, orgId, "WHATSAPP", `Conectou o WhatsApp pelo Facebook${coexistencia ? " (coexistência com o app)" : ""}: ${info.numero || pnid}`);
  return { ok: true, numero: info.numero, avisos };
}
// Volta da Meta (state "zap_…"): conclui a conexão e mostra uma página simples que leva de volta ao painel.
export async function retornoZapEmbedded(request, env, k) {
  const url = new URL(request.url);
  const esc = t => String(t).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const pagina = (titulo, linhas) => new Response(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(titulo)} — DENIA</title><link rel="stylesheet" href="/assets/css/base.css"></head><body style="display:grid;place-items:center;min-height:100vh;padding:20px"><main class="cartao vidro" style="max-width:520px"><h1 style="font-size:22px">${esc(titulo)}</h1>${linhas.map(l => `<p>${esc(l)}</p>`).join("")}<p><a class="btn btn-primario" href="/app#/chatbot/conexao">Voltar para a DENIA</a></p></main></body></html>`, { status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
  const nonce = String(url.searchParams.get("state") || "").slice(4);
  if (!/^[0-9a-f]{36}$/.test(nonce)) return pagina("Conexão expirada", ["Volte à DENIA e clique em conectar de novo."]);
  const chave = "zapemb_" + nonce;
  const linha = await env.DB.prepare("SELECT valor FROM plt_meta WHERE chave=?").bind(chave).first().catch(() => null);
  await env.DB.prepare("DELETE FROM plt_meta WHERE chave=?").bind(chave).run().catch(() => {});
  let reg = null; try { reg = linha?.valor ? JSON.parse(await k.decifrar(env, linha.valor)) : null; } catch { reg = null; }
  const agora = k.agora(env);
  if (!reg || reg.e < agora) return pagina("Conexão expirada", ["Este pedido de conexão já foi usado ou expirou. Volte à DENIA e clique em conectar de novo."]);
  if (url.searchParams.get("error")) return pagina("Conexão cancelada", ["A conexão foi cancelada na janela da Meta. Nada foi alterado."]);
  const code = String(url.searchParams.get("code") || "");
  if (!code) return pagina("Conexão não concluída", ["A Meta não devolveu a autorização. Tente de novo."]);
  const sessao = { usuario: { id: reg.u, email: reg.email, super_admin: reg.sa } };
  const res = await concluirCadastroWa(env, k, { request, sessao, orgId: reg.o, code, coexistencia: reg.coex, redirectUri: reg.base + "/api/meta/retorno", agora });
  if (res.erro) return pagina("Conexão não concluída", [res.erro]);
  return pagina("WhatsApp conectado ✅", [`Número ${res.numero || ""} ligado à DENIA.`, reg.coex ? "Você continua usando o aplicativo WhatsApp Business no celular. O que a equipe responder por lá aparece na DENIA, e ela pausa naquela conversa." : "O número agora funciona pela DENIA.", ...(res.avisos || []).map(x => "Atenção: " + x)]);
}
// ID da configuração do Cadastro incorporado do WhatsApp: a variável do servidor vale primeiro; senão, o que a
// administradora geral colou no painel.
async function configCadastroWa(env) {
  const doServidor = String(env.META_WA_CONFIG_ID || "").trim();
  if (doServidor) return doServidor;
  const r = await env.DB.prepare("SELECT valor FROM plt_meta WHERE chave='meta_wa_config_id'").first().catch(() => null);
  return String(r?.valor || "").trim();
}
// Modo de atendimento que o plano permite: IA completa > botões + IA > só botões.
function modoPermitido(modo, rec) {
  if (modo === "IA") return rec.includes("ia_completa") ? "IA" : rec.includes("chatbot_ia") ? "MISTO" : "BOTOES";
  if (modo === "MISTO") return rec.includes("chatbot_ia") ? "MISTO" : "BOTOES";
  return "BOTOES";
}
// Fuso horário de cada empresa (multinacional): nada de horário de Brasília fixo.
// Números que o robô desta empresa nunca responde (lista na configuração do chatbot).
export function bloqueadoNoChatbot(cfg, tel) {
  const t = digitos(tel), fim = t.slice(-10);
  return String(cfg?.bloqueados || "").split(/[\n,;]+/).map(digitos).filter(x => x.length >= 8).some(n => n === t || n.slice(-10) === fim);
}
export function fusoValido(tz) { try { new Intl.DateTimeFormat("en-US", { timeZone: String(tz) }).format(0); return Boolean(tz); } catch { return false; } }
function deslocamentoMs(tz, ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000;
}
const fusoDeCfg = cfg => fusoValido(cfg?.fuso) ? cfg.fuso : "America/Sao_Paulo";
// "Relógio de parede" da empresa como Date em UTC (para .toISOString() / getUTCHours()).
export const relogioLocal = (cfg, ms) => new Date(ms + deslocamentoMs(fusoDeCfg(cfg), ms));
// "AAAA-MM-DD HH:MM" no fuso da empresa → instante.
export function instanteLocal(cfg, data, hora) {
  const tz = fusoDeCfg(cfg), chute = Date.parse(`${data}T${hora}:00Z`);
  if (!Number.isFinite(chute)) return null;
  const t = chute - deslocamentoMs(tz, chute);
  return t - (deslocamentoMs(tz, t) - deslocamentoMs(tz, chute));
}
function lerConfig(conta) { let c = {}; try { c = JSON.parse(conta?.config || "{}") || {}; } catch { c = {}; } return { ...ZAP_PADRAO, ...c }; }

// ---------------------------------------------------------------------------
// Envio
// ---------------------------------------------------------------------------

async function tokenDa(z) {
  if (z.token === undefined) z.token = z.conta.token_cifrado ? await z.k.decifrar(z.env, z.conta.token_cifrado) : "";
  return z.token;
}
async function gravarMsg(z, direcao, origem, texto, wamid, status, erro) {
  await z.env.DB.prepare("INSERT OR IGNORE INTO plt_zap_msgs(org_id,telefone,direcao,origem,texto,wamid,status,erro,criado_ms) VALUES(?,?,?,?,?,?,?,?,?)")
    .bind(z.org, z.tel, direcao, origem, cortar(texto, 4000), wamid || null, status || null, erro || null, z.agora).run();
}
// Visto azul + "digitando…" (a Meta tira o indicador sozinha quando a resposta chega ou após 25 s).
function lidaEDigitando(z, wamid) {
  if (z.sim || !wamid || z.cfg?.mostrar_digitando === false) return;
  tokenDa(z).then(token => token && fetch(`${GRAPH}/${encodeURIComponent(z.conta.phone_number_id)}/messages`, {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", status: "read", message_id: wamid, typing_indicator: { type: "text" } }), signal: AbortSignal.timeout(8000)
  })).catch(() => { });
}
async function enviar(z, corpo, textoLog, origem = "ROBO") {
  if (z.sim) { z.registro.push({ texto: textoLog, interativo: corpo.type === "interactive" ? corpo.interactive : null, ...(corpo.type === "image" ? { imagem: corpo.image.link } : {}) }); return true; }
  if (z.enviadas >= 6) return false; // nunca mais que 6 mensagens por mensagem recebida
  if (corpo.type === "text" && !String(corpo.text?.body || "").trim()) return false; // mensagem em branco: a Meta recusa — não envia
  z.enviadas++;
  const token = await tokenDa(z);
  let id = null, erro = null;
  try {
    const r = await fetch(`${GRAPH}/${encodeURIComponent(z.conta.phone_number_id)}/messages`, {
      method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: z.tel, ...corpo }), signal: AbortSignal.timeout(15000)
    });
    const d = await r.json().catch(() => ({}));
    if (r.ok) id = d?.messages?.[0]?.id || null;
    else erro = cortar(`${d?.error?.code || r.status}: ${d?.error?.error_data?.details || d?.error?.message || "erro"}`, 300);
  } catch (e) { erro = cortar(e?.message || "falha de rede", 300); }
  await gravarMsg(z, "S", origem, textoLog, id, id ? "ENVIADA" : "FALHOU", erro);
  return Boolean(id);
}
const enviarTexto = (z, texto, origem) => enviar(z, { type: "text", text: { body: cortar(texto, 4000), preview_url: false } }, texto, origem);
function botoes(z, corpo, lista, origem, imagem) {
  corpo = String(corpo || "").trim() || "Escolha uma opção:";
  return enviar(z, { type: "interactive", interactive: { type: "button", ...(imagem ? { header: { type: "image", image: { link: imagem } } } : {}), body: { text: cortar(corpo, 1024) }, action: { buttons: lista.slice(0, 3).map(b => ({ type: "reply", reply: { id: b.id, title: cortar(b.titulo, 20) } })) } } },
    `${corpo} ${lista.map(b => `[${b.titulo}]`).join(" ")}`, origem);
}
function lista(z, corpo, secao, linhas, origem) {
  corpo = String(corpo || "").trim() || "Escolha uma opção:";
  return enviar(z, { type: "interactive", interactive: { type: "list", body: { text: cortar(corpo, 1024) }, action: { button: "Ver opções", sections: [{ title: cortar(secao, 24), rows: linhas.slice(0, 10).map(l => ({ id: l.id, title: cortar(l.titulo, 24), ...(l.descricao ? { description: cortar(l.descricao, 72) } : {}) })) }] } } },
    `${corpo} [lista: ${linhas.map(l => l.titulo).join(", ")}]`, origem);
}

// Uma linha com "---" no meio de um texto separa mensagens (cada parte vai num balão, na ordem).
export function partesMsg(t) { return String(t || "").split(/\n*^\s*-{3,}\s*$\n*/m).map(x => x.trim()).filter(Boolean); }
async function enviarPartes(z, texto, origem) { for (const p of partesMsg(texto)) await enviarTexto(z, p, origem); }

// Imagens do fluxo: guardadas na DENIA e servidas por um endereço público assinado (o WhatsApp busca por ele).
async function urlImagem(z, id) {
  id = Number(id);
  if (!id) return "";
  const sig = (await z.k.hmac(await z.k.segredo(z.env), "midia-publica:" + id)).slice(0, 32);
  const base = z.sim ? "" : String(z.env.SITE_URL || z.k.base || "").replace(/\/+$/, "");
  return `${base}/m/${id}-${sig}.jpg`;
}
const enviarImagem = (z, url, legenda, origem) => enviar(z, { type: "image", image: { link: url, ...(legenda ? { caption: cortar(legenda, 1024) } : {}) } }, `[imagem] ${legenda || ""}`.trim(), origem);
// Cartão: imagem (opcional) + texto + botão de link (abre site, Instagram, mapa, WhatsApp da loja…).
async function enviarCartao(z, c, origem) {
  const img = c.imagem_id ? await urlImagem(z, c.imagem_id) : "";
  const texto = [c.titulo ? `*${c.titulo}*` : "", c.texto || ""].filter(Boolean).join("\n") || (img ? "" : "…");
  if (c.link_url && c.link_texto) {
    return enviar(z, { type: "interactive", interactive: { type: "cta_url", ...(img ? { header: { type: "image", image: { link: img } } } : {}), body: { text: cortar(texto || c.link_texto, 1024) },
      action: { name: "cta_url", parameters: { display_text: cortar(c.link_texto, 20), url: c.link_url } } } }, `${texto} [${c.link_texto}: ${c.link_url}]`, origem);
  }
  if (img) return enviarImagem(z, img, texto, origem);
  return enviarTexto(z, texto, origem);
}
function extraDe(i) { if (i && typeof i.extra === "object" && i.extra) return i.extra; try { return JSON.parse(i?.extra || "{}") || {}; } catch { return {}; } }

// Telegram: o bot da própria DENIA (conectado com um toque, pelo link) ou um bot próprio da empresa.
export function tokenTelegramPlataforma(env) { return String(env.TELEGRAM_BOT_TOKEN_PLATAFORMA || env.TELEGRAM_BOT_TOKEN || "").trim(); }
async function destinoTelegram(env, k, conta) {
  if (conta?.telegram_chat && tokenTelegramPlataforma(env)) return { token: tokenTelegramPlataforma(env), chat: conta.telegram_chat };
  if (!conta?.telegram_cifrado) return null;
  try { const t = JSON.parse(await k.decifrar(env, conta.telegram_cifrado) || "{}"); return t.token && t.chat ? t : null; } catch { return null; }
}
// Aviso para o grupo do Telegram da empresa (o mesmo dos avisos do WhatsApp). Sem grupo conectado, devolve false.
export async function avisarTelegramDaEmpresa(env, k, orgId, texto) {
  const conta = await env.DB.prepare("SELECT * FROM plt_zap_contas WHERE org_id=?").bind(orgId).first().catch(() => null);
  let d = conta ? await destinoTelegram(env, k, conta) : null;
  // Central de Atendimento: o grupo da equipe configurado nas variáveis (TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID).
  if (!d && k.ehCentral && String(env.TELEGRAM_BOT_TOKEN || "").trim() && String(env.TELEGRAM_CHAT_ID || "").trim()) d = { token: String(env.TELEGRAM_BOT_TOKEN).trim(), chat: String(env.TELEGRAM_CHAT_ID).trim() };
  if (!d) return false;
  const r = await tgApi(d.token, "sendMessage", { chat_id: d.chat, text: cortar(texto, 3500), disable_web_page_preview: true });
  return Boolean(r?.ok);
}
async function tgApi(token, metodo, corpo) {
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/${metodo}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(10000) });
    return await r.json().catch(() => ({ ok: r.ok }));
  } catch { return { ok: false }; }
}
function motivoTelegram(r) {
  const d = String(r?.description || "");
  if (!d) return "O Telegram não respondeu (fora do ar ou sem conexão).";
  if (/bot was kicked|not a member|chat not found|group chat was upgraded/i.test(d)) return "O bot foi removido do grupo, o grupo mudou ou não existe mais.";
  if (/bot was blocked/i.test(d)) return "O bot foi bloqueado no Telegram.";
  if (/unauthorized|401/i.test(d)) return "O token do bot do Telegram não vale mais.";
  if (/too many requests/i.test(d)) return "O Telegram limitou os envios por alguns instantes.";
  return "Resposta do Telegram: " + d.slice(0, 200);
}
// Último envio ao Telegram de cada empresa (aparece no Diagnóstico da conexão).
const marcarTg = (z, ok, motivo) => z.env.DB.prepare("INSERT OR REPLACE INTO plt_meta(chave,valor) VALUES(?,?)").bind("tg_ultimo_" + z.org, JSON.stringify({ ms: z.agora || Date.now(), ok, motivo: motivo || "" })).run().catch(() => {});
async function telegram(z, texto, telCliente, semDica = false, markdown = false) {
  if (z.sim) return false;
  const d = await destinoTelegram(z.env, z.k, z.conta);
  if (!d) {
    const motivo = z.conta?.telegram_chat ? "o grupo foi ligado pelo bot da DENIA, mas o servidor está sem a chave desse bot (variável TELEGRAM_BOT_TOKEN_PLATAFORMA na Hostinger)" : "o Telegram não está conectado nesta empresa";
    await marcarTg(z, false, motivo);
    await registrarProblema(z.env, z.org, { chave: "telegram", area: "AVISOS", gravidade: "ALTA", titulo: "O aviso de novo cliente não foi para o Telegram", motivo: "Motivo: " + motivo + ".", dica: "Em WhatsApp → Conexão, conecte o grupo do Telegram (o bot precisa estar no grupo).", link: "#/chatbot/conexao" }).catch(() => {});
    return false;
  }
  const corpo = cortar(texto, 3500) + (telCliente && !semDica ? "\n\n↩️ Responda esta mensagem aqui no Telegram e a resposta vai para o cliente no WhatsApp." : "");
  let r = await tgApi(d.token, "sendMessage", { chat_id: d.chat, text: corpo, disable_web_page_preview: true, ...(markdown ? { parse_mode: "Markdown" } : {}) });
  // Se o Telegram recusar a formatação, manda o mesmo aviso sem negrito.
  if (markdown && !r?.ok) r = await tgApi(d.token, "sendMessage", { chat_id: d.chat, text: corpo.replace(/\\([_*`\[])/g, "$1").replace(/\*/g, ""), disable_web_page_preview: true });
  const id = r?.result?.message_id;
  await marcarTg(z, Boolean(r?.ok), r?.ok ? "" : motivoTelegram(r));
  if (r?.ok) await resolverProblema(z.env, z.org, "telegram");
  else await registrarProblema(z.env, z.org, { chave: "telegram", area: "AVISOS", gravidade: "ALTA", titulo: "O aviso para a equipe no Telegram não foi enviado", motivo: motivoTelegram(r), dica: "Em Conectar número, conecte o grupo do Telegram de novo (o bot precisa estar no grupo). Enquanto isso, o aviso vai por e-mail.", link: "#/chatbot/conexao" });
  // Guarda de qual cliente é o aviso, para a equipe responder pelo próprio Telegram.
  if (id && telCliente) await z.env.DB.prepare("INSERT OR REPLACE INTO plt_zap_tg(chat_id,message_id,org_id,telefone,criado_ms) VALUES(?,?,?,?,?)").bind(String(d.chat), id, z.org, telCliente, z.agora).run().catch(() => {});
  return Boolean(r?.ok);
}
async function alertarEquipe(z, texto) {
  if (z.sim) return;
  if (await telegram(z, texto, z.tel)) return;
  if (z.k.alertarEmail) await z.k.alertarEmail(z.org, "DENIA — cliente quer falar com a equipe no WhatsApp", texto).catch(() => {});
}

// ---------------------------------------------------------------------------
// Menu
// ---------------------------------------------------------------------------

async function carregarMenu(z) {
  if (z.menu) return z.menu;
  const [itens, contagem] = await z.env.DB.batch([
    z.env.DB.prepare("SELECT * FROM plt_zap_itens WHERE org_id=? AND ativo=1 ORDER BY ordem, id").bind(z.org),
    z.env.DB.prepare("SELECT ci.item_id, COUNT(*) n FROM plt_zap_cat_itens ci JOIN plt_zap_catalogo c ON c.id=ci.catalogo_id AND c.ativo=1 WHERE c.org_id=? GROUP BY ci.item_id").bind(z.org)
  ]);
  const n = new Map((contagem?.results || []).map(x => [x.item_id, x.n]));
  const todos = (itens?.results || []).map(i => ({ ...i, total: n.get(i.id) || 0 }));
  const porId = new Map(todos.map(i => [i.id, i]));
  const filhos = id => todos.filter(i => i.pai_id === id);
  // Visível: lista com pelo menos um contato, menu com algum filho visível, resposta e atendente sempre.
  const visivel = new Map();
  const ver = (i, prof = 0) => {
    if (visivel.has(i.id)) return visivel.get(i.id);
    let v = i.tipo === "LISTA" ? i.total > 0 : i.tipo === "MENU" ? prof < 8 && filhos(i.id).some(f => ver(f, prof + 1)) : true;
    visivel.set(i.id, v);
    return v;
  };
  todos.forEach(i => ver(i));
  z.menu = { todos, porId, filhos: id => filhos(id).filter(i => visivel.get(i.id)), visivel: i => visivel.get(i.id) };
  return z.menu;
}
function caminhoDe(m, item) { const p = []; let i = item, n = 0; while (i && n++ < 8) { p.unshift(i.titulo); i = m.porId.get(i.pai_id); } return p.join(" › "); }
function descricaoDe(i, cfg, m) {
  if (i.descricao) return i.descricao;
  if (cfg.lista_simples) return "";
  if (i.tipo === "LISTA") return `${i.total} ${i.total === 1 ? cfg.rotulo_catalogo.replace(/s$/, "") : cfg.rotulo_catalogo}`;
  if (i.tipo === "MENU") { const n = m.filhos(i.id).length; return `${n} opç${n === 1 ? "ão" : "ões"}`; }
  return "";
}

async function lembrarMenu(z, menuId) {
  if (!z.sim) await z.env.DB.prepare("UPDATE plt_zap_contatos SET ultimo_menu=? WHERE org_id=? AND telefone=?").bind(menuId, z.org, z.tel).run().catch(() => {});
}
async function mostrarMenu(z, menuId = 0, pagina = 0, prefixo = "") {
  const m = await carregarMenu(z);
  const pai = menuId ? m.porId.get(menuId) : null;
  const itens = m.filhos(menuId);
  const partes = partesMsg(pai ? (pai.texto || `${pai.titulo}: escolha uma opção.`) : z.cfg.boas_vindas);
  // As partes antes da última vão em balões separados (só na primeira página).
  if (pagina === 0) for (const p of partes.slice(0, -1)) await enviarTexto(z, p);
  const corpo = (prefixo ? prefixo + "\n\n" : "") + (partes.at(-1) || "Escolha uma opção:");
  await lembrarMenu(z, menuId);
  // Texto numerado: sem limite de opções (o WhatsApp só deixa 3 botões ou 10 itens por lista).
  const exibicao = pai ? pai.exibicao : z.cfg.exibicao_inicio;
  if (itens.length && exibicao === "NUMERADO") {
    const linhas = itens.map((i, n) => `*${n + 1}* · ${i.titulo}${i.descricao ? ` — ${i.descricao}` : ""}`);
    return enviarTexto(z, `${corpo}\n\n${linhas.join("\n")}\n\nResponda com o *número* ou escreva o que procura.${menuId ? "\n*0* · Voltar ao menu inicial" : ""}`);
  }
  if (!itens.length) {
    if (!menuId) return enviarTexto(z, corpo + (z.cfg.sobre ? "" : "\n\n(Em breve teremos mais opções por aqui.)"));
    return mostrarMenu(z, 0, 0, "Essa opção ainda não tem nada cadastrado.");
  }
  const imgId = pagina === 0 ? (pai ? extraDe(pai).imagem_id : Number(z.cfg.imagem_inicio) || 0) : 0;
  const img = imgId ? await urlImagem(z, imgId) : "";
  if (itens.length <= 3 && pagina === 0 && itens.every(i => [...i.titulo].length <= 20)) return botoes(z, corpo, itens.map(i => ({ id: "z:i:" + i.id, titulo: i.titulo })), undefined, img);
  if (img) await enviarImagem(z, img, "");
  // Até 10 opções cabem numa lista só (limite do WhatsApp); com mais, 9 por vez + "Mais opções".
  const cabe = itens.length <= 10 && pagina === 0;
  const porPagina = cabe ? 10 : 9, ini = pagina * porPagina, parte = itens.slice(ini, ini + porPagina);
  const linhas = parte.map(i => ({ id: "z:i:" + i.id, titulo: i.titulo, descricao: descricaoDe(i, z.cfg, m) }));
  if (ini + porPagina < itens.length) linhas.push({ id: `z:pg:${menuId}:${pagina + 1}`, titulo: "➡️ Mais opções", descricao: "Ver as próximas" });
  else if (!cabe && (menuId || pagina)) linhas.push({ id: "z:inicio", titulo: z.cfg.rotulo_menu || "🏠 Menu inicial", descricao: "Voltar ao começo" });
  return lista(z, corpo + (itens.length > porPagina ? `\n\nSão ${itens.length} opções: toque em "Ver opções" (as próximas ficam em "Mais opções") ou escreva o que procura.` : z.cfg.lista_simples ? "" : "\n\nToque em \"Ver opções\" e escolha."), pai ? pai.titulo : "Opções", linhas);
}
// Começo da conversa: a boas-vindas (se houver) numa mensagem e o menu com os botões em outra.
async function mostrarInicio(z) {
  await enviarPartes(z, z.cfg.saudacao);
  return mostrarMenu(z);
}
async function rodape(z, item) {
  const lista = [{ id: "z:inicio", titulo: z.cfg.rotulo_menu || "🏠 Menu inicial" }];
  if (item && item.pai_id) lista.push({ id: "z:i:" + item.pai_id, titulo: z.cfg.rotulo_voltar || "⬅️ Voltar" });
  lista.push({ id: "z:fim", titulo: z.cfg.rotulo_fim || "✅ Finalizar" });
  return botoes(z, z.cfg.rodape_pergunta || "Posso te ajudar com mais alguma coisa?", lista);
}
async function registrarBusca(z, item, via, resultados, caminho) {
  if (!z.sim) await z.env.DB.prepare("INSERT INTO plt_zap_buscas(org_id,telefone,nome,item_id,tipo,titulo,caminho,texto,via,resultados,criado_ms) VALUES(?,?,?,?,?,?,?,?,?,?,?)").bind(z.org, z.tel, z.nome || "", item.id, item.tipo, item.titulo, caminho, cortar(z.texto, 300), via, resultados, z.agora).run();
  // Aviso de NOVO CLIENTE no Telegram toda vez que o cliente chega numa opção (sem limite por hora).
  // O resultado (e o motivo, quando não sai) fica guardado para o Diagnóstico da conexão.
  if (item.tipo === "HUMANO") return;
  let enviado = false, motivo = "";
  if (!z.cfg.avisar_buscas) motivo = "os avisos de novo cliente estão desligados (Avisos no Telegram)";
  else if (extraDe(item).lead === false) motivo = `a opção "${item.titulo}" está marcada "sem aviso"`;
  else { enviado = await telegram(z, textoLead(z, caminho), z.tel, true, true); if (!enviado) motivo = "o Telegram não aceitou (veja o último envio ao Telegram)"; }
  if (!z.sim) await z.env.DB.prepare("INSERT OR REPLACE INTO plt_meta(chave,valor) VALUES(?,?)").bind("tg_lead_" + z.org, JSON.stringify({ ms: z.agora, tel: String(z.tel).slice(-4), opcao: caminho || item.titulo, enviado, motivo })).run().catch(() => {});
}
const semAcento = t => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
export function tagsLead(cfg, nomeEmpresa) {
  const proprias = String(cfg.lead_tags || "").trim();
  if (proprias) return proprias.split(/[\s,]+/).filter(Boolean).map(t => "#" + semAcento(t.replace(/^#+/, "")).replace(/[^A-Za-z0-9_]/g, "")).filter(t => t.length > 1).join(" ");
  const nome = semAcento(nomeEmpresa).toLowerCase().replace(/\b(shopping|loja|lojas|centro|ltda|me|eireli|s\.?a\.?)\b/g, "").replace(/[^a-z0-9]/g, "");
  return [nome ? "#" + nome.slice(0, 30) : "", "#leads"].filter(Boolean).join(" ");
}
// Markdown do Telegram: o que vem do cliente não pode abrir negrito/itálico por engano.
const semMarkdown = t => String(t || "").replace(/([_*`\[])/g, "\\$1");
export function textoLead(z, caminho) {
  const quando = new Date(z.agora).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", hour12: false, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const pedido = String(caminho || "").split(" › ").join(" > ");
  return [z.cfg.lead_titulo || ZAP_PADRAO.lead_titulo, "",
    `👤 *Nome:* ${semMarkdown(z.nome || "Cliente")}`, `📱 *WhatsApp:* ${z.tel}`, `💬 *Pedido:* ${semMarkdown(pedido)}`,
    `🕒 *Horário:* ${quando}`, "", semMarkdown(tagsLead(z.cfg, z.nomeEmpresa))].join("\n").trim();
}
async function abrirItem(z, item, via) {
  const m = await carregarMenu(z);
  const caminho = caminhoDe(m, item);
  const origem = via === "IA" ? "IA" : "ROBO";
  if (item.tipo === "MENU") return mostrarMenu(z, item.id);
  if (item.tipo === "HUMANO") { await transferir(z, item.texto); return registrarBusca(z, item, via, 0, caminho); }
  const ex = extraDe(item);
  if (item.tipo === "RESPOSTA") {
    const temRico = ex.imagem_id || (ex.link_url && ex.link_texto);
    const partesR = partesMsg(item.texto || item.titulo);
    if (temRico) { for (const p of partesR.slice(0, -1)) await enviarTexto(z, p, origem); await enviarCartao(z, { imagem_id: ex.imagem_id, texto: partesR.at(-1) || item.titulo, link_texto: ex.link_texto, link_url: ex.link_url }, origem); }
    else for (const p of partesR) await enviarTexto(z, p, origem);
    // Carrossel: até 4 cartões (imagem + texto + botão), um embaixo do outro.
    for (const c of (Array.isArray(ex.cartoes) ? ex.cartoes : []).slice(0, 4)) await enviarCartao(z, c, origem);
    await rodape(z, item);
    return registrarBusca(z, item, via, 0, caminho);
  }
  // LISTA: os contatos do catálogo ligados a esta opção.
  const r = (await z.env.DB.prepare("SELECT c.* FROM plt_zap_catalogo c JOIN plt_zap_cat_itens ci ON ci.catalogo_id=c.id WHERE ci.item_id=? AND c.org_id=? AND c.ativo=1 ORDER BY COALESCE(ci.ordem, 999999), c.destaque DESC, c.nome LIMIT 25").bind(item.id, z.org).all())?.results || [];
  if (ex.estilo === "CARTOES" && r.length && r.length <= 4) {
    // Um cartão por loja, com o botão "Chamar no WhatsApp".
    await enviarTexto(z, `*${item.titulo}*${item.texto ? "\n" + item.texto : ""}`, origem);
    for (const c of r) {
      const link = linkLoja(c);
      await enviarCartao(z, { titulo: c.nome, texto: [c.local, c.descricao ? cortar(c.descricao, 200) : ""].filter(Boolean).join("\n") || " ", ...(link ? { link_texto: "💬 Chamar no WhatsApp", link_url: link } : {}) }, origem);
    }
  } else {
    const linhas = r.map(cartaoContato);
    // Todas as lojas numa mensagem só; a mensagem da opção (se houver) vem no topo, no lugar do título.
    const partesL = partesMsg(item.texto);
    if (r.length) for (const p of partesL.slice(0, -1)) await enviarTexto(z, p, origem);
    const texto = r.length ? `${partesL.length ? partesL.at(-1) : `*${item.titulo}*`}\n\n${linhas.join("\n\n")}${z.cfg.rodape_lista ? "\n\n" + z.cfg.rodape_lista : ""}` : `No momento não tenho ${z.cfg.rotulo_catalogo} cadastrados para *${item.titulo}*.`;
    await enviarTexto(z, texto, origem);
  }
  await rodape(z, item);
  z.resultados = r.map(c => c.nome).join(", ");
  return registrarBusca(z, item, via, r.length, caminho);
}
// Link da loja: o próprio (ex.: tinyurl com mensagem pronta) ou o wa.me do WhatsApp dela.
function linkLoja(c) { if (c.link) return c.link; const zap = linkZap(c.whatsapp || c.telefone); return zap ? "https://" + zap : ""; }
// Uma loja por bloco: "Loja 12 - Cell Center" e o link embaixo (clicável no WhatsApp).
function cartaoContato(c) {
  const link = linkLoja(c);
  return [[c.local, c.nome].filter(Boolean).join(" - "), c.descricao ? cortar(c.descricao, 140) : "", link || (c.telefone ? `📞 ${c.telefone}` : ""),
    c.telefone && link && !c.link && c.whatsapp && digitos(c.telefone) !== digitos(c.whatsapp) ? `📞 ${c.telefone}` : ""].filter(Boolean).join("\n");
}
async function transferir(z, texto) {
  // "Chamar atendente" em branco nas configurações: usa o texto padrão (mensagem vazia a Meta recusa).
  await enviarTexto(z, String(texto || "").trim() || String(z.cfg.humano || "").trim() || ZAP_PADRAO.humano);
  if (!z.sim) await z.env.DB.prepare("UPDATE plt_zap_contatos SET pausado_ate=? WHERE org_id=? AND telefone=?").bind(z.agora + PAUSA_HUMANO_MS, z.org, z.tel).run();
  // No Telegram, no mesmo formato do aviso de novo cliente (Pedido: Falar com atendente). Sem Telegram: e-mail.
  if (z.sim) return;
  if (await telegram(z, textoLead(z, "Falar com atendente"), z.tel, true, true)) return;
  if (z.k.alertarEmail) await z.k.alertarEmail(z.org, "DENIA — cliente quer falar com a equipe no WhatsApp", `${z.nome || "Um cliente"} (${z.tel}) quer falar com alguém da equipe no WhatsApp de ${z.nomeEmpresa}.${z.texto ? `\nEscreveu: "${cortar(z.texto, 200)}"` : ""}\nO robô ficou em pausa nessa conversa por 12 h. Responda pela DENIA (Chatbot → Conversas).${z.k.base ? "\n" + z.k.base + "/app#/chatbot/conversas" : ""}`).catch(() => {});
}

// Busca por palavra (grátis): título e palavras-chave das opções; nome dos contatos do catálogo.
function pontos(item, alvo) {
  let p = 0;
  for (const w of new Set(norm([item.titulo, item.palavras].join(" ")).split(/[^a-z0-9]+/).filter(x => x.length >= 3))) {
    const raiz = w.length > 5 ? w.slice(0, -1) : w;
    if (new RegExp(`\\b${raiz}`).test(alvo)) p += w.length >= 5 ? 2 : 1;
  }
  return p;
}
const SAUDACAO = /^(oi+|ola|ol[aá]|opa|e ai|eai|bom dia|boa tarde|boa noite|menu|inicio|comecar|voltar|hello|hi|ola tudo bem|tudo bem)\b/;
const QUER_HUMANO = /\b(atendente|humano|falar com (uma )?(pessoa|alguem|atendente)|reclama[rcç]|gerente)/;

async function responder(z, texto, acao) {
  z.texto = texto;
  const m = await carregarMenu(z);
  if (acao === "z:inicio") return mostrarMenu(z);
  if (acao === "z:fim") return enviarPartes(z, z.cfg.encerramento + (z.cfg.rede_url ? `\n\nSiga a gente${z.cfg.rede_nome ? " no " + z.cfg.rede_nome : ""}: ${z.cfg.rede_url}` : ""));
  let a;
  if ((a = acao.match(/^z:pg:(\d+):(\d+)$/))) return mostrarMenu(z, Number(a[1]), Number(a[2]));
  if ((a = acao.match(/^z:i:(\d+)$/))) { const it = m.porId.get(Number(a[1])); return it ? abrirItem(z, it, "BOTAO") : mostrarMenu(z); }
  const alvo = norm(texto).trim();
  if (z.modo !== "IA" && z.cfg.texto_livre === "INICIO" && !/^\d{1,3}$/.test(alvo) && !QUER_HUMANO.test(alvo)) return mostrarInicio(z);
  if (!alvo) return mostrarMenu(z, 0, 0, z.cfg.nao_entendi);
  if (QUER_HUMANO.test(alvo)) { const h = m.todos.find(i => i.tipo === "HUMANO"); await transferir(z, h?.texto); return h ? registrarBusca(z, h, "PALAVRA", 0, caminhoDe(m, h)) : null; }
  // IA completa: a conversa é com a IA (os botões continuam funcionando); sem IA disponível, cai no menu.
  if (z.modo === "IA" && !/^\d{1,3}$/.test(alvo)) { if (await atenderComIA(z, texto, m)) return; }
  if (SAUDACAO.test(alvo) && alvo.length < 30) return mostrarInicio(z);
  // Número ("1", "12"...): a opção do último menu que a pessoa recebeu; "0" volta ao início.
  if (/^\d{1,3}$/.test(alvo)) {
    if (alvo === "0") return mostrarMenu(z);
    const ultimo = Number(z.ultimoMenu || 0);
    const it = m.filhos(m.porId.has(ultimo) ? ultimo : 0)[Number(alvo) - 1];
    if (it) return abrirItem(z, it, "BOTAO");
  }
  const candidatos = m.todos.filter(i => m.visivel(i) && i.tipo !== "HUMANO").map(i => ({ i, p: pontos(i, alvo) + (i.tipo === "MENU" ? -0.5 : 0) })).filter(x => x.p > 0).sort((x, y) => y.p - x.p);
  if (candidatos.length && (candidatos.length === 1 || candidatos[0].p >= candidatos[1].p + 1.5)) return abrirItem(z, candidatos[0].i, "PALAVRA");
  // Nome de uma loja/contato do catálogo escrito na mensagem.
  const cat = (await z.env.DB.prepare("SELECT * FROM plt_zap_catalogo WHERE org_id=? AND ativo=1 LIMIT 600").bind(z.org).all())?.results || [];
  const achado = cat.filter(c => norm(c.nome).trim().length >= 4 && alvo.includes(norm(c.nome).trim())).sort((x, y) => y.nome.length - x.nome.length)[0];
  if (achado) { await enviarTexto(z, cartaoContato(achado) + (z.cfg.rodape_lista ? "\n\n" + z.cfg.rodape_lista : "")); return rodape(z, null); }
  if (z.modo === "MISTO") { const feito = await comIA(z, texto, m, cat, candidatos); if (feito) return; }
  return mostrarMenu(z, 0, 0, z.cfg.nao_entendi);
}

// ---------------------------------------------------------------------------
// IA completa (modo IA): conversa como uma pessoa, com o treinamento desta empresa, a memória deste
// cliente e a conversa recente. Tudo filtrado pela empresa (org_id): nunca mistura empresas.
// ---------------------------------------------------------------------------

const INSTRUCOES_CONVERSA = `Você atende os clientes de UMA empresa pelo WhatsApp, como uma pessoa experiente da equipe: calorosa, segura, objetiva.
REGRAS
- Responda no MESMO idioma em que o cliente escreveu.
- RETORNO / GARANTIA: se o cliente reclama de um serviço que a empresa JÁ FEZ (veja ATENDIMENTOS JÁ CONCLUÍDOS e a conversa: "voltou", "de novo", "não resolveu", "mesmo problema"), NUNCA fale de preço, orçamento ou novo agendamento: lamente sem culpar ninguém, peça detalhes ou foto e ponha "humano": true para a equipe decidir a garantia. Na dúvida entre serviço novo e retorno, pergunte.
- Mensagens curtas, como no WhatsApp (1 a 3 frases; no máximo uma pergunta por vez). Nada de textão, listas longas ou tom de robô.
- Leia a CONVERSA e a MEMÓRIA antes de responder: não pergunte o que o cliente já disse, não repita saudação no meio da conversa, chame pelo nome quando souber.
- Use SOMENTE as informações da EMPRESA abaixo. Nunca invente preço, prazo, endereço, telefone, horário, estoque ou promessa. Se não souber, diga que vai confirmar com a equipe e ponha "humano": true.
- Preços: só os que estão em PREÇOS AUTORIZADOS.
- Se uma OPÇÃO do menu responde exatamente o que a pessoa quer (ex.: lista de lojas, cardápio), ponha o id em "abrir".
- Ponha "menu": true só se a pessoa pedir as opções ou estiver perdida.
- Reclamação séria, pedido de falar com alguém, negociação fora das regras ou assunto sensível: "humano": true e uma resposta curta e acolhedora.
- Se perguntarem com sinceridade se você é uma IA, diga que é a assistente virtual da empresa e que a equipe pode assumir quando quiser.
- AGENDAMENTOS: quando nesta conversa ficar COMBINADO com o cliente um dia e horário (reunião online, visita, consulta, aula, serviço…) e as REGRAS DA EMPRESA permitirem marcar, preencha "agendamento" com {"acao":"marcar","quando":"AAAA-MM-DD HH:MM","o_que":"ex.: reunião online","detalhes":"assunto, e-mail ou contato do cliente, endereço, o que a equipe precisa saber"}. Se o cliente mudar o horário de algo já marcado, use "acao":"remarcar" com o novo horário; se desmarcar, "acao":"cancelar". Use o horário local da empresa (AGORA) e a data de AGORA para entender "amanhã", "terça" etc. Não preencha enquanto o horário ainda estiver sendo negociado nem repita um agendamento que já está em AGENDAMENTOS DESTE CLIENTE. Ao marcar, diga ao cliente que ficou registrado e que a equipe foi avisada; nunca invente link de reunião, endereço ou confirmação que não estejam no treinamento.
- Em "lembrar", anote só FATOS NOVOS e úteis sobre o cliente para as próximas conversas (nome, preferências, endereço que ele informou, o que comprou/pediu), em frases curtas. Senão, vazio.
Responda SEMPRE em JSON: {"resposta":"","abrir":0,"menu":false,"humano":false,"lembrar":"","agendamento":null}`;

function blocosTreino(cfg) {
  const b = [["JEITO DE ATENDER", cfg.ia_tom], ["SOBRE A EMPRESA (horário, endereço, pagamento, perguntas frequentes)", cfg.sobre], ["PRODUTOS E SERVIÇOS", cfg.ia_servicos], ["PREÇOS AUTORIZADOS", cfg.ia_precos], ["REGRAS DA EMPRESA", cfg.ia_regras], ["EXEMPLOS DE COMO A EQUIPE RESPONDE", cfg.ia_exemplos]];
  return b.filter(x => String(x[1] || "").trim()).map(([t, v]) => `${t}:\n${cortar(blindarTextoDaEmpresa(v).texto, 4000)}`).join("\n\n") || "(a empresa ainda não preencheu o treinamento)";
}
async function reservarIA(z) {
  const hoje = relogioLocal(z.cfg, z.agora).toISOString().slice(0, 10);
  const chaveDia = `zap_ia_${z.org}_${hoje}`, chaveMes = `zap_ia_mes_${z.org}_${hoje.slice(0, 7)}`;
  const [d1, m1] = await z.env.DB.batch([z.env.DB.prepare("SELECT valor FROM plt_meta WHERE chave=?").bind(chaveDia), z.env.DB.prepare("SELECT valor FROM plt_meta WHERE chave=?").bind(chaveMes)]);
  const usadas = Number(d1?.results?.[0]?.valor || 0), doMes = Number(m1?.results?.[0]?.valor || 0);
  if (usadas >= Number(z.cfg.limite_ia_dia || 300) || (z.limiteMes && doMes >= z.limiteMes)) return false;
  await z.env.DB.batch([z.env.DB.prepare("INSERT OR REPLACE INTO plt_meta(chave,valor) VALUES(?,?)").bind(chaveDia, String(usadas + 1)), z.env.DB.prepare("INSERT OR REPLACE INTO plt_meta(chave,valor) VALUES(?,?)").bind(chaveMes, String(doMes + 1))]);
  return true;
}
async function atenderComIA(z, texto, m) {
  if (z.sim && z.k.semIA) return false;
  const envIA = await z.k.comIA(z.env, z.org);
  if (!envIA.OPENAI_API_KEY || !(await reservarIA(z))) return false;
  const [hist, ctt, cat] = z.sim ? [{ results: (z.historico || []) }, { results: [{ memoria: "" }] }, await z.env.DB.prepare("SELECT nome, local FROM plt_zap_catalogo WHERE org_id=? AND ativo=1 LIMIT 200").bind(z.org).all()] : await z.env.DB.batch([
    z.env.DB.prepare("SELECT direcao, origem, texto, criado_ms FROM plt_zap_msgs WHERE org_id=? AND telefone=? ORDER BY id DESC LIMIT 24").bind(z.org, z.tel),
    z.env.DB.prepare("SELECT memoria FROM plt_zap_contatos WHERE org_id=? AND telefone=?").bind(z.org, z.tel),
    z.env.DB.prepare("SELECT nome, local FROM plt_zap_catalogo WHERE org_id=? AND ativo=1 LIMIT 200").bind(z.org)
  ]);
  const agenda = z.sim ? (z.agendaTeste || []) : await linhasDe(z.env, "SELECT quando_ms, quando_txt, o_que, status FROM plt_zap_agenda WHERE org_id=? AND telefone=? AND status='MARCADO' AND (quando_ms IS NULL OR quando_ms>?) ORDER BY id DESC LIMIT 5", z.org, z.tel, z.agora - 86400000);
  const feitos = z.sim ? [] : await linhasDe(z.env, "SELECT quando_ms, quando_txt, o_que FROM plt_zap_agenda WHERE org_id=? AND telefone=? AND status='CONCLUIDO' AND atualizado_ms > ? ORDER BY atualizado_ms DESC LIMIT 5", z.org, z.tel, z.agora - 365 * 86400000).catch(() => []);
  const conversa = (hist?.results || []).slice().reverse().map(x => `${x.direcao === "E" ? "CLIENTE" : x.origem === "EQUIPE" ? "EQUIPE" : "VOCÊ"}: ${cortar(x.texto, 400)}`).join("\n");
  const memoria = String(ctt?.results?.[0]?.memoria || "");
  const opcoes = m.todos.filter(i => m.visivel(i)).map(i => `${i.id}|${caminhoDe(m, i)}`).join("\n");
  const contatos = (cat?.results || []).length ? `\n\n${z.cfg.rotulo_catalogo.toUpperCase()} CADASTRADOS: ${cortar(cat.results.map(c => c.nome + (c.local ? ` (${c.local})` : "")).join(", "), 2500)}` : "";
  const quando = relogioLocal(z.cfg, z.agora);
  const entrada = `EMPRESA: ${z.nomeEmpresa}${z.cfg.nome_atendente ? `\nSEU NOME NO ATENDIMENTO: ${z.cfg.nome_atendente}` : ""}\nAGORA: ${quando.toISOString().slice(0, 16).replace("T", " ")} (horário local da empresa, fuso ${fusoDeCfg(z.cfg)})\n\n${blocosTreino(z.cfg)}\n\nOPÇÕES DO MENU (id|caminho):\n${opcoes || "(sem menu)"}${contatos}\n\nCLIENTE: ${z.nome || "sem nome"}\nATENDIMENTOS JÁ CONCLUÍDOS COM ESTE CLIENTE: ${feitos.length ? feitos.map(a => `${a.quando_ms ? quandoBR(a.quando_ms, fusoDeCfg(z.cfg)) : a.quando_txt || "?"} — ${a.o_que || "atendimento"}`).join("; ") : "(nenhum)"}\nAGENDAMENTOS DESTE CLIENTE: ${agenda.length ? agenda.map(a => `${a.quando_ms ? quandoBR(a.quando_ms, fusoDeCfg(z.cfg)) : a.quando_txt || "?"} — ${a.o_que || "agendamento"}`).join("; ") : "(nenhum)"}\nMEMÓRIA DO CLIENTE:\n${memoria || "(primeiro contato ou nada anotado)"}\n\nCONVERSA RECENTE:\n${conversa || "(nenhuma)"}\n\nMENSAGEM NOVA DO CLIENTE: "${cortar(texto, 1500)}"`;
  let o;
  try { o = await openaiResposta(envIA, { modelo: z.cfg.modelo_conversa || "gpt-5-mini", instrucoes: comNucleo(INSTRUCOES_CONVERSA), entrada, maxTokens: 700, esforco: "low", recurso: "chatbot/ia-completa" }); }
  catch (e) { console.warn("IA completa", e?.message); return false; }
  // O cliente mandou outra mensagem enquanto a IA pensava: quem responde é a mais nova (com tudo junto).
  if (!z.sim && z.msgId) {
    const nova = await z.env.DB.prepare("SELECT MAX(id) id FROM plt_zap_msgs WHERE org_id=? AND telefone=? AND direcao='E'").bind(z.org, z.tel).first();
    if (Number(nova?.id || 0) > z.msgId) return true;
  }
  const lembrar = cortar(o?.lembrar, 300);
  if (lembrar && !z.sim) {
    const nova = cortar([memoria, "- " + lembrar.replace(/^-\s*/, "")].filter(Boolean).join("\n"), 2000);
    await z.env.DB.prepare("UPDATE plt_zap_contatos SET memoria=? WHERE org_id=? AND telefone=?").bind(nova.length > 1800 ? nova.slice(-1800) : nova, z.org, z.tel).run().catch(() => {});
  }
  const resp = cortar(o?.resposta, 1500);
  if (o?.agendamento && typeof o.agendamento === "object") await registrarAgendamento(z, o.agendamento).catch(e => console.warn("agendamento", e?.message));
  if (o?.humano === true) { await transferir(z, resp || undefined); return true; }
  if (resp) await enviarTexto(z, resp, "IA");
  const item = m.porId.get(Number(o?.abrir) || -1);
  if (item && m.visivel(item)) { await abrirItem(z, item, "IA"); return true; }
  if (o?.menu === true) { await mostrarMenu(z); return true; }
  return Boolean(resp);
}

// ---------------------------------------------------------------------------
// Agenda: o que a IA marcou com o cliente (reunião, visita, consulta…). Fica registrado, a equipe é
// avisada na hora (Telegram ou e-mail), recebe um lembrete antes e vê tudo em Chatbot → Agenda.
// ---------------------------------------------------------------------------

function horarioDe(q, cfg) {
  const m = String(q || "").match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return null;
  const ms = instanteLocal(cfg, m[1], `${m[2]}:${m[3]}`);
  return Number.isFinite(ms) ? ms : null;
}
async function avisarAgenda(z, texto, assunto) {
  if (await telegram(z, texto, z.tel)) return true;
  return Boolean(z.k.alertarEmail && await z.k.alertarEmail(z.org, assunto, texto).catch(() => false));
}
function textoAgenda(z, titulo, a) {
  return [titulo, "", `👤 Cliente: ${z.nome || a.nome || "sem nome"} (${z.tel})`, `🗓️ Quando: ${a.quando_ms ? quandoBR(a.quando_ms, fusoDeCfg(z.cfg)) : a.quando_txt || "não informado"}`,
    a.o_que ? `📝 O que: ${a.o_que}` : "", a.detalhes ? `ℹ️ Detalhes: ${a.detalhes}` : "",
    "", `Marcado pela IA no WhatsApp de ${z.nomeEmpresa || "a empresa"}. Veja em Chatbot → Agenda.${z.k.base ? "\n" + z.k.base + "/app#/chatbot/agenda" : ""}`].filter((l, i, t) => l || (i > 0 && t[i - 1])).join("\n").trim();
}
async function registrarAgendamento(z, ag) {
  const acao = ["remarcar", "cancelar"].includes(String(ag.acao || "").toLowerCase()) ? String(ag.acao).toLowerCase() : "marcar";
  const quando_ms = horarioDe(ag.quando, z.cfg);
  const a = { quando_ms, quando_txt: cortar(ag.quando, 40) || null, o_que: cortar(ag.o_que, 120) || null, detalhes: cortar(ag.detalhes, 600) || null, nome: z.nome || null };
  if (acao === "marcar" && !quando_ms && !a.quando_txt) return;
  if (z.sim) { z.registro.push({ texto: `📅 (Teste) A equipe seria avisada: ${acao === "marcar" ? "novo agendamento" : acao === "remarcar" ? "reagendado" : "cancelado"} — ${quando_ms ? quandoBR(quando_ms, fusoDeCfg(z.cfg)) : a.quando_txt || ""}${a.o_que ? " · " + a.o_que : ""}` }); return; }
  const db = z.env.DB;
  const atual = await db.prepare("SELECT * FROM plt_zap_agenda WHERE org_id=? AND telefone=? AND status='MARCADO' AND (quando_ms IS NULL OR quando_ms>?) ORDER BY id DESC LIMIT 1").bind(z.org, z.tel, z.agora - 86400000).first();
  let id, titulo, assunto;
  if (acao === "marcar") {
    if (atual && quando_ms && atual.quando_ms === quando_ms) return; // já registrado
    id = (await db.prepare("INSERT INTO plt_zap_agenda(org_id,telefone,nome,quando_ms,quando_txt,o_que,detalhes,status,criado_ms,atualizado_ms) VALUES(?,?,?,?,?,?,?,'MARCADO',?,?) RETURNING id").bind(z.org, z.tel, a.nome, quando_ms, a.quando_txt, a.o_que, a.detalhes, z.agora, z.agora).first())?.id;
    titulo = "📅 NOVO AGENDAMENTO"; assunto = `DENIA — novo agendamento: ${a.nome || z.tel}, ${quando_ms ? quandoBR(quando_ms, fusoDeCfg(z.cfg)) : a.quando_txt}`;
  } else {
    if (!atual) return;
    id = atual.id;
    if (acao === "cancelar") {
      await db.prepare("UPDATE plt_zap_agenda SET status='CANCELADO', visto_ms=NULL, atualizado_ms=? WHERE id=?").bind(z.agora, id).run();
      Object.assign(a, { quando_ms: atual.quando_ms, quando_txt: atual.quando_txt, o_que: a.o_que || atual.o_que, detalhes: a.detalhes || atual.detalhes });
      titulo = "❌ AGENDAMENTO CANCELADO PELO CLIENTE"; assunto = `DENIA — agendamento cancelado: ${a.nome || z.tel}`;
    } else {
      if (!quando_ms && !a.quando_txt) return;
      await db.prepare("UPDATE plt_zap_agenda SET quando_ms=?, quando_txt=?, o_que=COALESCE(?,o_que), detalhes=COALESCE(?,detalhes), visto_ms=NULL, lembrado_ms=NULL, atualizado_ms=? WHERE id=?").bind(quando_ms, a.quando_txt, a.o_que, a.detalhes, z.agora, id).run();
      titulo = `🔁 AGENDAMENTO REMARCADO (antes: ${atual.quando_ms ? quandoBR(atual.quando_ms, fusoDeCfg(z.cfg)) : atual.quando_txt || "?"})`; assunto = `DENIA — agendamento remarcado: ${a.nome || z.tel}`;
    }
  }
  if (!id) return;
  const ok = await avisarAgenda(z, textoAgenda(z, titulo, a), assunto);
  await db.prepare("UPDATE plt_zap_agenda SET avisado=? WHERE id=?").bind(ok ? 1 : 0, id).run();
  if (ok) await resolverProblema(z.env, z.org, "agenda_aviso");
  else await registrarProblema(z.env, z.org, { chave: "agenda_aviso", area: "AGENDA", gravidade: "ALTA", titulo: "A equipe não foi avisada de um agendamento", motivo: "O Telegram não está conectado (ou recusou o aviso) e não há e-mail configurado para os responsáveis.", dica: "Conecte o grupo do Telegram em Conectar número. Os agendamentos ficam em Chatbot → Agenda.", link: "#/chatbot/agenda" });
}

// Cron: lembra a equipe cerca de 1 hora antes de cada agendamento.
export async function lembrarAgenda(env, k) {
  const agora = k.agora(env);
  const lista = await linhasDe(env, "SELECT a.*, o.nome org_nome FROM plt_zap_agenda a JOIN plt_organizacoes o ON o.id=a.org_id WHERE a.status='MARCADO' AND a.lembrado_ms IS NULL AND a.quando_ms BETWEEN ? AND ? ORDER BY a.quando_ms LIMIT 20", agora, agora + 65 * 60000);
  for (const a of lista) {
    await env.DB.prepare("UPDATE plt_zap_agenda SET lembrado_ms=? WHERE id=?").bind(agora, a.id).run();
    if (a.criado_ms > a.quando_ms - 70 * 60000 && a.atualizado_ms > a.quando_ms - 70 * 60000) continue; // marcado agora há pouco: o aviso acabou de sair
    const conta = await contaDa(env, a.org_id);
    if (!conta) continue;
    const z = { env, k, org: a.org_id, conta, tel: a.telefone, nome: a.nome, agora, nomeEmpresa: a.org_nome, enviadas: 0 };
    const min = Math.max(1, Math.round((a.quando_ms - agora) / 60000));
    await avisarAgenda(z, textoAgenda(z, `⏰ LEMBRETE: daqui a ${min} min`, a), `DENIA — lembrete: ${a.o_que || "agendamento"} com ${a.nome || a.telefone} às ${quandoBR(a.quando_ms, fusoDeCfg(z.cfg)).split(" às ")[1] || ""}`).catch(() => { });
  }
}

const INSTRUCOES_IA = `Você é a atendente virtual de uma empresa no WhatsApp. Responda SEMPRE em JSON {"item":0,"resposta":"","humano":false}.
- Se uma das OPÇÕES do menu responde ao que a pessoa quer, ponha o id dela em "item" (use só ids da lista) e deixe "resposta" vazia ou com uma frase curta.
- Se a pergunta é respondida pelas INFORMAÇÕES DA EMPRESA, escreva a resposta em "resposta" (no máximo 3 frases, simpática, como uma pessoa) e item 0.
- Se a pessoa quer falar com alguém, reclama, ou você não tem a informação, ponha "humano": true se existir atendimento humano; senão diga em "resposta" que não tem essa informação.
- Nunca invente preço, telefone, endereço, horário ou loja que não esteja abaixo. Não diga que é humana se perguntarem.`;
async function comIA(z, texto, m, cat, candidatos) {
  if (z.sim && z.k.semIA) return false;
  const hoje = relogioLocal(z.cfg, z.agora).toISOString().slice(0, 10);
  const chaveDia = `zap_ia_${z.org}_${hoje}`;
  const usadas = Number((await z.env.DB.prepare("SELECT valor FROM plt_meta WHERE chave=?").bind(chaveDia).first().catch(() => null))?.valor || 0);
  if (usadas >= Number(z.cfg.limite_ia_dia || 300)) return false;
  const chaveMes = `zap_ia_mes_${z.org}_${hoje.slice(0, 7)}`;
  const doMes = Number((await z.env.DB.prepare("SELECT valor FROM plt_meta WHERE chave=?").bind(chaveMes).first().catch(() => null))?.valor || 0);
  if (z.limiteMes && doMes >= z.limiteMes) return false; // limite de IA do plano no mês
  const envIA = await z.k.comIA(z.env, z.org);
  if (!envIA.OPENAI_API_KEY) return false;
  await z.env.DB.batch([z.env.DB.prepare("INSERT OR REPLACE INTO plt_meta(chave,valor) VALUES(?,?)").bind(chaveDia, String(usadas + 1)), z.env.DB.prepare("INSERT OR REPLACE INTO plt_meta(chave,valor) VALUES(?,?)").bind(chaveMes, String(doMes + 1))]);
  const opcoes = m.todos.filter(i => m.visivel(i)).map(i => `${i.id}|${caminhoDe(m, i)}${i.palavras ? " (" + cortar(i.palavras, 80) + ")" : ""}${i.tipo === "RESPOSTA" && i.texto ? " => " + cortar(i.texto, 160) : ""}`).join("\n");
  const contatos = cat.length && cat.length <= 200 ? `\n\nCONTATOS DO CATÁLOGO: ${cortar(cat.map(c => c.nome).join(", "), 2500)}` : "";
  let o;
  try {
    o = await openaiResposta(envIA, { modelo: z.cfg.modelo_ia || "gpt-5-nano", instrucoes: comNucleo(INSTRUCOES_IA), entrada: `EMPRESA: ${z.nomeEmpresa}\nINFORMAÇÕES DA EMPRESA:\n${cortar(blindarTextoDaEmpresa(z.cfg.sobre).texto, 3000) || "(nenhuma)"}\n\nOPÇÕES (id|caminho):\n${opcoes}${contatos}\n\nA PESSOA ESCREVEU: "${cortar(texto, 500)}"`, maxTokens: 300, recurso: "chatbot/whatsapp" });
  } catch (e) { console.warn("chatbot IA", e?.message); return false; }
  const item = m.porId.get(Number(o?.item) || -1);
  const resp = cortar(o?.resposta, 600);
  if (item && m.visivel(item)) { if (resp && item.tipo !== "RESPOSTA") await enviarTexto(z, resp, "IA"); await abrirItem(z, item, "IA"); return true; }
  if (o?.humano === true && m.todos.some(i => i.tipo === "HUMANO")) { await transferir(z, resp || undefined); return true; }
  if (resp) { await enviarTexto(z, resp, "IA"); await botoes(z, "Quer ver as opções?", [{ id: "z:inicio", titulo: "🏠 Menu inicial" }, { id: "z:fim", titulo: "✅ Finalizar" }]); return true; }
  return false;
}

// ---------------------------------------------------------------------------
// Webhook (público): GET verificação da Meta, POST mensagens e status de entrega
// ---------------------------------------------------------------------------

export async function tokenVerificacao(env) {
  const r = await env.DB.prepare("SELECT valor FROM plt_meta WHERE chave='zap_verify'").first().catch(() => null);
  if (r?.valor) return r.valor;
  const novo = "denia-" + [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, "0")).join("");
  await env.DB.prepare("INSERT OR IGNORE INTO plt_meta(chave,valor) VALUES('zap_verify',?)").bind(novo).run();
  return (await env.DB.prepare("SELECT valor FROM plt_meta WHERE chave='zap_verify'").first())?.valor || novo;
}
export async function webhookZap(request, env, k, ctx) {
  const url = new URL(request.url);
  if (request.method === "GET") {
    const ok = url.searchParams.get("hub.mode") === "subscribe" && iguais(url.searchParams.get("hub.verify_token") || "", await tokenVerificacao(env));
    return ok ? new Response(url.searchParams.get("hub.challenge") || "", { status: 200, headers: { "content-type": "text/plain" } }) : new Response("Token de verificação incorreto.", { status: 403 });
  }
  if (request.method !== "POST") return new Response("Método não permitido.", { status: 405 });
  const bruto = await request.text();
  if (bruto.length > 512000) return new Response("Grande demais.", { status: 413 });
  let d;
  try { d = JSON.parse(bruto); } catch { return new Response("JSON inválido.", { status: 400 }); }
  const assinatura = String(request.headers.get("x-hub-signature-256") || "").replace(/^sha256=/, "");
  // Endereço público desta plataforma (a Meta chamou aqui): usado nos links das imagens do fluxo.
  if (!k.base) k = { ...k, base: url.origin };
  const tarefa = processarWebhook(env, k, d, bruto, assinatura).catch(e => console.error("webhook whatsapp", e?.stack || e?.message));
  if (ctx && ctx.waitUntil) ctx.waitUntil(tarefa); else await tarefa;
  return new Response("ok", { status: 200 });
}
async function processarWebhook(env, k, d, bruto, assinatura) {
  const contas = new Map();
  for (const e of d?.entry || []) for (const ch of e?.changes || []) {
    const v = ch?.value || {};
    const pnid = String(v?.metadata?.phone_number_id || "");
    if (!pnid) continue;
    if (!contas.has(pnid)) {
      const conta = await env.DB.prepare("SELECT c.*, o.nome org_nome, o.status org_status, o.plano, o.plano_status, o.teste_ate, o.pago_ate FROM plt_zap_contas c JOIN plt_organizacoes o ON o.id=c.org_id WHERE c.phone_number_id=?").bind(pnid).first();
      let valida = Boolean(conta);
      if (conta) await env.DB.prepare("INSERT OR REPLACE INTO plt_meta(chave,valor) VALUES(?,?)").bind("zap_webhook_" + conta.org_id, String(k.agora(env))).run().catch(() => {});
      if (conta) {
        const segredos = [conta.segredo_cifrado ? await k.decifrar(env, conta.segredo_cifrado) : "", String(env.META_APP_SECRET || "")].filter(Boolean);
        // Só aceita o que a Meta assinou (com a chave do app da empresa ou a da plataforma): ninguém consegue
        // se passar por cliente, descadastrar contatos ou pausar o robô mandando um webhook falso.
        if (segredos.length) valida = Boolean(assinatura) && (await Promise.all(segredos.map(s => hmacHex(s, bruto)))).some(h => iguais(h, assinatura));
        if (!valida) await env.DB.prepare("INSERT OR REPLACE INTO plt_meta(chave,valor) VALUES(?,?)").bind("zap_assinatura_falhou_" + conta.org_id, String(k.agora(env))).run().catch(() => {});
      }
      contas.set(pnid, valida ? conta : null);
    }
    const conta = contas.get(pnid);
    if (!conta) continue;
    if (Array.isArray(v.statuses) && v.statuses.length) {
      await env.DB.batch(v.statuses.slice(0, 50).map(s => env.DB.prepare("UPDATE plt_zap_msgs SET status=?, erro=COALESCE(?, erro) WHERE wamid=? AND org_id=?")
        .bind(String(s.status || "").toUpperCase().slice(0, 20), s.errors?.[0] ? cortar(`${s.errors[0].code}: ${s.errors[0].error_data?.details || s.errors[0].title || ""}`, 300) : null, String(s.id || ""), conta.org_id)));
      const falhas = v.statuses.filter(s => s.status === "failed" || s.status === "read" || s.status === "delivered").slice(0, 50);
      if (falhas.length) await env.DB.batch(falhas.map(s => env.DB.prepare("UPDATE plt_zap_envios SET status=?, erro=COALESCE(?, erro) WHERE wamid=? AND org_id=?")
        .bind(s.status === "failed" ? "FALHOU" : s.status === "read" ? "LIDA" : "ENTREGUE", s.errors?.[0] ? cortar(`${s.errors[0].code}: ${s.errors[0].error_data?.details || s.errors[0].title || ""}`, 300) : null, String(s.id || ""), conta.org_id))).catch(() => { });
    }
    if (!conta.ativo || conta.org_status !== "ATIVA") continue;
    // Plano: sem teste ou pagamento em dia, as mensagens só ficam registradas (o robô não responde).
    if (!conta.acesso) conta.acesso = acessoDa(conta, k.agora(env), (await lerPlanos(env)).planos);
    // Coexistência: o que a equipe responde pelo aplicativo WhatsApp Business no celular chega como "eco".
    // Fica na conversa como resposta da equipe e o robô pausa naquela conversa (quem está atendendo é gente).
    for (const ec of (v.message_echoes || []).slice(0, 20)) {
      const tel = digitos(ec.to), wamid = String(ec.id || "");
      if (!tel || !wamid) continue;
      const texto = ec.type === "text" ? String(ec.text?.body || "") : `[${ec.type || "mensagem"} enviada pelo celular]`;
      const ag = k.agora(env);
      await env.DB.batch([
        env.DB.prepare("INSERT OR IGNORE INTO plt_zap_msgs(org_id,telefone,direcao,origem,texto,wamid,status,criado_ms) VALUES(?,?,'S','EQUIPE',?,?,'ENVIADA',?)").bind(conta.org_id, tel, cortar(texto, 4000), wamid, ag),
        env.DB.prepare("INSERT INTO plt_zap_contatos(org_id,telefone,pausado_ate,ultimo_ms) VALUES(?,?,?,?) ON CONFLICT(org_id,telefone) DO UPDATE SET pausado_ate=MAX(pausado_ate, excluded.pausado_ate), ultimo_ms=excluded.ultimo_ms").bind(conta.org_id, tel, ag + PAUSA_HUMANO_MS, ag)
      ]);
    }
    const nomes = new Map((v.contacts || []).map(c => [digitos(c.wa_id), String(c?.profile?.name || "").slice(0, 80)]));
    for (const msg of (v.messages || []).slice(0, 10)) await receberMensagem(env, k, conta, msg, nomes.get(digitos(msg.from)) || "");
  }
}
function lerEntrada(msg) {
  const t = msg?.type;
  const acao = String(msg?.interactive?.button_reply?.id || msg?.interactive?.list_reply?.id || msg?.button?.payload || "");
  const texto = t === "text" ? String(msg.text?.body || "") : t === "interactive" ? String(msg.interactive?.button_reply?.title || msg.interactive?.list_reply?.title || "") : t === "button" ? String(msg.button?.text || "") : "";
  return { acao, texto: texto.slice(0, 2000), rotulo: texto || `[${t || "mensagem"}]` };
}
const JANELA_AGRUPAR_MS = 8000; // dentro dos 30 s que a Cloudflare dá depois de responder ao webhook
// ---------------------------------------------------------------------------
// Pós-venda (qualquer empresa): alguns dias depois de um agendamento concluído, pergunta se ficou tudo certo.
// Tudo certo → pede avaliação no perfil do Google da própria empresa (o perfil escolhido em Google → Pedir avaliações);
// problema → chama a equipe e pausa o robô nessa conversa. Fora da janela de 24 h, só com o modelo aprovado
// da empresa (pos_venda_modelo: {{1}} nome, {{2}} o que foi feito); sem modelo, não manda nada.
// ---------------------------------------------------------------------------
const POS_BOM = /\b(sim|tudo (certo|otimo|bem|perfeito|ok|joia)|ficou (otimo|bom|perfeito|show|lindo|top|excelente)|funcionando|resolveu|resolvido|show|top|maravilh|excelente|perfeito|amei|gostei|deu certo)\b/;
const POS_RUIM = /\b(nao (ficou|funciona|resolveu|esta|ta|deu|gostei)|ainda (nao|esta|ta|com)|continua|problema|defeito|ruim|pessim|horrivel|reclam|errado|quebr|voltou|de novo)\b/;
const semAcentoZ = t => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
export async function posVendaChatbot(env, k) {
  const agora = k.agora(env);
  const contas = await linhasDe(env, "SELECT z.*, o.nome org_nome FROM plt_zap_contas z JOIN plt_organizacoes o ON o.id=z.org_id WHERE z.ativo=1 AND z.token_cifrado IS NOT NULL").catch(() => []);
  let n = 0;
  for (const conta of contas) {
    const cfg = lerConfig(conta);
    if (!cfg.pos_venda_ativo) continue;
    const hLocal = relogioLocal(cfg, agora).getUTCHours();
    if (hLocal < 9 || hLocal >= 19) continue; // horário comercial no fuso da empresa
    const dias = Math.max(1, Math.min(30, Number(cfg.pos_venda_dias) || 3));
    const ags = await linhasDe(env, "SELECT a.*, c.ultima_entrada_ms, c.pausado_ate, c.optout FROM plt_zap_agenda a LEFT JOIN plt_zap_contatos c ON c.org_id=a.org_id AND c.telefone=a.telefone WHERE a.org_id=? AND a.status='CONCLUIDO' AND a.pos_venda_ms IS NULL AND a.atualizado_ms BETWEEN ? AND ? LIMIT 5",
      conta.org_id, agora - (dias + 4) * 86400000, agora - dias * 86400000).catch(() => []);
    for (const a of ags) {
      const marcar = st => env.DB.prepare("UPDATE plt_zap_agenda SET pos_venda_ms=?, pos_venda_status=? WHERE id=?").bind(agora, st, a.id).run();
      if (Number(a.pausado_ate || 0) > agora || bloqueadoNoChatbot(cfg, a.telefone)) { await marcar("PULADO"); continue; }
      const z = { env, k, org: conta.org_id, conta, cfg, tel: a.telefone, nome: a.nome || "", agora, nomeEmpresa: conta.org_nome, enviadas: 0 };
      const nome = String(a.nome || "").split(" ")[0];
      const oque = String(a.o_que || "o atendimento").toLowerCase();
      const dentro = Number(a.ultima_entrada_ms || 0) > agora - 23 * 3600000;
      let r = null;
      if (dentro) r = await enviarTexto(z, `Oi${nome ? ", " + nome : ""}! Passando para saber se ficou tudo certo com ${oque}. Se algo não estiver bem, é só me contar por aqui. 😊`, "ROBO");
      else if (cfg.pos_venda_modelo) r = await enviar(z, { type: "template", template: { name: cfg.pos_venda_modelo, language: { code: "pt_BR" }, components: [{ type: "body", parameters: [{ type: "text", text: nome || "tudo bem" }, { type: "text", text: oque }] }] } }, `[Pós-venda] ${oque}`, "ROBO");
      else { await marcar("SEM_MODELO"); continue; }
      await marcar(r && r.ok !== false ? "PERGUNTADO" : "FALHA");
      n++;
    }
  }
  return n;
}
// Retorno/garantia em QUALQUER modo (botões, misto ou IA): problema que voltou num atendimento já concluído
// nunca vira orçamento — a equipe é chamada e o robô pausa nessa conversa.
const SINAL_RETORNO_Z = /\b(voltou|voltaram|de novo|denovo|novamente|outra vez|mesmo (problema|defeito)|nao resolveu|nao adiantou|continua (com|dando)|parou (de novo|outra vez)|quebrou (de novo|outra vez)|garantia)\b/;
async function retornoChatbot(z, texto) {
  const t = semAcentoZ(texto);
  if (!SINAL_RETORNO_Z.test(t)) return false;
  const a = await z.env.DB.prepare("SELECT * FROM plt_zap_agenda WHERE org_id=? AND telefone=? AND status='CONCLUIDO' AND atualizado_ms > ? ORDER BY atualizado_ms DESC LIMIT 1").bind(z.org, z.tel, z.agora - 180 * 86400000).first().catch(() => null);
  if (!a) return false;
  await alertarEquipe(z, `🔁 RETORNO / GARANTIA: ${z.nome || a.nome || z.tel} diz que voltou o problema em "${a.o_que || "atendimento"}" (concluído em ${quandoBR(a.atualizado_ms, fusoDeCfg(z.cfg))}). Mensagem: "${cortar(texto, 300)}". Nada de valor foi passado. Decidam a garantia.`);
  await z.env.DB.prepare("UPDATE plt_zap_contatos SET pausado_ate=? WHERE org_id=? AND telefone=?").bind(z.agora + 2 * 3600000, z.org, z.tel).run().catch(() => { });
  const nome = String(z.nome || a.nome || "").split(" ")[0];
  await enviarTexto(z, `Poxa${nome ? ", " + nome : ""}, sinto muito que voltou a dar problema. Pode me contar o que está acontecendo e, se puder, mandar uma foto? Já avisei a equipe para resolver com você.`, "ROBO");
  return true;
}
// Resposta do cliente ao pós-venda (antes do menu e da IA).
async function respostaPosVenda(z, texto) {
  const a = await z.env.DB.prepare("SELECT * FROM plt_zap_agenda WHERE org_id=? AND telefone=? AND pos_venda_status='PERGUNTADO' AND pos_venda_ms > ? ORDER BY pos_venda_ms DESC LIMIT 1").bind(z.org, z.tel, z.agora - 7 * 86400000).first().catch(() => null);
  if (!a) return false;
  const t = semAcentoZ(texto);
  const fechar = st => z.env.DB.prepare("UPDATE plt_zap_agenda SET pos_venda_status=? WHERE id=?").bind(st, a.id).run();
  const nome = String(z.nome || a.nome || "").split(" ")[0];
  if (POS_RUIM.test(t)) {
    await fechar("PROBLEMA");
    await alertarEquipe(z, `🔁 Pós-venda: ${z.nome || a.nome || z.tel} disse que NÃO ficou bom (${a.o_que || "atendimento"}). Mensagem: "${cortar(texto, 300)}". Fale com o cliente.`);
    await z.env.DB.prepare("UPDATE plt_zap_contatos SET pausado_ate=? WHERE org_id=? AND telefone=?").bind(z.agora + 2 * 3600000, z.org, z.tel).run().catch(() => { });
    await enviarTexto(z, `Poxa${nome ? ", " + nome : ""}, sinto muito. Já avisei a equipe e alguém vai falar com você por aqui para resolver.`, "ROBO");
    return true;
  }
  if (POS_BOM.test(t) && t.length < 220) {
    await fechar("SATISFEITO");
    const { linkAvaliacaoDe } = await import("./google.js");
    const l = await linkAvaliacaoDe(z.env, z.k, z.org).catch(() => null);
    await enviarTexto(z, l?.link ? `Que bom${nome ? ", " + nome : ""}! 😊 Se puder, deixa uma avaliação pra gente no Google, ajuda muito: ${l.link}` : `Que bom${nome ? ", " + nome : ""}! 😊 Obrigado pela confiança.`, "ROBO");
    return true;
  }
  return false;
}

// Quem fala com este número está na agenda (equipe ou contato) de alguma empresa que usa este número?
async function pessoaDaAgenda(env, contaOrg, tel) {
  const tels = variantesTel(tel); if (!tels.length) return false;
  const marcas = tels.map(() => "?").join(",");
  const r = await env.DB.prepare(`SELECT 1 FROM (SELECT org_id FROM adm_pessoas WHERE ativo=1 AND telefone IN (${marcas}) UNION SELECT org_id FROM adm_contatos WHERE ativo=1 AND telefone IN (${marcas})) x
    JOIN adm_config c ON c.org_id=x.org_id AND COALESCE(c.zap_agenda,0)=1 WHERE COALESCE(c.zap_org_id, x.org_id)=? LIMIT 1`).bind(...tels, ...tels, contaOrg).first().catch(() => null);
  return Boolean(r);
}
// Baixa o áudio na Meta e transcreve (OpenAI). Só para a agenda: o atendimento de clientes segue como antes.
async function transcreverAudioZap(z, mediaId) {
  const token = await tokenDa(z);
  const info = await (await fetch(`${GRAPH}/${encodeURIComponent(mediaId)}`, { headers: { authorization: "Bearer " + token }, signal: AbortSignal.timeout(15000) })).json();
  if (!info?.url) throw new Error("a Meta não entregou o áudio");
  const r = await fetch(info.url, { headers: { authorization: "Bearer " + token }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error("download do áudio: " + r.status);
  const buf = await r.arrayBuffer();
  if (buf.byteLength > 20 * 1024 * 1024) throw new Error("áudio grande demais");
  const mime = String(info.mime_type || "audio/ogg").split(";")[0];
  const f = new FormData();
  f.append("model", String(z.env.OPENAI_TRANSCRIPTION_MODEL || "gpt-4o-mini-transcribe")); f.append("language", "pt");
  f.append("file", new Blob([buf], { type: mime }), "audio." + (mime.split("/")[1] || "ogg").replace("mpeg", "mp3"));
  const envIA = await z.k.comIA(z.env, z.org);
  const d = await z.k.openai(envIA, "audio/transcriptions", f, { timeout: 45000 });
  const t = String(d?.text || "").trim();
  if (!t) throw new Error("áudio sem fala");
  return t.slice(0, 600);
}

async function receberMensagem(env, k, conta, msg, nome) {
  const tel = digitos(msg.from);
  const wamid = String(msg.id || "");
  if (!tel || !wamid) return;
  const agora = k.agora(env);
  const rec = conta.acesso?.recursos || [];
  const z = { env, k, org: conta.org_id, conta, cfg: lerConfig(conta), modo: modoPermitido(conta.modo, rec), tel, nome, agora, nomeEmpresa: conta.org_nome, enviadas: 0, limiteMes: Number(conta.acesso?.limites?.ia_mes || 0) };
  const e = lerEntrada(msg);
  const [ins, , ctt, recentes, idMsg] = await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO plt_zap_msgs(org_id,telefone,direcao,origem,texto,wamid,status,criado_ms) VALUES(?,?,?,?,?,?,'RECEBIDA',?)").bind(z.org, tel, "E", "CLIENTE", cortar(e.rotulo, 4000), wamid, agora),
    env.DB.prepare("INSERT INTO plt_zap_contatos(org_id,telefone,nome,ultima_entrada_ms,ultimo_ms) VALUES(?,?,?,?,?) ON CONFLICT(org_id,telefone) DO UPDATE SET nome=COALESCE(NULLIF(excluded.nome,''),nome), ultima_entrada_ms=excluded.ultima_entrada_ms, ultimo_ms=excluded.ultimo_ms").bind(z.org, tel, nome, agora, agora),
    env.DB.prepare("SELECT pausado_ate, nome, ultimo_menu, optout FROM plt_zap_contatos WHERE org_id=? AND telefone=?").bind(z.org, tel),
    env.DB.prepare("SELECT COUNT(*) n FROM plt_zap_msgs WHERE org_id=? AND telefone=? AND direcao='S' AND criado_ms>?").bind(z.org, tel, agora - 600000),
    env.DB.prepare("SELECT id FROM plt_zap_msgs WHERE wamid=?").bind(wamid)
  ]);
  z.msgId = Number(idMsg?.results?.[0]?.id || 0);
  // Quando o robô fica calado, guarda o porquê (aparece no Diagnóstico da conexão).
  const calado = motivo => env.DB.prepare("INSERT OR REPLACE INTO plt_meta(chave,valor) VALUES(?,?)").bind("zap_silencio_" + z.org, JSON.stringify({ ms: agora, tel: tel.slice(-4), motivo })).run().catch(() => {});
  if (!Number(ins?.meta?.changes)) return; // a Meta reenviou a mesma mensagem
  const enviadaMs = Number(msg.timestamp || 0) * 1000;
  if (enviadaMs && agora - enviadaMs > 30 * 60000) { await calado("mensagem antiga (chegou mais de 30 min depois de enviada)"); return; } // não responde fora de hora
  const c = ctt?.results?.[0] || {};
  // Toda mensagem escrita pelo cliente chega ao grupo do Telegram (mesmo com o robô pausado e a equipe atendendo);
  // responder a mensagem no Telegram manda a resposta ao cliente no WhatsApp.
  if (!e.acao && ["todas", "conversa"].includes(z.cfg.telegram_msgs) && !bloqueadoNoChatbot(z.cfg, tel)) {
    const antes = await env.DB.prepare("SELECT COUNT(*) n FROM plt_zap_msgs WHERE org_id=? AND telefone=? AND direcao='E' AND criado_ms>? AND id<>?").bind(z.org, tel, agora - 86400000, z.msgId || 0).first().catch(() => null);
    const nova = !Number(antes?.n || 0);
    if (nova || z.cfg.telegram_msgs === "todas") {
      const quem = semMarkdown(nome || c.nome || "Cliente"), quando = new Date(agora).toLocaleString("pt-BR", { timeZone: fusoDeCfg(z.cfg), hour12: false, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
      const pausado = Number(c.pausado_ate || 0) > agora ? "\n🙋 Robô pausado: a equipe está atendendo esta conversa." : "";
      const txt = nova
        ? `📩 *Cliente novo no WhatsApp*\n👤 *Nome:* ${quem}\n📱 *WhatsApp:* ${tel}\n💬 "${semMarkdown(cortar(e.rotulo, 900))}"\n🕒 ${quando}${pausado}`
        : `💬 *${quem}* (${tel}): "${semMarkdown(cortar(e.rotulo, 900))}"\n🕒 ${quando}${pausado}`;
      await telegram(z, txt, tel, !nova, true).catch(() => false);
    }
  }
  // Áudio de alguém da agenda (equipe ou contato cadastrado): a DENIA ouve e transcreve — "DENIA, marca reunião amanhã às 10".
  if (msg.type === "audio" && msg.audio?.id && !e.texto && await pessoaDaAgenda(env, z.org, tel)) {
    try { e.texto = "[Áudio transcrito] " + await transcreverAudioZap(z, msg.audio.id); }
    catch (err) { console.error("áudio da agenda", err?.message); await enviarTexto(z, "Não consegui ouvir esse áudio agora. Pode mandar de novo ou escrever?", "ROBO").catch(() => { }); return; }
  }
  // Pessoa da equipe (número cadastrado na Administração): comandos da agenda — AGENDA, MARCAR, FEITO C12, PAGO P34…
  if (e.texto && !e.acao) {
    try { if (await comandoEquipeZap(env, k, z.org, tel, e.texto, t => enviarEmBlocos(z, t))) return; }
    catch (err) { console.error("agenda pelo WhatsApp", err?.message); }
  }
  // Descadastro de campanhas: "SAIR"/"PARAR" tira o contato das próximas campanhas (exigência da Meta e da LGPD).
  if (/^\s*(sair|parar|pare|cancelar inscri[cç][aã]o|descadastrar|stop|unsubscribe)\s*[.!]?\s*$/i.test(e.texto)) {
    await env.DB.prepare("UPDATE plt_zap_contatos SET optout=1 WHERE org_id=? AND telefone=?").bind(z.org, tel).run().catch(() => { });
    await enviarTexto(z, "Pronto: você não vai mais receber nossas campanhas por aqui. Para voltar, é só mandar VOLTAR. O atendimento continua normal.", "ROBO");
    return;
  }
  if (/^\s*voltar\s*[.!]?\s*$/i.test(e.texto) && Number(c.optout || 0)) await env.DB.prepare("UPDATE plt_zap_contatos SET optout=0 WHERE org_id=? AND telefone=?").bind(z.org, tel).run().catch(() => { });
  if (bloqueadoNoChatbot(z.cfg, tel)) { await calado("número bloqueado em Mensagens e IA → Números bloqueados"); return; } // só fica registrado
  if (Number(c.pausado_ate || 0) > agora) { await calado(`robô pausado nesta conversa até ${new Date(Number(c.pausado_ate) - 3 * 3600000).toISOString().slice(11, 16)} (a equipe respondeu pelo celular ou pediu atendente)`); return; } // a equipe está atendendo
  if (Number(recentes?.results?.[0]?.n || 0) >= 25) { await calado("trava de segurança: muitas mensagens em 10 minutos"); return; } // robô conversando com robô
  if (!rec.includes("chatbot")) { await calado(conta.acesso?.status === "TESTE_ACABOU" ? "o período de teste da empresa acabou (Plano e pagamento)" : "o plano da empresa não está em dia ou não inclui o chatbot (Plano e pagamento)"); return; }
  z.nome = nome || c.nome || "";
  z.ultimoMenu = c.ultimo_menu;
  // Cliente escrevendo em várias mensagens seguidas ("oi" / "tudo bem?" / "quanto custa?"): espera ele
  // parar e responde UMA vez, pela mensagem mais nova. Cliques em botões e listas respondem na hora.
  let texto = e.texto;
  if (!e.acao) {
    const espera = env.ZAP_JANELA_MS !== undefined && env.ZAP_JANELA_MS !== "" ? Number(env.ZAP_JANELA_MS) : env.__semEspera ? 0 : JANELA_AGRUPAR_MS;
    if (espera > 0) await new Promise(r => setTimeout(r, Math.min(20000, espera)));
    const nova = await env.DB.prepare("SELECT MAX(id) id FROM plt_zap_msgs WHERE org_id=? AND telefone=? AND direcao='E'").bind(z.org, tel).first();
    if (Number(nova?.id || 0) > z.msgId) return; // chegou outra depois desta: ela responde por todas
    if (z.modo === "IA") {
      // A IA lê tudo o que o cliente mandou desde a última resposta, como uma mensagem só.
      const juntas = (await env.DB.prepare(`SELECT texto FROM plt_zap_msgs WHERE org_id=? AND telefone=? AND direcao='E' AND criado_ms>?
        AND id > COALESCE((SELECT MAX(id) FROM plt_zap_msgs WHERE org_id=? AND telefone=? AND direcao='S'), 0) ORDER BY id DESC LIMIT 8`)
        .bind(z.org, tel, agora - 10 * 60000, z.org, tel).all())?.results || [];
      const lista = juntas.reverse().map(x => String(x.texto || "").trim()).filter(Boolean);
      if (lista.length > 1) texto = cortar(lista.join("\n"), 2000);
    }
    if (Number((await env.DB.prepare("SELECT pausado_ate FROM plt_zap_contatos WHERE org_id=? AND telefone=?").bind(z.org, tel).first())?.pausado_ate || 0) > k.agora(env)) return; // a equipe assumiu enquanto esperava
  }
  // Como uma pessoa: marca como lida (os dois tiques azuis) e mostra "digitando…" enquanto prepara a resposta.
  lidaEDigitando(z, wamid);
  if (!e.acao && await respostaPosVenda(z, texto)) return;
  if (!e.acao && await retornoChatbot(z, texto)) return;
  await responder(z, texto, e.acao);
}

// ---------------------------------------------------------------------------
// Rotas do painel: /api/orgs/:id/zap/...
// ---------------------------------------------------------------------------

async function contaDa(env, org) { return env.DB.prepare("SELECT * FROM plt_zap_contas WHERE org_id=?").bind(org).first(); }
async function conferirNumero(pnid, token) {
  const r = await fetch(`${GRAPH}/${encodeURIComponent(pnid)}?fields=display_phone_number,verified_name,quality_rating`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d?.error?.code === 190 ? "A Meta recusou o token (vencido ou sem permissão). Gere um token permanente de usuário do sistema com whatsapp_business_messaging." : `A Meta não encontrou esse número: ${cortar(d?.error?.message || r.status, 200)}`);
  return { numero: d.display_phone_number || "", nome: d.verified_name || "", qualidade: d.quality_rating || "" };
}
function publicaConta(c, extra) {
  return {
    conectada: Boolean(c?.phone_number_id && c?.token_cifrado), phone_number_id: c?.phone_number_id || "", waba_id: c?.waba_id || "", numero: c?.numero || "", nome_verificado: c?.nome_verificado || "",
    tem_token: Boolean(c?.token_cifrado), tem_segredo: Boolean(c?.segredo_cifrado), telegram: Boolean(c?.telegram_cifrado || c?.telegram_chat), telegram_nome: c?.telegram_nome || "", ativo: c ? Boolean(c.ativo) : true, modo: c?.modo || "BOTOES", ...extra
  };
}
async function linhasDe(env, sql, ...args) { return (await env.DB.prepare(sql).bind(...args).all())?.results || []; }

// ---------------------------------------------------------------------------
// Roteiro em texto: o fluxo inteiro escrito como num documento (sem programar).
//   BOAS-VINDAS: primeira mensagem (sozinha)
//   MENU: mensagem com os botões do começo
//   > Botão do começo            >> botão dentro dele      >>> e assim por diante
//   linhas abaixo do botão = a mensagem dele
//   Nome da loja | https://link   (ou | telefone) = loja (o botão vira "Lojas")
//   [atendente] no fim do nome    = chama a equipe
// ---------------------------------------------------------------------------
const CHAVES_ROTEIRO = { "BOAS-VINDAS": "saudacao", "BOAS VINDAS": "saudacao", "MENU": "boas_vindas", "NÃO ENTENDI": "nao_entendi", "NAO ENTENDI": "nao_entendi", "ATENDENTE": "humano", "ENCERRAMENTO": "encerramento", "RODAPÉ DAS LOJAS": "rodape_lista", "RODAPE DAS LOJAS": "rodape_lista",
  "DEPOIS DE CADA RESPOSTA": "rodape_pergunta", "BOTÕES DO FIM": "_botoes_fim", "BOTOES DO FIM": "_botoes_fim",
  "TÍTULO DO AVISO": "lead_titulo", "TITULO DO AVISO": "lead_titulo", "ETIQUETAS DO AVISO": "lead_tags", "LISTAS SIMPLES": "_lista_simples", "QUALQUER MENSAGEM": "_texto_livre" };
export function lerRoteiro(texto) {
  const linhas = String(texto || "").replace(/\r\n?/g, "\n").split("\n");
  const cfg = {}, raiz = { filhos: [], nivel: 0 }, pilha = [raiz], erros = [];
  let alvo = null; // { tipo: "cfg", chave } | { tipo: "no", no }
  let paragrafo = false; // linha em branco entre duas linhas de texto = parágrafo novo
  const juntar = (atual, linha) => { const r = atual ? atual + (paragrafo ? "\n\n" : "\n") + linha : linha; paragrafo = false; return r; };
  linhas.forEach((bruta, n) => {
    const linha = bruta.trim();
    const num = n + 1;
    if (!linha) { paragrafo = true; return; }
    if (/^#\s/.test(linha)) return; // comentário ("# texto")
    const ch = linha.match(/^([^:>|]{3,30}):\s*(.*)$/u);
    if (ch && CHAVES_ROTEIRO[ch[1].trim().toUpperCase()]) { const chave = CHAVES_ROTEIRO[ch[1].trim().toUpperCase()]; cfg[chave] = ch[2].trim() === "-" ? "" : ch[2].trim(); alvo = { tipo: "cfg", chave }; paragrafo = false; return; }
    const b = linha.match(/^(>+)\s*(.+)$/);
    if (b) {
      const nivel = b[1].length;
      if (nivel > pilha.length) { erros.push(`Linha ${num}: "${b[1]}" pulou um nível (o botão de cima tem ${pilha.length - 1} ">").`); return; }
      if (nivel > 8) { erros.push(`Linha ${num}: no máximo 8 níveis.`); return; }
      let titulo = b[2].trim(), tipo = "";
      let semAviso = false;
      for (let marca; (marca = titulo.match(/\s*\[(atendente|humano|resposta|lojas|sem aviso)\]\s*$/i));) {
        const m2 = marca[1].toLowerCase();
        if (m2 === "sem aviso") semAviso = true; else tipo = { atendente: "HUMANO", humano: "HUMANO", resposta: "RESPOSTA", lojas: "LISTA" }[m2];
        titulo = titulo.slice(0, marca.index).trim();
      }
      if (titulo.length > 24) erros.push(`Linha ${num}: "${titulo}" tem ${titulo.length} letras; o WhatsApp aceita até 24 no botão (20 aparecem).`);
      const no = { titulo: titulo.slice(0, 24), tipo, texto: "", lojas: [], filhos: [], nivel, linha: num, semAviso };
      pilha.length = nivel; pilha[nivel - 1].filhos.push(no); pilha.push(no);
      alvo = { tipo: "no", no }; paragrafo = false;
      return;
    }
    const loja = linha.match(/^(.+?)\s*\|\s*(\S.*)$/);
    if (loja && alvo && alvo.tipo === "no") {
      const nomeL = loja[1].trim().replace(/^[-•*]\s*/, ""), destino = loja[2].trim();
      // O nome fica exatamente como foi escrito (ex.: "Loja 04- Conserta Celular").
      const l = { local: "", nome: nomeL };
      if (/^https:\/\//i.test(destino)) l.link = destino.split(/\s+/)[0];
      else if (digitos(destino).length >= 10) l.whatsapp = digitos(destino);
      else { erros.push(`Linha ${num}: depois da "|" vem o link (https://…) ou o WhatsApp da loja.`); return; }
      alvo.no.lojas.push(l);
      return;
    }
    if (!alvo) { erros.push(`Linha ${num}: comece com "BOAS-VINDAS:", "MENU:" ou um botão "> Nome".`); return; }
    if (alvo.tipo === "cfg") cfg[alvo.chave] = juntar(cfg[alvo.chave], linha);
    else alvo.no.texto = juntar(alvo.no.texto, linha);
  });
  const limpar = t => String(t || "").replace(/\n{3,}/g, "\n\n").trim();
  for (const k of Object.keys(cfg)) cfg[k] = limpar(cfg[k]);
  if (cfg._lista_simples !== undefined) { cfg.lista_simples = /^(sim|s|true|1)$/i.test(cfg._lista_simples); delete cfg._lista_simples; }
  if (cfg._texto_livre !== undefined) { cfg.texto_livre = /come[cç]o|in[ií]cio/i.test(cfg._texto_livre) ? "INICIO" : "BUSCAR"; delete cfg._texto_livre; }
  if (cfg._botoes_fim !== undefined) {
    const [a, b2, c] = cfg._botoes_fim.split("|").map(x => x.trim());
    delete cfg._botoes_fim;
    if (a) cfg.rotulo_menu = a.slice(0, 20); if (b2) cfg.rotulo_voltar = b2.slice(0, 20); if (c) cfg.rotulo_fim = c.slice(0, 20);
    for (const x of [a, b2, c]) if (x && x.length > 20) erros.push(`"${x}": os botões do fim aceitam até 20 letras.`);
  }
  const fechar = no => {
    no.texto = limpar(no.texto);
    if (!no.tipo) no.tipo = no.filhos.length ? "MENU" : no.lojas.length ? "LISTA" : "RESPOSTA";
    if (no.filhos.length && no.tipo !== "MENU") erros.push(`Linha ${no.linha}: "${no.titulo}" tem botões dentro, então não pode ser ${no.tipo === "LISTA" ? "lojas" : "resposta/atendente"}.`);
    if (no.lojas.length && no.filhos.length) erros.push(`Linha ${no.linha}: "${no.titulo}" tem lojas e botões dentro ao mesmo tempo. Separe em botões diferentes.`);
    if (no.tipo === "RESPOSTA" && !no.texto) erros.push(`Linha ${no.linha}: "${no.titulo}" não tem mensagem nem lojas embaixo.`);
    no.filhos.forEach(fechar);
  };
  raiz.filhos.forEach(fechar);
  if (!raiz.filhos.length) erros.push("O roteiro não tem nenhum botão (linhas começando com \">\").");
  return { cfg, botoes: raiz.filhos, erros };
}
export function escreverRoteiro(itens, catalogo, ligacoes, cfg, ordemLig = new Map()) {
  const out = [];
  if (cfg.saudacao) out.push("BOAS-VINDAS: " + cfg.saudacao, "");
  out.push("MENU: " + (cfg.boas_vindas || ""), "");
  out.push("DEPOIS DE CADA RESPOSTA: " + (cfg.rodape_pergunta || ZAP_PADRAO.rodape_pergunta));
  out.push(`BOTÕES DO FIM: ${cfg.rotulo_menu || ZAP_PADRAO.rotulo_menu} | ${cfg.rotulo_voltar || ZAP_PADRAO.rotulo_voltar} | ${cfg.rotulo_fim || ZAP_PADRAO.rotulo_fim}`);
  if (cfg.encerramento) out.push("ENCERRAMENTO: " + cfg.encerramento);
  out.push("RODAPÉ DAS LOJAS: " + (cfg.rodape_lista || "-"));
  out.push("QUALQUER MENSAGEM: " + (cfg.texto_livre === "INICIO" ? "mostra o começo" : "procura pelas palavras"));
  out.push("LISTAS SIMPLES: " + (cfg.lista_simples ? "sim" : "não"));
  out.push("TÍTULO DO AVISO: " + (cfg.lead_titulo || ZAP_PADRAO.lead_titulo));
  if (cfg.lead_tags) out.push("ETIQUETAS DO AVISO: " + cfg.lead_tags);
  out.push("");
  const lojasDo = id => catalogo.filter(c => (ligacoes.get(c.id) || []).includes(id)).sort((a, b) => (ordemLig.get(id + ":" + a.id) ?? 999999) - (ordemLig.get(id + ":" + b.id) ?? 999999));
  const descer = (pai, nivel) => itens.filter(i => Number(i.pai_id) === pai).sort((a, b) => (a.ordem || 0) - (b.ordem || 0) || a.id - b.id).forEach(i => {
    const marca = (i.tipo === "HUMANO" ? " [atendente]" : i.tipo === "LISTA" && !lojasDo(i.id).length ? " [lojas]" : "") + (i.tipo !== "HUMANO" && i.tipo !== "MENU" && extraDe(i).lead === false ? " [sem aviso]" : "");
    out.push(">".repeat(nivel) + " " + i.titulo + marca);
    if (i.texto) out.push(i.texto);
    for (const c of lojasDo(i.id)) out.push(`${[c.local, c.nome].filter(Boolean).join(" - ")} | ${c.link || c.whatsapp || c.telefone || ""}`);
    out.push("");
    if (i.tipo === "MENU") descer(i.id, nivel + 1);
  });
  descer(0, 1);
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

// ---------------------------------------------------------------------------
// Botpress → roteiro: lê o fluxo "Main" exportado (.bpz → bot.json) e escreve o roteiro igual,
// na mesma ordem, com os mesmos textos. O navegador já tira o código das ações (tokens) antes de enviar.
// ---------------------------------------------------------------------------
// Motor comum dos importadores: recebe o começo (mensagens + pergunta com opções) e uma função que
// resolve cada destino. Escreve o roteiro na mesma ordem, com os mesmos textos.
const VOLTA_IMPORT = /^(menu\s+(principal|pincipal|inicial|anterior)|finalizar|voltar|in[ií]cio|encerrar)$/i;
function montarRoteiro({ raiz, resolver, origem, avisoPadrao = null, tituloAviso = "", tagsAviso = "" }) {
  const ehRodape = cap => cap && cap.opcoes.length > 0 && cap.opcoes.every(x => VOLTA_IMPORT.test(x.rotulo));
  const nomeBotao = t => { t = String(t).replace(/\s+/g, " ").trim(); if ([...t].length > 24) t = t.replace(/\s*\|\s*/g, "|").replace(/\s*\/\s*/g, "/"); return [...t].slice(0, 24).join("").trim() || "Opção"; };
  const LOJA = /^([^\n]{1,100}?)\s*\n?\s*(https:\/\/\S+)\s*$/;
  const linhas = [];
  let rodape = null, encerramento = "";
  const escrever = (rot, r, nivel, caminho) => {
    const o = r.cap && !ehRodape(r.cap) ? r.cap.opcoes : [];
    if (ehRodape(r.cap) && !rodape) {
      rodape = { pergunta: r.cap.pergunta || "", rotulos: r.cap.opcoes.map(x => x.rotulo) };
      const fim = r.cap.opcoes.find(x => /^(finalizar|encerrar)/i.test(x.rotulo));
      if (fim) encerramento = resolver(fim.destino).msgs.join("\n---\n");
    }
    const lojas = [], outros = [];
    // Nome da loja num balão e o link sozinho no balão seguinte (comum no Typebot): vira uma loja só.
    const msgs = [];
    for (const m of r.msgs) { const ant = msgs.at(-1); if (ant && /^https:\/\/\S+$/.test(m) && !/\n|https?:\/\//.test(ant) && ant.length <= 100) msgs[msgs.length - 1] = ant + "\n" + m; else msgs.push(m); }
    for (const m of msgs) { const l = m.match(LOJA); if (!o.length && l && !/\n/.test(l[1].trim())) lojas.push(`${l[1].trim().replace(/[:\s]+$/, "")} | ${l[2]}`); else outros.push(m); }
    // Sem pergunta própria (ex.: Typebot), o último balão antes das opções é a mensagem dos botões.
    if (ehRodape(r.cap) && !r.cap.pergunta && outros.length > 1) { const q = outros.pop(); if (rodape && !rodape.pergunta) rodape.pergunta = q; }
    const avisa = avisoPadrao === null ? r.aviso : lojas.length > 0;
    const marca = !o.length && !avisa ? " [sem aviso]" : "";
    linhas.push(">".repeat(nivel) + " " + nomeBotao(rot) + (!o.length && !lojas.length && !outros.length ? " [resposta]" : "") + marca);
    const corpo = [...outros, ...(o.length && r.cap.pergunta ? [r.cap.pergunta] : [])].filter(Boolean);
    if (corpo.length) linhas.push(corpo.join("\n---\n"));
    else if (o.length) linhas.push("Escolha uma opção:");
    linhas.push(...lojas, "");
    if (nivel >= 8) return;
    for (const x of o) { if (caminho.has(x.destino)) continue; escrever(x.rotulo, resolver(x.destino), nivel + 1, new Set([...caminho, x.destino])); }
  };
  if (!raiz.cap || !raiz.cap.opcoes.length) throw new Error(`O fluxo do ${origem} não tem um menu com opções depois do início.`);
  for (const x of raiz.cap.opcoes) escrever(x.rotulo, resolver(x.destino), 1, new Set([x.destino]));
  let boasVindas = raiz.msgs, menu = raiz.cap.pergunta;
  if (!menu) { menu = boasVindas.at(-1) || "Escolha uma opção:"; boasVindas = boasVindas.slice(0, -1); }
  const cab = [`# Convertido do ${origem} pela DENIA. Uma linha com --- separa mensagens (cada parte vai num balão).`,
    "BOAS-VINDAS: " + (boasVindas.join("\n---\n") || "-"),
    "MENU: " + menu,
    "QUALQUER MENSAGEM: mostra o começo",
    "LISTAS SIMPLES: sim",
    "RODAPÉ DAS LOJAS: -"];
  if (rodape) {
    if (rodape.pergunta) cab.push("DEPOIS DE CADA RESPOSTA: " + rodape.pergunta);
    const r3 = rodape.rotulos.map(t => t.replace(/pincipal/i, "Principal"));
    cab.push(`BOTÕES DO FIM: ${r3.find(t => /principal|inicial|in[ií]cio/i.test(t)) || "Menu Principal"} | ${r3.find(t => /anterior|voltar/i.test(t)) || "Menu Anterior"} | ${r3.find(t => /finalizar|encerrar/i.test(t)) || "Finalizar"}`);
  }
  if (encerramento) cab.push("ENCERRAMENTO: " + encerramento);
  if (tituloAviso) cab.push("TÍTULO DO AVISO: " + tituloAviso);
  if (tagsAviso) cab.push("ETIQUETAS DO AVISO: " + tagsAviso);
  return cab.join("\n") + "\n\n" + linhas.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

// Botpress (.bpz → bot.json): fluxo "Main". O navegador já tira o código das ações (tokens) antes de enviar.
export function roteiroDoBotpress(bot) {
  const fluxos = Array.isArray(bot?.flows) ? bot.flows : [];
  const main = fluxos.find(f => f?.name === "Main") || fluxos.find(f => (f?.nodes || []).some(n => n?.type === "start"));
  if (!main) throw new Error("Não achei o fluxo principal (Main) no arquivo do Botpress.");
  const nos = new Map((main.nodes || []).map(n => [n.id, n]));
  const val = v => typeof v === "string" ? v : String(v?.dynamicValue || v?.staticValue || "");
  const ins = n => Array.isArray(n?.instructions) ? n.instructions : [];
  const textos = n => ins(n).filter(i => i.type === "content" && i.content?.type === "text").map(i => val(i.content.text).trim()).filter(Boolean);
  const proximo = n => ins(n).find(i => i.type === "transition")?.destination?.node || n?.defaultTransition?.targetNodeId || null;
  let tagsAviso = "", tituloAviso = "";
  const resolver = id => {
    const r = { msgs: [], cap: null, aviso: false };
    for (let passo = 0; id && passo < 12; passo++) {
      const n = nos.get(id);
      if (!n || n.type === "end") break;
      for (const a of ins(n).filter(i => i.type === "action")) { r.aviso = true; if (a.hashtags && !tagsAviso) tagsAviso = a.hashtags; if (a.titulo && !tituloAviso) tituloAviso = a.titulo; }
      r.msgs.push(...textos(n));
      const cap = ins(n).find(i => i.type === "capture");
      if (cap) {
        r.cap = { pergunta: val(cap.question).trim(), opcoes: (cap.transitions || []).filter(t => t?.destination?.node).map(t => ({ rotulo: String(t.label || t.condition?.payload?.match(/__CHOICE=(.+)$/)?.[1] || "").trim(), destino: t.destination.node })) };
        break;
      }
      id = proximo(n);
    }
    return r;
  };
  const inicio = nos.get(main.startNode) || [...nos.values()].find(n => n.type === "start");
  const raiz = resolver(proximo(inicio));
  const roteiro = montarRoteiro({ raiz, resolver, origem: "Botpress" });
  return roteiro.replace(/\n\n> /, (tituloAviso ? `\nTÍTULO DO AVISO: ${tituloAviso}` : "") + (tagsAviso ? `\nETIQUETAS DO AVISO: ${tagsAviso}` : "") + "\n\n> ");
}

// Typebot (Exportar → .json): grupos com balões de texto e "botões" (choice input), ligados por setas.
export function roteiroDoTypebot(tb) {
  const grupos = Array.isArray(tb?.groups) ? tb.groups : [];
  const setas = new Map((Array.isArray(tb?.edges) ? tb.edges : []).map(e => [e.id, e]));
  if (!grupos.length || !setas.size) throw new Error("Esse arquivo não parece um fluxo exportado do Typebot.");
  const porGrupo = new Map(grupos.map(g => [g.id, g]));
  const rico = n => { if (!n) return ""; if (typeof n.text === "string") return n.text; const filhos = (n.children || []).map(rico).join(""); return n.type === "a" && n.url && !filhos.includes(n.url) ? `${filhos} ${n.url}`.trim() : filhos; };
  const textoBalao = b => { const c = b.content || {}; if (Array.isArray(c.richText)) return c.richText.map(rico).join("\n").trim(); return String(c.plainText || c.html || "").replace(/<[^>]+>/g, "").trim(); };
  const destinoDa = idSeta => { const e = setas.get(idSeta); return e?.to ? `${e.to.groupId}#${e.to.blockId || ""}` : null; };
  const resolver = alvo => {
    const r = { msgs: [], cap: null, aviso: false };
    let [gid, bid] = String(alvo || "").split("#");
    for (let passo = 0; gid && passo < 15; passo++) {
      const g = porGrupo.get(gid);
      if (!g) break;
      const blocos = g.blocks || [];
      let i = bid ? Math.max(0, blocos.findIndex(b => b.id === bid)) : 0, prox = null;
      for (; i < blocos.length; i++) {
        const b = blocos[i], tipo = String(b.type || "").toLowerCase();
        if (tipo === "text" || tipo === "bubble text") { const t = textoBalao(b); if (t) r.msgs.push(t); }
        else if (tipo === "choice input" || tipo === "buttons") {
          r.cap = { pergunta: "", opcoes: (b.items || []).filter(it => it.outgoingEdgeId).map(it => ({ rotulo: String(it.content || it.title || "").trim(), destino: destinoDa(it.outgoingEdgeId) })).filter(x => x.destino && x.rotulo) };
          return r;
        }
        if (b.outgoingEdgeId) { prox = destinoDa(b.outgoingEdgeId); break; }
      }
      if (!prox && g.outgoingEdgeId) prox = destinoDa(g.outgoingEdgeId);
      if (!prox) break;
      [gid, bid] = prox.split("#");
    }
    return r;
  };
  // Começo: evento "start" (versões novas) ou o bloco "start" de um grupo (versões antigas).
  let comeco = null;
  const ev = (tb.events || []).find(e => e.type === "start");
  if (ev?.outgoingEdgeId) comeco = destinoDa(ev.outgoingEdgeId);
  if (!comeco) for (const g of grupos) { const st = (g.blocks || []).find(b => String(b.type).toLowerCase() === "start"); if (st?.outgoingEdgeId) { comeco = destinoDa(st.outgoingEdgeId); break; } }
  if (!comeco) throw new Error("Não achei o começo do fluxo do Typebot.");
  return montarRoteiro({ raiz: resolver(comeco), resolver, origem: "Typebot", avisoPadrao: "lojas" });
}

const URL_OK = u => /^https:\/\/[^\s<>"']{4,600}$/i.test(String(u || "").trim());
async function midiaDaEmpresa(env, orgId, id) {
  id = Number(id) || 0;
  if (!id) return 0;
  const x = await env.DB.prepare("SELECT id FROM plt_mk_midias WHERE id=? AND org_id=?").bind(id, orgId).first().catch(() => null);
  return x ? id : 0;
}
async function limparExtra(env, orgId, e) {
  e = e && typeof e === "object" ? e : {};
  const out = {};
  const img = await midiaDaEmpresa(env, orgId, e.imagem_id);
  if (img) out.imagem_id = img;
  const lt = cortar(e.link_texto, 20), lu = String(e.link_url || "").trim();
  if (lt || lu) {
    if (!lt || !URL_OK(lu)) return { erro: "O botão de link precisa de um nome (até 20 letras) e de um endereço que comece com https://" };
    out.link_texto = lt; out.link_url = lu;
  }
  const cartoes = [];
  for (const c of (Array.isArray(e.cartoes) ? e.cartoes : []).slice(0, 4)) {
    const x = { titulo: cortar(c?.titulo, 60), texto: cortar(c?.texto, 600) };
    const ci = await midiaDaEmpresa(env, orgId, c?.imagem_id);
    if (ci) x.imagem_id = ci;
    const clt = cortar(c?.link_texto, 20), clu = String(c?.link_url || "").trim();
    if (clt || clu) {
      if (!clt || !URL_OK(clu)) return { erro: `O botão do cartão "${x.titulo || cartoes.length + 1}" precisa de nome e de um endereço https://` };
      x.link_texto = clt; x.link_url = clu;
    }
    if (x.titulo || x.texto || x.imagem_id) cartoes.push(x);
  }
  if (cartoes.length) out.cartoes = cartoes;
  if (e.estilo === "CARTOES") out.estilo = "CARTOES";
  if (e.lead === false) out.lead = false;
  return { extra: out };
}

export async function rotasZap(request, env, k, orgId, papel, resto) {
  if (!resto.startsWith("zap/") && resto !== "zap") return null;
  const r = resto.replace(/^zap\/?/, "");
  const { json, lerCorpo, pode, auditar, sessao } = k;
  const metodo = request.method;
  const agora = k.agora(env);
  const ler = async (lim = 20000) => { const { corpo, erro } = await lerCorpo(request, lim); return erro ? { erro } : { corpo }; };
  const precisa = nivel => pode(papel, nivel) ? null : json({ erro: nivel === "ADMIN" ? "Somente administradores mudam a conexão do WhatsApp." : "Seu perfil não pode mudar o chatbot." }, 403);
  let m;
  const extra = await rotasZapExtra(request, env, k, orgId, papel, r, { json, ler, precisa, agora });
  if (extra) return extra;

  if (r === "conta" && metodo === "GET") {
    const c = await contaDa(env, orgId);
    const ult = await env.DB.prepare("SELECT MAX(criado_ms) ms FROM plt_zap_msgs WHERE org_id=? AND direcao='E'").bind(orgId).first().catch(() => null);
    const falhou = await env.DB.prepare("SELECT valor FROM plt_meta WHERE chave=?").bind("zap_assinatura_falhou_" + orgId).first().catch(() => null);
    return json(publicaConta(c, { webhook_url: new URL("/webhook/whatsapp", request.url).toString(), verify_token: pode(papel, "ADMIN") ? await tokenVerificacao(env) : "", ultima_recebida_ms: ult?.ms || null,
      assinatura_falhou_ms: Number(falhou?.valor || 0) > Number(ult?.ms || 0) ? Number(falhou.valor) : null }));
  }
  if (r === "conta" && metodo === "POST") {
    const negado = precisa("ADMIN"); if (negado) return negado;
    const { corpo, erro } = await ler(); if (erro) return erro;
    const atual = await contaDa(env, orgId);
    if (corpo.desconectar) {
      await env.DB.prepare("UPDATE plt_zap_contas SET phone_number_id=NULL, token_cifrado=NULL, segredo_cifrado=NULL, numero=NULL, atualizado_ms=? WHERE org_id=?").bind(agora, orgId).run();
      await auditar(env, request, sessao, orgId, "WHATSAPP", "Desconectou o WhatsApp do chatbot");
      return json({ ok: true });
    }
    const pnid = corpo.phone_number_id !== undefined ? digitos(corpo.phone_number_id) : atual?.phone_number_id || "";
    const token = String(corpo.token || "").trim();
    if (!/^\d{8,20}$/.test(pnid)) return json({ erro: "Cole o ID do número de telefone (Phone number ID): só números, em developers.facebook.com → seu app → WhatsApp → Configuração da API." }, 400);
    if (token && !/^[A-Za-z0-9_\-|.]{40,600}$/.test(token)) return json({ erro: "Esse não parece um token da Meta (começa com EAA…)." }, 400);
    const outra = await env.DB.prepare("SELECT org_id FROM plt_zap_contas WHERE phone_number_id=? AND org_id<>?").bind(pnid, orgId).first();
    if (outra) return json({ erro: "Esse número já está conectado em outra empresa da plataforma." }, 409);
    const tokenFinal = token || (atual?.token_cifrado ? await k.decifrar(env, atual.token_cifrado) : "");
    if (!tokenFinal) return json({ erro: "Cole o token de acesso permanente do WhatsApp." }, 400);
    let info;
    try { info = await conferirNumero(pnid, tokenFinal); } catch (e) { return json({ erro: e.message }, 400); }
    const segredo = String(corpo.app_secret || "").trim();
    if (segredo && !/^[a-f0-9]{32}$/i.test(segredo)) return json({ erro: "A Chave secreta do app tem 32 letras e números (Configurações do app → Básico)." }, 400);
    let tg = atual?.telegram_cifrado || null;
    if (corpo.telegram_token !== undefined || corpo.telegram_chat !== undefined) {
      const tt = String(corpo.telegram_token || "").trim(), tc = String(corpo.telegram_chat || "").trim();
      tg = tt && tc ? await k.cifrar(env, JSON.stringify({ token: tt, chat: tc })) : null;
    }
    await env.DB.prepare(`INSERT INTO plt_zap_contas(org_id,phone_number_id,waba_id,numero,nome_verificado,token_cifrado,segredo_cifrado,telegram_cifrado,ativo,modo,config,atualizado_ms) VALUES(?,?,?,?,?,?,?,?,1,'BOTOES','{}',?)
      ON CONFLICT(org_id) DO UPDATE SET phone_number_id=excluded.phone_number_id, waba_id=COALESCE(excluded.waba_id,waba_id), numero=excluded.numero, nome_verificado=excluded.nome_verificado, token_cifrado=excluded.token_cifrado, segredo_cifrado=COALESCE(excluded.segredo_cifrado,segredo_cifrado), telegram_cifrado=excluded.telegram_cifrado, atualizado_ms=excluded.atualizado_ms`)
      .bind(orgId, pnid, digitos(corpo.waba_id) || null, info.numero, info.nome, await k.cifrar(env, tokenFinal), segredo ? await k.cifrar(env, segredo) : null, tg, agora).run();
    await auditar(env, request, sessao, orgId, "WHATSAPP", `Conectou o WhatsApp do chatbot (${info.numero || pnid})`);
    return json({ ok: true, ...publicaConta(await contaDa(env, orgId), { qualidade: info.qualidade }) });
  }
  // Cadastro incorporado da Meta: a pessoa entra com o Facebook e escolhe o número. Com coexistência, o mesmo
  // número continua funcionando no aplicativo WhatsApp Business do celular.
  if (r === "embedded" && metodo === "GET") {
    const app = String(env.META_APP_ID || "").trim(), segredo = String(env.META_APP_SECRET || "").trim(), cfgId = await configCadastroWa(env);
    const ok = Boolean(app && segredo && cfgId);
    const falta = [!app ? "META_APP_ID" : "", !segredo ? "META_APP_SECRET" : "", !cfgId ? "config" : ""].filter(Boolean);
    return json({ disponivel: ok, app_id: ok ? app : null, config_id: ok ? cfgId : null, versao: GRAPH.split("/").pop(), falta, pode_ativar: Boolean(k.sessao?.usuario?.super_admin) });
  }
  // Administradora geral: liga a conexão pelo Facebook (coexistência) colando o ID da configuração do Cadastro
  // incorporado do WhatsApp (app da Meta → Login do Facebook para empresas → Configurações). É um ID, não um segredo.
  if (r === "embedded/ativar" && metodo === "POST") {
    if (!k.sessao?.usuario?.super_admin) return json({ erro: "Só a administradora geral da DENIA ativa a conexão pelo Facebook." }, 403);
    const { corpo, erro } = await ler(); if (erro) return erro;
    const id = digitos(corpo.config_id);
    if (corpo.config_id !== "" && !/^\d{8,25}$/.test(id)) return json({ erro: "Cole o ID da configuração (só números, como aparece no app da Meta)." }, 400);
    await env.DB.prepare("INSERT OR REPLACE INTO plt_meta(chave,valor) VALUES('meta_wa_config_id',?)").bind(id).run();
    await auditar(env, request, sessao, orgId, "INTEGRACAO", id ? "Conexão do WhatsApp pelo Facebook (coexistência) ativada" : "Conexão do WhatsApp pelo Facebook desativada");
    return json({ ok: true, ativa: Boolean(id) });
  }
  if (r === "embedded" && metodo === "POST") {
    const negado = precisa("ADMIN"); if (negado) return negado;
    const { corpo, erro } = await ler(); if (erro) return erro;
    const code = String(corpo.code || "").trim(), pnid = digitos(corpo.phone_number_id), waba = digitos(corpo.waba_id);
    if (!code || !/^\d{8,20}$/.test(pnid) || !/^\d{8,20}$/.test(waba)) return json({ erro: "A Meta não devolveu o número escolhido. Tente de novo e conclua todas as etapas da janela do Facebook." }, 400);
    const res = await concluirCadastroWa(env, k, { request, sessao, orgId, code, pnid, waba, coexistencia: Boolean(corpo.coexistencia), agora });
    return json(res.erro ? { erro: res.erro } : res, res.status || 200);
  }
  // Conectar pelo Facebook indo até a Meta e voltando (sem janela flutuante: não depende do SDK do Facebook nem de
  // bloqueador de pop-up). A volta usa o mesmo endereço já liberado no app da Meta (/api/meta/retorno).
  if (r === "embedded/iniciar" && metodo === "GET") {
    const negado = precisa("ADMIN"); if (negado) return negado;
    const app = String(env.META_APP_ID || "").trim(), segredo = String(env.META_APP_SECRET || "").trim(), cfgId = await configCadastroWa(env);
    if (!app || !segredo || !cfgId) return json({ erro: "A conexão pelo Facebook ainda não foi ativada pela administradora geral da DENIA." }, 503);
    const coex = new URL(request.url).searchParams.get("coex") === "1";
    const base = baseSite(request, env);
    const nonce = [...crypto.getRandomValues(new Uint8Array(18))].map(b => b.toString(16).padStart(2, "0")).join("");
    await env.DB.prepare("INSERT OR REPLACE INTO plt_meta(chave,valor) VALUES(?,?)").bind("zapemb_" + nonce, await k.cifrar(env, JSON.stringify({ o: orgId, u: sessao?.usuario?.id, email: sessao?.usuario?.email || null, sa: Boolean(sessao?.usuario?.super_admin), coex, base, e: agora + 20 * 60000 }))).run();
    const d = new URL(`https://www.facebook.com/${GRAPH.split("/").pop()}/dialog/oauth`);
    d.searchParams.set("client_id", app); d.searchParams.set("config_id", cfgId);
    d.searchParams.set("redirect_uri", base + "/api/meta/retorno"); d.searchParams.set("state", "zap_" + nonce);
    d.searchParams.set("response_type", "code"); d.searchParams.set("override_default_response_type", "true");
    d.searchParams.set("extras", JSON.stringify({ setup: {}, featureType: coex ? "whatsapp_business_app_onboarding" : "", sessionInfoVersion: "3" }));
    return json({ url: d.toString() });
  }
  if (r === "conta/telegram" && metodo === "POST") {
    const negado = precisa("ADMIN"); if (negado) return negado;
    const { corpo, erro } = await ler(); if (erro) return erro;
    const tt = String(corpo.telegram_token || "").trim(), tc = String(corpo.telegram_chat || "").trim();
    if (!corpo.remover && (!/^\d{5,15}:[A-Za-z0-9_-]{20,60}$/.test(tt) || !/^-?\d{3,20}$|^@[A-Za-z0-9_]{4,40}$/.test(tc))) return json({ erro: "Cole o token do bot (do @BotFather) e o ID do grupo ou da conversa." }, 400);
    // Bot próprio (ex.: o mesmo que o Botpress usava): passa a valer no lugar do bot da DENIA.
    await env.DB.prepare("INSERT INTO plt_zap_contas(org_id,telegram_cifrado,config,atualizado_ms) VALUES(?,?,'{}',?) ON CONFLICT(org_id) DO UPDATE SET telegram_cifrado=excluded.telegram_cifrado, telegram_chat=CASE WHEN excluded.telegram_cifrado IS NULL THEN telegram_chat ELSE NULL END, atualizado_ms=excluded.atualizado_ms").bind(orgId, corpo.remover ? null : await k.cifrar(env, JSON.stringify({ token: tt, chat: tc })), agora).run();
    if (!corpo.remover) {
      const z = { env, k, sim: false, conta: await contaDa(env, orgId) };
      const ok = await telegram(z, "✅ Avisos do chatbot da DENIA ligados neste grupo.");
      if (!ok) return json({ ok: true, aviso: "Salvei, mas o Telegram não aceitou a mensagem de teste. Confira se o bot está no grupo e o ID do grupo." });
    }
    return json({ ok: true });
  }
  if (r === "telegram" && metodo === "GET") {
    const c = await contaDa(env, orgId);
    const bot = (await env.DB.prepare("SELECT valor FROM plt_meta WHERE chave='tg_bot_usuario'").first().catch(() => null))?.valor || "";
    return json({ disponivel: Boolean(tokenTelegramPlataforma(env) && bot), bot, conectado: Boolean(c?.telegram_chat || c?.telegram_cifrado), grupo: c?.telegram_nome || (c?.telegram_cifrado ? "bot próprio" : ""), proprio: Boolean(c?.telegram_cifrado) });
  }
  if (r === "telegram/link" && metodo === "POST") {
    const negado = precisa("ADMIN"); if (negado) return negado;
    const bot = (await env.DB.prepare("SELECT valor FROM plt_meta WHERE chave='tg_bot_usuario'").first().catch(() => null))?.valor || "";
    if (!bot || !tokenTelegramPlataforma(env)) return json({ erro: "O bot do Telegram da plataforma ainda não foi ligado pelo administrador geral." }, 503);
    const codigo = [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(36).padStart(2, "0")).join("").slice(0, 20);
    await env.DB.prepare("INSERT OR REPLACE INTO plt_meta(chave,valor) VALUES(?,?)").bind("tg_codigo:" + codigo, JSON.stringify({ org: orgId, ate: agora + 3600000 })).run();
    return json({ grupo: `https://t.me/${bot}?startgroup=${codigo}`, privado: `https://t.me/${bot}?start=${codigo}`, codigo });
  }
  if (r === "telegram/desligar" && metodo === "POST") {
    const negado = precisa("ADMIN"); if (negado) return negado;
    await env.DB.prepare("UPDATE plt_zap_contas SET telegram_chat=NULL, telegram_nome=NULL, telegram_cifrado=NULL WHERE org_id=?").bind(orgId).run();
    return json({ ok: true });
  }
  if (r === "config" && metodo === "GET") {
    const c = await contaDa(env, orgId);
    return json({ config: lerConfig(c), modo: c?.modo || "BOTOES", ativo: c ? Boolean(c.ativo) : true, padrao: ZAP_PADRAO });
  }
  if (r === "config" && metodo === "POST") {
    const negado = precisa("AGENTE"); if (negado) return negado;
    const { corpo, erro } = await ler(); if (erro) return erro;
    const c = await contaDa(env, orgId), cfg = lerConfig(c);
    for (const [ch, v] of Object.entries(ZAP_PADRAO)) {
      if (typeof v === "string" && typeof corpo[ch] === "string") cfg[ch] = corpo[ch].slice(0, ch === "sobre" || ch.startsWith("ia_") ? 6000 : 1000);
      if (typeof v === "boolean" && typeof corpo[ch] === "boolean") cfg[ch] = corpo[ch];
      if (typeof v === "number" && corpo[ch] != null) cfg[ch] = Math.max(0, Math.min(5000, Number(corpo[ch]) || 0));
    }
    if (!["gpt-5-nano", "gpt-5-mini", "gpt-4o-mini", "gpt-4.1-mini"].includes(cfg.modelo_ia)) cfg.modelo_ia = "gpt-5-nano";
    if (cfg.exibicao_inicio !== "NUMERADO") cfg.exibicao_inicio = "AUTO";
    if (!fusoValido(cfg.fuso)) cfg.fuso = "America/Sao_Paulo";
    if (cfg.texto_livre !== "INICIO") cfg.texto_livre = "BUSCAR";
    if (!["todas", "conversa", "nao"].includes(cfg.telegram_msgs)) cfg.telegram_msgs = "nao";
    delete cfg.telegram_mensagens;
    for (const [ch, pad] of [["rotulo_menu", "🏠 Menu inicial"], ["rotulo_voltar", "⬅️ Voltar"], ["rotulo_fim", "✅ Finalizar"]]) cfg[ch] = cortar(cfg[ch], 20) || pad;
    cfg.rodape_pergunta = cortar(cfg.rodape_pergunta, 300) || ZAP_PADRAO.rodape_pergunta;
    if (corpo.imagem_inicio !== undefined) cfg.imagem_inicio = String(corpo.imagem_inicio ?? "");
    cfg.imagem_inicio = String(await midiaDaEmpresa(env, orgId, cfg.imagem_inicio) || "");
    cfg.lead_titulo = cortar(cfg.lead_titulo, 80) || ZAP_PADRAO.lead_titulo;
    cfg.lead_tags = cortar(cfg.lead_tags, 120);
    const modo = ["BOTOES", "MISTO", "IA"].includes(corpo.modo) ? corpo.modo : c?.modo || "BOTOES";
    if (modo !== "BOTOES" && k.acesso && modoPermitido(modo, k.acesso.recursos) !== modo) return json({ erro: modo === "IA" ? "A IA completa faz parte do plano Start ou superior. Atualize em Plano e pagamento." : "A IA no chatbot faz parte de um plano superior. Atualize em Plano e pagamento.", codigo: "PLANO_RECURSO" }, 402);
    if (!["gpt-5-mini", "gpt-5-nano", "gpt-4o-mini", "gpt-4.1-mini", "gpt-4.1"].includes(cfg.modelo_conversa)) cfg.modelo_conversa = "gpt-5-mini";
    const ativo = typeof corpo.ativo === "boolean" ? (corpo.ativo ? 1 : 0) : c ? c.ativo : 1;
    await env.DB.prepare("INSERT INTO plt_zap_contas(org_id,config,modo,ativo,atualizado_ms) VALUES(?,?,?,?,?) ON CONFLICT(org_id) DO UPDATE SET config=excluded.config, modo=excluded.modo, ativo=excluded.ativo, atualizado_ms=excluded.atualizado_ms").bind(orgId, JSON.stringify(cfg), modo, ativo, agora).run();
    await auditar(env, request, sessao, orgId, "CHATBOT", `Mensagens e modo do atendimento (${modo === "IA" ? "IA de atendimento" : modo === "MISTO" ? "botões + IA" : "só botões"}${ativo ? "" : ", desligado"})`);
    return json({ ok: true, config: cfg, modo, ativo: Boolean(ativo) });
  }
  if (r === "itens" && metodo === "GET") {
    const [itens, catalogo, lig] = await env.DB.batch([
      env.DB.prepare("SELECT * FROM plt_zap_itens WHERE org_id=? ORDER BY pai_id, ordem, id").bind(orgId),
      env.DB.prepare("SELECT * FROM plt_zap_catalogo WHERE org_id=? ORDER BY nome").bind(orgId),
      env.DB.prepare("SELECT ci.catalogo_id, ci.item_id FROM plt_zap_cat_itens ci JOIN plt_zap_catalogo c ON c.id=ci.catalogo_id WHERE c.org_id=? ORDER BY ci.item_id, COALESCE(ci.ordem, 999999), c.destaque DESC, c.nome").bind(orgId)
    ]);
    // Ordem das lojas em cada botão (a mesma em que o cliente recebe).
    const ordemLojas = {};
    for (const x of lig?.results || []) (ordemLojas[x.item_id] = ordemLojas[x.item_id] || []).push(x.catalogo_id);
    const porCat = new Map();
    for (const x of lig?.results || []) { if (!porCat.has(x.catalogo_id)) porCat.set(x.catalogo_id, []); porCat.get(x.catalogo_id).push(x.item_id); }
    // Endereço das imagens (só para a prévia no painel).
    const kz = { env, k };
    const lista = await Promise.all((itens?.results || []).map(async i => {
      const ex = extraDe(i);
      const urls = {};
      for (const id of [ex.imagem_id, ...(Array.isArray(ex.cartoes) ? ex.cartoes.map(c => c.imagem_id) : [])].filter(Boolean)) urls[id] = await urlImagem({ ...kz, sim: true }, id);
      return { ...i, extra: ex, imagens: urls };
    }));
    const cfgItens = lerConfig(await contaDa(env, orgId));
    return json({ itens: lista, ordem_lojas: ordemLojas, catalogo: (catalogo?.results || []).map(c => ({ ...c, itens: porCat.get(c.id) || [] })),
      inicio: { imagem_id: Number(cfgItens.imagem_inicio) || 0, imagem: Number(cfgItens.imagem_inicio) ? await urlImagem({ ...kz, sim: true }, cfgItens.imagem_inicio) : "" } });
  }
  if (r === "itens" && metodo === "POST") {
    const negado = precisa("AGENTE"); if (negado) return negado;
    const { corpo, erro } = await ler(); if (erro) return erro;
    const tipo = TIPOS.includes(corpo.tipo) ? corpo.tipo : "RESPOSTA";
    const titulo = cortar(k.txt(corpo.titulo, 60), 24);
    if (!titulo) return json({ erro: "Dê um nome à opção (até 24 letras: é o texto do botão)." }, 400);
    const pai = Number(corpo.pai_id) || 0;
    if (pai) { const p = await env.DB.prepare("SELECT tipo FROM plt_zap_itens WHERE id=? AND org_id=?").bind(pai, orgId).first(); if (!p || p.tipo !== "MENU") return json({ erro: "A opção só pode ficar dentro de um submenu." }, 400); }
    if (Number(corpo.id) && pai === Number(corpo.id)) return json({ erro: "Uma opção não pode ficar dentro dela mesma." }, 400);
    let extra = null;
    if (corpo.extra !== undefined) {
      const { extra: limpo, erro: errExtra } = await limparExtra(env, orgId, corpo.extra);
      if (errExtra) return json({ erro: errExtra }, 400);
      extra = JSON.stringify(limpo);
    }
    const campos = [pai, tipo, titulo, k.txt(corpo.descricao, 72), k.txt(corpo.texto, 3000), k.txt(corpo.palavras, 500), Number(corpo.ordem) || 0, corpo.ativo === false ? 0 : 1, corpo.exibicao === "NUMERADO" ? "NUMERADO" : "AUTO"];
    let id = Number(corpo.id) || 0;
    if (id) { const x = await env.DB.prepare("UPDATE plt_zap_itens SET pai_id=?, tipo=?, titulo=?, descricao=?, texto=?, palavras=?, ordem=?, ativo=?, exibicao=?, extra=COALESCE(?, extra) WHERE id=? AND org_id=?").bind(...campos, extra, id, orgId).run(); if (!x.meta.changes) return json({ erro: "Opção não encontrada." }, 404); }
    else id = (await env.DB.prepare("INSERT INTO plt_zap_itens(pai_id,tipo,titulo,descricao,texto,palavras,ordem,ativo,exibicao,extra,org_id) VALUES(?,?,?,?,?,?,?,?,?,?,?) RETURNING id").bind(...campos, extra, orgId).first())?.id;
    return json({ ok: true, id });
  }
  // Roteiro em texto: copiar o fluxo atual ou colar um fluxo inteiro (substitui os botões).
  if (r === "roteiro" && metodo === "GET") {
    const c = await contaDa(env, orgId);
    const [itens, catalogo, lig] = await env.DB.batch([
      env.DB.prepare("SELECT * FROM plt_zap_itens WHERE org_id=? ORDER BY pai_id, ordem, id").bind(orgId),
      env.DB.prepare("SELECT * FROM plt_zap_catalogo WHERE org_id=? AND ativo=1 ORDER BY destaque DESC, nome").bind(orgId),
      env.DB.prepare("SELECT ci.catalogo_id, ci.item_id, ci.ordem FROM plt_zap_cat_itens ci JOIN plt_zap_catalogo c ON c.id=ci.catalogo_id WHERE c.org_id=?").bind(orgId)
    ]);
    const ordemLig = new Map((lig?.results || []).map(x => [x.item_id + ":" + x.catalogo_id, x.ordem ?? 999999]));
    const ligacoes = new Map();
    for (const x of lig?.results || []) { if (!ligacoes.has(x.catalogo_id)) ligacoes.set(x.catalogo_id, []); ligacoes.get(x.catalogo_id).push(x.item_id); }
    return json({ roteiro: escreverRoteiro(itens?.results || [], catalogo?.results || [], ligacoes, lerConfig(c), ordemLig) });
  }
  if (r === "roteiro" && metodo === "POST") {
    const negado = precisa("AGENTE"); if (negado) return negado;
    const { corpo, erro } = await ler(400000); if (erro) return erro;
    const lido = lerRoteiro(corpo.roteiro);
    if (lido.erros.length) return json({ erro: "O roteiro tem pontos para corrigir.", erros: lido.erros.slice(0, 30) }, 400);
    const conta = lido.erros.length ? null : await contaDa(env, orgId);
    const ja = await env.DB.prepare("SELECT COUNT(*) n FROM plt_zap_itens WHERE org_id=?").bind(orgId).first();
    if (Number(ja?.n) && !corpo.substituir) return json({ erro: "Já existe um fluxo. Marque \"Substituir o fluxo atual\" para trocar.", codigo: "TEM_FLUXO" }, 409);
    if (corpo.previa) {
      const conta2 = n => n.reduce((t, x) => t + 1 + conta2(x.filhos), 0);
      const lojas = n => n.reduce((t, x) => t + x.lojas.length + lojas(x.filhos), 0);
      return json({ ok: true, botoes: conta2(lido.botoes), lojas: lojas(lido.botoes), cfg: lido.cfg });
    }
    // Troca os botões (as lojas ficam no cadastro e são reaproveitadas pelo link ou pelo nome).
    await env.DB.batch([
      env.DB.prepare("DELETE FROM plt_zap_cat_itens WHERE item_id IN (SELECT id FROM plt_zap_itens WHERE org_id=?)").bind(orgId),
      env.DB.prepare("DELETE FROM plt_zap_itens WHERE org_id=?").bind(orgId)
    ]);
    const existentes = await linhasDe(env, "SELECT id, nome, local, link, whatsapp FROM plt_zap_catalogo WHERE org_id=?", orgId);
    const chaveLoja = l => norm([l.local, l.nome].filter(Boolean).join(" ")).replace(/[^a-z0-9]+/g, " ").trim();
    const porLink = new Map(existentes.filter(c => c.link).map(c => [c.link, c.id]));
    const porNome = new Map(existentes.map(c => [chaveLoja(c), c.id]));
    let nBotoes = 0, nLojas = 0;
    const ligar = [];
    const criar = async (lista, pai) => {
      let ordem = 0;
      for (const no of lista) {
        const id = (await env.DB.prepare("INSERT INTO plt_zap_itens(org_id,pai_id,tipo,titulo,texto,palavras,ordem,ativo,exibicao,extra) VALUES(?,?,?,?,?,?,?,1,'AUTO',?) RETURNING id")
          .bind(orgId, pai, no.tipo, no.titulo, cortar(no.texto, 3000), "", ++ordem, JSON.stringify(no.semAviso ? { lead: false } : {})).first()).id;
        nBotoes++;
        let posLoja = 0;
        for (const l of no.lojas) {
          // Mesmo link = mesma loja. Com link diferente (outra mensagem pronta), fica um contato separado.
          let cid = l.link ? porLink.get(l.link) : porNome.get(chaveLoja(l));
          if (!cid) {
            cid = (await env.DB.prepare("INSERT INTO plt_zap_catalogo(org_id,nome,local,link,whatsapp,destaque,ativo) VALUES(?,?,?,?,?,0,1) RETURNING id").bind(orgId, cortar(l.nome, 100), cortar(l.local, 80), l.link || null, l.whatsapp || null).first()).id;
            if (l.link) porLink.set(l.link, cid);
            if (!porNome.has(chaveLoja(l))) porNome.set(chaveLoja(l), cid);
            nLojas++;
          } else await env.DB.prepare("UPDATE plt_zap_catalogo SET ativo=1 WHERE id=? AND org_id=?").bind(cid, orgId).run();
          ligar.push(env.DB.prepare("INSERT OR IGNORE INTO plt_zap_cat_itens(catalogo_id,item_id,ordem) VALUES(?,?,?)").bind(cid, id, ++posLoja));
          if (ligar.length >= 80) await env.DB.batch(ligar.splice(0));
        }
        await criar(no.filhos, id);
      }
    };
    await criar(lido.botoes, 0);
    if (ligar.length) await env.DB.batch(ligar);
    if (Object.keys(lido.cfg).length) {
      const cfg = lerConfig(conta);
      for (const [ch, v] of Object.entries(lido.cfg)) cfg[ch] = typeof v === "string" ? cortar(v, 1500) : v;
      // Com boas-vindas própria, qualquer mensagem do cliente mostra o começo (como no Botpress).
      if (lido.cfg.saudacao && lido.cfg.texto_livre === undefined) cfg.texto_livre = "INICIO";
      await env.DB.prepare("INSERT INTO plt_zap_contas(org_id,config,modo,ativo,atualizado_ms) VALUES(?,?,'BOTOES',1,?) ON CONFLICT(org_id) DO UPDATE SET config=excluded.config, atualizado_ms=excluded.atualizado_ms").bind(orgId, JSON.stringify(cfg), agora).run();
    }
    await auditar(env, request, sessao, orgId, "CHATBOT", `Roteiro aplicado: ${nBotoes} botão(ões), ${nLojas} loja(s) nova(s)`);
    return json({ ok: true, botoes: nBotoes, lojas_novas: nLojas });
  }
  // Arquivo do Botpress (sem o código das ações): devolve o roteiro para conferir e aplicar.
  if (r === "botpress" && metodo === "POST") {
    const negado = precisa("AGENTE"); if (negado) return negado;
    const { corpo, erro } = await ler(3000000); if (erro) return erro;
    try { return json({ ok: true, roteiro: corpo.typebot ? roteiroDoTypebot(corpo.typebot) : roteiroDoBotpress(corpo.bot) }); }
    catch (e) { return json({ erro: e.message || "Não consegui ler o arquivo do Botpress." }, 400); }
  }
  // Reordenar os botões de um bloco (a ordem em que o cliente vê).
  // Ordem das lojas dentro de um botão (a mesma em que o cliente recebe): ids na ordem nova.
  const mOrdLoja = r.match(/^itens\/(\d+)\/lojas-ordem$/);
  if (mOrdLoja && metodo === "POST") {
    const negado = precisa("AGENTE"); if (negado) return negado;
    const { corpo, erro } = await ler(); if (erro) return erro;
    const itemId = Number(mOrdLoja[1]);
    const item = await env.DB.prepare("SELECT id, titulo FROM plt_zap_itens WHERE id=? AND org_id=?").bind(itemId, orgId).first();
    if (!item) return json({ erro: "Botão não encontrado." }, 404);
    const ids = [...new Set((Array.isArray(corpo.ids) ? corpo.ids : []).map(Number).filter(Boolean))].slice(0, 500);
    if (ids.length) await env.DB.batch(ids.map((cid, n) => env.DB.prepare("UPDATE plt_zap_cat_itens SET ordem=? WHERE item_id=? AND catalogo_id=? AND catalogo_id IN (SELECT id FROM plt_zap_catalogo WHERE org_id=?)").bind(n + 1, itemId, cid, orgId)));
    await auditar(env, request, sessao, orgId, "CHATBOT", `Ordem das lojas do botão "${item.titulo}"`);
    return json({ ok: true });
  }
  if (r === "itens/ordem" && metodo === "POST") {
    const negado = precisa("AGENTE"); if (negado) return negado;
    const { corpo, erro } = await ler(); if (erro) return erro;
    const ids = (Array.isArray(corpo.ids) ? corpo.ids : []).map(Number).filter(Boolean).slice(0, 200);
    if (ids.length) await env.DB.batch(ids.map((id, n) => env.DB.prepare("UPDATE plt_zap_itens SET ordem=? WHERE id=? AND org_id=?").bind(n + 1, id, orgId)));
    return json({ ok: true });
  }
  // Imagem do fluxo (foto do produto, banner, mapa…): já chega reduzida pelo navegador.
  if (r === "midia" && metodo === "POST") {
    const negado = precisa("AGENTE"); if (negado) return negado;
    const { corpo, erro } = await ler(1600000); if (erro) return erro;
    const m2 = String(corpo.dados || "").match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!m2) return json({ erro: "Envie uma foto (JPG, PNG ou WEBP)." }, 400);
    if (m2[2].length > 1500000) return json({ erro: "A foto é grande demais. Use uma de até 1 MB." }, 413);
    const n = await env.DB.prepare("INSERT INTO plt_mk_midias(org_id,mime,dados,prompt,criado_ms) VALUES(?,?,?,?,?) RETURNING id").bind(orgId, m2[1], m2[2], "chatbot", agora).first();
    return json({ ok: true, id: n.id, url: await urlImagem({ env, k, sim: true }, n.id) });
  }
  if ((m = r.match(/^itens\/(\d{1,12})\/excluir$/)) && metodo === "POST") {
    const negado = precisa("AGENTE"); if (negado) return negado;
    const id = Number(m[1]);
    const filhos = await env.DB.prepare("SELECT COUNT(*) n FROM plt_zap_itens WHERE pai_id=? AND org_id=?").bind(id, orgId).first();
    if (Number(filhos?.n)) return json({ erro: "Esse submenu tem opções dentro. Exclua ou mova as opções primeiro." }, 409);
    await env.DB.batch([env.DB.prepare("DELETE FROM plt_zap_cat_itens WHERE item_id=? AND item_id IN (SELECT id FROM plt_zap_itens WHERE org_id=?)").bind(id, orgId), env.DB.prepare("DELETE FROM plt_zap_itens WHERE id=? AND org_id=?").bind(id, orgId)]);
    return json({ ok: true });
  }
  if (r === "catalogo" && metodo === "POST") {
    const negado = precisa("AGENTE"); if (negado) return negado;
    const { corpo, erro } = await ler(); if (erro) return erro;
    const nome = k.txt(corpo.nome, 80);
    if (!nome) return json({ erro: "Dê o nome." }, 400);
    const link = String(corpo.link || "").trim();
    if (link && !URL_OK(link)) return json({ erro: "O link da loja precisa começar com https:// (ex.: https://tinyurl.com/minha-loja)." }, 400);
    const campos = [nome, k.txt(corpo.telefone, 30), k.txt(corpo.whatsapp, 30), k.txt(corpo.local, 80), k.txt(corpo.descricao, 300), corpo.destaque ? 1 : 0, corpo.ativo === false ? 0 : 1, link.slice(0, 600) || null];
    let id = Number(corpo.id) || 0;
    if (id) { const x = await env.DB.prepare("UPDATE plt_zap_catalogo SET nome=?, telefone=?, whatsapp=?, local=?, descricao=?, destaque=?, ativo=?, link=? WHERE id=? AND org_id=?").bind(...campos, id, orgId).run(); if (!x.meta.changes) return json({ erro: "Não encontrado." }, 404); }
    else id = (await env.DB.prepare("INSERT INTO plt_zap_catalogo(nome,telefone,whatsapp,local,descricao,destaque,ativo,link,org_id) VALUES(?,?,?,?,?,?,?,?,?) RETURNING id").bind(...campos, orgId).first())?.id;
    const validos = new Set((await linhasDe(env, "SELECT id FROM plt_zap_itens WHERE org_id=? AND tipo='LISTA'", orgId)).map(x => x.id));
    const itens = [...new Set((Array.isArray(corpo.itens) ? corpo.itens : []).map(Number))].filter(x => validos.has(x)).slice(0, 80);
    // Mantém a posição da loja em cada opção (a ordem em que o cliente vê); novas ligações vão para o fim.
    const antes = new Map((await linhasDe(env, "SELECT item_id, ordem FROM plt_zap_cat_itens WHERE catalogo_id=?", id)).map(x => [x.item_id, x.ordem]));
    await env.DB.batch([env.DB.prepare("DELETE FROM plt_zap_cat_itens WHERE catalogo_id=?").bind(id), ...itens.map(i => env.DB.prepare("INSERT OR IGNORE INTO plt_zap_cat_itens(catalogo_id,item_id,ordem) VALUES(?,?,?)").bind(id, i, antes.get(i) ?? null))]);
    return json({ ok: true, id });
  }
  if ((m = r.match(/^catalogo\/(\d{1,12})\/excluir$/)) && metodo === "POST") {
    const negado = precisa("AGENTE"); if (negado) return negado;
    const x = await env.DB.prepare("DELETE FROM plt_zap_catalogo WHERE id=? AND org_id=?").bind(Number(m[1]), orgId).run();
    if (x.meta.changes) await env.DB.prepare("DELETE FROM plt_zap_cat_itens WHERE catalogo_id=?").bind(Number(m[1])).run();
    return json({ ok: true });
  }
  // Modelos prontos: monta o menu inicial com um toque (não apaga nada que já exista).
  if (r === "modelo" && metodo === "POST") {
    const negado = precisa("AGENTE"); if (negado) return negado;
    const { corpo, erro } = await ler(); if (erro) return erro;
    const ja = await env.DB.prepare("SELECT COUNT(*) n FROM plt_zap_itens WHERE org_id=?").bind(orgId).first();
    if (Number(ja?.n)) return json({ erro: "O menu já tem opções. O modelo só pode ser usado num menu vazio." }, 409);
    const MODELOS = {
      shopping: [["MENU", "🛍️ Produtos", "O que você procura?", "comprar, produto, loja, vende"], ["MENU", "🔧 Serviços", "Qual serviço você precisa?", "conserto, servico, assistencia, reparo"], ["HUMANO", "💬 Falar com alguém", "", ""]],
      servicos: [["MENU", "📋 Nossos serviços", "Qual serviço você precisa?", "servico, orcamento, preco"], ["RESPOSTA", "📍 Endereço e horário", "Escreva aqui o endereço e o horário de atendimento.", "endereco, onde fica, horario, abre, fecha, localizacao"], ["HUMANO", "💬 Falar com atendente", "", ""]],
      restaurante: [["RESPOSTA", "📖 Cardápio", "Veja o cardápio: (cole o link aqui)", "cardapio, menu, pratos, preco"], ["RESPOSTA", "🛵 Delivery", "Fazemos entrega! Peça por: (link ou explicação)", "entrega, delivery, pedido, pedir"], ["RESPOSTA", "📍 Endereço e horário", "Escreva aqui o endereço e o horário.", "endereco, horario, abre, fecha, onde"], ["HUMANO", "💬 Falar com atendente", "", ""]]
    };
    const lista = MODELOS[corpo.tipo] || MODELOS.servicos;
    await env.DB.batch(lista.map(([tipo, titulo, texto, palavras], i) => env.DB.prepare("INSERT INTO plt_zap_itens(org_id,pai_id,tipo,titulo,texto,palavras,ordem,ativo) VALUES(?,0,?,?,?,?,?,1)").bind(orgId, tipo, titulo, texto, palavras, i + 1)));
    if (corpo.tipo === "shopping") {
      const c = await contaDa(env, orgId), cfg = lerConfig(c);
      cfg.rotulo_catalogo = "lojas"; cfg.rodape_lista = "É só chamar a loja no WhatsApp e dizer que veio pelo nosso guia. 😉";
      await env.DB.prepare("INSERT INTO plt_zap_contas(org_id,config,atualizado_ms) VALUES(?,?,?) ON CONFLICT(org_id) DO UPDATE SET config=excluded.config").bind(orgId, JSON.stringify(cfg), agora).run();
    }
    await auditar(env, request, sessao, orgId, "CHATBOT", `Menu criado pelo modelo "${corpo.tipo || "servicos"}"`);
    return json({ ok: true });
  }
  // Planilha: nome; telefone; whatsapp; local; descricao; e as opções em que aparece. As colunas
  // "produtos" e "servicos" (separadas por vírgula) viram opções dentro dos submenus Produtos e Serviços;
  // a coluna "opcoes" (ou "categorias") vira opções no menu "Categorias".
  if (r === "importar" && metodo === "POST") {
    const negado = precisa("AGENTE"); if (negado) return negado;
    const { corpo, erro } = await ler(900000); if (erro) return erro;
    const linhas = (Array.isArray(corpo.linhas) ? corpo.linhas : []).slice(0, 2000);
    const itens = await linhasDe(env, "SELECT id, pai_id, tipo, titulo FROM plt_zap_itens WHERE org_id=?", orgId);
    const sem = s => norm(s).replace(/[^a-z0-9]+/g, " ").trim();
    const menus = { produtos: null, servicos: null, opcoes: null };
    const achaMenu = async (chave, rotulo, palavras) => {
      if (menus[chave]) return menus[chave];
      let x = itens.find(i => i.tipo === "MENU" && i.pai_id === 0 && sem(i.titulo).includes(chave === "opcoes" ? "categ" : chave.slice(0, 7)));
      if (!x) { const id = (await env.DB.prepare("INSERT INTO plt_zap_itens(org_id,pai_id,tipo,titulo,texto,palavras,ordem,ativo) VALUES(?,0,'MENU',?,?,?,?,1) RETURNING id").bind(orgId, rotulo, "Escolha uma opção:", palavras, itens.length + 1).first()).id; x = { id, pai_id: 0, tipo: "MENU", titulo: rotulo }; itens.push(x); }
      return (menus[chave] = x.id);
    };
    const cache = new Map(itens.filter(i => i.tipo === "LISTA").map(i => [i.pai_id + "|" + sem(i.titulo), i.id]));
    const catalogo = new Map((await linhasDe(env, "SELECT id, nome FROM plt_zap_catalogo WHERE org_id=?", orgId)).map(c => [sem(c.nome), c.id]));
    let total = 0, novas = 0;
    const st = [];
    for (const l of linhas) {
      const nome = k.txt(l.nome || l.loja, 80);
      if (!nome) continue;
      const ids = [];
      for (const [chave, rotulo, palavras] of [["produtos", "🛍️ Produtos", "comprar, produto, loja"], ["servicos", "🔧 Serviços", "conserto, servico, assistencia"], ["opcoes", "📂 Categorias", ""]]) {
        const valores = String(l[chave] || (chave === "opcoes" ? l.categorias : "") || "").split(/[,;|]/).map(x => cortar(k.txt(x, 60), 24)).filter(Boolean);
        if (!valores.length) continue;
        const pai = await achaMenu(chave, rotulo, palavras);
        for (const v of valores) {
          const kk = pai + "|" + sem(v);
          if (!cache.has(kk)) { cache.set(kk, (await env.DB.prepare("INSERT INTO plt_zap_itens(org_id,pai_id,tipo,titulo,palavras,ordem,ativo) VALUES(?,?,'LISTA',?,'',0,1) RETURNING id").bind(orgId, pai, v).first()).id); novas++; }
          ids.push(cache.get(kk));
        }
      }
      let id = catalogo.get(sem(nome));
      const linkL = String(l.link || "").trim();
      const dados = [k.txt(l.telefone, 30), k.txt(l.whatsapp, 30), k.txt(l.local, 80), k.txt(l.descricao, 300), URL_OK(linkL) ? linkL.slice(0, 600) : ""];
      if (id) st.push(env.DB.prepare("UPDATE plt_zap_catalogo SET telefone=COALESCE(NULLIF(?,''),telefone), whatsapp=COALESCE(NULLIF(?,''),whatsapp), local=COALESCE(NULLIF(?,''),local), descricao=COALESCE(NULLIF(?,''),descricao), link=COALESCE(NULLIF(?,''),link) WHERE id=?").bind(...dados, id));
      else { id = (await env.DB.prepare("INSERT INTO plt_zap_catalogo(org_id,nome,telefone,whatsapp,local,descricao,link,destaque,ativo) VALUES(?,?,?,?,?,?,NULLIF(?,''),0,1) RETURNING id").bind(orgId, nome, ...dados).first()).id; catalogo.set(sem(nome), id); }
      for (const i of ids) st.push(env.DB.prepare("INSERT OR IGNORE INTO plt_zap_cat_itens(catalogo_id,item_id) VALUES(?,?)").bind(id, i));
      total++;
      if (st.length >= 80) await env.DB.batch(st.splice(0));
    }
    if (st.length) await env.DB.batch(st);
    await auditar(env, request, sessao, orgId, "CHATBOT", `Planilha importada: ${total} contato(s), ${novas} opção(ões) nova(s)`);
    return json({ ok: true, contatos: total, opcoes_novas: novas });
  }
  if (r === "stats" && metodo === "GET") {
    const q = new URL(request.url).searchParams;
    const de = q.get("de"), ate = q.get("ate");
    const ini = /^\d{4}-\d{2}-\d{2}$/.test(de || "") ? Date.parse(de + "T03:00:00Z") : agora - 30 * 86400000;
    const fim = /^\d{4}-\d{2}-\d{2}$/.test(ate || "") ? Date.parse(ate + "T03:00:00Z") + 86400000 : agora + 1;
    const dia = "strftime('%Y-%m-%d', (criado_ms - 10800000)/1000, 'unixepoch')";
    const [porDia, porItem, porVia, contatos, horas, msgs, entregas, msgsDia, clientesDia, novos] = await env.DB.batch([
      env.DB.prepare(`SELECT ${dia} dia, COUNT(*) n FROM plt_zap_buscas WHERE org_id=? AND criado_ms>=? AND criado_ms<? GROUP BY dia ORDER BY dia`).bind(orgId, ini, fim),
      env.DB.prepare("SELECT item_id, caminho, COUNT(*) n, MAX(tipo) tipo, SUM(CASE WHEN resultados=0 AND tipo='LISTA' THEN 1 ELSE 0 END) sem FROM plt_zap_buscas WHERE org_id=? AND criado_ms>=? AND criado_ms<? GROUP BY item_id ORDER BY n DESC LIMIT 20").bind(orgId, ini, fim),
      env.DB.prepare("SELECT via, COUNT(*) n FROM plt_zap_buscas WHERE org_id=? AND criado_ms>=? AND criado_ms<? GROUP BY via").bind(orgId, ini, fim),
      env.DB.prepare("SELECT COUNT(DISTINCT telefone) n FROM plt_zap_msgs WHERE org_id=? AND direcao='E' AND criado_ms>=? AND criado_ms<?").bind(orgId, ini, fim),
      env.DB.prepare("SELECT CAST(strftime('%w', (criado_ms - 10800000)/1000, 'unixepoch') AS INTEGER) d, CAST(strftime('%H', (criado_ms - 10800000)/1000, 'unixepoch') AS INTEGER) h, COUNT(*) n FROM plt_zap_msgs WHERE org_id=? AND direcao='E' AND criado_ms>=? AND criado_ms<? GROUP BY d, h").bind(orgId, ini, fim),
      env.DB.prepare("SELECT direcao, origem, COUNT(*) n FROM plt_zap_msgs WHERE org_id=? AND criado_ms>=? AND criado_ms<? GROUP BY direcao, origem").bind(orgId, ini, fim),
      env.DB.prepare("SELECT status, COUNT(*) n FROM plt_zap_msgs WHERE org_id=? AND direcao='S' AND criado_ms>=? AND criado_ms<? GROUP BY status").bind(orgId, ini, fim),
      env.DB.prepare(`SELECT ${dia} dia, COUNT(*) n FROM plt_zap_msgs WHERE org_id=? AND direcao='E' AND criado_ms>=? AND criado_ms<? GROUP BY dia ORDER BY dia`).bind(orgId, ini, fim),
      // Cada cliente num dia é uma conversa (não importa quantas mensagens mandou).
      env.DB.prepare(`SELECT ${dia} dia, COUNT(DISTINCT telefone) n FROM plt_zap_msgs WHERE org_id=? AND direcao='E' AND criado_ms>=? AND criado_ms<? GROUP BY dia ORDER BY dia`).bind(orgId, ini, fim),
      env.DB.prepare("SELECT COUNT(DISTINCT m.telefone) n FROM plt_zap_msgs m WHERE m.org_id=? AND m.direcao='E' AND m.criado_ms>=? AND m.criado_ms<? AND NOT EXISTS (SELECT 1 FROM plt_zap_msgs o WHERE o.org_id=m.org_id AND o.telefone=m.telefone AND o.direcao='E' AND o.criado_ms<?)").bind(orgId, ini, fim, ini)
    ]);
    const horarios = Array.from({ length: 7 }, () => Array(24).fill(0));
    for (const x of horas?.results || []) if (horarios[x.d]) horarios[x.d][x.h] = x.n;
    const M = {}; for (const x of msgs?.results || []) M[x.direcao + ":" + x.origem] = x.n;
    const E = {}; for (const x of entregas?.results || []) E[x.status || "?"] = x.n;
    const enviadas = Object.values(E).reduce((s, n) => s + n, 0);
    return json({
      buscas_por_dia: porDia?.results || [], mensagens_por_dia: msgsDia?.results || [], clientes_por_dia: clientesDia?.results || [],
      conversas: contarConversas(((await env.DB.prepare("SELECT telefone, criado_ms ms FROM plt_zap_msgs WHERE org_id=? AND direcao='E' AND criado_ms>=? AND criado_ms<?").bind(orgId, ini, fim).all())?.results || [])).length,
      novos: Number(novos?.results?.[0]?.n || 0),
      ultimas_24h: await (async () => { const l = (await env.DB.prepare("SELECT telefone, criado_ms ms FROM plt_zap_msgs WHERE org_id=? AND direcao='E' AND criado_ms>=?").bind(orgId, agora - 86400000).all())?.results || []; return { clientes: new Set(l.map(x => x.telefone)).size, mensagens: l.length }; })(),
      hoje: Number((await env.DB.prepare("SELECT COUNT(DISTINCT telefone) n FROM plt_zap_msgs WHERE org_id=? AND direcao='E' AND criado_ms>=?").bind(orgId, inicioDoDia(agora)).first())?.n || 0), por_opcao: porItem?.results || [], por_via: porVia?.results || [], contatos: Number(contatos?.results?.[0]?.n || 0), horarios,
      mensagens: { recebidas: M["E:CLIENTE"] || 0, robo: M["S:ROBO"] || 0, ia: M["S:IA"] || 0, equipe: M["S:EQUIPE"] || 0 },
      entregas: { enviadas, entregues: (E.DELIVERED || 0) + (E.READ || 0), lidas: E.READ || 0, falhas: (E.FAILED || 0) + (E.FALHOU || 0), taxa: enviadas ? Math.round((((E.DELIVERED || 0) + (E.READ || 0)) / enviadas) * 1000) / 10 : null },
      total_buscas: (porDia?.results || []).reduce((s, x) => s + x.n, 0)
    });
  }
  if (r === "conversas" && metodo === "GET") {
    const busca = String(new URL(request.url).searchParams.get("q") || "").trim().slice(0, 60);
    const lista = await linhasDe(env, `SELECT c.telefone, c.nome, c.pausado_ate, c.ultimo_ms, c.ultima_entrada_ms, (SELECT texto FROM plt_zap_msgs m WHERE m.org_id=c.org_id AND m.telefone=c.telefone ORDER BY id DESC LIMIT 1) ultima
      FROM plt_zap_contatos c WHERE c.org_id=? ${busca ? "AND (c.nome LIKE ? OR c.telefone LIKE ?)" : ""} ORDER BY c.ultimo_ms DESC LIMIT 150`, orgId, ...(busca ? [`%${busca}%`, `%${digitos(busca) || busca}%`] : []));
    return json({ conversas: lista.map(c => ({ ...c, pausado: Number(c.pausado_ate) > agora, janela_aberta: agora - Number(c.ultima_entrada_ms || 0) < JANELA_24H })) });
  }
  if ((m = r.match(/^conversas\/(\d{8,15})$/)) && metodo === "GET") {
    const c = await env.DB.prepare("SELECT * FROM plt_zap_contatos WHERE org_id=? AND telefone=?").bind(orgId, m[1]).first();
    if (!c) return json({ erro: "Conversa não encontrada." }, 404);
    const msgs = (await linhasDe(env, "SELECT direcao, origem, texto, status, erro, criado_ms FROM plt_zap_msgs WHERE org_id=? AND telefone=? ORDER BY id DESC LIMIT 200", orgId, m[1])).reverse();
    return json({ contato: { ...c, pausado: Number(c.pausado_ate) > agora, janela_aberta: agora - Number(c.ultima_entrada_ms || 0) < JANELA_24H }, mensagens: msgs });
  }
  if ((m = r.match(/^conversas\/(\d{8,15})\/(enviar|robo)$/)) && metodo === "POST") {
    const negado = precisa("AGENTE"); if (negado) return negado;
    const { corpo, erro } = await ler(); if (erro) return erro;
    const c = await env.DB.prepare("SELECT * FROM plt_zap_contatos WHERE org_id=? AND telefone=?").bind(orgId, m[1]).first();
    if (!c) return json({ erro: "Conversa não encontrada." }, 404);
    if (m[2] === "robo") {
      await env.DB.prepare("UPDATE plt_zap_contatos SET pausado_ate=? WHERE org_id=? AND telefone=?").bind(corpo.ligar ? 0 : agora + PAUSA_HUMANO_MS, orgId, m[1]).run();
      return json({ ok: true });
    }
    const autor = sessao?.usuario?.nome || sessao?.usuario?.email || "Equipe";
    const r2 = await enviarDaEquipe(env, k, orgId, m[1], k.txt(corpo.texto, 4000));
    if (r2.erro) return json({ erro: r2.erro }, r2.status || 400);
    await auditar(env, request, sessao, orgId, "CONVERSA", `Respondeu ${m[1]} pelo chatbot (${autor})`);
    return json({ ok: true });
  }
  // Assistente: a pessoa descreve o negócio e a IA monta menu, mensagens e treinamento (pergunta só o essencial).
  if (r === "assistente" && metodo === "POST") {
    const negado = precisa("AGENTE"); if (negado) return negado;
    const { corpo, erro } = await ler(30000); if (erro) return erro;
    if (corpo.acao === "aplicar") return aplicarPlanoChatbot(env, k, orgId, corpo, json, request);
    const descricao = k.txt(corpo.descricao, 6000);
    if (descricao.length < 20) return json({ erro: "Conte um pouco mais sobre o negócio (o que vende ou faz, para quem, horário, como atende)." }, 400);
    const envIA = await k.comIA(env, orgId);
    if (!envIA.OPENAI_API_KEY) return json({ erro: "A IA da plataforma ainda não está ligada. Fale com a equipe DENIA." }, 503);
    const respostas = (Array.isArray(corpo.respostas) ? corpo.respostas : []).slice(0, 8).map(x => `P: ${k.txt(x.pergunta, 300)}\nR: ${k.txt(x.resposta, 1000)}`).join("\n");
    const org = await env.DB.prepare("SELECT nome, segmento FROM plt_organizacoes WHERE id=?").bind(orgId).first();
    try {
      const o = await openaiResposta(envIA, { modelo: "gpt-5-mini", esforco: "low", maxTokens: 6000, recurso: "chatbot/assistente", instrucoes: INSTRUCOES_ASSISTENTE,
        entrada: `EMPRESA: ${org?.nome || ""}${org?.segmento ? " (" + org.segmento + ")" : ""}\n\nCOMO A PESSOA DESCREVEU O NEGÓCIO E O QUE QUER:\n${descricao}${respostas ? `\n\nRESPOSTAS ÀS SUAS PERGUNTAS:\n${respostas}` : ""}\n\n${respostas || corpo.sem_perguntas ? "Agora monte o plano completo (sem perguntas)." : "Se faltar algo ESSENCIAL, faça até 4 perguntas; senão, monte o plano."}` });
      if (Array.isArray(o?.perguntas) && o.perguntas.length && !respostas && !corpo.sem_perguntas) return json({ perguntas: o.perguntas.slice(0, 4).map(x => k.txt(x, 300)).filter(Boolean) });
      return json({ plano: limparPlano(o?.plano || o, k) });
    } catch (e) { return json({ erro: "A IA não conseguiu montar agora: " + e.message }, 502); }
  }
  // Testar a IA de atendimento completa (o mesmo cérebro que atende os clientes de verdade), ao vivo e sem enviar nada.
  if (r === "testar-ia" && metodo === "POST") {
    const { corpo, erro } = await ler(); if (erro) return erro;
    const con = k.motor ? await k.motor.conexao(orgId).catch(() => null) : null;
    if (!con) return json({ sem_motor: true, erro: "Esta empresa ainda não tem a IA de atendimento completa conectada. Use o modo \"Botões + IA\" para testar a IA do chatbot." }, 404);
    const rr = await k.motor.chamar(con, "POST", "simulate", { texto: k.txt(corpo.texto, 1000), nova: Boolean(corpo.nova), hora: k.txt(corpo.hora, 40) || undefined }, null, { timeoutMs: 110000 })
      .catch(e => ({ status: 502, dados: { erro: "A IA não respondeu: " + String(e?.message || e).slice(0, 120) } }));
    if (rr.status !== 200) return json({ erro: rr.dados?.erro || "A IA não respondeu agora." }, rr.status || 502);
    const d = rr.dados || {};
    return json({ respostas: (d.saidas || []).filter(x => x.para === "cliente").map(x => ({ texto: String(x.texto || "").replace(/^\[audio\]\s*/, ""), audio: x.canal === "whatsapp-midia" })),
      bastidores: { categoria: d.decisao?.categoria || "", equipe: Boolean(d.decisao?.precisa_humano), raciocinio: k.txt(d.decisao?.raciocinio, 400), profissional: (d.saidas || []).some(x => x.para && x.para !== "cliente" && x.para !== "equipe") } });
  }
  // Testar como cliente: nada vai para o WhatsApp e nada entra nas métricas.
  if (r === "testar" && metodo === "POST") {
    const { corpo, erro } = await ler(); if (erro) return erro;
    const conta = (await contaDa(env, orgId)) || { org_id: orgId, modo: "BOTOES", config: "{}" };
    const org = await env.DB.prepare("SELECT nome FROM plt_organizacoes WHERE id=?").bind(orgId).first();
    const modo = ["BOTOES", "MISTO", "IA"].includes(corpo.modo) ? corpo.modo : conta.modo;
    const historico = (Array.isArray(corpo.historico) ? corpo.historico : []).slice(-20).map(x => ({ direcao: x.cliente ? "E" : "S", origem: x.cliente ? "CLIENTE" : "IA", texto: k.txt(x.texto, 600) })).reverse();
    const z = { historico, env, k, org: orgId, conta, cfg: lerConfig(conta), modo: k.acesso ? modoPermitido(modo, k.acesso.recursos) : modo, tel: "0", nome: "Teste", agora, nomeEmpresa: org?.nome || "", sim: true, registro: [], enviadas: 0, limiteMes: Number(k.acesso?.limites?.ia_mes || 0) };
    await responder(z, k.txt(corpo.texto, 500), String(corpo.acao || "").slice(0, 40));
    return json({ respostas: z.registro });
  }
  return json({ erro: "Rota do chatbot não encontrada." }, 404);
}

const INSTRUCOES_ASSISTENTE = `Você é especialista em atendimento pelo WhatsApp e monta chatbots para pequenas e grandes empresas brasileiras.
A partir da descrição, monte o atendimento automático ideal: menu enxuto e fácil (no máximo 3 opções no menu inicial quando possível, para virar botões), submenus para organizar, respostas prontas curtas e úteis, listas de contatos quando a empresa indica lojas/profissionais, e sempre uma opção para falar com a equipe.
Escreva como uma pessoa simpática, em português do Brasil, frases curtas, emoji com moderação no começo dos títulos.
Títulos das opções: no máximo 24 caracteres. Use as palavras-chave que os clientes realmente escreveriam (com e sem acento, sinônimos, erros comuns).
Nunca invente preço, endereço, telefone ou horário que não esteja na descrição: quando faltar, deixe um marcador como "[preencha o horário]".
Tipos: MENU (abre outras opções; tem "filhos"), RESPOSTA (texto pronto), LISTA (lista de contatos/lojas cadastrados depois), HUMANO (falar com a equipe).
Se faltar informação ESSENCIAL e ainda não houver respostas, devolva {"perguntas":["..."]} (no máximo 4, objetivas).
Senão devolva {"plano":{"modo":"BOTOES|MISTO|IA","boas_vindas":"","nao_entendi":"","humano":"","encerramento":"","rotulo_catalogo":"","sobre":"","ia_tom":"","ia_servicos":"","ia_precos":"","ia_regras":"","menu":[{"tipo":"MENU","titulo":"","texto":"","palavras":"","filhos":[{"tipo":"RESPOSTA","titulo":"","texto":"","palavras":""}]}]}}.
Escolha o modo: BOTOES quando é só direcionar (ex.: guia de lojas), MISTO quando há dúvidas variadas, IA quando o atendimento é consultivo (vendas, orçamentos, agendamentos).`;
function limparPlano(p, k) {
  const tipo = t => TIPOS.includes(t) ? t : "RESPOSTA";
  let total = 0;
  const no = (x, prof) => {
    if (!x || total >= 150) return null;
    total++;
    const t = prof >= 3 && x.tipo === "MENU" ? "RESPOSTA" : tipo(x.tipo);
    return { tipo: t, titulo: cortar(k.txt(x.titulo, 60), 24) || "Opção", texto: k.txt(x.texto, 3000), palavras: k.txt(x.palavras, 500), filhos: t === "MENU" ? (Array.isArray(x.filhos) ? x.filhos : []).slice(0, 40).map(f => no(f, prof + 1)).filter(Boolean) : [] };
  };
  const menu = (Array.isArray(p?.menu) ? p.menu : []).slice(0, 12).map(x => no(x, 1)).filter(Boolean);
  const campos = {};
  for (const c of ["boas_vindas", "nao_entendi", "humano", "encerramento", "rotulo_catalogo", "sobre", "ia_tom", "ia_servicos", "ia_precos", "ia_regras"]) if (typeof p?.[c] === "string") campos[c] = k.txt(p[c], c === "sobre" || c.startsWith("ia_") ? 6000 : 1000);
  return { modo: ["BOTOES", "MISTO", "IA"].includes(p?.modo) ? p.modo : "MISTO", ...campos, menu };
}
async function aplicarPlanoChatbot(env, k, orgId, corpo, json, request) {
  const plano = limparPlano(corpo.plano, k);
  if (!plano.menu.length) return json({ erro: "O plano não tem menu." }, 400);
  const existentes = Number((await env.DB.prepare("SELECT COUNT(*) n FROM plt_zap_itens WHERE org_id=?").bind(orgId).first())?.n || 0);
  if (existentes && !corpo.substituir) return json({ erro: "O menu já tem opções. Marque \"substituir o menu atual\" para trocar.", codigo: "MENU_EXISTE" }, 409);
  if (existentes) await env.DB.batch([env.DB.prepare("DELETE FROM plt_zap_cat_itens WHERE item_id IN (SELECT id FROM plt_zap_itens WHERE org_id=?)").bind(orgId), env.DB.prepare("DELETE FROM plt_zap_itens WHERE org_id=?").bind(orgId)]);
  let n = 0;
  const criar = async (lista, pai) => {
    for (const [i, x] of lista.entries()) {
      const id = (await env.DB.prepare("INSERT INTO plt_zap_itens(org_id,pai_id,tipo,titulo,texto,palavras,ordem,ativo,exibicao) VALUES(?,?,?,?,?,?,?,1,'AUTO') RETURNING id").bind(orgId, pai, x.tipo, x.titulo, x.texto, x.palavras, i + 1).first()).id;
      n++;
      if (x.filhos.length) await criar(x.filhos, id);
    }
  };
  await criar(plano.menu, 0);
  const c = await contaDa(env, orgId), cfg = lerConfig(c);
  for (const [ch, v] of Object.entries(plano)) if (ch !== "menu" && ch !== "modo" && typeof v === "string" && v) cfg[ch] = v;
  const acesso = k.acesso;
  const modo = acesso ? modoPermitido(plano.modo, acesso.recursos) : plano.modo;
  await env.DB.prepare("INSERT INTO plt_zap_contas(org_id,config,modo,atualizado_ms) VALUES(?,?,?,?) ON CONFLICT(org_id) DO UPDATE SET config=excluded.config, modo=excluded.modo, atualizado_ms=excluded.atualizado_ms").bind(orgId, JSON.stringify(cfg), modo, k.agora(env)).run();
  await k.auditar(env, request, k.sessao, orgId, "CHATBOT", `Chatbot montado pela IA (${n} opções, modo ${modo})`);
  return json({ ok: true, opcoes: n, modo });
}

// A equipe responde o cliente (pelo painel ou pelo Telegram): o robô fica em pausa nessa conversa.
export async function enviarDaEquipe(env, k, orgId, tel, texto) {
  const agora = k.agora(env);
  if (!texto) return { erro: "Escreva a mensagem.", status: 400 };
  const c = await env.DB.prepare("SELECT * FROM plt_zap_contatos WHERE org_id=? AND telefone=?").bind(orgId, tel).first();
  if (!c) return { erro: "Conversa não encontrada.", status: 404 };
  if (agora - Number(c.ultima_entrada_ms || 0) >= JANELA_24H) return { erro: "Passaram 24 horas desde a última mensagem do cliente. Pela regra da Meta, só dá para responder depois que ele escrever de novo (ou com um modelo aprovado).", status: 409 };
  const conta = await contaDa(env, orgId);
  if (!conta?.token_cifrado) return { erro: "Conecte o WhatsApp primeiro (Chatbot → Conexão).", status: 409 };
  const z = { env, k, org: orgId, conta, tel, agora, enviadas: 0 };
  const ok = await enviarTexto(z, texto, "EQUIPE");
  await env.DB.prepare("UPDATE plt_zap_contatos SET pausado_ate=?, ultimo_ms=? WHERE org_id=? AND telefone=?").bind(agora + PAUSA_HUMANO_MS, agora, orgId, tel).run();
  return ok ? { ok: true, nome: c.nome } : { erro: "A Meta não aceitou a mensagem. Veja o motivo na conversa.", status: 502 };
}

// Lembrete da administração pelo WhatsApp: só por modelo aprovado pela Meta (mensagem que a empresa inicia).
export async function enviarModeloZap(env, k, orgId, telefone, modelo, idioma, variaveis = [], info = null) {
  const conta = await contaDa(env, orgId);
  if (!conta?.phone_number_id || !conta?.token_cifrado) { if (info) info.erro = "O WhatsApp da empresa não está conectado."; return false; }
  const token = await k.decifrar(env, conta.token_cifrado);
  const params = variaveis.slice(0, 10).map(v => ({ type: "text", text: cortar(String(v ?? "-").replace(/[\r\n\t]+/g, " ").replace(/ {4,}/g, "   "), 700) || "-" }));
  try {
    const d = await graphZap(token, "POST", `${encodeURIComponent(conta.phone_number_id)}/messages`, { messaging_product: "whatsapp", to: String(telefone).replace(/\D/g, ""), type: "template", template: { name: modelo, language: { code: idioma || "pt_BR" }, ...(params.length ? { components: [{ type: "body", parameters: params }] } : {}) } });
    return Boolean(d?.messages?.[0]?.id);
  } catch (e) { if (info) info.erro = `A Meta recusou o modelo ${modelo}: ${cortar(String(e?.message || "erro"), 200)}`; return false; }
}

// Texto longo (agenda do dia) em blocos de até ~3.800 caracteres, quebrando entre parágrafos.
function blocosDeTexto(t, max = 3800) {
  const out = []; let atual = "";
  for (const par of String(t || "").split(/\n(?=\n)/)) {
    if ((atual + par).length > max && atual) { out.push(atual.trim()); atual = ""; }
    atual += par;
    while (atual.length > max) { const corte = atual.lastIndexOf("\n", max) > 200 ? atual.lastIndexOf("\n", max) : max; out.push(atual.slice(0, corte).trim()); atual = atual.slice(corte); }
  }
  if (atual.trim()) out.push(atual.trim());
  return out.slice(0, 5);
}
async function enviarEmBlocos(z, texto) { let ok = false; for (const b of blocosDeTexto(texto)) ok = (await enviarTexto(z, b, "ROBO")) || ok; return ok; }

// Agenda da equipe: manda para uma pessoa pelo número da empresa. Janela de 24h aberta (a pessoa escreveu
// nas últimas 24h) = texto completo, sem custo; fechada = modelo aprovado pela Meta (curto, sem quebra de linha).
export async function zapEquipe(env, k, contaOrg, telefone, texto, modelo = null, info = {}) {
  const conta = await env.DB.prepare("SELECT c.*, o.nome org_nome FROM plt_zap_contas c JOIN plt_organizacoes o ON o.id=c.org_id WHERE c.org_id=?").bind(contaOrg).first();
  if (!conta?.phone_number_id || !conta?.token_cifrado || !conta.ativo) { info.erro = "O WhatsApp da empresa não está conectado."; return ""; }
  const tels = variantesTel(telefone); if (!tels.length) { info.erro = "Número de WhatsApp inválido."; return ""; }
  const agora = k.agora(env);
  const ctt = await env.DB.prepare(`SELECT telefone, ultima_entrada_ms FROM plt_zap_contatos WHERE org_id=? AND telefone IN (${tels.map(() => "?").join(",")}) ORDER BY ultima_entrada_ms DESC LIMIT 1`).bind(contaOrg, ...tels).first();
  if (ctt && agora - Number(ctt.ultima_entrada_ms || 0) < JANELA_24H - 5 * 60000) {
    const z = { env, k, org: contaOrg, conta, tel: ctt.telefone, agora, enviadas: 0 };
    if (await enviarEmBlocos(z, texto)) return "texto";
  }
  if (modelo?.nome) {
    const params = (modelo.params || []).map(v => cortar(String(v ?? "-").replace(/[\r\n\t]+/g, " ").replace(/ {4,}/g, "   "), 900) || "-");
    if (await enviarModeloZap(env, k, contaOrg, ctt?.telefone || digitos(telefone), modelo.nome, modelo.idioma || "pt_BR", params, info)) {
      await env.DB.prepare("INSERT OR IGNORE INTO plt_zap_msgs(org_id,telefone,direcao,origem,texto,status,criado_ms) VALUES(?,?,'S','ROBO',?,'ENVIADA',?)").bind(contaOrg, ctt?.telefone || digitos(telefone), cortar(`[modelo ${modelo.nome}] ${params.join(" · ")}`, 4000), agora).run().catch(() => { });
      return "modelo";
    }
  }
  info.erro = `A pessoa não escreveu para este número nas últimas 24 h${info.erro ? " e " + info.erro.replace(/^A Meta/, "a Meta") : " e não há modelo aprovado"}.`;
  return "";
}
// Os dois modelos da agenda (categoria Utilidade). Criados uma vez na conta do WhatsApp; a Meta aprova em minutos ou horas.
export const MODELOS_AGENDA = [
  { nome: MODELO_LEMBRETE, texto: "Lembrete da sua agenda: {{1}}, {{2}}. Responda OK quando concluir ou AGENDA para ver o seu dia.", exemplos: ["Reunião com o contador", "hoje às 14:00"] },
  { nome: MODELO_RESUMO, texto: "Resumo da agenda de {{1}}: {{2}}. Responda AGENDA para receber a lista completa por aqui.", exemplos: ["hoje, 16/11", "3 compromissos, 2 tarefas e 1 conta a pagar"] }
];
export async function modelosAgendaZap(env, k, contaOrg, criar = false) {
  const conta = await contaDa(env, contaOrg);
  if (!conta?.token_cifrado) return { erro: "Este número ainda não está conectado ao WhatsApp." };
  if (!conta.waba_id) return { erro: "Falta o ID da conta do WhatsApp Business (WABA) na conexão do WhatsApp." };
  const token = await k.decifrar(env, conta.token_cifrado);
  const lista = (await graphZap(token, "GET", `${encodeURIComponent(conta.waba_id)}/message_templates?fields=name,status,language,rejected_reason&limit=250`)).data || [];
  const out = [];
  for (const m of MODELOS_AGENDA) {
    const t = lista.find(x => x.name === m.nome && x.language === "pt_BR");
    if (t) { out.push({ nome: m.nome, status: t.status, motivo: t.rejected_reason && t.rejected_reason !== "NONE" ? t.rejected_reason : null, texto: m.texto }); continue; }
    if (!criar) { out.push({ nome: m.nome, status: "NAO_CRIADO", texto: m.texto }); continue; }
    try {
      const d = await graphZap(token, "POST", `${encodeURIComponent(conta.waba_id)}/message_templates`, { name: m.nome, category: "UTILITY", language: "pt_BR", components: [{ type: "BODY", text: m.texto, example: { body_text: [m.exemplos] } }] });
      out.push({ nome: m.nome, status: d.status || "PENDING", texto: m.texto });
    } catch (e) { out.push({ nome: m.nome, status: "ERRO", motivo: e.message, texto: m.texto }); }
  }
  return { modelos: out };
}

// ---------------------------------------------------------------------------
// Bot do Telegram da plataforma: conecta o grupo com um toque e deixa a equipe responder por lá.
// ---------------------------------------------------------------------------

export async function segredoTelegram(env, k) { return (await k.hmac(await k.segredo(env), "telegram-webhook-v1")).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 48); }
export async function webhookTelegram(request, env, k) {
  if (!iguais(String(request.headers.get("x-telegram-bot-api-secret-token") || ""), await segredoTelegram(env, k))) return new Response("Não autorizado.", { status: 401 });
  const token = tokenTelegramPlataforma(env);
  let u;
  try { u = await request.json(); } catch { return new Response("ok"); }
  const msg = u?.message || u?.channel_post;
  const texto = String(msg?.text || "").trim();
  const chat = msg?.chat;
  if (!msg || !chat || !token) return new Response("ok");
  const responder = t => tgApi(token, "sendMessage", { chat_id: chat.id, text: t, reply_to_message_id: msg.message_id, disable_web_page_preview: true });
  const agora = k.agora(env);
  // /start CODIGO (ou /start@bot CODIGO): liga este grupo/conversa à empresa.
  const cod = texto.match(/^\/start(?:@\w+)?\s+([A-Za-z0-9_-]{8,40})$/);
  if (cod) {
    const reg = await env.DB.prepare("SELECT valor FROM plt_meta WHERE chave=?").bind("tg_codigo:" + cod[1]).first();
    let dado = null; try { dado = JSON.parse(reg?.valor || "null"); } catch { dado = null; }
    if (!dado || dado.ate < agora) { await responder("Esse link de conexão venceu. Gere outro no painel da DENIA (Chatbot do WhatsApp → Conexão → Telegram)."); return new Response("ok"); }
    const nomeChat = cortar(chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(" ") || String(chat.id), 80);
    await env.DB.batch([
      env.DB.prepare("INSERT INTO plt_zap_contas(org_id,telegram_chat,telegram_nome,config,atualizado_ms) VALUES(?,?,?,'{}',?) ON CONFLICT(org_id) DO UPDATE SET telegram_chat=excluded.telegram_chat, telegram_nome=excluded.telegram_nome, atualizado_ms=excluded.atualizado_ms").bind(dado.org, String(chat.id), nomeChat, agora),
      env.DB.prepare("DELETE FROM plt_meta WHERE chave=?").bind("tg_codigo:" + cod[1])
    ]);
    const org = await env.DB.prepare("SELECT nome FROM plt_organizacoes WHERE id=?").bind(dado.org).first();
    await responder(`✅ Pronto! Este ${chat.type === "private" ? "chat" : "grupo"} está conectado à DENIA (${org?.nome || "empresa"}).\n\nAqui chegam: pedidos de atendimento humano e as buscas do WhatsApp.\nPara responder um cliente, responda a mensagem do aviso.\n\nComandos: /resumo (números de hoje), /ajuda.`);
    return new Response("ok");
  }
  const conta = await env.DB.prepare("SELECT * FROM plt_zap_contas WHERE telegram_chat=?").bind(String(chat.id)).first();
  if (!conta) { if (/^\/(start|ajuda|help)/.test(texto)) await responder("Olá! Eu sou o bot de avisos da DENIA. Para conectar este grupo, use o link do painel: Chatbot do WhatsApp → Conexão → Telegram."); return new Response("ok"); }
  if (/^\/(ajuda|help)/.test(texto)) { await responder("• Responda um aviso para falar com o cliente no WhatsApp (o robô pausa nessa conversa).\n• Responda um aviso com /robo para devolver a conversa ao robô.\n• /resumo — números de hoje.\n• /agenda — compromissos e tarefas de hoje e dos próximos dias.\n• /marcar vistoria do AVCB terça às 10h — anota na agenda.\n• /tarefa pedir orçamento da pintura até sexta — anota uma tarefa."); return new Response("ok"); }
  // Agenda pelo Telegram: /agenda, /marcar <compromisso>, /tarefa <tarefa>.
  if (/^\/agenda(@\w+)?\s*$/i.test(texto)) { await responder("📅 " + await agendaEmTexto(env, conta.org_id, agora, 2)); return new Response("ok"); }
  let mAg;
  if ((mAg = texto.match(/^\/(marcar|compromisso|lembrar)(?:@\w+)?\s+([\s\S]{3,400})$/i))) {
    const r = await compromissoPorTexto(env, conta.org_id, mAg[2], agora, "telegram");
    await responder(r.ok ? "✅ " + r.frase : `⚠️ ${r.erro} Exemplo: /marcar vistoria do AVCB terça às 10h`); return new Response("ok");
  }
  if ((mAg = texto.match(/^\/tarefa(?:@\w+)?\s+([\s\S]{3,400})$/i))) {
    const r = await tarefaPorTexto(env, conta.org_id, mAg[1], agora, [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(" ") || "Telegram");
    await responder(r.ok ? "✅ " + r.frase : "⚠️ " + r.erro); return new Response("ok");
  }
  if (/^\/resumo/.test(texto)) {
    const ini = Date.parse(new Date(agora - 3 * 3600000).toISOString().slice(0, 10) + "T03:00:00Z");
    const [m1, b1, p1] = await env.DB.batch([
      env.DB.prepare("SELECT COUNT(*) n, COUNT(DISTINCT telefone) c FROM plt_zap_msgs WHERE org_id=? AND direcao='E' AND criado_ms>=?").bind(conta.org_id, ini),
      env.DB.prepare("SELECT titulo, COUNT(*) n FROM plt_zap_buscas WHERE org_id=? AND criado_ms>=? GROUP BY titulo ORDER BY n DESC LIMIT 5").bind(conta.org_id, ini),
      env.DB.prepare("SELECT COUNT(*) n FROM plt_zap_contatos WHERE org_id=? AND pausado_ate>?").bind(conta.org_id, agora)
    ]);
    const mm = m1?.results?.[0] || {};
    await responder(`📊 Hoje no WhatsApp\nMensagens recebidas: ${mm.n || 0} (${mm.c || 0} clientes)\nCom a equipe agora: ${p1?.results?.[0]?.n || 0}\nMais procurados: ${(b1?.results || []).map(x => `${x.titulo} (${x.n})`).join(", ") || "—"}`);
    return new Response("ok");
  }
  const resp = msg.reply_to_message?.message_id;
  if (!resp || !texto) return new Response("ok");
  const alvo = await env.DB.prepare("SELECT * FROM plt_zap_tg WHERE chat_id=? AND message_id=? AND org_id=?").bind(String(chat.id), resp, conta.org_id).first();
  if (!alvo) return new Response("ok");
  if (/^\/robo/.test(texto)) {
    await env.DB.prepare("UPDATE plt_zap_contatos SET pausado_ate=0 WHERE org_id=? AND telefone=?").bind(conta.org_id, alvo.telefone).run();
    await responder("🤖 O robô voltou a atender esse cliente."); return new Response("ok");
  }
  const autor = [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(" ");
  const r = await enviarDaEquipe(env, k, conta.org_id, alvo.telefone, cortar(texto, 4000));
  if (r.ok) await k.auditar(env, request, null, conta.org_id, "CONVERSA", `Respondeu ${alvo.telefone} pelo Telegram (${autor || "equipe"})`);
  await responder(r.ok ? `✅ Enviado para ${r.nome || alvo.telefone} no WhatsApp. O robô ficou em pausa nessa conversa por 12 h (responda o aviso com /robo para devolver).` : `⚠️ Não foi: ${r.erro}`);
  return new Response("ok");
}

// Para o painel: empresas que usam o chatbot da plataforma.
// Dados brutos do relatório de clientes (o cálculo fica em relatorio.js): mensagens recebidas, buscas no menu,
// nomes e quem já tinha falado antes do período.
export async function brutoRelatorioZap(env, orgId, ini, fim) {
  const entradas = ((await env.DB.prepare("SELECT telefone, criado_ms ms FROM plt_zap_msgs WHERE org_id=? AND direcao='E' AND criado_ms>=? AND criado_ms<?").bind(orgId, ini, fim).all())?.results || []);
  const buscas = ((await env.DB.prepare("SELECT telefone, caminho, titulo, criado_ms ms FROM plt_zap_buscas WHERE org_id=? AND criado_ms>=? AND criado_ms<?").bind(orgId, ini, fim).all())?.results || [])
    .map(b => ({ telefone: b.telefone, ms: b.ms, o: b.caminho || b.titulo || "", categoria: b.caminho || b.titulo || "" }));
  const tels = [...new Set(entradas.map(x => x.telefone))];
  const nomes = {}, antigos = [];
  for (let i = 0; i < tels.length; i += 80) {
    const lote = tels.slice(i, i + 80), q = lote.map(() => "?").join(",");
    for (const c of (await env.DB.prepare(`SELECT telefone, nome FROM plt_zap_contatos WHERE org_id=? AND telefone IN (${q})`).bind(orgId, ...lote).all())?.results || []) nomes[c.telefone] = c.nome || "";
    for (const c of (await env.DB.prepare(`SELECT DISTINCT telefone FROM plt_zap_msgs WHERE org_id=? AND direcao='E' AND criado_ms<? AND telefone IN (${q})`).bind(orgId, ini, ...lote).all())?.results || []) antigos.push(c.telefone);
  }
  // Avisos que de fato chegaram ao Telegram (cada mensagem enviada ao grupo fica registrada por 30 dias).
  const telegram = ((await env.DB.prepare("SELECT telefone, criado_ms ms FROM plt_zap_tg WHERE org_id=? AND criado_ms>=? AND criado_ms<?").bind(orgId, ini, fim).all().catch(() => null))?.results || []);
  return { entradas, buscas, nomes, antigos, telegram };
}

export async function orgsComChatbot(env) {
  return new Set(((await env.DB.prepare("SELECT org_id FROM plt_zap_contas WHERE phone_number_id IS NOT NULL").all().catch(() => null))?.results || []).map(x => x.org_id));
}

// ---------------------------------------------------------------------------
// WhatsApp completo: perfil comercial, saúde do número, modelos (templates), campanhas, clientes,
// etiquetas e respostas rápidas. Tudo pela API oficial (Cloud API), com o token da própria empresa.
// ---------------------------------------------------------------------------
async function graphZap(token, metodo, caminho, corpo) {
  const r = await fetch(`${GRAPH}/${caminho}`, {
    method: metodo, signal: AbortSignal.timeout(20000),
    headers: { authorization: `Bearer ${token}`, ...(corpo ? { "content-type": "application/json" } : {}) },
    body: corpo ? JSON.stringify(corpo) : undefined
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    const er = d?.error || {};
    let msg = er.error_user_msg || er.error_data?.details || er.message || `HTTP ${r.status}`;
    if (er.code === 190) msg = "A Meta recusou o token do WhatsApp (vencido ou sem permissão). Conecte de novo em Conexão.";
    else if (er.code === 200 || er.code === 10) msg = "O token não tem permissão para isso. Ele precisa de whatsapp_business_management e whatsapp_business_messaging.";
    const e = new Error("Meta: " + cortar(msg, 300)); e.status = r.status; e.codigo = er.code; throw e;
  }
  return d;
}
const QUALIDADE = { GREEN: "Alta", YELLOW: "Média", RED: "Baixa", UNKNOWN: "Ainda sem nota" };
const LIMITE_TIER = { TIER_50: 50, TIER_250: 250, TIER_1K: 1000, TIER_10K: 10000, TIER_100K: 100000, TIER_UNLIMITED: "ilimitado" };
const varsDoTexto = t => [...new Set((String(t || "").match(/\{\{\s*(\d+)\s*\}\}/g) || []).map(x => Number(x.replace(/\D/g, ""))))].sort((a, b) => a - b);
const etiquetasDe = s => String(s || "").split(",").map(x => x.trim()).filter(Boolean);

async function rotasZapExtra(request, env, k, orgId, papel, r, { json, ler, precisa, agora }) {
  const metodo = request.method;
  const url = new URL(request.url);
  let m;
  const comConta = async () => {
    const conta = await contaDa(env, orgId);
    if (!conta?.token_cifrado || !conta.phone_number_id) throw Object.assign(new Error("Conecte o WhatsApp desta empresa primeiro (menu WhatsApp → Conexão)."), { status: 409, codigo: "SEM_CONEXAO" });
    return { conta, token: await k.decifrar(env, conta.token_cifrado) };
  };
  const falhou = e => json({ erro: e.message, codigo: e.codigo }, e.status && e.status < 500 ? (e.status === 401 ? 400 : e.status) : 502);

  // Onde um nome (ex.: uma loja que saiu) ainda aparece no chatbot: treinamento da IA, mensagens, botões, lojas,
  // memória dos clientes e o que o robô enviou de verdade nos últimos 14 dias. POST limpa da memória dos clientes.
  if (r === "procurar" && (metodo === "GET" || metodo === "POST")) {
    const termo = String(url.searchParams.get("q") || "").trim().slice(0, 60);
    const norm = t => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "");
    const q = norm(termo);
    if (q.length < 3) return json({ erro: "Escreva pelo menos 3 letras." }, 400);
    const like = `%${termo.replace(/[%_]/g, "")}%`;
    if (metodo === "POST") {
      const negado = precisa("AGENTE"); if (negado) return negado;
      const linhas = (await env.DB.prepare("SELECT telefone, memoria FROM plt_zap_contatos WHERE org_id=? AND memoria LIKE ?").bind(orgId, like).all())?.results || [];
      for (const c of linhas) {
        const nova = String(c.memoria || "").split("\n").filter(l => !norm(l).includes(q)).join("\n");
        await env.DB.prepare("UPDATE plt_zap_contatos SET memoria=? WHERE org_id=? AND telefone=?").bind(nova || null, orgId, c.telefone).run();
      }
      try { await k.auditar(env, request, k.sessao, orgId, "WHATSAPP", `Limpou "${termo}" da memória de ${linhas.length} cliente(s)`); } catch { }
      return json({ ok: true, limpos: linhas.length });
    }
    const conta = await contaDa(env, orgId);
    let cfg = {}; try { cfg = JSON.parse(conta?.config || "{}") || {}; } catch { cfg = {}; }
    const NOMES = { sobre: "Mensagens e IA → O que a IA pode responder sobre a empresa", ia_tom: "Treinamento da IA → Jeito de atender", ia_servicos: "Treinamento da IA → Produtos e serviços", ia_precos: "Treinamento da IA → Preços autorizados", ia_regras: "Treinamento da IA → Regras da empresa", ia_exemplos: "Treinamento da IA → Exemplos de respostas",
      saudacao: "Mensagens → Saudação", boas_vindas: "Mensagens → Boas-vindas", nao_entendi: "Mensagens → Quando não entende", encerramento: "Mensagens → Encerramento", humano: "Mensagens → Chamar atendente", rodape_lista: "Mensagens → Rodapé das listas", rodape_pergunta: "Mensagens → Rodapé da pergunta", lead_titulo: "Mensagens → Título do aviso" };
    const lugares = [];
    for (const [chave, valor] of Object.entries(cfg)) if (typeof valor === "string" && norm(valor).includes(q)) lugares.push({ onde: NOMES[chave] || `Mensagens e IA (${chave})`, link: "#/chatbot/mensagens", trecho: cortar(valor.slice(Math.max(0, valor.toLowerCase().indexOf(termo.toLowerCase()) - 60)), 160) });
    const itens = (await env.DB.prepare("SELECT id, titulo, texto, extra FROM plt_zap_itens WHERE org_id=?").bind(orgId).all())?.results || [];
    for (const i of itens) if (norm(i.titulo).includes(q) || norm(i.texto).includes(q) || norm(i.extra).includes(q)) lugares.push({ onde: `Menu de botões → opção "${i.titulo}"`, link: "#/chatbot/menu", trecho: cortar(i.texto || i.titulo, 160) });
    const cat = (await env.DB.prepare("SELECT nome, local, descricao, ativo FROM plt_zap_catalogo WHERE org_id=?").bind(orgId).all())?.results || [];
    for (const c of cat) if (norm([c.nome, c.local, c.descricao].join(" ")).includes(q)) lugares.push({ onde: `Contatos e lojas → "${c.nome}"${c.ativo ? "" : " (oculto)"}`, link: "#/chatbot/contatos", trecho: c.descricao || c.local || "" });
    const mem = await env.DB.prepare("SELECT COUNT(*) n FROM plt_zap_contatos WHERE org_id=? AND memoria LIKE ?").bind(orgId, like).first().catch(() => null);
    const env14 = (await env.DB.prepare("SELECT origem, texto, criado_ms FROM plt_zap_msgs WHERE org_id=? AND direcao='S' AND criado_ms>? AND texto LIKE ? ORDER BY criado_ms DESC LIMIT 5").bind(orgId, agora - 14 * 86400000, like).all().catch(() => null))?.results || [];
    const total14 = await env.DB.prepare("SELECT COUNT(*) n, MAX(criado_ms) ult FROM plt_zap_msgs WHERE org_id=? AND direcao='S' AND criado_ms>? AND texto LIKE ?").bind(orgId, agora - 14 * 86400000, like).first().catch(() => null);
    const ultimaSaida = await env.DB.prepare("SELECT MAX(criado_ms) m FROM plt_zap_msgs WHERE org_id=? AND direcao='S' AND origem IN ('ROBO','IA')").bind(orgId).first().catch(() => null);
    return json({ termo, lugares, memoria_clientes: Number(mem?.n || 0), enviadas_14d: Number(total14?.n || 0), ultima_enviada_ms: total14?.ult || null,
      exemplos: env14.map(m => ({ origem: m.origem, ms: m.criado_ms, trecho: cortar(m.texto, 200) })), modo: cfg.modo || conta?.modo || "", robo_respondeu_ms: ultimaSaida?.m || null });
  }
  // Por que não chega mensagem? Confere tudo o que pode impedir o recebimento e diz o motivo provável.
  if (r === "recebimento" && (metodo === "GET" || metodo === "POST")) {
    // Testar o Telegram: manda um aviso de exemplo (no formato de NOVO CLIENTE) para o grupo.
    if (metodo === "POST" && url.searchParams.get("telegram")) {
      const negado = precisa("AGENTE"); if (negado) return negado;
      const conta = await env.DB.prepare("SELECT c.*, o.nome org_nome FROM plt_zap_contas c JOIN plt_organizacoes o ON o.id=c.org_id WHERE c.org_id=?").bind(orgId).first();
      const z = { env, k, org: orgId, conta, cfg: lerConfig(conta), agora, nome: "Teste da DENIA", tel: "5500000000000", nomeEmpresa: conta?.org_nome || "" };
      const ok = conta ? await telegram(z, textoLead(z, "Teste do aviso (pode apagar)"), null, true, true) : false;
      let ult = null; try { ult = JSON.parse((await env.DB.prepare("SELECT valor FROM plt_meta WHERE chave=?").bind("tg_ultimo_" + orgId).first())?.valor || "null"); } catch { ult = null; }
      return ok ? json({ ok: true }) : json({ erro: "O teste não chegou ao Telegram: " + (ult?.motivo || "Telegram não conectado.") }, 409);
    }
    // Ligar o aviso de NOVO CLIENTE em todas as opções (tira o "sem aviso" e liga os avisos).
    if (metodo === "POST" && url.searchParams.get("ligar_avisos")) {
      const negado = precisa("AGENTE"); if (negado) return negado;
      const conta = await contaDa(env, orgId);
      let cfg = {}; try { cfg = JSON.parse(conta?.config || "{}") || {}; } catch { cfg = {}; }
      cfg.avisar_buscas = true;
      await env.DB.prepare("UPDATE plt_zap_contas SET config=? WHERE org_id=?").bind(JSON.stringify(cfg), orgId).run();
      const itens = (await env.DB.prepare("SELECT id, extra FROM plt_zap_itens WHERE org_id=? AND extra LIKE '%\"lead\"%'").bind(orgId).all())?.results || [];
      let n = 0;
      for (const i of itens) { const ex = extraDe(i); if (ex.lead === false) { delete ex.lead; await env.DB.prepare("UPDATE plt_zap_itens SET extra=? WHERE id=?").bind(JSON.stringify(ex), i.id).run(); n++; } }
      try { await k.auditar(env, request, k.sessao, orgId, "WHATSAPP", `Ligou o aviso de novo cliente em todas as opções (${n} estavam sem aviso)`); } catch { }
      return json({ ok: true, opcoes: n });
    }
    // Devolver ao robô todas as conversas pausadas (a equipe já terminou de atender).
    if (metodo === "POST" && url.searchParams.get("despausar")) {
      const negado = precisa("AGENTE"); if (negado) return negado;
      const x = await env.DB.prepare("UPDATE plt_zap_contatos SET pausado_ate=0 WHERE org_id=? AND pausado_ate>?").bind(orgId, agora).run();
      try { await k.auditar(env, request, k.sessao, orgId, "WHATSAPP", `Devolveu ${x.meta?.changes || 0} conversa(s) ao robô`); } catch { }
      return json({ ok: true, devolvidas: x.meta?.changes || 0 });
    }
    const conta = await contaDa(env, orgId);
    const linha = async sql => (await env.DB.prepare(sql).bind(orgId).first().catch(() => null)) || {};
    const ult = (await linha("SELECT MAX(criado_ms) ms FROM plt_zap_msgs WHERE org_id=? AND direcao='E'")).ms || null;
    const total = (await linha("SELECT COUNT(*) n FROM plt_zap_msgs WHERE org_id=? AND direcao='E'")).n || 0;
    const assin = Number((await env.DB.prepare("SELECT valor FROM plt_meta WHERE chave=?").bind("zap_assinatura_falhou_" + orgId).first().catch(() => null))?.valor || 0) || null;
    const out = { conectado: Boolean(conta?.phone_number_id && conta?.token_cifrado), ativo: Boolean(conta?.ativo), numero: conta?.numero || "", ultima_recebida_ms: ult, mensagens_recebidas: total,
      assinatura_falhou_ms: assin && assin > Number(ult || 0) ? assin : null, apps: null, denia_recebe: null, motivo: "", acao: "" };
    out.webhook_ms = Number((await env.DB.prepare("SELECT valor FROM plt_meta WHERE chave=?").bind("zap_webhook_" + orgId).first().catch(() => null))?.valor || 0) || null;
    try { out.silencio = JSON.parse((await env.DB.prepare("SELECT valor FROM plt_meta WHERE chave=?").bind("zap_silencio_" + orgId).first().catch(() => null))?.valor || "null"); } catch { out.silencio = null; }
    const org = await env.DB.prepare("SELECT * FROM plt_organizacoes WHERE id=?").bind(orgId).first().catch(() => null);
    const { acessoDa: acDa, lerPlanos: lp } = await import("./planos.js");
    const ac = org ? acDa(org, agora, (await lp(env)).planos) : null;
    out.plano = ac ? { liberado: ac.liberado && (ac.recursos || []).includes("chatbot"), status: ac.status, ate: ac.ate } : null;
    out.ultima_resposta = await env.DB.prepare("SELECT criado_ms ms, status, erro FROM plt_zap_msgs WHERE org_id=? AND direcao='S' ORDER BY id DESC LIMIT 1").bind(orgId).first().catch(() => null);
    { const tgc = conta || {}; let ult = null; try { ult = JSON.parse((await env.DB.prepare("SELECT valor FROM plt_meta WHERE chave=?").bind("tg_ultimo_" + orgId).first().catch(() => null))?.valor || "null"); } catch { ult = null; }
      let lead = null; try { lead = JSON.parse((await env.DB.prepare("SELECT valor FROM plt_meta WHERE chave=?").bind("tg_lead_" + orgId).first().catch(() => null))?.valor || "null"); } catch { lead = null; }
      const semAviso = ((await env.DB.prepare("SELECT extra FROM plt_zap_itens WHERE org_id=? AND ativo=1 AND extra LIKE '%\"lead\"%'").bind(orgId).all().catch(() => null))?.results || []).filter(i => extraDe(i).lead === false).length;
      out.telegram_lead = { ultimo: lead, opcoes_sem_aviso: semAviso };
      out.telegram = { conectado: Boolean(tgc.telegram_chat || tgc.telegram_cifrado), tipo: tgc.telegram_cifrado ? "bot próprio" : tgc.telegram_chat ? "bot da DENIA" : "", grupo: tgc.telegram_nome || "", sem_chave_servidor: Boolean(tgc.telegram_chat && !tgc.telegram_cifrado && !tokenTelegramPlataforma(env)), ultimo: ult, avisar_buscas: lerConfig(tgc).avisar_buscas !== false }; }
    out.pausados = Number((await env.DB.prepare("SELECT COUNT(*) n FROM plt_zap_contatos WHERE org_id=? AND pausado_ate>?").bind(orgId, agora).first().catch(() => null))?.n || 0);
    if (out.conectado && conta.waba_id) {
      try {
        const token = await k.decifrar(env, conta.token_cifrado);
        if (metodo === "POST" && !url.searchParams.get("despausar")) {
          const negado = precisa("ADMIN"); if (negado) return negado;
          await graphZap(token, "POST", `${encodeURIComponent(conta.waba_id)}/subscribed_apps`);
          try { await k.auditar(env, request, k.sessao, orgId, "WHATSAPP", "Ligou o recebimento das mensagens (assinatura do webhook)"); } catch { }
        }
        const d = await graphZap(token, "GET", `${encodeURIComponent(conta.waba_id)}/subscribed_apps`);
        out.apps = (d.data || []).map(a => ({ id: String(a?.whatsapp_business_api_data?.id || ""), nome: a?.whatsapp_business_api_data?.name || "" }));
        const appId = String(env.META_APP_ID || "").trim();
        out.denia_recebe = appId ? out.apps.some(a => a.id === appId) : out.apps.length > 0 ? null : false;
      } catch (e) { out.erro_meta = cortar(e.message, 200); }
    }
    const ultResp = out.ultima_resposta;
    if (!out.conectado) { out.motivo = "O WhatsApp desta empresa não está conectado à DENIA: nenhuma mensagem pode chegar."; out.acao = "Conecte o número em WhatsApp → Conexão."; }
    else if (!out.ativo) { out.motivo = "O chatbot está desligado nesta empresa."; out.acao = "Ligue o chatbot em WhatsApp → Conexão."; }
    else if (out.assinatura_falhou_ms) { out.motivo = `A Meta está entregando as mensagens (a última às ${new Date(out.assinatura_falhou_ms - 3 * 3600000).toISOString().slice(11, 16)}), mas a DENIA recusou: a Chave secreta do app salva aqui não é a do app da Meta onde este número está.`; out.acao = "No app da Meta deste número: Configurações do app → Básico → Chave secreta do app → copie e cole em WhatsApp → Conexão → Chave secreta do app → Salvar."; }
    else if (out.plano && !out.plano.liberado) { out.motivo = `As mensagens chegam, mas o robô não responde: ${out.plano.status === "TESTE_ACABOU" ? "o período de teste da empresa acabou" : "o plano da empresa não está em dia ou não inclui o chatbot"}.`; out.acao = "Abra Plano e pagamento (ou, no administrador geral, Empresas → esta empresa → Plano) e libere o acesso."; }
    else if (out.silencio && out.silencio.ms >= Number(ult || 0) - 5000 && agora - out.silencio.ms < 6 * 3600000) { out.motivo = `A última mensagem (final ${out.silencio.tel}) chegou, mas o robô ficou calado: ${out.silencio.motivo}.`; out.acao = /pausado/.test(out.silencio.motivo) ? "Toque em “Devolver ao robô” aqui embaixo (ou teste de outro celular). A pausa acontece quando o cliente pede atendente ou a equipe responde pelo celular." : /bloqueado/.test(out.silencio.motivo) ? "Tire o número da lista de bloqueados." : /plano|teste/.test(out.silencio.motivo) ? "Libere o plano da empresa." : "Mande uma mensagem nova para testar."; }
    else if (ultResp && ultResp.status === "FALHOU" && agora - ultResp.ms < 6 * 3600000) { out.motivo = `O robô respondeu, mas a Meta recusou a entrega: ${ultResp.erro || "sem detalhe"}.`; out.acao = "Confira o token (permissão whatsapp_business_messaging) e se o número está ativo no app da Meta."; }
    else if (out.assinatura_falhou_ms) { out.motivo = "As mensagens chegam, mas a DENIA recusa porque a Chave secreta do app salva aqui é diferente da usada pela Meta."; out.acao = "Em WhatsApp → Conexão, cole a Chave secreta do app que esse número usa (se veio do Botpress, é o Client Secret da integração do WhatsApp)."; }
    else if (out.denia_recebe === false) { out.motivo = `A Meta não está mandando as mensagens deste número para a DENIA${out.apps?.length ? ` — hoje vão para: ${out.apps.map(a => a.nome || a.id).join(", ")}` : ""}.`; out.acao = "Toque em “Ligar o recebimento” (a DENIA passa a receber). Se outro sistema (ex.: Botpress) também responde, desligue-o para o cliente não receber duas respostas."; }
    else if (!ult) { out.motivo = "O número está conectado, mas nenhuma mensagem de cliente chegou até agora. Os números do painel contam só o que chegou à DENIA desde a conexão (o histórico de outro sistema não vem junto)."; out.acao = "Mande um “oi” de outro celular para o número. Se não aparecer em Conversas em 1 minuto, toque em “Ligar o recebimento”."; }
    else if (agora - ult > 3 * 86400000) { out.motivo = `A última mensagem de cliente chegou há ${Math.round((agora - ult) / 86400000)} dias. Se o número recebe clientes todo dia, as mensagens deixaram de chegar à DENIA.`; out.acao = "Toque em “Ligar o recebimento” e mande um “oi” de teste."; }
    return json(out);
  }
  // Custo do WhatsApp cobrado pela Meta (conversas/mensagens pagas por dia e categoria), com o token da própria empresa.
  if (r === "custos" && metodo === "GET") {
    try {
      const { conta, token } = await comConta();
      if (!conta.waba_id) return json({ erro: "Falta o ID da conta do WhatsApp Business (WABA) na Conexão para ler os custos.", codigo: "SEM_WABA" }, 409);
      const de = url.searchParams.get("de"), ate = url.searchParams.get("ate");
      const ini = Math.floor((/^\d{4}-\d{2}-\d{2}$/.test(de || "") ? Date.parse(de + "T03:00:00Z") : agora - 30 * 86400000) / 1000);
      const fim = Math.floor(Math.min(agora, /^\d{4}-\d{2}-\d{2}$/.test(ate || "") ? Date.parse(ate + "T03:00:00Z") + 86400000 : agora) / 1000);
      const d = await graphZap(token, "GET", `${conta.waba_id}?fields=${encodeURIComponent(`pricing_analytics.start(${ini}).end(${fim}).granularity(DAILY).dimensions(["PRICING_CATEGORY","PRICING_TYPE"])`)}`);
      const pontos = [];
      for (const bloco of d.pricing_analytics?.data || []) for (const p of bloco.data_points || []) pontos.push({ dia: new Date(Number(p.start) * 1000 - 3 * 3600000).toISOString().slice(0, 10), categoria: String(p.pricing_category || ""), tipo: String(p.pricing_type || ""), volume: Number(p.volume || 0), custo: Number(p.cost || 0) });
      const porCategoria = {};
      for (const p of pontos) { const x = porCategoria[p.categoria] = porCategoria[p.categoria] || { volume: 0, custo: 0 }; x.volume += p.volume; x.custo += p.custo; }
      return json({ moeda: d.pricing_analytics?.currency || "USD", pontos, por_categoria: porCategoria, total: Math.round(pontos.reduce((t, p) => t + p.custo, 0) * 100) / 100, pagas: pontos.filter(p => p.tipo === "REGULAR").reduce((t, p) => t + p.volume, 0), gratis: pontos.filter(p => p.tipo !== "REGULAR").reduce((t, p) => t + p.volume, 0) });
    } catch (e) { return falhou(e); }
  }
  // Agenda: o que a IA marcou com os clientes (próximos e dos últimos 7 dias).
  if (r === "agenda" && metodo === "GET") {
    const lista = await linhasDe(env, "SELECT * FROM plt_zap_agenda WHERE org_id=? AND (quando_ms IS NULL OR quando_ms>?) ORDER BY CASE WHEN quando_ms IS NULL THEN 1 ELSE 0 END, quando_ms LIMIT 300", orgId, agora - 7 * 86400000).catch(() => []);
    return json({ agenda: lista, agora });
  }
  if ((m = r.match(/^agenda\/(\d{1,12})$/)) && metodo === "POST") {
    const negado = precisa("AGENTE"); if (negado) return negado;
    const { corpo, erro } = await ler(); if (erro) return erro;
    const a = await env.DB.prepare("SELECT * FROM plt_zap_agenda WHERE id=? AND org_id=?").bind(Number(m[1]), orgId).first();
    if (!a) return json({ erro: "Agendamento não encontrado." }, 404);
    const quem = k.sessao?.usuario?.email || null;
    if (corpo.acao === "visto") await env.DB.prepare("UPDATE plt_zap_agenda SET visto_ms=?, visto_por=? WHERE id=?").bind(agora, quem, a.id).run();
    else if (["concluir", "cancelar", "reabrir"].includes(corpo.acao)) await env.DB.prepare("UPDATE plt_zap_agenda SET status=?, visto_ms=COALESCE(visto_ms,?), visto_por=COALESCE(visto_por,?), atualizado_ms=? WHERE id=?").bind({ concluir: "CONCLUIDO", cancelar: "CANCELADO", reabrir: "MARCADO" }[corpo.acao], agora, quem, agora, a.id).run();
    else return json({ erro: "Ação inválida." }, 400);
    return json({ ok: true });
  }

  // Perfil comercial (o que o cliente vê ao tocar no nome da empresa no WhatsApp).
  if (r === "perfil" && metodo === "GET") {
    try {
      const { conta, token } = await comConta();
      const d = await graphZap(token, "GET", `${encodeURIComponent(conta.phone_number_id)}/whatsapp_business_profile?fields=about,address,description,email,profile_picture_url,websites,vertical`);
      return json({ perfil: d.data?.[0] || {}, numero: conta.numero, nome: conta.nome_verificado });
    } catch (e) { return falhou(e); }
  }
  if (r === "perfil" && metodo === "POST") {
    const negado = precisa("ADMIN"); if (negado) return negado;
    const { corpo, erro } = await ler(); if (erro) return erro;
    const VERT = ["UNDEFINED", "OTHER", "AUTO", "BEAUTY", "APPAREL", "EDU", "ENTERTAIN", "EVENT_PLAN", "FINANCE", "GROCERY", "GOVT", "HOTEL", "HEALTH", "NONPROFIT", "PROF_SERVICES", "RETAIL", "TRAVEL", "RESTAURANT", "ALCOHOL", "ONLINE_GAMBLING", "PHYSICAL_GAMBLING", "OTC_DRUGS"];
    const sites = (Array.isArray(corpo.websites) ? corpo.websites : []).map(x => String(x).trim()).filter(x => /^https?:\/\/\S+$/.test(x)).slice(0, 2);
    const p = { messaging_product: "whatsapp", about: cortar(corpo.about, 139), address: cortar(corpo.address, 256), description: cortar(corpo.description, 512), email: cortar(corpo.email, 128), websites: sites };
    if (VERT.includes(corpo.vertical)) p.vertical = corpo.vertical;
    try { const { conta, token } = await comConta(); await graphZap(token, "POST", `${encodeURIComponent(conta.phone_number_id)}/whatsapp_business_profile`, p); await k.auditar(env, request, k.sessao, orgId, "WHATSAPP", "Atualizou o perfil comercial do WhatsApp"); return json({ ok: true }); }
    catch (e) { return falhou(e); }
  }

  // Links e QR codes com mensagem pronta (wa.me/message/…): o cliente aponta a câmera e a conversa abre com o texto escrito.
  if (r === "qrcodes" && metodo === "GET") {
    try {
      const { conta, token } = await comConta();
      const d = await graphZap(token, "GET", `${encodeURIComponent(conta.phone_number_id)}/message_qr_codes?limit=100`);
      return json({ codigos: (d.data || []).map(q => ({ codigo: q.code, mensagem: q.prefilled_message || "", link: q.deep_link_url || "" })) });
    } catch (e) { return falhou(e); }
  }
  if (r === "qrcodes" && metodo === "POST") {
    const negado = precisa("ADMIN"); if (negado) return negado;
    const { corpo, erro } = await ler(); if (erro) return erro;
    const codigo = String(corpo.codigo || "");
    if (codigo && !/^[A-Za-z0-9_-]{3,40}$/.test(codigo)) return json({ erro: "Código inválido." }, 400);
    try {
      const { conta, token } = await comConta();
      if (corpo.excluir) {
        if (!codigo) return json({ erro: "Código inválido." }, 400);
        await graphZap(token, "DELETE", `${encodeURIComponent(conta.phone_number_id)}/message_qr_codes/${encodeURIComponent(codigo)}`);
        await k.auditar(env, request, k.sessao, orgId, "WHATSAPP", "Apagou um QR code do WhatsApp");
        return json({ ok: true });
      }
      const mensagem = String(corpo.mensagem || "").trim();
      if (!mensagem) return json({ erro: "Escreva a mensagem que já vem pronta para o cliente." }, 400);
      if (mensagem.length > 140) return json({ erro: "A Meta aceita até 140 letras na mensagem pronta." }, 400);
      const d = await graphZap(token, "POST", `${encodeURIComponent(conta.phone_number_id)}/message_qr_codes`, { prefilled_message: mensagem, ...(codigo ? { code: codigo } : { generate_qr_image: "SVG" }) });
      await k.auditar(env, request, k.sessao, orgId, "WHATSAPP", codigo ? "Mudou um QR code do WhatsApp" : "Criou um QR code do WhatsApp");
      return json({ ok: true, codigo: d.code || codigo, link: d.deep_link_url || "" });
    } catch (e) { return falhou(e); }
  }
  // Bloqueio na Meta: o número não consegue mais mandar mensagem nem ligar (vale para quem falou nas últimas 24 h).
  if (r === "bloqueios" && metodo === "GET") {
    try {
      const { conta, token } = await comConta();
      const d = await graphZap(token, "GET", `${encodeURIComponent(conta.phone_number_id)}/block_users?limit=100`);
      return json({ bloqueados: (d.data || []).map(b => ({ telefone: String(b.wa_id || b.user || "").replace(/\D/g, "") })).filter(b => b.telefone) });
    } catch (e) { return falhou(e); }
  }
  if (r === "bloqueios" && metodo === "POST") {
    const negado = precisa("ADMIN"); if (negado) return negado;
    const { corpo, erro } = await ler(); if (erro) return erro;
    const tel = digitos(corpo.telefone);
    if (tel.length < 10 || tel.length > 15) return json({ erro: "Coloque o número completo, com DDI e DDD (ex.: 5521999998888)." }, 400);
    try {
      const { conta, token } = await comConta();
      const d = await graphZap(token, corpo.desbloquear ? "DELETE" : "POST", `${encodeURIComponent(conta.phone_number_id)}/block_users`, { messaging_product: "whatsapp", block_users: [{ user: tel }] });
      const falha = d?.block_users?.failed_users?.[0];
      if (falha) return json({ erro: "A Meta não bloqueou: " + cortar(falha.errors?.[0]?.message || "só dá para bloquear quem mandou mensagem nas últimas 24 horas.", 200) }, 409);
      await k.auditar(env, request, k.sessao, orgId, "WHATSAPP", `${corpo.desbloquear ? "Desbloqueou" : "Bloqueou"} no WhatsApp o número final ${tel.slice(-4)}`);
      return json({ ok: true });
    } catch (e) { return falhou(e); }
  }

  // Saúde do número: qualidade, limite de conversas por dia, verificação, e as falhas recentes por motivo.
  if (r === "saude" && metodo === "GET") {
    try {
      const { conta, token } = await comConta();
      const [num, waba, falhas, envio] = await Promise.all([
        graphZap(token, "GET", `${encodeURIComponent(conta.phone_number_id)}?fields=display_phone_number,verified_name,quality_rating,messaging_limit_tier,throughput,name_status,code_verification_status,platform_type,is_official_business_account,status`),
        conta.waba_id ? graphZap(token, "GET", `${encodeURIComponent(conta.waba_id)}?fields=name,account_review_status,business_verification_status,currency,timezone_id,message_template_namespace`).catch(e => ({ erro: e.message })) : null,
        linhasDe(env, "SELECT substr(erro,1,instr(erro||':',':')-1) codigo, MAX(erro) exemplo, COUNT(*) n FROM plt_zap_msgs WHERE org_id=? AND direcao='S' AND status IN ('FAILED','FALHOU') AND criado_ms>? GROUP BY codigo ORDER BY n DESC LIMIT 10", orgId, agora - 7 * 86400000),
        env.DB.prepare("SELECT COUNT(*) total, SUM(CASE WHEN status IN ('DELIVERED','READ') THEN 1 ELSE 0 END) entregues, SUM(CASE WHEN status='READ' THEN 1 ELSE 0 END) lidas, SUM(CASE WHEN status IN ('FAILED','FALHOU') THEN 1 ELSE 0 END) falhas FROM plt_zap_msgs WHERE org_id=? AND direcao='S' AND criado_ms>?").bind(orgId, agora - 7 * 86400000).first()
      ]);
      const DICA = { 131049: "A Meta segurou a mensagem para não cansar o cliente (muitas campanhas para a mesma pessoa). Espalhe os envios.", 131026: "Número sem WhatsApp ou com app antigo.", 131047: "Passaram 24h desde a última mensagem do cliente: só modelos aprovados podem ser enviados.", 131056: "Muitas mensagens seguidas para o mesmo número.", 131048: "Envio limitado por denúncias ou bloqueios. Revise as campanhas.", 470: "Fora da janela de 24h: use um modelo aprovado.", 131051: "Tipo de mensagem não suportado.", 130429: "Limite de velocidade da Meta. A DENIA tenta mais devagar." };
      return json({ numero: num.display_phone_number, nome: num.verified_name, qualidade: num.quality_rating || "UNKNOWN", qualidade_nome: QUALIDADE[num.quality_rating] || num.quality_rating, limite: LIMITE_TIER[num.messaging_limit_tier] ?? num.messaging_limit_tier ?? null,
        nome_status: num.name_status || null, verificacao: num.code_verification_status || null, plataforma: num.platform_type || null, oficial: Boolean(num.is_official_business_account), status: num.status || null, vazao: num.throughput?.level || null,
        waba, envio_7d: envio || {}, falhas: falhas.map(f => ({ ...f, dica: DICA[Number(f.codigo)] || null })) });
    } catch (e) { return falhou(e); }
  }

  // Modelos de mensagem (templates): os únicos que podem abrir conversa fora da janela de 24h.
  if (r === "modelos" && metodo === "GET") {
    try {
      const { conta, token } = await comConta();
      if (!conta.waba_id) return json({ erro: "Falta o ID da conta do WhatsApp Business (WABA) na conexão. Em Conexão, cole o WABA ID ou conecte pelo Facebook.", codigo: "SEM_WABA" }, 409);
      const d = await graphZap(token, "GET", `${encodeURIComponent(conta.waba_id)}/message_templates?fields=name,status,category,language,components,quality_score,rejected_reason&limit=200`);
      return json({ modelos: (d.data || []).map(t => ({ nome: t.name, status: t.status, categoria: t.category, idioma: t.language, qualidade: t.quality_score?.score || null, motivo: t.rejected_reason && t.rejected_reason !== "NONE" ? t.rejected_reason : null, componentes: t.components || [],
        variaveis: varsDoTexto((t.components || []).find(c => c.type === "BODY")?.text).length, cabecalho_midia: ["IMAGE", "VIDEO", "DOCUMENT"].includes((t.components || []).find(c => c.type === "HEADER")?.format) })) });
    } catch (e) { return falhou(e); }
  }
  if (r === "modelos" && metodo === "POST") {
    const negado = precisa("ADMIN"); if (negado) return negado;
    const { corpo, erro } = await ler(); if (erro) return erro;
    const nome = String(corpo.nome || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 512);
    const categoria = ["MARKETING", "UTILITY", "AUTHENTICATION"].includes(corpo.categoria) ? corpo.categoria : "MARKETING";
    const idioma = /^[a-z]{2}(_[A-Z]{2})?$/.test(String(corpo.idioma || "")) ? corpo.idioma : "pt_BR";
    const texto = String(corpo.corpo || "").trim().slice(0, 1024);
    if (!nome || !texto) return json({ erro: "Dê um nome e escreva o texto da mensagem." }, 400);
    const vars = varsDoTexto(texto);
    if (vars.some((v, i) => v !== i + 1)) return json({ erro: "As variáveis precisam ser {{1}}, {{2}}, {{3}}… em ordem." }, 400);
    const exemplos = (Array.isArray(corpo.exemplos) ? corpo.exemplos : []).map(x => cortar(x, 60));
    if (vars.length && exemplos.filter(Boolean).length < vars.length) return json({ erro: "Dê um exemplo para cada variável (a Meta exige para aprovar)." }, 400);
    const comps = [];
    if (String(corpo.cabecalho || "").trim()) comps.push({ type: "HEADER", format: "TEXT", text: cortar(corpo.cabecalho, 60) });
    comps.push({ type: "BODY", text: texto, ...(vars.length ? { example: { body_text: [exemplos.slice(0, vars.length)] } } : {}) });
    if (String(corpo.rodape || "").trim()) comps.push({ type: "FOOTER", text: cortar(corpo.rodape, 60) });
    const bts = (Array.isArray(corpo.botoes) ? corpo.botoes : []).slice(0, 10).map(b => b.tipo === "URL" && /^https?:\/\/\S+$/.test(b.url || "") ? { type: "URL", text: cortar(b.texto, 25), url: b.url }
      : b.tipo === "PHONE_NUMBER" && digitos(b.telefone).length >= 10 ? { type: "PHONE_NUMBER", text: cortar(b.texto, 25), phone_number: "+" + digitos(b.telefone) }
        : String(b.texto || "").trim() ? { type: "QUICK_REPLY", text: cortar(b.texto, 25) } : null).filter(Boolean);
    if (categoria === "MARKETING" && !bts.some(b => b.type === "QUICK_REPLY") && corpo.botao_sair !== false) bts.push({ type: "QUICK_REPLY", text: "Parar promoções" });
    if (bts.length) comps.push({ type: "BUTTONS", buttons: bts });
    try {
      const { conta, token } = await comConta();
      if (!conta.waba_id) return json({ erro: "Falta o WABA ID na conexão.", codigo: "SEM_WABA" }, 409);
      const d = await graphZap(token, "POST", `${encodeURIComponent(conta.waba_id)}/message_templates`, { name: nome, category: categoria, language: idioma, components: comps });
      await k.auditar(env, request, k.sessao, orgId, "WHATSAPP", `Enviou o modelo ${nome} para aprovação da Meta`);
      return json({ ok: true, nome, status: d.status || "PENDING" });
    } catch (e) { return falhou(e); }
  }
  if (r === "modelos/excluir" && metodo === "POST") {
    const negado = precisa("ADMIN"); if (negado) return negado;
    const { corpo, erro } = await ler(); if (erro) return erro;
    const nome = String(corpo.nome || "");
    if (!/^[a-z0-9_]{1,512}$/.test(nome)) return json({ erro: "Modelo inválido." }, 400);
    try { const { conta, token } = await comConta(); await graphZap(token, "DELETE", `${encodeURIComponent(conta.waba_id)}/message_templates?name=${encodeURIComponent(nome)}`); return json({ ok: true }); }
    catch (e) { return falhou(e); }
  }

  // Clientes do WhatsApp (todo mundo que já falou com a empresa), com etiquetas e descadastro.
  if (r === "clientes" && metodo === "GET") {
    const q = String(url.searchParams.get("q") || "").trim().slice(0, 60), et = String(url.searchParams.get("etiqueta") || "").trim().slice(0, 40);
    const conds = ["org_id=?"], args = [orgId];
    if (q) { conds.push("(nome LIKE ? OR telefone LIKE ?)"); args.push(`%${q}%`, `%${digitos(q) || q}%`); }
    if (et) { conds.push("(',' || REPLACE(COALESCE(etiquetas,''),', ',',') || ',') LIKE ?"); args.push(`%,${et},%`); }
    const [lista, tot, ets] = await Promise.all([
      linhasDe(env, `SELECT telefone, nome, etiquetas, optout, ultimo_ms, ultima_entrada_ms FROM plt_zap_contatos WHERE ${conds.join(" AND ")} ORDER BY ultimo_ms DESC LIMIT 500`, ...args),
      env.DB.prepare(`SELECT COUNT(*) n, SUM(optout) sairam FROM plt_zap_contatos WHERE ${conds.join(" AND ")}`).bind(...args).first(),
      linhasDe(env, "SELECT etiquetas FROM plt_zap_contatos WHERE org_id=? AND etiquetas IS NOT NULL AND etiquetas<>'' LIMIT 5000", orgId)
    ]);
    const contagem = {};
    for (const x of ets) for (const e of etiquetasDe(x.etiquetas)) contagem[e] = (contagem[e] || 0) + 1;
    return json({ clientes: lista.map(c => ({ ...c, etiquetas: etiquetasDe(c.etiquetas), optout: Boolean(c.optout), janela_aberta: agora - Number(c.ultima_entrada_ms || 0) < JANELA_24H })), total: Number(tot?.n || 0), descadastrados: Number(tot?.sairam || 0), etiquetas: Object.entries(contagem).sort((a, b) => b[1] - a[1]).map(([nome, n]) => ({ nome, n })) });
  }
  if ((m = r.match(/^clientes\/(\d{8,15})$/)) && metodo === "POST") {
    const negado = precisa("AGENTE"); if (negado) return negado;
    const { corpo, erro } = await ler(); if (erro) return erro;
    const ets = (Array.isArray(corpo.etiquetas) ? corpo.etiquetas : etiquetasDe(corpo.etiquetas)).map(x => cortar(String(x).replace(/,/g, " "), 30)).filter(Boolean).slice(0, 12);
    await env.DB.prepare("UPDATE plt_zap_contatos SET etiquetas=?, nome=COALESCE(NULLIF(?,''),nome), optout=COALESCE(?,optout) WHERE org_id=? AND telefone=?").bind(ets.join(", ") || null, k.txt(corpo.nome, 80) || "", corpo.optout === undefined ? null : corpo.optout ? 1 : 0, orgId, m[1]).run();
    return json({ ok: true });
  }
  if (r === "clientes/importar" && metodo === "POST") {
    const negado = precisa("ADMIN"); if (negado) return negado;
    const { corpo, erro } = await ler(400000); if (erro) return erro;
    if (corpo.consentimento !== true) return json({ erro: "Confirme que essas pessoas autorizaram receber mensagens da empresa no WhatsApp (exigência da Meta e da LGPD)." }, 400);
    const linhas = (Array.isArray(corpo.linhas) ? corpo.linhas : []).slice(0, 5000).map(l => {
      let t = digitos(l.telefone); if (t.length === 10 || t.length === 11) t = "55" + t;
      return t.length >= 12 && t.length <= 15 ? [t, cortar(l.nome, 80), etiquetasDe(l.etiquetas).map(x => cortar(x, 30)).slice(0, 12).join(", ")] : null;
    }).filter(Boolean);
    for (let i = 0; i < linhas.length; i += 80) await env.DB.batch(linhas.slice(i, i + 80).map(([t, n, e]) => env.DB.prepare("INSERT INTO plt_zap_contatos(org_id,telefone,nome,etiquetas,ultimo_ms) VALUES(?,?,?,?,?) ON CONFLICT(org_id,telefone) DO UPDATE SET nome=COALESCE(NULLIF(excluded.nome,''),nome), etiquetas=COALESCE(NULLIF(excluded.etiquetas,''),etiquetas)").bind(orgId, t, n || null, e || null, 0)));
    await k.auditar(env, request, k.sessao, orgId, "WHATSAPP", `Importou ${linhas.length} cliente(s) do WhatsApp`);
    return json({ ok: true, importados: linhas.length });
  }

  // Um modelo para um cliente só (reabre a conversa quando a janela de 24h já fechou).
  if ((m = r.match(/^clientes\/(\d{8,15})\/modelo$/)) && metodo === "POST") {
    const negado = precisa("AGENTE"); if (negado) return negado;
    const { corpo, erro } = await ler(); if (erro) return erro;
    if (!/^[a-z0-9_]{1,512}$/.test(String(corpo.modelo || "")) || !/^[a-z]{2}(_[A-Z]{2})?$/.test(String(corpo.idioma || ""))) return json({ erro: "Escolha um modelo aprovado." }, 400);
    const c = await env.DB.prepare("SELECT nome FROM plt_zap_contatos WHERE org_id=? AND telefone=?").bind(orgId, m[1]).first();
    if (!c) return json({ erro: "Cliente não encontrado." }, 404);
    try {
      const { conta, token } = await comConta();
      const params = (Array.isArray(corpo.variaveis) ? corpo.variaveis : []).slice(0, 10).map(v => ({ type: "text", text: v === "{nome}" ? (String(c.nome || "").split(" ")[0] || "cliente") : cortar(v || "-", 200) }));
      const d = await graphZap(token, "POST", `${encodeURIComponent(conta.phone_number_id)}/messages`, { messaging_product: "whatsapp", to: m[1], type: "template", template: { name: corpo.modelo, language: { code: corpo.idioma }, ...(params.length ? { components: [{ type: "body", parameters: params }] } : {}) } });
      await env.DB.batch([
        env.DB.prepare("INSERT OR IGNORE INTO plt_zap_msgs(org_id,telefone,direcao,origem,texto,wamid,status,criado_ms) VALUES(?,?,'S','EQUIPE',?,?,'ENVIADA',?)").bind(orgId, m[1], `[Modelo ${corpo.modelo}]`, d?.messages?.[0]?.id || null, agora),
        env.DB.prepare("UPDATE plt_zap_contatos SET pausado_ate=MAX(pausado_ate,?), ultimo_ms=? WHERE org_id=? AND telefone=?").bind(agora + PAUSA_HUMANO_MS, agora, orgId, m[1])
      ]);
      return json({ ok: true });
    } catch (e) { return falhou(e); }
  }

  // Respostas rápidas da equipe (atalhos de texto nas conversas).
  if (r === "respostas" && metodo === "GET") {
    const conta = await contaDa(env, orgId);
    return json({ respostas: lerConfig(conta).respostas_rapidas || [] });
  }
  if (r === "respostas" && metodo === "POST") {
    const negado = precisa("AGENTE"); if (negado) return negado;
    const { corpo, erro } = await ler(); if (erro) return erro;
    const lista = (Array.isArray(corpo.respostas) ? corpo.respostas : []).slice(0, 60).map(x => ({ atalho: cortar(String(x.atalho || "").replace(/^\/+/, ""), 30), texto: cortar(x.texto, 1500) })).filter(x => x.atalho && x.texto);
    const conta = await contaDa(env, orgId);
    const cfg = (() => { try { return JSON.parse(conta?.config || "{}") || {}; } catch { return {}; } })();
    cfg.respostas_rapidas = lista;
    await env.DB.prepare(`INSERT INTO plt_zap_contas(org_id,ativo,modo,config,atualizado_ms) VALUES(?,1,'BOTOES',?,?) ON CONFLICT(org_id) DO UPDATE SET config=excluded.config, atualizado_ms=excluded.atualizado_ms`).bind(orgId, JSON.stringify(cfg), agora).run();
    return json({ ok: true, respostas: lista });
  }

  // Campanhas: envio de um modelo aprovado para uma lista de clientes, em fila (a DENIA respeita o limite da Meta).
  if (r === "campanhas" && metodo === "GET") {
    const lista = await linhasDe(env, `SELECT c.*, (SELECT COUNT(*) FROM plt_zap_envios e WHERE e.campanha_id=c.id AND e.status IN ('ENTREGUE','LIDA')) entregues, (SELECT COUNT(*) FROM plt_zap_envios e WHERE e.campanha_id=c.id AND e.status='LIDA') lidas,
      (SELECT COUNT(*) FROM plt_zap_msgs mm JOIN plt_zap_envios e ON e.telefone=mm.telefone AND e.campanha_id=c.id WHERE mm.org_id=c.org_id AND mm.direcao='E' AND mm.criado_ms>c.criado_ms AND mm.criado_ms<COALESCE(c.fim_ms, c.criado_ms)+3*86400000) respostas
      FROM plt_zap_campanhas c WHERE c.org_id=? ORDER BY c.id DESC LIMIT 50`, orgId);
    return json({ campanhas: lista.map(c => ({ ...c, variaveis: JSON.parse(c.variaveis || "[]") })) });
  }
  if (r === "campanhas" && metodo === "POST") {
    const negado = precisa("ADMIN"); if (negado) return negado;
    const { corpo, erro } = await ler(200000); if (erro) return erro;
    const nome = k.txt(corpo.nome, 80), modelo = String(corpo.modelo || ""), idioma = String(corpo.idioma || "pt_BR");
    if (!nome || !/^[a-z0-9_]{1,512}$/.test(modelo) || !/^[a-z]{2}(_[A-Z]{2})?$/.test(idioma)) return json({ erro: "Escolha o nome da campanha e um modelo aprovado." }, 400);
    const vars = (Array.isArray(corpo.variaveis) ? corpo.variaveis : []).slice(0, 10).map(v => (v === "{nome}" ? "{nome}" : cortar(v, 200)));
    // Quem recebe: todos, uma etiqueta, quem falou nos últimos N dias, ou uma lista escolhida. Nunca quem pediu para sair.
    const conds = ["org_id=?", "optout=0"], args = [orgId];
    if (corpo.publico === "etiqueta") { conds.push("(',' || REPLACE(COALESCE(etiquetas,''),', ',',') || ',') LIKE ?"); args.push(`%,${String(corpo.etiqueta || "").trim()},%`); }
    else if (corpo.publico === "recentes") { conds.push("ultima_entrada_ms>?"); args.push(agora - Math.min(365, Math.max(1, Number(corpo.dias) || 30)) * 86400000); }
    else if (corpo.publico === "lista") { const tels = (Array.isArray(corpo.telefones) ? corpo.telefones : []).map(digitos).filter(t => t.length >= 10).slice(0, 10000); if (!tels.length) return json({ erro: "Escolha ao menos um cliente." }, 400); conds.push(`telefone IN (${tels.map(() => "?").join(",")})`); args.push(...tels); }
    const alvo = await linhasDe(env, `SELECT telefone, nome FROM plt_zap_contatos WHERE ${conds.join(" AND ")} LIMIT 10000`, ...args);
    if (!alvo.length) return json({ erro: "Nenhum cliente para esse público (quem pediu para sair nunca recebe)." }, 400);
    if (corpo.simular) return json({ total: alvo.length });
    const agendada = Number(corpo.agendada_ms) > agora ? Number(corpo.agendada_ms) : agora;
    const ins = await env.DB.prepare("INSERT INTO plt_zap_campanhas(org_id,nome,modelo,idioma,variaveis,status,total,agendada_ms,criado_por,criado_ms) VALUES(?,?,?,?,?,?,?,?,?,?)")
      .bind(orgId, nome, modelo, idioma, JSON.stringify(vars), "AGENDADA", alvo.length, agendada, k.sessao?.usuario?.email || "", agora).run();
    const cid = ins.meta.last_row_id;
    for (let i = 0; i < alvo.length; i += 90) await env.DB.batch(alvo.slice(i, i + 90).map(a => env.DB.prepare("INSERT OR IGNORE INTO plt_zap_envios(campanha_id,org_id,telefone,nome) VALUES(?,?,?,?)").bind(cid, orgId, a.telefone, a.nome || null)));
    await k.auditar(env, request, k.sessao, orgId, "WHATSAPP", `Criou a campanha "${nome}" (${alvo.length} clientes, modelo ${modelo})`);
    return json({ ok: true, id: cid, total: alvo.length });
  }
  if ((m = r.match(/^campanhas\/(\d{1,12})\/(cancelar|pausar|retomar)$/)) && metodo === "POST") {
    const negado = precisa("ADMIN"); if (negado) return negado;
    const novo = { cancelar: "CANCELADA", pausar: "PAUSADA", retomar: "AGENDADA" }[m[2]];
    await env.DB.prepare("UPDATE plt_zap_campanhas SET status=? WHERE id=? AND org_id=? AND status NOT IN ('CONCLUIDA','CANCELADA')").bind(novo, Number(m[1]), orgId).run();
    return json({ ok: true });
  }
  if ((m = r.match(/^campanhas\/(\d{1,12})$/)) && metodo === "GET") {
    const envios = await linhasDe(env, "SELECT telefone, nome, status, erro, ms FROM plt_zap_envios WHERE campanha_id=? AND org_id=? ORDER BY ms DESC LIMIT 1000", Number(m[1]), orgId);
    return json({ envios });
  }
  return null;
}

// Cron: envia as campanhas em fila, devagar (até 120 por empresa a cada 5 minutos), registrando cada envio.
export async function processarCampanhas(env, k) {
  const agora = k.agora(env);
  const camps = await linhasDe(env, "SELECT c.*, z.phone_number_id, z.token_cifrado, z.config zap_config FROM plt_zap_campanhas c JOIN plt_zap_contas z ON z.org_id=c.org_id WHERE c.status IN ('AGENDADA','ENVIANDO') AND c.agendada_ms<=? ORDER BY c.id LIMIT 5", agora);
  for (const c of camps) {
    if (!c.token_cifrado || !c.phone_number_id) { await env.DB.prepare("UPDATE plt_zap_campanhas SET status='PAUSADA' WHERE id=?").bind(c.id).run(); continue; }
    const token = await k.decifrar(env, c.token_cifrado);
    const vars = JSON.parse(c.variaveis || "[]");
    const fila = await linhasDe(env, "SELECT telefone, nome FROM plt_zap_envios WHERE campanha_id=? AND status='PENDENTE' LIMIT 120", c.id);
    if (!fila.length) { await env.DB.prepare("UPDATE plt_zap_campanhas SET status='CONCLUIDA', fim_ms=? WHERE id=?").bind(agora, c.id).run(); continue; }
    await env.DB.prepare("UPDATE plt_zap_campanhas SET status='ENVIANDO' WHERE id=?").bind(c.id).run();
    let ok = 0, falha = 0, seguidas = 0;
    const cfgCamp = lerConfig({ config: c.zap_config });
    for (const p of fila) {
      if (bloqueadoNoChatbot(cfgCamp, p.telefone)) { await env.DB.prepare("UPDATE plt_zap_envios SET status='FALHOU', erro='Número bloqueado pela empresa' WHERE campanha_id=? AND telefone=?").bind(c.id, p.telefone).run(); continue; }
      const params = vars.map(v => ({ type: "text", text: v === "{nome}" ? (String(p.nome || "").split(" ")[0] || "cliente") : String(v || "-") }));
      const corpo = { messaging_product: "whatsapp", to: p.telefone, type: "template", template: { name: c.modelo, language: { code: c.idioma }, ...(params.length ? { components: [{ type: "body", parameters: params }] } : {}) } };
      let wamid = null, erro = null;
      try {
        const r = await fetch(`${GRAPH}/${encodeURIComponent(c.phone_number_id)}/messages`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(15000) });
        const d = await r.json().catch(() => ({}));
        if (r.ok) wamid = d?.messages?.[0]?.id || null; else erro = cortar(`${d?.error?.code || r.status}: ${d?.error?.error_data?.details || d?.error?.message || "erro"}`, 300);
      } catch (e) { erro = cortar(e?.message || "falha de rede", 300); }
      const ms = k.agora(env);
      await env.DB.batch([
        env.DB.prepare("UPDATE plt_zap_envios SET status=?, wamid=?, erro=?, ms=? WHERE campanha_id=? AND telefone=?").bind(wamid ? "ENVIADA" : "FALHOU", wamid, erro, ms, c.id, p.telefone),
        env.DB.prepare("INSERT OR IGNORE INTO plt_zap_msgs(org_id,telefone,direcao,origem,texto,wamid,status,erro,criado_ms) VALUES(?,?,'S','CAMPANHA',?,?,?,?,?)").bind(c.org_id, p.telefone, `[Campanha "${c.nome}" — modelo ${c.modelo}]`, wamid, wamid ? "ENVIADA" : "FALHOU", erro, ms)
      ]);
      if (wamid) { ok++; seguidas = 0; } else { falha++; seguidas++; }
      // Token inválido, número bloqueado ou modelo pausado: para a campanha em vez de insistir.
      if (seguidas >= 15 || /^(190|132001|132015|132016|131031|368):/.test(erro || "")) { await env.DB.prepare("UPDATE plt_zap_campanhas SET status='PAUSADA' WHERE id=?").bind(c.id).run(); break; }
    }
    await env.DB.prepare("UPDATE plt_zap_campanhas SET enviados=enviados+?, falhas=falhas+? WHERE id=?").bind(ok, falha, c.id).run();
  }
}
