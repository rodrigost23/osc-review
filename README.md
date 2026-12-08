# osc-review

Open one or more `.osc` files, see a table of exactly what would change in OpenStreetMap
(tags and relation members, compared with the current state of each element), and upload the
same elements from the same page.

- No server and no map. TypeScript + Vite, runs in the browser.
- The diff is against the **current** OSM version, so a placeholder `version="1"` in the file does
  not matter. Elements that are already identical are hidden.
- A tag that exists in OSM but not in the file is shown as **removed**, because uploading the file
  would delete it.
- Before uploading, every element is fetched again; if any version moved since the diff, the upload
  is refused.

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
