import { redirect } from "next/navigation";

/** /tech alias (Wave 38): the real Tech portal is
 *  /school-admin/tech, whose role gate blocks + redirects
 *  students to the Study Hub. */
export default function TechAliasPage() {
  redirect("/school-admin/tech");
}
