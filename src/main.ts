import "./style.css";
import type { ElementDiff, MemberDiff, TagChangeKind } from "./diff";
import {
  diffElement,
  effectiveChange,
  skipElementKey,
  skipMembersKey,
  skipTagKey,
  summarizeTags,
} from "./diff";
import { INSTANCES, fetchCurrent } from "./osmApi";
import type { Instance } from "./osmApi";
import { parseOsc } from "./parseOsc";
import type { Change, Member, OsmElement } from "./types";
import { elementKey } from "./types";
import {
  finishLoginIfRedirected,
  getToken,
  logout,
  startLogin,
  uploadChanges,
} from "./upload";

/* ---------- tiny DOM helper ---------- */

type Child = Node | string | null | undefined | false;

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<Record<string, unknown>> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") el.className = String(v);
    else if (k.startsWith("on") && typeof v === "function")
      el.addEventListener(k.slice(2), v as EventListener);
    else if (k in el) (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, String(v));
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === "string" ? document.createTextNode(c) : c);
  }
  return el;
}

/* ---------- state ---------- */

interface State {
  instanceKey: string;
  files: { name: string; changes: Change[] }[];
  current: Map<string, OsmElement>;
  diffs: ElementDiff[];
  loading: string;
  filters: {
    kinds: Record<TagChangeKind, boolean>;
    key: string;
    search: string;
    showUnchanged: boolean;
    showAllTags: boolean;
  };
  /** things the user chose NOT to upload (see diff.ts) */
  skips: Set<string>;
  comment: string;
  source: string;
  logLines: string[];
  busy: boolean;
}

const state: State = {
  instanceKey: localStorage.getItem("osc-review:instance") ?? "production",
  files: [],
  current: new Map(),
  diffs: [],
  loading: "",
  filters: {
    kinds: { added: true, changed: true, removed: true },
    key: "",
    search: "",
    showUnchanged: false,
    showAllTags: false,
  },
  skips: new Set(),
  comment: localStorage.getItem("osc-review:comment") ?? "",
  source: localStorage.getItem("osc-review:source") ?? "",
  logLines: [],
  busy: false,
};

function toggleSkip(key: string, skip: boolean): void {
  if (skip) state.skips.add(key);
  else state.skips.delete(key);
  render();
}

/** What would be uploaded from one file after the user's opt-outs. */
function changesToUpload(fileName: string): Change[] {
  const file = state.files.find((f) => f.name === fileName);
  if (!file) return [];
  const out: Change[] = [];
  for (const c of file.changes) {
    const cur = state.current.get(elementKey(c.element.type, c.element.id));
    const eff = effectiveChange(c, cur, state.skips);
    if (!eff) continue;
    const d = diffElement(eff, cur);
    if (d.changed && !d.missing) out.push(eff);
  }
  return out;
}

const instance = (): Instance => INSTANCES[state.instanceKey] ?? INSTANCES["production"]!;
const clientIdKey = (): string => `osc-review:clientId:${instance().site}`;

// Optional, from a git-ignored .env at build time (VITE_OSM_CLIENT_ID and
// VITE_OSM_DEV_CLIENT_ID). When absent the page asks for the id instead.
const BUILT_IN_CLIENT_ID: Record<string, string | undefined> = {
  production: import.meta.env["VITE_OSM_CLIENT_ID"],
  dev: import.meta.env["VITE_OSM_DEV_CLIENT_ID"],
};
const builtInClientId = (): string => BUILT_IN_CLIENT_ID[state.instanceKey]?.trim() ?? "";
const clientIdValue = (): string =>
  builtInClientId() || localStorage.getItem(clientIdKey())?.trim() || "";

/* ---------- loading files ---------- */

async function loadFiles(list: FileList | File[]): Promise<void> {
  const incoming = Array.from(list).filter((f) => /\.(osc|xml)$/i.test(f.name));
  if (!incoming.length) return;
  try {
    for (const file of incoming) {
      state.loading = `Reading ${file.name}…`;
      render();
      const changes = parseOsc(await file.text(), file.name);
      state.files = state.files.filter((f) => f.name !== file.name);
      state.files.push({ name: file.name, changes });
    }
    await refreshDiff();
  } catch (e) {
    state.loading = "";
    log(`Error: ${(e as Error).message}`);
  }
  render();
}

async function refreshDiff(): Promise<void> {
  const all = state.files.flatMap((f) => f.changes);
  const wanted = all.filter((c) => c.action !== "create").map((c) => c.element);
  state.current = await fetchCurrent(instance(), wanted, (done, total) => {
    state.loading = `Fetching current versions from OSM: ${done}/${total}`;
    render();
  });
  state.diffs = all.map((c) =>
    diffElement(c, state.current.get(elementKey(c.element.type, c.element.id))),
  );
  state.loading = "";
}

