import { redirect } from "next/navigation";

/** /teacher alias (Wave 38): the real Teacher Portal is
 *  /school-admin, whose classification gate blocks + redirects
 *  student accounts to the Study Hub (Wave 39 Job B). The explicit
 *  join intent (?join=1) is preserved across the alias so the
 *  deliberate join entry point stays reachable. */
export default function TeacherAliasPage({
  searchParams,
}: {
  searchParams?: { join?: string | string[] };
}) {
  redirect(searchParams?.join === "1" ? "/school-admin?join=1" : "/school-admin");
}
