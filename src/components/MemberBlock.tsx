import { skipMembersKey } from '../diff.ts'
import type { ElementDiff, MemberDiff } from '../diff.ts'
import type { Member } from '../types.ts'

interface Props {
  d: ElementDiff
  m: MemberDiff
  site: string
  skipped: boolean
  onToggle: (key: string, skip: boolean) => void
}

function MemberLabel({ mb, site }: { mb: Member; site: string }) {
  return (
    <div className="member">
      <a href={`${site}/${mb.type}/${mb.ref}`} target="_blank" rel="noreferrer">
        {mb.type} {mb.ref}
      </a>
      {mb.role ? ` (${mb.role})` : ' (no role)'}
    </div>
  )
}

const describe = (mb: Member) => `${mb.type} ${mb.ref} (${mb.role || 'no role'})`

/** Always says what happens to the members; details expand when they change. */
export function MemberBlock({ d, m, site, skipped, onToggle }: Props) {
  if (d.action === 'create') {
    return <div className="members same">members: {m.afterCount} (new)</div>
  }
  if (m.same) {
    return <div className="members same">members: {m.afterCount}, unchanged ✓</div>
  }

  const parts = [
    m.added.length ? `+${m.added.length} added` : '',
    m.removed.length ? `−${m.removed.length} removed` : '',
    m.reordered ? `${m.moves.length} moved` : '',
  ].filter(Boolean)
  const key = skipMembersKey(d.type, d.id)

  return (
    <details className={`members changed${skipped ? ' skipped' : ''}`}>
      <summary>
        members: {m.beforeCount} → {m.afterCount} ({parts.join(', ')})
      </summary>
      <label className="include-el">
        <input
          type="checkbox"
          checked={!skipped}
          onChange={(e) => onToggle(key, !e.target.checked)}
        />
        {skipped ? ' keep the members OSM has' : ' upload the member changes'}
      </label>
      {m.added.length > 0 && (
        <div>
          <b>Added</b>
          {m.added.map((mb, i) => (
            <MemberLabel key={i} mb={mb} site={site} />
          ))}
        </div>
      )}
      {m.removed.length > 0 && (
        <div>
          <b>Removed</b>
          {m.removed.map((mb, i) => (
            <MemberLabel key={i} mb={mb} site={site} />
          ))}
        </div>
      )}
      {m.moves.length > 0 && (
        <div>
          <b>Order changed (position: before → after)</b>
          {m.moves.slice(0, 50).map((mv) => (
            <div className="member" key={mv.position}>
              #{mv.position}: {describe(mv.before)} → {describe(mv.after)}
            </div>
          ))}
          {m.moves.length > 50 && <div className="hint">…and {m.moves.length - 50} more</div>}
        </div>
      )}
    </details>
  )
}
