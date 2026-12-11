import { useCallback, useEffect, useMemo, useState } from 'react'
import { Controls } from './components/Controls.tsx'
import { DiffTable } from './components/DiffTable.tsx'
import { Filters } from './components/Filters.tsx'
import { Summary } from './components/Summary.tsx'
import { UploadPanel } from './components/UploadPanel.tsx'
import { autoSkipElements, diffElement } from './diff.ts'
import type { ElementDiff } from './diff.ts'
import { buildFileNodes, initialFilters, visibleDiffs } from './model.ts'
import type { Filters as FilterState, LoadedFile } from './model.ts'
import { INSTANCES, fetchCurrent } from './osmApi.ts'
import type { Instance } from './osmApi.ts'
import { parseOsc } from './parseOsc.ts'
import type { ElementType, OsmElement } from './types.ts'
import { elementKey } from './types.ts'
import { finishLoginIfRedirected } from './upload.ts'

export default function App() {
  const [instanceKey, setInstanceKey] = useState(
    () => localStorage.getItem('osc-review:instance') ?? 'production',
  )
  const [files, setFiles] = useState<LoadedFile[]>([])
  const [current, setCurrent] = useState<Map<string, OsmElement>>(new Map())
  const [diffs, setDiffs] = useState<ElementDiff[]>([])
  const [loading, setLoading] = useState('')
  const [filters, setFilters] = useState<FilterState>(initialFilters)
  const [skips, setSkips] = useState<Set<string>>(new Set())
  const [logLines, setLogLines] = useState<string[]>([])

  const instance: Instance = INSTANCES[instanceKey] ?? INSTANCES['production']!
  const log = useCallback((message: string) => setLogLines((l) => [...l, message]), [])

  /** Fetch the current OSM state of everything in the files and diff against it. */
  const refresh = useCallback(
    async (list: LoadedFile[], inst: Instance) => {
      const all = list.flatMap((f) => f.changes)
      const wanted = all.filter((c) => c.action !== 'create').map((c) => c.element)
      try {
        const cur = await fetchCurrent(inst, wanted, (done, total) =>
          setLoading(`Fetching current versions from OSM: ${done}/${total}`),
        )
        setCurrent(cur)
        setDiffs(
          all.map((c) => diffElement(c, cur.get(elementKey(c.element.type, c.element.id)))),
        )
      } catch (e) {
        log(`Error: ${(e as Error).message}`)
      } finally {
        setLoading('')
      }
    },
    [log],
  )

  const loadFiles = useCallback(
    async (incoming: File[]) => {
      const accepted = incoming.filter((f) => /\.(osc|xml)$/i.test(f.name))
      if (!accepted.length) return
      try {
        const loaded: LoadedFile[] = []
        for (const file of accepted) {
          setLoading(`Reading ${file.name}…`)
          loaded.push({ name: file.name, changes: parseOsc(await file.text(), file.name) })
        }
        const names = new Set(loaded.map((f) => f.name))
        const next = [...files.filter((f) => !names.has(f.name)), ...loaded]
        setFiles(next)
        await refresh(next, instance)
      } catch (e) {
        setLoading('')
        log(`Error: ${(e as Error).message}`)
      }
    },
    [files, instance, refresh, log],
  )

  const changeInstance = (key: string) => {
    setInstanceKey(key)
    localStorage.setItem('osc-review:instance', key)
    const inst = INSTANCES[key]
    if (files.length && inst) void refresh(files, inst)
  }

  // Back from the OSM login page: trade the code for a token.
  useEffect(() => {
    finishLoginIfRedirected(Object.values(INSTANCES))
      .then((logged) => {
        if (!logged) return
        const key = Object.entries(INSTANCES).find(([, v]) => v.site === logged.site)?.[0]
        if (key) setInstanceKey(key)
        log(`Logged in to ${logged.label}.`)
      })
      .catch((e: unknown) => log(`Login error: ${(e as Error).message}`))
  }, [log])

  const toggleSkip = useCallback(
    (key: string, skip: boolean) => {
      setSkips((prev) => {
        const next = new Set(prev)
        if (skip) next.add(key)
        else next.delete(key)
        if (skip) autoSkipElements(next, diffs)
        return next
      })
    },
    [diffs],
  )

  const skipMany = useCallback(
    (keys: string[], skip: boolean) => {
      setSkips((prev) => {
        const next = new Set(prev)
        for (const k of keys) {
          if (skip) next.add(k)
          else next.delete(k)
        }
        if (skip) autoSkipElements(next, diffs)
        return next
      })
    },
    [diffs],
  )

  /** the current OSM state of some elements, for the member lists */
  const loadMembers = useCallback(
    (wanted: { type: ElementType; id: number }[]) => fetchCurrent(instance, wanted),
    [instance],
  )

  const visible = useMemo(() => visibleDiffs(diffs, filters), [diffs, filters])
  const fileNodes = useMemo(() => buildFileNodes(files), [files])
  const hasDiff = diffs.length > 0

  return (
    <>
      <h1>osc-review</h1>
      <p className="hint">
        Compares every element of an .osc file with its current state in OSM and uploads exactly
        what the table shows.
      </p>
      <Controls
        instanceKey={instanceKey}
        onInstanceChange={changeInstance}
        onFiles={(list) => void loadFiles(list)}
      />
      {loading && <p className="loading">{loading}</p>}
      <Summary
        diffs={diffs}
        selectedKey={filters.key}
        onSelectKey={(key) => setFilters((f) => ({ ...f, key }))}
      />
      {hasDiff && (
        <Filters filters={filters} onChange={setFilters} visible={visible} onSkipMany={skipMany} />
      )}
      {hasDiff && (
        <DiffTable
          diffs={diffs}
          filters={filters}
          site={instance.site}
          skips={skips}
          fileNodes={fileNodes}
          onToggle={toggleSkip}
          loadMembers={loadMembers}
        />
      )}
      {hasDiff && (
        <UploadPanel
          instanceKey={instanceKey}
          instance={instance}
          files={files}
          current={current}
          skips={skips}
          logLines={logLines}
          log={log}
          onUploaded={() => refresh(files, instance)}
        />
      )}
      {!hasDiff && logLines.length > 0 && <pre className="log bad">{logLines.join('\n')}</pre>}
    </>
  )
}
