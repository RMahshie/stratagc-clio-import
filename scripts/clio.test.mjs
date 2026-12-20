import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { clioGet, stripNotes } from "./clio.mjs";

const reply = (status, body) => vi.fn(async () => ({ ok: status < 400, status, json: async () => body }));

describe("clioGet", () => {
  it.each([
    ["/activities.json", { fields: "id,note" }],
    ["/activities.json", { fields: "id,matter{id},NOTE" }],
    ["/activities.json?fields=id%2Cnote", {}],
    ["/notes.json", {}],
    ["/matters/1/notes.json", { fields: "id" }],
  ])("refuses %s %o without calling Clio", async (path, query) => {
    const fetchImpl = reply(200, { data: [] });
    await expect(clioGet(path, query, { token: "t", fetchImpl })).rejects.toThrow(/notes are blocked/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("removes note fields Clio sends even when they weren't requested", async () => {
    const fetchImpl = reply(200, {
      data: [{ id: 1, note: "FAKE", matter: { id: 2, notes: ["FAKE"] }, quantity: 60 }],
      meta: { Note: "FAKE" },
    });
    const body = await clioGet("/activities.json", { fields: "id,quantity" }, { token: "t", fetchImpl });
    expect(body).toEqual({ data: [{ id: 1, matter: { id: 2 }, quantity: 60 }], meta: {} });
    expect(JSON.stringify(body)).not.toContain("FAKE");
  });

  it("removes note fields from error messages", async () => {
    const fetchImpl = reply(422, { error: { type: "x", note: "FAKE" } });
    await expect(clioGet("/activities.json", {}, { token: "t", fetchImpl })).rejects.toThrow(
      /HTTP 422.*"type":"x"\}/,
    );
    await expect(clioGet("/activities.json", {}, { token: "t", fetchImpl })).rejects.not.toThrow(/FAKE/);
  });

  it("sends the token and the query", async () => {
    const fetchImpl = reply(200, { data: [] });
    await clioGet("/matters.json", { status: "open", fields: "id,display_number" }, { token: "abc", fetchImpl });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(String(url)).toBe("https://app.clio.com/api/v4/matters.json?status=open&fields=id%2Cdisplay_number");
    expect(init.headers.Authorization).toBe("Bearer abc");
  });
});

describe("repo", () => {
  it("calls Clio's API only from clio.mjs", () => {
    const root = fileURLToPath(new URL("..", import.meta.url));
    const files = readdirSync(root, { recursive: true }).filter(
      (f) => /\.(m?[jt]sx?|rs)$/.test(f) && !/node_modules|target|dist/.test(f) && !/(^|\/)clio(\.test)?\.mjs$/.test(f),
    );
    const offenders = files.filter((f) => /clio\.com\/api/i.test(readFileSync(join(root, f), "utf8")));
    expect(offenders).toEqual([]);
  });
});

describe("stripNotes", () => {
  it("leaves values without note keys unchanged", () => {
    const value = { a: [1, { b: null, c: "x" }], d: true };
    expect(stripNotes(value)).toEqual(value);
  });
});
