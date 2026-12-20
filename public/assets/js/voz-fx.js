// Afinador da voz da DENIA: altura, timbre (corpo/presença/brilho), ambiente, volume e velocidade.
// Tudo no navegador (Web Audio), sem custo extra. Se algo falhar, a voz toca normal (nunca fica muda).
(function () {
  "use strict";
  const NEUTRO = { tom: 0, velocidade: 1, corpo: 0, presenca: 0, brilho: 0, ambiente: 0, volume: 1 };
  let ajuste = { ...NEUTRO };
  let ctx = null, cadeia = null, worklet = null, impulso = null;
  const ouvintes = new Set();

  const neutroSemVelocidade = a => !a.tom && !a.corpo && !a.presenca && !a.brilho && !a.ambiente && a.volume === 1;
  function normalizar(a) {
    const lim = { tom: [-6, 6], velocidade: [0.75, 1.4], corpo: [-8, 8], presenca: [-8, 8], brilho: [-8, 8], ambiente: [0, 0.5], volume: [0.5, 1.5] };
    const o = {};
    for (const k of Object.keys(NEUTRO)) { const v = Number(a && a[k]); o[k] = Number.isFinite(v) ? Math.min(lim[k][1], Math.max(lim[k][0], v)) : NEUTRO[k]; }
    return o;
  }
  function contexto() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { ctx = new AC({ latencyHint: "interactive" }); } catch { ctx = null; }
    return ctx;
  }
  async function carregarWorklet(c) {
    if (worklet) return worklet;
    worklet = (async () => {
      if (!c.audioWorklet) return false;
      try { await c.audioWorklet.addModule("/assets/js/voz-afinador-worklet.js"); return true; } catch { return false; }
    })();
    return worklet;
  }
  // Sala sintética (ruído com decaimento exponencial, estéreo) para o "ambiente".
  function sala(c) {
    if (impulso && impulso.sampleRate === c.sampleRate) return impulso;
    const dur = 1.4, n = Math.round(c.sampleRate * dur);
    impulso = c.createBuffer(2, n, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = impulso.getChannelData(ch);
      for (let i = 0; i < n; i++) { const t = i / n; d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 3.2) * (i < 40 ? i / 40 : 1); }
    }
    return impulso;
  }
  async function montarCadeia() {
    const c = contexto();
    if (!c) return null;
    if (cadeia) return cadeia;
    const temWorklet = await carregarWorklet(c);
    const entrada = c.createGain();
    let altura = null;
    if (temWorklet) { try { altura = new AudioWorkletNode(c, "afinador-denia", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] }); } catch { altura = null; } }
    const corpo = c.createBiquadFilter(); corpo.type = "lowshelf"; corpo.frequency.value = 250;
    const presenca = c.createBiquadFilter(); presenca.type = "peaking"; presenca.frequency.value = 3000; presenca.Q.value = 0.9;
    const brilho = c.createBiquadFilter(); brilho.type = "highshelf"; brilho.frequency.value = 6000;
    const seco = c.createGain(), molhado = c.createGain(), reverb = c.createConvolver();
    reverb.buffer = sala(c);
    const volume = c.createGain();
    const limitador = c.createDynamicsCompressor();
    limitador.threshold.value = -4; limitador.knee.value = 6; limitador.ratio.value = 12; limitador.attack.value = 0.003; limitador.release.value = 0.15;
    const analisador = c.createAnalyser(); analisador.fftSize = 1024; analisador.smoothingTimeConstant = 0.78;
    if (altura) { entrada.connect(altura); altura.connect(corpo); } else entrada.connect(corpo);
    corpo.connect(presenca); presenca.connect(brilho);
    brilho.connect(seco); brilho.connect(reverb); reverb.connect(molhado);
    seco.connect(volume); molhado.connect(volume);
    volume.connect(limitador); limitador.connect(analisador);
    cadeia = { c, entrada, altura, corpo, presenca, brilho, seco, molhado, volume, analisador, saida: analisador, destinos: new Set() };
    aplicar();
    return cadeia;
  }
  function aplicar() {
    if (!cadeia) return;
    const t = cadeia.c.currentTime, liso = (p, v) => { try { p.setTargetAtTime(v, t, 0.03); } catch { p.value = v; } };
    if (cadeia.altura) liso(cadeia.altura.parameters.get("razao"), Math.pow(2, ajuste.tom / 12));
    liso(cadeia.corpo.gain, ajuste.corpo); liso(cadeia.presenca.gain, ajuste.presenca); liso(cadeia.brilho.gain, ajuste.brilho);
    liso(cadeia.seco.gain, 1 - ajuste.ambiente * 0.6); liso(cadeia.molhado.gain, ajuste.ambiente * 1.4);
    liso(cadeia.volume.gain, ajuste.volume);
  }
  function ligarSaida(destino) {
    if (cadeia.destinos.has(destino)) return;
    cadeia.saida.connect(destino); cadeia.destinos.add(destino);
  }

  // Toca um <audio> (fala gravada) passando pelo afinador. Devolve true se o afinador está ativo nele.
  async function prepararElemento(audio, op) {
    try { audio.preservesPitch = true; audio.mozPreservesPitch = true; audio.webkitPreservesPitch = true; } catch { /* navegador antigo */ }
    audio.playbackRate = ajuste.velocidade;
    audio.defaultPlaybackRate = ajuste.velocidade;
    if (neutroSemVelocidade(ajuste) && !(op && op.forcar)) return false;
    try {
      const k = await montarCadeia();
      if (!k) return false;
      if (k.c.state === "suspended") await k.c.resume().catch(() => { });
      if (k.c.state !== "running") return false;
      const fonte = k.c.createMediaElementSource(audio);
      fonte.connect(k.entrada);
      ligarSaida(k.c.destination);
      audio.addEventListener("ended", () => { try { fonte.disconnect(); } catch { /* ok */ } }, { once: true });
      return true;
    } catch { return false; }
  }

  // Liga o afinador na voz ao vivo (WebRTC). O elemento original fica mudo (o Chrome exige que ele toque para o
  // fluxo ter som) e a voz afinada volta por uma conexão local, para o cancelamento de eco continuar funcionando.
  async function laco(fluxo) {
    const a = new RTCPeerConnection(), b = new RTCPeerConnection();
    a.onicecandidate = e => { if (e.candidate) b.addIceCandidate(e.candidate).catch(() => { }); };
    b.onicecandidate = e => { if (e.candidate) a.addIceCandidate(e.candidate).catch(() => { }); };
    const chegou = new Promise(ok => { b.ontrack = e => ok(e.streams[0] || new MediaStream([e.track])); });
    fluxo.getTracks().forEach(t => a.addTrack(t, fluxo));
    const of = await a.createOffer(); await a.setLocalDescription(of); await b.setRemoteDescription(of);
    const an = await b.createAnswer(); await b.setLocalDescription(an); await a.setRemoteDescription(an);
    const fluxoFinal = await Promise.race([chegou, new Promise((_, nao) => setTimeout(() => nao(new Error("laço")), 4000))]);
    return { fluxo: fluxoFinal, fechar() { try { a.close(); b.close(); } catch { /* ok */ } } };
  }
  async function ligarAoVivo(audio, fluxo) {
    audio.muted = false;
    if (neutroSemVelocidade(ajuste)) return null;
    let fonte = null, dest = null, l = null, saida = null;
    try {
      const k = await montarCadeia();
      if (!k) return null;
      if (k.c.state === "suspended") await k.c.resume().catch(() => { });
      if (k.c.state !== "running") return null;
      fonte = k.c.createMediaStreamSource(fluxo);
      dest = k.c.createMediaStreamDestination();
      fonte.connect(k.entrada); ligarSaida(dest);
      try { l = await laco(dest.stream); } catch { l = null; }
      saida = new Audio(); saida.autoplay = true; saida.srcObject = l ? l.fluxo : dest.stream;
      await saida.play().catch(() => { });
      audio.muted = true;
      return { parar() { try { fonte.disconnect(); } catch { /* ok */ } try { k.saida.disconnect(dest); k.destinos.delete(dest); } catch { /* ok */ } if (l) l.fechar(); saida.srcObject = null; audio.muted = false; } };
    } catch {
      try { if (fonte) fonte.disconnect(); } catch { /* ok */ }
      if (l) l.fechar();
      audio.muted = false;
      return null;
    }
  }

  window.DeniaVoz = {
    NEUTRO,
    normalizar,
    obter: () => ({ ...ajuste }),
    definir(a) { ajuste = normalizar({ ...ajuste, ...a }); aplicar(); ouvintes.forEach(f => { try { f(ajuste); } catch { /* ok */ } }); },
    aoMudar(f) { ouvintes.add(f); return () => ouvintes.delete(f); },
    prepararElemento,
    ligarAoVivo,
    async analisador() { const k = await montarCadeia(); return k ? k.analisador : null; },
    suportado: () => Boolean(window.AudioContext || window.webkitAudioContext)
  };
})();
