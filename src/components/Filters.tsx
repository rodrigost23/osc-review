import { useMemo } from 'react'
import { skipTagKey } from '../diff.ts'
import type { ElementDiff, TagChangeKind } from '../diff.ts'
import { memberChangeKeys } from '../model.ts'
import type { Filters as FilterState, MemberBulkKind } from '../model.ts'

interface Props {
  filters: FilterState
  onChange: (next: FilterState) => void
  /** elements the table currently lists */
  visible: ElementDiff[]
  /** opt a list of keys out of (or back into) the upload */
  onSkipMany: (keys: string[], skip: boolean) => void
}

const KINDS: [TagChangeKind, string][] = [
  ['added', 'added'],
  ['changed', 'changed'],
  ['removed', 'removed'],
]

const MEMBER_KINDS: [MemberBulkKind, string][] = [
  ['role', 'role changes'],
  ['moved', 'moved members'],
  ['added', 'added members'],
  ['removed', 'removed members'],
]

export function Filters({ filters, onChange, visible, onSkipMany }: Props) {
  const set = (patch: Partial<FilterState>) => onChange({ ...filters, ...patch })

  const targets = filters.key
    ? visible.filter(
        (d) =>
          d.action === 'modify' && !d.missing && d.tags.some((t) => t.key === filters.key),
      )
    : []
  const targetKeys = targets.map((d) => skipTagKey(d.type, d.id, filters.key))
  const memberKeys = useMemo(() => memberChangeKeys(visible), [visible])

  return (
    <section className="panel filters">
      {KINDS.map(([kind, label]) => (
        <label key={kind}>
          <input
            type="checkbox"
            checked={filters.kinds[kind]}
            onChange={(e) => set({ kinds: { ...filters.kinds, [kind]: e.target.checked } })}
          />{' '}
          {label}
        </label>
      ))}
      <label>
        <input
          type="checkbox"
          checked={filters.showUnchanged}
          onChange={(e) => set({ showUnchanged: e.target.checked })}
        />{' '}
        also list elements identical to OSM
      </label>
      <label>
        <input
          type="checkbox"
          checked={filters.showAllTags}
          onChange={(e) => set({ showAllTags: e.target.checked })}
        />{' '}
        show all tags (including unchanged)
      </label>
      <label>
        <input
          type="checkbox"
          checked={filters.showAllMembers}
          onChange={(e) => set({ showAllMembers: e.target.checked })}
        />{' '}
        show all members (including unchanged)
      </label>
      <input
        type="search"
        placeholder="search by ref, name or id"
        value={filters.search}
        onChange={(e) => set({ search: e.target.value })}
      />
      {filters.key && <button onClick={() => set({ key: '' })}>tag: {filters.key} ✕</button>}
      {filters.key && (
        <span className="bulk">
          <button onClick={() => onSkipMany(targetKeys, true)}>
            Keep OSM's "{filters.key}" on all {targets.length} shown
          </button>
          <button onClick={() => onSkipMany(targetKeys, false)}>
            Upload "{filters.key}" on all {targets.length} shown
          </button>
        </span>
      )}
      {MEMBER_KINDS.filter(([kind]) => memberKeys[kind].length > 0).map(([kind, label]) => (
        <span className="bulk" key={kind}>
          <b>{memberKeys[kind].length} {label}:</b>
          <button onClick={() => onSkipMany(memberKeys[kind], true)}>Keep OSM's</button>
          <button onClick={() => onSkipMany(memberKeys[kind], false)}>Upload</button>
        </span>
      ))}
    </section>
  )
}
