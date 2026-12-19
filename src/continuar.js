// DENIA — continuar a conversa em outro aparelho (computador → celular → TV), só com o pedido da pessoa.
// A conversa com a DENIA fica no aparelho; ao pedir "passa pro celular", as últimas mensagens ficam guardadas
// por 2 horas (só para a própria pessoa) e os outros aparelhos dela recebem uma notificação para continuar.
import { notificarUsuarios } from "./push.js";

const VALIDADE_MS = 2 * 3600000;
const chave = uid => "continuar:" + uid;

export async function rotasContinuar(request, env, sessao, caminho, { json, lerCorpo, agoraMs }) {
  const uid = sessao.usuario.id;
  if (caminho !== "/api/continuar") return null;
  if (request.method === "POST") {
    const { corpo, erro } = await lerCorpo(request, 60000);
    if (erro) return erro;
    const mensagens = (Array.isArray(corpo?.mensagens) ? corpo.mensagens : []).slice(-20)
      .map(m => ({ papel: m?.papel === "denia" ? "denia" : "usuario", texto: String(m?.texto || "").slice(0, 2000) })).filter(m => m.texto);
    const dados = { mensagens, org_id: Number(corpo?.org_id) || null, aparelho: String(corpo?.aparelho || "").slice(0, 40), para: ["celular", "computador", "tv", "tablet"].includes(corpo?.para) ? corpo.para : "", voz: Boolean(corpo?.voz), ms: agoraMs };
    await env.DB.prepare("INSERT OR REPLACE INTO plt_meta(chave,valor) VALUES(?,?)").bind(chave(uid), JSON.stringify(dados)).run();
    const destino = dados.para ? ` no ${dados.para === "tv" ? "TV" : dados.para}` : " neste aparelho";
    const n = await notificarUsuarios(env, [uid], { titulo: "Continuar com a DENIA", texto: `Toque para continuar a conversa${destino}.`, url: `/app?continuar=1${dados.voz ? "&voz=1" : ""}#/denia`, org: dados.org_id, tag: "continuar", urgente: true }).catch(() => 0);
    return json({ ok: true, aparelhos: n });
  }
  if (request.method === "GET") {
    const r = await env.DB.prepare("SELECT valor FROM plt_meta WHERE chave=?").bind(chave(uid)).first().catch(() => null);
    let d = null;
    try { d = r ? JSON.parse(r.valor) : null; } catch { d = null; }
    if (!d || agoraMs - Number(d.ms || 0) > VALIDADE_MS) return json({ conversa: null });
    if (new URL(request.url).searchParams.get("pegar") === "1") await env.DB.prepare("DELETE FROM plt_meta WHERE chave=?").bind(chave(uid)).run();
    return json({ conversa: d });
  }
  return json({ erro: "Método não permitido." }, 405);
}
