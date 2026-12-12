import { createRecommendationService } from "./recommendations/serving.js";
import { createCategoryRequestService } from "./category-requests/service.js";
import { createBehaviourService } from "./behaviour/service.js";
import { createReportingService } from "./reporting/service.js";
import { createSupportService } from "./support/service.js";
import { createNotificationService } from "./notifications/service.js";
import { createReviewService } from "./reviews/service.js";
import { createFulfilmentService } from "./fulfilment/service.js";
import { paymentConfig } from "./payments/provider.js";
import { createPaymentService } from "./payments/service.js";
import { readConfig } from "./config/env.js";
import { createPool, verifyDatabase } from "./db/pool.js";
import { createApp } from "./app.js";
import { createAuthService } from "./auth/service.js";
import { createSellerService } from "./sellers/service.js";
import { createCatalogueService } from "./catalogue/service.js";
import { emulatorStorage } from "./images/storage.js";
import { createImageService } from "./images/service.js";
import { createOrderService } from "./orders/service.js";
import { createShoppingService } from "./shopping/service.js";
import { createInventoryService } from "./inventory/service.js";
import { configureRecovery } from "./auth/mail.js";

let pool;
try {
  const config = readConfig();
  pool = createPool(config);
  const result = await verifyDatabase(pool);
  console.log(
    `Database connected; marketplace migration ${result.migration} verified`,
  );
  const checkDatabase = async () => {
    const base = await verifyDatabase(pool);
    const { rows } = await pool.query(
      "SELECT version FROM marketplace.schema_migrations WHERE version IN (2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19)",
    );
    if (rows.length !== 18) throw new Error("Migrations 2–19 required");
    return base;
  };
  await checkDatabase();
  const sendReset = await configureRecovery();
  const catalogueService = createCatalogueService(pool);
  const storage = await emulatorStorage();
  if (!storage)
    console.log(
      "Image storage disabled: start emulator and set FIREBASE_STORAGE_EMULATOR_HOST",
    );
  else console.log("Image storage configured for local Firebase emulator");
  const payConfig = paymentConfig();
  console.log(
    payConfig
      ? `PayChangu configured (${payConfig.mode})`
      : "PayChangu disabled: configure server environment",
  );
  const app = createApp({
    origins: config.origins,
    checkDatabase,
    categoryRequestService: createCategoryRequestService(pool),
    authService: createAuthService(pool, { sendReset }),
    sellerService: createSellerService(pool),
    catalogueService,
    recommendationService: config.mode === "production" ? undefined : createRecommendationService(pool),
    inventoryService: createInventoryService(pool),
    shoppingService: createShoppingService(pool),
    orderService: createOrderService(pool),
    paymentService: createPaymentService(pool, payConfig),
    fulfilmentService: createFulfilmentService(
      pool,
      config.mode === "production" ? "live" : "test",
    ),
    behaviourService: createBehaviourService(
      pool,
      config.mode === "production" ? "live" : "test",
    ),
    reportingService: createReportingService(
      pool,
      config.mode === "production" ? "live" : "test",
    ),
    supportService: createSupportService(
      pool,
      config.mode === "production" ? "live" : "test",
    ),
    notificationService: createNotificationService(
      pool,
      config.mode === "production" ? "live" : "test",
    ),
    reviewService: createReviewService(
      pool,
      config.mode === "production" ? "live" : "test",
    ),
    imageService: createImageService(pool, catalogueService, storage),
  });
  const server = app.listen(config.port, config.host, () =>
    console.log(
      `Marketplace API running at http://${config.host}:${config.port}/api/v1`,
    ),
  );
  server.on("error", async (error) => {
    console.error("HTTP startup failed", { code: error.code ?? "UNKNOWN" });
    await pool.end();
    process.exitCode = 1;
  });
  let stopping = false;
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    const deadline = setTimeout(() => process.exit(1), 12000);
    deadline.unref();
    server.close(async () => {
      try {
        await pool.end();
        clearTimeout(deadline);
      } catch {
        process.exitCode = 1;
      }
    });
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
} catch (error) {
  console.error(
    "Startup failed. Check backend/.env, Neon connectivity and migrations 1–17; check optional SMTP settings.",
    { code: error.code ?? "CONFIG_OR_CONNECTION" },
  );
  if (pool) await pool.end();
  process.exitCode = 1;
}
