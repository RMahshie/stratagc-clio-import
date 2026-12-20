// Development scripts must never show the client comments in time-entry notes, so every Clio read
// in scripts/ goes through clioGet, which masks them. The app's own Clio code shows them normally.

const BASE = "https://app.clio.com/api/v4";
const NOTE = /note/i;
const SEPARATOR = /(\/\/|\r?\n)/;

export function maskText(text) {
  return text
    .split(SEPARATOR)
    .map((part, i) => {
      const isSeparator = i % 2 === 1;
      if (isSeparator) return part;
      return part.trim() === "" ? "" : "*****";
    })
    .join("");
}

function maskAll(value) {
  if (typeof value === "string") return maskText(value);
  if (Array.isArray(value)) return value.map(maskAll);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, maskAll(inner)]));
  }
  return value;
}

export function maskNotes(value) {
  if (Array.isArray(value)) return value.map(maskNotes);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [key, NOTE.test(key) ? maskAll(inner) : maskNotes(inner)]),
    );
  }
  return value;
}

export async function clioGet(path, query = {}, { token = process.env.access_token, fetchImpl = fetch } = {}) {
  const url = new URL(`${BASE}${path}`);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, String(value));
  // Clio's Notes resource keeps its text in "subject" and "detail", which the mask doesn't cover.
  if (NOTE.test(decodeURIComponent(url.pathname))) {
    throw new Error(`Refused ${url.pathname}: Clio's Notes endpoints are blocked.`);
  }
  if (!token) throw new Error("access_token isn't set. Run the script through op run.");

  const res = await fetchImpl(url, { headers: { Authorization: `Bearer ${token}` } });
  const body = maskNotes(await res.json().catch(() => null));
  if (!res.ok) throw new Error(`Clio returned HTTP ${res.status} for ${url.pathname}: ${JSON.stringify(body)}`);
  return body;
}
