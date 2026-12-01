// DENIA Platform — login em 2 etapas (TOTP, RFC 6238): funciona com Google Authenticator, Microsoft
// Authenticator, Authy, 1Password etc. Código de 6 dígitos que muda a cada 30 segundos; aceita o código
// anterior e o seguinte (relógio do celular um pouco adiantado/atrasado) e nunca o mesmo código duas vezes.
// Códigos de recuperação: 8, de uso único, guardados só como hash.
const ALFABETO = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32(bytes) {
  let bits = 0, valor = 0, out = "";
  for (const b of bytes) { valor = (valor << 8) | b; bits += 8; while (bits >= 5) { out += ALFABETO[(valor >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += ALFABETO[(valor << (5 - bits)) & 31];
  return out;
}
export function deBase32(texto) {
  const limpo = String(texto || "").toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0, valor = 0; const out = [];
  for (const ch of limpo) { valor = (valor << 5) | ALFABETO.indexOf(ch); bits += 5; if (bits >= 8) { out.push((valor >>> (bits - 8)) & 255); bits -= 8; } }
  return new Uint8Array(out);
}
export function novoSegredo() { return base32(crypto.getRandomValues(new Uint8Array(20))); }

async function hotp(segredoB32, contador) {
  const chave = await crypto.subtle.importKey("raw", deBase32(segredoB32), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const msg = new Uint8Array(8); let c = contador;
  for (let i = 7; i >= 0; i--) { msg[i] = c & 255; c = Math.floor(c / 256); }
  const h = new Uint8Array(await crypto.subtle.sign("HMAC", chave, msg));
  const o = h[19] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1000000).padStart(6, "0");
}
export const passoDe = ms => Math.floor(ms / 30000);
export async function codigoAgora(segredoB32, ms) { return hotp(segredoB32, passoDe(ms)); }
// Devolve o passo usado (para não aceitar o mesmo código de novo) ou null.
export async function conferirCodigo(segredoB32, codigo, ms, ultimoPasso = -1) {
  const c = String(codigo || "").replace(/\D/g, "");
  if (c.length !== 6) return null;
  const p = passoDe(ms);
  for (const d of [0, -1, 1]) {
    if (p + d <= Number(ultimoPasso)) continue;
    if (await hotp(segredoB32, p + d) === c) return p + d;
  }
  return null;
}
export function uriOtpauth(segredoB32, conta, emissor = "DENIA") {
  return `otpauth://totp/${encodeURIComponent(emissor)}:${encodeURIComponent(conta)}?secret=${segredoB32}&issuer=${encodeURIComponent(emissor)}&algorithm=SHA1&digits=6&period=30`;
}
async function hash(texto) { return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto)))].map(b => b.toString(16).padStart(2, "0")).join(""); }
const normRecup = c => String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
export async function novosCodigosRecuperacao(n = 8) {
  const codigos = Array.from({ length: n }, () => { const b = base32(crypto.getRandomValues(new Uint8Array(6))).slice(0, 10); return `${b.slice(0, 5)}-${b.slice(5)}`; });
  return { codigos, hashes: await Promise.all(codigos.map(c => hash(normRecup(c)))) };
}
// Usa um código de recuperação: devolve a lista de hashes sem ele, ou null se não confere.
export async function usarRecuperacao(hashes, codigo) {
  const alvo = await hash(normRecup(codigo));
  const i = (hashes || []).indexOf(alvo);
  return i < 0 ? null : hashes.filter((_, k) => k !== i);
}
