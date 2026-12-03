import { registrarUso, lerLimitesMeta, orgDoUso, recursoDo, comOrgUso } from "./uso.js";
// DENIA Platform — Instagram e Facebook (API oficial da Meta).
// Conexão por marca (Login do Facebook), publicação dos posts aprovados no horário (cron) e "Publicar agora".
//
// Secrets no Worker denia-landing: META_APP_ID, META_APP_SECRET e, se o app usar "Login do Facebook
// para Empresas", META_CONFIG_ID (o ID da configuração com as permissões). Opcional: META_GRAPH_VERSION.
//
// O cookie de sessão da plataforma é SameSite=Strict, então a volta da Meta não traz a sessão:
// ela é validada por um "state" assinado e de uso único.

import { contaGoogleDe, publicarGoogle, googleConfigurada, conferirPostGoogle, apagarPostGoogle, descartarPerfilVazio, limparConexoesOrfas, tirarDaListaSemConexao } from "./google.js";

const GRAPH_PADRAO = "v25.0";
// Publicar, ler os números (insights), responder e moderar comentários do Instagram e da página.
const PERMISSOES = ["pages_show_list", "pages_read_engagement", "pages_manage_posts", "pages_manage_engagement", "pages_read_user_content", "read_insights",
  "instagram_basic", "instagram_content_publish", "instagram_manage_comments", "instagram_manage_insights", "business_management"];
// Caixa de mensagens (Direct e Messenger): só pede quando a Meta já aprovou estas permissões para o app (META_MENSAGENS=1).
const PERMISSOES_MENSAGENS = ["pages_messaging", "instagram_manage_messages"];
const VALIDADE_STATE_MS = 15 * 60000;
const MAX_TENTATIVAS = 3;
const JANELA_ATRASO_MS = 48 * 3600000; // post agendado há mais de 48 h não sai sozinho (evita surpresa)

const DDL = [
  `CREATE TABLE IF NOT EXISTS plt_mk_contas (id INTEGER PRIMARY KEY AUTOINCREMENT, org_id INTEGER NOT NULL, marca_id INTEGER NOT NULL, pagina_id TEXT NOT NULL, pagina_nome TEXT, ig_id TEXT, ig_usuario TEXT, token_cifrado TEXT NOT NULL, criado_por TEXT, criado_ms INTEGER NOT NULL, atualizado_ms INTEGER NOT NULL, UNIQUE(org_id, marca_id))`
];
const prontos = new WeakSet();
export async function garantir(env) {
  if (prontos.has(env.DB)) return;
  await env.DB.batch(DDL.map(s => env.DB.prepare(s)));
  await env.DB.prepare("ALTER TABLE plt_mk_posts ADD COLUMN publicacao TEXT").run().catch(() => { });
  await env.DB.prepare("ALTER TABLE plt_mk_posts ADD COLUMN tentativas INTEGER NOT NULL DEFAULT 0").run().catch(() => { });
  for (const c of ["conexao_erro TEXT", "verificado_ms INTEGER"]) await env.DB.prepare("ALTER TABLE plt_mk_contas ADD COLUMN " + c).run().catch(() => { });
  prontos.add(env.DB);
}

const versao = env => String(env.META_GRAPH_VERSION || GRAPH_PADRAO).trim();
export const metaConfigurada = env => Boolean(String(env.META_APP_ID || "").trim() && String(env.META_APP_SECRET || "").trim());

// Nome curto da chamada (sem ids) para a página Consumo: "GET media", "POST media_publish", "POST photos"…
function operacaoMeta(metodo, caminho) {
  const partes = String(caminho).split("?")[0].split("/").filter(x => x && !/^\d+$/.test(x));
  return `${metodo} ${partes.slice(-1)[0] || "objeto"}`.slice(0, 50);
}
// Dados públicos da página e do Instagram para completar o cadastro do perfil (só o que estiver vazio).
async function preencherPelaMeta(env, orgId, marcaId, p) {
  const [pag, ig] = await Promise.all([
    graph(env, "GET", p.id, { fields: "about,description,category,website,phone,whatsapp_number,link,location{city,state},picture.width(512).height(512){url,is_silhouette}", access_token: p.token }).catch(() => ({})),
    p.ig_id ? graph(env, "GET", p.ig_id, { fields: "profile_picture_url,biography,website,username", access_token: p.token }).catch(() => ({})) : {}
  ]);
  const cidade = [pag.location?.city, pag.location?.state].filter(Boolean).join(" — ");
  const { preencherMarca } = await import("./marketing.js");
  return preencherMarca(env, orgId, marcaId, {
    segmento: pag.category, cidade, whatsapp: pag.whatsapp_number || pag.phone, site: pag.website || ig.website,
    facebook: pag.link, instagram: ig.username || p.ig_usuario,
    sobre: [ig.biography, pag.about, pag.description].filter(Boolean).join("\n"),
    logos: [ig.profile_picture_url, pag.picture?.data?.is_silhouette ? "" : pag.picture?.data?.url]
  });
}
export async function graph(env, metodo, caminho, params = {}) {
  const url = new URL(`https://graph.facebook.com/${versao(env)}/${caminho.replace(/^\//, "")}`);
  const init = { method: metodo, signal: AbortSignal.timeout(30000) };
  if (metodo === "GET" || metodo === "DELETE") for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  else { init.body = new URLSearchParams(params); init.headers = { "content-type": "application/x-www-form-urlencoded" }; }
  const inicio = Date.now(), org = orgDoUso(env);
  let r;
  try { r = await fetch(url.toString(), init); }
  catch (e) { registrarUso(org, "meta", operacaoMeta(metodo, caminho), "", { erro: true, ms: Date.now() - inicio }, recursoDo(env)); throw e; }
  lerLimitesMeta(org, r.headers);
  const d = await r.json().catch(() => ({}));
  registrarUso(org, "meta", operacaoMeta(metodo, caminho), "", { erro: !r.ok || Boolean(d.error), limitada: [4, 17, 32, 613, 80001, 80002].includes(Number(d.error?.code)), ms: Date.now() - inicio }, recursoDo(env));
  if (!r.ok || d.error) {
    const e = new Error(explicarErro(d.error, r.status));
    e.codigo = d.error?.code; e.sub = d.error?.error_subcode;
    throw e;
  }
  return d;
}
function explicarErro(err, status) {
  const c = err?.code, msg = String(err?.message || `HTTP ${status}`);
  if (c === 190) return "O acesso à conta da Meta expirou ou foi removido. Conecte de novo em Contas conectadas.";
  if (c === 10 || c === 200 || c === 3 || (c >= 200 && c < 300)) return "A Meta não deu permissão para esta ação. Conecte a marca de novo (Marcas → Conectar Instagram e Facebook) e aceite todas as permissões pedidas — as novas liberam números, comentários e respostas.";
  if (c === 4 || c === 17 || c === 32 || c === 613) return "Limite de publicações da Meta atingido por agora. A DENIA tenta de novo mais tarde.";
  if (c === 9004 || /image|imagem|media/i.test(msg) && c === 100) return "O Instagram não conseguiu baixar a imagem do post. Gere a arte de novo e tente outra vez.";
  return "A Meta respondeu: " + msg.slice(0, 220);
}

