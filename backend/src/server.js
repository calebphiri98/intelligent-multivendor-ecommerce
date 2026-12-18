import { renderRecommendationOptions } from "./recommendations/render-model.js";
import { renderDemoConfig } from "./release/render-demo.js";
import { productionCandidate } from "./release/production.js";
import { rehearsalStorefront } from "./release/storefront.js";
import { createRecommendationService } from "./recommendations/serving.js";
import { runtimeRecommendationOptions } from "./recommendations/runtime.js";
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
import { createPool } from "./db/pool.js";
import { verifyReleaseMigrations } from "./db/release-readiness.js";
import { createApp } from "./app.js";
import { createBuyerAdmin } from "./admin/buyers.js";
import { createAuthService } from "./auth/service.js";
import { createSellerService } from "./sellers/service.js";
import { createCatalogueService } from "./catalogue/service.js";
import { configuredStorage } from "./images/storage.js";
import { createImageService } from "./images/service.js";
import { createOrderService } from "./orders/service.js";
import { createShoppingService } from "./shopping/service.js";
import { createInventoryService } from "./inventory/service.js";
import { configureRecovery } from "./auth/mail.js";

let pool;
try {
  const config = readConfig();
  const renderDemo = renderDemoConfig(process.env, config);
  const storefront = rehearsalStorefront(process.env, config);
  const production = productionCandidate(process.env, config);
  const recommendationOptions = renderDemo
    ? await renderRecommendationOptions(process.env, renderDemo)
    : runtimeRecommendationOptions(process.env, config);
  pool = createPool(config);
  const checkDatabase = () => verifyReleaseMigrations(pool);
  const result = await checkDatabase();
  console.log(
    `Database connected; marketplace migrations 1–${result.migration} verified`,
  );
  const sendReset = await configureRecovery();
  const catalogueService = createCatalogueService(pool);
  const { provider: imageProvider, store: storage } = await configuredStorage();
  console.log(`Image storage configured: ${imageProvider}`);
  const payConfig = paymentConfig();
  console.log(
    payConfig
      ? `PayChangu configured (${payConfig.mode})`
      : "PayChangu disabled: configure server environment",
  );
  const app = createApp({
    origins: config.origins,
    rehearsalStorefront: storefront,
    productionCandidate: production,
    renderDemo,
    checkDatabase,
    buyerAdminService: createBuyerAdmin(pool),
    categoryRequestService: createCategoryRequestService(pool),
    authService: createAuthService(pool, { sendReset }),
    sellerService: createSellerService(pool),
    catalogueService,
    recommendationService:
      recommendationOptions === null
        ? undefined
        : createRecommendationService(pool, recommendationOptions),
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
  if (renderDemo)
    console.log(
      "Render academic demonstration: sandbox data, checkout and payments disabled; content recommendations enabled",
    );
  if (production)
    console.log(
      "Production candidate: HTTPS proxy required; checkout and payments disabled",
    );
  if (storefront)
    console.log("Compiled storefront enabled: local sandbox rehearsal only");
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
    "Startup failed. Check backend/.env, Neon connectivity and migrations 1–25. Check optional email settings.",
    { code: error.code ?? "CONFIG_OR_CONNECTION" },
  );
  if (pool) await pool.end();
  process.exitCode = 1;
}
