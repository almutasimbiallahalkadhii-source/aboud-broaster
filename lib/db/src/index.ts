import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

const { Pool } = pg;

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

function resolveSslConfig(url: string): pg.PoolConfig["ssl"] {
  const explicitSsl = process.env.DATABASE_SSL?.trim().toLowerCase();
  if (explicitSsl === "false" || explicitSsl === "0" || explicitSsl === "disable") {
    return false;
  }

  const rejectUnauthorized =
    process.env.DATABASE_SSL_REJECT_UNAUTHORIZED?.trim().toLowerCase() === "true";

  if (explicitSsl === "true" || explicitSsl === "1" || explicitSsl === "require") {
    return { rejectUnauthorized };
  }

  const lowerUrl = url.toLowerCase();
  const isCloudPostgres =
    lowerUrl.includes("supabase.com") ||
    lowerUrl.includes("supabase.co") ||
    lowerUrl.includes("neon.tech") ||
    lowerUrl.includes("railway.app") ||
    lowerUrl.includes("rlwy.net") ||
    lowerUrl.includes("sslmode=require") ||
    lowerUrl.includes("sslmode=verify-full");

  if (isCloudPostgres) {
    return { rejectUnauthorized };
  }

  return undefined;
}

const maxPoolSize = Number(process.env.DATABASE_POOL_MAX ?? 15);

export const pool = new Pool({
  connectionString,
  ssl: resolveSslConfig(connectionString),
  max: Number.isInteger(maxPoolSize) && maxPoolSize > 0 ? maxPoolSize : 15,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
});

pool.on("error", (err) => {
  console.error("Unexpected PostgreSQL pool error:", err.message);
});

export const db = drizzle(pool, { schema });

export * from "./schema";
