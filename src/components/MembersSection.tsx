import { kindOf, skipMemberKey, skipMembersKey } from '../diff.ts'
import type { ElementDiff, MemberDiff, MemberRow, Skips } from '../diff.ts'
import type { FileNode } from '../model.ts'
import type { OsmElement } from '../types.ts'

interface Props {
  d: ElementDiff
  m: MemberDiff
  site: string
  skips: Skips
  /** nodes the loaded files carry, to show where new stops are */
  fileNodes: Map<string, FileNode>
  /** what OSM says about members the file does not carry; null when OSM does not have them */
  osm: Map<string, OsmElement | null>
  showAll: boolean
  /** how many columns the table has */
  colSpan: number
  onToggle: (key: string, skip: boolean) => void
  /** members of this list that have not been fetched from OSM yet */
  pending: number
  fetching: boolean
  fetchError: string
  onDownload: () => void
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

/** The one-line summary of a relation's members, e.g. "members: 5 → 7 (1 role, 2 added)". */
export function memberSummary(d: ElementDiff, m: MemberDiff): string {
  if (d.action === 'create') return `members: ${m.afterCount} (new)`
  if (m.same) return `members: ${m.afterCount}, unchanged ✓`
  const c = m.counts
  const parts = [
    c.role ? `${c.role} role` : '',
    c.moved ? `${c.moved} moved` : '',
    c.added ? `+${c.added} added` : '',
    c.removed ? `−${c.removed} removed` : '',
  ].filter(Boolean)
  return `members: ${m.beforeCount} → ${m.afterCount}${parts.length ? ` (${parts.join(', ')})` : ''}`
}

function Role({ role, shown }: { role?: string; shown: boolean }) {
  if (!shown) return null
  return role ? <>{role}</> : <span className="hint">(no role)</span>
}

function position(r: MemberRow): string {
  if (r.kind === 'removed' || r.kind === 'moved-out') return `#${r.before}`
  return `#${r.after}`
}

/** Name, ref, kind and (for a node) position of an element fetched from OSM. */
function OsmInfo({ el, site }: { el: OsmElement; site: string }) {
  const text = [el.tags['name'], el.tags['ref'] && `ref ${el.tags['ref']}`, kindOf(el)]
    .filter(Boolean)
    .join(' · ')
  const pos =
    el.type === 'node' && el.lat !== undefined && el.lon !== undefined
      ? { lat: el.lat, lon: el.lon }
      : undefined
  return (
    <div className="hint">
      {text}
      {pos && (
        <>
          {text ? ' · ' : ''}
          <a
            href={`${site}/?mlat=${pos.lat}&mlon=${pos.lon}#map=19/${pos.lat}/${pos.lon}`}
            target="_blank"
            rel="noreferrer"
          >
            {coords(pos)}
          </a>
        </>
      )}
    </div>
  )
}

function MemberCell({
  r,
  site,
  fileNodes,
  osm,
}: {
  r: MemberRow
  site: string
  fileNodes: Map<string, FileNode>
  osm: Map<string, OsmElement | null>
}) {
  const { type, ref } = r.member
  const key = `${type}/${ref}`
  const inFile = fileNodes.get(key)
  // undefined: not asked for; null: asked, and OSM does not have it
  const fetched = inFile ? undefined : osm.get(key)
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
      {fetched && <OsmInfo el={fetched} site={site} />}
      {fetched === null && <div className="hint">not found in OSM</div>}
      {r.kind === 'moved-out' && <div className="hint">moves to #{r.after}</div>}
      {r.kind === 'moved-in' && <div className="hint">moved from #{r.before}</div>}
    </td>
  )
}

/** The member list of a relation, shown under its tags when opened. */
export function MembersSection({
  d,
  m,
  site,
  skips,
  fileNodes,
  osm,
  showAll,
  colSpan,
  onToggle,
  pending,
  fetching,
  fetchError,
  onDownload,
}: Props) {
  const masterSkipped = skips.has(skipMembersKey(d.type, d.id))
  const dimmed = masterSkipped || skips.has(`${d.type}/${d.id}`)
  const editable = d.action === 'modify' && !d.missing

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
        {fetchError && <p className="hint bad">{fetchError}</p>}
        <table className="member-table">
          <thead>
            <tr>
              <th title="include in the upload">Up</th>
              <th>#</th>
              <th></th>
              <th>
                Member
                {(pending > 0 || fetching) && (
                  <button
                    type="button"
                    className="dl"
                    disabled={fetching}
                    aria-label={`Load the name and position of ${pending} members from OSM`}
                    title="load from OSM the name, ref and position of the members the file does not carry"
                    onClick={onDownload}
                  >
                    {fetching ? '…' : `⬇ ${pending}`}
                  </button>
                )}
              </th>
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
                  <MemberCell r={r} site={site} fileNodes={fileNodes} osm={osm} />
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
      </td>
    </tr>
  )
}
