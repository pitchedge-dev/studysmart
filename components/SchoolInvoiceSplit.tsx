"use client";

import { formatUsd, schoolInvoiceSplit } from "@/lib/school";

/**
 * Department budget split invoice view: Academics $149.50/mo +
 * Performing Arts $149.50/mo = $299/mo School Plan.
 *
 * INTEGRATION POINT: Batch 1 owns the For Schools page — render
 * <SchoolInvoiceSplit /> in its pricing/billing area. All numbers come
 * from lib/school.ts (the Dec 4 spec), never typed into this component.
 */
export default function SchoolInvoiceSplit({
  schoolName,
  billingPeriod,
}: {
  /** Real school name, when shown for a specific school. */
  schoolName?: string;
  /** e.g. "December 2026" — pass the real billing month, or omit. */
  billingPeriod?: string;
}) {
  const split = schoolInvoiceSplit();
  const rows: Array<{ department: string; amount: number }> = [
    { department: "Academics", amount: split.academicsUsd },
    { department: "Performing Arts", amount: split.performingArtsUsd },
  ];
  return (
    <div className="rounded-2xl border border-ink-200 bg-white p-4 shadow-sm dark:border-ink-700 dark:bg-ink-800">
      <h3 className="font-bold text-ink-900 dark:text-white">
        School Plan invoice — split by department
      </h3>
      {schoolName && (
        <p className="mt-0.5 text-sm text-ink-500 dark:text-ink-400">{schoolName}</p>
      )}
      {billingPeriod && (
        <p className="text-sm text-ink-500 dark:text-ink-400">{billingPeriod}</p>
      )}
      <table className="mt-3 w-full text-sm">
        <thead>
          <tr className="text-left text-ink-500 dark:text-ink-400">
            <th className="pb-1 font-semibold">Department</th>
            <th className="pb-1 text-right font-semibold">Monthly</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.department} className="border-t border-ink-100 dark:border-ink-700">
              <td className="py-2 text-ink-800 dark:text-ink-100">{r.department}</td>
              <td className="py-2 text-right font-semibold text-ink-900 dark:text-white">
                {formatUsd(r.amount)}
              </td>
            </tr>
          ))}
          <tr className="border-t-2 border-ink-200 dark:border-ink-600">
            <td className="py-2 font-bold text-ink-900 dark:text-white">Total — School Plan</td>
            <td className="py-2 text-right font-bold text-ink-900 dark:text-white">
              {formatUsd(split.totalUsd)}/mo
            </td>
          </tr>
        </tbody>
      </table>
      {!split.balanced && (
        <p className="mt-2 text-xs text-red-600">
          The split does not add up to the $299/mo School Plan price — please check the pricing config.
        </p>
      )}
    </div>
  );
}
