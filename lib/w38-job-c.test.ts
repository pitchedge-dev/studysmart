/**
 * Wave 38 Job C tests (Dec 11 2026) — 7 critical fixes audit
 * (item 7 is Job B): portal guards, Google OAuth honesty, sign-up
 * code parsing, unlimited-count batched uploads, mobile nav
 * budgets, name filter.
 * Run: npx tsx lib/w38-job-c.test.ts
 */
import assert from "node:assert";
import {
  canAccessPortalPath,
  canSeeFounderAdminLink,
  canSeeTeacherPortalLinks,
  portalForPath,
  studentRedirectForPath,
  visibleVersionSwitchOptions,
} from "./portalGuard";
import { visibleNavGroups } from "./navGroups";
import { isOAuthProviderEnabled, oauthProviderStatus } from "./authProviders";
import {
  extractCodeFromQrText,
  parseSignupCode,
  readPendingSignupCode,
  savePendingSignupCode,
  clearPendingSignupCode,
} from "./signupCode";
import {
  batchErrorMessage,
  batchProgressPercent,
  chunkByCharBudget,
  pickCompressionStep,
  processFilesInBatch,
} from "./imageUploadBatch";
import { normalizeChatAttachments, validateAttachmentFile } from "./homeworkUploads";
import { parseGameImages } from "./arenaGenerate";
import {
  checkNameAllowed,
  isNameAllowed,
  safeDisplayName,
  squashNameForFilter,
} from "./nameFilter";
import { mainHeaderRow1Fits, MOBILE_NAV_CHECK_WIDTHS_PX } from "./mobileNav";

let passed = 0;
function check(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed++;
      console.log(`ok - ${name}`);
    })
    .catch((e) => {
      console.error(`FAIL - ${name}\n  ${(e as Error).message}`);
      process.exitCode = 1;
    });
}

