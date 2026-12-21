import test from "node:test";
import assert from "node:assert/strict";
import { addStep, createSimulation, localSubgraph, groupOf } from "../public/graph.js";

const data = {
  nodes: ["F/A", "F/B", "F/C", "G/D", "E"].map((slug) => ({ slug, title: slug })),
  links: [{ source: "F/A", target: "F/B" }, { source: "F/B", target: "F/C" }],
};
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

test("el viaje no repite la nota actual y guarda solo los últimos pasos", () => {
  let steps = [];
  for (const s of ["A", "A", "B", "A", "C"]) steps = addStep(steps, s);
  assert.deepEqual(steps, ["A", "B", "A", "C"]);
  assert.deepEqual(addStep(["A", "B", "C"], "D", 3), ["B", "C", "D"]);
});

test("la vista local deja la nota, sus vecinas y el viaje", () => {
  const sub = localSubgraph(data, "F/B", ["G/D"]);
  assert.deepEqual(sub.nodes.map((n) => n.slug), ["F/A", "F/B", "F/C", "G/D"]);
  assert.equal(sub.links.length, 2);
  assert.equal(localSubgraph(data, null, []), data);
});

test("la simulación se detiene y acerca las notas enlazadas", () => {
  const sim = createSimulation();
  sim.setData(data);
  let ticks = 0;
  while (sim.tick()) ticks++;
  assert.ok(ticks > 50 && ticks < 1000, `ticks: ${ticks}`);
  const [a, b, , d, e] = sim.nodes;
  assert.ok(dist(a, b) < dist(d, e), "las enlazadas quedan más cerca que las sueltas");
  for (const n of sim.nodes) assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y));
  assert.equal(sim.node("F/B").degree, 2);
  assert.equal(groupOf("F/B"), "F");
  assert.equal(groupOf("E"), "");
});

test("las posiciones iniciales son estables y se conservan al actualizar", () => {
  const s1 = createSimulation();
  const s2 = createSimulation();
  s1.setData(data);
  s2.setData({ nodes: [...data.nodes].reverse(), links: data.links });
  assert.deepEqual([s1.node("G/D").x, s1.node("G/D").y], [s2.node("G/D").x, s2.node("G/D").y]);

  while (s1.tick());
  const before = { ...s1.node("F/A") };
  s1.setData(localSubgraph(data, "F/A", [])); // sale G/D…
  s1.setData(data); // …y vuelve donde estaba
  assert.equal(s1.node("F/A").x, before.x);
  assert.ok(s1.node("G/D"));
});
