// Afinador da voz da DENIA: a altura muda de verdade (frequência medida) sem estourar o volume.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

function carregar() {
  const ambiente = { sampleRate: 48000, AudioWorkletProcessor: class { }, Classe: null };
  const codigo = fs.readFileSync(new URL("../public/assets/js/voz-afinador-worklet.js", import.meta.url), "utf8");
  new Function("sampleRate", "AudioWorkletProcessor", "registerProcessor", codigo)(ambiente.sampleRate, ambiente.AudioWorkletProcessor, (_n, c) => { ambiente.Classe = c; });
  return ambiente;
}
function frequencia(s, sr) {
  // autocorrelação: escolhe o menor atraso perto do máximo (evita erro de oitava)
  const cs = [];
  for (let L = 40; L < 700; L++) { let c = 0; for (let i = 0; i < 6000; i++) c += s[i] * s[i + L]; cs[L] = c; }
  const max = Math.max(...cs.filter(Number.isFinite));
  for (let L = 41; L < 699; L++) if (cs[L] >= 0.97 * max && cs[L] >= cs[L - 1] && cs[L] >= cs[L + 1]) return sr / L;
  return 0;
}
test("Afinador da voz: altura em semitons muda a frequência real e o volume nunca passa de 100%", () => {
  const { Classe, sampleRate } = carregar();
  assert.ok(Classe, "processador registrado");
  for (const st of [-6, -3, 0, 2, 5]) {
    const p = new Classe(), r = 2 ** (st / 12), base = 220, total = 36096, saida = new Float32Array(total);
    const ent = new Float32Array(128), out = new Float32Array(128);
    for (let b = 0; b < total / 128; b++) {
      for (let i = 0; i < 128; i++) ent[i] = Math.sin(2 * Math.PI * base * (b * 128 + i) / sampleRate);
      p.process([[ent]], [[out]], { razao: [r] });
      saida.set(out, b * 128);
    }
    const s = saida.subarray(18000);
    const f = frequencia(s, sampleRate);
    assert.ok(Math.abs(f / (base * r) - 1) < 0.02, `${st} st: esperado ${(base * r).toFixed(1)} Hz, medido ${f.toFixed(1)} Hz`);
    assert.ok(s.every(v => Math.abs(v) <= 1.0001), `${st} st: sem estourar`);
  }
});
test("Afinador da voz: a página carrega o afinador antes do app e o worklet é arquivo do próprio site (CSP)", () => {
  const html = fs.readFileSync(new URL("../public/app.html", import.meta.url), "utf8");
  assert.ok(html.indexOf("/assets/js/voz-fx.js") > 0 && html.indexOf("/assets/js/voz-fx.js") < html.indexOf("/assets/js/app.js"));
  const fx = fs.readFileSync(new URL("../public/assets/js/voz-fx.js", import.meta.url), "utf8");
  assert.match(fx, /addModule\("\/assets\/js\/voz-afinador-worklet\.js"\)/);
  assert.doesNotMatch(fx, /createObjectURL/, "blob: é bloqueado pela CSP");
});
