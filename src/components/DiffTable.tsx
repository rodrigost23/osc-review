import { memo } from 'react'
import { skipElementKey, skipMembersKey, skipTagKey } from '../diff.ts'
import type { ElementDiff, Skips, TagChangeKind } from '../diff.ts'
import type { Filters } from '../model.ts'
import { visibleDiffs } from '../model.ts'
import { MemberBlock } from './MemberBlock.tsx'

type RowKind = TagChangeKind | 'same'
interface RowTag {
  key: string
  kind: RowKind
  before?: string
  after?: string
}

const KIND_LABEL: Record<RowKind, string> = {
  added: '+',
  changed: '~',
  removed: '−',
  same: '=',
}

type Toggle = (key: string, skip: boolean) => void

/** The opt-outs that concern one element, as a string, so memo can compare cheaply. */
function skipSignature(d: ElementDiff, skips: Skips): string {
  const parts: string[] = []
  if (skips.has(skipElementKey(d.type, d.id))) parts.push('E')
  if (skips.has(skipMembersKey(d.type, d.id))) parts.push('M')
  for (const t of d.tags) {
    if (skips.has(skipTagKey(d.type, d.id, t.key))) parts.push(`t:${t.key}`)
  }
  return parts.join('|')
}

interface RowsProps {
  d: ElementDiff
  filterKey: string
  kinds: Filters['kinds']
  showAllTags: boolean
  site: string
  skips: Skips
  onToggle: Toggle
}

function ElementCell({
  d,
  site,
  skipped,
  skips,
  onToggle,
  rowSpan,
}: {
  d: ElementDiff
  site: string
  skipped: boolean
  skips: Skips
  onToggle: Toggle
  rowSpan: number
}) {
  const elementKey = skipElementKey(d.type, d.id)
  return (
    <td className={`el${skipped ? ' skipped' : ''}`} rowSpan={rowSpan}>
      <label className="include-el">
        <input
          type="checkbox"
          checked={!skipped}
          onChange={(e) => onToggle(elementKey, !e.target.checked)}
        />
        {skipped ? ' left out of the upload' : ' upload this element'}
      </label>
      <a href={`${site}/${d.type}/${d.id}`} target="_blank" rel="noreferrer">
        {d.type} {d.id}
      </a>
      {d.kind && <div className="kind">{d.kind}</div>}
      {d.ref && (
        <div>
          <span className="label">ref </span>
          <b>{d.ref}</b>
        </div>
      )}
      {d.name && <div className="name">{d.name}</div>}
      {d.action !== 'modify' && <span className="badge">{d.action}</span>}
      {d.missing && <span className="badge bad">not in OSM</span>}
      {d.members && (
        <MemberBlock
          d={d}
          m={d.members}
          site={site}
          skipped={skips.has(skipMembersKey(d.type, d.id))}
          onToggle={onToggle}
        />
      )}
      {d.geometryChanged && <span className="badge warn">geometry</span>}
    </td>
  )
}

const ElementRows = memo(
  function ElementRows({ d, filterKey, kinds, showAllTags, site, skips, onToggle }: RowsProps) {
    const changes: RowTag[] = d.tags.filter((t) => (!filterKey || t.key === filterKey) && kinds[t.kind])
    const same: RowTag[] = showAllTags
      ? d.sameTags
          .filter((t) => !filterKey || t.key === filterKey)
          .map((t) => ({ key: t.key, kind: 'same', before: t.value, after: t.value }))
      : []
    const tags = [...changes, ...same].sort((a, b) => a.key.localeCompare(b.key))
    const elementSkipped = skips.has(skipElementKey(d.type, d.id))
    const cell = (span: number) => (
      <ElementCell
        d={d}
        site={site}
        skipped={elementSkipped}
        skips={skips}
        onToggle={onToggle}
        rowSpan={span}
      />
    )

    if (!tags.length) {
      return (
        <tbody>
          <tr className="group-start">
            {cell(1)}
            <td colSpan={5} className="hint">
              no tag changes
            </td>
          </tr>
        </tbody>
      )
    }

    return (
      <tbody>
        {tags.map((t, i) => {
          const tagKey = skipTagKey(d.type, d.id, t.key)
          const skipped = elementSkipped || skips.has(tagKey)
          const canSkip = t.kind !== 'same' && d.action === 'modify' && !d.missing
          return (
            <tr
              key={t.key}
              className={`kind-${t.kind}${i === 0 ? ' group-start' : ''}${skipped ? ' skipped' : ''}`}
            >
              {i === 0 && cell(tags.length)}
              <td className="inc" title="uncheck to keep the value OSM has now">
                {canSkip && (
                  <input
                    type="checkbox"
                    checked={!skips.has(tagKey)}
                    disabled={elementSkipped}
                    onChange={(e) => onToggle(tagKey, !e.target.checked)}
                  />
                )}
              </td>
              <td className="key">{t.key}</td>
              <td className="k">{KIND_LABEL[t.kind]}</td>
              <td className="before">{t.before ?? ''}</td>
              <td className="after">{t.after ?? ''}</td>
            </tr>
          )
        })}
      </tbody>
    )
  },
  (prev, next) =>
    prev.d === next.d &&
    prev.filterKey === next.filterKey &&
    prev.kinds === next.kinds &&
    prev.showAllTags === next.showAllTags &&
    prev.site === next.site &&
    prev.onToggle === next.onToggle &&
    skipSignature(prev.d, prev.skips) === skipSignature(next.d, next.skips),
)

interface Props {
  diffs: ElementDiff[]
  filters: Filters
  site: string
  skips: Skips
  onToggle: Toggle
}

export function DiffTable({ diffs, filters, site, skips, onToggle }: Props) {
  const shown = visibleDiffs(diffs, filters)
  return (
    <div>
      <p className="hint">{shown.length} elements</p>
      <table className="diff">
        <thead>
          <tr>
            <th>Element</th>
            <th title="include in the upload">Up</th>
            <th>Tag</th>
            <th></th>
            <th>Before (OSM now)</th>
            <th>After (file)</th>
          </tr>
        </thead>
        {shown.map((d) => (
          <ElementRows
            key={`${d.file}:${d.type}/${d.id}`}
            d={d}
            filterKey={filters.key}
            kinds={filters.kinds}
            showAllTags={filters.showAllTags}
            site={site}
            skips={skips}
            onToggle={onToggle}
          />
        ))}
      </table>
    </div>
  )
}
