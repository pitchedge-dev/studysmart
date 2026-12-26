import { redirect } from "next/navigation";

/** Alias: outreach may use either /demo or /teacher-demo. */
export default function TeacherDemoAlias() {
  redirect("/demo");
}
