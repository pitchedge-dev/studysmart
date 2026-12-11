import { redirect } from "next/navigation";

/** /teacher alias (Wave 38): the real Teacher Portal is
 *  /school-admin, whose role gate blocks + redirects students
 *  to the Study Hub. */
export default function TeacherAliasPage() {
  redirect("/school-admin");
}
