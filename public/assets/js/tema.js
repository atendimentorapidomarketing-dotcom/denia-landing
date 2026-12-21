// DENIA — tela clara e escura.
// Roda no <head>, antes da página aparecer (sem "piscar" no tema errado). Sem escolha salva, segue o tema
// do sistema (computador ou celular) e acompanha quando ele muda. A escolha fica salva neste navegador.
(function () {
  "use strict";
  var CHAVE = "denia_tema";
  var mq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: light)") : null;
  var SOL = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  var LUA = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';

  function salvo() {
    try { var v = localStorage.getItem(CHAVE); return v === "claro" || v === "escuro" ? v : ""; } catch (e) { return ""; }
  }
  function atual() { return salvo() || (mq && mq.matches ? "claro" : "escuro"); }
  function atualizarBotoes(t) {
    var bs = document.querySelectorAll("[data-trocar-tema]");
    for (var i = 0; i < bs.length; i++) {
      var b = bs[i], claro = t === "claro";
      // Mostra o que o clique faz: no claro, a lua (ir para o escuro); no escuro, o sol (ir para o claro).
      b.innerHTML = claro ? LUA : SOL;
      b.setAttribute("aria-label", claro ? "Usar tela escura" : "Usar tela clara");
      b.setAttribute("title", claro ? "Tela escura" : "Tela clara");
      b.setAttribute("aria-pressed", claro ? "true" : "false");
    }
  }
  function aplicar() {
    var t = atual();
    document.documentElement.setAttribute("data-tema", t);
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute("content", t === "claro" ? "#f3f5fa" : "#04060c");
    atualizarBotoes(t);
    try { document.dispatchEvent(new CustomEvent("denia:tema", { detail: t })); } catch (e) { /* navegador antigo */ }
  }
  function escolher(t) {
    try { localStorage.setItem(CHAVE, t); } catch (e) { /* sem armazenamento: vale até recarregar */ }
    if (!salvo()) { document.documentElement.setAttribute("data-tema", t); atualizarBotoes(t); return; }
    aplicar();
  }

  aplicar();

  // Visual da plataforma: "executivo" (padrão, limpo e sóbrio) ou "neural" (o futurista, com campo neural e brilhos).
  var CHAVE_VISUAL = "denia_visual";
  function visualSalvo() { try { return localStorage.getItem(CHAVE_VISUAL) === "neural" ? "neural" : "executivo"; } catch (e) { return "executivo"; } }
  document.documentElement.setAttribute("data-visual", visualSalvo());
  window.DENIA_VISUAL = {
    atual: visualSalvo,
    escolher: function (v) { try { localStorage.setItem(CHAVE_VISUAL, v === "neural" ? "neural" : "executivo"); } catch (e) { /* vale até recarregar */ } location.reload(); }
  };
  if (mq) { if (mq.addEventListener) mq.addEventListener("change", aplicar); else if (mq.addListener) mq.addListener(aplicar); }
  document.addEventListener("click", function (e) {
    var b = e.target && e.target.closest ? e.target.closest("[data-trocar-tema]") : null;
    if (!b) return;
    escolher(document.documentElement.getAttribute("data-tema") === "claro" ? "escuro" : "claro");
  });
  document.addEventListener("DOMContentLoaded", function () { atualizarBotoes(document.documentElement.getAttribute("data-tema") || atual()); });
  window.DENIA_TEMA = { atual: function () { return document.documentElement.getAttribute("data-tema") || atual(); }, escolher: escolher };
})();
