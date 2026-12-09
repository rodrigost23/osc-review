import { memo } from 'react'
import {
  skipElementKey,
  skipGeometryKey,
  skipMemberKey,
  skipMembersKey,
  skipTagKey,
} from '../diff.ts'
import type { Coords, ElementDiff, Skips, TagChangeKind } from '../diff.ts'
import type { FileNode, Filters } from '../model.ts'
import { visibleDiffs } from '../model.ts'
import { MembersSection } from './MembersSection.tsx'

/** Columns of the table: element, up, tag, marker, before, after. */
const COLUMNS = 6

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
  if (skips.has(skipGeometryKey(d.type, d.id))) parts.push('G')
  for (const t of d.tags) {
    if (skips.has(skipTagKey(d.type, d.id, t.key))) parts.push(`t:${t.key}`)
  }
  for (const r of d.members?.rows ?? []) {
    if (r.changeKey && skips.has(skipMemberKey(d.type, d.id, r.changeKey))) {
      parts.push(`m:${r.changeKey}`)
    }
  }
  return parts.join('|')
}

const ACTION_LABEL: Record<ElementDiff['action'], string> = {
  create: 'NEW',
  modify: 'MODIFIED',
  delete: 'DELETED',
}

const coordsText = (c: Coords) => `${c.lat.toFixed(6)}, ${c.lon.toFixed(6)}`

/** Position of a node, or the size of a way's node list, before and after. */
function geometryCells(d: ElementDiff, site: string) {
  if (d.nodeCounts) {
    return {
      label: 'way geometry (node list)',
      before: `${d.nodeCounts.before} nodes`,
      after: `${d.nodeCounts.after} nodes`,
    }
  }
  return {
    label: 'node moved',
    before: d.beforeCoords ? <CoordsLink c={d.beforeCoords} site={site} /> : '',
    after: d.coords ? <CoordsLink c={d.coords} site={site} /> : '',
  }
}

function CoordsLink({ c, site }: { c: Coords; site: string }) {
  return (
    <a
      href={`${site}/?mlat=${c.lat}&mlon=${c.lon}#map=19/${c.lat}/${c.lon}`}
      target="_blank"
      rel="noreferrer"
    >
      {coordsText(c)}
    </a>
  )
}

interface RowsProps {
  d: ElementDiff
  filterKey: string
  kinds: Filters['kinds']
  showAllTags: boolean
  showAllMembers: boolean
  fileNodes: Map<string, FileNode>
  site: string
  skips: Skips
  onToggle: Toggle
}

function ElementCell({
  d,
  site,
  skipped,
  onToggle,
  rowSpan,
}: {
  d: ElementDiff
  site: string
  skipped: boolean
  onToggle: Toggle
  rowSpan: number
}) {
  const elementKey = skipElementKey(d.type, d.id)
  return (
    <td className={`el action-${d.action}${skipped ? ' skipped' : ''}`} rowSpan={rowSpan}>
      <div className={`action action-${d.action}`}>{ACTION_LABEL[d.action]}</div>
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
      {d.missing && <span className="badge bad">not in OSM</span>}
      {d.members && (
        <div className={`members ${d.members.same || d.action === 'create' ? 'same' : 'changed'}`}>
          {d.action === 'create'
            ? `members: ${d.members.afterCount} (new)`
            : d.members.same
              ? `members: ${d.members.afterCount}, unchanged ✓`
              : `members: ${d.members.beforeCount} → ${d.members.afterCount}, changes below ↓`}
        </div>
      )}
      {d.coords && !d.geometryChanged && (
        <div className="coords">
          <CoordsLink c={d.coords} site={site} />
        </div>
      )}
    </td>
  )
}

const ElementRows = memo(
  function ElementRows({
    d,
    filterKey,
    kinds,
    showAllTags,
    showAllMembers,
    fileNodes,
    site,
    skips,
    onToggle,
  }: RowsProps) {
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
        onToggle={onToggle}
        rowSpan={span}
      />
    )
    // changed members get their own full-width section under the tags
    const membersRow =
      d.members && (!d.members.same || showAllMembers) ? (
        <MembersSection
          d={d}
          m={d.members}
          site={site}
          skips={skips}
          fileNodes={fileNodes}
          showAll={showAllMembers}
          colSpan={COLUMNS}
          onToggle={onToggle}
        />
      ) : null

    // a changed position / node list is a row of its own, next to the tags
    const geo = d.geometryChanged && d.action === 'modify' && !d.missing ? geometryCells(d, site) : null
    const geoKey = skipGeometryKey(d.type, d.id)
    const geoSkipped = elementSkipped || skips.has(geoKey)
    const geoRow = geo ? (
      <tr
        key="#geometry"
        className={`kind-changed row-geometry${!tags.length ? ' group-start' : ''}${geoSkipped ? ' skipped' : ''}`}
      >
        {!tags.length && cell(1)}
        <td className="inc" title="uncheck to keep the position OSM has now">
          <input
            type="checkbox"
            checked={!skips.has(geoKey)}
            disabled={elementSkipped}
            onChange={(e) => onToggle(geoKey, !e.target.checked)}
          />
        </td>
        <td className="geo-label" colSpan={2}>
          <span className="badge warn">{geo.label}</span>
          <span className="hint"> not a tag</span>
        </td>
        <td className="before">{geo.before}</td>
        <td className="after">{geo.after}</td>
      </tr>
    ) : null

    if (!tags.length && geoRow) {
      return (
        <tbody>
          {geoRow}
          {membersRow}
        </tbody>
      )
    }

    if (!tags.length) {
      return (
        <tbody>
          <tr className="group-start">
            {cell(1)}
            <td colSpan={COLUMNS - 1} className="hint">
              no tag changes
            </td>
          </tr>
          {membersRow}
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
              {i === 0 && cell(tags.length + (geoRow ? 1 : 0))}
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
        {geoRow}
        {membersRow}
      </tbody>
    )
  },
  (prev, next) =>
    prev.d === next.d &&
    prev.filterKey === next.filterKey &&
    prev.kinds === next.kinds &&
    prev.showAllTags === next.showAllTags &&
    prev.showAllMembers === next.showAllMembers &&
    prev.fileNodes === next.fileNodes &&
    prev.site === next.site &&
    prev.onToggle === next.onToggle &&
    skipSignature(prev.d, prev.skips) === skipSignature(next.d, next.skips),
)

interface Props {
  diffs: ElementDiff[]
  filters: Filters
  site: string
  skips: Skips
  fileNodes: Map<string, FileNode>
  onToggle: Toggle
}

export function DiffTable({ diffs, filters, site, skips, fileNodes, onToggle }: Props) {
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
            showAllMembers={filters.showAllMembers}
            fileNodes={fileNodes}
            site={site}
            skips={skips}
            onToggle={onToggle}
          />
        ))}
      </table>
    </div>
  )
}
