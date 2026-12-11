/**
 * Joined classes list — pure merge logic (Wave 36 Job C).
 *
 * Dec 11 re-test minor: after joining a class ("Joined …!"), My
 * Tasks still said "You haven't joined a class yet". The join DID
 * refetch /api/classes/mine, but nothing protected the result: the
 * fetch carried no cache directive (a heuristically cached empty
 * list could come straight back), and a slower pre-join load could
 * resolve after the post-join load and overwrite it with the old
 * empty list. The component now (a) fetches no-store, (b) ignores
 * stale loads via a generation counter, and (c) inserts the class
 * the join route just confirmed into the list immediately, merging
 * it with the refetched server list through here — so a refetch
 * that lags or fails can never un-join a class the server already
 * enrolled the student in.
 *
 * Pure logic, no Supabase, no React — same convention as
 * lib/classCodes.ts.
 */

/** One joined class, as GET /api/classes/mine returns it. */
export type JoinedClass = {
  id: string;
  code: string;
  name: string;
  schoolName: string | null;
  joinedAt: string | null;
};

/**
 * The list entry for a class the join route just confirmed
 * ({ className, classCode }). The route does not return the
 * class_codes row id or the school name, so those stay honestly
 * unknown (empty id, null school) until the refetch replaces this
 * entry with the server's row — nothing is invented.
 */
export function joinedClassFromJoin(args: {
  className: string;
  classCode: string;
}): JoinedClass {
  return {
    id: "",
    code: args.classCode,
    name: args.className,
    schoolName: null,
    joinedAt: null,
  };
}

function sameClass(a: JoinedClass, b: JoinedClass): boolean {
  if (a.id && b.id) return a.id === b.id;
  // Codes are unique per school, not globally — but for "is the
  // class I just joined in this list" the code is the identity the
  // join route confirmed, and the server row for that enrollment
  // carries the same code.
  return a.code.trim().toUpperCase() === b.code.trim().toUpperCase();
}

/**
 * Merge the server's joined-classes list with classes confirmed by
 * a join this session. Server rows win (real id/school/joinedAt);
 * a just-joined class the refetch has not caught up with yet is
 * appended rather than dropped, so the list never claims "haven't
 * joined" right after a successful join. Order: server order
 * first, then just-joined extras in join order. No duplicates.
 */
export function mergeJoinedClasses(
  server: JoinedClass[],
  justJoined: JoinedClass[],
): JoinedClass[] {
  const out = [...server];
  for (const extra of justJoined) {
    if (!out.some((c) => sameClass(c, extra))) out.push(extra);
  }
  return out;
}
