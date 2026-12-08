import { useState } from 'react'
import { INSTANCES } from '../osmApi.ts'

interface Props {
  instanceKey: string
  onInstanceChange: (key: string) => void
  onFiles: (files: File[]) => void
}

/** Server selector and the drop zone for .osc files. */
export function Controls({ instanceKey, onInstanceChange, onFiles }: Props) {
  const [over, setOver] = useState(false)

  return (
    <section className="panel">
      <label>
        Server:{' '}
        <select value={instanceKey} onChange={(e) => onInstanceChange(e.target.value)}>
          {Object.entries(INSTANCES).map(([key, inst]) => (
            <option key={key} value={key}>
              {inst.label}
            </option>
          ))}
        </select>
      </label>
      <label
        className={`drop${over ? ' over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          onFiles(Array.from(e.dataTransfer.files))
        }}
      >
        Drop one or more .osc files here, or click to choose
        <input
          type="file"
          multiple
          accept=".osc,.xml"
          hidden
          onChange={(e) => {
            onFiles(Array.from(e.target.files ?? []))
            e.target.value = ''
          }}
        />
      </label>
    </section>
  )
}
