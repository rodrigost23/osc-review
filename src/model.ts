import { diffElement, effectiveChange, skipMemberKey } from './diff.ts'
import type { Coords, ElementDiff, Skips, TagChangeKind } from './diff.ts'
import type { Change, OsmElement } from './types.ts'
import { elementKey } from './types.ts'

export interface LoadedFile {
  name: string
  changes: Change[]
}

/** A node the files themselves carry (e.g. one a relation member refers to by its temporary id). */
export interface FileNode extends Coords {
  name?: string
}

/** Nodes in the loaded files, by "node/ID", to show where a new stop is. */
export function buildFileNodes(files: LoadedFile[]): Map<string, FileNode> {
  const out = new Map<string, FileNode>()
  for (const f of files) {
    for (const c of f.changes) {
      const el = c.element
      if (el.type !== 'node' || el.lat === undefined || el.lon === undefined) continue
      out.set(elementKey(el.type, el.id), { lat: el.lat, lon: el.lon, name: el.tags['name'] })
    }
  }
  return out
}

export type MemberBulkKind = 'role' | 'moved' | 'added' | 'removed'

/**
 * The opt-out keys of every member change of one kind, over the given
 * elements. Only relations that are modified in OSM can opt out.
 */
export function memberChangeKeys(diffs: ElementDiff[]): Record<MemberBulkKind, string[]> {
  const out: Record<MemberBulkKind, string[]> = { role: [], moved: [], added: [], removed: [] }
  for (const d of diffs) {
    if (d.action !== 'modify' || d.missing || !d.members) continue
    for (const r of d.members.rows) {
      if (r.changeKey === undefined) continue
      const key = skipMemberKey(d.type, d.id, r.changeKey)
      if (r.kind === 'role') out.role.push(key)
      else if (r.kind === 'moved-in') out.moved.push(key)
      else if (r.kind === 'added') out.added.push(key)
      else if (r.kind === 'removed') out.removed.push(key)
    }
  }
  return out
}

/** What would be uploaded from one file after the user's opt-outs. */
export function changesToUpload(
  file: LoadedFile,
  current: Map<string, OsmElement>,
  skips: Skips,
): Change[] {
  const out: Change[] = []
  for (const c of file.changes) {
    const cur = current.get(elementKey(c.element.type, c.element.id))
    const eff = effectiveChange(c, cur, skips)
    if (!eff) continue
    const d = diffElement(eff, cur)
    if (d.changed && !d.missing) out.push(eff)
  }
  return out
}

export interface Filters {
  kinds: Record<TagChangeKind, boolean>
  /** show only this tag key ('' = all) */
  key: string
  search: string
  showUnchanged: boolean
  showAllTags: boolean
  /** list the members that did not change too, not just the changed ones */
  showAllMembers: boolean
}

export const initialFilters: Filters = {
  kinds: { added: true, changed: true, removed: true },
  key: '',
  search: '',
  showUnchanged: false,
  showAllTags: false,
  showAllMembers: false,
}

/** The elements the table lists under the current filters. */
export function visibleDiffs(diffs: ElementDiff[], f: Filters): ElementDiff[] {
  const q = f.search.trim().toLowerCase()
  const kindFilterOn = !(f.kinds.added && f.kinds.changed && f.kinds.removed)
  return diffs.filter((d) => {
    if (!f.showUnchanged && !d.changed) return false
    if (q) {
      const hay = `${d.ref ?? ''} ${d.name ?? ''} ${d.id}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    if (f.key || kindFilterOn) {
      return d.tags.some((t) => (!f.key || t.key === f.key) && f.kinds[t.kind])
    }
    return true
  })
}
