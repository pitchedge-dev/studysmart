/**
 * /friends (Wave 12 Fix 3, Dec 7 2026) — Friends is an in-page
 * section of the Study Hub home, not a page of its own, so a
 * direct visit to /friends used to 404 (a School Admin testing
 * the home hit exactly that). There is no link anywhere in the
 * app promising /friends, but the URL is the obvious guess, so
 * it now redirects to the home with the Friends section opened
 * (/?section=friends, read by the home page's deep-link effect).
 * A signed-out visitor lands on the same Friends section, which
 * shows its "Sign in" empty state — the same as opening Friends
 * from the nav while signed out.
 */
import { redirect } from "next/navigation";

export default function FriendsPage() {
  redirect("/?section=friends");
}