// ----- State assinado (uso único)
async function assinarState(k, dados) {
  const corpo = k.b64url(new TextEncoder().encode(JSON.stringify(dados)));
  return corpo + "." + await k.hmac(await k.segredo(k.env), "meta-state:" + corpo);
}
async function lerState(k, state) {
  const [corpo, sig] = String(state || "").split(".");
  if (!corpo || !sig || sig !== await k.hmac(await k.segredo(k.env), "meta-state:" + corpo)) return null;
  try { return JSON.parse(new TextDecoder().decode(k.deB64url(corpo))); } catch { return null; }
}

// ----- Link público e assinado da imagem (o Instagram busca a arte por um endereço aberto)
export async function urlPublicaMidia(k, base, midiaId) {
  const sig = (await k.hmac(await k.segredo(k.env), "midia-publica:" + midiaId)).slice(0, 32);
  const r = await k.env?.DB?.prepare("SELECT nome_arquivo, mime FROM plt_mk_midias WHERE id=?").bind(Number(midiaId)).first().catch(() => null);
  const ext = /^video\//.test(r?.mime || "") ? (r.mime === "video/quicktime" ? "mov" : "mp4") : "jpg";
  return r?.nome_arquivo ? `${base}/m/${midiaId}-${sig}/${String(r.nome_arquivo).replace(/[^a-z0-9-]/gi, "")}.${ext}` : `${base}/m/${midiaId}-${sig}.${ext}`;
}
export async function servirMidiaPublica(env, k, caminho, request) {
  const m = caminho.match(/^\/m\/(\d{1,12})-([A-Za-z0-9_-]{32})(?:\.(?:jpg|mp4|mov)|\/[a-z0-9-]{1,90}\.(?:jpg|mp4|mov))$/i);
  if (!m) return new Response("Não encontrado.", { status: 404 });
  const certo = (await k.hmac(await k.segredo(env), "midia-publica:" + m[1])).slice(0, 32);
  if (certo !== m[2]) return new Response("Não encontrado.", { status: 404 });
  const r = await env.DB.prepare("SELECT mime, dados, arquivo, nome_arquivo FROM plt_mk_midias WHERE id=?").bind(Number(m[1])).first();
  if (!r) return new Response("Não encontrado.", { status: 404 });
  if (r.arquivo) { const { servirArquivo } = await import("./marketing.js"); const resp = await servirArquivo(env, request || new Request("https://x/"), r); resp.headers.set("cache-control", "public, max-age=86400"); return resp; }
  const bin = Uint8Array.from(atob(r.dados), c => c.charCodeAt(0));
  return new Response(bin, { headers: { "content-type": r.mime || "image/jpeg", "cache-control": "public, max-age=86400" } });
}

// Endereço público da plataforma para os retornos do Google e da Meta: sempre o oficial (SITE_URL), senão o do
// pedido sem "www" e com https. Assim o endereço de retorno é o mesmo no computador e no celular.
const baseDe = (request, env) => {
  const site = String(env?.SITE_URL || "").trim().replace(/\/+$/, "");
  if (/^https:\/\/[^/\s]+$/.test(site)) return site;
  const u = new URL(request.url);
  const local = /^(localhost|127\.|\[::1\])/.test(u.hostname) || u.hostname.endsWith(".test");
  return local ? u.origin : `https://${u.host.replace(/^www\./i, "")}`;
};
async function guardarBase(env, base) {
  await env.DB.prepare("INSERT OR REPLACE INTO plt_meta(chave,valor) VALUES('base_url',?)").bind(base).run();
}
async function baseGuardada(env) {
  return String(env.SITE_URL || (await env.DB.prepare("SELECT valor FROM plt_meta WHERE chave='base_url'").first().catch(() => null))?.valor || "").replace(/\/+$/, "");
}

