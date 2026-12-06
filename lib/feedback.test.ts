/**
 * Logic tests for the feedback submit / board path (lib/feedback.ts):
 * input validation, the submit → stored round-trip (the server only
 * returns an id after the row is inserted), the triage request shape,
 * the board's honest states, and the localStorage fallback — which is
 * ONLY for a failed server post and must never be mistaken for a send.
 *
 * Run: npx tsx lib/feedback.test.ts
 * (Plain node:assert, no network, no DB. fetch and window.localStorage
 * are stubbed in-process; getSupabase() returns null without env, so
 * the session lookup in submitFeedback never touches the network.)
 */
import assert from "node:assert";
import {
  boardStateFromFetch,
  FEEDBACK_STORAGE_KEY,
  isMissingFeedbackTable,
  isRatingOnly,
  isValidStatusTransition,
  listFeedback,
  MAX_FEEDBACK_TEXT,
  publicStatusLabel,
  requestTriage,
  saveFeedbackLocal,
  submitFeedback,
  triageVerdictLabel,
  validateFeedbackInput,
  type FeedbackEntry,
  type FeedbackRow,
} from "./feedback";

// --- validateFeedbackInput ---------------------------------------------
assert.equal(
  validateFeedbackInput({ rating: 4, text: "More practice problems" }),
  null,
  "a rating with text is valid"
);
assert.equal(
  validateFeedbackInput({ rating: 5, text: "" }),
  null,
  "a rating with no text is valid — a rating on its own counts"
);
assert.equal(
  validateFeedbackInput({ rating: 0, text: "" }),
  "Pick a star rating first.",
  "no rating is rejected"
);
assert.equal(
  validateFeedbackInput({ rating: 6, text: "" }),
  "Pick a star rating first.",
  "a rating above 5 is rejected"
);
assert.equal(
  validateFeedbackInput({ rating: 2.5, text: "" }),
  "Pick a star rating first.",
  "a non-integer rating is rejected"
);
assert.equal(
  validateFeedbackInput({ rating: 3, text: "x".repeat(MAX_FEEDBACK_TEXT + 1) }),
  `Keep your suggestion under ${MAX_FEEDBACK_TEXT} characters.`,
  "over-long text is rejected"
);
assert.equal(
  validateFeedbackInput({ rating: 3, text: "x".repeat(MAX_FEEDBACK_TEXT) }),
  null,
  "text at exactly the limit is accepted"
);
assert.equal(
  validateFeedbackInput({ rating: 3, text: "", topic: "x".repeat(201) }),
  "Keep the topic under 200 characters.",
  "an over-long topic is rejected"
);

// --- isRatingOnly --------------------------------------------------------
assert.equal(isRatingOnly(""), true, "empty text is rating-only");
assert.equal(isRatingOnly("   \n "), true, "whitespace-only is rating-only");
assert.equal(isRatingOnly("Add dark mode"), false, "real text is not rating-only");

// --- Labels ---------------------------------------------------------------
assert.equal(publicStatusLabel("pending"), "Under review");
assert.equal(publicStatusLabel("approved"), "Planned");
assert.equal(publicStatusLabel("implemented"), "Done");
assert.equal(publicStatusLabel("declined"), "Considered — not planned");
assert.equal(triageVerdictLabel("worth_doing"), "Worth doing");
assert.equal(triageVerdictLabel("not_worth_doing"), "Not worth doing");
assert.equal(triageVerdictLabel("needs_more_info"), "Needs more detail");

// --- Status transitions: implemented / declined are terminal -------------
assert.equal(isValidStatusTransition("pending", "approved"), true);
assert.equal(isValidStatusTransition("pending", "declined"), true);
assert.equal(isValidStatusTransition("pending", "implemented"), false);
assert.equal(isValidStatusTransition("approved", "implemented"), true);
assert.equal(isValidStatusTransition("approved", "declined"), true);
assert.equal(isValidStatusTransition("approved", "pending"), false);
assert.equal(isValidStatusTransition("implemented", "approved"), false);
assert.equal(isValidStatusTransition("implemented", "declined"), false);
assert.equal(isValidStatusTransition("declined", "approved"), false);
assert.equal(isValidStatusTransition("pending", "pending"), false);

