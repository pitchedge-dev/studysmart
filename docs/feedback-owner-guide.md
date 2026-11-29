# Feedback review guide — for Muse

StudySMART's "what should we improve" feedback is no longer
localStorage-only. A suggestion is POSTed to `/api/feedback`, stored
in the `feedback` table (migration `0012_feedback.sql`), triaged by
the AI, and waits here for a person to decide. **Nothing
auto-implements — ever.** The triage AI only ever writes a verdict;
only Muse moves a suggestion to approved / declined / implemented,
and only Muse (or the user) turns an approved suggestion into code.

## 1. Read the queue

- In the app: open any feedback dialog → "See suggestions &
  what's been built". That is the public board — real rows only,
  honest empty states.
- As JSON (best for the daily report): `GET
  https://studysmart-tau.vercel.app/api/feedback` — newest first,
  up to 100 rows. Each row has `text`, `rating`, `topic`, `status`,
  `triage_verdict`, `triage_reasoning`, `triage_implementation`,
  `triage_serious`, `triage_fits_purpose`, `triaged_at`,
  `created_at`. It never returns `user_id`.

## 2. What the triage verdict means

- `worth_doing` — logical AND serious AND fits StudySMART's purpose
  AND would help students or help the site grow.
- `needs_more_info` — the idea might fit but is too vague to judge.
  (A rating with no suggestion text always gets this verdict, with
  no AI call — there is nothing to judge.)
- `not_worth_doing` — a joke, illogical, off-purpose, or would make
  the site worse. `triage_reasoning` says plainly which check
  failed.
- No `triage_verdict` yet — triage never ran (every provider was
  busy, or the student closed the tab before the background triage
  could run). Re-run it — see §4 — instead of guessing.

The triage is a system prompt, not a mechanical filter: it steers
the model but cannot guarantee it never misjudges a joke or a real
idea. Muse's judgment is the gate, not the AI's.

## 3. Change a status (Supabase SQL editor only)

There is no in-app button and no API for this on purpose — statuses
only ever change by a person, in the SQL editor:

```sql
-- Approve a suggestion (it will be built):
update public.feedback set status = 'approved' where id = '<uuid>';

-- Mark it built:
update public.feedback set status = 'implemented' where id = '<uuid>';

-- Decline it (it stays visible as "Considered — not planned"):
update public.feedback set status = 'declined' where id = '<uuid>';
```

Valid moves: `pending → approved | declined`,
`approved → implemented | declined`. `implemented` and `declined`
are terminal — never move a row back.

## 4. Re-run triage

```bash
# Triage one suggestion:
curl -X POST https://studysmart-tau.vercel.app/api/feedback/triage \
  -H 'Content-Type: application/json' -d '{"id":"<uuid>"}'

# Triage up to 5 untriaged rows, oldest first:
curl -X POST https://studysmart-tau.vercel.app/api/feedback/triage \
  -H 'Content-Type: application/json' -d '{}'
```

The response reports `{ triaged, failed, results }`. A row that
fails stays untriaged — visible as "Awaiting triage" — never given
an invented verdict.

## 5. What to do with an approved suggestion

Treat it like any other user request: build it on a branch, prove
it live, and merge only after proof. The suggestion's
`triage_implementation` is a starting idea, not a plan — check it
against the site yourself before building. And keep the loop honest:
when an approved suggestion ships, its status goes to
`implemented` so the student who asked can see it on the board.

## 6. Limits to keep honest

- Triage cannot run until migration 0012 is applied live (the
  Supabase dashboard login is currently blocked). Until then the
  modal says so honestly and saves the suggestion on the device
  only — those device-only suggestions never reach the queue.
- `set_feedback_triage()` can only write triage columns. It cannot
  change a status, a rating, or the suggestion text.
- The queue is public by design. Never put anything private in a
  suggestion's text, and never return `user_id` from the API.
