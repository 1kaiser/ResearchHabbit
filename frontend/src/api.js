const BASE = '/api'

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

export const api = {
  // source = 'oa' | 's2'
  search: (q, page = 1, source = 'oa', filters = {}) =>
    get('/search', { q, page, per_page: 20, source, ...filters }),
  getByDoi:  (doi, source = 'oa')          => get('/doi',       { doi, source }),
  getPaper:  (id)                           => get(`/paper/${id}`),
  getReferences: (id, page = 1)             => get(`/paper/${id}/references`, { page }),
  getCitations:  (id, page = 1)             => get(`/paper/${id}/citations`,  { page }),
  getSimilar:    (id)                       => get(`/paper/${id}/similar`),

  listLibrary:   ()                         => get('/library'),
  savePaper:     (paper, collection_id)     => post('/library', { paper, collection_id }),
  unsavePaper:   (id)                       => del(`/library/${id}`),

  listCollections:    ()                    => get('/collections'),
  createCollection:   (name, color)         => post('/collections', { name, color }),
  getCollectionPapers:(id)                  => get(`/collections/${id}/papers`),
  addToCollection:    (col_id, paper_id)    => post(`/collections/${col_id}/papers/${paper_id}`, {}),

  getReadingList:        ()   => get('/reading-list'),
  addToReadingList:      (id) => post(`/reading-list/${id}`, {}),
  removeFromReadingList: (id) => del(`/reading-list/${id}`),

  getSources: () => get('/sources'),
}
