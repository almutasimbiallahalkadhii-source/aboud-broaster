import type { CorsOptions } from "cors";
import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from "express";

export function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.removeHeader("X-Powered-By");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-DNS-Prefetch-Control", "off");
  res.setHeader("X-Permitted-Cross-Domain-Policies", "none");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader("Permissions-Policy", "geolocation=(self), camera=(), microphone=()");
  if (process.env.NODE_ENV === "production") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
}

export function buildCorsOptions(): CorsOptions {
  const isProduction = process.env.NODE_ENV === "production";
  const rawAllowed = [
    process.env.CORS_ALLOWED_ORIGINS || "",
    process.env.APP_ORIGIN || "",
    process.env.PUBLIC_URL || "",
  ]
    .join(",")
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);

  const allowedSet = new Set(rawAllowed);

  const isLocalDevOrigin = (origin: string): boolean => {
    try {
      const parsed = new URL(origin);
      return (
        (parsed.protocol === "http:" || parsed.protocol === "https:") &&
        (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
      );
    } catch {
      return false;
    }
  };

  return {
    origin(origin, callback) {
      // Allow same-origin / non-browser requests (no Origin header).
      if (!origin) {
        callback(null, true);
        return;
      }

      const normalized = origin.replace(/\/+$/, "");

      if (allowedSet.has(normalized)) {
        callback(null, true);
        return;
      }

      if (!isProduction && isLocalDevOrigin(normalized)) {
        callback(null, true);
        return;
      }

      callback(null, false);
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "x-admin-key"],
    maxAge: 600,
    credentials: false,
  };
}

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

export interface RateLimitOptions {
  windowMs: number;
  max: number;
  keyPrefix: string;
  message: string;
}

export function createRateLimiter(options: RateLimitOptions): RequestHandler {
  const store = new Map<string, RateLimitEntry>();
  const { windowMs, max, keyPrefix, message } = options;

  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of store.entries()) {
      if (entry.resetAt <= now) {
        store.delete(key);
      }
    }
  }, Math.max(windowMs, 60_000));
  cleanup.unref?.();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const clientIp = req.ip || req.socket.remoteAddress || "unknown";
    const bucketKey = `${keyPrefix}:${clientIp}`;

    let entry = store.get(bucketKey);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      store.set(bucketKey, entry);
    }

    entry.count += 1;
    const remaining = Math.max(0, max - entry.count);
    const resetSeconds = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));

    res.setHeader("X-RateLimit-Limit", String(max));
    res.setHeader("X-RateLimit-Remaining", String(remaining));
    res.setHeader("X-RateLimit-Reset", String(resetSeconds));

    if (entry.count > max) {
      res.setHeader("Retry-After", String(resetSeconds));
      res.status(429).json({ error: message });
      return;
    }

    next();
  };
}

export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json({ error: "المسار غير موجود" });
};

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (res.headersSent) {
    return;
  }

  const candidate = err as { status?: number; statusCode?: number; type?: string; message?: string };

  if (candidate?.type === "entity.parse.failed" || err instanceof SyntaxError) {
    res.status(400).json({ error: "صيغة البيانات المرسلة (JSON) غير صالحة." });
    return;
  }

  if (candidate?.type === "entity.too.large") {
    res.status(413).json({ error: "حجم البيانات المرسلة أكبر من المسموح." });
    return;
  }

  const status =
    typeof candidate?.status === "number" && candidate.status >= 400 && candidate.status < 600
      ? candidate.status
      : typeof candidate?.statusCode === "number" && candidate.statusCode >= 400 && candidate.statusCode < 600
        ? candidate.statusCode
        : 500;

  req.log?.error({ err, status }, "Unhandled API error");

  res.status(status).json({
    error: status === 500 ? "حدث خطأ غير متوقع في الخادم." : candidate?.message || "تعذر تنفيذ الطلب.",
  });
};
