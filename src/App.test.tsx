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

function dropOsc(xml = OSC) {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement
  const file = new File([xml], 'a.osc', { type: 'text/xml' })
  fireEvent.change(input, { target: { files: [file] } })
}

// The file turns a hand-set platform_entry_only into a plain platform, moves
// nothing and changes no tag
const ROLE_OSC = `<?xml version='1.0' encoding='UTF-8'?>
<osmChange version='0.6' generator='gtfstoosm'>
<modify>
<relation id="1" version="1">
<member type="node" ref="10" role="platform"></member>
<member type="node" ref="11" role="platform"></member>
<member type="way" ref="20" role=""></member>
<tag k="colour" v="#E31919"></tag>
<tag k="interval" v="10"></tag>
<tag k="ref" v="2307"></tag>
<tag k="type" v="route"></tag>
</relation>
</modify>
<create>
<node id="-7" version="1" lat="-22.925914" lon="-43.248959"><tag k="name" v="Ernesto de Souza"></tag></node>
</create>
</osmChange>`

const ROLE_CURRENT = {
  elements: [
    {
      type: 'relation',
      id: 1,
      version: 9,
      tags: { colour: '#E31919', interval: '10', ref: '2307', type: 'route' },
      members: [
        { type: 'node', ref: 10, role: 'platform_entry_only' },
        { type: 'node', ref: 11, role: 'platform' },
        { type: 'way', ref: 20, role: '' },
      ],
    },
  ],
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

  it('shows a role change as one line and lets you keep the OSM role', async () => {
    vi.stubGlobal(
      'fetch',
      async () => new Response(JSON.stringify(ROLE_CURRENT), { status: 200 }),
    )
    render(<App />)
    dropOsc(ROLE_OSC)
    fireEvent.click(await screen.findByRole('button', { name: /members: 3 → 3/ }))

    const before = await screen.findByText('platform_entry_only')
    const row = before.closest('tr')!
    expect(row.className).toContain('m-role') // one line, not a removal + an addition
    expect(row.textContent).toContain('platform') // the new role, on the same line
    expect(screen.getByText(/2 unchanged members/)).toBeTruthy() // node 11 and the way, collapsed
    // the relation and the new node
    expect(screen.getByText(/2 elements to upload/)).toBeTruthy()

    const box = row.querySelector('td.inc input') as HTMLInputElement
    expect(box.checked).toBe(true)
    fireEvent.click(box)

    // nothing else differs in the relation, so only the new node is left
    await waitFor(() => expect(screen.getByText(/1 elements to upload/)).toBeTruthy())
    expect(row.className).toContain('skipped')
  })

  it('starts with the member list folded, and folding keeps the choices', async () => {
    vi.stubGlobal(
      'fetch',
      async () => new Response(JSON.stringify(ROLE_CURRENT), { status: 200 }),
    )
    render(<App />)
    dropOsc(ROLE_OSC)

    const fold = await screen.findByRole('button', { name: /members: 3 → 3/ })
    expect(fold.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('platform_entry_only')).toBeNull()

    fireEvent.click(fold)
    expect(fold.getAttribute('aria-expanded')).toBe('true')

    // opt the role change out, then fold the list
    const row = screen.getByText('platform_entry_only').closest('tr')!
    fireEvent.click(row.querySelector('td.inc input') as HTMLInputElement)
    fireEvent.click(fold)

    expect(fold.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('platform_entry_only')).toBeNull()
    // the summary still says what the relation does, and the upload still reflects the opt-out
    expect(screen.getByRole('button', { name: /members: 3 → 3/ })).toBeTruthy()
    expect(screen.getByText(/1 elements to upload/)).toBeTruthy()

    fireEvent.click(fold)
    const again = screen.getByText('platform_entry_only').closest('tr')!
    expect((again.querySelector('td.inc input') as HTMLInputElement).checked).toBe(false)
  })

  it('loads from OSM the names of members the file does not carry', async () => {
    const fetched: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      fetched.push(url)
      const body = url.includes('nodes=10')
        ? {
            elements: [
              {
                type: 'node',
                id: 10,
                version: 3,
                lat: -22.9,
                lon: -43.2,
                tags: { name: 'Ernesto de Souza', highway: 'bus_stop' },
              },
            ],
          }
        : ROLE_CURRENT
      return new Response(JSON.stringify(body), { status: 200 })
    })
    render(<App />)
    dropOsc(ROLE_OSC)
    fireEvent.click(await screen.findByRole('button', { name: /members: 3 → 3/ }))

    fireEvent.click(screen.getByRole('button', { name: /Load the name and position of 1 members/ }))
    expect(await screen.findByText(/Ernesto de Souza · highway=bus_stop/)).toBeTruthy()
    expect(fetched.some((u) => u.includes('nodes.json?nodes=10'))).toBe(true)
    // nothing left to load in this list
    expect(screen.queryByRole('button', { name: /Load the name/ })).toBeNull()
  })

  it('says so when OSM does not have a member', async () => {
    vi.stubGlobal(
      'fetch',
      async (url: string) =>
        new Response(JSON.stringify(url.includes('nodes=10') ? { elements: [] } : ROLE_CURRENT), {
          status: 200,
        }),
    )
    render(<App />)
    dropOsc(ROLE_OSC)
    fireEvent.click(await screen.findByRole('button', { name: /members: 3 → 3/ }))
    fireEvent.click(screen.getByRole('button', { name: /Load the name and position of 1 members/ }))

    expect(await screen.findByText('not found in OSM')).toBeTruthy()
  })

  it('shows where a new node is', async () => {
    vi.stubGlobal(
      'fetch',
      async () => new Response(JSON.stringify(ROLE_CURRENT), { status: 200 }),
    )
    render(<App />)
    dropOsc(ROLE_OSC)

    expect(await screen.findByText('-22.925914, -43.248959')).toBeTruthy()
  })

  it('leaving the whole element out leaves nothing to upload', async () => {
    render(<App />)
    dropOsc()
    await screen.findByText('#E31919')

    fireEvent.click(screen.getByLabelText(/upload this element/))
    await waitFor(() => expect(screen.getByText(/0 elements to upload/)).toBeTruthy())
  })
})
