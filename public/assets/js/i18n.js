// DENIA — idiomas do site e da plataforma (pt-BR, en, es, de, it, fr, ja, hi).
// O texto original em português é a chave; os dicionários ficam em /assets/i18n/<idioma>.json.
// Traduz o que já está na página e tudo o que aparecer depois (telas, avisos, erros do servidor).
(function () {
  "use strict";
  var IDIOMAS = [["pt-BR", "Português"], ["en", "English"], ["es", "Español"], ["de", "Deutsch"], ["it", "Italiano"], ["fr", "Français"], ["ja", "日本語"], ["hi", "हिन्दी"]];
  var CURTO = { "pt-BR": "PT", en: "EN", es: "ES", de: "DE", it: "IT", fr: "FR", ja: "JA", hi: "HI" };
  var LOCALES = { "pt-BR": "pt-BR", en: "en-US", es: "es-ES", de: "de-DE", it: "it-IT", fr: "fr-FR", ja: "ja-JP", hi: "hi-IN" };
  var valido = function (c) { return IDIOMAS.some(function (x) { return x[0] === c; }); };
  function normalizar(c) {
    c = String(c || "").toLowerCase();
    if (c.indexOf("pt") === 0) return "pt-BR";
    var base = c.slice(0, 2);
    return valido(base) ? base : "";
  }
  function escolher() {
    var q = normalizar(new URLSearchParams(location.search).get("lang"));
    if (q) { gravar(q); return q; }
    try { var s = localStorage.getItem("denia_idioma"); if (valido(s)) return s; } catch (e) { /* sem armazenamento */ }
    var lista = navigator.languages || [navigator.language || ""];
    for (var i = 0; i < lista.length; i++) { var n = normalizar(lista[i]); if (n) return n; }
    return "en";
  }
  function gravar(c) { try { localStorage.setItem("denia_idioma", c); } catch (e) { /* sem armazenamento */ } }
  // Troca de idioma: recarrega a página. (Só trocar o endereço não recarrega quando ele tem # — como no painel.)
  function trocar(c) {
    gravar(c);
    var u = new URL(location.href);
    if (u.searchParams.has("lang")) { u.searchParams.delete("lang"); location.replace(u.toString()); } else location.reload();
  }

  var idioma = escolher();
  window.DENIA_IDIOMA = idioma;
  window.DENIA_LOCALE = LOCALES[idioma];
  document.documentElement.lang = idioma;
  window.denia_t = function (s) { return s; };
  if (idioma === "pt-BR") { window.denia_seletor_idioma = novoSeletor;  window.addEventListener("DOMContentLoaded", function () { colocarSeletor(); }); return; }

  var raiz = document.documentElement;
  raiz.classList.add("i18n-carregando");
  var soltar = function () { raiz.classList.remove("i18n-carregando"); };
  var timer = setTimeout(soltar, 1500);

  var T = {}, H = {}, P = [];
  var MESES_LONGOS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
  var MESES_CURTOS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
  var EXCLUIR = ".a-usuario, .a-denia, .mensagens, .aprovacao-legenda, [data-sem-traducao], script, style, textarea, code, pre";
  var ATRIBUTOS = ["placeholder", "title", "aria-label", "alt"];
  var feitos = new WeakMap();
  var limpo = function (s) { return String(s).replace(/\s+/g, " ").trim(); };

  function traduzir(texto, profundidade) {
    profundidade = profundidade || 0;
    var nucleo = limpo(texto);
    if (!nucleo) return null;
    var r = T[nucleo];
    if (r == null) {
      for (var i = 0; i < P.length; i++) {
        var m = nucleo.match(P[i][0]);
        if (m) { r = P[i][1].replace(/\{(\d+)\}/g, function (_x, n) { var v = m[Number(n) + 1] || ""; var tv = profundidade < 2 ? traduzir(v, profundidade + 1) : null; return tv != null ? tv : v; }); break; }
      }
    }
    if (r == null) {
      // Nomes de mês vindos do servidor ("dezembro de 2026", "nov/26"): o próprio navegador escreve no idioma.
      var mm = nucleo.match(/^(janeiro|fevereiro|março|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)(?: de (\d{4}))?$/i);
      var mc = !mm && nucleo.match(/^(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)\/(\d{2})$/i);
      if (mm || mc) {
        var lista = mm ? MESES_LONGOS : MESES_CURTOS, k = lista.indexOf((mm || mc)[1].toLowerCase());
        try {
          if (mm) r = new Intl.DateTimeFormat(LOCALES[idioma] || idioma, mm[2] ? { month: "long", year: "numeric" } : { month: "long" }).format(new Date(Number(mm[2] || 2000), k, 15));
          else r = new Intl.DateTimeFormat(LOCALES[idioma] || idioma, { month: "short" }).format(new Date(2000, k, 15)).replace(/\.$/, "") + "/" + mc[2];
        } catch (e) { r = null; }
      }
    }
    if (r == null) {
      // "Texto (12)": traduz o texto e mantém o número.
      var c = nucleo.match(/^(.+?) \(([\d.,]+)\)$/);
      if (c && T[c[1]] != null) r = T[c[1]] + " (" + c[2] + ")";
    }
    if (r == null || r === nucleo) return null;
    var ini = texto.match(/^\s*/)[0], fim = texto.match(/\s*$/)[0];
    return ini + r + fim;
  }
  window.denia_t = function (s) { var r = traduzir(s); return r == null ? s : r; };

  function excluido(el) { return el && el.closest && el.closest(EXCLUIR); }
  // Caixas de texto: o conteúdo é da pessoa, mas o texto de exemplo (placeholder) é traduzido.
  function soAtributos(el) { return el.tagName === "TEXTAREA" && !(el.parentElement && excluido(el.parentElement)); }
  function noTexto(n) {
    if (!n.parentElement || excluido(n.parentElement)) return;
    if (feitos.get(n) === n.data) return;
    var r = traduzir(n.data);
    if (r != null) n.data = r; else anotar(n.data);
    feitos.set(n, n.data);
  }
  function elemento(el) {
    if (excluido(el) && !soAtributos(el)) return;
    // Blocos com links e destaques (textos legais, perguntas): o bloco inteiro é traduzido.
    if (el.children.length && /^(P|LI|H1|H2|H3|SUMMARY|LABEL|TD|SPAN|SMALL|DIV)$/.test(el.tagName) && !el.dataset.i18nH) {
      var chave = limpo(el.textContent);
      if (H[chave]) { el.innerHTML = H[chave]; el.dataset.i18nH = "1"; }
    }
    for (var i = 0; i < ATRIBUTOS.length; i++) {
      var a = ATRIBUTOS[i], v = el.getAttribute(a);
      if (v && (el.dataset["i18n" + a.replace("-", "")] !== v || T[limpo(v)] != null)) { var r = traduzir(v); if (r != null) el.setAttribute(a, r); else anotar(v); el.dataset["i18n" + a.replace("-", "")] = el.getAttribute(a); }
    }
    if ((el.tagName === "INPUT" && /^(submit|button)$/.test(el.type)) && el.value) { var rv = traduzir(el.value); if (rv != null) el.value = rv; }
  }
  // Textos da tela que ficaram em português: o servidor traduz na hora (só os do catálogo, uma vez cada)
  // e a tela é retraduzida. Quem abrir a mesma tela depois já recebe tudo pronto.
  var faltando = {}, jaPedidos = {}, qtdFaltando = 0, pedindo = false, espera = null, rodadas = 0;
  function anotar(texto) {
    var k = limpo(texto);
    if (!k || k.length > 600 || !/[A-Za-zÀ-ú]{2}/.test(k) || faltando[k] || jaPedidos[k] || rodadas > 80) return;
    faltando[k] = 1; qtdFaltando++;
    clearTimeout(espera); espera = setTimeout(pedirFaltando, 700);
  }
  // Pede em partes de 150; o que o servidor ainda não conseguiu (ocupado, IA lenta) volta para a fila até 3 vezes.
  var tentativas = {};
  function pedirFaltando() {
    if (pedindo || !qtdFaltando) return;
    var lista = Object.keys(faltando).slice(0, 150);
    lista.forEach(function (k) { delete faltando[k]; jaPedidos[k] = 1; tentativas[k] = (tentativas[k] || 0) + 1; }); qtdFaltando = Object.keys(faltando).length;
    pedindo = true; rodadas++;
    fetch("/api/i18n/" + idioma, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ textos: lista }) })
      .then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; })
      .then(function (d) {
        var novos = 0, t = (d && d.t) || {};
        Object.keys(t).forEach(function (k) { if (T[k] == null) { T[k] = t[k]; novos++; } });
        if (novos) { feitos = new WeakMap(); tudo(); }
        // Ainda faltando no catálogo: tenta de novo daqui a pouco.
        var voltar = d && d.pendentes ? lista.filter(function (k) { return t[k] == null && tentativas[k] < 3; }) : [];
        voltar.forEach(function (k) { delete jaPedidos[k]; });
        pedindo = false;
        if (qtdFaltando) { clearTimeout(espera); espera = setTimeout(pedirFaltando, 300); }
        else if (voltar.length) { clearTimeout(espera); espera = setTimeout(function () { feitos = new WeakMap(); tudo(); }, 4000); }
      });
  }
  function percorrer(no) {
    if (no.nodeType === 3) { noTexto(no); return; }
    if (no.nodeType !== 1) return;
    if (excluido(no)) { if (soAtributos(no)) elemento(no); else no.querySelectorAll && no.querySelectorAll("textarea").forEach(function (t) { if (soAtributos(t)) elemento(t); }); return; }
    elemento(no);
    var it = document.createTreeWalker(no, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, null);
    var n;
    while ((n = it.nextNode())) { if (n.nodeType === 3) noTexto(n); else if (n.tagName === "TEXTAREA") { if (soAtributos(n)) elemento(n); } else elemento(n); }
  }
  function tudo() {
    percorrer(document.body);
    var t = traduzir(document.title); if (t != null) document.title = t;
    var d = document.querySelector('meta[name="description"]'); if (d) { var td = traduzir(d.content); if (td != null) d.content = td; }
  }
  function observar() {
    new MutationObserver(function (lista) {
      for (var i = 0; i < lista.length; i++) {
        var m = lista[i];
        if (m.type === "characterData") noTexto(m.target);
        else if (m.type === "attributes") elemento(m.target);
        else for (var j = 0; j < m.addedNodes.length; j++) percorrer(m.addedNodes[j]);
      }
      var t = traduzir(document.title); if (t != null) document.title = t;
    }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATRIBUTOS });
  }

  // A versão muda sempre que um dicionário muda (scripts/i18n.mjs atualiza): o navegador nunca fica com tradução velha.
  var VERSAO_DICIONARIOS = "e0dca66774";
  var baixar = function (url) { return fetch(url).then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; }); };
  // Dicionário fixo + o que a IA da plataforma já traduziu (/api/i18n). O fixo vale primeiro.
  var juntar = function (fixo, ia) {
    var d = { t: {}, h: {}, p: {} };
    ["t", "h", "p"].forEach(function (k) { var a = (ia && ia[k]) || {}, b = (fixo && fixo[k]) || {}; Object.keys(a).forEach(function (x) { d[k][x] = a[x]; }); Object.keys(b).forEach(function (x) { d[k][x] = b[x]; }); });
    return d;
  };
  var pronto = Promise.all([baixar("/assets/i18n/" + idioma + ".json?v=" + VERSAO_DICIONARIOS), baixar("/api/i18n/" + idioma)]).then(function (r) { return juntar(r[0], r[1]); });
  var comecar = function () {
    pronto.then(function (d) {
      T = d.t || {}; H = d.h || {};
      P = Object.keys(d.p || {}).sort(function (a, b) { return b.length - a.length; }).map(function (k) {
        var re = "^" + k.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{\d+\}/g, function (x, pos, tudoK) { return pos === 0 || pos + x.length === tudoK.length ? "(.*?)" : "(.+?)"; }) + "$";
        return [new RegExp(re), d.p[k]];
      });
      tudo(); observar(); colocarSeletor();
      clearTimeout(timer); soltar();
    });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", comecar); else comecar();

  // Seletor de idioma: no topo do site, no rodapé, nas telas de entrada e no painel.
  function novoSeletor() {
    var s = document.createElement("select");
    s.className = "seletor-idioma";
    s.setAttribute("aria-label", "Idioma / Language");
    s.setAttribute("data-sem-traducao", "");
    IDIOMAS.forEach(function (x) { var o = document.createElement("option"); o.value = x[0]; o.textContent = x[1]; if (x[0] === idioma) o.selected = true; s.appendChild(o); });
    s.addEventListener("change", function () { trocar(s.value); });
    return s;
  }
  window.denia_seletor_idioma = novoSeletor;
  // Botão compacto com globo (topo do site, telas de entrada e painel): sempre visível, também no celular.
  function novoBotao() {
    var caixa = document.createElement("div");
    caixa.className = "idioma-menu";
    caixa.setAttribute("data-sem-traducao", "");
    var b = document.createElement("button");
    b.type = "button"; b.className = "idioma-botao"; b.setAttribute("aria-haspopup", "true"); b.setAttribute("aria-expanded", "false");
    b.setAttribute("aria-label", "Idioma / Language");
    var ns = "http://www.w3.org/2000/svg", g = document.createElementNS(ns, "svg");
    g.setAttribute("viewBox", "0 0 24 24"); g.setAttribute("aria-hidden", "true");
    ["M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z", "M3 12h18", "M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z"].forEach(function (d) { var pth = document.createElementNS(ns, "path"); pth.setAttribute("d", d); g.appendChild(pth); });
    var rot = document.createElement("span"); rot.textContent = CURTO[idioma];
    b.appendChild(g); b.appendChild(rot);
    var lista = document.createElement("ul"); lista.className = "idioma-lista"; lista.hidden = true;
    IDIOMAS.forEach(function (x) {
      var li = document.createElement("li"), op = document.createElement("button");
      op.type = "button"; op.lang = x[0]; op.textContent = x[1];
      if (x[0] === idioma) op.setAttribute("aria-current", "true");
      op.addEventListener("click", function () { trocar(x[0]); });
      li.appendChild(op); lista.appendChild(li);
    });
    var abrir = function (sim) { lista.hidden = !sim; b.setAttribute("aria-expanded", sim ? "true" : "false"); };
    b.addEventListener("click", function (e) { e.stopPropagation(); abrir(lista.hidden); });
    document.addEventListener("click", function () { abrir(false); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") abrir(false); });
    caixa.appendChild(b); caixa.appendChild(lista);
    return caixa;
  }
  function colocarSeletor() {
    var lugares = [".topo-acoes", ".barra-topo-direita", ".auth-links", ".rodape-base"];
    lugares.forEach(function (sel) {
      var alvo = document.querySelector(sel);
      if (!alvo || alvo.querySelector(".seletor-idioma, .idioma-menu")) return;
      var s = sel === ".rodape-base" ? novoSeletor() : novoBotao();
      if (sel === ".rodape-base") { var velho = Array.prototype.find.call(alvo.querySelectorAll("p"), function (p) { return /Português \(Brasil\)/.test(p.textContent); }); if (velho) { velho.replaceWith(s); return; } }
      if (sel === ".topo-acoes" || sel === ".barra-topo-direita") alvo.insertBefore(s, alvo.firstChild); else alvo.appendChild(s);
    });
  }
})();
