import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createProposals } from "../server/proposals.js";

async function setup(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wiki-prop-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const vault = { readNote: async () => null };
  return createProposals({ dataDir: dir, vault });
}

test("operaciones simultáneas sobre una propuesta no pisan cambios ni leen JSON a medias", async (t) => {
  const proposals = await setup(t);
  const p = await proposals.create({ slug: "Tema", content: "# Tema", message: "nuevo" });
  const ops = [];
  for (let i = 0; i < 20; i++) {
    ops.push(proposals.update(p.id, { [`campo${i}`]: i }));
    ops.push(proposals.get(p.id));
  }
  ops.push(proposals.reject(p.id, { reason: "duplicado" }));
  ops.push(proposals.update(p.id, { aiReview: { status: "ready" } })); // la IA termina después del rechazo
  await Promise.all(ops);

  const after = await proposals.get(p.id);
  assert.equal(after.status, "rejected");
  assert.equal(after.aiReview.status, "ready");
  for (let i = 0; i < 20; i++) assert.equal(after[`campo${i}`], i);
});
