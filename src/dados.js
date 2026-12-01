// DENIA Platform — dados da empresa (LGPD): exportar tudo num arquivo e excluir a empresa.
// Exportar: todas as tabelas que têm org_id, só desta empresa, num JSON legível por qualquer sistema.
// Nunca exporta segredos (senhas, tokens, chaves cifradas); arquivos grandes (fotos, comprovantes) saem
// como referência — eles continuam disponíveis para baixar no próprio painel.
// Excluir: fica agendado por 7 dias (dá para desistir); depois, o relógio apaga os dados de todas as tabelas.
const DIA = 86400000;
export const PRAZO_EXCLUSAO_MS = 7 * DIA;
const SEGREDO = /senha|token|cifrad|secret|segredo|chave_api|api_key|hash|salt|totp/i;
const PESADO = new Set(["dados", "arquivo_b64", "base64", "conteudo_b64"]);
// Tabelas que não são "dados da empresa" (controle da plataforma) ou que têm dados de outras pessoas.
const FORA = new Set(["plt_tentativas", "plt_meta", "sqlite_sequence"]);

async function tabelasDaEmpresa(env) {
  const tabelas = ((await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all())?.results || []).map(x => x.name).filter(n => !FORA.has(n) && !n.startsWith("_"));
  const com = [];
  for (const t of tabelas) {
    const cols = ((await env.DB.prepare(`PRAGMA table_info("${t.replace(/"/g, "")}")`).all())?.results || []).map(c => c.name);
    if (cols.includes("org_id")) com.push({ t, cols });
  }
  return com;
}

export async function exportarDados(env, orgId, agoraMs) {
  const org = await env.DB.prepare("SELECT id, nome, slug, segmento, criado_ms FROM plt_organizacoes WHERE id=?").bind(orgId).first();
  const saida = { formato: "DENIA — exportação dos dados da empresa", versao: 1, gerado_em: new Date(agoraMs).toISOString(), empresa: org, observacoes: [
    "Senhas, tokens e chaves de integração nunca são exportados.",
    "Fotos, comprovantes e anexos aparecem como referência (id e nome); baixe os arquivos pelo painel.",
    "As conversas da IA de atendimento (WhatsApp da Central) ficam no motor da IA: peça a cópia ao suporte se precisar."
  ], tabelas: {} };
  for (const { t, cols } of await tabelasDaEmpresa(env)) {
    const visiveis = cols.filter(c => !SEGREDO.test(c));
    const linhas = ((await env.DB.prepare(`SELECT ${visiveis.map(c => `"${c}"`).join(",")} FROM "${t}" WHERE org_id=? LIMIT 100000`).bind(orgId).all())?.results || []);
    if (!linhas.length) continue;
    saida.tabelas[t] = linhas.map(l => { const o = {}; for (const [k, v] of Object.entries(l)) o[k] = PESADO.has(k) && v ? `[arquivo omitido: ${String(v).length} caracteres]` : v; return o; });
  }
  // Pessoas da equipe (sem e-mail de quem não é membro e sem senha).
  saida.equipe = ((await env.DB.prepare("SELECT u.nome, u.email, m.papel, m.criado_ms FROM plt_membros m JOIN plt_usuarios u ON u.id=m.usuario_id WHERE m.org_id=?").bind(orgId).all())?.results || []);
  return saida;
}

export async function agendarExclusao(env, orgId, agoraMs) {
  const em = agoraMs + PRAZO_EXCLUSAO_MS;
  await env.DB.prepare("UPDATE plt_organizacoes SET excluir_em=? WHERE id=?").bind(em, orgId).run();
  return em;
}
export async function cancelarExclusao(env, orgId) {
  await env.DB.prepare("UPDATE plt_organizacoes SET excluir_em=NULL WHERE id=?").bind(orgId).run();
}
// Relógio: apaga as empresas cujo prazo de 7 dias terminou (todas as tabelas com org_id e a própria empresa).
export async function exclusoesDoCron(env, agoraMs) {
  const venc = ((await env.DB.prepare("SELECT id, nome FROM plt_organizacoes WHERE excluir_em IS NOT NULL AND excluir_em <= ? LIMIT 3").bind(agoraMs).all().catch(() => null))?.results || []);
  const feitas = [];
  for (const o of venc) {
    for (const { t } of await tabelasDaEmpresa(env)) if (t !== "plt_auditoria") await env.DB.prepare(`DELETE FROM "${t}" WHERE org_id=?`).bind(o.id).run().catch(e => console.error("exclusão", t, e?.message));
    await env.DB.prepare("DELETE FROM plt_organizacoes WHERE id=?").bind(o.id).run();
    await env.DB.prepare("INSERT INTO plt_auditoria(org_id,usuario_id,email,acao,detalhe,ip,criado_ms) VALUES(?,?,?,?,?,?,?)").bind(o.id, null, "DENIA (exclusão agendada)", "EMPRESA_EXCLUIDA", `Empresa "${o.nome}" e todos os seus dados foram apagados (pedido do dono).`, null, agoraMs).run().catch(() => { });
    feitas.push(o.id);
  }
  return feitas;
}
