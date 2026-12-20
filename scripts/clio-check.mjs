import { clioGet } from "./clio.mjs";

const hasNoteKey = (value) =>
  Array.isArray(value)
    ? value.some(hasNoteKey)
    : value !== null && typeof value === "object"
      ? Object.entries(value).some(([key, inner]) => /note/i.test(key) || hasNoteKey(inner))
      : false;

const checks = [
  ["/users/who_am_i.json", { fields: "id,name" }],
  ["/matters.json", { status: "open", limit: 200, fields: "id,display_number,billing_method" }],
  ["/activity_descriptions.json", { limit: 200, fields: "id,name" }],
  ["/activities.json", { type: "TimeEntry", limit: 50, fields: "id,date,quantity,matter{id}" }],
];

for (const [path, query] of checks) {
  const body = await clioGet(path, query);
  const rows = Array.isArray(body.data) ? body.data.length : 1;
  console.log(`${path}: ${rows} rows, note keys present: ${hasNoteKey(body)}`);
}

try {
  await clioGet("/activities.json", { fields: "id,note" });
  console.log("note request: NOT refused");
} catch (e) {
  console.log(`note request: refused before reaching Clio (${e.message})`);
}
