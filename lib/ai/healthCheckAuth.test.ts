/**
 * Tests for the CRON_SECRET bearer auth (lib/ai/healthCheckAuth.ts,
 * Wave 24 Job B).
 * Run: npx tsx lib/ai/healthCheckAuth.test.ts
 * (Plain node:assert, no network, no DB. Secrets here are test-only
 * values set on process.env for this process.)
 *
 * What is pinned:
 *  - a request bearing the correct CRON_SECRET is authorised;
 *  - a request without it, or with a wrong one, is rejected when
 *    CRON_SECRET is set;
 *  - OUTREACH_CRON_SECRET is accepted too (matches
 *    lib/outreachServer.ts);
 *  - with no secret configured the bearer path is closed;
 *  - the auth check never logs anything — the secret must never
 *    appear in logs, so the module's calls must not write to the
 *    console at all.
 */
import assert from "node:assert";
import { NextRequest } from "next/server";
import {
  configuredCronSecrets,
  isCronAuthed,
  isHealthCheckAuthed,
} from "./healthCheckAuth";

const CRON = "test-cron-secret-0123456789abcdef";
const OUTREACH_CRON = "test-outreach-cron-secret-abcdef0123456789";

function bearerRequest(secret: string): NextRequest {
  return new NextRequest("http://localhost/api/ai/health-check?run=1", {
    headers: { authorization: `Bearer ${secret}` },
  });
}

function anonymousRequest(): NextRequest {
  return new NextRequest("http://localhost/api/ai/health-check");
}

async function main() {
  const savedCron = process.env.CRON_SECRET;
  const savedOutreachCron = process.env.OUTREACH_CRON_SECRET;
  const savedPasscode = process.env.OUTREACH_PASSCODE;
  delete process.env.OUTREACH_PASSCODE;
  try {
    // --- No secret configured: the bearer path is closed. ---
    delete process.env.CRON_SECRET;
    delete process.env.OUTREACH_CRON_SECRET;
    assert.deepEqual(configuredCronSecrets(), []);
    assert.equal(isCronAuthed(bearerRequest(CRON)), false);
    assert.equal(isHealthCheckAuthed(bearerRequest(CRON)), false);

    // --- Correct CRON_SECRET bearer: authorised. ---
    process.env.CRON_SECRET = CRON;
    assert.deepEqual(configuredCronSecrets(), [CRON]);
    assert.equal(isCronAuthed(bearerRequest(CRON)), true);
    assert.equal(isHealthCheckAuthed(bearerRequest(CRON)), true);

    // --- Wrong bearer, missing bearer, empty token: rejected. ---
    assert.equal(isCronAuthed(bearerRequest("wrong-secret")), false);
    assert.equal(isCronAuthed(anonymousRequest()), false);
    assert.equal(
      isCronAuthed(
        new NextRequest("http://localhost/api/ai/health-check", {
          headers: { authorization: "Bearer " },
        })
      ),
      false
    );
    // A near-miss of the same length must not authenticate
    // (constant-time compare, no prefix acceptance).
    const nearMiss = `${CRON.slice(0, -1)}X`;
    assert.equal(nearMiss.length, CRON.length);
    assert.equal(isCronAuthed(bearerRequest(nearMiss)), false);
    // A token that merely contains the secret does not authenticate.
    assert.equal(isCronAuthed(bearerRequest(`xx${CRON}`)), false);
    assert.equal(isCronAuthed(bearerRequest(`${CRON}xx`)), false);
    // A non-Bearer scheme does not authenticate.
    assert.equal(
      isCronAuthed(
        new NextRequest("http://localhost/api/ai/health-check", {
          headers: { authorization: CRON },
        })
      ),
      false
    );

    // --- OUTREACH_CRON_SECRET is accepted too (same secret the
    // drip route accepts), and the wrong one is not. ---
    process.env.OUTREACH_CRON_SECRET = OUTREACH_CRON;
    assert.deepEqual(configuredCronSecrets(), [CRON, OUTREACH_CRON]);
    assert.equal(isCronAuthed(bearerRequest(OUTREACH_CRON)), true);
    assert.equal(isCronAuthed(bearerRequest("wrong-outreach")), false);
    // The CRON_SECRET bearer still works alongside it.
    assert.equal(isCronAuthed(bearerRequest(CRON)), true);

    // --- With only OUTREACH_CRON_SECRET set, its bearer works and
    // the (unset) CRON_SECRET bearer does not. ---
    delete process.env.CRON_SECRET;
    assert.deepEqual(configuredCronSecrets(), [OUTREACH_CRON]);
    assert.equal(isCronAuthed(bearerRequest(OUTREACH_CRON)), true);
    assert.equal(isCronAuthed(bearerRequest(CRON)), false);

    // --- The auth check never logs: no console output at all
    // while checking correct, wrong and missing bearers, so the
    // secret can never leak into logs through this module. ---
    const calls: string[] = [];
    const origLog = console.log;
    const origError = console.error;
    const origWarn = console.warn;
    console.log = (...args: unknown[]) => {
      calls.push(`log:${args.join(" ")}`);
    };
    console.error = (...args: unknown[]) => {
      calls.push(`error:${args.join(" ")}`);
    };
    console.warn = (...args: unknown[]) => {
      calls.push(`warn:${args.join(" ")}`);
    };
    try {
      isCronAuthed(bearerRequest(OUTREACH_CRON));
      isCronAuthed(bearerRequest("wrong-secret"));
      isCronAuthed(anonymousRequest());
      isHealthCheckAuthed(bearerRequest(OUTREACH_CRON));
    } finally {
      console.log = origLog;
      console.error = origError;
      console.warn = origWarn;
    }
    assert.deepEqual(calls, []);
  } finally {
    if (savedCron !== undefined) process.env.CRON_SECRET = savedCron;
    else delete process.env.CRON_SECRET;
    if (savedOutreachCron !== undefined)
      process.env.OUTREACH_CRON_SECRET = savedOutreachCron;
    else delete process.env.OUTREACH_CRON_SECRET;
    if (savedPasscode !== undefined)
      process.env.OUTREACH_PASSCODE = savedPasscode;
    else delete process.env.OUTREACH_PASSCODE;
  }

  console.log("healthCheckAuth.test.ts: all assertions passed");
}

void main();
