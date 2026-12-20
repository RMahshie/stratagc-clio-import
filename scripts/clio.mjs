// Time-entry notes hold client comments that must never reach a developer's or Claude's screen,
// so every Clio read in this repo goes through clioGet.

const BASE = "https://app.clio.com/api/v4";
const NOTE = /note/i;

export function stripNotes(value) {
  if (Array.isArray(value)) return value.map(stripNotes);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !NOTE.test(key))
        .map(([key, inner]) => [key, stripNotes(inner)]),
    );
  }
  return value;
}

export async function clioGet(path, query = {}, { token = process.env.access_token, fetchImpl = fetch } = {}) {
  const url = new URL(`${BASE}${path}`);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, String(value));
  if (NOTE.test(decodeURIComponent(url.pathname + url.search))) {
    throw new Error(`Refused ${url.pathname}: requests that mention notes are blocked.`);
  }
  if (!token) throw new Error("access_token isn't set. Run the script through op run.");

  const res = await fetchImpl(url, { headers: { Authorization: `Bearer ${token}` } });
  const body = stripNotes(await res.json().catch(() => null));
  if (!res.ok) throw new Error(`Clio returned HTTP ${res.status} for ${url.pathname}: ${JSON.stringify(body)}`);
  return body;
}
