import { useState } from 'react'
import { skipMemberKey, skipMembersKey } from '../diff.ts'
import type { ElementDiff, MemberDiff, MemberRow, Skips } from '../diff.ts'
import type { FileNode } from '../model.ts'

interface Props {
  d: ElementDiff
  m: MemberDiff
  site: string
  skips: Skips
  /** nodes the loaded files carry, to show where new stops are */
  fileNodes: Map<string, FileNode>
  showAll: boolean
  /** how many columns the table has */
  colSpan: number
  onToggle: (key: string, skip: boolean) => void
}

const MARK: Record<MemberRow['kind'], string> = {
  same: '=',
  role: '~',
  added: '+',
  removed: '−',
  'moved-out': '↕',
  'moved-in': '↕',
}

const CLASS: Record<MemberRow['kind'], string> = {
  same: 'm-same',
  role: 'm-role',
  added: 'm-added',
  removed: 'm-removed',
  'moved-out': 'm-moved',
  'moved-in': 'm-moved',
}

const coords = (c: { lat: number; lon: number }) => `${c.lat.toFixed(6)}, ${c.lon.toFixed(6)}`

function Role({ role, shown }: { role?: string; shown: boolean }) {
  if (!shown) return null
  return role ? <>{role}</> : <span className="hint">(no role)</span>
}

function position(r: MemberRow): string {
  if (r.kind === 'removed' || r.kind === 'moved-out') return `#${r.before}`
  return `#${r.after}`
}

function MemberCell({
  r,
  site,
  fileNodes,
}: {
  r: MemberRow
  site: string
  fileNodes: Map<string, FileNode>
}) {
  const { type, ref } = r.member
  const inFile = fileNodes.get(`${type}/${ref}`)
  return (
    <td className="member">
      {ref > 0 ? (
        <a href={`${site}/${type}/${ref}`} target="_blank" rel="noreferrer">
          {type} {ref}
        </a>
      ) : (
        <span title="temporary id: this element is created by the file">
          {type} {ref} <span className="badge">new</span>
        </span>
      )}
      {inFile && (
        <div className="hint">
          {inFile.name ? `${inFile.name} · ` : ''}
          <a
            href={`${site}/?mlat=${inFile.lat}&mlon=${inFile.lon}#map=19/${inFile.lat}/${inFile.lon}`}
            target="_blank"
            rel="noreferrer"
          >
            {coords(inFile)}
          </a>
        </div>
      )}
      {r.kind === 'moved-out' && <div className="hint">moves to #{r.after}</div>}
      {r.kind === 'moved-in' && <div className="hint">moved from #{r.before}</div>}
    </td>
  )
}

/** Full-width list of what happens to the members of one relation. */
export function MembersSection({ d, m, site, skips, fileNodes, showAll, colSpan, onToggle }: Props) {
  // the whole list can be folded away; the header with its summary stays
  const [open, setOpen] = useState(true)
  const editable = d.action === 'modify' && !d.missing
  const masterKey = skipMembersKey(d.type, d.id)
  const masterSkipped = skips.has(masterKey)
  const dimmed = masterSkipped || skips.has(`${d.type}/${d.id}`)

  const c = m.counts
  const parts = [
    c.role ? `${c.role} role` : '',
    c.moved ? `${c.moved} moved` : '',
    c.added ? `+${c.added} added` : '',
    c.removed ? `−${c.removed} removed` : '',
  ].filter(Boolean)

  // collapse runs of unchanged members into one line unless asked to show all
  const lines: ({ row: MemberRow } | { unchanged: number })[] = []
  for (const row of m.rows) {
    if (row.kind === 'same' && !showAll) {
      const last = lines[lines.length - 1]
      if (last && 'unchanged' in last) last.unchanged += 1
      else lines.push({ unchanged: 1 })
    } else {
      lines.push({ row })
    }
  }

  return (
    <tr className={`members-row${dimmed ? ' skipped' : ''}`}>
      <td colSpan={colSpan}>
        <div className="members-head">
          <button
            type="button"
            className="fold"
            aria-expanded={open}
            title={open ? 'collapse the member list' : 'expand the member list'}
            onClick={() => setOpen(!open)}
          >
            <span aria-hidden="true">{open ? '▾' : '▸'}</span>{' '}
            <b>
              members: {m.beforeCount} → {m.afterCount}
              {parts.length > 0 && ` (${parts.join(', ')})`}
            </b>
          </button>
          {editable && !m.same && (
            <label className="include-el">
              <input
                type="checkbox"
                checked={!masterSkipped}
                disabled={dimmed && !masterSkipped}
                onChange={(e) => onToggle(masterKey, !e.target.checked)}
              />
              {masterSkipped ? ' keep all the members OSM has' : ' upload the member changes'}
            </label>
          )}
        </div>
        {open && (
        <table className="member-table">
          <thead>
            <tr>
              <th title="include in the upload">Up</th>
              <th>#</th>
              <th></th>
              <th>Member</th>
              <th>Role before</th>
              <th>Role after</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line, i) => {
              if ('unchanged' in line) {
                return (
                  <tr key={`u${i}`} className="m-collapsed">
                    <td colSpan={6} className="hint">
                      … {line.unchanged} unchanged member{line.unchanged === 1 ? '' : 's'}
                    </td>
                  </tr>
                )
              }
              const r = line.row
              const key = r.changeKey ? skipMemberKey(d.type, d.id, r.changeKey) : ''
              const skipped = key !== '' && skips.has(key)
              return (
                <tr
                  key={`${r.kind}:${r.before ?? ''}:${r.after ?? ''}`}
                  className={`${CLASS[r.kind]}${skipped || masterSkipped ? ' skipped' : ''}`}
                >
                  <td className="inc">
                    {editable && key !== '' && (
                      <input
                        type="checkbox"
                        checked={!skipped}
                        disabled={dimmed}
                        title="uncheck to keep what OSM has now"
                        onChange={(e) => onToggle(key, !e.target.checked)}
                      />
                    )}
                  </td>
                  <td className="pos">{position(r)}</td>
                  <td className="k">{MARK[r.kind]}</td>
                  <MemberCell r={r} site={site} fileNodes={fileNodes} />
                  <td className="before">
                    <Role role={r.beforeRole} shown={r.before !== undefined} />
                  </td>
                  <td className="after">
                    <Role role={r.afterRole} shown={r.after !== undefined} />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        )}
      </td>
    </tr>
  )
}