// ----- Rotas da empresa: /api/orgs/:id/mk/meta/...
export async function rotasMeta(request, env, k, orgId, papel, resto) {
  const { json, txt, pode, agora, auditar, sessao } = k;
  if (!resto.startsWith("meta/") && !/^posts\/\d{1,12}\/publicar$/.test(resto)) return null;
  await garantir(env);
  const metodo = request.method;
  const url = new URL(request.url);

  if (resto === "meta/estado" && metodo === "GET") {
    await limparConexoesOrfas(env, orgId);
    await verificarContasMeta(env, k, orgId);
    const contas = (await env.DB.prepare("SELECT marca_id, pagina_id, pagina_nome, ig_id, ig_usuario, atualizado_ms, conexao_erro, verificado_ms FROM plt_mk_contas WHERE org_id=?").bind(orgId).all())?.results || [];
    return json({ configurada: metaConfigurada(env), faltando: ["META_APP_ID", "META_APP_SECRET"].filter(n => !String(env[n] || "").trim()), contas });
  }

  if (resto === "meta/conectar" && metodo === "GET") {
    if (!pode(papel, "ADMIN")) return json({ erro: "Somente administradores conectam contas." }, 403);
    if (!metaConfigurada(env)) return json({ erro: "A conexão com a Meta ainda não foi configurada: faltam os secrets META_APP_ID e META_APP_SECRET no Worker denia-landing.", codigo: "META_NAO_CONFIGURADA" }, 503);
    const marcaId = Number(url.searchParams.get("marca"));
    const marca = await env.DB.prepare("SELECT id FROM plt_mk_marcas WHERE id=? AND org_id=?").bind(marcaId, orgId).first();
    if (!marca) return json({ erro: "Marca não encontrada." }, 404);
    const base = baseDe(request, env);
    await guardarBase(env, base);
    const nonce = k.b64url(crypto.getRandomValues(new Uint8Array(18)));
    const state = await assinarState(k, { o: orgId, m: marcaId, u: sessao.usuario.id, n: nonce, e: agora(env) + VALIDADE_STATE_MS });
    await env.DB.prepare("INSERT OR REPLACE INTO plt_meta(chave,valor) VALUES(?,?)").bind("meta_n_" + nonce, await k.cifrar(env, JSON.stringify({ o: orgId, m: marcaId, u: sessao.usuario.id, e: agora(env) + VALIDADE_STATE_MS }))).run();
    const dialogo = new URL(`https://www.facebook.com/${versao(env)}/dialog/oauth`);
    dialogo.searchParams.set("client_id", String(env.META_APP_ID).trim());
    dialogo.searchParams.set("redirect_uri", base + "/api/meta/retorno");
    dialogo.searchParams.set("state", state);
    dialogo.searchParams.set("response_type", "code");
    if (String(env.META_CONFIG_ID || "").trim()) dialogo.searchParams.set("config_id", String(env.META_CONFIG_ID).trim());
    else dialogo.searchParams.set("scope", [...PERMISSOES, ...(String(env.META_MENSAGENS || "") === "1" ? PERMISSOES_MENSAGENS : [])].join(","));
    return new Response(null, { status: 302, headers: { location: dialogo.toString() } });
  }

  // Páginas devolvidas pela Meta para a pessoa escolher a da marca.
  if (resto === "meta/paginas" && metodo === "GET") {
    const n = txt(url.searchParams.get("n"), 60);
    const reg = await lerNonce(env, k, n);
    if (!reg || reg.o !== orgId || reg.u !== sessao.usuario.id || !reg.paginas) return json({ erro: "A conexão expirou. Clique em Conectar de novo." }, 410);
    // Quais já estão na DENIA (para não duplicar e já virem desmarcadas). Só contam perfis ativos.
    await limparConexoesOrfas(env, orgId);
    const ja = new Map(((await env.DB.prepare("SELECT c.pagina_id, m.nome FROM plt_mk_contas c JOIN plt_mk_marcas m ON m.id=c.marca_id AND m.ativa=1 WHERE c.org_id=?").bind(orgId).all()).results || []).map(x => [x.pagina_id, x.nome || "um perfil"]));
    return json({ marca_id: reg.m, paginas: reg.paginas.map(p => ({ id: p.id, nome: p.nome, ig_id: p.ig_id || null, ig_usuario: p.ig_usuario || null, ...(ja.has(p.id) ? { conectado_em: ja.get(p.id) } : {}) })) });
  }
  if (resto === "meta/escolher" && metodo === "POST") {
    if (!pode(papel, "ADMIN")) return json({ erro: "Somente administradores conectam contas." }, 403);
    const { corpo, erro } = await k.lerCorpo(request, 2000);
    if (erro) return erro;
    const reg = await lerNonce(env, k, txt(corpo.n, 60));
    if (!reg || reg.o !== orgId || reg.u !== sessao.usuario.id || !reg.paginas) return json({ erro: "A conexão expirou. Clique em Conectar de novo." }, 410);
    // Uma ou várias páginas. Trava contra duplicados: a mesma página (e o Instagram ligado a ela) fica em UM perfil
    // da DENIA só. Se já está na DENIA, só renova a conexão onde ela já está; a primeira página nova vai para o
    // perfil que pediu a conexão; cada outra página nova vira um perfil novo.
    const ids = [...new Set((Array.isArray(corpo.pagina_ids) ? corpo.pagina_ids : [corpo.pagina_id]).map(x => String(x || "")).filter(Boolean))].slice(0, 30);
    const escolhidas = ids.map(id => reg.paginas.find(x => x.id === id)).filter(Boolean);
    if (!escolhidas.length) return json({ erro: "Escolha uma das páginas." }, 400);
    const conectadas = [];
    let pedidoUsado = Boolean(await env.DB.prepare("SELECT 1 FROM plt_mk_contas WHERE org_id=? AND marca_id=? AND pagina_id IN (SELECT value FROM json_each(?))").bind(orgId, reg.m, JSON.stringify(escolhidas.map(p => p.id))).first());
    for (const p of escolhidas) {
      const existente = await env.DB.prepare("SELECT c.marca_id, m.nome FROM plt_mk_contas c JOIN plt_mk_marcas m ON m.id=c.marca_id WHERE c.org_id=? AND (c.pagina_id=? OR (c.ig_id IS NOT NULL AND c.ig_id=?)) AND m.ativa=1 ORDER BY (c.marca_id=?) DESC, c.id LIMIT 1").bind(orgId, p.id, p.ig_id || "", reg.m).first();
      let marcaId;
      if (existente) marcaId = existente.marca_id;
      else if (!pedidoUsado) {
        marcaId = reg.m; pedidoUsado = true;
        if (corpo.renomear === true) await env.DB.prepare("UPDATE plt_mk_marcas SET nome=? WHERE id=? AND org_id=?").bind(String(p.nome || "").slice(0, 200) || "Novo perfil", marcaId, orgId).run();
      } else marcaId = (await env.DB.prepare("INSERT INTO plt_mk_marcas(org_id,nome,ativa,criado_ms) VALUES(?,?,1,?) RETURNING id").bind(orgId, String(p.nome || "Novo perfil").slice(0, 200), agora(env)).first()).id;
      // Cópias antigas da mesma página ou do mesmo Instagram em outros perfis da DENIA (de versões anteriores) saem aqui.
      const copias = (await env.DB.prepare("SELECT marca_id FROM plt_mk_contas WHERE org_id=? AND (pagina_id=? OR (ig_id IS NOT NULL AND ig_id=?)) AND marca_id<>?").bind(orgId, p.id, p.ig_id || "", marcaId).all())?.results || [];
      if (copias.length) {
        await env.DB.prepare("DELETE FROM plt_mk_contas WHERE org_id=? AND (pagina_id=? OR (ig_id IS NOT NULL AND ig_id=?)) AND marca_id<>?").bind(orgId, p.id, p.ig_id || "", marcaId).run();
        await auditar(env, request, sessao, orgId, "INTEGRACAO", `Meta: cópia(s) duplicada(s) da página ${p.nome} retirada(s) da(s) marca(s) ${copias.map(c => "#" + c.marca_id).join(", ")}`);
      }
      await env.DB.prepare(`INSERT INTO plt_mk_contas(org_id,marca_id,pagina_id,pagina_nome,ig_id,ig_usuario,token_cifrado,criado_por,criado_ms,atualizado_ms) VALUES(?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(org_id, marca_id) DO UPDATE SET pagina_id=excluded.pagina_id, pagina_nome=excluded.pagina_nome, ig_id=excluded.ig_id, ig_usuario=excluded.ig_usuario, token_cifrado=excluded.token_cifrado, criado_por=excluded.criado_por, atualizado_ms=excluded.atualizado_ms, conexao_erro=NULL, verificado_ms=excluded.atualizado_ms`)
        .bind(orgId, marcaId, p.id, p.nome, p.ig_id || null, p.ig_usuario || null, await k.cifrar(env, p.token), sessao.usuario.email, agora(env), agora(env)).run();
      if (p.ig_usuario) await env.DB.prepare("UPDATE plt_mk_marcas SET instagram=COALESCE(NULLIF(instagram,''),?) WHERE id=? AND org_id=?").bind(p.ig_usuario, marcaId, orgId).run();
      await auditar(env, request, sessao, orgId, "INTEGRACAO", `Meta conectada à marca #${marcaId}: página ${p.nome}${p.ig_usuario ? " · @" + p.ig_usuario : " (sem Instagram profissional ligado)"}`);
      const trabalho = preencherPelaMeta(env, orgId, marcaId, p).catch(e => { console.error("preencher pela Meta", e?.message); return { preenchidos: [] }; });
      if (k.emSegundoPlano) k.emSegundoPlano(() => trabalho);
      const auto = await Promise.race([trabalho, new Promise(r => setTimeout(() => r({ preenchidos: [] }), 6000))]);
      conectadas.push({ marca_id: marcaId, pagina: p.nome, instagram: p.ig_usuario || null, preenchidos: auto.preenchidos, ...(existente ? { ja_estava_em: existente.nome } : {}) });
    }
    await env.DB.prepare("DELETE FROM plt_meta WHERE chave=?").bind("meta_n_" + txt(corpo.n, 60)).run();
    const descartado = !pedidoUsado && corpo.renomear === true && await descartarPerfilVazio(env, orgId, reg.m);
    const pri = conectadas[0];
    return json({ ok: true, pagina: pri.pagina, instagram: pri.instagram, preenchidos: pri.preenchidos, conectadas, ...(descartado ? { perfil_vazio_descartado: true } : {}) });
  }
  if (resto === "meta/desconectar" && metodo === "POST") {
    if (!pode(papel, "ADMIN")) return json({ erro: "Somente administradores." }, 403);
    const { corpo, erro } = await k.lerCorpo(request, 1000);
    if (erro) return erro;
    const conta = await env.DB.prepare("SELECT id, pagina_nome, ig_usuario FROM plt_mk_contas WHERE org_id=? AND marca_id=?").bind(orgId, Number(corpo.marca_id)).first();
    if (!conta) return json({ ok: true, ja_estava_desconectado: true });
    // Desconecta de verdade: apaga a conexão e confere que ela não ficou no banco.
    await env.DB.prepare("DELETE FROM plt_mk_contas WHERE id=?").bind(conta.id).run();
    if (await env.DB.prepare("SELECT 1 FROM plt_mk_contas WHERE id=?").bind(conta.id).first()) return json({ erro: "Não foi possível desconectar agora. Tente de novo." }, 500);
    await auditar(env, request, sessao, orgId, "INTEGRACAO", `Meta desconectada da marca #${Number(corpo.marca_id)}: página ${conta.pagina_nome || ""}${conta.ig_usuario ? " · @" + conta.ig_usuario : ""}`);
    const saiuDaLista = corpo.tirar_da_lista === true && await tirarDaListaSemConexao(env, orgId, Number(corpo.marca_id));
    return json({ ok: true, pagina: conta.pagina_nome || "", instagram: conta.ig_usuario || null, saiu_da_lista: saiuDaLista });
  }
  if (resto === "meta/verificar" && metodo === "POST") {
    await verificarContasMeta(env, k, orgId, { forcar: true });
    return json({ ok: true });
  }

  const pub = resto.match(/^posts\/(\d{1,12})\/publicar$/);
  if (pub && metodo === "POST") {
    if (!pode(papel, "AGENTE")) return json({ erro: "Seu perfil não tem permissão para esta ação." }, 403);
    const p = await env.DB.prepare("SELECT * FROM plt_mk_posts WHERE id=? AND org_id=?").bind(Number(pub[1]), orgId).first();
    if (!p) return json({ erro: "Post não encontrado." }, 404);
    if (p.status !== "APROVADO") return json({ erro: "Aprove o post antes de publicar." }, 409);
    await guardarBase(env, baseDe(request, env));
    const r = await publicarPost(env, k, p, baseDe(request, env));
    await auditar(env, request, sessao, orgId, "MARKETING", `Post #${p.id}: publicar agora — ${r.resumo}`);
    // Em análise no Google: não é erro, mas também não é "publicado".
    return json(r.ok || r.pendente ? r : { ...r, erro: r.resumo }, r.ok ? 200 : r.pendente ? 202 : 502);
  }
  return json({ erro: "Rota não encontrada." }, 404);
}

