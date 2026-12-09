import type { Instance } from "./osmApi";
import { fetchCurrent } from "./osmApi";
import type { Change, OsmElement } from "./types";
import { elementKey } from "./types";

/* ---------- OAuth2 (authorization code + PKCE) ---------- */

// read_prefs: needed by user/details, to know the id of the logged-in user
const SCOPE = "write_api read_prefs";

function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const b of arr) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function redirectUri(): string {
  return location.origin + location.pathname;
}

const tokenKey = (instance: Instance): string => `osc-review:token:${instance.site}`;

export function getToken(instance: Instance): string | null {
  return sessionStorage.getItem(tokenKey(instance));
}

export function logout(instance: Instance): void {
  sessionStorage.removeItem(tokenKey(instance));
}

/** Redirects the browser to the OSM login/consent page. */
export async function startLogin(instance: Instance, clientId: string): Promise<void> {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
  const challenge = b64url(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
  );
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  sessionStorage.setItem(
    "osc-review:pkce",
    JSON.stringify({ verifier, state, clientId, site: instance.site }),
  );
  const url = new URL(`${instance.site}/oauth2/authorize`);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri(),
    scope: SCOPE,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();
  location.assign(url.toString());
}

/**
 * Call on page load: when the URL carries ?code=... from the OSM redirect,
 * trades it for a token. Returns the instance site it logged into, or null.
 */
export async function finishLoginIfRedirected(
  instances: Instance[],
): Promise<Instance | null> {
  const params = new URLSearchParams(location.search);
  const code = params.get("code");
  const raw = sessionStorage.getItem("osc-review:pkce");
  if (!code || !raw) return null;

  const saved = JSON.parse(raw) as {
    verifier: string;
    state: string;
    clientId: string;
    site: string;
  };
  sessionStorage.removeItem("osc-review:pkce");
  history.replaceState({}, "", redirectUri());
  if (params.get("state") !== saved.state) throw new Error("Invalid login response (state mismatch)");

  const instance = instances.find((i) => i.site === saved.site);
  if (!instance) throw new Error("Unknown OSM instance in login response");

  const res = await fetch(`${instance.site}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri(),
      client_id: saved.clientId,
      code_verifier: saved.verifier,
    }),
  });
  if (!res.ok) throw new Error(`Could not get an access token (${res.status})`);
  const data = (await res.json()) as { access_token: string };
  sessionStorage.setItem(tokenKey(instance), data.access_token);
  return instance;
}

/* ---------- osmChange / changeset ---------- */

const esc = (s: string): string =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

function elementXml(el: OsmElement, version: number, changeset: number): string {
  const head =
    `<${el.type} id="${el.id}" version="${version}" changeset="${changeset}"` +
    (el.type === "node" ? ` lat="${el.lat}" lon="${el.lon}"` : "");
  const tags = Object.entries(el.tags)
    .map(([k, v]) => `<tag k="${esc(k)}" v="${esc(v)}"/>`)
    .join("");
  const nodes = el.nodes.map((n) => `<nd ref="${n}"/>`).join("");
  const members = el.members
    .map((m) => `<member type="${m.type}" ref="${m.ref}" role="${esc(m.role)}"/>`)
    .join("");
  return `${head}>${nodes}${members}${tags}</${el.type}>`;
}

/**
 * Build the osmChange to send. The version of each modified/deleted element is
 * the one currently in OSM (the .osc may carry a placeholder such as 1).
 */
export function buildOsmChange(
  changes: Change[],
  current: Map<string, OsmElement>,
  changeset: number,
): string {
  const parts: string[] = [];
  for (const action of ["create", "modify", "delete"] as const) {
    const xml = changes
      .filter((c) => c.action === action)
      .map((c) => {
        const cur = current.get(elementKey(c.element.type, c.element.id));
        const version = action === "create" ? 1 : (cur?.version ?? c.element.version);
        return elementXml(c.element, version, changeset);
      })
      .join("");
    if (xml) parts.push(`<${action}>${xml}</${action}>`);
  }
  return `<osmChange version="0.6" generator="osc-review">${parts.join("")}</osmChange>`;
}

async function api(
  instance: Instance,
  token: string,
  method: string,
  path: string,
  body?: string,
): Promise<string> {
  const res = await fetch(`${instance.api}/api/0.6/${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "text/xml" },
    body,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text}`);
  return text;
}

/** The `comment` of each changeset in an OSM changesets list, newest first, without repeats. */
export function commentsFromChangesets(xml: string): string[] {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  const out: string[] = [];
  for (const cs of Array.from(doc.querySelectorAll("changeset"))) {
    const comment = cs.querySelector('tag[k="comment"]')?.getAttribute("v")?.trim();
    if (comment && !out.includes(comment)) out.push(comment);
  }
  return out;
}

/**
 * The changeset comments of the logged-in user, from OSM itself so they follow
 * the account and not the browser. OSM lists at most 100 changesets per request.
 */
export async function fetchRecentComments(instance: Instance, token: string, limit = 100): Promise<string[]> {
  const details = await api(instance, token, "GET", "user/details");
  const userId = new DOMParser()
    .parseFromString(details, "text/xml")
    .querySelector("user")
    ?.getAttribute("id");
  if (!userId) throw new Error("could not read your user id from OSM");
  const res = await fetch(`${instance.api}/api/0.6/changesets?user=${userId}&limit=${limit}`);
  if (!res.ok) throw new Error(`changesets: ${res.status}`);
  return commentsFromChangesets(await res.text());
}

export class StaleError extends Error {}

/**
 * Re-checks every element against OSM (refusing to upload if any version moved
 * since the diff was shown), opens a changeset, uploads and closes it.
 * `seen` is the state the user reviewed.
 */
export async function uploadChanges(
  instance: Instance,
  token: string,
  changes: Change[],
  seen: Map<string, OsmElement>,
  tags: Record<string, string>,
  log: (message: string) => void,
): Promise<number> {
  log("Checking whether anything changed in OSM since the diff…");
  const fresh = await fetchCurrent(
    instance,
    changes.filter((c) => c.action !== "create").map((c) => c.element),
  );
  for (const c of changes) {
    if (c.action === "create") continue;
    const key = elementKey(c.element.type, c.element.id);
    if (fresh.get(key)?.version !== seen.get(key)?.version) {
      throw new StaleError(
        `${key} changed in OSM after the diff was shown. Reload the file to see the diff again.`,
      );
    }
  }

  const changesetTags = Object.entries(tags)
    .filter(([, v]) => v.trim() !== "")
    .map(([k, v]) => `<tag k="${esc(k)}" v="${esc(v)}"/>`)
    .join("");
  log("Opening changeset…");
  const id = Number(
    await api(
      instance,
      token,
      "PUT",
      "changeset/create",
      `<osm><changeset>${changesetTags}</changeset></osm>`,
    ),
  );

  log(`Uploading ${changes.length} elements in changeset ${id}…`);
  try {
    await api(instance, token, "POST", `changeset/${id}/upload`, buildOsmChange(changes, fresh, id));
  } finally {
    await api(instance, token, "PUT", `changeset/${id}/close`).catch(() => undefined);
  }
  log(`Changeset ${id} uploaded and closed.`);
  return id;
}
