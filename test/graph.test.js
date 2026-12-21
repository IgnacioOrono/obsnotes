import test from "node:test";
import assert from "node:assert/strict";
import { rememberNote, brainGraph, createSimulation, groupOf } from "../public/graph.js";

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const open = (memory, slug, links = []) => rememberNote(memory, { slug, title: slug, links });

test("cada nota abierta es un nodo, aunque todavía no tenga uniones", () => {
  let m = open({}, "F/A", ["F/B", null, "F/A", "F/B"]);
  assert.deepEqual(m["F/A"].links, ["F/B"]); // sin enlaces rotos, a sí misma ni repetidos
  assert.deepEqual(brainGraph(m), { nodes: [{ slug: "F/A", title: "F/A" }], links: [] });
  m = open(m, "G/C");
  assert.equal(brainGraph(m).nodes.length, 2);
  assert.equal(brainGraph(m).links.length, 0);
});

test("la unión aparece cuando se abre la nota referenciada, en cualquier dirección", () => {
  let m = open({}, "F/A", ["F/B"]); // A enlaza a B, pero B no se abrió
  assert.equal(brainGraph(m).links.length, 0);
  m = open(m, "F/B"); // B no enlaza a nadie: la unión sale del enlace de A
  assert.deepEqual(brainGraph(m).links, [{ source: "F/A", target: "F/B" }]);
  m = open(m, "F/B", ["F/A"]); // ida y vuelta: sigue siendo una sola unión
  assert.equal(brainGraph(m).links.length, 1);
});

test("reabrir una nota actualiza sus enlaces sin cambiar el orden, y se descartan las borradas", () => {
  let m = open(open(open({}, "A", ["B"]), "B"), "C");
  m = open(m, "A", ["C"]);
  assert.deepEqual(Object.keys(m), ["A", "B", "C"]);
  assert.deepEqual(brainGraph(m).links, [{ source: "A", target: "C" }]);
  assert.deepEqual(brainGraph(m, (s) => s !== "C").nodes.map((n) => n.slug), ["A", "B"]);
});

test("una nota nueva aparece al lado de su vecina o de la nota desde la que se llegó", () => {
  const sim = createSimulation();
  let m = open({}, "A");
  sim.setData(brainGraph(m));
  while (sim.tick());
  m = open(m, "B", ["A"]);
  sim.setData(brainGraph(m));
  assert.ok(dist(sim.node("A"), sim.node("B")) < 40);
  const before = { ...sim.node("A") };
  m = open(m, "Z");
  sim.setData(brainGraph(m), { anchor: "B" });
  assert.ok(dist(sim.node("B"), sim.node("Z")) < 40);
  assert.equal(sim.node("A").x, before.x); // los que ya estaban no se mueven al agregar
});

test("la simulación se detiene y acerca las notas unidas", () => {
  const sim = createSimulation();
  let m = {};
  for (const [s, l] of [["F/A", ["F/B"]], ["F/B", ["F/C"]], ["F/C", []], ["G/D", []], ["E", []]]) m = open(m, s, l);
  sim.setData(brainGraph(m));
  let ticks = 0;
  while (sim.tick()) ticks++;
  assert.ok(ticks > 50 && ticks < 1000, `ticks: ${ticks}`);
  const [a, b, , d, e] = sim.nodes;
  assert.ok(dist(a, b) < dist(d, e), "las unidas quedan más cerca que las sueltas");
  for (const n of sim.nodes) assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y));
  assert.equal(sim.node("F/B").degree, 2);
  assert.equal(groupOf("F/B"), "F");
  assert.equal(groupOf("E"), "");
});
