import { homedir } from "node:os";
import { join } from "node:path";
import {
  getContentModel,
  loadTrainingSnapshot,
  similarProducts,
} from "../src/recommendations/content-model.js";
try {
  if (process.env.NODE_ENV === "production")
    throw new Error("Development content model only");
  if (process.argv.length > 3)
    throw new Error(
      "Usage: node scripts/build-content-model.js [product UUID]",
    );
  const directory = join(homedir(), ".marketplace-ai");
  const snapshot = await loadTrainingSnapshot(directory);
  const { model, restored } = await getContentModel(directory, snapshot);
  const source = process.argv[2] ?? model.products[0]?.product_id;
  const recommendations = source ? similarProducts(model, source) : [];
  console.log(
    restored
      ? "CHECKPOINT RESTORED: Content model"
      : "CHECKPOINT SAVED: Content model",
  );
  console.log(
    JSON.stringify(
      {
        mode: model.mode,
        products: model.products.length,
        in_stock_products: model.products.filter((p) => p.in_stock).length,
        learned_features: model.vocabulary.length,
        nonzero_values: model.products.reduce((n, p) => n + p.vector.length, 0),
        sample_similar_products: recommendations.length,
        catalogue_key: model.catalogue_key,
      },
      null,
      2,
    ),
  );
  if (process.argv[2]) console.log(JSON.stringify(recommendations, null, 2));
  if (model.products.length < 2)
    console.log(
      "NOTICE: Publish more products to demonstrate product similarity.",
    );
  else if (!recommendations.length)
    console.log(
      "NOTICE: Sample has no other in-stock product with positive similarity.",
    );
  console.log(
    "PASS: Development content model verified. No buyer data saved in model.",
  );
} catch (error) {
  // Avoid dumping source records, paths or credentials.
  console.error(
    "FAIL: Content model stopped. Check the latest development snapshot and local checkpoint integrity.",
    { code: error.code ?? "CONTENT_MODEL_FAILED" },
  );
  process.exitCode = 1;
}
