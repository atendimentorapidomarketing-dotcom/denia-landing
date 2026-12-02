// DENIA — textos para tradução.
//   node scripts/i18n.mjs extrair  → grava i18n-fonte.json (todos os textos em português)
//   node scripts/i18n.mjs verificar → mostra, por idioma, quantos textos ainda não têm tradução
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";

const IDIOMAS = ["en", "es", "de", "it", "fr", "ja", "hi"];
const limpo = s => String(s).replace(/\s+/g, " ").trim();
const decodificar = s => s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&rarr;/g, "→").replace(/&middot;/g, "·");
const temLetra = s => /[A-Za-zÀ-ú]{2,}/.test(s);
const t = new Set(), h = new Map(), p = new Set();

// Textos que parecem código, não texto para pessoas.
function pareceCodigo(s) {
  if (!temLetra(s)) return true;
  if (/^</.test(s) || /^\[/.test(s) || /^[\w-]+\(/.test(s) || /\$\{/.test(s)) return true; // marcação, seletores, funções CSS, templates quebrados
  if (/^(SELECT|INSERT|UPDATE|CREATE|DELETE|ALTER|WITH)\b/.test(s)) return true;
  if (/^[a-z0-9_\-:.\/#?=&%[\]*>+~ ]+$/.test(s) && !/ [a-zà-ú]{3,} /.test(" " + s + " ")) return true; // classes, seletores, rotas
  if (/^[A-Z0-9_]+$/.test(s)) return true; // CONSTANTES
  if (/[{};]/.test(s) && /:/.test(s) && !/[.!?]$/.test(s)) return true; // CSS
  if (/^(https?:|mailto:|data:|\/|#|\.)/.test(s) && !/^[.,;:] [A-Za-zÀ-ú]/.test(s)) return true;
  if (/^[a-z]+(-[a-z]+)+$/.test(s)) return true; // ids
  if (/^(application|image|audio|text)\//.test(s)) return true;
  if (/^(GET|POST|PUT|DELETE|Bearer|sk-|ek_)/.test(s)) return true;
  return false;
}
function ehTextoUI(s) {
  if (pareceCodigo(s)) return false;
  return / /.test(s) || /[À-ú]/.test(s) || /^[A-ZÀ-Ú][a-zà-ú]+(-[a-zà-ú]+)*[.!?…]?$/.test(s) || /^[A-ZÀ-Ú][a-zà-ú]+ ?[•…]$/.test(s);
}

// ----- HTML: blocos com marcação interna viram uma unidade; o resto, texto puro.
function html(arquivo) {
  let s = readFileSync(arquivo, "utf8").replace(/<script[\s\S]*?<\/script>/g, "").replace(/<style[\s\S]*?<\/style>/g, "").replace(/<!--[\s\S]*?-->/g, "");
  const ti = s.match(/<title>([\s\S]*?)<\/title>/); if (ti) t.add(limpo(decodificar(ti[1])));
  for (const m of s.matchAll(/<meta name="description" content="([^"]*)"/g)) t.add(limpo(decodificar(m[1])));
  for (const m of s.matchAll(/\s(placeholder|title|aria-label|alt)="([^"]*)"/g)) { const v = limpo(decodificar(m[2])); if (v && ehTextoUI(v)) t.add(v); }
  s = s.replace(/<title>[\s\S]*?<\/title>/, "");
  const BLOCO = /<(p|li|h1|h2|h3|summary|label|td|span|small)\b[^>]*>((?:(?!<\/?(?:p|li|h1|h2|h3|ul|ol|div|section|article|summary|details|table)\b)[\s\S])*?)<\/\1>/g;
  s = s.replace(BLOCO, (bloco, _tag, dentro) => {
    if (/<(a|strong|em|b|small|br|span|code)\b/.test(dentro) && !/<(input|select|button|svg|img)\b/.test(dentro)) {
      const texto = limpo(decodificar(dentro.replace(/<[^>]+>/g, "")));
      if (texto && temLetra(texto)) { h.set(texto, limpo(dentro)); return ""; }
    }
    return bloco;
  });
  for (const m of s.replace(/<svg[\s\S]*?<\/svg>/g, "").matchAll(/>([^<>]+)</g)) {
    const v = limpo(decodificar(m[1]));
    if (v && temLetra(v) && !pareceCodigo(v)) t.add(v);
  }
}

// ----- Templates `...${...}...` com aninhamento: lê o código de verdade (strings, comentários, regex e templates
// dentro de templates), para um template aninhado não desalinhar todos os seguintes.
function templatesDe(src) {
  const saida = [];
  const n = src.length;
  const antesDeRegex = i => { let j = i - 1; while (j >= 0 && /\s/.test(src[j])) j--; if (j < 0) return true; const c = src[j]; if ("(,=:[!&|?{};+-*%<>~^".includes(c)) return true; const pal = src.slice(Math.max(0, j - 6), j + 1); return /(?:^|[^\w$])(return|typeof|case|in|of|void|delete|throw)$/.test(pal); };
  function pularString(i) { const q = src[i]; i++; while (i < n && src[i] !== q) { if (src[i] === "\\") i++; else if (src[i] === "\n") break; i++; } return i + 1; }
  function pularRegex(i) { i++; let classe = false; while (i < n) { const c = src[i]; if (c === "\\") { i += 2; continue; } if (c === "\n") return i; if (classe) { if (c === "]") classe = false; } else if (c === "[") classe = true; else if (c === "/") { i++; while (/[a-z]/i.test(src[i] || "")) i++; return i; } i++; } return i; }
  // Lê código até o "}" que fecha (fim = n no nível de cima); devolve a posição depois do fecho.
  function codigo(i, fechar) {
    let prof = 0;
    while (i < n) {
      const c = src[i], d = src[i + 1];
      if (c === "/" && d === "/") { const k = src.indexOf("\n", i); i = k < 0 ? n : k; continue; }
      if (c === "/" && d === "*") { const k = src.indexOf("*/", i + 2); i = k < 0 ? n : k + 2; continue; }
      if (c === "'" || c === '"') { i = pularString(i); continue; }
      if (c === "`") { i = template(i); continue; }
      if (c === "/" && antesDeRegex(i)) { i = pularRegex(i); continue; }
      if (c === "{") prof++;
      else if (c === "}") { if (fechar && prof === 0) return i + 1; prof--; }
      i++;
    }
    return i;
  }
  function template(i) {
    const inicio = i; i++;
    const partes = [""];
    while (i < n) {
      const c = src[i];
      if (c === "\\") { partes[partes.length - 1] += src.slice(i, i + 2); i += 2; continue; }
      if (c === "`") { i++; break; }
      if (c === "$" && src[i + 1] === "{") { i = codigo(i + 2, true); partes.push(""); continue; }
      partes[partes.length - 1] += c; i++;
    }
    saida.push({ inicio, partes });
    return i;
  }
  codigo(0, false);
  return saida;
}

// ----- JavaScript: literais com texto para pessoas; templates com ${...} viram padrões {0}, {1}…
function js(arquivo, soMensagens) {
  const s = readFileSync(arquivo, "utf8");
  const contexto = /(erro|resumo|resposta|mensagem|motivo|texto|titulo|aviso|detalhe|rotulo|explica|nota|dica|acao|sub)\s*:\s*$|new Error\(\s*$|aviso\(\s*$|json\(\{\s*erro:\s*$/;
  for (const m of s.matchAll(/(["'])((?:\\.|(?!\1)[^\\\n])*)\1/g)) {
    const v = m[2].replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\'/g, "'");
    if (soMensagens && !contexto.test(s.slice(Math.max(0, m.index - 40), m.index))) continue;
    v.split("\n").map(limpo).forEach(x => { if (x && ehTextoUI(x) && x.length < 600) t.add(x); });
  }
  for (const tpl of templatesDe(s)) {
    if (soMensagens && !contexto.test(s.slice(Math.max(0, tpl.inicio - 40), tpl.inicio))) continue;
    const corpo = tpl.partes.join("${}");
    if (/^(SELECT|INSERT|UPDATE|CREATE|DELETE|ALTER)\b/.test(corpo.trim()) || corpo.length > 400) continue;
    let n = 0;
    const padrao = limpo(tpl.partes.map((x, i) => (i ? "{" + (n++) + "}" : "") + x.replace(/\\n/g, " ").replace(/\\`/g, "`").replace(/\\\$/g, "$")).join(""));
    if (!padrao || !temLetra(padrao.replace(/\{\d+\}/g, ""))) continue;
    if (pareceCodigo(padrao.replace(/\{\d+\}/g, "x"))) continue;
    if (!/[A-Za-zÀ-ú]{3,}/.test(padrao.replace(/\{\d+\}/g, ""))) continue;
    if (n === 0) { if (ehTextoUI(padrao)) t.add(padrao); }
    else if (/[a-zà-ú]{3,}/i.test(padrao.replace(/\{\d+\}/g, "")) && !/^[{}\d\s·:/.,-]+$/.test(padrao)) p.add(padrao);
  }
}

const modo = process.argv[2] || "extrair";
for (const f of readdirSync("public").filter(f => f.endsWith(".html"))) html("public/" + f);
for (const f of ["app.js", "site.js", "auth.js", "contato.js", "tema.js", "graficos.js"].filter(f => existsSync("public/assets/js/" + f))) js("public/assets/js/" + f, false);
for (const f of ["src/worker.js", "src/marketing.js", "src/meta.js", "src/impacto.js", "src/financeiro.js", "src/administracao.js", "src/agendaequipe.js", "src/zap.js", "src/problemas.js", "src/ordens.js", "src/temporada.js", "src/gagenda.js", "src/google.js", "src/push.js", "src/relatorio.js", "src/planos.js", "src/voz.js", "src/social.js"].filter(existsSync)) js(f, true);
for (const f of ["src/briefing.js"]) js(f, false); // textos do resumo do painel: quase tudo é frase para pessoas
// Categorias padrão do financeiro (aparecem nas telas como dados, mas são textos da DENIA).
{ const fin = readFileSync("src/financeiro.js", "utf8"); const ini = fin.indexOf("export const CATEGORIAS"), fim = fin.indexOf("\n};", fin.indexOf("export const CATEGORIAS_PERFIL"));
  if (ini >= 0 && fim > ini) for (const m of fin.slice(ini, fim).matchAll(/"([^"\n]{3,80})"/g)) if (temLetra(m[1]) && !/^[A-Z_]+$/.test(m[1])) t.add(m[1]); }
for (const k of h.keys()) t.delete(k);
const fonte = { t: Object.fromEntries([...t].sort().map(k => [k, ""])), h: Object.fromEntries([...h].sort()), p: Object.fromEntries([...p].sort().map(k => [k, ""])) };

// Catálogo para o servidor (src/i18n-fonte.js): só estes textos podem ser traduzidos pela IA e servidos em
// /api/i18n/<idioma>. "faltam" lista, por idioma, o que os dicionários fixos ainda não cobrem.
function catalogo() {
  const itens = [];
  for (const k of Object.keys(fonte.t)) itens.push(["t", k, k]);
  for (const [k, v] of Object.entries(fonte.h)) itens.push(["h", k, v]);
  for (const k of Object.keys(fonte.p)) itens.push(["p", k, k]);
  const faltam = {};
  for (const l of IDIOMAS) {
    const arq = `public/assets/i18n/${l}.json`;
    const d = existsSync(arq) ? JSON.parse(readFileSync(arq, "utf8")) : {};
    faltam[l] = itens.map((x, i) => ((d[x[0]] || {})[x[1]] ? -1 : i)).filter(i => i >= 0);
  }
  return `// Gerado por: node scripts/i18n.mjs extrair — não edite à mão.\nexport default ${JSON.stringify({ itens, faltam })};\n`;
}

if (modo === "extrair") {
  writeFileSync("i18n-fonte.json", JSON.stringify(fonte, null, 1));
  writeFileSync("src/i18n-fonte.js", catalogo());
  console.log(`textos: ${Object.keys(fonte.t).length} · blocos: ${Object.keys(fonte.h).length} · padrões: ${Object.keys(fonte.p).length} → i18n-fonte.json`);
} else {
  let falta = 0;
  for (const l of IDIOMAS) {
    const arq = `public/assets/i18n/${l}.json`;
    const d = existsSync(arq) ? JSON.parse(readFileSync(arq, "utf8")) : {};
    const sem = ["t", "h", "p"].reduce((n, k) => n + Object.keys(fonte[k]).filter(x => !(d[k] || {})[x]).length, 0);
    falta += sem;
    console.log(`${l}: ${sem ? sem + " texto(s) sem tradução fixa (a IA completa no servidor)" : "completo"}`);
  }
  if (!existsSync("src/i18n-fonte.js") || readFileSync("src/i18n-fonte.js", "utf8") !== catalogo())
    console.log("Aviso: src/i18n-fonte.js está desatualizado. Rode: node scripts/i18n.mjs extrair");
  if (process.argv.includes("--listar")) {
    const d = JSON.parse(readFileSync("public/assets/i18n/en.json", "utf8"));
    for (const k of ["t", "h", "p"]) for (const x of Object.keys(fonte[k])) if (!(d[k] || {})[x]) console.log(k, "|", x);
  }
  process.exitCode = 0;
}
