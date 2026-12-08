# osc-review

Open one or more `.osc` files, see a table of exactly what would change in OpenStreetMap
(tags and relation members, compared with the current state of each element), and upload the
same elements from the same page.

- No server and no map. React + TypeScript + Vite (scaffolded with `npm create vite@latest`,
  react-ts template), runs in the browser. The data logic (`diff.ts`, `osmApi.ts`, `upload.ts`,
  `parseOsc.ts`) is plain TypeScript with no UI code; the interface is in `App.tsx` and
  `components/`.
- The diff is against the **current** OSM version, so a placeholder `version="1"` in the file does
  not matter. Elements that are already identical are hidden.
- A tag that exists in OSM but not in the file is shown as **removed**, because uploading the file
  would delete it.
- Before uploading, every element is fetched again; if any version moved since the diff, the upload
  is refused.

## Leaving things out

Every change can be opted out before uploading, so that a specific element keeps what OSM has:

- the checkbox next to a tag change keeps OSM's value of that tag on that element only;
- each line of a relation's members section has its own checkbox: a role change (for example
  `platform_entry_only` → `platform`), an added or removed member, or a move can be kept as OSM
  has it without touching the other members;
- "upload the member changes" in that section's header keeps the whole current member list;
- "upload this element" leaves the whole element out;
- with a tag selected in the summary, the buttons in the filter bar apply that tag to every
  element currently shown ("Keep OSM's colour on all N shown"); the same bar has one pair of
  buttons per kind of member change (role changes, moves, added, removed).

Members are matched by type and id (the `ref` attribute of `<member>`), ignoring the role, so a
changed role is one line and a member that changes place is one move. Only changed members are
listed; "show all members" lists the rest. Nodes created by the file show their coordinates (a map
preview of new nodes would be a good future addition).

Opted-out rows are dimmed and struck through, and the upload count and the XML sent reflect them.

## Run

```bash
npm install
npm run dev      # development
npm test
npm run build    # static files in dist/
```

## Uploading

Register an OAuth2 application at `https://www.openstreetmap.org/oauth2/applications`
(permission `write_api`, non-confidential). OSM only accepts **https** redirect URIs, so use the
GitHub Pages address of this page as the redirect URI (with the trailing slash).

The page is published by GitHub Actions (`.github/workflows/pages.yml`) on every push to `main`.
To bake the client id into that build, set the repository variable `VITE_OSM_CLIENT_ID`
(Settings → Secrets and variables → Actions → Variables); left unset, the page asks for it.

Locally, put the client id in a git-ignored `.env` (copy `.env.example`; `VITE_OSM_CLIENT_ID`, and
`VITE_OSM_DEV_CLIENT_ID` for the dev server). It is read at build time. Without it, the page asks for
the id and keeps it in your browser only. Note that a build made with `.env` contains the id in its
JavaScript (it is also visible in the login URL either way). Try the dev server first (selector at
the top; register an application there too).
