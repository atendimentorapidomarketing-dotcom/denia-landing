// DENIA — gráficos avançados (SVG puro, sem bibliotecas externas).
// Regras de desenho: um eixo só por gráfico; cor segue a série (nunca a posição); marcas finas; legenda sempre
// que houver 2+ séries; dica ao passar o dedo/mouse em toda marca; tabela equivalente para quem prefere ler.
// Cores validadas no fundo escuro do painel (daltonismo e contraste): série 1 azul, 2 laranja, 3 verde-água.
(function () {
  "use strict";
  const NS = "http://www.w3.org/2000/svg";
  const LOCALE = () => window.DENIA_LOCALE || document.documentElement.lang || "pt-BR"; // lido na hora (o idioma pode mudar)
  const num = v => new Intl.NumberFormat(LOCALE()).format(Math.round((Number(v) || 0) * 10) / 10);
  const pct = v => `${new Intl.NumberFormat(LOCALE(), { maximumFractionDigits: 1 }).format(Number(v) || 0)}%`;
  const CORES = ["var(--gx-1)", "var(--gx-2)", "var(--gx-3)"];

  function h(tag, props, ...filhos) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === "text") e.textContent = v; else if (k === "class") e.className = v; else if (k === "style") e.style.cssText = v; // CSSOM: permitido pela CSP
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v);
    }
    for (const f of filhos.flat(Infinity)) if (f !== null && f !== undefined && f !== false) e.append(f.nodeType ? f : String(f));
    return e;
  }
  function s(tag, at = {}, texto) {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(at)) if (v !== null && v !== undefined) { if (k === "style") e.style.cssText = v; else e.setAttribute(k, v); }
    if (texto !== undefined) e.textContent = texto;
    return e;
  }
  // Cada gráfico se desenha no tamanho exato do lugar onde aparece (e se redesenha se a tela mudar):
  // letras e linhas ficam sempre do mesmo tamanho, no celular, no computador e em meia coluna.
  function responsivo(desenhar, classe = "") {
    const caixa = h("div", { class: "gx-resp " + classe });
    let ultima = 0;
    const tentar = w => {
      w = Math.floor(w); if (!w || Math.abs(w - ultima) < 6) return;
      ultima = w; caixa.replaceChildren(desenhar(w));
    };
    if (typeof ResizeObserver === "function") new ResizeObserver(es => { for (const e of es) tentar(e.contentRect.width); }).observe(caixa);
    else requestAnimationFrame(() => tentar(caixa.clientWidth || 600));
    return caixa;
  }
  // Escala "redonda" (1, 2, 2,5, 5 × 10ⁿ) com 4 a 5 linhas de grade.
  function escala(min, max, linhas = 4, inteiro = false) {
    if (max === min) max = min + 1;
    const bruto = (max - min) / linhas, ordem = Math.pow(10, Math.floor(Math.log10(bruto)));
    let passo = [1, 2, 2.5, 5, 10].find(x => x * ordem >= bruto) * ordem;
    if (inteiro) passo = Math.max(1, passo === 2.5 ? 2 : Math.round(passo)); // contagens: sem "2,5 avaliações"
    const ini = Math.floor(min / passo) * passo, fim = Math.ceil(max / passo) * passo;
    const marcas = []; for (let v = ini; v <= fim + passo / 1e6; v += passo) marcas.push(Math.round(v * 1e6) / 1e6);
    return { ini, fim, passo, marcas };
  }
  // Dica (tooltip) que segue a marca, presa dentro do gráfico.
  function criarDica(caixa) {
    const d = h("div", { class: "gx-dica", role: "status", "aria-live": "polite" });
    d.hidden = true; caixa.append(d);
    return {
      mostrar(xPct, yPx, titulo, linhas) {
        d.replaceChildren(h("strong", { text: titulo }), ...linhas.map(l => h("div", { class: "gx-dica-linha" }, l.cor ? h("i", { class: "gx-amostra", style: `background:${l.cor}` + (l.tracejado ? ";background:repeating-linear-gradient(90deg," + l.cor + " 0 4px,transparent 4px 7px)" : "") }) : null, h("span", { text: l.nome ? l.nome + ": " : "" }), h("b", { text: l.valor }), l.extra ? h("em", { text: " " + l.extra }) : null)));
        d.hidden = false;
        const larg = caixa.clientWidth || 1, w = d.offsetWidth || 160;
        let x = (xPct / 100) * larg; x = Math.max(w / 2 + 4, Math.min(larg - w / 2 - 4, x));
        d.style.left = `${x}px`; d.style.top = `${Math.max(0, yPx - d.offsetHeight - 12)}px`;
      },
      esconder() { d.hidden = true; }
    };
  }
  function legenda(itens) {
    return h("div", { class: "gx-legenda" }, itens.map(x => h("span", { class: "gx-leg" }, h("i", { class: "gx-amostra" + (x.tracejado ? " tracejada" : "") + (x.bloco ? " bloco" : "") + (x.redondo ? " redondo" : ""), style: `--c:${x.cor}` }), x.nome)));
  }
  // Tabela equivalente (acessibilidade e conferência dos números).
  function tabela(cab, linhas) {
    return h("div", { class: "gx-tabela-caixa" }, h("table", { class: "gx-tabela" }, h("thead", {}, h("tr", {}, cab.map(c => h("th", { text: c })))),
      h("tbody", {}, linhas.map(l => h("tr", {}, l.map((v, i) => h(i ? "td" : "th", { text: v, scope: i ? null : "row" })))))));
  }
  function comTabela(grafico, cab, linhas) {
    const t = tabela(cab, linhas); t.hidden = true;
    const b = h("button", { type: "button", class: "gx-ver-tabela", "aria-expanded": "false", text: "Ver tabela" });
    b.addEventListener("click", () => { t.hidden = !t.hidden; grafico.hidden = !t.hidden; b.textContent = t.hidden ? "Ver tabela" : "Ver gráfico"; b.setAttribute("aria-expanded", String(!t.hidden)); });
    return h("div", { class: "gx-com-tabela" }, b, grafico, t);
  }

  // ---------------------------------------------------------------------------------------------
  // Séries no tempo: linhas (ou áreas, ou áreas empilhadas) com cursor vertical e dica de todas as
  // séries; projeção opcional (tracejada, marcada como estimativa). Um eixo só.
  // series: [{ nome, pontos: [{ rotulo, curto, valor }], tracejado, projecao: [{ rotulo, curto, valor }] }]
  function series(op) {
    const { series: lista, formato = num } = op;
    const n0 = Math.max(...lista.map(x => x.pontos.length + (x.projecao ? x.projecao.length : 0)));
    const rot0 = [...lista[0].pontos, ...(lista[0].projecao || [])];
    const leg = lista.length > 1 ? legenda(lista.map((sr, k) => ({ nome: sr.nome, cor: sr.cor || CORES[k % 3], tracejado: sr.tracejado }))) : null;
    return comTabela(h("div", {}, leg, responsivo(w => desenhoSeries(op, w))), ["", ...lista.map(sr => sr.nome)], rot0.slice(0, n0).map((r, i) => [r.rotulo, ...lista.map(sr => { const p = i < sr.pontos.length ? sr.pontos[i] : (sr.projecao || [])[i - sr.pontos.length]; return p ? formato(p.valor) + (i >= sr.pontos.length ? " (estimativa)" : "") : "—"; })]));
  }
  function desenhoSeries({ series: lista, formato = num, formatoEixo = null, area = false, empilhar = false, altura = 260, zero = true, marcarUltimo = true }, L) {
    const estreito = L < 560, A = estreito ? 220 : altura;
    const n = Math.max(...lista.map(x => x.pontos.length + (x.projecao ? x.projecao.length : 0)));
    const base = lista[0].pontos, rotulos = [...base, ...(lista[0].projecao || [])];
    const acum = Array(n).fill(0);
    const pilhas = empilhar ? lista.map(sr => sr.pontos.map((p, i) => { const de = acum[i]; acum[i] += Number(p.valor) || 0; return [de, acum[i]]; })) : null;
    const valores = empilhar ? acum.slice(0, base.length) : lista.flatMap(x => [...x.pontos, ...(x.projecao || [])].map(p => Number(p.valor) || 0));
    const vmin = zero ? 0 : Math.min(...valores), vmax = Math.max(...valores, zero ? 1 : -Infinity);
    const sc = escala(zero ? 0 : vmin - (vmax - vmin) * 0.08, vmax);
    const rotY = sc.marcas.map(formatoEixo || formato), mE = Math.min(80, 12 + Math.max(...rotY.map(t => t.length)) * 6.6);
    const m = { e: mE, d: 14, t: 16, b: 30 }, larg = L - m.e - m.d, alt = A - m.t - m.b;
    const x = i => m.e + (n < 2 ? larg / 2 : (i / (n - 1)) * larg), y = v => m.t + alt - ((v - sc.ini) / (sc.fim - sc.ini)) * alt;
    const svg = s("svg", { viewBox: `0 0 ${L} ${A}`, class: "gx-svg", role: "img", "aria-label": lista.map(sr => `${sr.nome}: ${sr.pontos.length} pontos`).join("; ") });
    sc.marcas.forEach((v, k) => { svg.append(s("line", { x1: m.e, x2: L - m.d, y1: y(v), y2: y(v), class: v === 0 ? "gx-base" : "gx-grade" }), s("text", { x: m.e - 8, y: y(v) + 4, class: "gx-eixo", "text-anchor": "end" }, rotY[k])); });
    const qtd = Math.min(n, Math.max(2, Math.floor(larg / (estreito ? 70 : 90))));
    for (let j = 0; j < qtd; j++) { const i = Math.round((j / Math.max(1, qtd - 1)) * (n - 1)); svg.append(s("text", { x: x(i), y: A - 9, class: "gx-eixo", "text-anchor": j === 0 ? "start" : j === qtd - 1 ? "end" : "middle" }, rotulos[i]?.curto || rotulos[i]?.rotulo || "")); }
    const caminho = (pts, f, desde = 0) => pts.map((p, i) => `${i ? "L" : "M"}${x(i + desde).toFixed(1)},${y(f(p, i)).toFixed(1)}`).join("");
    lista.forEach((sr, k) => {
      const cor = sr.cor || CORES[k % 3];
      if (empilhar) {
        const pi = pilhas[k];
        const topo = pi.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v[1]).toFixed(1)}`).join(""), fundo = [...pi].reverse().map((v, j) => `L${x(pi.length - 1 - j).toFixed(1)},${y(v[0]).toFixed(1)}`).join("");
        svg.append(s("path", { d: topo + fundo + "Z", class: "gx-area-cheia", style: `fill:${cor}` }), s("path", { d: topo, class: "gx-linha", style: `stroke:${cor}` }));
        return;
      }
      if (area) svg.append(s("path", { d: `${caminho(sr.pontos, p => p.valor)}L${x(sr.pontos.length - 1).toFixed(1)},${y(Math.max(sc.ini, 0)).toFixed(1)}L${x(0).toFixed(1)},${y(Math.max(sc.ini, 0)).toFixed(1)}Z`, class: "gx-area", style: `fill:${cor}` }));
      svg.append(s("path", { d: caminho(sr.pontos, p => p.valor), class: "gx-linha" + (sr.tracejado ? " tracejada" : ""), style: `stroke:${cor}` }));
      if (sr.projecao && sr.projecao.length) {
        const ult = sr.pontos[sr.pontos.length - 1];
        svg.append(s("path", { d: caminho([ult, ...sr.projecao], p => p.valor, sr.pontos.length - 1), class: "gx-linha projecao", style: `stroke:${cor}` }));
        svg.append(s("rect", { x: x(sr.pontos.length - 1), y: m.t, width: x(n - 1) - x(sr.pontos.length - 1), height: alt, class: "gx-faixa-projecao" }));
        svg.append(s("text", { x: x(n - 1) - 4, y: m.t + 12, class: "gx-eixo gx-forte", "text-anchor": "end" }, "projeção"));
      }
      if (marcarUltimo && sr.pontos.length) { const i = sr.pontos.length - 1; svg.append(s("circle", { cx: x(i), cy: y(sr.pontos[i].valor), r: 4, class: "gx-ponto", style: `fill:${cor}` })); }
    });
    const caixa = h("div", { class: "gx" }, svg), dica = criarDica(caixa);
    const guia = s("line", { y1: m.t, y2: m.t + alt, class: "gx-guia", visibility: "hidden" }); svg.append(guia);
    const bolas = lista.map((sr, k) => { const c = s("circle", { r: 5, class: "gx-ponto", style: `fill:${sr.cor || CORES[k % 3]}`, visibility: "hidden" }); svg.append(c); return c; });
    const alvo = s("rect", { x: m.e, y: m.t, width: larg, height: alt, class: "gx-alvo" }); svg.append(alvo);
    const mover = ev => {
      const r = svg.getBoundingClientRect(), px = ((ev.clientX - r.left) / r.width) * L;
      const i = Math.max(0, Math.min(n - 1, Math.round(((px - m.e) / larg) * (n - 1))));
      guia.setAttribute("x1", x(i)); guia.setAttribute("x2", x(i)); guia.setAttribute("visibility", "visible");
      const linhas = []; let yTopo = A;
      lista.forEach((sr, k) => {
        const p = i < sr.pontos.length ? sr.pontos[i] : (sr.projecao || [])[i - sr.pontos.length];
        if (!p) { bolas[k].setAttribute("visibility", "hidden"); return; }
        const v = empilhar ? pilhas[k][i][1] : p.valor;
        bolas[k].setAttribute("cx", x(i)); bolas[k].setAttribute("cy", y(v)); bolas[k].setAttribute("visibility", "visible");
        yTopo = Math.min(yTopo, y(v));
        linhas.push({ nome: sr.nome, valor: formato(p.valor), cor: sr.cor || CORES[k % 3], tracejado: sr.tracejado, extra: i >= sr.pontos.length ? "(estimativa)" : p.extra || "" });
      });
      if (empilhar) linhas.push({ nome: "Total", valor: formato(acum[i]) });
      dica.mostrar((x(i) / L) * 100, (yTopo / A) * (caixa.clientWidth * A / L), rotulos[i]?.rotulo || "", linhas);
    };
    alvo.addEventListener("pointermove", mover); alvo.addEventListener("pointerdown", mover);
    alvo.addEventListener("pointerleave", () => { guia.setAttribute("visibility", "hidden"); bolas.forEach(b => b.setAttribute("visibility", "hidden")); dica.esconder(); });
    return caixa;
  }

  // ---------------------------------------------------------------------------------------------
  // Rosca (composição de um total): até 3 fatias com cor; o resto vira "Outros" (cinza). Total no centro.
  function rosca({ fatias, formato = num, formatoCentro = null, centro = "Total" }) {
    const ord = [...fatias].filter(f => f.valor > 0).sort((a, b) => b.valor - a.valor);
    // Até 3 cores; o que passar disso vira uma fatia cinza ("Outros", ou o próprio nome se for uma só).
    const lista = ord.length > 3 ? [...ord.slice(0, 3), { nome: ord.length === 4 ? ord[3].nome : "Outros", valor: ord.slice(3).reduce((t, f) => t + f.valor, 0), outros: true }] : ord;
    const total = lista.reduce((t, f) => t + f.valor, 0) || 1, R = 80, r0 = 54, C = 100;
    const svg = s("svg", { viewBox: "0 0 200 200", class: "gx-svg gx-rosca", role: "img", "aria-label": lista.map(f => `${f.nome} ${pct(f.valor / total * 100)}`).join(", ") });
    const caixa = h("div", { class: "gx gx-rosca-caixa" }), dica = criarDica(caixa);
    let ang = -Math.PI / 2;
    const ponto = (a, raio) => [C + raio * Math.cos(a), C + raio * Math.sin(a)];
    lista.forEach((f, k) => {
      const frac = f.valor / total, a1 = ang + frac * Math.PI * 2 - (lista.length > 1 ? 0.012 : 0), grande = frac > 0.5 ? 1 : 0;
      const cor = f.outros ? "var(--gx-cinza)" : CORES[k % 3];
      const [x0, y0] = ponto(ang, R), [x1, y1] = ponto(a1, R), [x2, y2] = ponto(a1, r0), [x3, y3] = ponto(ang, r0);
      const d = frac >= 0.999 ? `M${C},${C - R}A${R},${R} 0 1 1 ${C - 0.01},${C - R}L${C - 0.01},${C - r0}A${r0},${r0} 0 1 0 ${C},${C - r0}Z` : `M${x0},${y0}A${R},${R} 0 ${grande} 1 ${x1},${y1}L${x2},${y2}A${r0},${r0} 0 ${grande} 0 ${x3},${y3}Z`;
      const fatia = s("path", { d, class: "gx-fatia", style: `fill:${cor}`, tabindex: "0" });
      const meio = ang + frac * Math.PI;
      const ver = () => { fatia.classList.add("ativa"); dica.mostrar(((C + 60 * Math.cos(meio)) / 200) * 100, ((C + 60 * Math.sin(meio)) / 200) * (caixa.clientWidth || 200), f.nome, [{ valor: formato(f.valor), extra: `(${pct(frac * 100)})`, cor }]); };
      const sair = () => { fatia.classList.remove("ativa"); dica.esconder(); };
      fatia.addEventListener("pointerenter", ver); fatia.addEventListener("pointerdown", ver); fatia.addEventListener("pointerleave", sair); fatia.addEventListener("focus", ver); fatia.addEventListener("blur", sair);
      svg.append(fatia);
      ang += frac * Math.PI * 2;
    });
    const tTotal = (formatoCentro || formato)(total), tam = tTotal.length > 11 ? 14 : tTotal.length > 8 ? 17 : 22; // cabe sempre dentro do anel
    svg.append(s("text", { x: C, y: C - 2, class: "gx-centro-v", "text-anchor": "middle", style: `font-size:${tam}px` }, tTotal), s("text", { x: C, y: C + 18, class: "gx-centro-r", "text-anchor": "middle" }, centro));
    caixa.append(svg);
    const leg = h("ul", { class: "gx-rosca-leg" }, lista.map((f, k) => h("li", {}, h("i", { class: "gx-amostra", style: `--c:${f.outros ? "var(--gx-cinza)" : CORES[k % 3]}` }), h("span", { text: f.nome }), h("b", { text: pct(f.valor / total * 100) }), h("em", { text: formato(f.valor) }))));
    return comTabela(h("div", { class: "gx-rosca-grade" }, caixa, leg), ["Parte", "Valor", "% do total"], lista.map(f => [f.nome, formato(f.valor), pct(f.valor / total * 100)]));
  }

  // ---------------------------------------------------------------------------------------------
  // Mapa de calor em calendário (semanas × dia da semana): um tom só, mais forte = mais.
  function calendario({ dias, nome = "Valor", formato = num }) {
    if (!dias.length) return h("p", { class: "gx-vazio", text: "Sem dados no período." });
    const todos = dias;
    const desenhar = W => {
    // Tela estreita: mostra as semanas mais recentes que cabem (o ano inteiro continua na tabela).
    const mE = 30, mT = 18, gap = W < 700 ? 2 : 3, cabem = Math.max(8, Math.floor((W - mE) / (9 + gap)));
    let dias = todos;
    if (Math.ceil((todos.length + new Date(todos[0].data + "T12:00:00Z").getUTCDay()) / 7) > cabem) { dias = todos.slice(-(cabem - 1) * 7); const d0 = new Date(dias[0].data + "T12:00:00Z").getUTCDay(); dias = dias.slice((7 - d0) % 7); }
    const desloc = new Date(dias[0].data + "T12:00:00Z").getUTCDay(), semanas = Math.ceil((dias.length + desloc) / 7);
    const cel = Math.max(9, Math.min(22, Math.floor((W - mE) / semanas) - gap));
    const L = mE + semanas * (cel + gap), A = mT + 7 * (cel + gap) + 4;
    const valores = todos.map(d => Number(d.valor) || 0).filter(v => v > 0).sort((a, b) => a - b);
    const q = p => valores.length ? valores[Math.min(valores.length - 1, Math.floor(p * valores.length))] : 0;
    const limites = [q(0.2), q(0.4), q(0.6), q(0.8)];
    const nivel = v => v <= 0 ? 0 : 1 + limites.filter(l => v > l).length;
    const svg = s("svg", { viewBox: `0 0 ${L} ${A}`, class: "gx-svg gx-calendario", role: "img", "aria-label": `${nome} por dia, ${dias.length} dias` });
    ["D", "S", "T", "Q", "Q", "S", "S"].forEach((t, i) => { if (i % 2) svg.append(s("text", { x: mE - 6, y: mT + i * (cel + gap) + cel - 3, class: "gx-eixo", "text-anchor": "end" }, ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"][i])); });
    const caixa = h("div", { class: "gx gx-rolagem" }), dica = criarDica(caixa);
    let mesAnt = "", ultX = -99;
    dias.forEach((d, k) => {
      const pos = k + desloc, col = Math.floor(pos / 7), lin = pos % 7, xx = mE + col * (cel + gap), yy = mT + lin * (cel + gap);
      const mes = d.data.slice(0, 7);
      if (mes !== mesAnt) { mesAnt = mes; if (xx - ultX >= 26) { svg.append(s("text", { x: xx, y: mT - 6, class: "gx-eixo" }, ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"][Number(mes.slice(5)) - 1])); ultX = xx; } }
      const r = s("rect", { x: xx, y: yy, width: cel, height: cel, rx: 3, class: `gx-cal n${nivel(Number(d.valor) || 0)}`, tabindex: "-1" });
      const ver = () => dica.mostrar(((xx + cel / 2) / L) * 100, (yy / A) * (caixa.clientWidth * A / L), d.rotulo || d.data.split("-").reverse().join("/"), [{ nome, valor: formato(d.valor) }]);
      r.addEventListener("pointerenter", ver); r.addEventListener("pointerdown", ver); r.addEventListener("pointerleave", () => dica.esconder());
      svg.append(r);
    });
    caixa.append(svg);
    return caixa;
    };
    const escalaLeg = h("div", { class: "gx-escala" }, h("span", { text: "menos" }), [0, 1, 2, 3, 4, 5].map(i => h("i", { class: `gx-cal-leg n${i}` })), h("span", { text: "mais" }));
    return comTabela(h("div", {}, responsivo(desenhar), escalaLeg), ["Dia", nome], todos.map(d => [d.rotulo || d.data.split("-").reverse().join("/"), formato(d.valor)]));
  }

  // ---------------------------------------------------------------------------------------------
  // Velocímetro: um número contra uma escala com faixas (ruim / ok / bom), com rótulo e ícone (nunca só cor).
  function velocimetro({ valor, min = 0, max = 100, faixas = [], formato = pct, rotulo = "", referencia = null }) {
    const v = Math.max(min, Math.min(max, Number(valor) || 0)), C = 110, R = 86, esp = 16;
    const ang = t => Math.PI + ((t - min) / (max - min)) * Math.PI;
    const arco = (a0, a1, raio) => { const p0 = [C + raio * Math.cos(a0), C + raio * Math.sin(a0)], p1 = [C + raio * Math.cos(a1), C + raio * Math.sin(a1)]; return `M${p0[0]},${p0[1]}A${raio},${raio} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${p1[0]},${p1[1]}`; };
    const svg = s("svg", { viewBox: "0 0 220 140", class: "gx-svg gx-velocimetro", role: "img", "aria-label": `${rotulo}: ${formato(valor)}` });
    svg.append(s("path", { d: arco(Math.PI, 2 * Math.PI, R), class: "gx-vel-trilho", "stroke-width": esp }));
    let de = min;
    faixas.forEach(f => { svg.append(s("path", { d: arco(ang(de) + 0.01, ang(Math.min(max, f.ate)) - 0.01, R + esp / 2 + 5), class: `gx-vel-faixa ${f.tipo || ""}` })); de = f.ate; });
    svg.append(s("path", { d: arco(Math.PI, ang(v) || Math.PI + 0.001, R), class: "gx-vel-valor", "stroke-width": esp }));
    if (referencia != null) { const a = ang(Math.max(min, Math.min(max, referencia))); svg.append(s("line", { x1: C + (R - 12) * Math.cos(a), y1: C + (R - 12) * Math.sin(a), x2: C + (R + 12) * Math.cos(a), y2: C + (R + 12) * Math.sin(a), class: "gx-vel-ref" })); }
    svg.append(s("text", { x: C, y: C - 14, class: "gx-centro-v", "text-anchor": "middle" }, formato(valor)), s("text", { x: C, y: C + 4, class: "gx-centro-r", "text-anchor": "middle" }, rotulo));
    svg.append(s("text", { x: C - R, y: C + 22, class: "gx-eixo", "text-anchor": "middle" }, formato(min)), s("text", { x: C + R, y: C + 22, class: "gx-eixo", "text-anchor": "middle" }, formato(max)));
    const atual = faixas.find(f => v <= f.ate) || faixas[faixas.length - 1];
    return h("div", { class: "gx gx-vel-caixa" }, svg, atual ? h("p", { class: `gx-selo ${atual.tipo || ""}`, text: `${atual.tipo === "bom" ? "✓ " : atual.tipo === "ruim" ? "⚠ " : "• "}${atual.rotulo}` }) : null,
      referencia != null ? h("p", { class: "gx-nota", text: `Traço: ${typeof referencia === "number" ? formato(referencia) : referencia} (referência)` }) : null);
  }

  // ---------------------------------------------------------------------------------------------
  // Cascata: de onde veio a mudança entre o início e o fim (subidas em azul ▲, quedas em vermelho ▼).
  function cascata({ inicio, itens, fim, formato = num }) {
    let acc = inicio.valor; const barras = [{ ...inicio, de: 0, ate: inicio.valor, tipo: "total" }];
    for (const it of itens) { const de = acc; acc += it.valor; barras.push({ ...it, de, ate: acc, tipo: it.valor >= 0 ? "sobe" : "desce" }); }
    barras.push({ rotulo: fim || "Agora", curto: fim || "Agora", de: 0, ate: acc, valor: acc, tipo: "total" });
    const leg = legenda([{ nome: "▲ Subiu", cor: "var(--gx-sobe)", bloco: true }, { nome: "▼ Caiu", cor: "var(--gx-desce)", bloco: true }, { nome: "Total", cor: "var(--gx-total)", bloco: true }]);
    const desenhar = L => {
    const estreito = L < 560, A = estreito ? 240 : 270;
    const sc = escala(Math.min(0, ...barras.map(b => Math.min(b.de, b.ate))), Math.max(...barras.map(b => Math.max(b.de, b.ate))));
    const rotY = sc.marcas.map(formato), m = { e: Math.min(80, 12 + Math.max(...rotY.map(t => t.length)) * 6.6), d: 10, t: 16, b: 34 }, larg = L - m.e - m.d, alt = A - m.t - m.b;
    const y = v => m.t + alt - ((v - sc.ini) / (sc.fim - sc.ini)) * alt, slot = larg / barras.length, bw = Math.max(6, Math.min(44, slot * 0.62));
    const svg = s("svg", { viewBox: `0 0 ${L} ${A}`, class: "gx-svg", role: "img", "aria-label": `Cascata: de ${formato(inicio.valor)} para ${formato(acc)}` });
    sc.marcas.forEach((v, k) => svg.append(s("line", { x1: m.e, x2: L - m.d, y1: y(v), y2: y(v), class: v === 0 ? "gx-base" : "gx-grade" }), s("text", { x: m.e - 8, y: y(v) + 4, class: "gx-eixo", "text-anchor": "end" }, rotY[k])));
    const caixa = h("div", { class: "gx" }), dica = criarDica(caixa);
    const cada = Math.max(1, Math.ceil(barras.length / Math.max(4, Math.floor(larg / 54))));
    barras.forEach((b, i) => {
      const cx = m.e + slot * i + slot / 2, topo = y(Math.max(b.de, b.ate)), base = y(Math.min(b.de, b.ate));
      svg.append(s("rect", { x: cx - bw / 2, y: topo, width: bw, height: Math.max(1.5, base - topo), rx: 3, class: `gx-cascata ${b.tipo}` }));
      if (i < barras.length - 1) svg.append(s("line", { x1: cx + bw / 2, x2: cx + slot - bw / 2, y1: y(b.ate), y2: y(b.ate), class: "gx-conector" }));
      const ultimo = i === barras.length - 1, pertoDoFim = barras.length - 1 - i < Math.max(1, Math.ceil(cada / 2) + (cada > 1 ? 0 : 0)) && !ultimo && (barras.length - 1 - i) * slot < 52;
      if ((i % cada === 0 && !pertoDoFim) || ultimo) svg.append(s("text", { x: cx, y: A - 12, class: "gx-eixo" + (b.tipo === "total" ? " gx-forte" : ""), "text-anchor": "middle" }, b.curto || b.rotulo));
      const alvo = s("rect", { x: m.e + slot * i, y: m.t, width: slot, height: alt, class: "gx-alvo" });
      const ver = () => dica.mostrar((cx / L) * 100, (topo / A) * (caixa.clientWidth * A / L), b.rotulo, [{ valor: b.tipo === "total" ? formato(b.ate) : `${b.valor >= 0 ? "▲ +" : "▼ "}${formato(b.valor)}`, extra: b.tipo === "total" ? "" : `→ ${formato(b.ate)}` }]);
      alvo.addEventListener("pointerenter", ver); alvo.addEventListener("pointerdown", ver); alvo.addEventListener("pointerleave", () => dica.esconder());
      svg.append(alvo);
    });
    caixa.prepend(svg);
    return caixa;
    };
    return comTabela(h("div", {}, leg, responsivo(desenhar)), ["", "Mudança", "Acumulado"], barras.map(b => [b.rotulo, b.tipo === "total" ? "—" : `${b.valor >= 0 ? "+" : ""}${formato(b.valor)}`, formato(b.ate)]));
  }

  // ---------------------------------------------------------------------------------------------
  // Pareto: barras do maior para o menor + % acumulado; destaca os poucos itens que somam 80%.
  function pareto({ itens, formato = num, limite = 0.8 }) {
    const ord = [...itens].filter(x => x.valor > 0).sort((a, b) => b.valor - a.valor);
    const total = ord.reduce((t, x) => t + x.valor, 0) || 1, max = ord[0]?.valor || 1;
    let acc = 0, corte = -1;
    const linhas = ord.map((x, i) => { acc += x.valor; const ac = acc / total; if (corte < 0 && ac >= limite) corte = i; return { ...x, ac }; });
    const lista = h("div", { class: "gx-pareto", role: "list" }, linhas.map((x, i) => h("div", { class: "gx-pareto-linha" + (i <= corte ? " vital" : ""), role: "listitem" },
      h("span", { class: "gx-pareto-pos", text: `${i + 1}º` }), h("span", { class: "gx-pareto-nome", text: x.rotulo }),
      h("div", { class: "gx-pareto-trilho" }, h("i", { style: `width:${Math.max(1.5, (x.valor / max) * 100)}%` })),
      h("b", { text: formato(x.valor) }), h("em", { text: pct(x.ac * 100) }))));
    const resumo = corte >= 0 ? h("p", { class: "gx-destaque", text: `${corte + 1} de ${linhas.length} itens somam ${pct(linhas[corte].ac * 100)} do total — são esses que mais importam.` }) : null;
    return comTabela(h("div", {}, resumo, h("div", { class: "gx-pareto-cab" }, h("span", { text: "" }), h("span", { text: "Item" }), h("span", { text: "" }), h("span", { text: "Valor" }), h("span", { text: "Acumulado" })), lista),
      ["Posição", "Item", "Valor", "% acumulado"], linhas.map((x, i) => [`${i + 1}º`, x.rotulo, formato(x.valor), pct(x.ac * 100)]));
  }

  // ---------------------------------------------------------------------------------------------
  // Bolhas: comparar empresas em duas medidas (x e y) com o tamanho como terceira; "você" em destaque.
  function bolhas({ pontos, eixoX, eixoY, tamanho = "", formatoX = num, formatoY = num, formatoR = num, logX = false }) {
    const leg = legenda([{ nome: "Você", cor: CORES[1], bloco: true, redondo: true }, { nome: "Concorrentes", cor: CORES[0], bloco: true, redondo: true }]);
    const desenhar = L => {
    const A = L < 560 ? 280 : 340;
    const xs = pontos.map(p => logX ? Math.log10(Math.max(1, p.x)) : p.x), ys = pontos.map(p => p.y);
    const scX = escala(logX ? 0 : Math.min(0, ...xs), Math.max(...xs, 1)), scY = escala(Math.max(0, Math.min(...ys) - 0.3), Math.min(5, Math.max(...ys) + 0.1), 4);
    const rotY = scY.marcas.map(formatoY), m = { e: Math.min(70, 16 + Math.max(...rotY.map(t => t.length)) * 6.6), d: 18, t: 16, b: 40 }, larg = L - m.e - m.d, alt = A - m.t - m.b;
    const x = v => m.e + ((v - scX.ini) / (scX.fim - scX.ini)) * larg, y = v => m.t + alt - ((v - scY.ini) / (scY.fim - scY.ini)) * alt;
    const rmax = Math.max(1, ...pontos.map(p => p.r || 0)), raio = r => 5 + Math.sqrt((r || 0) / rmax) * 16;
    const svg = s("svg", { viewBox: `0 0 ${L} ${A}`, class: "gx-svg", role: "img", "aria-label": `${eixoY} × ${eixoX}: ${pontos.length} empresas` });
    scY.marcas.forEach((v, k) => svg.append(s("line", { x1: m.e, x2: L - m.d, y1: y(v), y2: y(v), class: "gx-grade" }), s("text", { x: m.e - 8, y: y(v) + 4, class: "gx-eixo", "text-anchor": "end" }, rotY[k])));
    scX.marcas.forEach(v => svg.append(s("text", { x: x(v), y: m.t + alt + 16, class: "gx-eixo", "text-anchor": "middle" }, logX ? formatoX(Math.pow(10, v)) : formatoX(v))));
    svg.append(s("text", { x: m.e + larg / 2, y: A - 4, class: "gx-eixo gx-forte", "text-anchor": "middle" }, eixoX + (logX ? " (escala log)" : "")));
    const caixa = h("div", { class: "gx" }), dica = criarDica(caixa);
    [...pontos].sort((a, b) => (b.r || 0) - (a.r || 0)).forEach(p => {
      const cx = x(logX ? Math.log10(Math.max(1, p.x)) : p.x), cy = y(p.y), cor = p.destaque ? CORES[1] : CORES[0];
      const c = s("circle", { cx, cy, r: raio(p.r), class: "gx-bolha" + (p.destaque ? " destaque" : ""), style: `fill:${cor}` });
      const ver = () => dica.mostrar((cx / L) * 100, ((cy - raio(p.r)) / A) * (caixa.clientWidth * A / L), p.nome + (p.destaque ? " (você)" : ""), [{ nome: eixoY, valor: formatoY(p.y) }, { nome: eixoX, valor: formatoX(p.x) }, ...(tamanho ? [{ nome: tamanho, valor: formatoR(p.r) }] : [])]);
      c.addEventListener("pointerenter", ver); c.addEventListener("pointerdown", ver); c.addEventListener("pointerleave", () => dica.esconder());
      svg.append(c);
      if (p.destaque) svg.append(s("text", { x: cx, y: cy - raio(p.r) - 6, class: "gx-eixo gx-forte", "text-anchor": "middle" }, "você"));
    });
    caixa.prepend(svg);
    return caixa;
    };
    return comTabela(h("div", {}, leg, h("p", { class: "gx-nota", text: `Altura: ${eixoY}. Para a direita: ${eixoX}.${tamanho ? ` Tamanho da bolha: ${tamanho}.` : ""}` }), responsivo(desenhar)),
      ["Empresa", eixoY, eixoX, ...(tamanho ? [tamanho] : [])], pontos.map(p => [p.nome + (p.destaque ? " (você)" : ""), formatoY(p.y), formatoX(p.x), ...(tamanho ? [formatoR(p.r)] : [])]));
  }

  // ---------------------------------------------------------------------------------------------
  // Funil: etapas com a largura proporcional à primeira e a passagem (%) de uma etapa para a outra.
  function funil({ etapas, formato = num }) {
    const topo = etapas[0]?.valor || 1;
    return comTabela(h("div", { class: "gx-funil" }, etapas.map((e, i) => {
      const frac = e.valor / topo, passou = i ? (etapas[i - 1].valor ? e.valor / etapas[i - 1].valor : 0) : null;
      return h("div", { class: "gx-funil-etapa" }, h("div", { class: "gx-funil-barra", style: `width:${Math.max(6, frac * 100)}%;--o:${1 - i * 0.12}` }, h("span", { text: e.rotulo }), h("b", { text: formato(e.valor) })),
        passou !== null ? h("small", { class: "gx-funil-passa", text: `${pct(passou * 100)} da etapa anterior · ${pct(frac * 100)} do total` }) : null);
    })), ["Etapa", "Quantidade", "% do total"], etapas.map(e => [e.rotulo, formato(e.valor), pct((e.valor / topo) * 100)]));
  }

  // ---------------------------------------------------------------------------------------------
  // Colunas (uma série, eixo a partir do zero; valores negativos descem abaixo da linha de base).
  // itens: [{ rotulo, curto, valor, extra, destaque }]
  function colunas({ itens, nome = "", formato = num, altura = 230 }) {
    const desenhar = L => {
      const A = L < 420 ? 200 : altura, vals = itens.map(x => Number(x.valor) || 0);
      const sc = escala(Math.min(0, ...vals), Math.max(1, ...vals), 4, vals.every(Number.isInteger));
      const rotY = sc.marcas.map(formato), m = { e: Math.min(80, 14 + Math.max(...rotY.map(t => t.length)) * 6.6), d: 8, t: 14, b: 28 }, larg = L - m.e - m.d, alt = A - m.t - m.b;
      const y = v => m.t + alt - ((v - sc.ini) / (sc.fim - sc.ini)) * alt, slot = larg / Math.max(1, itens.length), bw = Math.max(4, Math.min(40, slot * 0.62));
      const svg = s("svg", { viewBox: `0 0 ${L} ${A}`, class: "gx-svg", role: "img", "aria-label": `${nome}: ${itens.length} colunas` });
      sc.marcas.forEach((v, k) => svg.append(s("line", { x1: m.e, x2: L - m.d, y1: y(v), y2: y(v), class: v === 0 ? "gx-base" : "gx-grade" }), s("text", { x: m.e - 8, y: y(v) + 4, class: "gx-eixo", "text-anchor": "end" }, rotY[k])));
      const caixa = h("div", { class: "gx" }), dica = criarDica(caixa);
      const cada = Math.max(1, Math.ceil(itens.length / Math.max(3, Math.floor(larg / 52))));
      itens.forEach((x, i) => {
        const v = Number(x.valor) || 0, cx = m.e + slot * i + slot / 2, topo = y(Math.max(0, v)), base = y(Math.min(0, v));
        svg.append(s("rect", { x: cx - bw / 2, y: topo, width: bw, height: Math.max(v ? 1.5 : 0, base - topo), rx: Math.min(4, bw / 3), class: "gx-coluna" + (x.destaque ? " destaque" : "") + (v < 0 ? " negativa" : "") }));
        const ultimo = i === itens.length - 1, colide = !ultimo && (itens.length - 1 - i) * slot < 48;
        if ((i % cada === 0 && !colide) || ultimo) svg.append(s("text", { x: cx, y: A - 9, class: "gx-eixo", "text-anchor": "middle" }, x.curto || x.rotulo));
        const alvo = s("rect", { x: m.e + slot * i, y: m.t, width: slot, height: alt, class: "gx-alvo" });
        const ver = () => dica.mostrar((cx / L) * 100, (topo / A) * (caixa.clientWidth * A / L), x.rotulo, [{ nome, valor: formato(v), extra: x.extra || "" }]);
        alvo.addEventListener("pointerenter", ver); alvo.addEventListener("pointerdown", ver); alvo.addEventListener("pointerleave", () => dica.esconder());
        svg.append(alvo);
      });
      caixa.prepend(svg);
      return caixa;
    };
    return comTabela(responsivo(desenhar), ["", nome || "Valor"], itens.map(x => [x.rotulo, formato(x.valor) + (x.extra ? ` (${x.extra})` : "")]));
  }

  // Tendência linear (mínimos quadrados) para projetar N pontos à frente; devolve também a inclinação.
  function tendencia(valores, adiante = 3) {
    const n = valores.length; if (n < 3) return { projecao: [], inclinacao: 0 };
    const mx = (n - 1) / 2, my = valores.reduce((t, v) => t + v, 0) / n;
    let num0 = 0, den = 0; valores.forEach((v, i) => { num0 += (i - mx) * (v - my); den += (i - mx) ** 2; });
    const a = den ? num0 / den : 0, b = my - a * mx;
    return { inclinacao: a, projecao: Array.from({ length: adiante }, (_, k) => Math.max(0, Math.round(a * (n + k) + b))) };
  }

  // Valor compacto para eixos e centros ("R$ 6 mil", "R$ 1,2 mi"): o valor exato fica na dica e na tabela.
  function compacto(moeda = "BRL") {
    return v => new Intl.NumberFormat(LOCALE(), { style: "currency", currency: moeda, notation: "compact", maximumFractionDigits: Math.abs(v) >= 1000 ? 1 : 0 }).format(Number(v) || 0);
  }
  window.DeniaGraficos = { compacto, responsivo, colunas, series, rosca, calendario, velocimetro, cascata, pareto, bolhas, funil, tendencia, tabela, comTabela, escala };
})();
