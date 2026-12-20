// Afinador de altura da voz da DENIA (AudioWorklet).
// Linha de atraso com duas leituras cruzadas (Hann): muda a altura sem mudar a duração.
class AfinadorDenia extends AudioWorkletProcessor {
  static get parameterDescriptors() { return [{ name: "razao", defaultValue: 1, minValue: 0.5, maxValue: 2, automationRate: "k-rate" }]; }
  constructor() {
    super();
    this.N = 16384; this.mask = this.N - 1;
    this.buf = new Float32Array(this.N);
    this.janela = Math.max(256, Math.round(sampleRate * 0.045));
    this.w = 0; this.fase = 0;
  }
  ler(d) {
    const pos = this.w - d, i = Math.floor(pos), f = pos - i;
    const a = this.buf[i & this.mask], b = this.buf[(i + 1) & this.mask];
    return a + (b - a) * f;
  }
  process(inputs, outputs, params) {
    const ent = inputs[0] || [], sai = outputs[0] || [];
    if (!sai.length) return true;
    const n = sai[0].length, r = params.razao[0], W = this.janela, canais = ent.length;
    for (let i = 0; i < n; i++) {
      let x = 0;
      for (let c = 0; c < canais; c++) x += ent[c][i];
      if (canais > 1) x /= canais;
      this.buf[this.w] = x;
      let y = x;
      if (Math.abs(r - 1) > 0.001) {
        this.fase += 1 - r;
        if (this.fase < 0) this.fase += W; else if (this.fase >= W) this.fase -= W;
        const d1 = this.fase, d2 = (this.fase + W / 2) % W;
        const g1 = Math.sin(Math.PI * d1 / W) ** 2; // janelas de Hann: g1 + g2 = 1 (sem estourar o volume)
        y = g1 * this.ler(d1 + 1) + (1 - g1) * this.ler(d2 + 1);
      }
      for (let c = 0; c < sai.length; c++) sai[c][i] = y;
      this.w = (this.w + 1) & this.mask;
    }
    return true;
  }
}
registerProcessor("afinador-denia", AfinadorDenia);
