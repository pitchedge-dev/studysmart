/**
 * Logic tests for the Wave 14 mobile nav fixes (Dec 7).
 * Run: npx tsx --test lib/mobileNav.test.ts
 * (Plain node:assert, no network, no DB — only the nav's pure
 * helpers plus the label rule the mobile menu must follow.)
 */
import assert from "node:assert";
import { ageLabelsFor } from "./ageLabels";
import { AGE_TIERS } from "./ageTier";
import {
  MAIN_HEADER_ROW1_BUDGET,
  MAIN_HEADER_WORDMARK_MIN_WIDTH_PX,
  MOBILE_NAV_CHECK_WIDTHS_PX,
  MOBILE_NAV_MIN_TAP_TARGET_PX,
  MOBILE_NAV_ROW_HEIGHTS,
  mainHeaderRow1Fits,
  mainHeaderRow1WidthPx,
  teacherPortalMobileRow1Fits,
  teacherPortalMobileRow1WidthPx,
} from "./mobileNav";
import {
  NAV_GROUPS,
  isPlainNavItem,
  navItemDisplayLabel,
  visibleNavGroups,
} from "./navGroups";

let passed = 0;
function check(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`ok - ${name}`);
  } catch (e) {
    console.error(`FAIL - ${name}\n  ${(e as Error).message}`);
    process.exitCode = 1;
  }
}

check("main header row 1 fits at every phone width (320–430px)", () => {
  for (const w of MOBILE_NAV_CHECK_WIDTHS_PX) {
    assert.ok(
      mainHeaderRow1Fits(w),
      `row 1 shrink floor ${mainHeaderRow1WidthPx(w).shrinkFloor}px > ${w}px viewport`
    );
  }
});

check("main header wordmark hides below 400px, so 360px keeps the hamburger on screen", () => {
  assert.strictEqual(MAIN_HEADER_WORDMARK_MIN_WIDTH_PX, 400);
  // At 360 the wordmark is hidden: the no-shrink width (with a
  // version badge on the account button) fits without any squeeze.
  const at360 = mainHeaderRow1WidthPx(360);
  assert.ok(at360.width <= 360, `360px width ${at360.width}px > 360px`);
  // Before the fix the wordmark showed from 360px, which made the
  // row 105px wider — 456px against a 360px viewport, so the
  // hamburger was pushed off-screen and clipped by overflow-x.
  assert.ok(
    at360.width + MAIN_HEADER_ROW1_BUDGET.wordmark > 360,
    "the pre-fix layout must have overflowed at 360px, or this test proves nothing"
  );
});

check("teacher portal row 1 fits on one row at every phone width", () => {
  for (const w of MOBILE_NAV_CHECK_WIDTHS_PX) {
    assert.ok(
      teacherPortalMobileRow1Fits(w),
      `portal row 1 ${teacherPortalMobileRow1WidthPx()}px > ${w}px viewport`
    );
  }
  // Before the fix the top-bar period switcher (~144px) plus the
  // full "Study Mode" label (~118px) made row 1 ~503px at 360px,
  // so it wrapped to two rows on every phone. The switcher now
  // hides below sm (the drawer lists every period) and Study Mode
  // is icon-only below sm, so the row is one line.
  assert.ok(
    teacherPortalMobileRow1WidthPx() + 144 + (118 - 40) > 360,
    "the pre-fix portal row must have overflowed at 360px, or this test proves nothing"
  );
});

check("mobile menu labels match the desktop dropdown labels at every age tier", () => {
  // The mobile menu used to render item.label directly while the
  // desktop dropdowns render navItemDisplayLabel — so a K–2
  // learner saw "Study Hub" on their phone and "Study Time" on
  // desktop. Both renderers must use navItemDisplayLabel.
  for (const tier of AGE_TIERS) {
    const labels = ageLabelsFor(tier.id);
    for (const group of NAV_GROUPS) {
      for (const item of group.items) {
        const shown = navItemDisplayLabel(item, labels.nav);
        if (isPlainNavItem(item) && item.section) {
          assert.strictEqual(
            shown,
            labels.nav[item.section] ?? item.label,
            `${tier.id} / ${group.id} / ${item.key} must show the tier label`
          );
        } else {
          assert.strictEqual(shown, item.label, `${tier.id} / ${item.key} keeps its own name`);
        }
      }
    }
  }
  // Spot checks for the tier that diverged most: K–2.
  const k2 = ageLabelsFor("early-elementary");
  assert.strictEqual(
    navItemDisplayLabel(NAV_GROUPS[0].items[0], k2.nav),
    "Study Time"
  );
  assert.strictEqual(
    navItemDisplayLabel(NAV_GROUPS[0].items[0], ageLabelsFor("middle").nav),
    "Study Hub"
  );
});

check("mobile menu sees exactly the sections the desktop nav sees", () => {
  // The menu used to render NAV_GROUPS directly with only a
  // my-tasks key filter; the desktop bar uses
  // visibleNavGroups(hiddenSections). Both must filter through the
  // same helper, so a hidden section can never leak into one
  // renderer and not the other.
  const forIndividual = visibleNavGroups(["tasks"]);
  assert.ok(
    forIndividual.every((g) => g.items.every((i) => i.section !== "tasks")),
    "individual learners must not see any tasks item in either nav"
  );
  assert.ok(
    forIndividual.length > 0 && forIndividual.length <= NAV_GROUPS.length,
    "filtering must keep the other groups"
  );
  // Wave 38: no staff flag = no Teacher group in either nav.
  assert.ok(
    !visibleNavGroups(undefined).some((g) => g.id === "teacher"),
    "default nav must not offer Teacher links"
  );
  assert.deepStrictEqual(
    visibleNavGroups(undefined, true, { canSeeTeacherPortal: true }).map((g) => g.id),
    NAV_GROUPS.map((g) => g.id),
    "staff flag means the full nav"
  );
});

check("every mobile nav tap target is at least 44px tall", () => {
  for (const [row, height] of Object.entries(MOBILE_NAV_ROW_HEIGHTS)) {
    assert.ok(
      height >= MOBILE_NAV_MIN_TAP_TARGET_PX,
      `${row} is ${height}px, below the ${MOBILE_NAV_MIN_TAP_TARGET_PX}px minimum`
    );
  }
});

console.log(`\n${passed} mobile nav checks passed`);
