import { redirect } from "next/navigation";

/** /tech-portal alias (Wave 50): the real Tech portal is
 *  /school-admin/tech, whose role gate blocks + redirects
 *  students to the Study Hub. Same shape as the /tech alias. */
export default function TechPortalAliasPage() {
  redirect("/school-admin/tech");
}