// --- isMissingFeedbackTable: only "table not there yet" counts ----------
assert.equal(isMissingFeedbackTable({ code: "42P01" }), true);
assert.equal(isMissingFeedbackTable({ code: "PGRST205" }), true);
assert.equal(
  isMissingFeedbackTable({
    message: 'relation "public.feedback" does not exist',
  }),
  true
);
assert.equal(
  isMissingFeedbackTable({
    message: "Could not find the table 'public.feedback' in the schema cache",
  }),
  true
);
assert.equal(isMissingFeedbackTable({ code: "42501" }), false);
assert.equal(
  isMissingFeedbackTable({ message: "permission denied for table feedback" }),
  false,
  "a permission error is NOT a missing table"
);
assert.equal(isMissingFeedbackTable(null), false);
assert.equal(isMissingFeedbackTable(undefined), false);

// --- boardStateFromFetch: the board never invents rows -------------------
assert.deepEqual(boardStateFromFetch({ loading: true }), { kind: "loading" });
assert.deepEqual(
  boardStateFromFetch({ loading: false, needsMigration: true }),
  { kind: "not_ready" },
  "a missing table is an honest not-ready state, not an error"
);
assert.deepEqual(
  boardStateFromFetch({ loading: false, error: "Could not load suggestions." }),
  { kind: "error", message: "Could not load suggestions." }
);
assert.deepEqual(boardStateFromFetch({ loading: false, rows: [] }), {
  kind: "empty",
});
const row: FeedbackRow = {
  id: "row-1",
  rating: 5,
  text: "Add dark mode",
  topic: null,
  status: "pending",
  triage_verdict: "worth_doing",
  triage_reasoning: "Logical, serious, fits.",
  triage_implementation: "Add a theme toggle.",
  triage_serious: true,
  triage_fits_purpose: true,
  triaged_at: "2026-12-03T19:15:40.435178+00:00",
  created_at: "2026-12-03T19:15:39.272624+00:00",
};
assert.deepEqual(boardStateFromFetch({ loading: false, rows: [row] }), {
  kind: "ready",
  rows: [row],
});

// --- saveFeedbackLocal: device-only fallback, never the destination -----
type FakeLocalStorage = {
  store: Record<string, string>;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};
const fakeLocalStorage: FakeLocalStorage = {
  store: {},
  getItem(key: string) {
    return this.store[key] ?? null;
  },
  setItem(key: string, value: string) {
    this.store[key] = value;
  },
};
(globalThis as unknown as { window: unknown }).window = {
  localStorage: fakeLocalStorage,
};
const entry: FeedbackEntry = {
  date: "2026-12-06T00:00:00.000Z",
  rating: 4,
  text: "More practice problems",
  topic: "Fractions",
};
saveFeedbackLocal(entry);
const savedRaw = fakeLocalStorage.getItem(FEEDBACK_STORAGE_KEY);
assert.ok(savedRaw, "the entry is saved on-device");
assert.deepEqual(JSON.parse(savedRaw as string), [entry]);
saveFeedbackLocal({ ...entry, rating: 5 });
assert.equal(
  (JSON.parse(fakeLocalStorage.getItem(FEEDBACK_STORAGE_KEY) as string) as FeedbackEntry[]).length,
  2,
  "a second failed send appends instead of overwriting"
);
// A hostile localStorage never throws out of the fallback.
(globalThis as unknown as { window: unknown }).window = {
  localStorage: {
    getItem(): string {
      throw new Error("denied");
    },
    setItem(): void {
      throw new Error("denied");
    },
  },
};
saveFeedbackLocal(entry);

