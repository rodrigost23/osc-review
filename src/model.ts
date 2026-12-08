import { diffElement, effectiveChange } from './diff.ts'
import type { ElementDiff, Skips, TagChangeKind } from './diff.ts'
import type { Change, OsmElement } from './types.ts'
import { elementKey } from './types.ts'

export interface LoadedFile {
  name: string
  changes: Change[]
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
}

export const initialFilters: Filters = {
  kinds: { added: true, changed: true, removed: true },
  key: '',
  search: '',
  showUnchanged: false,
  showAllTags: false,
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
