// DENIA Neural — a camada viva da interface.
// 1. Campo neural: neurônios ao fundo que se ligam e disparam sinapses. Quando a DENIA está trabalhando de verdade
//    (há pedidos ao servidor em andamento), as sinapses aceleram: a tela "pensa" junto com ela.
// 2. Linha de pensamento: um fio de luz no topo enquanto ela processa algo.
// 3. Pulso vital: a linha de batimento no menu, que acelera com a atividade.
// 4. Materialização: cada tela surge em camadas, e os números "decodificam" até o valor real.
// 5. Cartões holográficos: inclinam levemente com o ponteiro e acendem as bordas onde a luz passa.
// 6. Aurora do horário: as cores do fundo mudam com a hora do dia (madrugada, manhã, tarde, noite).
// Tudo para sozinho com a aba escondida e respeita "reduzir movimento" do sistema.
(function () {
  "use strict";
  var raiz = document.documentElement;
  var calmo = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var toque = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;

  // ---------- Atividade real: quantos pedidos ao servidor estão em andamento ----------
  var emAndamento = 0, energia = 0, ultimaAtividade = 0;
  var fetchOriginal = window.fetch;
  if (fetchOriginal) {
    window.fetch = function () {
      emAndamento++; ultimaAtividade = performance.now(); atualizarPensando();
      var p = fetchOriginal.apply(this, arguments);
      var fim = function () { emAndamento = Math.max(0, emAndamento - 1); energia = Math.min(1, energia + 0.35); atualizarPensando(); };
      p.then(fim, fim);
      return p;
    };
  }
  var linha = null, timerPensando = null;
  function atualizarPensando() {
    if (!linha) return;
    clearTimeout(timerPensando);
    if (emAndamento > 0) timerPensando = setTimeout(function () { if (emAndamento > 0) linha.classList.add("ativa"); }, 220);
    else linha.classList.remove("ativa");
    raiz.classList.toggle("denia-pensando", emAndamento > 0);
  }

  // ---------- Aurora do horário ----------
  function aurora() {
    var h = new Date().getHours();
    raiz.setAttribute("data-hora", h < 6 ? "madrugada" : h < 12 ? "manha" : h < 18 ? "tarde" : "noite");
  }

  // ---------- Campo neural ----------
  function campoNeural() {
    var tela = document.createElement("canvas");
    tela.id = "campo-neural"; tela.setAttribute("aria-hidden", "true");
    document.body.insertBefore(tela, document.body.firstChild);
    var ctx = tela.getContext("2d");
    if (!ctx) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 1.5), L = 0, A = 0, nos = [], pulsos = [], mx = -9999, my = -9999;
    var cores = { claro: [37, 99, 235], escuro: [110, 170, 255] };
    function cor() { return raiz.getAttribute("data-tema") === "claro" ? cores.claro : cores.escuro; }
    function medir() {
      L = innerWidth; A = innerHeight;
      tela.width = Math.round(L * dpr); tela.height = Math.round(A * dpr);
      tela.style.width = L + "px"; tela.style.height = A + "px";
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var alvo = Math.round(Math.min(70, Math.max(26, (L * A) / 26000)));
      while (nos.length < alvo) nos.push({ x: Math.random() * L, y: Math.random() * A, vx: (Math.random() - 0.5) * 0.18, vy: (Math.random() - 0.5) * 0.18, r: 0.8 + Math.random() * 1.6, fase: Math.random() * 6.28 });
      nos.length = alvo;
    }
    medir();
    addEventListener("resize", medir, { passive: true });
    if (!toque) addEventListener("pointermove", function (e) { mx = e.clientX; my = e.clientY; }, { passive: true });
    var LIGA = 150, ultimo = 0, rodando = true;
    function quadro(t) {
      if (!rodando) return;
      requestAnimationFrame(quadro);
      if (t - ultimo < 33) return; // ~30 quadros por segundo bastam e poupam bateria
      var dt = Math.min(3, (t - ultimo) / 16.7); ultimo = t;
      var c = cor(), pensando = emAndamento > 0;
      energia = Math.max(pensando ? 0.55 : 0, energia - 0.004 * dt);
      ctx.clearRect(0, 0, L, A);
      var vel = 1 + energia * 2.2;
      for (var i = 0; i < nos.length; i++) {
        var n = nos[i];
        n.x += n.vx * dt * vel; n.y += n.vy * dt * vel;
        // O ponteiro atrai de leve, como se ela prestasse atenção onde você olha.
        var dx = mx - n.x, dy = my - n.y, d2 = dx * dx + dy * dy;
        if (d2 < 40000) { n.x += dx * 0.0025 * dt; n.y += dy * 0.0025 * dt; }
        if (n.x < -20) n.x = L + 20; else if (n.x > L + 20) n.x = -20;
        if (n.y < -20) n.y = A + 20; else if (n.y > A + 20) n.y = -20;
      }
      // Ligações
      for (var a = 0; a < nos.length; a++) {
        for (var b = a + 1; b < nos.length; b++) {
          var p = nos[a], q = nos[b], ex = p.x - q.x, ey = p.y - q.y, d = ex * ex + ey * ey;
          if (d > LIGA * LIGA) continue;
          var al = (1 - Math.sqrt(d) / LIGA) * (0.10 + energia * 0.14);
          ctx.strokeStyle = "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + al.toFixed(3) + ")";
          ctx.lineWidth = 0.7;
          ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
          // Sinapse: um sinal de luz que corre pela ligação (mais frequente quando ela está pensando).
          if (pulsos.length < 18 && Math.random() < (0.0006 + energia * 0.004) * dt) pulsos.push({ a: p, b: q, t: 0, v: 0.02 + Math.random() * 0.03 });
        }
      }
      // Neurônios
      for (var k = 0; k < nos.length; k++) {
        var m = nos[k], brilho = 0.35 + 0.25 * Math.sin(t / 900 + m.fase) + energia * 0.3;
        ctx.fillStyle = "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + Math.max(0.12, Math.min(0.9, brilho)).toFixed(3) + ")";
        ctx.beginPath(); ctx.arc(m.x, m.y, m.r, 0, 6.283); ctx.fill();
      }
      // Sinapses
      for (var s = pulsos.length - 1; s >= 0; s--) {
        var u = pulsos[s]; u.t += u.v * dt;
        if (u.t >= 1) { pulsos.splice(s, 1); continue; }
        var px = u.a.x + (u.b.x - u.a.x) * u.t, py = u.a.y + (u.b.y - u.a.y) * u.t;
        var g = ctx.createRadialGradient(px, py, 0, px, py, 7);
        g.addColorStop(0, "rgba(160,230,255,0.95)"); g.addColorStop(1, "rgba(120,140,255,0)");
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(px, py, 7, 0, 6.283); ctx.fill();
      }
    }
    if (calmo) { energia = 0; quadro(1000); rodando = false; return; }
    requestAnimationFrame(quadro);
    document.addEventListener("visibilitychange", function () {
      var vis = document.visibilityState === "visible";
      if (vis && !rodando) { rodando = true; requestAnimationFrame(quadro); } else if (!vis) rodando = false;
    });
  }

  // ---------- Pulso vital (no rodapé do menu) ----------
  function pulsoVital() {
    var rod = document.querySelector(".lateral-rodape");
    if (!rod) return;
    var c = document.createElement("canvas");
    c.className = "pulso-vital"; c.width = 120; c.height = 28; c.setAttribute("aria-hidden", "true");
    rod.appendChild(c);
    var x = c.getContext("2d"), pontos = new Array(60).fill(14), fase = 0;
    function passo() {
      if (document.visibilityState === "visible") {
        fase += 1 + energia * 2;
        var batida = (fase % 46) < 6, f = fase % 46;
        var y = 14;
        if (batida) y = [14, 9, 22, 4, 18, 14][f | 0] || 14;
        y += (Math.random() - 0.5) * (0.6 + energia * 2);
        pontos.push(y); pontos.shift();
        x.clearRect(0, 0, 120, 28);
        var claro = raiz.getAttribute("data-tema") === "claro";
        var gr = x.createLinearGradient(0, 0, 120, 0);
        gr.addColorStop(0, "rgba(34,211,238,0)"); gr.addColorStop(0.6, claro ? "rgba(8,145,178,.8)" : "rgba(34,211,238,.85)"); gr.addColorStop(1, claro ? "rgba(124,58,237,1)" : "rgba(167,139,250,1)");
        x.strokeStyle = gr; x.lineWidth = 1.6; x.beginPath();
        for (var i = 0; i < pontos.length; i++) { var px = i * 2; if (i) x.lineTo(px, pontos[i]); else x.moveTo(px, pontos[i]); }
        x.stroke();
        x.fillStyle = claro ? "#7c3aed" : "#c4b5fd"; x.beginPath(); x.arc(118, pontos[pontos.length - 1], 2, 0, 6.283); x.fill();
      }
      setTimeout(passo, calmo ? 400 : 60);
    }
    passo();
  }

  // ---------- Materialização das telas e números que decodificam ----------
  var DIGITOS = "0123456789";
  function decodificar(el) {
    if (calmo || el.dataset.decodificado) return;
    var final = el.textContent;
    if (!/\d/.test(final) || final.length > 18) return;
    el.dataset.decodificado = "1";
    var passos = 14, i = 0, escrito = final;
    var timer = setInterval(function () {
      i++;
      // Alguém atualizou o número no meio da animação (dado ao vivo): o valor novo manda.
      if (el.textContent !== escrito) { clearInterval(timer); return; }
      if (i >= passos || !el.isConnected) { el.textContent = final; clearInterval(timer); return; }
      var corte = Math.floor(final.length * (i / passos));
      var s = "";
      for (var k = 0; k < final.length; k++) {
        var ch = final[k];
        s += k < corte || !/\d/.test(ch) ? ch : DIGITOS[(Math.random() * 10) | 0];
      }
      el.textContent = escrito = s;
    }, 38);
  }
  function materializar(conteudo) {
    var filhos = conteudo.children;
    for (var i = 0; i < filhos.length && i < 14; i++) filhos[i].style.setProperty("--ordem", i);
    var nums = conteudo.querySelectorAll(".metrica strong, .grade .metrica > strong");
    for (var n = 0; n < nums.length && n < 24; n++) decodificar(nums[n]);
  }
  function observarConteudo() {
    var conteudo = document.getElementById("conteudo");
    if (!conteudo) return;
    var agendado = false;
    new MutationObserver(function () {
      if (agendado) return; agendado = true;
      requestAnimationFrame(function () { agendado = false; materializar(conteudo); });
    }).observe(conteudo, { childList: true, subtree: true });
  }

  // ---------- Cartões holográficos (inclinação leve) ----------
  function holografia() {
    if (calmo || toque) return;
    var atual = null;
    addEventListener("pointermove", function (e) {
      var el = e.target && e.target.closest ? e.target.closest(".metrica, .boas-vindas, .holo-card") : null;
      if (atual && atual !== el) { atual.style.removeProperty("--rx"); atual.style.removeProperty("--ry"); atual.classList.remove("holo-ativo"); }
      atual = el;
      if (!el) return;
      var r = el.getBoundingClientRect();
      var px = (e.clientX - r.left) / r.width - 0.5, py = (e.clientY - r.top) / r.height - 0.5;
      var forca = el.classList.contains("boas-vindas") ? 2.2 : 5;
      el.style.setProperty("--rx", (-py * forca).toFixed(2) + "deg");
      el.style.setProperty("--ry", (px * forca).toFixed(2) + "deg");
      el.classList.add("holo-ativo");
    }, { passive: true });
  }

  // ---------- O olhar da DENIA ----------
  // O orbe dela ganha uma íris que acompanha o ponteiro, pisca de vez em quando e dilata quando ela está pensando.
  function olhar() {
    var orbe = document.querySelector("#denia-orbe > span");
    if (!orbe) return;
    var iris = document.createElement("i");
    iris.className = "denia-iris"; iris.setAttribute("aria-hidden", "true");
    orbe.appendChild(iris);
    if (calmo) return;
    var alvoX = 0, alvoY = 0, x = 0, y = 0, rodando = false;
    function seguir() {
      x += (alvoX - x) * 0.2; y += (alvoY - y) * 0.2;
      iris.style.transform = "translate(" + x.toFixed(2) + "px," + y.toFixed(2) + "px)";
      if (Math.abs(alvoX - x) + Math.abs(alvoY - y) > 0.05) requestAnimationFrame(seguir); else rodando = false;
    }
    addEventListener("pointermove", function (e) {
      var r = orbe.getBoundingClientRect();
      if (!r.width) return;
      var dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2), d = Math.sqrt(dx * dx + dy * dy) || 1;
      var raio = Math.min(6, d / 40);
      alvoX = dx / d * raio; alvoY = dy / d * raio;
      if (!rodando) { rodando = true; requestAnimationFrame(seguir); }
    }, { passive: true });
    (function piscar() {
      setTimeout(function () {
        if (document.visibilityState === "visible") { orbe.classList.add("piscando"); setTimeout(function () { orbe.classList.remove("piscando"); }, 160); }
        piscar();
      }, 3500 + Math.random() * 4500);
    })();
  }

  function iniciar() {
    aurora(); setInterval(aurora, 10 * 60000);
    linha = document.createElement("div");
    linha.className = "linha-pensamento"; linha.setAttribute("aria-hidden", "true");
    document.body.appendChild(linha);
    // No visual executivo (padrão) a interface fica sóbria: sem campo neural, pulso, inclinação ou decodificação.
    if (raiz.getAttribute("data-visual") === "executivo") { olhar(); return; }
    raiz.classList.add("denia-neural");
    campoNeural();
    pulsoVital();
    observarConteudo();
    holografia();
    olhar();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", iniciar); else iniciar();
})();
