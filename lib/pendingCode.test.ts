/**
 * Wave 43 Job H — pending scanned/typed code through sign-in.
 * Run: npx tsx lib/pendingCode.test.ts
 */
import assert from "node:assert";
import {
  PENDING_CLASS_CODE_KEY,
  PENDING_CODE_MAX_AGE_MS,
  clearPendingClassCode,
  decidePendingBind,
  parsePendingCode,
  pendingAfterBindAttempt,
  pendingCodeFromUrl,
  pendingCodeRedirectUrl,
  pendingCodeUrlParam,
  readPendingClassCode,
  savePendingClassCode,
  savePendingCode,
  stripPendingCodeParams,
} from "./pendingCode";
import {
  readPendingSignupCode,
  savePendingSignupCode,
} from "./signupCode";

let checks = 0;
function check(name: string, fn: () => void) {
  fn();
  checks += 1;
  console.log(`ok - ${name}`);
}
function fakeStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

// --- Parsing: class / role (all 4 + principal) / scholar / vip ---
check("class code parses as class (real format ALGEBRA-P2)", () => {
  assert.deepEqual(parsePendingCode("ALGEBRA-P2"), {
    kind: "class",
    code: "ALGEBRA-P2",
  });
  assert.deepEqual(parsePendingCode("algebra-p2"), {
    kind: "class",
    code: "ALGEBRA-P2",
  });
  // No CLS-XXXXXX format exists in the codebase, but a CLS token
  // fits the real class-code format and still parses as a class.
  assert.deepEqual(parsePendingCode("CLS-AB12CD"), {
    kind: "class",
    code: "CLS-AB12CD",
  });
});

check("role codes parse with their role, aliases included", () => {
  assert.deepEqual(parsePendingCode("MENLO-STUDENT-7392"), {
    kind: "role",
    code: "MENLO-STUDENT-7392",
    role: "student",
  });
  assert.deepEqual(parsePendingCode("MENLO-TEACHER-4821"), {
    kind: "role",
    code: "MENLO-TEACHER-4821",
    role: "teacher",
  });
  assert.deepEqual(parsePendingCode("MENLO-ADMIN-1234"), {
    kind: "role",
    code: "MENLO-ADMIN-1234",
    role: "administration",
  });
  assert.deepEqual(parsePendingCode("MENLO-TECH-1234"), {
    kind: "role",
    code: "MENLO-TECH-1234",
    role: "tech_department",
  });
  assert.equal(parsePendingCode("STU-AB12").kind, "role");
  assert.equal(
    (parsePendingCode("TCH-AB12") as { role?: string }).role,
    "teacher",
  );
  assert.equal(
    (parsePendingCode("ADM-AB12") as { role?: string }).role,
    "administration",
  );
  assert.equal(
    (parsePendingCode("TECH-AB12") as { role?: string }).role,
    "tech_department",
  );
});

check("scholar and vip codes parse", () => {
  assert.deepEqual(parsePendingCode("SCH-ABCD-1234"), {
    kind: "scholar",
    code: "SCHOLAR-ABCD-1234",
  });
  assert.equal(parsePendingCode("MENLO-VIP30").kind, "vip");
});

check("QR URL payloads unwrap by param", () => {
  assert.deepEqual(
    parsePendingCode("https://studysmart-tau.vercel.app/?section=tasks&classCode=ALGEBRA-P2"),
    { kind: "class", code: "ALGEBRA-P2" },
  );
  assert.deepEqual(
    parsePendingCode("https://studysmart-tau.vercel.app/?code=MENLO-TEACHER-4821"),
    { kind: "role", code: "MENLO-TEACHER-4821", role: "teacher" },
  );
  assert.equal(
    parsePendingCode("https://studysmart-tau.vercel.app/").kind,
    "invalid",
  );
  assert.equal(parsePendingCode("!!").kind, "invalid");
  assert.equal(parsePendingCode("").kind, "invalid");
});

// --- URL round-trip ---
check("landing URL carries the pending code", () => {
  assert.deepEqual(pendingCodeFromUrl("?section=tasks&classCode=ALGEBRA-P2"), {
    kind: "class",
    code: "ALGEBRA-P2",
  });
  assert.deepEqual(pendingCodeFromUrl("?code=STU-AB12"), {
    kind: "role",
    code: "STU-AB12",
    role: "student",
  });
  assert.equal(pendingCodeFromUrl("?section=tasks"), null);
  // An OAuth provider return code is not ours: never saved/stripped.
  assert.equal(pendingCodeFromUrl("?code=9f2c1a7e-44b1-4c2a-9d3e-0123456789ab"), null);
  assert.equal(pendingCodeFromUrl("?code=ALGEBRA-P2"), null);
  assert.equal(pendingCodeFromUrl("?classCode=!!"), null);
});

check("OAuth redirect URL round-trips the code param", () => {
  const pending = { kind: "class", code: "ALGEBRA-P2" } as const;
  const url = pendingCodeRedirectUrl("https://studysmart-tau.vercel.app", pending);
  assert.equal(url, "https://studysmart-tau.vercel.app/?classCode=ALGEBRA-P2");
  // And the landing side reads exactly that back.
  assert.deepEqual(pendingCodeFromUrl(new URL(url).search), pending);
  const role = { kind: "role", code: "MENLO-TEACHER-4821", role: "teacher" } as const;
  assert.deepEqual(pendingCodeUrlParam(role), {
    name: "code",
    value: "MENLO-TEACHER-4821",
  });
  assert.equal(
    pendingCodeRedirectUrl("https://studysmart-tau.vercel.app", null),
    "https://studysmart-tau.vercel.app",
  );
  assert.equal(pendingCodeRedirectUrl("not a url", pending), "not a url");
});