async function lerNonce(env, k, n) {
  if (!/^[A-Za-z0-9_-]{10,60}$/.test(n)) return null;
  const v = (await env.DB.prepare("SELECT valor FROM plt_meta WHERE chave=?").bind("meta_n_" + n).first())?.valor;
  if (!v) return null;
  try { const d = JSON.parse(await k.decifrar(env, v)); return d.e > k.agora(env) ? d : null; } catch { return null; }
}

// ----- Volta da Meta: /api/meta/retorno?code&state (sem sessão: SameSite=Strict)
export async function retornoMeta(request, env, k) {
  await garantir(env);
  const url = new URL(request.url);
  const st = await lerState(k, url.searchParams.get("state"));
  const esc = t => String(t).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const pagina = (titulo, texto, destino) => new Response(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(titulo)} — DENIA</title><link rel="stylesheet" href="/assets/css/base.css"><script src="/assets/js/i18n.js"></script></head><body class="retorno-meta"><main><h1>${esc(titulo)}</h1><p>${esc(texto)}</p><p><a class="btn btn-primario" id="seguir" href="${esc(destino)}">Continuar</a></p></main><script src="/assets/js/retorno.js" defer></script></body></html>`, { headers: { "content-type": "text/html; charset=UTF-8" } });
  if (!st || !st.n || st.e < k.agora(env)) return pagina("Conexão expirada", "O pedido de conexão expirou. Volte à plataforma e clique em Conectar de novo.", "/app#/marcas");
  const reg = await lerNonce(env, k, st.n);
  if (!reg || reg.paginas || reg.o !== st.o || reg.u !== st.u) return pagina("Conexão expirada", "Este pedido de conexão já foi usado ou expirou. Clique em Conectar de novo.", "/app#/marcas");
  if (url.searchParams.get("error")) return pagina("Conexão cancelada", "A conexão com o Instagram e o Facebook foi cancelada na Meta. Nada foi alterado.", "/app#/marcas");
  const code = String(url.searchParams.get("code") || "");
  if (!code) return pagina("Conexão não concluída", "A Meta não devolveu a autorização. Tente de novo.", "/app#/marcas");
  try {
    const base = baseDe(request, env);
    const curto = await graph(env, "GET", "oauth/access_token", { client_id: String(env.META_APP_ID).trim(), client_secret: String(env.META_APP_SECRET).trim(), redirect_uri: base + "/api/meta/retorno", code });
    const longo = await graph(env, "GET", "oauth/access_token", { grant_type: "fb_exchange_token", client_id: String(env.META_APP_ID).trim(), client_secret: String(env.META_APP_SECRET).trim(), fb_exchange_token: curto.access_token });
    const contas = await graph(env, "GET", "me/accounts", { fields: "id,name,access_token,instagram_business_account{id,username}", limit: "100", access_token: longo.access_token || curto.access_token });
    const paginas = (contas.data || []).filter(p => p.id && p.access_token).map(p => ({ id: String(p.id), nome: String(p.name || p.id).slice(0, 120), token: p.access_token, ig_id: p.instagram_business_account?.id ? String(p.instagram_business_account.id) : null, ig_usuario: p.instagram_business_account?.username || null }));
    if (!paginas.length) return pagina("Nenhuma página encontrada", "A conta usada não administra nenhuma página do Facebook, ou as páginas não foram liberadas na tela da Meta. Conecte de novo e marque as páginas da marca.", "/app#/marcas");
    await env.DB.prepare("INSERT OR REPLACE INTO plt_meta(chave,valor) VALUES(?,?)").bind("meta_n_" + st.n, await k.cifrar(env, JSON.stringify({ ...reg, paginas, e: k.agora(env) + VALIDADE_STATE_MS }))).run();
    return pagina("Quase pronto", "Contas autorizadas. Agora escolha a página desta marca na plataforma.", `/app#/marcas/meta-${st.n}`);
  } catch (e) {
    console.error("meta retorno", e?.message);
    return pagina("Conexão não concluída", e.message || "Não foi possível falar com a Meta. Tente de novo.", "/app#/marcas");
  }
}

