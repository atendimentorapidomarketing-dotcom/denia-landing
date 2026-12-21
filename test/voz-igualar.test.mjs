import test from "node:test";
import assert from "node:assert/strict";
import { alturaDaVoz, escolherVozParecida, VOZ_DO_VIDEO } from "../src/voz.js";

const tom = (f, sr = 24000) => { const a = new Int16Array(sr); for (let i = 0; i < sr; i++) a[i] = 8000 * (Math.sin(2 * Math.PI * f * i / sr) + 0.5 * Math.sin(4 * Math.PI * f * i / sr) + 0.3 * Math.sin(6 * Math.PI * f * i / sr)); return a; };

test("Voz parecida com a do vídeo: mede a altura sem errar a oitava", () => {
  for (const f of [120, 193, 250]) assert.ok(Math.abs(alturaDaVoz(tom(f)).mediana - f) < 4, `mediu ${f} Hz`);
  assert.equal(alturaDaVoz(new Int16Array(24000)), null, "silêncio não tem altura");
});

test("Voz parecida com a do vídeo: escolhe a voz mais próxima e corrige a altura no afinador", () => {
  const r = escolherVozParecida({ aguda: { mediana: 260, p10: 210, p90: 330 }, perto: { mediana: 205, p10: 160, p90: 290 }, grave: { mediana: 150, p10: 120, p90: 190 }, falhou: null });
  assert.equal(r.voz, "perto");
  assert.equal(r.tom, -1, "205 Hz → 193 Hz é cerca de 1 semitom abaixo");
  assert.equal(escolherVozParecida({ x: { mediana: 400, p10: 350, p90: 450 } }).tom, -4, "a correção tem limite para não distorcer");
  assert.equal(escolherVozParecida({ a: null }), null);
  assert.equal(VOZ_DO_VIDEO.mediana, 193);
});
