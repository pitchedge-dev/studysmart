/**
 * Regression tests for the P2 chat-cache fix (live re-test Dec 5 10:25–11:06):
 *  - lib/homeworkTutor.ts tutorCacheKeyInput — the /api/chat cache key
 *    used to be the FULL conversation history, so a repeat question
 *    inside a growing conversation could never produce the same key
 *    twice and could never hit. The key is now the LATEST user
 *    message + the guide/system prompt + attachments; short
 *    context-dependent follow-ups ("why?", "more") are excluded so a
 *    stale cached reply is never served for them.
 * Run: npx tsc lib/homeworkTutor.test.ts --outDir /tmp/homeworkTutor-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && NODE_PATH=$PWD/node_modules node /tmp/homeworkTutor-test/homeworkTutor.test.js
 * (Plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import {
  TUTOR_CACHE_MIN_QUESTION_CHARS,
  tutorCacheKeyInput,
} from "./homeworkTutor";

const SYSTEM = "You are StudySMART's AI Tutor. Guide: photosynthesis.";
const ATTACHMENTS: unknown[] = [];

// A substantive question keys on the latest user message only.
const keyed = tutorCacheKeyInput({
  system: SYSTEM,
  messages: [
    { role: "user", content: "What is photosynthesis in plants?" },
    { role: "assistant", content: "It is how plants make food from light." },
    { role: "user", content: "What is photosynthesis in plants?" },
  ],
  attachments: ATTACHMENTS,
});
assert.deepStrictEqual(keyed, {
  system: SYSTEM,
  question: "What is photosynthesis in plants?",
  attachments: ATTACHMENTS,
});

// THE regression: the same question asked twice with DIFFERENT
// earlier history must produce the SAME key — the old full-history
// key never did, so the second ask could never hit the cache.
const firstAsk = tutorCacheKeyInput({
  system: SYSTEM,
  messages: [{ role: "user", content: "What is photosynthesis in plants?" }],
  attachments: ATTACHMENTS,
});
const secondAsk = tutorCacheKeyInput({
  system: SYSTEM,
  messages: [
    { role: "user", content: "Explain the water cycle please." },
    { role: "assistant", content: "Water evaporates, condenses, precipitates." },
    { role: "user", content: "What is photosynthesis in plants?" },
  ],
  attachments: ATTACHMENTS,
});
assert.ok(firstAsk !== null && secondAsk !== null);
assert.strictEqual(
  JSON.stringify(firstAsk),
  JSON.stringify(secondAsk),
  "repeat question must key identically regardless of earlier history"
);

// Different guides are different keys — a cached answer is always
// tied to the guide it was answered from.
const otherGuide = tutorCacheKeyInput({
  system: "You are StudySMART's AI Tutor. Guide: the water cycle.",
  messages: [{ role: "user", content: "What is photosynthesis in plants?" }],
  attachments: ATTACHMENTS,
});
assert.ok(otherGuide !== null && firstAsk !== null);
assert.notStrictEqual(JSON.stringify(otherGuide), JSON.stringify(firstAsk));

// Different attachments are different keys — two homework photos
// never share an answer.
const withPhoto = tutorCacheKeyInput({
  system: SYSTEM,
  messages: [{ role: "user", content: "What is photosynthesis in plants?" }],
  attachments: [{ kind: "image", name: "notes.png", data: "data:image/png;base64,AAA" }],
});
assert.ok(withPhoto !== null && firstAsk !== null);
assert.notStrictEqual(JSON.stringify(withPhoto), JSON.stringify(firstAsk));

// Short follow-ups are NOT cacheable: "why?" after a different
// answer must always go to the model.
for (const short of ["why?", "more", "explain", "and then?", "ok"]) {
  assert.strictEqual(
    tutorCacheKeyInput({
      system: SYSTEM,
      messages: [
        { role: "user", content: "What is photosynthesis in plants?" },
        { role: "assistant", content: "It is how plants make food." },
        { role: "user", content: short },
      ],
      attachments: ATTACHMENTS,
    }),
    null,
    `"${short}" must not be cached`
  );
}
// The boundary: exactly the minimum length IS cacheable.
const boundary = "x".repeat(TUTOR_CACHE_MIN_QUESTION_CHARS);
assert.ok(
  tutorCacheKeyInput({
    system: SYSTEM,
    messages: [{ role: "user", content: boundary }],
    attachments: ATTACHMENTS,
  }) !== null,
  "a question at exactly the minimum length is cacheable"
);
assert.strictEqual(
  tutorCacheKeyInput({
    system: SYSTEM,
    messages: [{ role: "user", content: "x".repeat(TUTOR_CACHE_MIN_QUESTION_CHARS - 1) }],
    attachments: ATTACHMENTS,
  }),
  null,
  "one char below the minimum is not cacheable"
);

// No user message at all: nothing to key on.
assert.strictEqual(
  tutorCacheKeyInput({
    system: SYSTEM,
    messages: [{ role: "assistant", content: "Hello!" }],
    attachments: ATTACHMENTS,
  }),
  null
);
assert.strictEqual(
  tutorCacheKeyInput({ system: SYSTEM, messages: [], attachments: ATTACHMENTS }),
  null
);

console.log("homeworkTutor.test.ts: all assertions passed");