// ----- Publicação
export const textosDe = p => { try { const t = typeof p.textos === "string" ? JSON.parse(p.textos) : p.textos; return t && typeof t === "object" ? t : {}; } catch { return {}; } };
// Texto próprio de cada rede (quando a IA escreveu um por rede); senão a legenda geral.
const legendaDe = (p, canal = "instagram") => {
  const t = textosDe(p);
  if (canal === "facebook" && t.facebook?.legenda) return String(t.facebook.legenda).slice(0, 5000);
  const leg = canal === "instagram" && t.instagram?.legenda ? t.instagram.legenda : p.legenda;
  const tags = canal === "instagram" && t.instagram?.hashtags ? t.instagram.hashtags : p.hashtags;
  return [leg, tags].map(x => String(x || "").trim()).filter(Boolean).join("\n\n").slice(0, 2200);
};
const canaisDe = p => { try { const c = JSON.parse(p.canais || "[]"); return Array.isArray(c) ? c : []; } catch { return []; } };
// Redes do post que contam para "Publicado" (o Facebook não recebe story).
const redesDo = p => canaisDe(p).filter(c => ["instagram", "facebook", "google"].includes(c)).filter(c => !(c === "facebook" && p.formato === "story"));
// Uma rede só conta como publicada com a confirmação dela. No Google, "em análise" (PROCESSING) ainda não conta.
const confirmado = (feito, c) => Boolean(feito[c]?.id) && !(c === "google" && feito[c].estado === "PROCESSING");
const emAnaliseNoGoogle = feito => Boolean(feito.google?.id) && feito.google.estado === "PROCESSING";

// Espera o Instagram/Facebook terminar de processar o vídeo (até ~3 minutos).
async function esperarContainer(env, id, token, espera = 5000, vezes = 36) {
  for (let i = 0; i < vezes; i++) {
    const st = await graph(env, "GET", id, { fields: "status_code,status", access_token: token });
    if (st.status_code === "FINISHED") return;
    if (st.status_code === "ERROR" || st.status_code === "EXPIRED") throw new Error("O Instagram não aceitou o vídeo" + (st.status ? ` (${String(st.status).slice(0, 160)})` : "") + ". Vídeos de Reels: MP4/MOV, de 3 segundos a 15 minutos, vertical 9:16 de preferência.");
    await new Promise(r => setTimeout(r, espera));
  }
  throw new Error("O Instagram ainda está processando o vídeo. A DENIA tenta publicar de novo sozinha.");
}
async function publicarInstagram(env, conta, token, p, imagem, video) {
  if (!conta.ig_id) throw new Error("A página desta marca não tem um Instagram profissional ligado. No Instagram, ligue a conta à página do Facebook e conecte de novo.");
  if (!imagem && !video) throw new Error("O Instagram exige uma imagem ou um vídeo. Crie a arte do post antes de publicar.");
  const params = video ? { video_url: video.url, access_token: token } : { image_url: imagem, access_token: token };
  if (video) { params.media_type = p.formato === "story" ? "STORIES" : "REELS"; if (params.media_type === "REELS") { params.caption = legendaDe(p); params.share_to_feed = "true"; if (video.capa) params.cover_url = video.capa; } }
  else if (p.formato === "story") params.media_type = "STORIES"; else params.caption = legendaDe(p);
  const cont = await graph(env, "POST", `${conta.ig_id}/media`, params);
  if (video) await esperarContainer(env, cont.id, token, env.__esperaVideoMs ?? 5000);
  let pub = null;
  for (let i = 0; i < 5; i++) {
    try { pub = await graph(env, "POST", `${conta.ig_id}/media_publish`, { creation_id: cont.id, access_token: token }); break; }
    catch (e) { if (e.codigo !== 9007 || i === 4) throw e; await new Promise(r => setTimeout(r, 1500 * (i + 1))); } // mídia ainda processando
  }
  if (!pub?.id) throw new Error("O Instagram não confirmou a publicação.");
  let link = null;
  try { link = (await graph(env, "GET", pub.id, { fields: "permalink", access_token: token })).permalink || null; } catch { /* sem link */ }
  return { id: pub.id, link, perfil: conta.ig_usuario ? "@" + conta.ig_usuario : "" };
}
async function publicarFacebook(env, conta, token, p, imagem, video) {
  if (video) {
    const v = await graph(env, "POST", `${conta.pagina_id}/videos`, { file_url: video.url, description: legendaDe(p, "facebook"), ...(p.titulo ? { title: String(p.titulo).slice(0, 250) } : {}), access_token: token });
    if (!v?.id) throw new Error("O Facebook não confirmou o vídeo.");
    return { id: v.id, link: `https://www.facebook.com/${conta.pagina_id}/videos/${v.id}`, perfil: conta.pagina_nome || "" };
  }
  const r = imagem
    ? await graph(env, "POST", `${conta.pagina_id}/photos`, { url: imagem, message: legendaDe(p, "facebook"), access_token: token })
    : await graph(env, "POST", `${conta.pagina_id}/feed`, { message: legendaDe(p, "facebook"), access_token: token });
  const id = r.post_id || r.id;
  if (!id) throw new Error("O Facebook não confirmou a publicação.");
  return { id, link: `https://www.facebook.com/${id}`, perfil: conta.pagina_nome || "" };
}

