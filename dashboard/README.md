# Midnight Commits dashboard

A one-page dashboard for the pipeline in the repo root: a rotating day/night globe of where developers are active, then six plain-language questions about how the world writes code, each answered with one visual and a note on how it is computed. It reads `/stats/*` once a minute and the live `/ws` stream from `api.py`.

Live at https://dr1j0koth1jr9.cloudfront.net/.

## Run it

Start the pipeline first (`docker compose up -d` in the repo root), then:

```bash
cd dashboard
npm install
npm run dev        # http://localhost:5173
```

- `http://localhost:5173/?sample` shows the page with made-up data (`src/sampleData.js`), without the pipeline.
- The API address is `http://localhost:8000` under `npm run dev`. A production build (`npm run build`) calls the address the page is served from, as on AWS where CloudFront forwards `/stats/*` and `/ws` to the API. To override either, set `VITE_API_BASE` in `dashboard/.env.local`.

## Layout

```
src/App.jsx            page, time window switch, header and footer
src/api.js             useStats: polls /stats/* and reshapes the answers
src/live.js            useLiveEvents: /ws stream, live count, recent events with places
src/Globe.jsx          canvas globe (d3-geo, world-atlas land), night side, dots and pulses
src/questions/         one file per panel; Question.jsx has the shared panel and Method
src/pending.js         loading, error and empty messages
src/format.js          number, time and event-name formatting
src/geometry.js        where the sun is overhead right now
src/useWidth.js        measures a panel's width, for drawings sized in pixels
src/sampleData.js      sample data for ?sample
```

To publish a new build, see "Upload the dashboard" in `terraform/README.md`.

The design brief is in `.impeccable/surfaces/dashboard-index-html.md`; product facts are in `PRODUCT.md`.
