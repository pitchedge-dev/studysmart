/**
 * Tests pinning the AI-wiring rule (Wave 17 Job 1): EVERY AI-calling
 * route resolves through lib/ai — dispatch + serviceModels /
 * serviceVisionModels + attemptWithService — and NO route calls a
 * provider directly, imports a provider SDK, or resolves models
 * itself via lib/providers.ts.
 *
 * This is the audit the user asked for on Dec 8 ("I don't think our
 * AIs are published, I still think the old APIs are published"):
 * the branch's AI wiring is genuinely the per-section services, not
 * a relabel of direct provider calls. If a future route bypasses
 * the services, this test fails before it can ship.
 *
 * Run: npx tsx --test lib/ai/routeWiring.test.ts
 * (Plain node:assert, no network — it reads route source files.)
 *
 * What is allowed in a route file:
 * - dispatch() from "@/lib/ai/dispatcher" (tier choice per service)
 * - serviceModels() / serviceVisionModels() / acquireServiceSlot() /
 *   attemptWithService() / stripModelLabels() from "@/lib/ai/run"
 * - getCached() / setCached() from "@/lib/ai/cache"
 * - generateText() / generateObjectSafe() ONLY as the callback
 *   passed to attemptWithService() (the call is recorded, breaker-
 *   checked and health-tracked there — never bare)
 * - the error/label helpers from "@/lib/providers" (or its
 *   "@/lib/gemini" re-export shim): modelLabel (server logs only),
 *   isOverloadedError / isRetryableProviderError / isTimeoutError,
 *   MISSING_KEY_MESSAGE, OVERLOADED_MESSAGE, safeErrorDetail.
 *   Model resolution (getModelsFor / getModels / …) is NOT on that
 *   list: it lives in lib/ai/run.ts, behind the service registry.
 *
 * If a test here fails after a route change, the fix is to rewire
 * the route through its service — never to weaken the lists below.
 */
import assert from "node:assert";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { AI_SERVICES } from "./services";

const HERE = dirname(fileURLToPath(import.meta.url));
const API_DIR = join(HERE, "..", "..", "app", "api");

/** Recursively collect every route.ts under app/api. */
function collectRoutes(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) collectRoutes(full, out);
    else if (entry === "route.ts") out.push(full);
  }
  return out;
}

