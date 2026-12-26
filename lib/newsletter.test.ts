/**
 * Logic tests for Wave 60 newsletter core (lib/newsletter.ts) +
 * template renderer (lib/newsletterTemplate.ts).
 * Run: npx tsx lib/newsletter.test.ts
 * Plain node:assert, no network, no DB, no DOM.
 */
import assert from "node:assert";
import {
  EMPTY_NEWSLETTER_STATE,
  normalizeNewsletterEmail,
  readNewsletterState,
  shouldShowNewsletterPopup,
  writeNewsletterState,
  type NewsletterStorage,
} from "./newsletter";
import {
  renderNewsletterIssue,
  UNSUBSCRIBE_PLACEHOLDER,
} from "./newsletterTemplate";

class FakeStorage implements NewsletterStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

const now = new Date("2026-12-26T12:00:00Z");
const base = {
  state: { ...EMPTY_NEWSLETTER_STATE },
  now,
  engagedSeconds: 0,
  distinctSectionsViewed: 1,
  blocked: false,
  suppressed: false,
};

// --- frequency rules ---
assert.equal(shouldShowNewsletterPopup(base), false, "not instantly");
assert.equal(
  shouldShowNewsletterPopup({ ...base, engagedSeconds: 45 }),
  true,
  "45s engaged shows",
);
assert.equal(
  shouldShowNewsletterPopup({ ...base, engagedSeconds: 20, distinctSectionsViewed: 2 }),
  true,
  "second section after 20s shows",
);
assert.equal(
  shouldShowNewsletterPopup({ ...base, engagedSeconds: 10, distinctSectionsViewed: 3 }),
  false,
  "section-hopping drive-by does not show",
);
assert.equal(
  shouldShowNewsletterPopup({ ...base, engagedSeconds: 600, blocked: true }),
  false,
  "never stacked on another popup",
);
assert.equal(
  shouldShowNewsletterPopup({ ...base, engagedSeconds: 600, suppressed: true }),
  false,
  "never during test/focus",
);
assert.equal(
  shouldShowNewsletterPopup({
    ...base,
    engagedSeconds: 600,
    state: { dismissedAt: null, subscribed: true, showCount: 1 },
  }),
  false,
  "subscribed never shows again",
);
assert.equal(
  shouldShowNewsletterPopup({
    ...base,
    engagedSeconds: 600,
    state: { dismissedAt: "2026-12-25T12:00:00Z", subscribed: false, showCount: 1 },
  }),
  false,
  "dismissed yesterday: cooldown",
);
assert.equal(
  shouldShowNewsletterPopup({
    ...base,
    engagedSeconds: 600,
    state: { dismissedAt: "2026-12-18T12:00:00Z", subscribed: false, showCount: 1 },
  }),
  true,
  "dismissed 8 days ago: re-show (not forever)",
);

// --- per-account state ---
const storage = new FakeStorage();
writeNewsletterState(storage, "user-a", {
  dismissedAt: null,
  subscribed: true,
  showCount: 2,
});
assert.equal(readNewsletterState(storage, "user-a").subscribed, true);
assert.equal(
  readNewsletterState(storage, "user-b").subscribed,
  false,
  "current account B is not silenced by account A",
);
assert.equal(readNewsletterState(storage, null).subscribed, false, "guest separate");
assert.deepEqual(readNewsletterState(null, "user-a"), EMPTY_NEWSLETTER_STATE);

// --- email validation ---
assert.equal(normalizeNewsletterEmail("  Aarav@Example.COM "), "aarav@example.com");
assert.equal(normalizeNewsletterEmail("a@b.co"), "a@b.co");
for (const bad of ["", "nope", "a@b", "a b@c.com", "@c.com", "a@.com", "a@c..com", "a@@c.com", 42, null]) {
  assert.equal(normalizeNewsletterEmail(bad), null, `rejects ${String(bad)}`);
}

// --- template: all three variants, header/footer/unsubscribe ---
for (const type of ["weekly", "milestone", "feature"] as const) {
  const r = renderNewsletterIssue({
    type,
    subject: "Subject <b>escaped</b>",
    preheader: "Preview text",
    headline: "Headline",
    intro: "Intro paragraph.",
    stats: [{ label: "Guides", value: "42" }],
    sections: [{ heading: "Section", body: "Body.", bullets: ["One"], ctaLabel: "Go", ctaUrl: "https://studysmart-tau.vercel.app" }],
  });
  assert.ok(r.html.includes("Study"), `${type}: wordmark`);
  assert.ok(r.html.includes(UNSUBSCRIBE_PLACEHOLDER), `${type}: unsubscribe placeholder`);
  assert.ok(r.html.includes("42"), `${type}: stats rendered from data`);
  assert.ok(!r.html.includes("<b>escaped</b>"), `${type}: subject escaped`);
  assert.ok(r.text.includes("42"), `${type}: text stats`);
  assert.ok(r.text.includes(UNSUBSCRIBE_PLACEHOLDER), `${type}: text unsubscribe`);
}
// No stats in -> no stats block out (renderer invents nothing).
const noStats = renderNewsletterIssue({
  type: "weekly",
  subject: "S",
  preheader: "P",
  headline: "H",
  intro: "I",
  sections: [{ heading: "A", body: "B" }],
});
assert.ok(!noStats.html.includes("How the site is doing"), "no invented stats block");

console.log("newsletter.test.ts: PASS");
