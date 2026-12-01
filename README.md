# ResearchHabbit

A local, single-user academic literature discovery tool powered by [OpenAlex](https://openalex.org) (free, no API key required).

Inspired by ResearchRabbit — built from scratch with a FastAPI backend, React frontend, and a custom Canvas citation map.

> **Live Demo & Single-File App**: Try it directly at **[https://1kaiser.github.io/ResearchHabbit/](https://1kaiser.github.io/ResearchHabbit/)** or open [`single-file.html`](single-file.html) locally in any browser —
> no build step, no server, talks straight to OpenAlex. See [`single-file.html`'s own header comments](single-file.html)
> for what's included/omitted vs. the full app (PDF Library needs Chrome/Edge for live folder access; Firefox/Safari
> get a working fallback with a stated limitation).

---

## Demo

![ResearchHabbit demo](docs/demo.gif)

---

## Screenshots

### Home — search 250M+ papers instantly
![Home](docs/screenshots/01_home.png)

### Search results with filters
![Search results](docs/screenshots/02_search_results.png)

### Paper detail panel — abstract, authors, OA link, dive deeper
![Paper detail](docs/screenshots/03_paper_detail.png)

### Citation map — year × citation scatter, pan + zoom
![Citation map](docs/screenshots/04_citation_map.png)

### Map drill-down — click any node to explore its references; previous graph blurs into background
![Drill-down blur](docs/screenshots/05_drilldown_blur.png)

### Split view — paper list alongside the map
![Split view](docs/screenshots/06_split_view.png)

### PDF Library — point to your local PDF folder; DOIs extracted, metadata cached offline via OpenAlex
![PDF Library](docs/screenshots/07_pdf_library.png)

---

## Features

| Feature | Description |
|---|---|
| **Search** | 250M+ papers by title, keywords, or DOI |
| **References** | Papers a given work cites (→) |
| **Citations** | Papers that cite a given work (←) |
| **Similar papers** | Via OpenAlex related works |
| **Citation Map** | Interactive scatter plot — X = year, Y = citation count |
| **Map drill-down** | Click any node → fetch its references as a new graph layer; previous graph blurs behind |
| **Split view** | Paper list + map side by side |
| **Library** | Save papers to local SQLite collections |
| **Reading list** | Bookmark papers to read later |
| **BibTeX / RIS export** | One-click export for Zotero, Mendeley, LaTeX |
| **Open Access links** | Shown automatically when available |
| **PDF Library** | Point to a local folder of PDFs — DOIs extracted via PyMuPDF, OpenAlex data cached offline |
| **Web Worker cache** | PDF metadata pre-loaded in a background worker for instant lookup |
| **Two-source search** | Switch between OpenAlex (no key) and Semantic Scholar |
| **Offline cache** | All fetched data cached client-side (L1 memory + L2 localStorage) |

---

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

---

## PDF Library

1. Click **PDF Library** in the sidebar
2. Enter the path to a local folder (e.g. `/home/you/papers`)
3. Drop PDFs into `<folder>/pdf_files/`
4. Click **Scan All** — DOIs are extracted from each PDF and OpenAlex metadata is cached in `<folder>/cache/`
5. Click any PDF to explore it in the citation map

On subsequent lookups:
- **Tier 1** — Web Worker checks the in-memory index (instant, no network)
- **Tier 2** — Backend checks the disk cache (`cache/<stem>.json`)
- **Tier 3** — Live OpenAlex fetch (only on first-ever lookup)

---

## Map drill-down

In citation map mode, clicking any node:
1. Snapshots the current graph canvas
2. Fetches that paper's references as a new graph
3. Blurs the previous graph into the background (up to 2 layers deep)
4. **← Back** restores the previous state

---

## Tech stack

| Layer | Technology |
|---|---|
| Backend | Python + FastAPI + SQLite (via `uv`) |
| Frontend | React 18 + Vite (no UI framework) |
| Map | Custom Canvas 2D renderer |
| PDF parsing | PyMuPDF (`fitz`) for DOI extraction |
| Cache | Web Worker in-memory index + SQLite settings |
| Data source | [OpenAlex](https://openalex.org) — 250M+ works, free, no key needed |

Requests use the [polite pool](https://docs.openalex.org/how-to-use-the-api/rate-limits-and-authentication) via a `mailto` parameter.
