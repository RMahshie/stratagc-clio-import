import { describe, expect, it } from "vitest";
import { parseRates, ratesToCsv } from "./rates";

describe("parseRates", () => {
  it("reads a Matter,Rate file saved by Excel", () => {
    expect(parseRates("Matter,Rate\r\n2027-ACME-00001,450\r\n2027-GLOBEX CORP-00001,525\r\n")).toEqual([
      { matter: "2027-ACME-00001", rate: "450", nonBillable: false },
      { matter: "2027-GLOBEX CORP-00001", rate: "525", nonBillable: false },
    ]);
  });

  it("reads the optional non-billable column with any common yes value", () => {
    const text =
      "Matter,Rate ($/hour),Non billable\n" +
      "A-1,450,Yes\nB-1,450,x\nC-1,450,TRUE\nD-1,450,1\nE-1,450,\nF-1,450,no\n,,\n";
    expect(parseRates(text).map((r) => r.nonBillable)).toEqual([true, true, true, true, false, false]);
  });

  it("explains what's missing when the columns aren't there", () => {
    expect(() => parseRates("Client,Amount\nA,1\n")).toThrow(/Matter column and a Rate column/);
  });

  it("leaves rows with no matter and no rate out of the file", () => {
    expect(ratesToCsv([{ matter: "", rate: "", nonBillable: false }])).toBe("Matter,Rate,Non-billable\r\n");
  });

  it("writes a file that reads back the same", () => {
    const rates = [
      { matter: "2027-ACME, INC-00001", rate: "450", nonBillable: true },
      { matter: "2027-GLOBEX CORP-00001", rate: "525", nonBillable: false },
    ];
    expect(parseRates(ratesToCsv(rates))).toEqual(rates);
  });
});