// --- submitFeedback / listFeedback / requestTriage: stubbed fetch --------
// (Top-level await is not supported under this repo's CJS output, so
// the async section runs inside main() below.)
async function main(): Promise<void> {
  type StubResponse = {
    ok: boolean;
    status: number;
    body: unknown;
  };
  const fetchCalls: Array<{ url: string; init?: unknown }> = [];
  let nextResponse: StubResponse = { ok: true, status: 200, body: {} };
  let fetchShouldThrow = false;
  const originalFetch = globalThis.fetch;
  (globalThis as unknown as { fetch: unknown }).fetch = async (
    url: string,
    init?: unknown
  ) => {
    fetchCalls.push({ url, init });
    if (fetchShouldThrow) throw new Error("network down");
    return {
      ok: nextResponse.ok,
      status: nextResponse.status,
      json: async () => nextResponse.body,
    } as unknown as Response;
  };

  function resetFetchStub() {
    fetchCalls.length = 0;
    fetchShouldThrow = false;
    nextResponse = { ok: true, status: 200, body: {} };
  }

  // Submit → stored: the server only returns an id after the insert.
  resetFetchStub();
  nextResponse = { ok: true, status: 200, body: { id: "new-row-id" } };
  assert.deepEqual(
    await submitFeedback({ rating: 5, text: "Add dark mode" }),
    { ok: true, id: "new-row-id" },
    "a successful post returns the stored row id"
  );
  assert.equal(fetchCalls.length, 1, "exactly one POST is made");
  assert.equal(fetchCalls[0].url, "/api/feedback");
  const sentBody = JSON.parse(
    (fetchCalls[0].init as { body: string }).body
  ) as Record<string, unknown>;
  assert.equal(sentBody.rating, 5);
  assert.equal(sentBody.text, "Add dark mode");
  assert.equal((fetchCalls[0].init as { method: string }).method, "POST");

  // Validation short-circuits before any network call.
  resetFetchStub();
  assert.deepEqual(
    await submitFeedback({ rating: 0, text: "" }),
    { ok: false, message: "Pick a star rating first." }
  );
  assert.equal(fetchCalls.length, 0, "an invalid submit never reaches the server");

  // A missing table surfaces as needsMigration — the modal then says so
  // honestly and saves on-device instead of claiming the send worked.
  resetFetchStub();
  nextResponse = {
    ok: false,
    status: 503,
    body: {
      error: "Feedback isn't ready to receive suggestions yet — please try again later.",
      needsMigration: true,
    },
  };
  assert.deepEqual(
    await submitFeedback({ rating: 4, text: "More practice problems" }),
    { ok: false, needsMigration: true }
  );

  // A server error message passes through unchanged.
  resetFetchStub();
  nextResponse = {
    ok: false,
    status: 500,
    body: { error: "Could not save your suggestion. Try again." },
  };
  assert.deepEqual(
    await submitFeedback({ rating: 4, text: "More practice problems" }),
    { ok: false, message: "Could not save your suggestion. Try again." }
  );

  // A network failure is reported as a failure — never as a send.
  resetFetchStub();
  fetchShouldThrow = true;
  assert.deepEqual(
    await submitFeedback({ rating: 4, text: "More practice problems" }),
    {
      ok: false,
      message: "Could not reach StudySMART. Check your connection and try again.",
    }
  );

  // requestTriage: fire-and-forget POST with the stored row id.
  resetFetchStub();
  requestTriage("new-row-id");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(fetchCalls.length, 1, "triage is requested once");
  assert.equal(fetchCalls[0].url, "/api/feedback/triage");
  assert.equal(
    JSON.parse((fetchCalls[0].init as { body: string }).body).id,
    "new-row-id"
  );
  // A failed triage request never throws — the row stays visible as
  // "awaiting triage" instead of the submit failing.
  resetFetchStub();
  fetchShouldThrow = true;
  requestTriage("new-row-id");
  await new Promise((resolve) => setTimeout(resolve, 0));

  // listFeedback: real rows come back unchanged.
  resetFetchStub();
  nextResponse = { ok: true, status: 200, body: { feedback: [row] } };
  assert.deepEqual(await listFeedback(), { ok: true, rows: [row] });
  assert.equal(fetchCalls[0].url, "/api/feedback");

  // listFeedback: missing table and network failure stay honest.
  resetFetchStub();
  nextResponse = {
    ok: false,
    status: 200,
    body: { feedback: [], needsMigration: true },
  };
  assert.deepEqual(await listFeedback(), {
    ok: false,
    needsMigration: true,
  });
  resetFetchStub();
  fetchShouldThrow = true;
  assert.deepEqual(await listFeedback(), {
    ok: false,
    message: "Could not reach StudySMART. Check your connection and try again.",
  });

  globalThis.fetch = originalFetch;
}

main()
  .then(() => {
    console.log("feedback.test.ts: all assertions passed");
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
