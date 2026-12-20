import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { clioGet, maskNotes, maskText } from "./clio.mjs";

const reply = (status, body) => vi.fn(async () => ({ ok: status < 400, status, json: async () => body }));

describe("maskText", () => {
  it.each([
    ["Call with client // Drafted memo, sent", "*****//*****"],
    ["Line one\nLine two\r\nLine three", "*****\n*****\r\n*****"],
    ["Single line", "*****"],
    ["Trailing separator //", "*****//"],
    ["// leading", "//*****"],
    ["a ////b", "*****////*****"],
    ["   ", ""],
    ["", ""],
  ])("masks %j as %j", (input, expected) => {
    expect(maskText(input)).toBe(expected);
  });

  it("gives every piece the same mask whatever its length", () => {
    expect(maskText("x // a much longer second piece of text")).toBe("*****//*****");
  });
});

describe("clioGet", () => {
  it.each([["/notes.json"], ["/matters/1/notes.json"], ["/Notes.json"]])(
    "refuses %s without calling Clio",
    async (path) => {
      const fetchImpl = reply(200, { data: [] });
      await expect(clioGet(path, {}, { token: "t", fetchImpl })).rejects.toThrow(/Notes endpoints are blocked/);
      expect(fetchImpl).not.toHaveBeenCalled();
    },
  );

  it("masks notes at any depth and leaves other fields alone", async () => {
    const fetchImpl = reply(200, {
      data: [
        { id: 1, note: "FAKE // FAKE TOO", quantity: 60, matter: { id: 2, notes: ["FAKE", null] } },
        { id: 3, note: null, quantity: 120 },
      ],
      meta: { Note: { text: "FAKE" } },
    });
    const body = await clioGet("/activities.json", { fields: "id,note,quantity" }, { token: "t", fetchImpl });
    expect(body).toEqual({
      data: [
        { id: 1, note: "*****//*****", quantity: 60, matter: { id: 2, notes: ["*****", null] } },
        { id: 3, note: null, quantity: 120 },
      ],
      meta: { Note: { text: "*****" } },
    });
    expect(JSON.stringify(body)).not.toContain("FAKE");
  });

  it("masks notes in error messages", async () => {
    const fetchImpl = reply(422, { error: { type: "x", note: "FAKE" } });
    const error = await clioGet("/activities.json", {}, { token: "t", fetchImpl }).catch((e) => e);
    expect(error.message).toMatch(/HTTP 422/);
    expect(error.message).not.toContain("FAKE");
  });

  it("sends the token and the query", async () => {
    const fetchImpl = reply(200, { data: [] });
    await clioGet("/matters.json", { status: "open", fields: "id,display_number" }, { token: "abc", fetchImpl });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(String(url)).toBe("https://app.clio.com/api/v4/matters.json?status=open&fields=id%2Cdisplay_number");
    expect(init.headers.Authorization).toBe("Bearer abc");
  });
});

describe("maskNotes", () => {
  it("leaves values without note keys unchanged", () => {
    const value = { a: [1, { b: null, c: "x" }], d: true };
    expect(maskNotes(value)).toEqual(value);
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
