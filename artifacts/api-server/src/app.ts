import fs from "node:fs";
import path from "node:path";
import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";
import {
  buildCorsOptions,
  createRateLimiter,
  errorHandler,
  notFoundHandler,
  securityHeaders,
} from "./middlewares/security";

const app: Express = express();

// Respect reverse-proxy headers (Render / Railway / Replit / Nginx) for client IP & rate limiting.
app.set("trust proxy", 1);
app.disable("x-powered-by");

app.use(securityHeaders);
app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(cors(buildCorsOptions()));
app.use(express.json({ limit: "256kb" }));
app.use(express.urlencoded({ extended: true, limit: "256kb" }));

const orderLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 20,
  keyPrefix: "orders",
  message: "تم إرسال طلبات كثيرة خلال وقت قصير. انتظر دقيقة ثم حاول مجدداً.",
});

const loginLimiter = createRateLimiter({
  windowMs: 15 * 60_000,
  max: 15,
  keyPrefix: "staff-login",
  message: "تجاوزت عدد محاولات تسجيل الدخول المسموحة. حاول بعد 15 دقيقة.",
});

const adminLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 180,
  keyPrefix: "admin",
  message: "طلبات متكررة كثيرة للوحة الإدارة. حاول بعد قليل.",
});

app.use("/api/orders", orderLimiter);
app.use("/api/staff/login", loginLimiter);
app.use("/api/admin", adminLimiter);

app.use("/api", router);
app.use("/api", notFoundHandler);

// Serve the built storefront/admin SPA when available (unified single-service deployment).
const defaultStaticDir = path.resolve(
  __dirname,
  "../../aboud-broaster-cart/dist/public",
);
const configuredStaticDir = process.env.STATIC_DIR?.trim();
const staticDir =
  configuredStaticDir === "false" || configuredStaticDir === "none"
    ? ""
    : configuredStaticDir || defaultStaticDir;
const indexHtmlPath = staticDir ? path.join(staticDir, "index.html") : "";

if (staticDir && fs.existsSync(indexHtmlPath)) {
  const assetsDir = path.join(staticDir, "assets");
  if (fs.existsSync(assetsDir)) {
    app.use(
      "/assets",
      express.static(assetsDir, {
        index: false,
        maxAge: "365d",
        immutable: true,
      }),
    );
  }
  app.use(
    express.static(staticDir, {
      index: false,
      maxAge: "1d",
    }),
  );
  app.get(/^(?!\/api(?:\/|$)).*/, (_req, res) => {
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(indexHtmlPath);
  });
}

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
