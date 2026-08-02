import { useState, useEffect, useCallback } from 'react'
import { api } from './api'
import Sidebar from './components/Sidebar'
import SearchBar from './components/SearchBar'
import PaperList from './components/PaperList'
import PaperDetail from './components/PaperDetail'
import CitationMap from './components/CitationMap'
import ViewToggle from './components/ViewToggle'
import './App.css'

export default function App() {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)

  const [selected, setSelected] = useState(null)
  const [detailTab, setDetailTab] = useState('references') // references | citations | similar
  const [detailResults, setDetailResults] = useState([])
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailTotal, setDetailTotal] = useState(0)

  const [view, setView] = useState('verbose') // compact | verbose | map
  const [activeSection, setActiveSection] = useState('search') // search | library | collection | reading-list
  const [activeCollection, setActiveCollection] = useState(null)

  const [library, setLibrary] = useState([])
  const [collections, setCollections] = useState([])
  const [readingList, setReadingList] = useState([])

  const loadLibrary = useCallback(async () => {
    const [lib, cols, rl] = await Promise.all([
      api.listLibrary(),
      api.listCollections(),
      api.getReadingList(),
    ])
    setLibrary(lib)
    setCollections(cols)
    setReadingList(rl)
  }, [])

  useEffect(() => { loadLibrary() }, [loadLibrary])

  const isSaved = (id) => library.some(p => p.id === id)

  async function doSearch(q) {
    if (!q.trim()) return
    setLoading(true)
    setError(null)
    setSelected(null)
    setActiveSection('search')
    try {
      const data = q.trim().startsWith('10.')
        ? await api.getByDoi(q.trim()).then(p => ({ results: [p], total: 1 }))
        : await api.search(q)
      setResults(data.results)
      setTotal(data.total)
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  async function selectPaper(paper, tab = 'references') {
    setSelected(paper)
    setDetailTab(tab)
    loadDetail(paper.id, tab)
  }

  async function loadDetail(id, tab) {
    setDetailLoading(true)
    setDetailResults([])
    try {
      let data
      if (tab === 'references') data = await api.getReferences(id)
      else if (tab === 'citations') data = await api.getCitations(id)
      else data = await api.getSimilar(id)
      setDetailResults(data.results)
      setDetailTotal(data.total)
    } catch (e) {
      setDetailResults([])
    } finally {
      setDetailLoading(false)
    }
  }

  function changeDetailTab(tab) {
    setDetailTab(tab)
    if (selected) loadDetail(selected.id, tab)
  }

  async function openDrillDown(paper, tab) {
    setResults(detailResults)
    setTotal(detailTotal)
    selectPaper(paper, 'references')
    setActiveSection('search')
  }

  async function toggleSave(paper) {
    if (isSaved(paper.id)) {
      await api.unsavePaper(paper.id)
    } else {
      await api.savePaper(paper)
    }
    loadLibrary()
  }

  async function showSection(section, col = null) {
    setActiveSection(section)
    setActiveCollection(col)
    setSelected(null)
    setLoading(true)
    try {
      let papers = []
      if (section === 'library') papers = await api.listLibrary()
      else if (section === 'reading-list') papers = await api.getReadingList()
      else if (section === 'collection' && col) papers = await api.getCollectionPapers(col.id)
      setResults(papers)
      setTotal(papers.length)
    } finally {
      setLoading(false)
    }
  }

  const displayPapers = results
  const mapNodes = selected ? [selected, ...detailResults] : results

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-brand">
          <svg width="28" height="28" viewBox="0 0 32 32" fill="none">
            <circle cx="16" cy="16" r="15" fill="#1a1a1a"/>
            <ellipse cx="12" cy="12" rx="3" ry="4" fill="white"/>
            <ellipse cx="20" cy="12" rx="3" ry="4" fill="white"/>
            <circle cx="12" cy="13" r="1.5" fill="#1a1a1a"/>
            <circle cx="20" cy="13" r="1.5" fill="#1a1a1a"/>
            <ellipse cx="16" cy="19" rx="5" ry="3" fill="white"/>
          </svg>
          <span className="brand-name">ResearchHabbit</span>
        </div>
        <SearchBar onSearch={doSearch} />
        <nav className="topbar-nav">
          <button
            className={`nav-btn ${activeSection === 'search' ? 'active' : ''}`}
            onClick={() => setActiveSection('search')}
          >Search</button>
          <button
            className={`nav-btn ${activeSection === 'library' ? 'active' : ''}`}
            onClick={() => showSection('library')}
          >Library</button>
        </nav>
      </header>

      <div className="main">
        <Sidebar
          collections={collections}
          library={library}
          readingList={readingList}
          activeSection={activeSection}
          activeCollection={activeCollection}
          onSection={showSection}
          onCreateCollection={async (name) => {
            await api.createCollection(name)
            loadLibrary()
          }}
        />

        <div className="content">
          <div className="content-header">
            <div className="content-info">
              {activeSection === 'search' && query && (
                <span className="result-count">{total.toLocaleString()} results</span>
              )}
              {selected && (
                <span className="breadcrumb">
                  <span className="bc-tag">{detailTab === 'references' ? '→ References' : detailTab === 'citations' ? '← Citations' : '⟷ Similar'}</span>
                  <span className="bc-of">of</span>
                  <span className="bc-paper">{selected.authors[0] || 'Unknown'}, {selected.year}</span>
                </span>
              )}
            </div>
            <ViewToggle view={view} onChange={setView} />
          </div>

          {error && <div className="error-msg">{error}</div>}

          {view === 'map' ? (
            <CitationMap
              nodes={mapNodes}
              seedId={selected?.id}
              onSelect={p => selectPaper(p)}
            />
          ) : (
            <PaperList
              papers={displayPapers}
              loading={loading}
              view={view}
              savedIds={library.map(p => p.id)}
              selectedId={selected?.id}
              onSelect={selectPaper}
              onSave={toggleSave}
            />
          )}
        </div>

        {selected && (
          <PaperDetail
            paper={selected}
            tab={detailTab}
            detailResults={detailResults}
            detailLoading={detailLoading}
            detailTotal={detailTotal}
            isSaved={isSaved(selected.id)}
            onTabChange={changeDetailTab}
            onDrillDown={openDrillDown}
            onSave={toggleSave}
            onClose={() => setSelected(null)}
          />
        )}
      </div>
    </div>
  )
}
