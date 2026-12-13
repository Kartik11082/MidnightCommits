# Midnight Commits dashboard

A one-page dashboard for the pipeline in the repo root: seven plain-language questions about how the world writes code, each answered with one visual. It reads `/stats/*` once a minute and the live `/ws` stream from `api.py`.

## Run it

Start the pipeline first (`docker compose up -d` in the repo root), then:

```bash
cd dashboard
npm install
npm run dev        # http://localhost:5173
```

- `http://localhost:5173/?sample` shows the page with made-up data (`src/sampleData.js`), without the pipeline.
- The API address defaults to `http://localhost:8000`. To change it, set `VITE_API_BASE` in `dashboard/.env.local`.

## Layout

```
src/App.jsx            page, time window switch, header and footer
src/api.js             useStats: polls /stats/* and reshapes the answers
src/live.js            useLiveEvents: /ws stream, live count, map points
src/questions/         one file per question
src/pending.js         loading, error and empty messages
src/format.js          number, time and event-name formatting
src/geometry.js        smooth curve and the day/night line
src/sampleData.js      sample data for ?sample
```

The design brief is in `.impeccable/surfaces/dashboard-index-html.md`; product facts are in `PRODUCT.md`.
