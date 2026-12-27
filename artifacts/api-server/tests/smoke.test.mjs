import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverEntry = path.resolve(__dirname, "../dist/index.mjs");
const TEST_PORT = 18923;
const BASE = `http://127.0.0.1:${TEST_PORT}`;

async function waitForServer(url, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/healthz`);
      if (res.ok) return;
    } catch {
      // Retry until ready.
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("API server did not start within timeout");
}

test("Production API server smoke & security tests", async (t) => {
  const child = spawn(process.execPath, [serverEntry], {
    env: {
      ...process.env,
      PORT: String(TEST_PORT),
      HOST: "127.0.0.1",
      NODE_ENV: "production",
      // Intentionally point to an unreachable local port so NO production DB is touched!
      DATABASE_URL: "postgresql://test:test@127.0.0.1:1/test_db",
      DATABASE_SSL: "false",
      AUTO_BOOTSTRAP_DB: "false",
      ADMIN_API_KEY: "test-admin-secret-key-for-smoke-tests-only",
      CORS_ALLOWED_ORIGINS: "https://aboud-broaster.example",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  t.after(() => {
    child.kill("SIGTERM");
  });

  await waitForServer(BASE);

  await t.test("GET /api/healthz returns ok with security headers", async () => {
    const res = await fetch(`${BASE}/api/healthz`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, { status: "ok" });
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("x-frame-options"), "DENY");
    assert.equal(res.headers.get("x-powered-by"), null);
    assert.ok(res.headers.get("strict-transport-security"));
  });

  await t.test("GET /api/readyz returns 503 when database is unreachable", async () => {
    const res = await fetch(`${BASE}/api/readyz`);
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.status, "not_ready");
  });

  await t.test("CORS blocks unauthorized origins", async () => {
    const res = await fetch(`${BASE}/api/healthz`, {
      headers: { Origin: "https://evil-attacker.example" },
    });
    assert.equal(res.headers.get("access-control-allow-origin"), null);
  });

  await t.test("CORS allows configured origin", async () => {
    const res = await fetch(`${BASE}/api/healthz`, {
      headers: { Origin: "https://aboud-broaster.example" },
    });
    assert.equal(res.headers.get("access-control-allow-origin"), "https://aboud-broaster.example");
  });

  await t.test("Admin routes reject missing or wrong x-admin-key", async () => {
    const noKey = await fetch(`${BASE}/api/admin/summary`);
    assert.equal(noKey.status, 401);

    const wrongKey = await fetch(`${BASE}/api/admin/summary`, {
      headers: { "x-admin-key": "wrong" },
    });
    assert.equal(wrongKey.status, 401);

    const wrongSameLen = await fetch(`${BASE}/api/admin/summary`, {
      headers: { "x-admin-key": "xest-admin-secret-key-for-smoke-tests-only" },
    });
    assert.equal(wrongSameLen.status, 401);
  });

  await t.test("Admin settings & inventory recipes reject unauthenticated / invalid requests", async () => {
    const settingsRes = await fetch(`${BASE}/api/admin/settings`);
    assert.equal(settingsRes.status, 401);

    const badRecipe = await fetch(`${BASE}/api/admin/inventory/recipes/not-a-number`, {
      headers: { "x-admin-key": "test-admin-secret-key-for-smoke-tests-only" },
    });
    assert.equal(badRecipe.status, 400);
  });

  await t.test("POST /api/orders rejects coordinates outside Sanaa boundary", async () => {
    const res = await fetch(`${BASE}/api/orders`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        idempotencyKey: "12345678-1234-1234-1234-123456789012",
        customer: { name: "أحمد علي", phone: "777123456", address: "عدن" },
        location: { latitude: 12.7855, longitude: 45.0187 }, // Aden (outside Sanaa)
        items: [{ productId: "broast-two-with-sides", quantity: 1 }],
      }),
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.match(body.error, /خارج نطاق التوصيل/);
  });

  await t.test("POST /api/orders validates malformed JSON cleanly with 400", async () => {
    const res = await fetch(`${BASE}/api/orders`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{invalid-json",
    });
    assert.equal(res.status, 400);
  });

  await t.test("GET /api/orders/:orderNumber/status rejects invalid order/phone", async () => {
    const res = await fetch(`${BASE}/api/orders/123/status?phone=12`);
    assert.equal(res.status, 400);
  });

  await t.test("Unknown API path returns JSON 404", async () => {
    const res = await fetch(`${BASE}/api/does-not-exist`);
    assert.equal(res.status, 404);
    const body = await res.json();
    assert.ok(body.error);
  });

  await t.test("Unified server serves storefront and SPA routes when built", async () => {
    const home = await fetch(`${BASE}/`);
    assert.equal(home.status, 200);
    assert.match(home.headers.get("content-type") || "", /text\/html/);
    const html = await home.text();
    assert.match(html, /عبود بروستر/);

    const admin = await fetch(`${BASE}/admin`);
    assert.equal(admin.status, 200);
    assert.match(admin.headers.get("content-type") || "", /text\/html/);

    const kitchen = await fetch(`${BASE}/kitchen`);
    assert.equal(kitchen.status, 200);

    const delivery = await fetch(`${BASE}/delivery`);
    assert.equal(delivery.status, 200);
  });

  await t.test("Rate limiter triggers 429 on excessive /api/staff/login requests", async () => {
    let hit429 = false;
    for (let i = 0; i < 20; i++) {
      const res = await fetch(`${BASE}/api/staff/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: "", password: "" }),
      });
      if (res.status === 429) {
        hit429 = true;
        assert.ok(res.headers.get("retry-after"));
        break;
      }
    }
    assert.equal(hit429, true, "Expected rate limiter to return HTTP 429");
  });
});
