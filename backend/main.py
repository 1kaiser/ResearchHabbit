import asyncio
import json
import os
import re
import time
import uuid
import sqlite3
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

import httpx
from dotenv import load_dotenv
from fastapi import BackgroundTasks, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

load_dotenv()

OPENALEX = "https://api.openalex.org"
S2_BASE  = "https://api.semanticscholar.org/graph/v1"
MAILTO   = "21mce312@nith.ac.in"
S2_KEY   = os.getenv("S2_API_KEY", "")
DB_PATH  = "library.db"

# ── In-memory response cache ──────────────────────────────────────────────────
# Key: (url, frozen_params) → (data, expires_at)
# TTL: 1 h for most endpoints, 5 min for search (more dynamic)

_api_cache: dict[str, tuple[object, float]] = {}
_CACHE_TTL_DEFAULT = 3600.0   # 1 hour
_CACHE_TTL_SEARCH  = 300.0    # 5 minutes
_CACHE_MAX_ENTRIES = 2000     # prune oldest when exceeded

def _cache_key(url: str, params: dict) -> str:
    return url + "|" + json.dumps(sorted(params.items()))

def _cache_get(key: str):
    entry = _api_cache.get(key)
    if entry is None:
        return None
    data, expires = entry
    if time.monotonic() > expires:
        del _api_cache[key]
        return None
    return data

