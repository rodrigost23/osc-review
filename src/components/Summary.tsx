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
  const memberChanged = changed.filter((d) => d.members && !d.members.same).length
  const missing = changed.filter((d) => d.missing).length

  return (
    <section className="panel">
      <p>
        {diffs.length} elements in the files; <b>{changed.length} with a real change</b> (
        {diffs.length - changed.length} already match OSM). Members changed: {memberChanged}.{' '}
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
