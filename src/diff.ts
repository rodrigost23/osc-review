import type { Action, Change, ElementType, Member, OsmElement } from "./types";
export type TagChangeKind = "added" | "changed" | "removed";

export interface TagChange {
  key: string;
  kind: TagChangeKind;
  before?: string;
  after?: string;
}

/**
 * One line of the aligned member list. A member is identified by its type and
 * id (the `ref` attribute of `<member>`, not the `ref=*` tag); the role is
 * compared separately, so entry_only -> platform is one "role" line, not a
 * removal plus an addition.
 */
export type MemberRowKind = "same" | "role" | "added" | "removed" | "moved-out" | "moved-in";

export interface MemberRow {
  kind: MemberRowKind;
  /** the file's member, or OSM's for removed / moved-out rows */
  member: Member;
  /** roles on each side, when the member exists there */
  beforeRole?: string;
  afterRole?: string;
  /** 1-based positions in the OSM list and in the file's list */
  before?: number;
  after?: number;
  /** identifies this change inside its relation (absent for "same"); both halves of a move share it */
  changeKey?: string;
  /** internal: links the two halves of a move */
  pairId?: number;
}

export interface MemberDiff {
  rows: MemberRow[];
  same: boolean;
  /** number of members in the OSM version and in the file */
  beforeCount: number;
  afterCount: number;
  /** changes by kind (a move counts once) */
  counts: { added: number; removed: number; role: number; moved: number };
}

export interface Coords {
  lat: number;
  lon: number;
}

export interface ElementDiff {
  action: Action;
  type: ElementType;
  id: number;
  file: string;
  ref?: string;
  name?: string;
  /** what the element is, e.g. "type=route · route=bus" */
  kind: string;
  /** version currently in OSM; undefined when it could not be found */
  currentVersion?: number;
  /** modify/delete of something that does not exist (any more) in OSM */
  missing: boolean;
  tags: TagChange[];
  /** tags that are identical in OSM and in the file */
  sameTags: { key: string; value: string }[];
  members?: MemberDiff;
  /** nodes: where the file puts it, and where OSM has it when that differs */
  coords?: Coords;
  beforeCoords?: Coords;
  /** ways: how many nodes OSM has and how many the file has, when the list differs */
  nodeCounts?: { before: number; after: number };
  geometryChanged: boolean;
  /** true when uploading this element would change something */
  changed: boolean;
}

const memberId = (m: Member): string => `${m.type}/${m.ref}`;

const coordsOf = (el: OsmElement): Coords | undefined =>
  el.type === "node" && el.lat !== undefined && el.lon !== undefined
    ? { lat: el.lat, lon: el.lon }
    : undefined;

/** A short description of what an element is, from its most telling tags. */
export function kindOf(el: OsmElement): string {
  return ["type", "route", "route_master", "boundary", "highway", "public_transport"]
    .filter((k) => el.tags[k] !== undefined)
    .map((k) => `${k}=${el.tags[k]}`)
    .join(" · ");
}

export function diffTags(
  before: Record<string, string>,
  after: Record<string, string>,
): TagChange[] {
  const out: TagChange[] = [];
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of [...keys].sort()) {
    const b = before[key];
    const a = after[key];
    if (b === undefined && a !== undefined) {
      out.push({ key, kind: "added", after: a });
    } else if (b !== undefined && a === undefined) {
      out.push({ key, kind: "removed", before: b });
    } else if (b !== a) {
      out.push({ key, kind: "changed", before: b, after: a });
    }
  }
  return out;
}

/** Longest common subsequence of the two member lists by type+id: [indexInBefore, indexInAfter][]. */
function alignMembers(before: Member[], after: Member[]): [number, number][] {
  const b = before.map(memberId);
  const a = after.map(memberId);

  // identical head and tail need no table
  let start = 0;
  while (start < b.length && start < a.length && b[start] === a[start]) start++;
  let endB = b.length;
  let endA = a.length;
  while (endB > start && endA > start && b[endB - 1] === a[endA - 1]) {
    endB--;
    endA--;
  }

  const pairs: [number, number][] = [];
  for (let i = 0; i < start; i++) pairs.push([i, i]);

  const n = endB - start;
  const m = endA - start;
  if (n > 0 && m > 0) {
    const w = m + 1;
    const dp = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * w + j] =
          b[start + i] === a[start + j]
            ? dp[(i + 1) * w + j + 1]! + 1
            : Math.max(dp[(i + 1) * w + j]!, dp[i * w + j + 1]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (b[start + i] === a[start + j]) {
        pairs.push([start + i, start + j]);
        i++;
        j++;
      } else if (dp[(i + 1) * w + j]! >= dp[i * w + j + 1]!) i++;
      else j++;
    }
  }

  for (let k = 0; k < b.length - endB; k++) pairs.push([endB + k, endA + k]);
  return pairs;
}