async function main() {
  // 1) Portal guards -------------------------------------------------
  await check("portalForPath covers real routes + /teacher /tech /admin aliases", () => {
    assert.strictEqual(portalForPath("/school-admin"), "teacher");
    assert.strictEqual(portalForPath("/school-admin?tab=tracker"), "teacher");
    assert.strictEqual(portalForPath("/teacher"), "teacher");
    assert.strictEqual(portalForPath("/school-admin/executive"), "executive");
    assert.strictEqual(portalForPath("/school-admin/tech"), "tech");
    assert.strictEqual(portalForPath("/tech"), "tech");
    assert.strictEqual(portalForPath("/admin"), "founder-admin");
    assert.strictEqual(portalForPath("/admin/outreach"), "founder-admin");
    assert.strictEqual(portalForPath("/admin/name-flags"), "founder-admin");
    assert.strictEqual(portalForPath("/"), null);
    assert.strictEqual(portalForPath("/schools"), null);
  });

  await check("students are blocked from every portal and redirected to Study Hub", () => {
    for (const path of ["/teacher", "/school-admin", "/school-admin/executive", "/tech", "/school-admin/tech", "/admin", "/admin/outreach"]) {
      assert.strictEqual(canAccessPortalPath(path, "student"), false, path);
      assert.strictEqual(studentRedirectForPath(path, "student"), "/", path);
    }
    // Even a founder cookie never opens /admin for a student role.
    assert.strictEqual(canAccessPortalPath("/admin", "student", { founderAuthed: true }), false);
  });

  await check("staff keep their portals; wrong-staff stays blocked without student redirect", () => {
    assert.strictEqual(canAccessPortalPath("/school-admin", "teacher"), true);
    assert.strictEqual(canAccessPortalPath("/school-admin", "school_admin"), true);
    assert.strictEqual(canAccessPortalPath("/school-admin", "tech_department"), true);
    assert.strictEqual(canAccessPortalPath("/school-admin/executive", "school_admin"), true);
    assert.strictEqual(canAccessPortalPath("/school-admin/executive", "teacher"), false);
    assert.strictEqual(studentRedirectForPath("/school-admin/executive", "teacher"), null);
    assert.strictEqual(canAccessPortalPath("/school-admin/tech", "tech_department"), true);
    assert.strictEqual(canAccessPortalPath("/school-admin/tech", "teacher"), false);
    assert.strictEqual(canAccessPortalPath("/admin/outreach", "teacher", { founderAuthed: true }), true);
    assert.strictEqual(canAccessPortalPath("/admin/outreach", "teacher"), false);
    assert.strictEqual(canAccessPortalPath("/", "student"), true);
    assert.strictEqual(canAccessPortalPath("/school-admin", null), false);
  });

  await check("teacher/founder links: fail-closed, student veto, pending hidden", () => {
    const base = { versionSettled: true };
    assert.strictEqual(canSeeTeacherPortalLinks({ ...base, membershipRole: "student" }), false);
    assert.strictEqual(canSeeTeacherPortalLinks({ ...base, membershipRole: "student", storedSiteVersion: "teacher" }), false);
    assert.strictEqual(canSeeTeacherPortalLinks({ ...base, membershipRole: null }), false);
    assert.strictEqual(canSeeTeacherPortalLinks({ membershipRole: "teacher", versionSettled: false }), false);
    assert.strictEqual(canSeeTeacherPortalLinks({ ...base, membershipRole: "teacher" }), true);
    assert.strictEqual(canSeeTeacherPortalLinks({ ...base, onboardingRole: "administration" }), true);
    assert.strictEqual(canSeeTeacherPortalLinks({ ...base, storedSiteVersion: "teacher" }), true);
    assert.strictEqual(canSeeTeacherPortalLinks({ ...base, membershipRole: "teacher", pendingTeacher: true }), false);
    assert.strictEqual(canSeeFounderAdminLink({ ...base, membershipRole: "student" }), false);
    assert.strictEqual(canSeeFounderAdminLink({ ...base, membershipRole: "school_admin" }), true);
  });

  await check("nav: Teacher group hidden by default, shown only for staff flag", () => {
    assert.ok(!visibleNavGroups(undefined, true).some((g) => g.id === "teacher"));
    assert.ok(!visibleNavGroups(undefined, false).some((g) => g.id === "teacher"));
    assert.ok(
      visibleNavGroups(undefined, true, { canSeeTeacherPortal: true }).some(
        (g) => g.id === "teacher",
      ),
    );
    // No /school-admin href leaks into the default (student) nav.
    const hrefs = visibleNavGroups(undefined, true).flatMap((g) =>
      g.items.map((i) => i.href ?? ""),
    );
    assert.ok(!hrefs.some((h) => h.startsWith("/school-admin")));
  });

  await check("version switcher: students never offered Teacher", () => {
    assert.deepStrictEqual(
      visibleVersionSwitchOptions(["student", "teacher", "free"], { membershipRole: "student" }),
      ["student", "free"],
    );
    assert.deepStrictEqual(
      visibleVersionSwitchOptions(["student", "teacher", "free"], { onboardingRole: "student" }),
      ["student", "free"],
    );
    assert.deepStrictEqual(
      visibleVersionSwitchOptions(["student", "teacher", "free"], { membershipRole: "teacher" }),
      ["student", "teacher", "free"],
    );
  });

  // 2) Google OAuth honesty -------------------------------------------
  await check("OAuth: not connected unless flag is exactly 'true'", () => {
    assert.strictEqual(isOAuthProviderEnabled("google", {} as NodeJS.ProcessEnv), false);
    assert.strictEqual(
      isOAuthProviderEnabled("google", { NEXT_PUBLIC_OAUTH_GOOGLE_ENABLED: "1" } as unknown as NodeJS.ProcessEnv),
      false,
    );
    assert.strictEqual(
      oauthProviderStatus("google", { NEXT_PUBLIC_OAUTH_GOOGLE_ENABLED: "true" } as unknown as NodeJS.ProcessEnv),
      "ready",
    );
    assert.strictEqual(oauthProviderStatus("google", {} as NodeJS.ProcessEnv), "not-connected");
  });

  // 3) Sign-up code parsing -------------------------------------------
  await check("signup codes: scholar both spellings, role formats, aliases, VIP", () => {
    assert.deepStrictEqual(parseSignupCode("SCHOLAR-ABCD-1234"), { kind: "scholar", code: "SCHOLAR-ABCD-1234" });
    assert.deepStrictEqual(parseSignupCode("sch-abcd-1234"), { kind: "scholar", code: "SCHOLAR-ABCD-1234" });
    assert.deepStrictEqual(parseSignupCode("MENLO-TEACHER-4821"), { kind: "role", code: "MENLO-TEACHER-4821", role: "teacher" });
    assert.deepStrictEqual(parseSignupCode("test-student-1001"), { kind: "role", code: "TEST-STUDENT-1001", role: "student" });
    assert.deepStrictEqual(parseSignupCode("TEST-ADMIN-1003"), { kind: "role", code: "TEST-ADMIN-1003", role: "administration" });
    assert.deepStrictEqual(parseSignupCode("TEST-TECH-1004"), { kind: "role", code: "TEST-TECH-1004", role: "tech_department" });
    assert.deepStrictEqual(parseSignupCode("TEST-PRINCIPAL-1005"), { kind: "role", code: "TEST-PRINCIPAL-1005", role: "administration" });
    assert.deepStrictEqual(parseSignupCode("FREETRIAL-TEST-001"), { kind: "role", code: "FREETRIAL-TEST-001", role: "teacher" });
    assert.deepStrictEqual(parseSignupCode("STU-4821"), { kind: "role", code: "STU-4821", role: "student" });
    assert.deepStrictEqual(parseSignupCode("TCH-4821"), { kind: "role", code: "TCH-4821", role: "teacher" });
    assert.deepStrictEqual(parseSignupCode("ADM-4821"), { kind: "role", code: "ADM-4821", role: "administration" });
    assert.deepStrictEqual(parseSignupCode("TECH-4821"), { kind: "role", code: "TECH-4821", role: "tech_department" });
    assert.deepStrictEqual(parseSignupCode("MENLO-VIP30"), { kind: "vip", code: "MENLO-VIP30" });
  });

  await check("signup codes: invalid shapes are plain errors, never a role", () => {
    for (const bad of ["", "hello", "SCH-1234", "VIP30", "MENLO-TEACHER", "??"]) {
      const parsed = parseSignupCode(bad);
      assert.strictEqual(parsed.kind, "invalid", bad);
    }
  });

  await check("QR payloads: URL ?code= unwraps, bare link is not a code", () => {
    assert.strictEqual(
      extractCodeFromQrText("https://studysmart-tau.vercel.app/?code=MENLO-TEACHER-4821"),
      "MENLO-TEACHER-4821",
    );
    assert.strictEqual(extractCodeFromQrText("https://example.com/"), "");
    assert.strictEqual(extractCodeFromQrText("MENLO-TEACHER-4821"), "MENLO-TEACHER-4821");
    assert.deepStrictEqual(
      parseSignupCode("https://x.app/?join=SCH-ABCD-1234"),
      { kind: "scholar", code: "SCHOLAR-ABCD-1234" },
    );
  });

  await check("pending signup code survives storage round-trip, tamper rejected", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    assert.strictEqual(
      savePendingSignupCode(storage, { code: "MENLO-TEACHER-4821", kind: "role", role: "teacher" }),
      true,
    );
    assert.deepStrictEqual(readPendingSignupCode(storage), {
      code: "MENLO-TEACHER-4821",
      kind: "role",
      role: "teacher",
    });
    clearPendingSignupCode(storage);
    assert.strictEqual(readPendingSignupCode(storage), null);
    store.set("studysmart-pending-signup-code-v1", JSON.stringify({ code: "junk", kind: "role", at: Date.now() }));
    assert.strictEqual(readPendingSignupCode(storage), null);
  });

  // 4) Uploads ---------------------------------------------------------
  await check("chunkByCharBudget: order kept, budget respected, oversized own batch", () => {
    const items = [10, 10, 10, 100, 5].map((n, i) => ({ i, n }));
    const batches = chunkByCharBudget(items, (x) => x.n, 25);
    assert.deepStrictEqual(batches.map((b) => b.map((x) => x.i)), [[0, 1], [2], [3], [4]]);
    assert.deepStrictEqual(chunkByCharBudget([], (x: number) => x), []);
  });

  await check("compression ladder picks first fitting step", () => {
    assert.strictEqual(pickCompressionStep([500_000]).fits, true);
    assert.strictEqual(pickCompressionStep([900_000, 700_000, 500_000]).index, 2);
    assert.strictEqual(pickCompressionStep([900_000]).index, 1);
  });

  await check("processFilesInBatch: progress + every file accounted for", async () => {
    const seen: number[] = [];
    const files = [{ name: "a.png" }, { name: "b.png" }, { name: "c.png" }];
    const { values, errors } = await processFilesInBatch(
      files,
      async (f) =>
        f.name === "b.png" ? { error: `The file "${f.name}" couldn't be read.` } : { value: f.name },
      (p) => seen.push(p.percent),
    );
    assert.deepStrictEqual(values, ["a.png", "c.png"]);
    assert.strictEqual(errors.length, 1);
    assert.ok(batchErrorMessage(errors)?.includes("b.png"));
    assert.deepStrictEqual(seen, [0, 33, 67, 100]);
    assert.strictEqual(batchProgressPercent(0, 0), 100);
  });

  await check("no count/size caps: 25 attachments validate, huge image type ok", () => {
    const many = Array.from({ length: 25 }, (_, i) => ({
      kind: "image",
      name: `p${i}.jpg`,
      dataUrl: `data:image/jpeg;base64,${"A".repeat(200)}`,
    }));
    const { attachments, error } = normalizeChatAttachments(many);
    assert.strictEqual(error, null);
    assert.strictEqual(attachments.length, 25);
    assert.strictEqual(
      validateAttachmentFile({ name: "huge.jpg", size: 80 * 1024 * 1024, type: "image/jpeg" }),
      null,
    );
    // Total-batch budget is the honest limit, plainly worded.
    const oversized = normalizeChatAttachments([
      { kind: "image", name: "a.jpg", dataUrl: `data:image/jpeg;base64,${"A".repeat(3_900_000)}` },
    ]);
    assert.ok(oversized.error?.includes("one batch"));
    // Arena: 25 images kept, invalid entry plainly errored.
    const game = parseGameImages({
      images: Array.from({ length: 25 }, (_, i) => `data:image/png;base64,AAA${i}`),
    });
    assert.strictEqual(game.images.length, 25);
    assert.ok(parseGameImages({ images: ["nope"] }).error);
  });

  // 5) Mobile nav -------------------------------------------------------
  await check("mobile header row fits phone widths (single row)", () => {
    for (const w of MOBILE_NAV_CHECK_WIDTHS_PX) {
      assert.ok(mainHeaderRow1Fits(w), `${w}px`);
    }
  });

  // 6) Name filter --------------------------------------------------------
  await check("name filter blocks plain profanity/slurs", () => {
    for (const bad of ["fuck", "shithead99", "xX_bitch_Xx", "nigger", "faggot", "retard", "whore", "kys"]) {
      assert.strictEqual(isNameAllowed(bad), false, bad);
    }
  });

  await check("name filter blocks leet/spacing/repeat bypasses and flags them", () => {
    for (const bad of ["f u c k", "fuuuck", "sh1thead", "b1tch", "n1gga", "@sshole", "f.u.c.k", "f-u-c-k", "$lut", "r3tard"]) {
      const result = checkNameAllowed(bad);
      assert.strictEqual(result.ok, false, bad);
      assert.strictEqual(result.bypassAttempt, true, bad);
    }
    assert.strictEqual(squashNameForFilter("f uuu ck"), "fuck");
  });

  await check("name filter allows innocent names (no Scunthorpe false positives)", () => {
    for (const good of ["class", "assassin", "shiitake", "grape", "Dickinson", "Aarav", "study_buddy", "peacock", "hello123", "Scunthorpe", "therapist"]) {
      assert.strictEqual(isNameAllowed(good), true, good);
    }
    assert.strictEqual(safeDisplayName("f u c k"), "Anonymous");
    assert.strictEqual(safeDisplayName("Aarav K"), "Aarav K");
    assert.strictEqual(safeDisplayName(""), "Anonymous");
  });

  console.log(`\n${passed} wave-38 job-c checks passed`);
}

void main();
