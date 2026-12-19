import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { AFTER_COLUMNS, NO_COMMENT, convert, type Entry, type RateRow } from "./convert";
import { parseCsv, toCsv } from "./csv";
import { parseRates } from "./rates";

const RATES: RateRow[] = [
  { matter: "2027-ACME-00001", rate: "450", nonBillable: true },
  { matter: "2027-GLOBEX CORP-00001", rate: "525", nonBillable: false },
];

const EVERHOUR_HEADER =
  'Monthly Timesheet,,,,,,\r\n"Period: Jan 1 - Jan 31, 2027",,,,,,\r\nDay,Time,Project,Tag,Comments,Member,Task\r\n';

describe("convert", () => {
  it("turns // into line breaks and applies rates and non-billable matters", () => {
    const csv =
      EVERHOUR_HEADER +
      '2027-01-05,1.50,2027-ACME-00001,#Dept - HR,"Call with client // Drafted memo, sent",Pat Lee,Acme - HR\r\n' +
      "2027-01-06,0.25,2027-GLOBEX CORP-00001,#Dept - Other,Reviewed contract,Pat Lee,Globex - Other\r\n" +
      "Total,1.75,2 projects,2 tags,1 comments,1 member,2 tasks";
    const { entries, problemCount } = convert(csv, RATES);
    expect(problemCount).toBe(0);
    expect(entries[0].after).toEqual([
      "1/5/2027",
      "1.50",
      "2027-ACME-00001",
      "Dept - HR",
      "Call with client\nDrafted memo, sent",
      "Pat Lee",
      "1",
      "450",
    ]);
    expect(entries[1].after.slice(6)).toEqual(["FALSE", "525"]);
  });

  it("reads Everhour's quoted format with a byte-order mark and LF line endings", () => {
    const csv =
      '﻿"Monthly Timesheet"\n"Period: Jan 1 - Jan 31, 2027"\nDay,Time,Project,Tag,Comments,Member,Task\n' +
      '2027-01-05,1.50,"2027-GLOBEX CORP-00001","#Dept - HR","Drafted policy","Pat Lee","Globex - HR"\n' +
      'Total,1.50,"1 project","1 tag","0 comments","1 member","1 task"\n';
    const { entries, problemCount } = convert(csv, RATES);
    expect(problemCount).toBe(0);
    expect(entries.map((e) => e.after)).toEqual([
      ["1/5/2027", "1.50", "2027-GLOBEX CORP-00001", "Dept - HR", "Drafted policy", "Pat Lee", "FALSE", "525"],
    ]);
  });

  it("matches matters to rates regardless of case and spacing", () => {
    const csv = EVERHOUR_HEADER + "2027-01-05,1.00,2027-acme-00001 ,#Dept - HR,,Pat Lee,Acme - HR\r\n";
    expect(convert(csv, RATES).entries[0].after.slice(6)).toEqual(["1", "450"]);
  });

  it("flags rows Clio would get wrong", () => {
    const csv =
      EVERHOUR_HEADER +
      "2027-01-05,1.00,2027-NEW CLIENT-00001,#Dept - HR,Call,Pat Lee,New - HR\r\n" +
      "2027-01-06,0.50,2027-ACME-00001,,Call,Pat Lee,Acme\r\n" +
      "2027-01-07,0.50,,#Dept - HR,Call,Pat Lee,No project\r\n" +
      "2027-01-08,0.50,2027-ACME-00001,#Dept - HR #Urgent,Call,Pat Lee,Acme\r\n" +
      "2027-01-09,0.50,2027-ACME-00001,#Dept - HR,,Pat Lee,Acme\r\n" +
      "2027-01-10,0.50,2027-ACME-00001,#Dept - HR, // ,Pat Lee,Acme\r\n";
    const { entries, problemCount } = convert(csv, RATES);
    expect(problemCount).toBe(6);
    expect(entries[0].problems).toEqual(["Matter not in Rates"]);
    expect(entries[0].after[7]).toBe("0");
    expect(entries[1].problems).toEqual(["No tag"]);
    expect(entries[2].problems).toEqual(["No project"]);
    expect(entries[3].problems).toEqual(["More than one tag"]);
    expect(entries[4].problems).toEqual([NO_COMMENT]);
    expect(entries[5].problems).toEqual([NO_COMMENT]);
  });

  it("rejects files that aren't Everhour timesheets", () => {
    expect(() => convert("a,b\r\n1,2\r\n", RATES)).toThrow(/Everhour monthly timesheet/);
  });
});

