import { createHash, randomUUID } from "node:crypto";
import { readFile, mkdir, writeFile, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { recommendationMode } from "./mode.js";

// Development catalogue model. Never persists buyer data or fits on it.
export const CONFIG = Object.freeze({
  version: 1,
  minDf: 1,
  tf: "1+ln(count)",
  idf: "1+ln((1+N)/(1+df))",
  normalization: "l2",
  tokenizer: "unicode-nfkc-v1",
  fields: "name description brand category_name category_id",
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const sha = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const requireThat = (condition, message) => {
  if (!condition) throw new Error(message);
};
const normalize = (s) =>
  s.normalize("NFKC").toLowerCase().trim().replace(/\s+/gu, " ");
function text(value, max, required = false) {
  requireThat(
    typeof value === "string" &&
      value.length <= max &&
      (!required || value.trim()),
    "Invalid catalogue text",
  );
  return value;
}
function canonicalCatalogue(rows) {
  requireThat(
    Array.isArray(rows) && rows.length <= 20000,
    "Invalid catalogue size",
  );
  const ids = new Set();
  const catalogue = rows.map((row) => {
    requireThat(
      row &&
        UUID.test(row.product_id) &&
        UUID.test(row.category_id) &&
        typeof row.in_stock === "boolean",
      "Invalid catalogue identifiers or availability",
    );
    const product_id = row.product_id.toLowerCase();
    requireThat(!ids.has(product_id), "Duplicate product identifier");
    ids.add(product_id);
    return {
      product_id,
      category_id: row.category_id.toLowerCase(),
      name: text(row.name, 480, true),
      category_name: text(row.category_name, 200, true),
      brand: row.brand == null ? "" : text(row.brand, 240),
      description: row.description == null ? "" : text(row.description, 10000),
      in_stock: row.in_stock,
    };
  });
  return catalogue.sort((a, b) => compare(a.product_id, b.product_id));
}
export function readCatalogue(snapshot, mode = "test") {
  requireThat(
    snapshot?.schema_version === 1 &&
      snapshot.mode === recommendationMode(mode),
    "Snapshot mode or schema mismatch",
  );
  const data = snapshot.data;
  requireThat(
    data &&
      ["catalogue", "interactions", "ratings"].every(
        (k) =>
          Array.isArray(data[k]) && snapshot.counts?.[k] === data[k].length,
      ),
    "Invalid snapshot counts",
  );
  requireThat(
    sha(data) === snapshot.data_sha256,
    "Snapshot integrity check failed",
  );
  return canonicalCatalogue(data.catalogue);
}
function termCounts(row) {
  const counts = new Map();
  const add = (term) => counts.set(term, (counts.get(term) ?? 0) + 1);
  for (const value of [
    row.name,
    row.description,
    row.brand,
    row.category_name,
  ]) {
    for (const word of normalize(value).match(/[\p{L}\p{N}]+/gu) ?? [])
      add(`word:${word}`);
  }
  add(`category:${row.category_id}`);
  if (row.brand.trim()) add(`brand:${normalize(row.brand)}`);
  return counts;
}
export function catalogueKey(catalogue) {
  return sha({ config: CONFIG, catalogue });
}
export function fitContentModel(rows) {
  const catalogue = canonicalCatalogue(rows);
  const documents = catalogue.map(termCounts);
  const df = new Map();
  for (const terms of documents)
    for (const term of terms.keys()) df.set(term, (df.get(term) ?? 0) + 1);
  // Stable vocabulary order makes repeated fits reproducible.
  const vocabulary = [...df.keys()].sort(compare);
  const indices = new Map(vocabulary.map((term, i) => [term, i]));
  const idf = vocabulary.map(
    (term) => 1 + Math.log((1 + catalogue.length) / (1 + df.get(term))),
  );
  const products = catalogue.map((row, i) => {
    const pairs = [...documents[i]]
      .map(([term, count]) => {
        const index = indices.get(term);
        return [index, (1 + Math.log(count)) * idf[index]];
      })
      .sort((a, b) => a[0] - b[0]);
    const norm = Math.sqrt(pairs.reduce((sum, p) => sum + p[1] * p[1], 0));
    return {
      product_id: row.product_id,
      in_stock: row.in_stock,
      vector: pairs.map(([index, value]) => [index, value / norm]),
    };
  });
  return {
    config: { ...CONFIG },
    mode: "test",
    catalogue_key: catalogueKey(catalogue),
    vocabulary,
    idf,
    products,
  };
}
export function validateContentModel(model, rows) {
  const catalogue = canonicalCatalogue(rows);
  requireThat(
    model?.mode === "test" &&
      sha(model.config) === sha(CONFIG) &&
      model.catalogue_key === catalogueKey(catalogue),
    "Model does not match catalogue or configuration",
  );
  requireThat(
    Array.isArray(model.vocabulary) &&
      Array.isArray(model.idf) &&
      model.vocabulary.length === model.idf.length,
    "Invalid vocabulary",
  );
  requireThat(
    model.vocabulary.every(
      (term, i) =>
        typeof term === "string" &&
        term.length > 0 &&
        (!i || compare(model.vocabulary[i - 1], term) < 0),
    ) && model.idf.every((x) => Number.isFinite(x) && x >= 1),
    "Invalid learned weights",
  );
  requireThat(
    Array.isArray(model.products) && model.products.length === catalogue.length,
    "Invalid product mapping",
  );
  for (const [i, product] of model.products.entries()) {
    requireThat(
      product.product_id === catalogue[i].product_id &&
        product.in_stock === catalogue[i].in_stock &&
        Array.isArray(product.vector) &&
        product.vector.length > 0,
      "Invalid product vector",
    );
    let previous = -1,
      norm = 0;
    for (const pair of product.vector) {
      requireThat(
        Array.isArray(pair) && pair.length === 2,
        "Invalid sparse feature",
      );
      const [index, weight] = pair;
      requireThat(
        Number.isInteger(index) &&
          index > previous &&
          index < model.vocabulary.length &&
          Number.isFinite(weight) &&
          weight > 0,
        "Invalid sparse weight",
      );
      previous = index;
      norm += weight * weight;
    }
    requireThat(Math.abs(norm - 1) < 1e-8, "Invalid vector normalization");
  }
  return model;
}
export function cosine(a, b) {
  let i = 0,
    j = 0,
    sum = 0;
  while (i < a.length && j < b.length) {
    if (a[i][0] === b[j][0]) {
      sum += a[i++][1] * b[j++][1];
    } else if (a[i][0] < b[j][0]) i++;
    else j++;
  }
  return Math.min(1, Math.max(0, sum));
}
export function similarProducts(model, productId, limit = 10) {
  requireThat(
    Number.isInteger(limit) && limit >= 1 && limit <= 50,
    "Invalid recommendation limit",
  );
  requireThat(
    typeof productId === "string" && UUID.test(productId),
    "Invalid product identifier",
  );
  const source = model.products.find(
    (p) => p.product_id === productId.toLowerCase(),
  );
  requireThat(source, "Product not present in this model");
  return model.products
    .filter((p) => p.in_stock && p.product_id !== source.product_id)
    .map((p) => ({
      product_id: p.product_id,
      score: cosine(source.vector, p.vector),
    }))
    .filter((p) => p.score > 0)
    .sort((a, b) => b.score - a.score || compare(a.product_id, b.product_id))
    .slice(0, limit);
}
export async function getContentModel(directory, snapshot) {
  const catalogue = readCatalogue(snapshot);
  const path = join(directory, "content-model-test.json");
  let cached;
  try {
    cached = JSON.parse(await readFile(path, "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT")
      throw new Error(
        "Cannot read content checkpoint; preserve it for diagnosis",
      );
  }
  if (cached) {
    requireThat(
      cached.model && sha(cached.model) === cached.model_sha256,
      "Content checkpoint integrity failed",
    );
    if (cached.model.catalogue_key === catalogueKey(catalogue))
      return {
        model: validateContentModel(cached.model, catalogue),
        restored: true,
      };
  }
  const model = validateContentModel(fitContentModel(catalogue), catalogue);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temp = join(directory, `.content-${randomUUID()}.tmp`);
  try {
    await writeFile(temp, JSON.stringify({ model_sha256: sha(model), model }), {
      flag: "wx",
      mode: 0o600,
    });
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
  return { model, restored: false };
}
export async function loadTrainingSnapshot(directory) {
  const path = join(directory, "training-test.json");
  requireThat(
    (await stat(path)).size <= 512 * 1024 * 1024,
    "Development snapshot exceeds file size limit",
  );
  return JSON.parse(await readFile(path, "utf8"));
}
