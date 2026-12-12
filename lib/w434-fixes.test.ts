/**
 * Wave 43.4 — Virtual Ensemble create RLS failure.
 *
 * Preview: Create failed with the RAW error `new row violates
 * row-level security policy for table "ensembles"`. Root cause:
 * INSERT ... RETURNING (.select("*").single()) + a SELECT policy
 * that was only a membership subquery into the same table — the
 * subquery runs on the statement snapshot and cannot see the row
 * being inserted, so RETURNING failed the SELECT policy.
 *
 * Pins: client-generated id + no RETURNING, payload teacher_id =
 * auth uid, migration 0075 direct-column SELECT shortcuts, and
 * plain-English error mapping that never leaks raw DB text.
 * Run: tsx lib/w434-fixes.test.ts
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildEnsembleInsert,
  ensembleFriendlyError,
} from "./virtualEnsemble";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}
const root = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

const TEACHER = "11111111-2222-4333-8444-555555555555";
const ENSEMBLE = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

check("payload: teacher_id is the auth uid, id client-generated", () => {
  const payload = buildEnsembleInsert({
    id: ENSEMBLE,
    teacherId: TEACHER,
    title: "  Wave 43.4 Test Ensemble  ",
    tempoBpm: 100,
    countInBeats: 4,
  });
  assert.deepEqual(payload, {
    id: ENSEMBLE,
    teacher_id: TEACHER,
    title: "Wave 43.4 Test Ensemble",
    tempo_bpm: 100,
    count_in_beats: 4,
  });
  assert.throws(() =>
    buildEnsembleInsert({
      id: "not-a-uuid",
      teacherId: TEACHER,
      title: "x",
      tempoBpm: 100,
      countInBeats: 4,
    })
  );
  assert.throws(() =>
    buildEnsembleInsert({
      id: ENSEMBLE,
      teacherId: "grouptest_b1129",
      title: "x",
      tempoBpm: 100,
      countInBeats: 4,
    })
  );
});

check("client: create inserts without RETURNING", () => {
  const src = read("components/VirtualEnsemble.tsx");
  const create = src.slice(
    src.indexOf("async function createEnsemble"),
    src.indexOf("async function assignPart")
  );
  assert.ok(create.includes("crypto.randomUUID()"), "client-generated id");
  assert.ok(create.includes("buildEnsembleInsert("), "pinned payload builder");
  const codeOnly = create
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n");
  assert.ok(
    !codeOnly.includes('.select("*")'),
    "no INSERT ... RETURNING on ensembles (the RLS trap)"
  );
  assert.ok(!codeOnly.includes(".single()"), "no returning single()");
});

check("migration 0075: direct-column SELECT shortcuts + grants", () => {
  const sql = read("supabase/migrations/0075_ensemble_rls_returning.sql");
  assert.ok(sql.includes("teacher_id = auth.uid()"), "ensembles shortcut");
  assert.ok(
    (sql.match(/student_id = auth\.uid\(\)/g) ?? []).length >= 2,
    "parts + takes shortcuts"
  );
  assert.ok(sql.includes("is_ensemble_member"), "membership path kept");
  assert.ok(sql.includes("to authenticated"), "no anon widening");
  assert.ok(!/to anon/.test(sql), "anon gets nothing");
  assert.ok(
    sql.includes(
      "grant select, insert, update, delete\n  on public.ensembles, public.ensemble_parts, public.ensemble_takes\n  to authenticated"
    ),
    "authenticated grants re-asserted"
  );
  assert.ok(sql.includes("notify pgrst, 'reload schema';"));
});

check("errors: raw DB text never reaches the screen", () => {
  const raw = [
    'new row violates row-level security policy for table "ensembles"',
    'permission denied for table ensemble_parts',
    'duplicate key value violates unique constraint "ensemble_parts_ensemble_id_name_key"',
    'insert or update on table "ensemble_takes" violates foreign key constraint',
    'new row for relation "ensembles" violates check constraint "ensembles_tempo_bpm_check"',
    'relation "public.ensembles" does not exist',
    "Bucket not found",
    "JWT expired",
    "The object exceeded the maximum allowed size",
    "TypeError: Failed to fetch",
    "some totally unknown postgres detail xyzzy",
  ];
  for (const message of raw) {
    const friendly = ensembleFriendlyError(message);
    assert.ok(friendly.length > 10, `mapped: ${message}`);
    assert.ok(!friendly.includes(message), `not raw: ${message}`);
    assert.ok(
      !/row-level|constraint|relation|ensemble_|postgres|jwt/i.test(
        friendly
      ),
      `no DB jargon: ${friendly}`
    );
  }
  assert.match(
    ensembleFriendlyError(
      'new row violates row-level security policy for table "ensembles"'
    ),
    /permission/i
  );
});

check("component: every DB error goes through the mapper", () => {
  const src = read("components/VirtualEnsemble.tsx");
  assert.ok(src.includes("ensembleFriendlyError(message)"));
  // No setError/setMessage with a bare err.message outside friendlyError.
  for (const line of src.split("\n")) {
    if (/set(Error|Message|LoadError)\(/.test(line) && line.includes(".message")) {
      assert.ok(
        line.includes("friendlyError("),
        `unmapped error surface: ${line.trim()}`
      );
    }
  }
});

console.log(`\n${passed} checks passed`);
