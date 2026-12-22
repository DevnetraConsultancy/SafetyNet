import { describe, expect, it } from "vitest";
import { reportFileName } from "./reportName";

const at = new Date("2026-12-22T08:45:00Z"); // 14:15 India time
describe("reportFileName", () => {
  it("daily", () => expect(reportFileName("day", "2026-12-22", "Steel Authority of India Limited", "HR", at))
    .toBe("SafetyNet Daily Report - Steel Authority of India Limited - HR - 22-12-2026 (Generated 22-12-2026 14-15).pdf"));
  it("monthly and yearly", () => {
    expect(reportFileName("month", "2026-12-22", "SAIL", "HR", at)).toBe("SafetyNet Monthly Report - SAIL - HR - 12-2026 (Generated 22-12-2026 14-15).pdf");
    expect(reportFileName("year", "2026-12-22", "SAIL", "HR", at)).toBe("SafetyNet Yearly Report - SAIL - HR - 2026 (Generated 22-12-2026 14-15).pdf");
  });
  it("removes characters Windows refuses", () => expect(reportFileName("day", "2026-12-22", 'A/B: "C"?', "R&D | Lab.", at))
    .toBe("SafetyNet Daily Report - A B C - R&D Lab - 22-12-2026 (Generated 22-12-2026 14-15).pdf"));
});
