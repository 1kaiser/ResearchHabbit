# ResearchHabbit

A local, single-user academic literature discovery tool powered by [OpenAlex](https://openalex.org) (free, no API key required).

Inspired by ResearchRabbit — built from scratch with a FastAPI backend, React frontend, and a custom Canvas citation map.

## Features

- **Search** 250M+ papers by title, keywords, or DOI
- **References** — papers a given work cites (→)
- **Citations** — papers that cite a given work (←)
- **Similar papers** via OpenAlex related works
- **Citation Map** — interactive scatter plot (X = publication year, Y = citation count)
  - Pan with drag, zoom with scroll wheel
  - Click any node to drill into that paper
- **Library** — save papers to local SQLite collections
- **Reading list**
- **Open Access links** shown when available

## Quick start

```bash
bash start.sh
```

Then open **http://localhost:5173**

## Manual start

```bash
# Backend
cd backend
.venv/bin/uvicorn main:app --reload

# Frontend (separate terminal)
cd frontend
npm run dev
```

## Data source

All paper data comes from [OpenAlex](https://openalex.org), an open, free academic graph with 250M+ works.
No API key needed — requests use the [polite pool](https://docs.openalex.org/how-to-use-the-api/rate-limits-and-authentication) via a mailto parameter.

## Tech stack

- **Backend**: Python + FastAPI + SQLite (via `uv`)
- **Frontend**: React 18 + Vite (no UI framework)
- **Map**: Custom Canvas 2D renderer (deterministic scatter: year × citations)
