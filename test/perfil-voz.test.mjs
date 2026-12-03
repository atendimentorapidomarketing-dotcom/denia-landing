// DENIA muda o perfil do Google pela voz/texto: mostra o que vai mudar e só aplica com confirmação.
import test from "node:test";
import assert from "node:assert/strict";
import { limparMudancaPerfil, perfilGooglePorVoz } from "../src/marketing.js";

const txt = (v, n) => String(v ?? "").trim().slice(0, n);
function contextoFalso() {
  const enviados = [];
  const perfil = {
    titulo: "Marcenaria Boa", categoria: "Marceneiro", categoria_id: "categories/gcid:carpenter",
    categorias_extras: [{ id: "categories/gcid:furniture_store", nome: "Loja de móveis" }],
    descricao: "Móveis sob medida.", telefone: "(21) 99999-0000", site: "", feriados: [],
    horarios: [{ openDay: "MONDAY", openTime: { hours: 8 }, closeDay: "MONDAY", closeTime: { hours: 18 } }, { openDay: "SATURDAY", openTime: { hours: 8 }, closeDay: "SATURDAY", closeTime: { hours: 17 } }],
    servicos: [{ nome: "Armário planejado", descricao: "", livre: true }]
  };
  const cats = { "cozinha planejada": [{ id: "categories/gcid:kitchen_remodeler", nome: "Reforma de cozinhas" }], "marcenaria": [{ id: "categories/gcid:cabinet_maker", nome: "Marcenaria" }] };
  return { enviados, mk: async (metodo, caminho, corpo) => {
    if (metodo === "GET" && caminho.startsWith("google/perfil")) return { status: 200, dados: { conectada: true, perfil } };
    if (metodo === "GET" && caminho.startsWith("google/categorias")) { const b = decodeURIComponent(caminho.split("busca=")[1]).toLowerCase(); return { status: 200, dados: { categorias: cats[b] || [] } }; }
    if (metodo === "POST" && caminho === "google/perfil") { enviados.push(corpo); return { status: 200, dados: { ok: true } }; }
    throw new Error("rota inesperada " + caminho);
  } };
}

test("perfil por voz: sem confirmação só descreve; com confirmação aplica só o pedido", async () => {
  const marca = { id: 7, nome: "Marcenaria Boa" };
  const pedido = { tipo: "google_perfil_mudar", adicionar_categorias: ["Cozinha planejada", "Inexistente"], remover_categorias: ["loja de móveis"], horarios: [{ dia: "sábado", abre: "8:00", fecha: "12:00" }, { dia: "domingo", fechado: true }], servicos_adicionar: ["Painel de TV"] };
  const c = contextoFalso();
  const previa = await perfilGooglePorVoz({ ...limparMudancaPerfil(pedido, txt), tipo: "google_perfil_mudar" }, marca, c);
  assert.equal(previa.precisa_confirmar, true);
  assert.equal(c.enviados.length, 0, "nada vai para o Google sem confirmar");
  assert.match(previa.resumo, /acrescentar a categoria Reforma de cozinhas/);
  assert.match(previa.resumo, /tirar a categoria Loja de móveis/);
  assert.match(previa.resumo, /não achei "Inexistente"/);
  assert.match(previa.resumo, /sábado 08:00–12:00; domingo fechado/);

  const feito = await perfilGooglePorVoz({ ...limparMudancaPerfil({ ...pedido, confirmado: true }, txt), tipo: "google_perfil_mudar" }, marca, c);
  assert.equal(feito.ok, true);
  const e = c.enviados[0];
  assert.equal(e.categoria_principal, "categories/gcid:carpenter", "a principal continua");
  assert.deepEqual(e.categorias_extras, ["categories/gcid:kitchen_remodeler"]);
  assert.deepEqual(e.horarios, [{ dia: "MONDAY", abre: "08:00", fecha: "18:00" }, { dia: "SATURDAY", abre: "08:00", fecha: "12:00" }], "segunda fica; sábado muda; domingo fechado");
  assert.deepEqual(e.servicos.map(x => x.nome), ["Armário planejado", "Painel de TV"]);
  assert.equal(e.descricao, undefined, "o que não foi pedido não é mexido");
});

test("perfil por voz: troca a categoria principal e não duplica", async () => {
  const c = contextoFalso();
  const r = await perfilGooglePorVoz({ ...limparMudancaPerfil({ categoria_principal: "Marcenaria", confirmado: true }, txt), tipo: "google_perfil_mudar" }, { id: 7, nome: "M" }, c);
  assert.equal(r.ok, true);
  assert.equal(c.enviados[0].categoria_principal, "categories/gcid:cabinet_maker");
  assert.deepEqual(c.enviados[0].categorias_extras, ["categories/gcid:furniture_store"]);
  const nada = await perfilGooglePorVoz({ ...limparMudancaPerfil({ telefone: "(21) 99999-0000" }, txt), tipo: "google_perfil_mudar" }, { id: 7, nome: "M" }, contextoFalso());
  assert.match(nada.resumo, /Nada para mudar/);
});