// ----- A conexão existe de fato? A cada 6 h (ou quando a tela pede), confere na Meta se o acesso da página ainda
// vale (e se o Instagram continua ligado a ela). Se não, a tela mostra "Reconectar" em vez de "Conectado".
// Falha de rede não conta como conexão caída.
const VERIFICAR_CONEXAO_MS = 6 * 3600000;
export async function verificarContasMeta(env, k, orgId, { forcar = false } = {}) {
  const limite = k.agora(env) - (forcar ? 0 : VERIFICAR_CONEXAO_MS);
  const contas = (await env.DB.prepare("SELECT * FROM plt_mk_contas WHERE org_id=? AND COALESCE(verificado_ms,0) < ? LIMIT 20").bind(orgId, limite).all().catch(() => null))?.results || [];
  await Promise.all(contas.map(async conta => {
    let erro = null;
    const token = await k.decifrar(env, conta.token_cifrado).catch(() => null);
    if (!token) erro = "O acesso a esta página não pôde ser lido. Clique em Reconectar.";
    else {
      try {
        const d = await graph(env, "GET", conta.pagina_id, { fields: "id,name,instagram_business_account", access_token: token });
        if (conta.ig_id && d?.instagram_business_account?.id !== conta.ig_id) erro = "O Instagram não está mais ligado a esta página do Facebook. Ligue de novo no Facebook e clique em Reconectar.";
      } catch (e) {
        if ([190, 102, 10, 200, 100].includes(Number(e.codigo)) || /token|sess(ão|ion)|permiss/i.test(String(e.message))) erro = "A Meta cortou o acesso da DENIA a esta página (senha trocada, acesso removido ou autorização vencida). Clique em Reconectar.";
        else return; // rede ou instabilidade da Meta: não marca como caída
      }
    }
    await env.DB.prepare("UPDATE plt_mk_contas SET conexao_erro=?, verificado_ms=? WHERE id=?").bind(erro, k.agora(env), conta.id).run();
  }));
}

const NOME_CANAL = { instagram: "Instagram", facebook: "Facebook", google: "Google" };
// Publica um post aprovado em cada canal conectado (Instagram e Facebook pela Meta, Google pelo Perfil da Empresa).
// Canais já publicados não se repetem; canais sem conexão ficam de fora.
export async function publicarPost(env, k, p, base) {
  await garantir(env);
  env = comOrgUso(env, p.org_id); // o consumo da publicação conta para a empresa do post
  const conta = await env.DB.prepare("SELECT * FROM plt_mk_contas WHERE org_id=? AND marca_id=?").bind(p.org_id, p.marca_id).first(); // o token da página não depende dos secrets do app
  const contaG = googleConfigurada(env) ? await contaGoogleDe(env, p.org_id, p.marca_id) : null;
  if (!conta && !contaG) return { ok: false, resumo: "A marca deste post ainda não está conectada (Marcas → Conectar Instagram e Facebook ou Conectar Google)." };
  const token = conta ? await k.decifrar(env, conta.token_cifrado) : null;
  if (conta && !token) return { ok: false, resumo: "O acesso à Meta desta marca não pôde ser lido. Conecte de novo." };
  let feito = {};
  try { feito = JSON.parse(p.publicacao || "{}") || {}; } catch { feito = {}; }
  delete feito.aviso;
  const md = p.midia_id ? await env.DB.prepare("SELECT arquivo, capa_id FROM plt_mk_midias WHERE id=?").bind(p.midia_id).first().catch(() => null) : null;
  const video = md?.arquivo && base ? { url: await urlPublicaMidia({ ...k, env }, base, p.midia_id), capa: md.capa_id ? await urlPublicaMidia({ ...k, env }, base, md.capa_id) : null } : null;
  const imagem = video ? video.capa : p.midia_id && base ? await urlPublicaMidia({ ...k, env }, base, p.midia_id) : null;
  const marcados = canaisDe(p);
  // Cada rede marcada conta: só fica "Publicado" quando TODAS as redes do post confirmaram a publicação.
  const todas = marcados.filter(c => NOME_CANAL[c]).filter(c => !(c === "facebook" && p.formato === "story"));
  const conectada = c => ((c === "instagram" || c === "facebook") && conta) || (c === "google" && contaG);
  const alvo = todas.filter(conectada);
  for (const c of todas) if (!conectada(c) && !feito[c]?.id) feito[c] = { erro: `${NOME_CANAL[c]} não está conectado nesta empresa (Contas conectadas → Conectar).`, em: k.agora(env) };
  if (!alvo.length) {
    const falta = marcados.filter(c => NOME_CANAL[c]).map(c => NOME_CANAL[c]).join(" e ");
    return { ok: false, resumo: falta ? `Este post é para ${falta}, mas esse canal ainda não está conectado nesta marca (Marcas → Conectar).` : "Este post não está marcado para nenhum canal." };
  }
  const erros = [];
  for (const canal of alvo) {
    if (feito[canal]?.id) continue;
    try {
      const r = canal === "instagram" ? await publicarInstagram(env, conta, token, p, imagem, video)
        : canal === "facebook" ? await publicarFacebook(env, conta, token, p, imagem, video)
          : await publicarGoogle(env, k, contaG, p, p.midia_google_id && base && !video ? await urlPublicaMidia({ ...k, env }, base, p.midia_google_id) : imagem, video);
      feito[canal] = { id: r.id, link: r.link, em: k.agora(env), ...(r.perfil ? { perfil: r.perfil } : {}), ...(r.estado ? { estado: r.estado } : {}), ...(canal === "google" ? { com_foto: Boolean(r.com_foto) } : {}) };
    } catch (e) {
      feito[canal] = { erro: String(e.message || e).slice(0, 300), em: k.agora(env) };
      erros.push(`${NOME_CANAL[canal]}: ${feito[canal].erro}`);
    }
  }
  // "Publicado" só quando TODAS as redes do post confirmaram que o post está no ar.
  const tudo = todas.length > 0 && todas.every(c => confirmado(feito, c));
  const falhou = todas.some(c => !feito[c]?.id);
  const pendente = !falhou && emAnaliseNoGoogle(feito);
  await env.DB.prepare("UPDATE plt_mk_posts SET publicacao=?, status=?, tentativas=?, atualizado_ms=? WHERE id=?")
    .bind(JSON.stringify(feito), tudo ? "PUBLICADO" : p.status, falhou ? Number(p.tentativas || 0) + 1 : Number(p.tentativas || 0), k.agora(env), p.id).run();
  const links = todas.filter(c => confirmado(feito, c) && feito[c]?.link).map(c => `${NOME_CANAL[c]}: ${feito[c].link}`);
  const faltam = todas.filter(c => !feito[c]?.id).map(c => `${NOME_CANAL[c]}: ${feito[c]?.erro || "não publicado"}`);
  const parcial = todas.filter(c => confirmado(feito, c)).map(c => NOME_CANAL[c]);
  const analise = emAnaliseNoGoogle(feito) ? "Google: enviado e em análise pelo Google; ainda não está no ar. A DENIA confere sozinha e só marca como publicado quando o Google confirmar." : "";
  const resumo = tudo ? `Publicado. ${links.join(" · ")}`.trim()
    : [parcial.length ? `Publicado só no ${parcial.join(" e ")}.${links.length ? " " + links.join(" · ") : ""}` : "Ainda não publicado.", analise, faltam.join(" | ")].filter(Boolean).join(" ");
  return { ok: tudo, pendente, publicacao: feito, resumo };
}

