/**
 * Tests for the health-check endpoint gating + run loading
 * (lib/ai/healthCheckAuth.ts, lib/ai/healthCheck.ts).
 * Run: npx tsx --test lib/ai/healthCheck.test.ts
 * (Plain node:assert, no network, no DB — with no Supabase env
 * vars set, loadLatestRun falls back to the in-memory run, which
 * is null before any run has happened.)
 */
import assert from "node:assert";
import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { isHealthCheckAuthed } from "./healthCheckAuth";
import { getLastRun, loadLatestRun, loadOpenAlerts } from "./healthCheck";
import { OUTREACH_COOKIE } from "../outreachAuth";

const PASSCODE = "test-founder-passcode";
const CRON_SECRET = "test-cron-secret";

function authedCookieRequest(): NextRequest {
  const hash = createHash("sha256").update(PASSCODE, "utf8").digest("hex");
  return new NextRequest("http://localhost/api/ai/health-check", {
    headers: { cookie: `${OUTREACH_COOKIE}=${hash}` },
  });
}

function bearerRequest(secret: string): NextRequest {
  return new NextRequest("http://localhost/api/ai/health-check?run=1", {
    headers: { authorization: `Bearer ${secret}` },
  });
}

async function main() {
  process.env.OUTREACH_PASSCODE = PASSCODE;
  process.env.CRON_SECRET = CRON_SECRET;

  // --- No cookie, no bearer: not authed (the 403 path). ---
  const anonymous = new NextRequest("http://localhost/api/ai/health-check");
  assert.equal(isHealthCheckAuthed(anonymous), false);

  // --- Wrong cookie: not authed. ---
  const wrongCookie = new NextRequest("http://localhost/api/ai/health-check", {
    headers: { cookie: `${OUTREACH_COOKIE}=${"00".repeat(32)}` },
  });
  assert.equal(isHealthCheckAuthed(wrongCookie), false);

  // --- Right founder cookie: authed. ---
  assert.equal(isHealthCheckAuthed(authedCookieRequest()), true);

  // --- Cron bearer: authed for the daily run; wrong bearer is not. ---
  assert.equal(isHealthCheckAuthed(bearerRequest(CRON_SECRET)), true);
  assert.equal(isHealthCheckAuthed(bearerRequest("wrong-secret")), false);

  // --- With no CRON_SECRET configured, the bearer path is closed. ---
  delete process.env.CRON_SECRET;
  assert.equal(isHealthCheckAuthed(bearerRequest(CRON_SECRET)), false);
  // The founder cookie still works without a cron secret.
  assert.equal(isHealthCheckAuthed(authedCookieRequest()), true);
  process.env.CRON_SECRET = CRON_SECRET;

  // --- With no passcode configured, the cookie path is closed. ---
  delete process.env.OUTREACH_PASSCODE;
  assert.equal(isHealthCheckAuthed(authedCookieRequest()), false);
  // The cron bearer still works without a passcode.
  assert.equal(isHealthCheckAuthed(bearerRequest(CRON_SECRET)), true);
  process.env.OUTREACH_PASSCODE = PASSCODE;

  // --- No run yet: no stored run, honestly null (never a fabricated pass). ---
  assert.equal(getLastRun(), null);
  assert.equal(await loadLatestRun(), null);

  // --- No run yet: no open alerts either (never a fabricated alert). ---
  assert.deepEqual(await loadOpenAlerts(), []);

  delete process.env.OUTREACH_PASSCODE;
  delete process.env.CRON_SECRET;

  console.log("healthCheck.test.ts: all assertions passed");
}

void main();
