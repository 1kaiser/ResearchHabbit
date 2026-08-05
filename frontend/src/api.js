const BASE = '/api'

// ── Two-tier cache ────────────────────────────────────────────────────────────
// L1: in-memory Map (instant, same session, no serialization cost)
// L2: localStorage (survives reload, 24 h TTL)
const L1 = new Map()
const LS_PREFIX = 'rh_c_'
const LS_TTL_MS = 24 * 60 * 60 * 1000   // 24 hours

function lsKey(k)  { return LS_PREFIX + k }

function cacheGet(key) {
  if (L1.has(key)) return L1.get(key)
  try {
    const raw = localStorage.getItem(lsKey(key))
    if (!raw) return null
    const { data, ts } = JSON.parse(raw)
    if (Date.now() - ts > LS_TTL_MS) { localStorage.removeItem(lsKey(key)); return null }
    L1.set(key, data)   // promote to L1
    return data
  } catch { return null }
}

function cacheSet(key, data) {
  L1.set(key, data)
  try { localStorage.setItem(lsKey(key), JSON.stringify({ data, ts: Date.now() })) }
  catch (e) {
    // localStorage full — prune oldest rh_ entries and retry
    pruneLocalStorage()
    try { localStorage.setItem(lsKey(key), JSON.stringify({ data, ts: Date.now() })) } catch {}
  }
}

function pruneLocalStorage() {
  const entries = []
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)
    if (!k?.startsWith(LS_PREFIX)) continue
    try { entries.push({ k, ts: JSON.parse(localStorage.getItem(k)).ts }) } catch {}
  }
  // remove oldest half
  entries.sort((a, b) => a.ts - b.ts).slice(0, Math.ceil(entries.length / 2))
    .forEach(e => localStorage.removeItem(e.k))
}

// Cache-first fetch wrapper for paper endpoints
async function cachedGet(cacheKey, path, params = {}) {
  const hit = cacheGet(cacheKey)
  if (hit) return hit
  const data = await get(path, params)
  cacheSet(cacheKey, data)
  return data
}

// ── Raw fetch helpers ─────────────────────────────────────────────────────────
async function get(path, params = {}) {
  const url = new URL(BASE + path, window.location.origin)
  Object.entries(params).forEach(([k, v]) => {
    if (v == null) return
    if (Array.isArray(v)) { if (v.length > 0) url.searchParams.set(k, v.join(',')) }
    else url.searchParams.set(k, v)
  })
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)
  return res.json()
}

async function post(path, body) {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)
  return res.json()
}

async function del(path) {
  const res = await fetch(BASE + path, { method: 'DELETE' })
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)
  return res.json()
}

// ── Public API ────────────────────────────────────────────────────────────────
export const api = {
  search: (q, page = 1, source = 'oa', filters = {}) =>
    get('/search', { q, page, per_page: 20, source, ...filters }),
  getByDoi:  (doi, source = 'oa') => get('/doi', { doi, source }),
  getPaper:  (id)                 => cachedGet(`paper:${id}`,      `/paper/${id}`),

  // Cached — these are the hot paths for the explore map
  getReferences: (id, page = 1) =>
    page === 1
      ? cachedGet(`refs:${id}`,    `/paper/${id}/references`, { page })
      : get(`/paper/${id}/references`, { page }),
  getCitations: (id, page = 1) =>
    page === 1
      ? cachedGet(`cites:${id}`,   `/paper/${id}/citations`,  { page })
      : get(`/paper/${id}/citations`, { page }),
  getSimilar: (id) => cachedGet(`similar:${id}`, `/paper/${id}/similar`),
  getAuthorWorks: (id, page = 1) =>
    page === 1
      ? cachedGet(`author:${id}`, `/author/${id}/works`, { page })
      : get(`/author/${id}/works`, { page }),

  listLibrary:   ()                     => get('/library'),
  savePaper:     (paper, collection_id) => post('/library', { paper, collection_id }),
  unsavePaper:   (id)                   => del(`/library/${id}`),

  listCollections:     ()               => get('/collections'),
  createCollection:    (name, color)    => post('/collections', { name, color }),
  getCollectionPapers: (id)             => get(`/collections/${id}/papers`),
  addToCollection:        (col_id, paper_id) => post(`/collections/${col_id}/papers/${paper_id}`, {}),
  removeFromCollection:   (col_id, paper_id) => del(`/collections/${col_id}/papers/${paper_id}`),
  searchFromCollection:   (col_id, page = 1) => get(`/collections/${col_id}/search`, { page }),
  getPaperCollectionIds:  (paper_id)         => get(`/library/collection-ids/${encodeURIComponent(paper_id)}`),

  getReadingList:        ()   => get('/reading-list'),
  addToReadingList:      (id) => post(`/reading-list/${id}`, {}),
  removeFromReadingList: (id) => del(`/reading-list/${id}`),

  getSources: () => get('/sources'),

  // PDF Library
  pdfFolder: {
    get:        ()       => get('/pdf-folder'),
    set:        (folder) => post('/pdf-folder', { folder }),
    files:      ()       => get('/pdf-folder/files'),
    scan:       ()       => post('/pdf-folder/scan', {}),
    scanStatus: ()       => get('/pdf-folder/scan-status'),
    explore:    (stem)   => post('/pdf-folder/explore', { stem }),
  },
  pdfCache: {
    all: () => get('/pdf-cache/all'),
  },

  // Cache management
  cache: {
    clear:     ()  => { L1.clear(); Object.keys(localStorage).filter(k => k.startsWith(LS_PREFIX)).forEach(k => localStorage.removeItem(k)) },
    size:      ()  => L1.size,
    invalidate:(id) => {
      [`paper:${id}`, `refs:${id}`, `cites:${id}`, `similar:${id}`].forEach(k => {
        L1.delete(k); localStorage.removeItem(lsKey(k))
      })
    },
  },
}
