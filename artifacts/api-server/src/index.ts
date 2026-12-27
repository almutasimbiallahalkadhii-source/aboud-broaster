import { pool } from "@workspace/db";
import app from "./app";
import { ensureDatabaseSchema } from "./lib/db-bootstrap";
import { logger } from "./lib/logger";

const rawPort = process.env["PORT"] ?? "8080";
const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const host = process.env["HOST"] ?? "0.0.0.0";

const server = app.listen(port, host, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port, host, env: process.env.NODE_ENV ?? "development" }, "Server listening");

  if (process.env.AUTO_BOOTSTRAP_DB !== "false") {
    void ensureDatabaseSchema()
      .then(() => logger.info("Database schema bootstrap ready"))
      .catch((error) => {
        logger.warn({ err: error }, "Initial database bootstrap failed; will retry on request");
      });
  }
});

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "Shutting down gracefully");

  const forceExit = setTimeout(() => {
    logger.error("Forced shutdown after timeout");
    process.exit(1);
  }, 10_000);
  forceExit.unref?.();

  server.close(async () => {
    try {
      await pool.end();
      logger.info("Database pool closed");
    } catch (error) {
      logger.error({ err: error }, "Error closing database pool");
    } finally {
      clearTimeout(forceExit);
      process.exit(0);
    }
  });
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