/** Provider SDK packages: no route may import one. */
const PROVIDER_SDK_IMPORT =
  /from\s+["'](openai|@google\/generative-ai|cohere-ai|groq-sdk|@anthropic-ai\/sdk|@huggingface\/inference|@mistralai\/mistralai|@sarvam|@ai-sdk\/google|@ai-sdk\/openai|@ai-sdk\/cohere|@ai-sdk\/groq)["']/;

/** Provider hosts: no route may fetch one directly. */
const PROVIDER_HOST =
  /generativelanguage\.googleapis\.com|api\.openai\.com|api\.cohere\.com|api\.groq\.com|api\.sarvam\.ai|pollinations\.ai|api\.openrouter\.ai|api\.aimlapi\.com|api\.cerebras\.ai|api\.deepseek\.com|api\.nvidia\.com|api\.novita\.ai|api\.siliconflow\.cn|api\.zhipuai\.cn|dashscope\.aliyuncs\.com|api\.upstage\.ai|api\.minimax\.chat|api\.moonshot\.ai|api\.sambanova\.ai|api\.cloudflare\.com|api\.ai21\.com|api\.huggingface\.co|inference\.huggingface\.co/;

/** Direct model resolution: only lib/ai/run.ts may call these. */
const DIRECT_MODEL_RESOLUTION =
  /\bgetModelsFor\s*\(|\bgetModels\s*\(|\bgetLiteModels\s*\(|\bgetVisionModels\s*\(|\bgetModel\s*\(/;

/** runService is lib/ai-internal (used by healthCheck probes); routes
 *  go through attemptWithService, which records the attempt. */
const DIRECT_RUN_SERVICE = /\brunService\s*\(/;

/** The only names a route may import from lib/providers (or the
 *  lib/gemini re-export shim): log labels + error helpers. */
const ALLOWED_PROVIDER_IMPORTS = new Set([
  "modelLabel",
  "isOverloadedError",
  "isRetryableProviderError",
  "isTimeoutError",
  "MISSING_KEY_MESSAGE",
  "OVERLOADED_MESSAGE",
  "safeErrorDetail",
  "GenerationCategory",
]);

/** Service ids a route may name, from the registry itself. */
const SERVICE_IDS = new Set(AI_SERVICES.map((s) => s.id));

/** serviceId: "…" / serviceModels("…" / serviceVisionModels("…" /
 *  acquireServiceSlot("…" / attemptWithService("…" /
 *  getCached("…" / setCached("…" — every literal must be registered. */
const SERVICE_ID_USE =
  /(?:serviceId:\s*"|serviceModels\(\s*"|serviceVisionModels\(\s*"|acquireServiceSlot\(\s*"|attemptWithService\(\s*"|getCached\(\s*"|setCached\(\s*")([a-z][a-z0-9-]*)/g;

function importedNames(source: string, modulePath: string): string[] {
  const out: string[] = [];
  const re = new RegExp(
    `import\\s*\\{([^}]*)\\}\\s*from\\s*["']${modulePath.replace(/\//g, "\\/")}["']`,
    "g"
  );
  for (const m of source.matchAll(re)) {
    for (const raw of (m[1] ?? "").split(",")) {
      const name = raw
        .trim()
        .replace(/^type\s+/, "")
        .split(/\s+as\s+/)[0]
        ?.trim();
      if (name) out.push(name);
    }
  }
  return out;
}

async function main() {
  const routes = collectRoutes(API_DIR);
  assert.ok(
    routes.length >= 20,
    `expected 20+ API routes, found ${routes.length} — the walk is broken, not the wiring`
  );

  let aiRoutes = 0;
  for (const file of routes) {
    const rel = file.slice(API_DIR.length + 1);
    const source = readFileSync(file, "utf8");

    assert.ok(
      !PROVIDER_SDK_IMPORT.test(source),
      `${rel} imports a provider SDK directly — resolve through lib/ai`
    );
    assert.ok(
      !PROVIDER_HOST.test(source),
      `${rel} fetches a provider host directly — resolve through lib/ai`
    );
    assert.ok(
      !DIRECT_MODEL_RESOLUTION.test(source),
      `${rel} resolves models directly (getModels*) — use serviceModels() from lib/ai/run`
    );
    assert.ok(
      !DIRECT_RUN_SERVICE.test(source),
      `${rel} calls runService() directly — use attemptWithService() from lib/ai/run`
    );

    for (const mod of ["@/lib/providers", "@/lib/gemini"]) {
      for (const name of importedNames(source, mod)) {
        assert.ok(
          ALLOWED_PROVIDER_IMPORTS.has(name),
          `${rel} imports "${name}" from ${mod} — only log labels and error helpers may come from lib/providers; model resolution lives in lib/ai/run`
        );
      }
    }

    const callsAI =
      /\bgenerateText\s*\(|\bgenerateObject\s*\(|\bgenerateObjectSafe\s*\(/.test(
        source
      );
    if (callsAI) {
      aiRoutes += 1;
      assert.ok(
        /attemptWithService/.test(source) &&
          /from\s*["']@\/lib\/ai\/run["']/.test(source),
        `${rel} calls an AI generate function without attemptWithService from lib/ai/run — every provider call must go through the service wrapper`
      );
      assert.ok(
        /serviceModels\s*\(|serviceVisionModels\s*\(/.test(source),
        `${rel} calls an AI generate function without serviceModels()/serviceVisionModels() — models must come from the service chain, never a literal`
      );
    }

    for (const m of source.matchAll(SERVICE_ID_USE)) {
      assert.ok(
        SERVICE_IDS.has(m[1] ?? ""),
        `${rel} names unregistered service "${m[1]}" — add it to lib/ai/services.ts or fix the id`
      );
    }
  }

  assert.ok(
    aiRoutes >= 20,
    `expected 20+ AI-calling routes, found ${aiRoutes} — the generate-call scan is broken, not the wiring`
  );

  console.log(
    `routeWiring: all assertions passed (${routes.length} routes scanned, ${aiRoutes} AI-calling, all through lib/ai)`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