check("code params strip after saving, other params stay", () => {
  assert.equal(
    stripPendingCodeParams(
      "https://studysmart-tau.vercel.app/?section=tasks&classCode=ALGEBRA-P2&code=X",
    ),
    "https://studysmart-tau.vercel.app/?section=tasks",
  );
});

// --- Storage: save / read / expiry / tamper / clear ---
check("pending class code survives storage round-trip", () => {
  const storage = fakeStorage();
  const now = 1_700_000_000_000;
  assert.equal(savePendingClassCode(storage, "algebra-p2", now), true);
  assert.equal(readPendingClassCode(storage, now + 1000), "ALGEBRA-P2");
  clearPendingClassCode(storage);
  assert.equal(readPendingClassCode(storage, now), null);
});

check("expired pending class code is cleared, never returned", () => {
  const storage = fakeStorage();
  const now = 1_700_000_000_000;
  savePendingClassCode(storage, "ALGEBRA-P2", now);
  assert.equal(
    readPendingClassCode(storage, now + PENDING_CODE_MAX_AGE_MS + 1),
    null,
  );
  assert.equal(storage.map.has(PENDING_CLASS_CODE_KEY), false);
});

check("tampered pending class code is cleared", () => {
  const storage = fakeStorage();
  storage.setItem(PENDING_CLASS_CODE_KEY, JSON.stringify({ code: "!!", at: 1 }));
  assert.equal(readPendingClassCode(storage, 2), null);
  assert.equal(storage.map.has(PENDING_CLASS_CODE_KEY), false);
  storage.setItem(PENDING_CLASS_CODE_KEY, "not json");
  assert.equal(readPendingClassCode(storage, 2), null);
});

check("pending signup code expiry clears too", () => {
  const storage = fakeStorage();
  const now = 1_700_000_000_000;
  savePendingSignupCode(
    storage,
    { code: "MENLO-TEACHER-4821", kind: "role", role: "teacher" },
    now,
  );
  assert.equal(readPendingSignupCode(storage, now + 1000)?.code, "MENLO-TEACHER-4821");
  assert.equal(
    readPendingSignupCode(storage, now + PENDING_CODE_MAX_AGE_MS + 1),
    null,
  );
  assert.equal(storage.map.size, 0);
});

check("savePendingCode routes class vs signup stores", () => {
  const storage = fakeStorage();
  const saved: unknown[] = [];
  assert.equal(
    savePendingCode(storage, { kind: "class", code: "ALGEBRA-P2" }, (p) => {
      saved.push(p);
      return true;
    }),
    true,
  );
  assert.equal(readPendingClassCode(storage), "ALGEBRA-P2");
  assert.equal(
    savePendingCode(
      storage,
      { kind: "role", code: "MENLO-TEACHER-4821", role: "teacher" },
      (p) => {
        saved.push(p);
        return true;
      },
    ),
    true,
  );
  assert.deepEqual(saved, [
    { code: "MENLO-TEACHER-4821", kind: "role", role: "teacher" },
  ]);
});

// --- Bind decision ---
check("bind decision: wait signed-out, bind signed-in, none empty", () => {
  const pending = { kind: "class", code: "ALGEBRA-P2" } as const;
  assert.deepEqual(decidePendingBind({ pending, signedIn: false }), {
    action: "wait-for-sign-in",
    pending,
  });
  assert.deepEqual(decidePendingBind({ pending, signedIn: true }), {
    action: "bind",
    pending,
  });
  assert.deepEqual(decidePendingBind({ pending: null, signedIn: true }), {
    action: "none",
  });
});

check("final answer clears pending, network failure keeps it", () => {
  assert.equal(pendingAfterBindAttempt({ ok: true }), "clear");
  assert.equal(pendingAfterBindAttempt({ ok: false }), "clear");
  assert.equal(
    pendingAfterBindAttempt({ ok: false, networkError: true }),
    "keep",
  );
});

check("Job T: CLS/STU/TCH/ADM/TECH persist + OAuth return-url round-trip, bind without a second scan", () => {
  const cases = [
    "CLS-AB12CD",
    "STU-AB12",
    "TCH-AB12",
    "ADM-AB12",
    "TECH-AB12",
  ];
  for (const codeText of cases) {
    const storage = fakeStorage();
    const parsed = parsePendingCode(codeText);
    assert.notEqual(parsed.kind, "invalid", codeText);
    if (parsed.kind === "invalid") continue;
    // Saved pending before sign-in (localStorage half).
    assert.equal(
      savePendingCode(storage, parsed, (pending) =>
        savePendingSignupCode(storage, pending),
      ),
      true,
      codeText,
    );
    // Carried through the OAuth redirect in the return URL, and
    // read back on landing exactly as saved — no second scan.
    const redirect = pendingCodeRedirectUrl(
      "https://studysmart-tau.vercel.app",
      parsed,
    );
    assert.deepEqual(
      pendingCodeFromUrl(new URL(redirect).search),
      parsed,
      codeText,
    );
    // The stored copy is still there after the redirect, and the
    // bind decision fires as soon as the account is signed in.
    const stored =
      parsed.kind === "class"
        ? readPendingClassCode(storage)
        : readPendingSignupCode(storage)?.code;
    assert.equal(stored, parsed.code, codeText);
    assert.equal(
      decidePendingBind({ pending: parsed, signedIn: false }).action,
      "wait-for-sign-in",
    );
    assert.equal(
      decidePendingBind({ pending: parsed, signedIn: true }).action,
      "bind",
    );
  }
});

console.log(`\n${checks} checks passed.`);