function log(message: string): void {
  state.logLines.push(message);
  render();
}

/* ---------- filtering ---------- */

function visibleDiffs(): ElementDiff[] {
  const f = state.filters;
  const q = f.search.trim().toLowerCase();
  return state.diffs.filter((d) => {
    if (!f.showUnchanged && !d.changed) return false;
    if (q) {
      const hay = `${d.ref ?? ""} ${d.name ?? ""} ${d.id}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (f.key || !(f.kinds.added && f.kinds.changed && f.kinds.removed)) {
      return d.tags.some((t) => (!f.key || t.key === f.key) && f.kinds[t.kind]);
    }
    return true;
  });
}

/* ---------- rendering ---------- */

function renderControls(): HTMLElement {
  const select = h(
    "select",
    {
      onchange: (e: Event) => {
        state.instanceKey = (e.target as HTMLSelectElement).value;
        localStorage.setItem("osc-review:instance", state.instanceKey);
        if (state.files.length) void refreshDiff().then(render);
        render();
      },
    },
    ...Object.entries(INSTANCES).map(([k, v]) =>
      h("option", { value: k, selected: k === state.instanceKey }, v.label),
    ),
  );

  const drop = h(
    "label",
    { class: "drop" },
    "Drop one or more .osc files here, or click to choose",
    h("input", {
      type: "file",
      multiple: true,
      accept: ".osc,.xml",
      hidden: true,
      onchange: (e: Event) => {
        const input = e.target as HTMLInputElement;
        if (input.files) void loadFiles(input.files);
        input.value = "";
      },
    }),
  );
  drop.addEventListener("dragover", (e) => {
    e.preventDefault();
    drop.classList.add("over");
  });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => {
    e.preventDefault();
    drop.classList.remove("over");
    if (e.dataTransfer?.files) void loadFiles(e.dataTransfer.files);
  });

  return h("section", { class: "panel" }, h("label", {}, "Server: ", select), drop);
}

function renderSummary(): HTMLElement | null {
  if (!state.diffs.length) return null;
  const changed = state.diffs.filter((d) => d.changed);
  const count = (fn: (d: ElementDiff) => boolean): number => changed.filter(fn).length;
  const rows = summarizeTags(state.diffs);

  const table = h(
    "table",
    { class: "summary" },
    h(
      "thead",
      {},
      h("tr", {}, h("th", {}, "Tag"), h("th", {}, "Added"), h("th", {}, "Changed"), h("th", {}, "Removed")),
    ),
    h(
      "tbody",
      {},
      ...rows.map((r) =>
        h(
          "tr",
          {
            class: state.filters.key === r.key ? "active" : "",
            onclick: () => {
              state.filters.key = state.filters.key === r.key ? "" : r.key;
              render();
            },
          },
          h("td", {}, r.key),
          h("td", {}, String(r.added || "")),
          h("td", {}, String(r.changed || "")),
          h("td", { class: r.removed ? "bad" : "" }, String(r.removed || "")),
        ),
      ),
    ),
  );

  const memberChanged = count((d) => !!d.members && !d.members.same);
  const missing = count((d) => d.missing);
  return h(
    "section",
    { class: "panel" },
    h(
      "p",
      {},
      `${state.diffs.length} elements in the files; `,
      h("b", {}, `${changed.length} with a real change`),
      ` (${state.diffs.length - changed.length} already match OSM). `,
      `Members changed: ${memberChanged}. `,
      missing ? h("b", { class: "bad" }, `Not found in OSM: ${missing}. `) : null,
    ),
    h("p", { class: "hint" }, "Click a tag to filter the table by it."),
    table,
  );
}

function renderFilters(): HTMLElement | null {
  if (!state.diffs.length) return null;
  const f = state.filters;
  const kindBox = (kind: TagChangeKind, label: string): HTMLElement =>
    h(
      "label",
      {},
      h("input", {
        type: "checkbox",
        checked: f.kinds[kind],
        onchange: (e: Event) => {
          f.kinds[kind] = (e.target as HTMLInputElement).checked;
          render();
        },
      }),
      ` ${label}`,
    );
  return h(
    "section",
    { class: "panel filters" },
    kindBox("added", "added"),
    kindBox("changed", "changed"),
    kindBox("removed", "removed"),
    h(
      "label",
      {},
      h("input", {
        type: "checkbox",
        checked: f.showUnchanged,
        onchange: (e: Event) => {
          f.showUnchanged = (e.target as HTMLInputElement).checked;
          render();
        },
      }),
      " also list elements identical to OSM",
    ),
    h(
      "label",
      {},
      h("input", {
        type: "checkbox",
        checked: f.showAllTags,
        onchange: (e: Event) => {
          f.showAllTags = (e.target as HTMLInputElement).checked;
          render();
        },
      }),
      " show all tags (including unchanged)",
    ),
    h("input", {
      type: "search",
      placeholder: "search by ref, name or id",
      value: f.search,
      oninput: (e: Event) => {
        f.search = (e.target as HTMLInputElement).value;
        renderTableOnly();
      },
    }),
    f.key
      ? h(
          "button",
          {
            onclick: () => {
              f.key = "";
              render();
            },
          },
          `tag: ${f.key} ✕`,
        )
      : null,
    f.key ? bulkTagButtons(f.key) : null,
  );
}

/** With a tag filter on: opt that tag out (or back in) on every element shown. */
function bulkTagButtons(tag: string): HTMLElement {
  const targets = visibleDiffs().filter(
    (d) => d.action === "modify" && !d.missing && d.tags.some((t) => t.key === tag),
  );
  const set = (skip: boolean): void => {
    for (const d of targets) {
      const k = skipTagKey(d.type, d.id, tag);
      if (skip) state.skips.add(k);
      else state.skips.delete(k);
    }
    render();
  };
  return h(
    "span",
    { class: "bulk" },
    h("button", { onclick: () => set(true) }, `Keep OSM's "${tag}" on all ${targets.length} shown`),
    h("button", { onclick: () => set(false) }, `Upload "${tag}" on all ${targets.length} shown`),
  );
}

type RowKind = TagChangeKind | "same";
interface RowTag {
  key: string;
  kind: RowKind;
  before?: string;
  after?: string;
}

const KIND_LABEL: Record<RowKind, string> = {
  added: "+",
  changed: "~",
  removed: "−",
  same: "=",
};

function memberLabel(mb: Member): HTMLElement {
  return h(
    "div",
    { class: "member" },
    h(
      "a",
      {
        href: `${instance().site}/${mb.type}/${mb.ref}`,
        target: "_blank",
        rel: "noreferrer",
      },
      `${mb.type} ${mb.ref}`,
    ),
    mb.role ? ` (${mb.role})` : " (no role)",
  );
}

/** Always says what happens to the members; details expand when they change. */
function memberBlock(d: ElementDiff, m: MemberDiff): HTMLElement {
  if (d.action === "create") {
    return h("div", { class: "members same" }, `members: ${m.afterCount} (new)`);
  }
  const membersKey = skipMembersKey(d.type, d.id);
  const membersSkipped = state.skips.has(membersKey);
  const includeMembers = (): HTMLElement =>
    h(
      "label",
      { class: "include-el" },
      h("input", {
        type: "checkbox",
        checked: !membersSkipped,
        onchange: (e: Event) => toggleSkip(membersKey, !(e.target as HTMLInputElement).checked),
      }),
      membersSkipped ? " keep the members OSM has" : " upload the member changes",
    );
  if (m.same) {
    return h(
      "div",
      { class: "members same" },
      `members: ${m.afterCount}, unchanged ✓`,
    );
  }
  const parts = [
    m.added.length ? `+${m.added.length} added` : "",
    m.removed.length ? `−${m.removed.length} removed` : "",
    m.reordered ? `${m.moves.length} moved` : "",
  ].filter(Boolean);
  const section = (title: string, items: Child[]): Child =>
    items.length ? h("div", {}, h("b", {}, title), ...items) : null;

  return h(
    "details",
    { class: `members changed${membersSkipped ? " skipped" : ""}` },
    h(
      "summary",
      {},
      `members: ${m.beforeCount} → ${m.afterCount} (${parts.join(", ")})`,
    ),
    includeMembers(),
    section("Added", m.added.map(memberLabel)),
    section("Removed", m.removed.map(memberLabel)),
    section(
      "Order changed (position: before → after)",
      m.moves.slice(0, 50).map((mv) =>
        h(
          "div",
          { class: "member" },
          `#${mv.position}: ${mv.before.type} ${mv.before.ref} (${mv.before.role || "no role"}) → ${mv.after.type} ${mv.after.ref} (${mv.after.role || "no role"})`,
        ),
      ),
    ),
    m.moves.length > 50 ? h("div", { class: "hint" }, `…and ${m.moves.length - 50} more`) : null,
  );
}

function elementCell(d: ElementDiff): HTMLTableCellElement {
  const link = h(
    "a",
    { href: `${instance().site}/${d.type}/${d.id}`, target: "_blank", rel: "noreferrer" },
    `${d.type} ${d.id}`,
  );
  const m = d.members;
  const badges: Child[] = [];
  if (d.action !== "modify") badges.push(h("span", { class: "badge" }, d.action));
  if (d.missing) badges.push(h("span", { class: "badge bad" }, "not in OSM"));
  if (m) badges.push(memberBlock(d, m));
  if (d.geometryChanged) badges.push(h("span", { class: "badge warn" }, "geometry"));
  const elementSkipped = state.skips.has(skipElementKey(d.type, d.id));
  const includeElement = h(
    "label",
    { class: "include-el" },
    h("input", {
      type: "checkbox",
      checked: !elementSkipped,
      onchange: (e: Event) =>
        toggleSkip(skipElementKey(d.type, d.id), !(e.target as HTMLInputElement).checked),
    }),
    elementSkipped ? " left out of the upload" : " upload this element",
  );
  return h(
    "td",
    { class: `el${elementSkipped ? " skipped" : ""}` },
    includeElement,
    link,
    d.kind ? h("div", { class: "kind" }, d.kind) : null,
    d.ref ? h("div", {}, h("span", { class: "label" }, "ref "), h("b", {}, d.ref)) : null,
    d.name ? h("div", { class: "name" }, d.name) : null,
    ...badges,
  );
}

function renderTable(): HTMLElement {
  const f = state.filters;
  const diffs = visibleDiffs();
  const tbody = h("tbody", {});
  let rows = 0;
  for (const d of diffs) {
    const changes: RowTag[] = d.tags.filter(
      (t) => (!f.key || t.key === f.key) && f.kinds[t.kind],
    );
    const same: RowTag[] = f.showAllTags
      ? d.sameTags
          .filter((t) => !f.key || t.key === f.key)
          .map((t) => ({ key: t.key, kind: "same", before: t.value, after: t.value }))
      : [];
    const tags = [...changes, ...same].sort((a, b) => a.key.localeCompare(b.key));
    const span = Math.max(tags.length, 1);
    const elementSkipped = state.skips.has(skipElementKey(d.type, d.id));
    tags.forEach((t, i) => {
      const tagKey = skipTagKey(d.type, d.id, t.key);
      const tagSkipped = elementSkipped || state.skips.has(tagKey);
      const tr = h("tr", {
        class: `kind-${t.kind}${i === 0 ? " group-start" : ""}${tagSkipped ? " skipped" : ""}`,
      });
      if (i === 0) {
        const cell = elementCell(d);
        cell.setAttribute("rowspan", String(span));
        tr.append(cell);
      }
      const canSkip = t.kind !== "same" && d.action === "modify" && !d.missing;
      tr.append(
        h(
          "td",
          { class: "inc", title: "uncheck to keep the value OSM has now" },
          canSkip
            ? h("input", {
                type: "checkbox",
                checked: !state.skips.has(tagKey),
                disabled: elementSkipped,
                onchange: (e: Event) =>
                  toggleSkip(tagKey, !(e.target as HTMLInputElement).checked),
              })
            : null,
        ),
        h("td", { class: "key" }, t.key),
        h("td", { class: "k" }, KIND_LABEL[t.kind]),
        h("td", { class: "before" }, t.before ?? ""),
        h("td", { class: "after" }, t.after ?? ""),
      );
      tbody.append(tr);
      rows++;
    });
    if (!tags.length) {
      const tr = h(
        "tr",
        { class: "group-start" },
        elementCell(d),
        h("td", { colSpan: 5, class: "hint" }, "no tag changes"),
      );
      tbody.append(tr);
      rows++;
    }
  }
  return h(
    "div",
    { id: "table-wrap" },
    h("p", { class: "hint" }, `${diffs.length} elements, ${rows} rows`),
    h(
      "table",
      { class: "diff" },
      h(
        "thead",
        {},
        h("tr", {}, h("th", {}, "Element"), h("th", { title: "include in the upload" }, "Up"), h("th", {}, "Tag"), h("th", {}, ""), h("th", {}, "Before (OSM now)"), h("th", {}, "After (file)")),
      ),
      tbody,
    ),
  );
}

function renderTableOnly(): void {
  const old = document.getElementById("table-wrap");
  if (old) old.replaceWith(renderTable());
}

function renderUpload(): HTMLElement | null {
  if (!state.files.length || !state.diffs.length) return null;
  const inst = instance();
  const token = getToken(inst);

  const clientId = h("input", {
    type: "text",
    placeholder: "OAuth2 application client id",
    value: localStorage.getItem(clientIdKey()) ?? "",
    oninput: (e: Event) =>
      localStorage.setItem(clientIdKey(), (e.target as HTMLInputElement).value.trim()),
  });

  const login = token
    ? h(
        "p",
        {},
        "Logged in. ",
        h(
          "button",
          {
            onclick: () => {
              logout(inst);
              render();
            },
          },
          "Log out",
        ),
      )
    : h(
        "p",
        {},
        builtInClientId() ? null : clientId,
        " ",
        h(
          "button",
          {
            onclick: () => {
              const id = clientIdValue();
              if (!id) return log("Enter the client id first.");
              void startLogin(inst, id);
            },
          },
          "Log in to OSM",
        ),
        builtInClientId()
          ? null
          : h(
              "div",
              { class: "hint" },
              `Register an application at ${inst.site}/oauth2/applications with the write_api permission and redirect URI ${location.origin + location.pathname}. The client id is only kept in this browser.`,
            ),
      );

  const fileRows = state.files.map((file) => {
    const toSend = changesToUpload(file.name);
    return h(
      "p",
      {},
      h("b", {}, file.name),
      ` — ${toSend.length} elements to upload `,
      h(
        "button",
        {
          disabled: !token || state.busy || toSend.length === 0 || state.comment.trim() === "",
          onclick: () => void send(file.name, toSend),
        },
        "Upload this file",
      ),
    );
  });

  return h(
    "section",
    { class: "panel" },
    h("h3", {}, "Upload"),
    login,
    h(
      "p",
      {},
      h("input", {
        type: "text",
        class: "wide",
        placeholder: "changeset comment (required)",
        value: state.comment,
        oninput: (e: Event) => {
          state.comment = (e.target as HTMLInputElement).value;
          localStorage.setItem("osc-review:comment", state.comment);
        },
        onchange: () => render(),
      }),
    ),
    h(
      "p",
      {},
      h("input", {
        type: "text",
        class: "wide",
        placeholder: "source (optional)",
        value: state.source,
        oninput: (e: Event) => {
          state.source = (e.target as HTMLInputElement).value;
          localStorage.setItem("osc-review:source", state.source);
        },
      }),
    ),
    ...fileRows,
    state.logLines.length ? h("pre", { class: "log" }, state.logLines.join("\n")) : null,
  );
}

async function send(fileName: string, toSend: Change[]): Promise<void> {
  const token = getToken(instance());
  if (!token) return;
  if (
    !confirm(
      `Upload ${toSend.length} elements from ${fileName} to ${instance().label}?\n\nComment: ${state.comment}`,
    )
  )
    return;
  state.busy = true;
  render();
  try {
    await uploadChanges(
      instance(),
      token,
      toSend,
      state.current,
      { comment: state.comment, source: state.source, created_by: "osc-review" },
      log,
    );
    // what was uploaded is now in OSM: show the diff again against the new state
    await refreshDiff();
  } catch (e) {
    log(`Error: ${(e as Error).message}`);
  } finally {
    state.busy = false;
    render();
  }
}

function render(): void {
  const app = document.getElementById("app");
  if (!app) return;
  const scrollY = window.scrollY;
  app.replaceChildren(
    ...([
      h("h1", {}, "osc-review"),
      h(
        "p",
        { class: "hint" },
        "Compares every element of an .osc file with its current state in OSM and uploads exactly what the table shows.",
      ),
      renderControls(),
      state.loading ? h("p", { class: "loading" }, state.loading) : null,
      renderSummary(),
      renderFilters(),
      state.diffs.length ? renderTable() : null,
      renderUpload(),
      // errors must be visible even before there is a diff to show
      state.diffs.length || !state.logLines.length
        ? null
        : h("pre", { class: "log bad" }, state.logLines.join("\n")),
    ].filter((n): n is HTMLElement => n !== null)),
  );
  window.scrollTo(0, scrollY);
}

/* ---------- start ---------- */

void (async () => {
  try {
    const logged = await finishLoginIfRedirected(Object.values(INSTANCES));
    if (logged) {
      state.instanceKey =
        Object.entries(INSTANCES).find(([, v]) => v.site === logged.site)?.[0] ??
        state.instanceKey;
      state.logLines.push(`Logged in to ${logged.label}.`);
    }
  } catch (e) {
    state.logLines.push(`Login error: ${(e as Error).message}`);
  }
  render();
})();
