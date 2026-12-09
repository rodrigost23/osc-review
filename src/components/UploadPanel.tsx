import { useEffect, useMemo, useReducer, useState } from 'react'
import type { Skips } from '../diff.ts'
import { changesToUpload } from '../model.ts'
import type { LoadedFile } from '../model.ts'
import type { Instance } from '../osmApi.ts'
import type { Change, OsmElement } from '../types.ts'
import {
  fetchRecentComments,
  getToken,
  logout,
  startLogin,
  uploadChanges,
} from '../upload.ts'

// Optional, from a git-ignored .env at build time (VITE_OSM_CLIENT_ID and
// VITE_OSM_DEV_CLIENT_ID). When absent the page asks for the id instead.
const BUILT_IN_CLIENT_ID: Record<string, string | undefined> = {
  production: import.meta.env['VITE_OSM_CLIENT_ID'],
  dev: import.meta.env['VITE_OSM_DEV_CLIENT_ID'],
}

interface Props {
  instanceKey: string
  instance: Instance
  files: LoadedFile[]
  current: Map<string, OsmElement>
  skips: Skips
  logLines: string[]
  log: (message: string) => void
  /** called after a successful upload so the diff is recomputed */
  onUploaded: () => Promise<void>
}

export function UploadPanel({
  instanceKey,
  instance,
  files,
  current,
  skips,
  logLines,
  log,
  onUploaded,
}: Props) {
  const [comment, setComment] = useState(() => localStorage.getItem('osc-review:comment') ?? '')
  const [source, setSource] = useState(() => localStorage.getItem('osc-review:source') ?? '')
  const [busy, setBusy] = useState(false)
  const [, refreshAuth] = useReducer((n: number) => n + 1, 0)
  const [recent, setRecent] = useState<string[]>([])
  const [recentError, setRecentError] = useState('')

  const clientIdStorageKey = `osc-review:clientId:${instance.site}`
  const [typedClientId, setTypedClientId] = useState(
    () => localStorage.getItem(clientIdStorageKey) ?? '',
  )
  const builtIn = BUILT_IN_CLIENT_ID[instanceKey]?.trim() ?? ''
  const token = getToken(instance)

  // the comments used before, read from OSM once logged in
  useEffect(() => {
    if (!token) return
    let cancelled = false
    fetchRecentComments(instance, token)
      .then((list) => {
        if (cancelled) return
        setRecent(list)
        setRecentError('')
      })
      .catch((e: unknown) => {
        if (!cancelled) setRecentError(`Could not load your recent comments: ${(e as Error).message}`)
      })
    return () => {
      cancelled = true
    }
  }, [instance, token])

  const toSend = useMemo(
    () => files.map((f) => ({ file: f, changes: changesToUpload(f, current, skips) })),
    [files, current, skips],
  )

  async function send(file: LoadedFile, changes: Change[]) {
    if (!token) return
    if (
      !confirm(
        `Upload ${changes.length} elements from ${file.name} to ${instance.label}?\n\nComment: ${comment}`,
      )
    )
      return
    setBusy(true)
    try {
      await uploadChanges(
        instance,
        token,
        changes,
        current,
        { comment, source, created_by: 'osc-review' },
        log,
      )
      // what was uploaded is now in OSM: show the diff again against the new state
      await onUploaded()
    } catch (e) {
      log(`Error: ${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel">
      <h3>Upload</h3>
      {token ? (
        <p>
          Logged in.{' '}
          <button
            onClick={() => {
              logout(instance)
              refreshAuth()
            }}
          >
            Log out
          </button>
        </p>
      ) : (
        <p>
          {!builtIn && (
            <input
              type="text"
              placeholder="OAuth2 application client id"
              value={typedClientId}
              onChange={(e) => {
                setTypedClientId(e.target.value)
                localStorage.setItem(clientIdStorageKey, e.target.value.trim())
              }}
            />
          )}{' '}
          <button
            onClick={() => {
              const id = builtIn || typedClientId.trim()
              if (!id) return log('Enter the client id first.')
              void startLogin(instance, id)
            }}
          >
            Log in to OSM
          </button>
          {!builtIn && (
            <div className="hint">
              Register an application at {instance.site}/oauth2/applications with the write_api
              permission and redirect URI {location.origin + location.pathname}. The client id is
              only kept in this browser.
            </div>
          )}
        </p>
      )}
      <p>
        <input
          type="text"
          className="wide"
          placeholder="changeset comment (required)"
          list="recent-comments"
          value={comment}
          onChange={(e) => {
            setComment(e.target.value)
            localStorage.setItem('osc-review:comment', e.target.value)
          }}
        />
        <datalist id="recent-comments">
          {recent.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        {recentError ? (
          <div className="hint bad">{recentError}</div>
        ) : (
          token && recent.length > 0 && (
            <div className="hint">{recent.length} of your recent comments: click the box to pick one</div>
          )
        )}
      </p>
      <p>
        <input
          type="text"
          className="wide"
          placeholder="source (optional)"
          value={source}
          onChange={(e) => {
            setSource(e.target.value)
            localStorage.setItem('osc-review:source', e.target.value)
          }}
        />
      </p>
      {toSend.map(({ file, changes }) => (
        <p key={file.name}>
          <b>{file.name}</b> — {changes.length} elements to upload{' '}
          <button
            disabled={!token || busy || changes.length === 0 || comment.trim() === ''}
            onClick={() => void send(file, changes)}
          >
            Upload this file
          </button>
        </p>
      ))}
      {logLines.length > 0 && <pre className="log">{logLines.join('\n')}</pre>}
    </section>
  )
}
