import { useMemo } from 'react'
import { summarizeTags } from '../diff.ts'
import type { ElementDiff } from '../diff.ts'

interface Props {
  diffs: ElementDiff[]
  selectedKey: string
  onSelectKey: (key: string) => void
}

export function Summary({ diffs, selectedKey, onSelectKey }: Props) {
  const rows = useMemo(() => summarizeTags(diffs), [diffs])
  if (!diffs.length) return null

  const changed = diffs.filter((d) => d.changed)
  const memberChanged = changed.filter((d) => d.members && !d.members.same)
  const memberCounts = { role: 0, moved: 0, added: 0, removed: 0 }
  for (const d of memberChanged) {
    for (const k of Object.keys(memberCounts) as (keyof typeof memberCounts)[]) {
      memberCounts[k] += d.members?.counts[k] ?? 0
    }
  }
  const missing = changed.filter((d) => d.missing).length

  return (
    <section className="panel">
      <p>
        {diffs.length} elements in the files; <b>{changed.length} with a real change</b> (
        {diffs.length - changed.length} already match OSM). Members changed in{' '}
        {memberChanged.length} elements ({memberCounts.role} role changes, {memberCounts.moved}{' '}
        moved, {memberCounts.added} added, {memberCounts.removed} removed).{' '}
        {missing > 0 && <b className="bad">Not found in OSM: {missing}. </b>}
      </p>
      <p className="hint">Click a tag to filter the table by it.</p>
      <table className="summary">
        <thead>
          <tr>
            <th>Tag</th>
            <th>Added</th>
            <th>Changed</th>
            <th>Removed</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.key}
              className={selectedKey === r.key ? 'active' : ''}
              onClick={() => onSelectKey(selectedKey === r.key ? '' : r.key)}
            >
              <td>{r.key}</td>
              <td>{r.added || ''}</td>
              <td>{r.changed || ''}</td>
              <td className={r.removed ? 'bad' : ''}>{r.removed || ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
