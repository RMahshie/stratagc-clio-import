import { parseCsv } from "./csv";

export type RateRow = { matter: string; rate: string; nonBillable: boolean };

export type Entry = {
  before: string[];
  after: string[];
  problems: string[];
};

export type ConvertedSheet = {
  entries: Entry[];
  totalHours: number;
  problemCount: number;
};

export const BEFORE_COLUMNS = ["Day", "Time", "Project", "Tag", "Comments", "Member", "Task"];

export const AFTER_COLUMNS = [
  "date",
  "quantity",
  "matter",
  "activity_description",
  "note",
  "activity_user",
  "non_billable",
  "price",
];

// For each Clio column, the Everhour column it comes from; -1 marks a column the conversion adds.
export const AFTER_SOURCE = [0, 1, 2, 3, 4, 5, -1, -1];

export const NO_COMMENT = "No comment";

export const NUMERIC_BEFORE = new Set(["Time"]);
export const NUMERIC_AFTER = new Set(["quantity", "price"]);

export function matterKey(matter: string): string {
  return matter.replace(/\s+/g, " ").trim().toLowerCase();
}

export function convert(csvText: string, rates: RateRow[]): ConvertedSheet {
  const rows = parseCsv(csvText);
  const headerIndex = rows.findIndex((r) => r[0]?.trim() === "Day");
  if (headerIndex < 0) {
    throw new Error('This file doesn\'t look like an Everhour monthly timesheet: no row starts with "Day".');
  }
  const header = rows[headerIndex].map((h) => h.trim());
  const missing = BEFORE_COLUMNS.filter((c) => !header.includes(c));
  if (missing.length > 0) {
    throw new Error(`The Everhour file is missing these columns: ${missing.join(", ")}.`);
  }
  const positions = BEFORE_COLUMNS.map((c) => header.indexOf(c));
  const rateByMatter = new Map(rates.map((r) => [matterKey(r.matter), r]));

  const entries: Entry[] = [];
  let totalHours = 0;
  for (const row of rows.slice(headerIndex + 1)) {
    if (row.every((cell) => cell.trim() === "")) continue;
    if (row[0]?.trim() === "Total") break;

    const before = positions.map((p) => row[p] ?? "");
    const [day, time, project, tag, comments, member] = before.map((v) => v.trim());
    const problems: string[] = [];

    const dateParts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
    if (!dateParts) problems.push("Date isn't YYYY-MM-DD");
    const date = dateParts ? `${Number(dateParts[2])}/${Number(dateParts[3])}/${dateParts[1]}` : day;

    if (/^\d+(\.\d+)?$/.test(time) && Number(time) > 0) totalHours += Number(time);
    else problems.push("Time isn't a number");

    if (project === "") problems.push("No project");
    const rate = rateByMatter.get(matterKey(project));
    if (project !== "" && !rate) problems.push("Matter not in Rates");
    if (rate && !/^\d+(\.\d+)?$/.test(rate.rate.trim())) problems.push("Rate isn't a number");

    if (tag === "") problems.push("No tag");
    if ((tag.match(/#/g) ?? []).length > 1) problems.push("More than one tag");
    if (comments.replace(/\/\//g, "").trim() === "") problems.push(NO_COMMENT);

    entries.push({
      before,
      after: [
        date,
        time,
        project,
        tag.replace(/#/g, "").trim(),
        comments
          .split("//")
          .map((line) => line.trim())
          .join("\n"),
        member,
        rate?.nonBillable ? "1" : "FALSE",
        rate ? rate.rate.trim() : "0",
      ],
      problems,
    });
  }

  return {
    entries,
    totalHours: Math.round(totalHours * 100) / 100,
    problemCount: entries.filter((e) => e.problems.length > 0).length,
  };
}
