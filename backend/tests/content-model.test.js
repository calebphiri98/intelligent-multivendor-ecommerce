import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  readCatalogue,
  fitContentModel,
  validateContentModel,
  similarProducts,
  cosine,
  getContentModel,
} from "../src/recommendations/content-model.js";
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const row = (
  n,
  name,
  category = 100,
  stock = true,
  brand = "Nike",
  description = "",
) => ({
  product_id: id(n),
  category_id: id(category),
  category_name: category === 100 ? "Footwear" : "Electronics",
  name,
  brand,
  description,
  in_stock: stock,
});
const shoes = [
  row(1, "Air Force white shoes", 100, true, "Nike", "Leather trainers"),
  row(2, "Air Force black shoes", 100, true, "Nike", "Leather trainers"),
  row(3, "USB cable", 200, true, "Other", "Charging adapter"),
  row(4, "Air Force white shoes", 100, false, "Nike", "Leather trainers"),
];
const snapshot = (catalogue, interactions = [], ratings = []) => {
  const data = { catalogue, interactions, ratings };
  return {
    schema_version: 1,
    mode: "test",
    counts: Object.fromEntries(
      Object.entries(data).map(([k, v]) => [k, v.length]),
    ),
    data,
    data_sha256: createHash("sha256")
      .update(JSON.stringify(data))
      .digest("hex"),
  };
};
async function temp(fn) {
  const dir = await mkdtemp(join(tmpdir(), "marketplace-content-"));
  try {
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
test("snapshot rejects wrong mode, changed data, counts and duplicate IDs", () => {
  assert.throws(() => readCatalogue({ ...snapshot(shoes), mode: "live" }));
  const s = snapshot(shoes);
  s.data.catalogue = [...shoes, row(5, "Extra")];
  assert.throws(() => readCatalogue(s));
  const t = snapshot(shoes);
  t.data.catalogue = t.data.catalogue.map((x, i) =>
    i ? x : { ...x, name: "changed" },
  );
  assert.throws(() => readCatalogue(t), /integrity/);
  assert.throws(
    () => readCatalogue(snapshot([shoes[0], shoes[0]])),
    /Duplicate/,
  );
});
test("zero and one product are valid without fabricated recommendations", () => {
  const empty = fitContentModel([]);
  validateContentModel(empty, []);
  assert.equal(empty.products.length, 0);
  const single = fitContentModel([shoes[0]]);
  validateContentModel(single, [shoes[0]]);
  assert.deepEqual(similarProducts(single, id(1)), []);
});
test("TF-IDF weights and cosine similarity match a hand calculation", () => {
  const a = row(1, "red red", 100, true, null),
    b = row(2, "blue", 100, true, null);
  const model = fitContentModel([a, b]);
  const red = model.vocabulary.indexOf("word:red");
  assert.ok(Math.abs(model.idf[red] - (1 + Math.log(3 / 2))) < 1e-12);
  const expected =
    2 /
    Math.sqrt(
      (2 + ((1 + Math.log(2)) * (1 + Math.log(3 / 2))) ** 2) *
        (2 + (1 + Math.log(3 / 2)) ** 2),
    );
  assert.ok(
    Math.abs(
      cosine(model.products[0].vector, model.products[1].vector) - expected,
    ) < 1e-12,
  );
  assert.ok(
    Math.abs(cosine(model.products[0].vector, model.products[0].vector) - 1) <
      1e-12,
  );
});
test("similar products exclude self, unavailable products and unrelated zero scores", () => {
  const m = fitContentModel(shoes);
  const rec = similarProducts(m, id(1));
  assert.deepEqual(
    rec.map((p) => p.product_id),
    [id(2)],
  );
  assert.ok(rec[0].score > 0 && rec[0].score <= 1);
  assert.throws(() => similarProducts(m, id(9)));
  assert.throws(() => similarProducts(m, id(1), 51));
});
test("catalogue ordering and similarity ties are deterministic", () => {
  const rows = [row(1, "shoe"), row(2, "shoe"), row(3, "shoe")];
  const m = fitContentModel(rows);
  assert.deepEqual(m, fitContentModel([...rows].reverse()));
  assert.deepEqual(
    similarProducts(m, id(1)).map((p) => p.product_id),
    [id(2), id(3)],
  );
});
test("invalid availability and vector weights are rejected", () => {
  assert.throws(() => fitContentModel([{ ...shoes[0], in_stock: "true" }]));
  const m = fitContentModel(shoes);
  m.products[0].vector[0][1] = NaN;
  assert.throws(() => validateContentModel(m, shoes));
});
test("checkpoint restores same catalogue despite new behavioural snapshot; no buyer fields persisted", async () =>
  temp(async (dir) => {
    const a = await getContentModel(
      dir,
      snapshot(shoes, [{ buyer_id: "private-buyer" }]),
    );
    assert.equal(a.restored, false);
    const file = join(dir, "content-model-test.json");
    const original = await readFile(file, "utf8");
    assert.ok(!original.includes("private-buyer"));
    assert.ok(!original.includes("buyer_id"));
    const b = await getContentModel(
      dir,
      snapshot([...shoes].reverse(), [{ buyer_id: "other-private" }]),
    );
    assert.equal(b.restored, true);
    assert.deepEqual(a.model, b.model);
    assert.equal(await readFile(file, "utf8"), original);
  }));
test("catalogue changes rebuild checkpoint and invalid snapshots preserve previous model", async () =>
  temp(async (dir) => {
    const a = await getContentModel(dir, snapshot(shoes));
    const updated = shoes.map((r, i) =>
      i === 1 ? { ...r, in_stock: false } : r,
    );
    const b = await getContentModel(dir, snapshot(updated));
    assert.equal(b.restored, false);
    assert.notEqual(a.model.catalogue_key, b.model.catalogue_key);
    assert.deepEqual(similarProducts(b.model, id(1)), []);
    const file = join(dir, "content-model-test.json");
    const before = await readFile(file, "utf8");
    await assert.rejects(
      getContentModel(dir, { ...snapshot(shoes), data_sha256: "invalid" }),
    );
    assert.equal(await readFile(file, "utf8"), before);
  }));
test("corrupt checkpoint fails closed", async () =>
  temp(async (dir) => {
    await getContentModel(dir, snapshot(shoes));
    const file = join(dir, "content-model-test.json");
    const saved = JSON.parse(await readFile(file, "utf8"));
    saved.model.products[0].in_stock = false;
    await writeFile(file, JSON.stringify(saved));
    await assert.rejects(getContentModel(dir, snapshot(shoes)), /integrity/);
  }));
