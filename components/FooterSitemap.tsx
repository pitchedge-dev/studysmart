"use client";
import { visibleNavGroups, type SectionId } from "@/lib/navGroups";

/**
 * Footer sitemap (Wave 76 IA): one column per top section, rendered
 * from the same nav data as the header dropdowns and mobile More
 * sheet, so the footer can never drift from the real IA. Only
 * navigable rows (section / href) are listed; account actions stay
 * in the You menu. Staff rows follow the same gate as the header.
 */
export default function FooterSitemap({
  onSection,
  hiddenSections,
  signedIn = true,
  canSeeTeacherPortal = false,
}: {
  onSection: (s: SectionId) => void;
  hiddenSections?: SectionId[];
  signedIn?: boolean;
  canSeeTeacherPortal?: boolean;
}) {
  const groups = visibleNavGroups(hiddenSections, signedIn, { canSeeTeacherPortal })
    .map((g) => ({
      ...g,
      items: g.items.filter((i) => i.section !== undefined || i.href !== undefined || i.action === "open-calculator"),
    }))
    .filter((g) => g.items.length > 0);
  return (
    <nav aria-label="Sitemap" className="mt-10 grid grid-cols-2 gap-8 text-left sm:grid-cols-3 lg:grid-cols-7">
      {groups.map((g) => (
        <div key={g.id}>
          <h3 className="text-[11px] font-extrabold uppercase tracking-wider text-ink-400">{g.label}</h3>
          <ul className="mt-3 space-y-2">
            {g.items.map((i) => (
              <li key={i.key}>
                {i.href !== undefined || i.action === "open-calculator" || i.anchor !== undefined || i.homeworkTool !== undefined ? (
                  <a href={i.href ?? (i.action === "open-calculator" ? "/?action=open-calculator" : i.homeworkTool ? `/?section=homework&tool=${i.homeworkTool}` : `/?section=${i.section}&anchor=${i.anchor}`)} className="text-sm font-medium text-ink-500 transition hover:text-brand-700">{i.label}</a>
                ) : (
                  <button
                    type="button"
                    onClick={() => i.section && onSection(i.section)}
                    className="text-left text-sm font-medium text-ink-500 transition hover:text-brand-700"
                  >
                    {i.label}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}
