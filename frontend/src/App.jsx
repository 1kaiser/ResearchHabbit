import { useState, useEffect, useCallback, useRef } from 'react'
import { api } from './api'
import Sidebar from './components/Sidebar'
import PaperList from './components/PaperList'
import PaperDetail from './components/PaperDetail'
import CitationMap from './components/CitationMap'
import ViewToggle from './components/ViewToggle'
import FilterBar from './components/FilterBar'
import ActiveFilters from './components/ActiveFilters'
import './App.css'

function RabbitLogo() {
  return (
    <svg width="26" height="26" viewBox="0 0 32 32" fill="none">
      <circle cx="16" cy="16" r="15" fill="#1a1a1a"/>
      <ellipse cx="11.5" cy="10" rx="2.5" ry="5" fill="white"/>
      <ellipse cx="20.5" cy="10" rx="2.5" ry="5" fill="white"/>
      <rect x="8" y="13" width="16" height="9" rx="4" fill="white"/>
      <circle cx="12" cy="17" r="1.8" fill="#1a1a1a"/>
      <circle cx="20" cy="17" r="1.8" fill="#1a1a1a"/>
      <ellipse cx="16" cy="21.5" rx="3" ry="1.5" fill="#ffb3c6"/>
    </svg>
  )
}

function SearchIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
      <circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>
    </svg>
  )
}

