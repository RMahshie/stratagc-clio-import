import { clioGet } from "./clio.mjs";

const checks = [
  ["/users/who_am_i.json", { fields: "id,name" }],
  ["/matters.json", { status: "open", limit: 200, fields: "id,display_number,billing_method" }],
  ["/activity_descriptions.json", { limit: 200, fields: "id,name" }],
];
for (const [path, query] of checks) {
  const body = await clioGet(path, query);
  console.log(`${path}: ${Array.isArray(body.data) ? body.data.length : 1} rows`);
}

const { data: entries } = await clioGet("/activities.json", { type: "TimeEntry", limit: 50, fields: "id,date,note" });
const notes = entries.map((e) => e.note).filter((n) => typeof n === "string");
const unmasked = notes.filter((n) => !/^[*/\r\n]*$/.test(n)).length;
console.log(`/activities.json: ${entries.length} rows, ${notes.length} notes`);
if (unmasked > 0) {
  console.log(`MASKING FAILED for ${unmasked} notes; shapes withheld`);
  process.exit(1);
}
const shapes = {};
for (const n of notes) shapes[JSON.stringify(n)] = (shapes[JSON.stringify(n)] ?? 0) + 1;
console.log("masked note shapes:", shapes);

try {
  await clioGet("/notes.json", { fields: "id" });
  console.log("/notes.json: NOT refused");
} catch (e) {
  console.log(`/notes.json: refused before reaching Clio`);
}
