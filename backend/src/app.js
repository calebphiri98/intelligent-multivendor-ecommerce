import { buyerAdminRouter } from "./admin/buyers.js";
import { candidateIngress, trustCandidateProxy } from "./release/production.js";
import { mountRehearsalStorefront } from "./release/storefront.js";
import { registerRecommendationRoutes } from "./recommendations/routes.js";
import { registerCategoryRoutes } from "./category-requests/routes.js";
import { behaviourRouter } from "./behaviour/routes.js";
import { reportingRouter } from "./reporting/routes.js";
import { supportRouter } from "./support/routes.js";
import { notificationRouter } from "./notifications/routes.js";
import { reviewRouter } from "./reviews/routes.js";
import { fulfilmentRouter } from "./fulfilment/routes.js";
import express from "express";
import { paymentRouter, paymentWebhook } from "./payments/routes.js";
import { authRouter } from "./auth/routes.js";
import { sellerRouter, adminSellerRouter } from "./sellers/routes.js";
import {
  publicCatalogueRouter,
  sellerCatalogueRouter,
  adminCatalogueRouter,
} from "./catalogue/routes.js";
import {
  publicImageRouter,
  sellerImageRouter,
  adminImageRouter,
} from "./images/routes.js";
import { orderRouter } from "./orders/routes.js";
import { shoppingRouter } from "./shopping/routes.js";
import { inventoryRouter } from "./inventory/routes.js";
import { AuthError } from "./auth/security.js";
import helmet from "helmet";
import { apiGuard } from "./middleware/api-guard.js";
import cors from "cors";
import { randomUUID } from "node:crypto";
import { healthRouter } from "./routes/health.js";
import { errorHandler, notFound } from "./middleware/errors.js";

export function createApp({
  origins,
  checkDatabase,
  authService,
  sellerService,
  catalogueService,
  imageService,
  inventoryService,
  shoppingService,
  orderService,
  paymentService,
  fulfilmentService,
  reviewService,
  notificationService,
  supportService,
  reportingService,
  behaviourService,
  categoryRequestService,
  buyerAdminService,
  securityOptions,
  recommendationService,
  rehearsalStorefront,
  productionCandidate,
  renderDemo,
}) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", productionCandidate ? trustCandidateProxy : false);
  app.use((req, res, next) => {
    req.id = randomUUID();
    res.set("X-Request-ID", req.id);
    res.set("Cache-Control", "no-store");
    next();
  });
  app.use(helmet());
  if (productionCandidate) app.use(candidateIngress(productionCandidate));
  app.use(
    cors({
      exposedHeaders: ["Retry-After", "X-Request-ID"],
      origin(origin, callback) {
        if (!origin || origins.includes(origin)) return callback(null, true);
        const error = new Error("Origin not allowed");
        error.code = "ORIGIN_DENIED";
        callback(error);
      },
    }),
  );
  app.use("/api/v1", apiGuard(securityOptions));
  if (paymentService) {
    app.use(
      "/api/v1/payments/paychangu/webhook",
      paymentWebhook(paymentService),
    );
    app.get("/api/v1/payments/paychangu/return", (_req, res) =>
      res
        .set("Cache-Control", "no-store")
        .type("text")
        .send(
          "Return to the marketplace and verify your payment. This page does not confirm payment.",
        ),
    );
  }
  app.use(express.json({ limit: "100kb" }));
  app.get("/api/v1", (_req, res) =>
    res.json({ name: "Intelligent Marketplace API", version: "v1" }),
  );
  app.use("/api/v1/health", healthRouter(checkDatabase));
  if (authService) app.use("/api/v1/auth", authRouter(authService, origins));
  if (recommendationService)
    registerRecommendationRoutes(app, authService, recommendationService);
  if (authService && buyerAdminService)
    app.use(
      "/api/v1/admin/buyers",
      buyerAdminRouter(authService, buyerAdminService),
    );
  if (authService && categoryRequestService)
    registerCategoryRoutes(app, authService, categoryRequestService);
  if (authService && behaviourService)
    app.use(
      "/api/v1/buyer/interactions",
      behaviourRouter(authService, behaviourService),
    );
  if (authService && reportingService)
    for (const role of ["admin", "seller"])
      app.use(
        `/api/v1/${role}/reports`,
        reportingRouter(authService, reportingService, role),
      );
  if (authService && supportService)
    app.use("/api/v1/support", supportRouter(authService, supportService));
  if (authService && notificationService)
    app.use(
      "/api/v1/notifications",
      notificationRouter(authService, notificationService),
    );
  if (authService && paymentService)
    for (const role of ["buyer", "admin"])
      app.use(
        `/api/v1/${role}`,
        paymentRouter(authService, paymentService, role),
      );
  if (authService && fulfilmentService)
    for (const role of ["buyer", "seller", "admin"])
      app.use(
        `/api/v1/${role}`,
        fulfilmentRouter(authService, fulfilmentService, role),
      );
  if (authService && orderService)
    for (const role of ["buyer", "seller", "admin"])
      app.use(
        `/api/v1/${role}`,
        orderRouter(authService, orderService, role, {
          checkoutEnabled: !productionCandidate && !renderDemo,
        }),
      );
  if (authService && shoppingService)
    app.use("/api/v1/buyer", shoppingRouter(authService, shoppingService));
  if (authService && sellerService) {
    app.use("/api/v1/sellers", sellerRouter(authService, sellerService));
    app.use(
      "/api/v1/admin/sellers",
      adminSellerRouter(authService, sellerService),
    );
  }
  if (authService && inventoryService) {
    app.use(
      "/api/v1/seller/products",
      inventoryRouter(authService, inventoryService),
    );
    app.use(
      "/api/v1/admin/products",
      inventoryRouter(authService, inventoryService, true),
    );
  }
  if (imageService) app.use("/api/v1", publicImageRouter(imageService));
  if (authService && imageService) {
    app.use(
      "/api/v1/seller/products",
      sellerImageRouter(authService, imageService),
    );
    app.use(
      "/api/v1/admin/products",
      adminImageRouter(authService, imageService),
    );
  }
  if (reviewService)
    app.use("/api/v1", reviewRouter(authService, reviewService));
  if (catalogueService)
    app.use("/api/v1", publicCatalogueRouter(catalogueService));
  if (authService && catalogueService) {
    app.use(
      "/api/v1/seller/products",
      sellerCatalogueRouter(authService, catalogueService),
    );
    app.use(
      "/api/v1/admin",
      adminCatalogueRouter(authService, catalogueService),
    );
  }
  if (rehearsalStorefront || productionCandidate)
    mountRehearsalStorefront(app, rehearsalStorefront || productionCandidate);
  app.use((error, req, res, next) => {
    if (!(error instanceof AuthError) || res.headersSent) return next(error);
    res.status(error.status).json({
      error: { code: error.code, message: error.message, requestId: req.id },
    });
  });
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
