import type { Action, Change, ElementType, Member, OsmElement } from "./types";
export type TagChangeKind = "added" | "changed" | "removed";

export interface TagChange {
  key: string;
  kind: TagChangeKind;
  before?: string;
  after?: string;
}

export interface MemberDiff {
  added: Member[];
  removed: Member[];
  reordered: boolean;
  same: boolean;
  /** number of members in the OSM version and in the file */
  beforeCount: number;
  afterCount: number;
  /** positions whose member differs (1-based), when the members are the same set */
  moves: { position: number; before: Member; after: Member }[];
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
  geometryChanged: boolean;
  /** true when uploading this element would change something */
  changed: boolean;
}

const memberKey = (m: Member): string => `${m.type}/${m.ref}/${m.role}`;

/** A short description of what an element is, from its most telling tags. */
function kindOf(el: OsmElement): string {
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

export function diffMembers(before: Member[], after: Member[]): MemberDiff {
  const counts = new Map<string, number>();
  for (const m of before) counts.set(memberKey(m), (counts.get(memberKey(m)) ?? 0) + 1);

  const added: Member[] = [];
  for (const m of after) {
    const k = memberKey(m);
    const n = counts.get(k) ?? 0;
    if (n > 0) counts.set(k, n - 1);
    else added.push(m);
  }

  const removed: Member[] = [];
  const left = new Map(counts);
  for (const m of before) {
    const k = memberKey(m);
    const n = left.get(k) ?? 0;
    if (n > 0) {
      removed.push(m);
      left.set(k, n - 1);
    }
  }

  const sameSet = added.length === 0 && removed.length === 0;
  const sameOrder =
    before.length === after.length &&
    before.every((m, i) => after[i] !== undefined && memberKey(m) === memberKey(after[i]!));
  const moves: MemberDiff["moves"] = [];
  if (sameSet && !sameOrder) {
    before.forEach((m, i) => {
      const a = after[i];
      if (a && memberKey(m) !== memberKey(a)) {
        moves.push({ position: i + 1, before: m, after: a });
      }
    });
  }
  return {
    added,
    removed,
    reordered: sameSet && !sameOrder,
    same: sameSet && sameOrder,
    beforeCount: before.length,
    afterCount: after.length,
    moves,
  };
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
/** Keep the OSM members of one relation. */
export const skipMembersKey = (type: ElementType, id: number): string =>
  `${type}/${id}#members`;

/**
 * The change that would really be uploaded once the user's opt-outs are
 * applied: skipped tags go back to the value OSM has now (or stay absent), and
 * skipped members keep the current member list. Null when the whole element
 * is skipped.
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
  const members = skips.has(skipMembersKey(el.type, el.id)) ? current.members : el.members;
  return { ...change, element: { ...el, tags, members } };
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