// Logo após aprovar: se o dia e a hora do post já chegaram (ou não há data), publica na hora;
// senão, diz quando vai sair. Sem marca conectada, avisa o que falta.
export async function aoAprovar(request, env, k, p) {
  await garantir(env);
  const conta = await env.DB.prepare("SELECT id FROM plt_mk_contas WHERE org_id=? AND marca_id=?").bind(p.org_id, p.marca_id).first();
  const contaG = googleConfigurada(env) ? await contaGoogleDe(env, p.org_id, p.marca_id) : null;
  if (!conta && !contaG) return { publicado: false, resumo: "Post aprovado. A marca ainda não está conectada ao Instagram/Facebook: vá em Contas conectadas → Conectar para ele sair sozinho." };
  const quando = p.data ? Date.parse(`${p.data}T${p.hora || "00:00"}:00-03:00`) : NaN;
  if (Number.isFinite(quando) && quando > k.agora(env)) {
    const [, mes, dia] = p.data.split("-");
    return { publicado: false, resumo: `Post aprovado. Ele sai sozinho em ${dia}/${mes} às ${p.hora || "00:00"} (horário de Brasília). Para publicar já, abra o post e clique em Publicar agora.` };
  }
  const base = baseDe(request, env);
  await guardarBase(env, base);
  const r = await publicarPost(env, k, { ...p, status: "APROVADO" }, base).catch(e => ({ ok: false, resumo: e.message }));
  return { publicado: r.ok, ...(r.pendente ? { em_analise: true } : {}), resumo: r.ok ? `Post aprovado e ${r.resumo.charAt(0).toLowerCase()}${r.resumo.slice(1)}` : r.pendente ? `Post aprovado. ${r.resumo}` : `Post aprovado, mas a publicação falhou: ${r.resumo}` };
}

// Volta no Google para ver se o post ficou mesmo no ar (e com a foto). Post "em análise" só vira "Publicado"
// quando o Google confirma (LIVE); recusado, sumido ou sem confirmação em 3 dias volta para "Aprovado" e avisa.
const PRAZO_ANALISE_GOOGLE_MS = 3 * 86400000;
async function conferirPublicadosGoogle(env, k) {
  if (!googleConfigurada(env)) return;
  const agoraMs = k.agora(env), desde = agoraMs - PRAZO_ANALISE_GOOGLE_MS;
  const l = (await env.DB.prepare(`SELECT * FROM plt_mk_posts WHERE json_extract(publicacao,'$.google.id') IS NOT NULL AND json_extract(publicacao,'$.google.conferido') IS NULL
    AND (CAST(json_extract(publicacao,'$.google.em') AS INTEGER) >= ? OR json_extract(publicacao,'$.google.estado') = 'PROCESSING') ORDER BY id LIMIT 20`).bind(desde).all().catch(() => null))?.results || [];
  const voltarAprovado = async (p, pub, erro, oque) => {
    pub.google = { erro, em: agoraMs, antes: pub.google.id, ...(pub.google.perfil ? { perfil: pub.google.perfil } : {}) };
    await env.DB.prepare("UPDATE plt_mk_posts SET publicacao=?, status=CASE WHEN status='PUBLICADO' THEN 'APROVADO' ELSE status END, tentativas=?, atualizado_ms=? WHERE id=?").bind(JSON.stringify(pub), MAX_TENTATIVAS, agoraMs, p.id).run();
    await avisarPost(env, k, p, oque, erro);
  };
  for (const p of l) {
    let pub = {}; try { pub = JSON.parse(p.publicacao || "{}") || {}; } catch { continue; }
    const g = pub.google, emAnalise = g.estado === "PROCESSING";
    if (agoraMs - Number(g.em || 0) < 2 * 60000) continue; // dá um tempo para o Google processar
    const vencido = agoraMs - Number(g.em || 0) > PRAZO_ANALISE_GOOGLE_MS;
    const conta = await contaGoogleDe(env, p.org_id, p.marca_id);
    if (!conta) {
      if (emAnalise) await voltarAprovado(p, pub, "O Google foi desconectado antes de confirmar este post. Não dá para saber se ele está no ar: confira no perfil do Google ou conecte de novo e use Publicar agora.", "não foi confirmado no Google");
      continue;
    }
    let c; try { c = await conferirPostGoogle(env, k, conta, g.id); } catch (e) {
      if (e.status === 404 || /not found|NOT_FOUND/i.test(String(e.message))) c = { estado: "SUMIU" };
      else { if (emAnalise && vencido) await voltarAprovado(p, pub, "O Google não confirmou este post em 3 dias. Confira no perfil do Google ou use Publicar agora.", "não foi confirmado no Google"); continue; }
    }
    if (c.estado !== "LIVE" && c.estado !== "REJECTED" && c.estado !== "SUMIU") {
      if (vencido) await voltarAprovado(p, pub, "O Google não confirmou este post em 3 dias (continua em análise). Confira no perfil do Google ou use Publicar agora.", "não foi confirmado no Google");
      continue;
    }
    if (c.estado === "REJECTED" || c.estado === "SUMIU") {
      await voltarAprovado(p, pub, c.estado === "REJECTED" ? "O Google recusou o post depois de analisar (regras de conteúdo do Google: telefone, link, texto ou imagem). Ajuste e use Publicar agora." : "O post não está mais no Google (foi removido no perfil ou pelo Google).", "não está no ar no Google");
      continue;
    }
    pub.google = { ...g, conferido: agoraMs, estado: "LIVE", link: c.link || g.link, fotos_no_google: c.fotos };
    if (g.com_foto && !c.fotos) pub.google.aviso = "O Google publicou o texto, mas sem a foto (a foto não foi aceita). Troque a foto e publique de novo.";
    // Confirmado no Google: se as outras redes do post também já saíram, agora sim é "Publicado".
    const tudo = redesDo(p).length > 0 && redesDo(p).every(r => confirmado(pub, r));
    await env.DB.prepare("UPDATE plt_mk_posts SET publicacao=?, status=CASE WHEN ? AND status='APROVADO' THEN 'PUBLICADO' ELSE status END, atualizado_ms=? WHERE id=?").bind(JSON.stringify(pub), tudo ? 1 : 0, agoraMs, p.id).run();
    if (tudo && emAnalise) await resolverAviso(env, p.org_id, `post_${p.id}`);
    if (pub.google.aviso) await avisarPost(env, k, p, "saiu no Google sem a foto", pub.google.aviso);
  }
}
// Tira um post do ar (publicado por engano): Google e Facebook pela API; o Instagram não permite apagar por API.
export async function tirarDoAr(env, k, p) {
  await garantir(env);
  let pub = {}; try { pub = JSON.parse(p.publicacao || "{}") || {}; } catch { pub = {}; }
  const res = {};
  if (pub.google?.id) {
    const conta = await contaGoogleDe(env, p.org_id, p.marca_id);
    try { if (!conta) throw new Error("Google não está conectado nesta empresa."); await apagarPostGoogle(env, k, conta, pub.google.id); res.google = "removido"; pub.google = { removido: k.agora(env), antes: pub.google.id, perfil: pub.google.perfil }; }
    catch (e) { if (e.status === 404 || /NOT_FOUND/i.test(String(e.message))) { res.google = "removido"; pub.google = { removido: k.agora(env), antes: pub.google.id }; } else res.google = "erro: " + e.message; }
  }
  if (pub.facebook?.id) {
    const conta = await env.DB.prepare("SELECT * FROM plt_mk_contas WHERE org_id=? AND marca_id=?").bind(p.org_id, p.marca_id).first();
    const token = conta ? await k.decifrar(env, conta.token_cifrado) : null;
    try { if (!token) throw new Error("Facebook não está conectado."); await graph(env, "DELETE", pub.facebook.id, { access_token: token }); res.facebook = "removido"; pub.facebook = { removido: k.agora(env), antes: pub.facebook.id, perfil: pub.facebook.perfil }; }
    catch (e) { res.facebook = "erro: " + e.message; }
  }
  if (pub.instagram?.id) res.instagram = "manual";
  const sobrou = ["google", "facebook"].some(c => pub[c]?.id) || (pub.instagram?.id && !pub.instagram.removido_manual);
  await env.DB.prepare("UPDATE plt_mk_posts SET publicacao=?, status=?, tentativas=3, atualizado_ms=? WHERE id=?").bind(JSON.stringify(pub), sobrou ? p.status : "RASCUNHO", k.agora(env), p.id).run();
  await resolverAviso(env, p.org_id, `post_${p.id}`);
  return { resultado: res, instagram_link: pub.instagram?.link || null };
}

