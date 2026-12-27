import { Router, type IRouter } from "express";
import { HealthCheckResponse } from "@workspace/api-zod";
import { pool } from "@workspace/db";

const router: IRouter = Router();

router.get("/healthz", (_req, res) => {
  const data = HealthCheckResponse.parse({ status: "ok" });
  res.json(data);
});

router.get("/readyz", async (req, res): Promise<void> => {
  try {
    await pool.query("SELECT 1");
    res.setHeader("Cache-Control", "no-store");
    res.json({ status: "ready", database: "ok" });
  } catch (error) {
    req.log.error({ err: error }, "Readiness check failed");
    res.status(503).json({ status: "not_ready", database: "unavailable" });
  }
});

export default router;
