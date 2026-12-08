import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.tsx'

const OSC = `<?xml version='1.0' encoding='UTF-8'?>
<osmChange version='0.6' generator='gtfstoosm'>
<modify>
<relation id="1" version="1">
<member type="way" ref="20" role=""></member>
<tag k="colour" v="#030478"></tag>
<tag k="interval" v="6"></tag>
<tag k="ref" v="2307"></tag>
<tag k="type" v="route"></tag>
</relation>
</modify>
</osmChange>`

const CURRENT = {
  elements: [
    {
      type: 'relation',
      id: 1,
      version: 9,
      tags: { colour: '#E31919', interval: '10', ref: '2307', type: 'route' },
      members: [{ type: 'way', ref: 20, role: '' }],
    },
  ],
}

function dropOsc() {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement
  const file = new File([OSC], 'a.osc', { type: 'text/xml' })
  fireEvent.change(input, { target: { files: [file] } })
}

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify(CURRENT), { status: 200 }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('App', () => {
  it('shows the diff of a dropped .osc against the current OSM state', async () => {
    render(<App />)
    dropOsc()

    expect(await screen.findByText('#E31919')).toBeTruthy() // before
    expect(screen.getByText('#030478')).toBeTruthy() // after
    expect(screen.getByText(/members: 1, unchanged/)).toBeTruthy()
    expect(screen.getByText(/2 elements to upload|1 elements to upload/)).toBeTruthy()
  })

  it('unchecking a tag keeps OSM\'s value and updates the upload', async () => {
    render(<App />)
    dropOsc()
    await screen.findByText('#E31919')

    // one checkbox per changed tag (colour, interval) plus the element one
    const colourRow = screen.getByText('colour', { selector: 'td.key' }).closest('tr')!
    const box = colourRow.querySelector('td.inc input') as HTMLInputElement
    expect(box.checked).toBe(true)
    fireEvent.click(box)

    await waitFor(() => expect(colourRow.className).toContain('skipped'))
    expect(screen.getByText(/1 elements to upload/)).toBeTruthy() // still the interval change
  })

  it('leaving the whole element out leaves nothing to upload', async () => {
    render(<App />)
    dropOsc()
    await screen.findByText('#E31919')

    fireEvent.click(screen.getByLabelText(/upload this element/))
    await waitFor(() => expect(screen.getByText(/0 elements to upload/)).toBeTruthy())
  })
})
