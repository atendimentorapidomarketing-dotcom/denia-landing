// Tradução automática da interface: só textos do catálogo, marcadores e HTML preservados, inglês primeiro.
import test from "node:test";
import assert from "node:assert/strict";
import { BancoD1 } from "../servidor/banco.mjs";
import FONTE from "../src/i18n-fonte.js";
import { traduzirPendentes, traducoesDoIdioma, progressoDaTraducao, traducaoValida } from "../src/traducao.js";

test("Tradução: valida marcadores {0} e HTML antes de aceitar", () => {
  assert.ok(traducaoValida("p", "Olá, {0}! Você tem {1} avisos", "Hi, {0}! You have {1} alerts"));
  assert.ok(!traducaoValida("p", "Olá, {0}!", "Hi!"), "perdeu o marcador");
  assert.ok(traducaoValida("h", 'Leia os <a href="/termos">termos</a>.', 'Read the <a href="/termos">terms</a>.'));
  assert.ok(!traducaoValida("h", 'Leia os <a href="/termos">termos</a>.', 'Read the <a href="https://x.y">terms</a>.'), "trocou o link");
  assert.ok(!traducaoValida("t", "Salvar", "<img src=x onerror=alert(1)>Save"), "não aceita HTML em texto puro");
  assert.ok(!traducaoValida("t", "Salvar", ""));
});

test("Tradução: a IA completa o que falta, guarda no banco e serve por idioma", async () => {
  const env = { DB: new BancoD1(":memory:"), OPENAI_API_KEY: "sk-teste" };
  const pedidos = [];
  const openai = async (_env, caminho, corpo) => {
    assert.equal(caminho, "responses");
    pedidos.push(corpo);
    const entrada = JSON.parse(corpo.input[0].content[0].text.split("\n").slice(1).join("\n"));
    const saida = {};
    for (const [k, v] of Object.entries(entrada)) saida[k] = k === "2" ? "quebrado" + (v.includes("{0}") ? "" : " {9}") : "[EN] " + v;
    return { output_text: JSON.stringify(saida) };
  };
  const r = await traduzirPendentes(env, { openai, lotes: 2 });
  assert.equal(pedidos.length, 2);
  assert.match(pedidos[0].instructions, /English/, "inglês primeiro");
  assert.equal(r.traduzidos, 98, "o texto com marcador errado não entra");
  const en = await traducoesDoIdioma(env, "en");
  const primeiro = FONTE.itens[FONTE.faltam.en[0]];
  assert.equal(en[primeiro[0]][primeiro[1]], "[EN] " + primeiro[2]);
  assert.equal(Object.keys(en.t).length + Object.keys(en.h).length + Object.keys(en.p).length, 98);
  assert.equal(await traducoesDoIdioma(env, "xx"), null, "idioma fora da lista");
  // Na rodada seguinte não repete o que já foi traduzido.
  await traduzirPendentes(env, { openai, lotes: 1 });
  const segunda = JSON.parse(pedidos[2].input[0].content[0].text.split("\n").slice(1).join("\n"));
  assert.ok(!Object.values(segunda).includes(primeiro[2]));
  const prog = await progressoDaTraducao(env);
  assert.equal(prog.en.traduzidos, 147);
  assert.equal(prog.en.faltavam, FONTE.faltam.en.length);
});

test("Tradução: sem chave da OpenAI não faz nada", async () => {
  const env = { DB: new BancoD1(":memory:") };
  const r = await traduzirPendentes(env, { openai: async () => { throw new Error("não deveria chamar"); } });
  assert.equal(r.motivo, "sem_openai");
});

test("Tradução: o catálogo do servidor está em dia com os textos da interface", async () => {
  const { execFileSync } = await import("node:child_process");
  const saida = execFileSync(process.execPath, ["scripts/i18n.mjs", "verificar"], { encoding: "utf8" });
  assert.doesNotMatch(saida, /desatualizado/, "rode: node scripts/i18n.mjs extrair");
});
