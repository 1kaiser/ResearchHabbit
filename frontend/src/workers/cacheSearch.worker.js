// Web Worker: in-memory index of all cached PDF library papers
// Provides instant lookup by stem (filename) or DOI without an API round-trip.

let _papers = []
const _byStem = new Map()  // stem → paper
const _byDoi  = new Map()  // normalized doi → paper

function normDoi(doi) {
  return (doi || '').toLowerCase().replace(/^https?:\/\/doi\.org\//i, '').trim()
}

function buildIndex(entries) {
  // entries: [{stem, paper}, ...]
  _papers = []
  _byStem.clear()
  _byDoi.clear()
  for (const { stem, paper } of entries) {
    _papers.push(paper)
    _byStem.set(stem, paper)
    if (paper.doi) _byDoi.set(normDoi(paper.doi), paper)
  }
}

self.onmessage = ({ data }) => {
  const { type, id, payload } = data

  switch (type) {

    case 'LOAD': {
      buildIndex(payload || [])
      self.postMessage({ type: 'LOADED', id, count: _papers.length })
      break
    }

    case 'ADD': {
      const { stem, paper } = payload
      if (!_byStem.has(stem)) {
        _papers.push(paper)
        _byStem.set(stem, paper)
        if (paper.doi) _byDoi.set(normDoi(paper.doi), paper)
      }
      self.postMessage({ type: 'ADDED', id })
      break
    }

    case 'FIND': {
      const { stem, doi } = payload
      const paper = _byStem.get(stem) || _byDoi.get(normDoi(doi || '')) || null
      self.postMessage({ type: 'FIND_RESULT', id, paper })
      break
    }

    case 'SEARCH': {
      const q = (payload.query || '').toLowerCase().trim()
      const results = q
        ? _papers.filter(p =>
            [p.title, ...(p.authors || []), p.abstract, p.doi, p.journal]
              .join(' ').toLowerCase().includes(q)
          )
        : _papers
      self.postMessage({ type: 'SEARCH_RESULT', id, results: results.slice(0, 50) })
      break
    }
  }
}