const sampleUrl = (name: string) => new URL(`../../${name}`, import.meta.url);
const sample = (name: string) => readFileSync(fileURLToPath(sampleUrl(name)), "utf8");
const SAMPLES = [
  "everhour last month.csv",
  "clio output for lsat month.csv",
  "Example time sheet(Rates).csv",
  "everhour raw - no comments.csv",
  "Removed Comments - Monthly_Timesheet_2026-Dec-01-2026-Dec-31.csv",
];

describe.skipIf(!SAMPLES.every((name) => existsSync(sampleUrl(name))))("real exports kept outside the repo", () => {
  const [clioHeader, ...clioRows] = parseCsv(sample("clio output for lsat month.csv")).filter((r) => r.length > 1);
  const at = (name: string) => clioHeader.indexOf(name);
  const nonBillableMatters = new Set(
    clioRows.filter((r) => r[at("Non-billable ($)")] !== "").map((r) => r[at("Matter number")].replace(/\s+/g, " ")),
  );
  // These copies had their comments removed, so "No comment" is the one problem every row should have.
  const onlyMissingComments = (entries: Entry[]) => entries.every((e) => e.problems.join() === NO_COMMENT);
  const rates = parseRates(sample("Example time sheet(Rates).csv")).map((r) => ({
    ...r,
    nonBillable: nonBillableMatters.has(r.matter),
  }));

  it("reproduces every entry that last month's import put into Clio", () => {
    const sheet = convert(sample("everhour last month.csv"), rates);
    expect(onlyMissingComments(sheet.entries)).toBe(true);
    expect(sheet.entries).toHaveLength(37);

    const key = (date: string, hours: number, matter: string, category: string, rate: number, nonBillable: boolean) =>
      [date, hours.toFixed(1), matter.replace(/\s+/g, " "), category, rate, nonBillable].join(" | ");
    const inClio = clioRows.map((r) => {
      const [m, d, y] = r[at("Date")].split("/");
      return key(
        `${Number(m)}/${Number(d)}/${y}`,
        Number(r[at("Hours")]),
        r[at("Matter number")],
        r[at("Activity category")],
        Number(r[at("Rate ($)")]),
        r[at("Non-billable ($)")] !== "",
      );
    });

    for (const { after } of sheet.entries) {
      const [date, quantity, matter, category, , , nonBillable, price] = after;
      const clioRounded = Math.ceil(Number(quantity) * 10 - 1e-9) / 10;
      const k = key(date, clioRounded, matter, category, Number(price), nonBillable === "1");
      const i = inClio.indexOf(k);
      expect(i, `no Clio entry for ${k}`).toBeGreaterThanOrEqual(0);
      inClio.splice(i, 1);
    }
  });

  it("converts this month's export with no problems", () => {
    const sheet = convert(sample("Removed Comments - Monthly_Timesheet_2026-Dec-01-2026-Dec-31.csv"), rates);
    expect(sheet.entries).toHaveLength(59);
    expect(onlyMissingComments(sheet.entries)).toBe(true);
    expect(sheet.totalHours).toBe(68.41);
    expect(sheet.entries[0].after[0]).toBe("12/18/2026");
    expect(sheet.entries.at(-1)!.after[0]).toBe("12/1/2026");
  });

  it("reads Everhour's own export the same as an Excel-saved copy", () => {
    const raw = convert(sample("everhour raw - no comments.csv"), rates);
    const excel = convert(sample("Removed Comments - Monthly_Timesheet_2026-Dec-01-2026-Dec-31.csv"), rates);
    expect(onlyMissingComments(raw.entries)).toBe(true);
    expect(raw.entries.map((e) => e.after)).toEqual(excel.entries.map((e) => e.after));
  });
});

describe("toCsv", () => {
  it("quotes fields with commas, quotes and line breaks so they read back unchanged", () => {
    const row = ["1/5/2027", "1.50", "M", "Dept - HR", 'Line one\nLine "two", end', "Pat Lee", "1", "450"];
    const text = toCsv([AFTER_COLUMNS, row]);
    expect(text.startsWith("date,quantity,matter,activity_description,note,activity_user,non_billable,price\r\n")).toBe(true);
    expect(parseCsv(text).slice(0, 2)).toEqual([AFTER_COLUMNS, row]);
  });
});