/**
 * Align the OSM member list with the file's, line by line: unchanged, role
 * changed, added, removed, or moved (a member that is removed in one place and
 * added in another).
 */
export function diffMembers(before: Member[], after: Member[]): MemberDiff {
  const rows: MemberRow[] = [];
  let bi = 0;
  let aj = 0;
  const sentinel: [number, number] = [before.length, after.length];
  for (const [i, j] of [...alignMembers(before, after), sentinel]) {
    for (; bi < i; bi++) {
      const member = before[bi]!;
      rows.push({ kind: "removed", member, beforeRole: member.role, before: bi + 1 });
    }
    for (; aj < j; aj++) {
      const member = after[aj]!;
      rows.push({ kind: "added", member, afterRole: member.role, after: aj + 1 });
    }
    if (i < before.length) {
      const bm = before[i]!;
      const am = after[j]!;
      rows.push({
        kind: bm.role === am.role ? "same" : "role",
        member: am,
        beforeRole: bm.role,
        afterRole: am.role,
        before: i + 1,
        after: j + 1,
      });
      bi = i + 1;
      aj = j + 1;
    }
  }

  // a member removed here and added there is one move, not two changes
  const removedById = new Map<string, MemberRow[]>();
  for (const r of rows) {
    if (r.kind !== "removed") continue;
    const list = removedById.get(memberId(r.member)) ?? [];
    list.push(r);
    removedById.set(memberId(r.member), list);
  }
  let pairs = 0;
  for (const r of rows) {
    if (r.kind !== "added") continue;
    const out = removedById.get(memberId(r.member))?.shift();
    if (!out) continue;
    out.kind = "moved-out";
    r.kind = "moved-in";
    out.pairId = r.pairId = pairs++;
    r.beforeRole = out.beforeRole;
    r.before = out.before;
    out.afterRole = r.afterRole;
    out.after = r.after;
  }

  // names for the changes: type/id plus a counter, so a way that appears twice
  // in a route does not collide with itself
  const seen = new Map<string, number>();
  const pairKeys = new Map<number, string>();
  const counts = { added: 0, removed: 0, role: 0, moved: 0 };
  for (const r of rows) {
    if (r.kind === "same") continue;
    if (r.pairId !== undefined && pairKeys.has(r.pairId)) {
      r.changeKey = pairKeys.get(r.pairId);
      continue;
    }
    const id = memberId(r.member);
    const n = seen.get(id) ?? 0;
    seen.set(id, n + 1);
    r.changeKey = `${id}/${n}`;
    if (r.pairId !== undefined) pairKeys.set(r.pairId, r.changeKey);
    if (r.kind === "added") counts.added++;
    else if (r.kind === "removed") counts.removed++;
    else if (r.kind === "role") counts.role++;
    else counts.moved++;
  }

  return {
    rows,
    same: rows.every((r) => r.kind === "same"),
    beforeCount: before.length,
    afterCount: after.length,
    counts,
  };
}

/**
 * The member list that results from the file's changes, minus the ones the
 * user opted out of. With nothing skipped it is the file's list; with
 * everything skipped it is OSM's.
 */
export function applyMemberSkips(diff: MemberDiff, isSkipped: (changeKey: string) => boolean): Member[] {
  const out: Member[] = [];
  for (const r of diff.rows) {
    const skipped = r.changeKey !== undefined && isSkipped(r.changeKey);
    switch (r.kind) {
      case "same":
        out.push(r.member);
        break;
      case "role":
        out.push({ ...r.member, role: (skipped ? r.beforeRole : r.afterRole) ?? "" });
        break;
      case "added":
      case "moved-in":
        if (!skipped) out.push(r.member);
        break;
      case "removed":
      case "moved-out":
        if (skipped) out.push(r.member);
        break;
    }
  }
  return out;
}