export default function App() {
  const [query, setQuery] = useState('')
  const [inputVal, setInputVal] = useState('')
  const [results, setResults] = useState([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [source, setSource] = useState('oa') // 'oa' | 's2'
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [searchFilters, setSearchFilters] = useState({ sort: 'relevance', year_from: null, year_to: null, years: [], journal: null })

  const [selected, setSelected] = useState(null)
  const [detailTab, setDetailTab] = useState('references')
  const [detailResults, setDetailResults] = useState([])
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailTotal, setDetailTotal] = useState(0)

  const [view, setView] = useState('verbose')
  const [activeSection, setActiveSection] = useState('home')
  const [activeCollection, setActiveCollection] = useState(null)

  // ── Explore graph ──
  // nodes: Map<id, paper>, edges: [{from, to}], expanded: Set<id>, loading: Set<id>
  const [exploreGraph, setExploreGraph] = useState(null)

  const [library, setLibrary] = useState([])
  const [collections, setCollections] = useState([])
  const [readingList, setReadingList] = useState([])
  const [recentPapers, setRecentPapers] = useState([])

  const inputRef = useRef(null)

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

  function addRecent(paper) {
    setRecentPapers(prev => {
      const filtered = prev.filter(p => p.id !== paper.id)
      return [paper, ...filtered].slice(0, 12)
    })
  }

  async function doSearch(q, src = source, filters = searchFilters) {
    const trimmed = q.trim()
    if (!trimmed) return
    setQuery(trimmed)
    setLoading(true)
    setError(null)
    setSelected(null)
    setActiveSection('search')
    try {
      const data = trimmed.startsWith('10.')
        ? await api.getByDoi(trimmed, src).then(p => ({ results: [p], total: 1 }))
        : await api.search(trimmed, 1, src, filters)
      setResults(data.results)
      setTotal(data.total)
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  function handleFilterChange(newFilters) {
    setSearchFilters(newFilters)
    if (query) doSearch(query, source, newFilters)
  }

  function handleYearClick(year) {
    const f = { ...searchFilters, year_from: year, year_to: year, years: [] }
    setSearchFilters(f)
    if (query) doSearch(query, source, f)
  }

  function handleJournalClick(journal) {
    const f = { ...searchFilters, journal }
    setSearchFilters(f)
    if (query) doSearch(query, source, f)
  }

  function handleSubmit(e) {
    e.preventDefault()
    doSearch(inputVal)
  }

  async function selectPaper(paper, tab = 'references') {
    addRecent(paper)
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
    } catch {
      setDetailResults([])
    } finally {
      setDetailLoading(false)
    }
  }

  function changeDetailTab(tab) {
    setDetailTab(tab)
    if (selected) loadDetail(selected.id, tab)
  }

  // ── Explore graph actions ──
  function startExplore(seedPaper, similarPapers) {
    const nodes = new Map()
    nodes.set(seedPaper.id, seedPaper)
    const edges = []
    similarPapers.forEach(p => {
      nodes.set(p.id, p)
      edges.push({ from: seedPaper.id, to: p.id })
    })
    setExploreGraph({
      seedId  : seedPaper.id,
      nodes,
      edges,
      expanded: new Set([seedPaper.id]),
      loading : new Set(),
    })
    setView('map')
    setActiveSection('explore')
  }

  async function expandExploreNode(paper) {
    if (!exploreGraph) return
    if (exploreGraph.expanded.has(paper.id)) return

    // Mark loading
    setExploreGraph(g => ({ ...g, loading: new Set([...g.loading, paper.id]) }))
    try {
      const data = await api.getSimilar(paper.id)
      setExploreGraph(g => {
        const nodes = new Map(g.nodes)
        const edges = [...g.edges]
        data.results.forEach(p => {
          if (!nodes.has(p.id)) nodes.set(p.id, p)
          // avoid duplicate edges
          if (!edges.some(e => e.from === paper.id && e.to === p.id))
            edges.push({ from: paper.id, to: p.id })
        })
        const expanded = new Set([...g.expanded, paper.id])
        const loading  = new Set([...g.loading])
        loading.delete(paper.id)
        return { ...g, nodes, edges, expanded, loading }
      })
    } catch {
      setExploreGraph(g => {
        const loading = new Set([...g.loading])
        loading.delete(paper.id)
        return { ...g, loading }
      })
    }
  }

  function openDrillDown(paper) {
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
      else if (section === 'recent') papers = recentPapers
      setResults(papers)
      setTotal(papers.length)
      setQuery('')
    } finally {
      setLoading(false)
    }
  }

  const showHome    = activeSection === 'home'
  const showExplore = activeSection === 'explore' && exploreGraph
  const mapNodes    = selected ? [selected, ...detailResults] : results

  const sectionLabel = activeSection === 'library' ? 'All Articles'
    : activeSection === 'reading-list' ? 'Reading List'
    : activeSection === 'recent' ? 'Recently Found'
    : activeSection === 'collection' && activeCollection ? activeCollection.name
    : query || ''

  return (
    <div className="app">
      {/* ── Topbar ── */}
      <header className="topbar">
        <button className="sidebar-toggle icon-btn" onClick={() => setSidebarOpen(v => !v)} title="Toggle sidebar">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/>
          </svg>
        </button>
        <button className="topbar-brand" onClick={() => { setActiveSection('home'); setSelected(null) }}>
          <RabbitLogo />
          <span className="brand-name">ResearchHabbit</span>
        </button>

        <form className="topbar-search" onSubmit={handleSubmit}>
          <span className="topbar-search-icon"><SearchIcon /></span>
          <input
            ref={inputRef}
            className="topbar-search-input"
            value={inputVal}
            onChange={e => setInputVal(e.target.value)}
            placeholder="Title, authors, or keywords…"
          />
        </form>

        <nav className="topbar-nav">
          <button
            className={`nav-link ${activeSection === 'search' || activeSection === 'home' ? 'nav-active' : ''}`}
            onClick={() => { setActiveSection(results.length ? 'search' : 'home'); setSelected(null) }}
          >Search</button>
          <button
            className={`nav-link nav-pill ${activeSection === 'library' ? 'nav-active-pill' : ''}`}
            onClick={() => showSection('library')}
          >Library</button>
        </nav>

        {/* Source toggle */}
        <div className="source-toggle">
          <button
            className={`source-btn ${source === 'oa' ? 'source-btn-active' : ''}`}
            onClick={() => { setSource('oa'); if (query) doSearch(query, 'oa') }}
            title="OpenAlex — 250M+ papers, no key"
          >OA</button>
          <button
            className={`source-btn ${source === 's2' ? 'source-btn-active' : ''}`}
            onClick={() => { setSource('s2'); if (query) doSearch(query, 's2') }}
            title="Semantic Scholar — 220M+ papers"
          >S2</button>
        </div>

        <div className="topbar-right">
          <button className="pill pill-green" style={{ fontSize: 12, padding: '4px 12px' }}>Upgrade</button>
          <button className="project-btn">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
            </svg>
            My Project
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="m6 9 6 6 6-6"/>
            </svg>
          </button>
          <div className="avatar">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
              <circle cx="12" cy="7" r="4"/>
            </svg>
          </div>
        </div>
      </header>

      <div className="main">
        {/* ── Sidebar ── */}
        <div className={`sidebar-wrapper ${sidebarOpen ? '' : 'sidebar-collapsed'}`}>
        <Sidebar
          collections={collections}
          library={library}
          readingList={readingList}
          recentPapers={recentPapers}
          activeSection={activeSection}
          activeCollection={activeCollection}
          onSection={showSection}
          onCreateCollection={async (name, color) => {
            await api.createCollection(name, color)
            loadLibrary()
          }}
        />
        </div>

        {/* ── Main content ── */}
        {showExplore ? (
          <div className="content">
            <div className="content-toolbar">
              <div className="content-toolbar-left">
                <span className="breadcrumb-row">
                  <span className="bc-badge">{exploreGraph.nodes.size}</span>
                  <span className="bc-of">papers in explore graph</span>
                  <span className="bc-arrow">·</span>
                  <span className="bc-query">
                    {[...exploreGraph.nodes.values()].find(p => p.id === exploreGraph.seedId)?.title?.slice(0, 50)}…
                  </span>
                </span>
              </div>
              <button
                className="pill pill-outline"
                style={{ fontSize: 12, padding: '3px 12px' }}
                onClick={() => { setExploreGraph(null); setActiveSection('search') }}
              >← Back to search</button>
              <ViewToggle view={view} onChange={setView} />
            </div>
            <CitationMap
              nodes={[...exploreGraph.nodes.values()]}
              seedId={exploreGraph.seedId}
              exploreEdges={exploreGraph.edges}
              expandedIds={exploreGraph.expanded}
              loadingIds={exploreGraph.loading}
              onExpand={expandExploreNode}
              onSelect={p => {
                addRecent(p)
                setSelected(p)
                setDetailTab('similar')
                loadDetail(p.id, 'similar')
              }}
            />
          </div>
        ) : showHome ? (
          <div className="home-hero">
            <div className="hero-banner">
              <div className="hero-text">
                <h1>Follow your curiosity</h1>
                <p>Discover, organize, and map academic papers — powered by OpenAlex</p>
                <form className="hero-search-form" onSubmit={handleSubmit}>
                  <span className="hero-search-icon"><SearchIcon /></span>
                  <input
                    className="hero-search-input"
                    value={inputVal}
                    onChange={e => setInputVal(e.target.value)}
                    placeholder="Title, authors, keywords, or DOI…"
                    autoFocus
                  />
                  <button className="pill pill-filled" type="submit">Search</button>
                </form>

                {/* Pre-search year filter — set before typing query */}
                <div className="hero-year-row">
                  <span className="hero-year-label">Year</span>
                  {[
                    { label: 'Any', from: null, to: null },
                    { label: 'Last 5 yr', from: new Date().getFullYear() - 5, to: new Date().getFullYear() },
                    { label: 'Last 10 yr', from: new Date().getFullYear() - 10, to: new Date().getFullYear() },
                    { label: 'Last 20 yr', from: new Date().getFullYear() - 20, to: new Date().getFullYear() },
                    { label: '2000s', from: 2000, to: 2009 },
                    { label: '1990s', from: 1990, to: 1999 },
                  ].map(p => {
                    const isActive = searchFilters.year_from === p.from && searchFilters.year_to === p.to && (searchFilters.years || []).length === 0
                    return (
                      <button
                        key={p.label}
                        type="button"
                        className={`hero-year-pill ${isActive ? 'hero-year-pill-active' : ''}`}
                        onClick={() => setSearchFilters(f => ({ ...f, year_from: p.from, year_to: p.to, years: [] }))}
                      >{p.label}</button>
                    )
                  })}
                </div>

                <p className="hero-note">250M+ papers · No account needed · Fully free via OpenAlex</p>
              </div>
            </div>

            {recentPapers.length > 0 && (
              <div className="home-recent">
                <div className="home-section-header">Recently Found</div>
                <div className="home-recent-list">
                  {recentPapers.slice(0, 6).map(p => (
                    <button key={p.id} className="home-recent-card" onClick={() => selectPaper(p)}>
                      <div className="home-recent-nick">{p.authors[0]?.split(' ').pop() || 'Unknown'}, {p.year}</div>
                      <div className="home-recent-title">{p.title}</div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="content">
            {/* Toolbar */}
            <div className="content-toolbar">
              <div className="content-toolbar-left">
                {query && activeSection === 'search' ? (
                  <span className="breadcrumb-row">
                    <span className="bc-badge">{total.toLocaleString()}</span>
                    <span className="bc-of">results for</span>
                    <span className="bc-query">"{query}"</span>
                    {selected && (
                      <>
                        <span className="bc-arrow">›</span>
                        <span className="bc-paper-pill">
                          {selected.authors[0]?.split(' ').pop() || 'Unknown'}, {selected.year}
                        </span>
                        <span className="bc-detail-type">
                          {detailTab === 'references' ? '→ References' : detailTab === 'citations' ? '← Citations' : 'Similar'}
                          {` (${detailTotal})`}
                        </span>
                      </>
                    )}
                  </span>
                ) : (
                  <span className="breadcrumb-row">
                    <span className="bc-badge">{total}</span>
                    <span className="bc-of">{sectionLabel}</span>
                  </span>
                )}
              </div>
              <ViewToggle view={view} onChange={setView} />
            </div>

            {activeSection === 'search' && (
              <FilterBar filters={searchFilters} onChange={handleFilterChange} />
            )}

            {error && <div className="error-msg">{error}</div>}

            {view === 'map' ? (
              <CitationMap
                nodes={mapNodes}
                seedId={selected?.id}
                onSelect={p => selectPaper(p)}
              />
            ) : (
              <PaperList
                papers={results}
                loading={loading}
                view={view}
                savedIds={library.map(p => p.id)}
                selectedId={selected?.id}
                onSelect={selectPaper}
                onSave={toggleSave}
                onYearClick={activeSection === 'search' ? handleYearClick : null}
                onJournalClick={activeSection === 'search' ? handleJournalClick : null}
              />
            )}
          </div>
        )}

        {/* ── Right panel: Active filters (search) or Paper detail ── */}
        {!selected && activeSection === 'search' && results.length > 0 && (
          <ActiveFilters
            filters={searchFilters}
            total={total}
            query={query}
            onChange={handleFilterChange}
          />
        )}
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
            onExplore={detailTab === 'similar' ? startExplore : null}
          />
        )}
      </div>
    </div>
  )
}
