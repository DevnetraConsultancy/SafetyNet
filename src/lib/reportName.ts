import type { Period } from "./analytics";

const PERIOD_FILE = { day: "Daily", month: "Monthly", year: "Yearly" } as const;
/** Windows does not allow \\ / : * ? " < > | in file names. */
const safeName = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "");
const pad = (n: number) => String(n).padStart(2, "0");

/** e.g. "SafetyNet Daily Report - Steel Authority of India Limited - HR - 22-12-2026 (Generated 22-12-2026 14-15).pdf". */
export function reportFileName(period: Period, date: string, org: string, department: string, now: Date): string {
  const [y, m, d] = date.split("-");
  const covers = period === "day" ? `${d}-${m}-${y}` : period === "month" ? `${m}-${y}` : y;
  const ist = new Date(now.getTime() + 330 * 60000);
  const made = `${pad(ist.getUTCDate())}-${pad(ist.getUTCMonth() + 1)}-${ist.getUTCFullYear()} ${pad(ist.getUTCHours())}-${pad(ist.getUTCMinutes())}`;
  const parts = [`SafetyNet ${PERIOD_FILE[period]} Report`, org, department, covers].map(safeName).filter(Boolean);
  return `${parts.join(" - ")} (Generated ${made}).pdf`;
}