function sameArray<T>(a: T[], b: T[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

export function diffElement(change: Change, current?: OsmElement): ElementDiff {
  const el = change.element;
  const shown = current && change.action !== "create" ? current : el;
  const base = {
    action: change.action,
    type: el.type,
    id: el.id,
    file: change.file,
    ref: shown.tags["ref"] ?? el.tags["ref"],
    name: shown.tags["name"] ?? el.tags["name"],
    kind: kindOf(shown.tags["type"] ? shown : el),
    currentVersion: current?.version,
  };

  if (change.action === "create") {
    return {
      ...base,
      missing: false,
      tags: diffTags({}, el.tags),
      sameTags: [],
      members: el.type === "relation" ? diffMembers([], el.members) : undefined,
      coords: coordsOf(el),
      geometryChanged: false,
      changed: true,
    };
  }

  if (!current) {
    return {
      ...base,
      missing: true,
      tags: [],
      sameTags: [],
      geometryChanged: false,
      changed: true,
    };
  }

  if (change.action === "delete") {
    return {
      ...base,
      missing: false,
      tags: diffTags(current.tags, {}),
      sameTags: [],
      geometryChanged: false,
      changed: true,
    };
  }

  const tags = diffTags(current.tags, el.tags);
  const sameTags = Object.entries(current.tags)
    .filter(([k, v]) => el.tags[k] === v)
    .map(([key, value]) => ({ key, value }));
  const members =
    el.type === "relation" ? diffMembers(current.members, el.members) : undefined;
  const geometryChanged =
    el.type === "way"
      ? !sameArray(current.nodes, el.nodes)
      : el.type === "node"
        ? current.lat !== el.lat || current.lon !== el.lon
        : false;

  return {
    ...base,
    missing: false,
    tags,
    sameTags,
    members,
    coords: coordsOf(el),
    beforeCoords: geometryChanged ? coordsOf(current) : undefined,
    nodeCounts:
      geometryChanged && el.type === "way"
        ? { before: current.nodes.length, after: el.nodes.length }
        : undefined,
    geometryChanged,
    changed: tags.length > 0 || (members ? !members.same : false) || geometryChanged,
  };
}

/* ---------- what the user chose NOT to change ---------- */

/** Keys of everything the user opted out of; see the helpers below. */
export type Skips = Set<string>;

/** Leave the whole element out of the upload. */
export const skipElementKey = (type: ElementType, id: number): string => `${type}/${id}`;
/** Keep the OSM value of one tag on one element. */
export const skipTagKey = (type: ElementType, id: number, tag: string): string =>
  `${type}/${id}#tag:${tag}`;
/** Keep the OSM position of a node, or the OSM node list of a way. */
export const skipGeometryKey = (type: ElementType, id: number): string =>
  `${type}/${id}#geometry`;
/** Keep the OSM members of one relation (all member changes at once). */
export const skipMembersKey = (type: ElementType, id: number): string =>
  `${type}/${id}#members`;
/** Skip one member change of a relation; `changeKey` comes from MemberRow. */
export const skipMemberKey = (type: ElementType, id: number, changeKey: string): string =>
  `${type}/${id}#m:${changeKey}`;

/**
 * Once every changed tag of a modified element is skipped, and nothing else of
 * it (geometry, members) is still going up, the element itself is skipped too.
 * Adds to `next` in place.
 */
export function autoSkipElements(next: Skips, diffs: ElementDiff[]): void {
  for (const d of diffs) {
    if (d.action !== "modify" || d.missing) continue;
    const elKey = skipElementKey(d.type, d.id);
    if (next.has(elKey)) continue;
    if (d.tags.length === 0) continue;
    if (!d.tags.every((t) => next.has(skipTagKey(d.type, d.id, t.key)))) continue;
    if (d.geometryChanged && !next.has(skipGeometryKey(d.type, d.id))) continue;
    if (d.members && !d.members.same && !next.has(skipMembersKey(d.type, d.id))) continue;
    next.add(elKey);
  }
}

/**
 * The change that would really be uploaded once the user's opt-outs are
 * applied: skipped tags go back to the value OSM has now (or stay absent), and
 * skipped members keep the current member list. Null when the whole element
 * is skipped. Member changes can be skipped one by one or all together.
 */
export function effectiveChange(
  change: Change,
  current: OsmElement | undefined,
  skips: Skips,
): Change | null {
  const el = change.element;
  if (skips.has(skipElementKey(el.type, el.id))) return null;
  if (change.action !== "modify" || !current) return change;

  const tags = { ...el.tags };
  for (const t of diffTags(current.tags, el.tags)) {
    if (!skips.has(skipTagKey(el.type, el.id, t.key))) continue;
    if (t.before === undefined) delete tags[t.key];
    else tags[t.key] = t.before;
  }
  let members = el.members;
  if (skips.has(skipMembersKey(el.type, el.id))) {
    members = current.members;
  } else if (el.type === "relation") {
    const d = diffMembers(current.members, el.members);
    if (!d.same) {
      members = applyMemberSkips(d, (k) => skips.has(skipMemberKey(el.type, el.id, k)));
    }
  }
  const out = { ...el, tags, members };
  if (skips.has(skipGeometryKey(el.type, el.id))) {
    out.nodes = current.nodes;
    out.lat = current.lat;
    out.lon = current.lon;
  }
  return { ...change, element: out };
}

export interface TagSummaryRow {
  key: string;
  added: number;
  changed: number;
  removed: number;
}

/** How many elements get each tag added / changed / removed. */
export function summarizeTags(diffs: ElementDiff[]): TagSummaryRow[] {
  const rows = new Map<string, TagSummaryRow>();
  for (const d of diffs) {
    for (const t of d.tags) {
      const row = rows.get(t.key) ?? { key: t.key, added: 0, changed: 0, removed: 0 };
      row[t.kind] += 1;
      rows.set(t.key, row);
    }
  }
  return [...rows.values()].sort(
    (a, b) =>
      b.added + b.changed + b.removed - (a.added + a.changed + a.removed) ||
      a.key.localeCompare(b.key),
  );
}