def _cache_set(key: str, data: object, ttl: float = _CACHE_TTL_DEFAULT):
    if len(_api_cache) >= _CACHE_MAX_ENTRIES:
        # evict oldest 20%
        cutoff = sorted(_api_cache.values(), key=lambda x: x[1])[len(_api_cache) // 5][-1]
        for k in [k for k, (_, exp) in _api_cache.items() if exp <= cutoff]:
            del _api_cache[k]
    _api_cache[key] = (data, time.monotonic() + ttl)


# ── S2 rate limiter (1 req/s) ──────────────────────────────────────────────────

_s2_lock = asyncio.Lock()
_s2_last = 0.0

async def _s2_throttle():
    global _s2_last
    async with _s2_lock:
        now = time.monotonic()
        gap = 1.05 - (now - _s2_last)
        if gap > 0:
            await asyncio.sleep(gap)
        _s2_last = time.monotonic()


# ── DB ─────────────────────────────────────────────────────────────────────────

def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    conn = get_db()
    conn.executescript("""
        CREATE TABLE IF NOT EXISTS collections (
            id    TEXT PRIMARY KEY,
            name  TEXT NOT NULL,
            color TEXT DEFAULT '#374151',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS papers (
            id             TEXT PRIMARY KEY,
            doi            TEXT,
            title          TEXT,
            year           INTEGER,
            citation_count INTEGER,
            authors        TEXT,
            journal        TEXT,
            abstract       TEXT,
            data           TEXT,
            created_at     TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS collection_papers (
            collection_id TEXT,
            paper_id      TEXT,
            PRIMARY KEY (collection_id, paper_id)
        );
        CREATE TABLE IF NOT EXISTS reading_list (
            paper_id TEXT PRIMARY KEY,
            added_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        INSERT OR IGNORE INTO collections (id, name, color)
        VALUES ('uncategorized', 'Uncategorized', '#6b7280');
        CREATE TABLE IF NOT EXISTS settings (
            key   TEXT PRIMARY KEY,
            value TEXT
        );
    """)
    conn.commit()
    conn.close()


# ── App ────────────────────────────────────────────────────────────────────────

@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    yield

app = FastAPI(title="ResearchHabbit API", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


# ═══════════════════════════════════════════════════════════════════════════════
# OpenAlex helpers
# ═══════════════════════════════════════════════════════════════════════════════

WORK_SELECT = (
    "id,doi,display_name,publication_year,cited_by_count,referenced_works_count,"
    "authorships,primary_location,abstract_inverted_index,open_access,concepts,related_works,referenced_works"
)

async def oa_get(path: str, params: dict | None = None, ttl: float = _CACHE_TTL_DEFAULT) -> dict:
    p = {"mailto": MAILTO}
    if params:
        p.update(params)
    key = _cache_key(OPENALEX + path, p)
    hit = _cache_get(key)
    if hit is not None:
        return hit
    async with httpx.AsyncClient(timeout=20) as client:
        r = await client.get(f"{OPENALEX}{path}", params=p)
        r.raise_for_status()
        data = r.json()
    _cache_set(key, data, ttl)
    return data


def norm_oa_id(raw: str) -> str:
    if raw.startswith("https://openalex.org/"):
        return raw.rsplit("/", 1)[-1]
    return raw


def reconstruct_abstract(inv: dict | None) -> str:
    if not inv:
        return ""
    try:
        length = max(pos for positions in inv.values() for pos in positions) + 1
        words = [""] * length
        for word, positions in inv.items():
            for pos in positions:
                words[pos] = word
        return " ".join(words)
    except Exception:
        return ""


def adapt_oa(w: dict) -> dict:
    """Adapt an OpenAlex Work object to our paper shape.

    Pulls as much as the raw object actually contains — every field is read
    defensively via .get() so this degrades gracefully wherever the caller
    used WORK_SELECT to request a smaller payload (search/references/citations/
    similar), but captures everything when the caller fetched the work
    unrestricted (the PDF-library scan path does exactly that — see
    _run_scan — so PDF files end up with the richest records in the app).
    """
    oa_id = norm_oa_id(w.get("id", ""))
    authors = [
        a["author"]["display_name"]
        for a in w.get("authorships", [])
        if a.get("author") and a["author"].get("display_name")
    ]
    # Full per-author detail (ORCID, position, institutions) alongside the flat
    # `authors` list above, which existing UI already relies on.
    authorships = [
        {
            "id": norm_oa_id((a.get("author") or {}).get("id") or ""),
            "name": (a.get("author") or {}).get("display_name"),
            "orcid": (a.get("author") or {}).get("orcid"),
            "position": a.get("author_position"),
            "is_corresponding": a.get("is_corresponding"),
            "institutions": [
                {
                    "name": i.get("display_name"),
                    "ror": i.get("ror"),
                    "country_code": i.get("country_code"),
                    "type": i.get("type"),
                }
                for i in (a.get("institutions") or [])
            ],
        }
        for a in w.get("authorships", [])
    ]
    doi = (w.get("doi") or "").replace("https://doi.org/", "")
    loc = w.get("primary_location") or {}
    source = loc.get("source") or {}
    journal = source.get("display_name", "")
    oa = w.get("open_access") or {}
    biblio = w.get("biblio") or {}
    ids = w.get("ids") or {}
    concepts = [c["display_name"] for c in (w.get("concepts") or [])[:5]]
    concepts_full = [
        {"name": c.get("display_name"), "level": c.get("level"), "score": c.get("score")}
        for c in (w.get("concepts") or [])
    ]
    topics = [
        {
            "name": t.get("display_name"),
            "score": t.get("score"),
            "subfield": (t.get("subfield") or {}).get("display_name"),
            "field": (t.get("field") or {}).get("display_name"),
            "domain": (t.get("domain") or {}).get("display_name"),
        }
        for t in (w.get("topics") or [])
    ]
    keywords = [k.get("keyword") for k in (w.get("keywords") or []) if k.get("keyword")]
    locations = [
        {
            "source": (loc2.get("source") or {}).get("display_name"),
            "is_oa": loc2.get("is_oa"),
            "landing_page_url": loc2.get("landing_page_url"),
            "pdf_url": loc2.get("pdf_url"),
            "license": loc2.get("license"),
            "version": loc2.get("version"),
        }
        for loc2 in (w.get("locations") or [])
    ]
    grants = [
        {"funder": g.get("funder_display_name") or g.get("funder"), "award_id": g.get("award_id")}
        for g in (w.get("grants") or [])
    ]
    sdgs = [
        {"name": s.get("display_name"), "score": s.get("score")}
        for s in (w.get("sustainable_development_goals") or [])
    ]
    counts_by_year = [
        {"year": c.get("year"), "citations": c.get("cited_by_count")}
        for c in (w.get("counts_by_year") or [])
    ]
    return {
        "id": oa_id,
        "source": "oa",
        "doi": doi,
        "title": w.get("display_name") or w.get("title") or "(no title)",
        "year": w.get("publication_year"),
        "publication_date": w.get("publication_date"),
        "citation_count": w.get("cited_by_count", 0),
        "authors": authors,
        "authorships": authorships,
        "journal": journal,
        "journal_issn_l": source.get("issn_l"),
        "publisher": source.get("host_organization_name"),
        "abstract": reconstruct_abstract(w.get("abstract_inverted_index")),
        "open_access_url": oa.get("oa_url"),
        "is_oa": oa.get("is_oa"),
        "oa_status": oa.get("oa_status"),
        "concepts": concepts,
        "concepts_full": concepts_full,
        "topics": topics,
        "primary_topic": (w.get("primary_topic") or {}).get("display_name"),
        "keywords": keywords,
        "reference_count": w.get("referenced_works_count", len(w.get("referenced_works", []))),
        "referenced_works": [norm_oa_id(r) for r in w.get("referenced_works", [])],
        "related_works": [norm_oa_id(r) for r in (w.get("related_works") or [])],
        "type": w.get("type"),
        "language": w.get("language"),
        "volume": biblio.get("volume"),
        "issue": biblio.get("issue"),
        "first_page": biblio.get("first_page"),
        "last_page": biblio.get("last_page"),
        "is_retracted": w.get("is_retracted"),
        "is_paratext": w.get("is_paratext"),
        "institutions_distinct_count": w.get("institutions_distinct_count"),
        "countries_distinct_count": w.get("countries_distinct_count"),
        "locations": locations,
        "locations_count": w.get("locations_count"),
        "grants": grants,
        "sustainable_development_goals": sdgs,
        "counts_by_year": counts_by_year,
        "mag_id": ids.get("mag"),
        "pmid": ids.get("pmid"),
        "pmcid": ids.get("pmcid"),
        "updated_date": w.get("updated_date"),
        "created_date": w.get("created_date"),
    }


# ═══════════════════════════════════════════════════════════════════════════════
# Semantic Scholar helpers
# ═══════════════════════════════════════════════════════════════════════════════

S2_FIELDS = "paperId,externalIds,title,year,citationCount,referenceCount,authors,journal,abstract,openAccessPdf,fieldsOfStudy"
S2_REF_FIELDS = "paperId,externalIds,title,year,citationCount,referenceCount,authors,journal,openAccessPdf"

async def s2_get(path: str, params: dict | None = None, ttl: float = _CACHE_TTL_DEFAULT) -> dict:
    key = _cache_key(S2_BASE + path, params or {})
    hit = _cache_get(key)
    if hit is not None:
        return hit
    await _s2_throttle()
    headers = {"x-api-key": S2_KEY} if S2_KEY else {}
    async with httpx.AsyncClient(timeout=20) as client:
        r = await client.get(f"{S2_BASE}{path}", params=params or {}, headers=headers)
        r.raise_for_status()
        data = r.json()
    _cache_set(key, data, ttl)
    return data


def adapt_s2(p: dict) -> dict:
    if not p:
        return {}
    ext = p.get("externalIds") or {}
    doi = ext.get("DOI", "")
    authors = [a.get("name", "") for a in (p.get("authors") or [])]
    j = p.get("journal") or {}
    journal = j.get("name", "") if isinstance(j, dict) else ""
    oa = p.get("openAccessPdf") or {}
    concepts = (p.get("fieldsOfStudy") or [])[:5]
    s2_id = p.get("paperId", "")
    return {
        "id": f"S2:{s2_id}",
        "source": "s2",
        "s2_id": s2_id,
        "doi": doi,
        "title": p.get("title") or "(no title)",
        "year": p.get("year"),
        "citation_count": p.get("citationCount", 0),
        "reference_count": p.get("referenceCount", 0),
        "authors": authors,
        "journal": journal,
        "abstract": p.get("abstract") or "",
        "open_access_url": oa.get("url") if oa else None,
        "concepts": concepts,
        "referenced_works": [],
    }


def s2_raw_id(paper_id: str) -> str:
    """Strip the S2: prefix if present."""
    return paper_id.removeprefix("S2:")


# ═══════════════════════════════════════════════════════════════════════════════
# Search
# ═══════════════════════════════════════════════════════════════════════════════

@app.get("/api/search")
async def search(
    q: str,
    page: int = 1,
    per_page: int = 20,
    source: str = "oa",
    year_from: Optional[int] = None,
    year_to: Optional[int] = None,
    years: Optional[str] = None,       # comma-separated specific years: "2020,2021,2022"
    journal: Optional[str] = None,
    sort: str = "relevance",           # relevance | cited | recent | oldest
):
    year_list = [y.strip() for y in years.split(",") if y.strip().isdigit()] if years else []

    if source == "s2":
        params: dict = {
            "query": q,
            "fields": S2_FIELDS,
            "limit": per_page,
            "offset": (page - 1) * per_page,
        }
        if year_list:
            # S2 uses a year range — use min-max of selected years
            ys = sorted(int(y) for y in year_list)
            params["year"] = f"{ys[0]}-{ys[-1]}"
        elif year_from or year_to:
            params["year"] = f"{year_from or ''}-{year_to or ''}"
        if sort == "cited":
            params["sort"] = "citationCount"
        elif sort == "recent":
            params["sort"] = "publicationDate:desc"
        data = await s2_get("/paper/search", params, ttl=_CACHE_TTL_SEARCH)
        papers = [adapt_s2(p) for p in data.get("data", [])]
        return {"results": papers, "total": data.get("total", len(papers))}

    # OpenAlex (default)
    filters = []
    if year_list:
        # pipe-separated OR: publication_year:2020|2021|2022
        filters.append(f"publication_year:{'|'.join(year_list)}")
    elif year_from and year_to:
        filters.append(f"publication_year:{year_from}-{year_to}")
    elif year_from:
        filters.append(f"publication_year:>{year_from - 1}")
    elif year_to:
        filters.append(f"publication_year:<{year_to + 1}")

    if journal:
        filters.append(f"primary_location.source.display_name.search:{journal}")

    oa_sort = {
        "cited":   "cited_by_count:desc",
        "recent":  "publication_date:desc",
        "oldest":  "publication_date:asc",
    }.get(sort, "relevance_score:desc")

    params: dict = {
        "search": q,
        "per-page": per_page,
        "page": page,
        "select": WORK_SELECT,
        "sort": oa_sort,
    }
    if filters:
        params["filter"] = ",".join(filters)

    data = await oa_get("/works", params, ttl=_CACHE_TTL_SEARCH)
    return {
        "results": [adapt_oa(w) for w in data.get("results", [])],
        "total": data.get("meta", {}).get("count", 0),
    }


# ═══════════════════════════════════════════════════════════════════════════════
# DOI lookup
# ═══════════════════════════════════════════════════════════════════════════════

@app.get("/api/doi")
async def get_by_doi(doi: str, source: str = "oa"):
    clean = doi.replace("https://doi.org/", "").strip()
    if source == "s2":
        data = await s2_get(f"/paper/DOI:{clean}", {"fields": S2_FIELDS})
        return adapt_s2(data)
    data = await oa_get(f"/works/doi:{clean}")
    return adapt_oa(data)


# ═══════════════════════════════════════════════════════════════════════════════
# Paper sub-routes (must be BEFORE /api/paper/{paper_id})
# ═══════════════════════════════════════════════════════════════════════════════

@app.get("/api/paper/{paper_id}/references")
async def get_references(paper_id: str, page: int = 1, per_page: int = 50):
    try:
        if paper_id.startswith("S2:"):
            raw = s2_raw_id(paper_id)
            data = await s2_get(f"/paper/{raw}/references", {
                "fields": S2_REF_FIELDS,
                "limit": per_page,
                "offset": (page - 1) * per_page,
            })
            papers = [adapt_s2(item.get("citedPaper", {})) for item in data.get("data", []) if item.get("citedPaper")]
            return {"results": papers, "total": data.get("offset", 0) + len(papers)}

        # OpenAlex
        work = await oa_get(f"/works/{paper_id}", {"select": "referenced_works"})
        ref_ids = [norm_oa_id(r) for r in work.get("referenced_works", [])]
        if not ref_ids:
            return {"results": [], "total": 0}
        start = (page - 1) * per_page
        batch = ref_ids[start : start + per_page]
        pipe = "|".join(batch)
        data = await oa_get("/works", {"filter": f"ids.openalex:{pipe}", "per-page": per_page, "select": WORK_SELECT})
        return {"results": [adapt_oa(w) for w in data.get("results", [])], "total": len(ref_ids)}
    except HTTPException:
        raise
    except httpx.HTTPStatusError as e:
        raise HTTPException(status_code=e.response.status_code, detail=f"Upstream error: {e.response.text[:200]}")
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Failed to fetch references: {str(e)}")


@app.get("/api/paper/{paper_id}/citations")
async def get_citations(paper_id: str, page: int = 1, per_page: int = 50):
    try:
        if paper_id.startswith("S2:"):
            raw = s2_raw_id(paper_id)
            data = await s2_get(f"/paper/{raw}/citations", {
                "fields": S2_REF_FIELDS,
                "limit": per_page,
                "offset": (page - 1) * per_page,
            })
            papers = [adapt_s2(item.get("citingPaper", {})) for item in data.get("data", []) if item.get("citingPaper")]
            return {"results": papers, "total": data.get("offset", 0) + len(papers)}

        data = await oa_get("/works", {
            "filter": f"cites:{paper_id}",
            "per-page": per_page,
            "page": page,
            "sort": "cited_by_count:desc",
            "select": WORK_SELECT,
        })
        return {
            "results": [adapt_oa(w) for w in data.get("results", [])],
            "total": data.get("meta", {}).get("count", 0),
        }
    except HTTPException:
        raise
    except httpx.HTTPStatusError as e:
        raise HTTPException(status_code=e.response.status_code, detail=f"Upstream error: {e.response.text[:200]}")
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Failed to fetch citations: {str(e)}")


@app.get("/api/paper/{paper_id}/similar")
async def get_similar(paper_id: str, per_page: int = 20):
    if paper_id.startswith("S2:"):
        raw = s2_raw_id(paper_id)
        # S2 doesn't have a direct similar endpoint; use recommended papers
        try:
            data = await s2_get(f"/paper/{raw}/recommendations", {
                "fields": S2_REF_FIELDS,
                "limit": per_page,
            })
            papers = [adapt_s2(p) for p in data.get("recommendedPapers", [])]
        except Exception:
            papers = []
        return {"results": papers, "total": len(papers)}

    work = await oa_get(f"/works/{paper_id}", {"select": "related_works"})
    related = [norm_oa_id(r) for r in (work.get("related_works") or [])[:per_page]]
    if not related:
        return {"results": [], "total": 0}
    pipe = "|".join(related)
    data = await oa_get("/works", {"filter": f"ids.openalex:{pipe}", "per-page": per_page, "select": WORK_SELECT})
    return {"results": [adapt_oa(w) for w in data.get("results", [])], "total": len(related)}


# ═══════════════════════════════════════════════════════════════════════════════
# Author
# ═══════════════════════════════════════════════════════════════════════════════

@app.get("/api/author/{author_id}/works")
async def get_author_works(author_id: str, page: int = 1, per_page: int = 50):
    try:
        data = await oa_get("/works", {
            "filter": f"authorships.author.id:{author_id}",
            "per-page": per_page,
            "page": page,
            "sort": "cited_by_count:desc",
            "select": WORK_SELECT,
        })
        return {
            "results": [adapt_oa(w) for w in data.get("results", [])],
            "total": data.get("meta", {}).get("count", 0),
        }
    except HTTPException:
        raise
    except httpx.HTTPStatusError as e:
        raise HTTPException(status_code=e.response.status_code, detail=f"Upstream error: {e.response.text[:200]}")
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Failed to fetch author works: {str(e)}")


# ── Paper by ID (after sub-routes) ─────────────────────────────────────────────

@app.get("/api/paper/{paper_id}")
async def get_paper(paper_id: str):
    if paper_id.startswith("S2:"):
        raw = s2_raw_id(paper_id)
        data = await s2_get(f"/paper/{raw}", {"fields": S2_FIELDS})
        return adapt_s2(data)
    data = await oa_get(f"/works/{paper_id}")
    return adapt_oa(data)


# ═══════════════════════════════════════════════════════════════════════════════
# Library
# ═══════════════════════════════════════════════════════════════════════════════

@app.get("/api/library")
def list_library():
    conn = get_db()
    rows = conn.execute("SELECT data FROM papers ORDER BY created_at DESC").fetchall()
    papers = [json.loads(r["data"]) for r in rows]
    for p in papers:
        col_rows = conn.execute("SELECT collection_id FROM collection_papers WHERE paper_id=?", (p["id"],)).fetchall()
        p["collection_ids"] = [r["collection_id"] for r in col_rows]
    conn.close()
    return papers


@app.get("/api/library/collection-ids/{paper_id}")
def get_paper_collection_ids(paper_id: str):
    conn = get_db()
    rows = conn.execute("SELECT collection_id FROM collection_papers WHERE paper_id=?", (paper_id,)).fetchall()
    conn.close()
    return [r["collection_id"] for r in rows]


class SaveReq(BaseModel):
    paper: dict
    collection_id: Optional[str] = "uncategorized"


@app.post("/api/library")
def save_paper(req: SaveReq):
    p = req.paper
    conn = get_db()
    conn.execute(
        "INSERT OR REPLACE INTO papers (id,doi,title,year,citation_count,authors,journal,abstract,data) "
        "VALUES (?,?,?,?,?,?,?,?,?)",
        (p["id"], p.get("doi"), p.get("title"), p.get("year"), p.get("citation_count"),
         json.dumps(p.get("authors", [])), p.get("journal"), p.get("abstract"), json.dumps(p)),
    )
    conn.execute(
        "INSERT OR IGNORE INTO collection_papers (collection_id, paper_id) VALUES (?,?)",
        (req.collection_id or "uncategorized", p["id"]),
    )
    conn.commit()
    conn.close()
    return {"ok": True}


@app.delete("/api/library/{paper_id}")
def unsave_paper(paper_id: str):
    conn = get_db()
    conn.execute("DELETE FROM collection_papers WHERE paper_id=?", (paper_id,))
    conn.execute("DELETE FROM papers WHERE id=?", (paper_id,))
    conn.commit()
    conn.close()
    return {"ok": True}


# ═══════════════════════════════════════════════════════════════════════════════
# Collections
# ═══════════════════════════════════════════════════════════════════════════════

@app.get("/api/collections")
def list_collections():
    conn = get_db()
    cols = conn.execute("SELECT * FROM collections ORDER BY created_at").fetchall()
    result = []
    for c in cols:
        n = conn.execute(
            "SELECT COUNT(*) as n FROM collection_papers WHERE collection_id=?", (c["id"],)
        ).fetchone()["n"]
        result.append({**dict(c), "paper_count": n})
    conn.close()
    return result


class ColReq(BaseModel):
    name: str
    color: str = "#374151"


@app.post("/api/collections")
def create_collection(req: ColReq):
    col_id = str(uuid.uuid4())[:8]
    conn = get_db()
    conn.execute("INSERT INTO collections (id,name,color) VALUES (?,?,?)", (col_id, req.name, req.color))
    conn.commit()
    conn.close()
    return {"id": col_id, "name": req.name, "color": req.color, "paper_count": 0}


@app.get("/api/collections/{col_id}/papers")
def collection_papers(col_id: str):
    conn = get_db()
    rows = conn.execute(
        "SELECT p.data FROM papers p JOIN collection_papers cp ON cp.paper_id=p.id WHERE cp.collection_id=?",
        (col_id,),
    ).fetchall()
    conn.close()
    return [json.loads(r["data"]) for r in rows]


@app.post("/api/collections/{col_id}/papers/{paper_id}")
def add_to_collection(col_id: str, paper_id: str):
    conn = get_db()
    conn.execute("INSERT OR IGNORE INTO collection_papers (collection_id, paper_id) VALUES (?,?)", (col_id, paper_id))
    conn.commit()
    conn.close()
    return {"ok": True}


@app.delete("/api/collections/{col_id}/papers/{paper_id}")
def remove_from_collection(col_id: str, paper_id: str):
    conn = get_db()
    conn.execute("DELETE FROM collection_papers WHERE collection_id=? AND paper_id=?", (col_id, paper_id))
    conn.commit()
    conn.close()
    return {"ok": True}


@app.get("/api/collections/{col_id}/search")
async def search_from_collection(col_id: str, page: int = 1, per_page: int = 20):
    conn = get_db()
    rows = conn.execute("SELECT paper_id FROM collection_papers WHERE collection_id=?", (col_id,)).fetchall()
    conn.close()
    paper_ids = [r["paper_id"] for r in rows][:10]
    if not paper_ids:
        return {"results": [], "total": 0}
    seed_set = set(paper_ids)
    all_related: set[str] = set()
    for pid in paper_ids:
        try:
            work = await oa_get(f"/works/{pid}", {"select": "related_works"})
            for rw in (work.get("related_works") or [])[:8]:
                rid = norm_oa_id(rw)
                if rid not in seed_set:
                    all_related.add(rid)
        except Exception:
            continue
    related_list = list(all_related)
    if not related_list:
        return {"results": [], "total": 0}
    offset = (page - 1) * per_page
    page_ids = related_list[offset:offset + per_page]
    pipe = "|".join(page_ids)
    data = await oa_get("/works", {"filter": f"ids.openalex:{pipe}", "per-page": per_page, "select": WORK_SELECT})
    return {
        "results": [adapt_oa(w) for w in data.get("results", [])],
        "total": len(related_list),
    }


# ═══════════════════════════════════════════════════════════════════════════════
# Reading list
# ═══════════════════════════════════════════════════════════════════════════════

@app.get("/api/reading-list")
def get_reading_list():
    conn = get_db()
    rows = conn.execute(
        "SELECT p.data FROM papers p JOIN reading_list rl ON rl.paper_id=p.id ORDER BY rl.added_at DESC"
    ).fetchall()
    conn.close()
    return [json.loads(r["data"]) for r in rows]


@app.post("/api/reading-list/{paper_id}")
def add_to_reading_list(paper_id: str):
    conn = get_db()
    conn.execute("INSERT OR IGNORE INTO reading_list (paper_id) VALUES (?)", (paper_id,))
    conn.commit()
    conn.close()
    return {"ok": True}


@app.delete("/api/reading-list/{paper_id}")
def remove_from_reading_list(paper_id: str):
    conn = get_db()
    conn.execute("DELETE FROM reading_list WHERE paper_id=?", (paper_id,))
    conn.commit()
    conn.close()
    return {"ok": True}


# ═══════════════════════════════════════════════════════════════════════════════
# Export (BibTeX / RIS)
# ═══════════════════════════════════════════════════════════════════════════════

def _papers_to_bibtex(papers: list) -> str:
    lines = []
    for p in papers:
        pid   = p.get("id", "unknown").replace("/", "_").replace(":", "_")
        year  = p.get("year") or ""
        title = p.get("title") or ""
        auth  = " and ".join(p.get("authors") or [])
        doi   = p.get("doi") or ""
        jour  = p.get("journal") or ""
        url   = p.get("open_access_url") or (f"https://doi.org/{doi}" if doi else "")
        lines.append(f"@article{{{pid},")
        lines.append(f"  title   = {{{title}}},")
        lines.append(f"  author  = {{{auth}}},")
        if year:   lines.append(f"  year    = {{{year}}},")
        if jour:   lines.append(f"  journal = {{{jour}}},")
        if doi:    lines.append(f"  doi     = {{{doi}}},")
        if url:    lines.append(f"  url     = {{{url}}},")
        lines.append("}")
        lines.append("")
    return "\n".join(lines)


def _papers_to_ris(papers: list) -> str:
    lines = []
    for p in papers:
        lines.append("TY  - JOUR")
        lines.append(f"TI  - {p.get('title') or ''}")
        for a in (p.get("authors") or []):
            lines.append(f"AU  - {a}")
        if p.get("year"):   lines.append(f"PY  - {p['year']}")
        if p.get("journal"): lines.append(f"JO  - {p['journal']}")
        if p.get("doi"):    lines.append(f"DO  - {p['doi']}")
        if p.get("abstract"): lines.append(f"AB  - {p['abstract']}")
        lines.append("ER  - ")
        lines.append("")
    return "\n".join(lines)


@app.get("/api/library/export/bibtex")
def export_library_bibtex():
    from fastapi.responses import PlainTextResponse
    conn = get_db()
    rows = conn.execute("SELECT data FROM papers ORDER BY saved_at DESC").fetchall()
    conn.close()
    papers = [json.loads(r["data"]) for r in rows]
    return PlainTextResponse(
        content=_papers_to_bibtex(papers),
        media_type="application/x-bibtex",
        headers={"Content-Disposition": "attachment; filename=\"library.bib\""},
    )


@app.get("/api/library/export/ris")
def export_library_ris():
    from fastapi.responses import PlainTextResponse
    conn = get_db()
    rows = conn.execute("SELECT data FROM papers ORDER BY saved_at DESC").fetchall()
    conn.close()
    papers = [json.loads(r["data"]) for r in rows]
    return PlainTextResponse(
        content=_papers_to_ris(papers),
        media_type="application/x-research-info-systems",
        headers={"Content-Disposition": "attachment; filename=\"library.ris\""},
    )


# ═══════════════════════════════════════════════════════════════════════════════
# S2 status
# ═══════════════════════════════════════════════════════════════════════════════

@app.get("/api/sources")
def list_sources():
    return {
        "sources": [
            {"id": "oa",  "name": "OpenAlex",          "active": True,         "note": "250M+ papers, no key needed"},
            {"id": "s2",  "name": "Semantic Scholar",   "active": bool(S2_KEY), "note": "220M+ papers, 1 req/s"},
        ]
    }


# ═══════════════════════════════════════════════════════════════════════════════
# PDF Library — folder config, cache, explore
# ═══════════════════════════════════════════════════════════════════════════════

_DOI_RE = re.compile(r'10\.\d{4,}(?:\.\d+)*/[^\s\'"<>\]\[]+', re.IGNORECASE)
_scan_status: dict = {"running": False, "total": 0, "done": 0, "current": "", "errors": []}


def _get_pdf_folder() -> str | None:
    conn = get_db()
    row = conn.execute("SELECT value FROM settings WHERE key='pdf_folder'").fetchone()
    conn.close()
    return row["value"] if row and row["value"] else None


def _doi_slug(doi: str) -> str:
    return re.sub(r'[^\w.-]', '_', doi)[:120]


def _extract_doi(pdf_path: str) -> str | None:
    try:
        import fitz
        doc = fitz.open(pdf_path)
        for field in ("subject", "keywords", "title"):
            m = _DOI_RE.search(doc.metadata.get(field, "") or "")
            if m:
                return m.group(0).rstrip(".,;)]}|")
        for i in range(min(3, len(doc))):
            m = _DOI_RE.search(doc[i].get_text())
            if m:
                return m.group(0).rstrip(".,;)]}|")
    except Exception:
        pass
    return None


@app.get("/api/pdf-folder")
def get_pdf_folder():
    return {"folder": _get_pdf_folder()}


@app.post("/api/pdf-folder")
def set_pdf_folder(body: dict):
    folder = (body.get("folder") or "").strip()
    if folder and not os.path.isdir(folder):
        raise HTTPException(400, "Folder does not exist")
    conn = get_db()
    conn.execute(
        "INSERT OR REPLACE INTO settings (key, value) VALUES ('pdf_folder', ?)",
        (folder,),
    )
    conn.commit()
    conn.close()
    if folder:
        (Path(folder) / "pdf_files").mkdir(parents=True, exist_ok=True)
        (Path(folder) / "cache").mkdir(parents=True, exist_ok=True)
    return {"folder": folder or None}


@app.get("/api/pdf-folder/files")
def list_pdf_files():
    folder = _get_pdf_folder()
    if not folder:
        return {"files": [], "folder": None}
    pdf_dir = Path(folder) / "pdf_files"
    pdf_dir.mkdir(parents=True, exist_ok=True)
    cache_dir = Path(folder) / "cache"
    files = []
    for f in sorted(pdf_dir.glob("*.pdf")):
        cached = (cache_dir / f"{f.stem}.json").exists() if cache_dir.exists() else False
        files.append({
            "name": f.name,
            "stem": f.stem,
            "cached": cached,
            "size": f.stat().st_size,
        })
    return {"files": files, "folder": folder}


@app.post("/api/pdf-folder/scan")
async def scan_pdf_files(background_tasks: BackgroundTasks):
    folder = _get_pdf_folder()
    if not folder:
        raise HTTPException(400, "No PDF folder configured")
    if _scan_status.get("running"):
        return {"status": "already_running"}
    background_tasks.add_task(_run_scan, folder)
    return {"status": "started"}


@app.get("/api/pdf-folder/scan-status")
def get_scan_status():
    return _scan_status


async def _run_scan(folder: str):
    global _scan_status
    pdf_dir = Path(folder) / "pdf_files"
    cache_dir = Path(folder) / "cache"
    cache_dir.mkdir(parents=True, exist_ok=True)

    pdfs = sorted(pdf_dir.glob("*.pdf")) if pdf_dir.exists() else []
    _scan_status = {"running": True, "total": len(pdfs), "done": 0, "current": "", "errors": []}

    for pdf in pdfs:
        _scan_status["current"] = pdf.name
        cache_path = cache_dir / f"{pdf.stem}.json"
        if not cache_path.exists():
            doi = _extract_doi(str(pdf))
            if not doi:
                _scan_status["errors"].append(f"{pdf.name}: no DOI found")
            else:
                try:
                    data = await oa_get(f"/works/doi:{doi}")
                    paper = adapt_oa(data)
                    cache_path.write_text(json.dumps(paper))
                except Exception as exc:
                    _scan_status["errors"].append(f"{pdf.name}: {exc}")
            await asyncio.sleep(0.4)   # polite rate limiting
        _scan_status["done"] += 1

    _scan_status["running"] = False
    _scan_status["current"] = ""


@app.get("/api/pdf-cache/all")
def get_all_cached():
    folder = _get_pdf_folder()
    if not folder:
        return {"results": []}
    cache_dir = Path(folder) / "cache"
    if not cache_dir.exists():
        return {"results": []}
    results = []
    for f in sorted(cache_dir.glob("*.json")):
        try:
            results.append({"stem": f.stem, "paper": json.loads(f.read_text())})
        except Exception:
            continue
    return {"results": results}


@app.post("/api/pdf-folder/explore")
async def explore_pdf(body: dict):
    stem = (body.get("stem") or "").strip()
    if not stem:
        raise HTTPException(400, "stem required")

    folder = _get_pdf_folder()
    if not folder:
        raise HTTPException(400, "No PDF folder configured")

    cache_dir = Path(folder) / "cache"
    cache_dir.mkdir(exist_ok=True)

    # Tier 1: cache hit by stem (fastest path — already explored this PDF before)
    cache_by_stem = cache_dir / f"{stem}.json"
    if cache_by_stem.exists():
        return {"paper": json.loads(cache_by_stem.read_text()), "from_cache": True}

    # Extract DOI from the PDF
    pdf_path = Path(folder) / "pdf_files" / f"{stem}.pdf"
    if not pdf_path.exists():
        raise HTTPException(404, f"PDF not found: {stem}.pdf")

    doi = _extract_doi(str(pdf_path))
    if not doi:
        raise HTTPException(422, "No DOI found in this PDF")

    # Tier 2: cache hit by DOI slug (scanned under a different filename)
    slug_path = cache_dir / f"{_doi_slug(doi)}.json"
    if slug_path.exists():
        paper = json.loads(slug_path.read_text())
        cache_by_stem.write_text(json.dumps(paper))
        return {"paper": paper, "from_cache": True}

    # Tier 3: OpenAlex live fetch
    try:
        data = await oa_get(f"/works/doi:{doi}")
        paper = adapt_oa(data)
    except Exception as exc:
        raise HTTPException(502, f"OpenAlex lookup failed: {exc}")

    cache_by_stem.write_text(json.dumps(paper))
    return {"paper": paper, "from_cache": False, "doi": doi}
