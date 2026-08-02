import json
import uuid
import sqlite3
from contextlib import asynccontextmanager
from typing import Optional

import httpx
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

OPENALEX = "https://api.openalex.org"
MAILTO = "21mce312@nith.ac.in"
DB_PATH = "library.db"


# ── DB ────────────────────────────────────────────────────────────────────────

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
    """)
    conn.commit()
    conn.close()


# ── App ───────────────────────────────────────────────────────────────────────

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


# ── OpenAlex helpers ──────────────────────────────────────────────────────────

WORK_SELECT = (
    "id,doi,display_name,publication_year,cited_by_count,"
    "authorships,primary_location,abstract_inverted_index,open_access,concepts"
)

async def oa_get(path: str, params: dict | None = None) -> dict:
    p = {"mailto": MAILTO}
    if params:
        p.update(params)
    async with httpx.AsyncClient(timeout=20) as client:
        r = await client.get(f"{OPENALEX}{path}", params=p)
        r.raise_for_status()
        return r.json()


def norm_id(raw: str) -> str:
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


def adapt(w: dict) -> dict:
    oa_id = norm_id(w.get("id", ""))
    authors = [
        a["author"]["display_name"]
        for a in w.get("authorships", [])
        if a.get("author") and a["author"].get("display_name")
    ]
    doi = (w.get("doi") or "").replace("https://doi.org/", "")
    loc = w.get("primary_location") or {}
    journal = (loc.get("source") or {}).get("display_name", "")
    oa = w.get("open_access") or {}
    concepts = [c["display_name"] for c in (w.get("concepts") or [])[:5]]
    return {
        "id": oa_id,
        "doi": doi,
        "title": w.get("display_name") or w.get("title") or "(no title)",
        "year": w.get("publication_year"),
        "citation_count": w.get("cited_by_count", 0),
        "authors": authors,
        "journal": journal,
        "abstract": reconstruct_abstract(w.get("abstract_inverted_index")),
        "open_access_url": oa.get("oa_url"),
        "concepts": concepts,
        "referenced_works": [norm_id(r) for r in w.get("referenced_works", [])],
    }


# ── Search ────────────────────────────────────────────────────────────────────

@app.get("/api/search")
async def search(q: str, page: int = 1, per_page: int = 20):
    data = await oa_get("/works", {
        "search": q,
        "per-page": per_page,
        "page": page,
        "select": WORK_SELECT,
    })
    return {
        "results": [adapt(w) for w in data.get("results", [])],
        "total": data.get("meta", {}).get("count", 0),
    }


# ── Paper lookup ──────────────────────────────────────────────────────────────

@app.get("/api/doi")
async def get_by_doi(doi: str):
    clean = doi.replace("https://doi.org/", "").strip()
    data = await oa_get(f"/works/doi:{clean}")
    return adapt(data)


# ── References (papers this one cites) ───────────────────────────────────────

@app.get("/api/paper/{paper_id}/references")
async def get_references(paper_id: str, page: int = 1, per_page: int = 50):
    work = await oa_get(f"/works/{paper_id}", {"select": "referenced_works"})
    ref_ids = [norm_id(r) for r in work.get("referenced_works", [])]
    if not ref_ids:
        return {"results": [], "total": 0}
    start = (page - 1) * per_page
    batch = ref_ids[start : start + per_page]
    pipe = "|".join(batch)
    data = await oa_get("/works", {"filter": f"ids.openalex:{pipe}", "per-page": per_page, "select": WORK_SELECT})
    return {"results": [adapt(w) for w in data.get("results", [])], "total": len(ref_ids)}


# ── Citations (papers that cite this one) ─────────────────────────────────────

@app.get("/api/paper/{paper_id}/citations")
async def get_citations(paper_id: str, page: int = 1, per_page: int = 50):
    data = await oa_get("/works", {
        "filter": f"cites:{paper_id}",
        "per-page": per_page,
        "page": page,
        "sort": "cited_by_count:desc",
        "select": WORK_SELECT,
    })
    return {
        "results": [adapt(w) for w in data.get("results", [])],
        "total": data.get("meta", {}).get("count", 0),
    }


# ── Similar papers ────────────────────────────────────────────────────────────

@app.get("/api/paper/{paper_id}/similar")
async def get_similar(paper_id: str, per_page: int = 20):
    work = await oa_get(f"/works/{paper_id}", {"select": "related_works"})
    related = [norm_id(r) for r in (work.get("related_works") or [])[:per_page]]
    if not related:
        return {"results": [], "total": 0}
    pipe = "|".join(related)
    data = await oa_get("/works", {"filter": f"ids.openalex:{pipe}", "per-page": per_page, "select": WORK_SELECT})
    return {"results": [adapt(w) for w in data.get("results", [])], "total": len(related)}


# ── Paper by ID (must be AFTER specific sub-routes) ───────────────────────────

@app.get("/api/paper/{paper_id}")
async def get_paper(paper_id: str):
    data = await oa_get(f"/works/{paper_id}")
    return adapt(data)


# ── Library ───────────────────────────────────────────────────────────────────

@app.get("/api/library")
def list_library():
    conn = get_db()
    rows = conn.execute("SELECT data FROM papers ORDER BY created_at DESC").fetchall()
    conn.close()
    return [json.loads(r["data"]) for r in rows]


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


# ── Collections ───────────────────────────────────────────────────────────────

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


# ── Reading list ──────────────────────────────────────────────────────────────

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
