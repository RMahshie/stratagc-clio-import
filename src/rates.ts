import type { RateRow } from "./convert";
import { parseCsv, toCsv } from "./csv";

const TRUE_VALUES = new Set(["1", "true", "yes", "y", "x"]);

export function parseRates(text: string): RateRow[] {
  const [header = [], ...rows] = parseCsv(text);
  const names = header.map((h) => h.toLowerCase().replace(/[^a-z]/g, ""));
  const matterAt = names.indexOf("matter");
  const rateAt = names.findIndex((n) => n.startsWith("rate"));
  const nonBillableAt = names.indexOf("nonbillable");
  if (matterAt < 0 || rateAt < 0) {
    throw new Error("The rates file needs a Matter column and a Rate column.");
  }
  return rows
    .filter((r) => r.some((cell) => cell.trim() !== ""))
    .map((r) => ({
      matter: (r[matterAt] ?? "").trim(),
      rate: (r[rateAt] ?? "").trim(),
      nonBillable: nonBillableAt >= 0 && TRUE_VALUES.has((r[nonBillableAt] ?? "").trim().toLowerCase()),
    }));
}

export function ratesToCsv(rates: RateRow[]): string {
  return toCsv([
    ["Matter", "Rate", "Non-billable"],
    ...rates.filter((r) => r.matter.trim() || r.rate.trim()).map((r) => [r.matter, r.rate, r.nonBillable ? "Yes" : ""]),
  ]);
}
