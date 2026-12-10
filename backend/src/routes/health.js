import { Router } from "express";

export function healthRouter(checkDatabase) {
  const router = Router();
  router.get("/live", (_req, res) =>
    res.set("Cache-Control", "no-store").json({ status: "ok" }),
  );
  router.get("/ready", async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      await checkDatabase();
      res.json({ status: "ready", database: "connected" });
    } catch (error) {
      console.error("Database readiness failed", {
        requestId: req.id,
        code: error.code ?? "UNKNOWN",
      });
      res.status(503).json({ status: "not_ready", database: "unavailable" });
    }
  });
  return router;
}