// Aviso de post que não saiu: aparece em Avisos (e no celular) e vai uma vez por e-mail.
async function avisarPost(env, k, p, oque, motivo) {
  try {
    const { registrarProblema } = await import("./problemas.js");
    const chave = `post_${p.id}`;
    const ja = await env.DB.prepare("SELECT 1 FROM plt_problemas WHERE org_id=? AND chave=? AND resolvido_ms IS NULL").bind(p.org_id, chave).first().catch(() => null);
    const quando = p.data ? `${p.data.split("-").reverse().slice(0, 2).join("/")} às ${p.hora || "00:00"}` : "";
    await registrarProblema(env, p.org_id, { chave, area: "PUBLICACOES", titulo: `Post #${p.id}${quando ? " de " + quando : ""} ${oque}`, motivo: String(motivo || "").slice(0, 300), dica: "Abra o post para ver o detalhe e publicar de novo.", link: "#/aprovacoes", gravidade: "ALTA" });
    // Alerta automático vai por e-mail (e notificação no app, pelos Avisos); o Telegram fica só para a equipe conversar.
    if (!ja && k.alertarEmail) await k.alertarEmail(p.org_id, `DENIA — post #${p.id} ${oque}`, `Post #${p.id}${quando ? " (" + quando + ")" : ""} ${oque}.\n${String(motivo || "").slice(0, 300)}\n\nAbra em Marketing → Aprovações para ver o detalhe e publicar de novo.`).catch(() => {});
  } catch { /* aviso é melhor esforço */ }
}
async function resolverAviso(env, orgId, chave) { try { const { resolverProblema } = await import("./problemas.js"); await resolverProblema(env, orgId, chave); } catch { } }

// Cron (a cada 5 min): publica os posts aprovados cujo dia e hora já chegaram.
export async function publicarPendentes(env, k) {
  await garantir(env);
  const base = await baseGuardada(env);
  if (!base) return { publicados: 0 };
  const agoraMs = k.agora(env);
  const local = new Date(agoraMs - 3 * 3600000).toISOString(); // horário de Brasília (sem horário de verão)
  const hoje = local.slice(0, 10), hora = local.slice(11, 16);
  if (googleConfigurada(env)) await contaGoogleDe(env, 0, 0); // garante a tabela do Google
  const r = await env.DB.prepare(`SELECT p.* FROM plt_mk_posts p
    WHERE (EXISTS (SELECT 1 FROM plt_mk_contas c WHERE c.org_id=p.org_id AND c.marca_id=p.marca_id) ${googleConfigurada(env) ? "OR EXISTS (SELECT 1 FROM plt_mk_google g WHERE g.org_id=p.org_id AND g.marca_id=p.marca_id)" : ""})
    AND p.status='APROVADO' AND p.data IS NOT NULL AND (p.data < ? OR (p.data = ? AND COALESCE(p.hora,'00:00') <= ?)) AND COALESCE(p.tentativas,0) < ?
    AND COALESCE(json_extract(p.publicacao,'$.google.estado'),'') <> 'PROCESSING' ORDER BY p.data, p.hora LIMIT 10`)
    .bind(hoje, hoje, hora, MAX_TENTATIVAS).all();
  let publicados = 0;
  for (const p of r?.results || []) {
    const quando = Date.parse(`${p.data}T${p.hora || "00:00"}:00-03:00`);
    if (agoraMs - quando > JANELA_ATRASO_MS) {
      await env.DB.prepare("UPDATE plt_mk_posts SET publicacao=?, tentativas=?, atualizado_ms=? WHERE id=?").bind(JSON.stringify({ aviso: "A data do post passou há mais de 48 h. Ajuste a data ou use Publicar agora." }), MAX_TENTATIVAS, agoraMs, p.id).run();
      continue;
    }
    const res = await publicarPost(env, k, p, base).catch(e => ({ ok: false, resumo: e.message }));
    if (res.ok) { publicados++; await resolverAviso(env, p.org_id, `post_${p.id}`); }
    else if (!res.pendente) await avisarPost(env, k, p, "não foi publicado", res.resumo);
    try { await env.DB.prepare("INSERT INTO plt_auditoria(org_id,usuario_id,email,acao,detalhe,ip,criado_ms) VALUES(?,?,?,?,?,?,?)").bind(p.org_id, null, "DENIA (publicação automática)", "MARKETING", `Post #${p.id}: ${res.resumo}`.slice(0, 400), null, agoraMs).run(); } catch { /* auditoria opcional */ }
  }
  await conferirPublicadosGoogle(env, k).catch(e => console.error("conferir Google", e?.message));
  // Posts cujo horário chegou mas ainda esperam aprovação: não saem sozinhos — avisa uma vez.
  const parados = (await env.DB.prepare(`SELECT p.* FROM plt_mk_posts p WHERE p.status='AGUARDANDO' AND p.data IS NOT NULL AND (p.data < ? OR (p.data = ? AND COALESCE(p.hora,'00:00') <= ?)) AND p.data >= ? LIMIT 20`)
    .bind(hoje, hoje, hora, new Date(agoraMs - 3 * 3600000 - 2 * 86400000).toISOString().slice(0, 10)).all().catch(() => null))?.results || [];
  for (const p of parados) await avisarPost(env, k, p, "não saiu porque ainda não foi aprovado", "Abra Aprovações, aprove o post e toque em Publicar agora.");
  return { publicados };
}
