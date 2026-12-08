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

To skip the prompt, copy `.env.example` to `.env` and set `VITE_OSM_CLIENT_ID` (client ids are
public, but `.env` is git-ignored; `./deploy.sh` builds locally, so it picks the file up).
Otherwise paste the client id in the page and log in. Try it first on the dev server (selector at
the top; register the application there too and set `VITE_OSM_DEV_CLIENT_ID`).
