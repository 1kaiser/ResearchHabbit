import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { api } from './api'
import Sidebar from './components/Sidebar'
import PaperList from './components/PaperList'
import PaperDetail from './components/PaperDetail'
import CitationMap from './components/CitationMap'
import ViewToggle from './components/ViewToggle'
import FilterBar from './components/FilterBar'
import ActiveFilters from './components/ActiveFilters'
import PdfLibrary from './components/PdfLibrary'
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

function nicknameShort(paper) {
  const last = (paper.authors?.[0] || 'Unknown').split(' ').pop()
  return `${last}, ${paper.year || '?'}`
}

export default function App() {
  const [query, setQuery] = useState('')
  const [inputVal, setInputVal] = useState('')
  const [results, setResults] = useState([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [searchFilters, setSearchFilters] = useState({ sort: 'relevance', year_from: null, year_to: null, years: [], journal: null })

  const [selected, setSelected] = useState(null)
  const [hoveredPaperId, setHoveredPaperId] = useState(null)  // sidebar-list row hover → map node highlight
  const [diveContext, setDiveContext] = useState(null)
  const [view, setView] = useState('verbose') // verbose | compact | split | map
  const [activeSection, setActiveSection] = useState('home')
  const [activeCollection, setActiveCollection] = useState(null)

  const [exploreGraph, setExploreGraph] = useState(null)
  const [mapStack, setMapStack] = useState([])  // drill-down history for map mode
  const [mapDrillSeed, setMapDrillSeed] = useState(null)  // seed paper for drilled map (no detail panel)
  // Multi-node pre-fetch: paperId → { paper, status: 'loading'|'done'|'error', results, total, error }
  const [pendingDrillNodes, setPendingDrillNodes] = useState({})
  const pendingDrillRef = useRef({}) // always-current mirror of pendingDrillNodes for async closures

  const citationMapRef = useRef(null)
  const bcTrailRef = useRef(null)  // breadcrumb trail scroll container — keep newest crumb in view

  const [library, setLibrary] = useState([])
  const [collections, setCollections] = useState([])
  const [readingList, setReadingList] = useState([])
  const [recentPapers, setRecentPapers] = useState([])
  const [recentSearches, setRecentSearches] = useState([])

  const inputRef = useRef(null)
  const importInputRef = useRef(null)  // hidden <input type="file"> proxied by the Import button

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

  // Keep the newest breadcrumb crumb in view as the drill trail grows
  useEffect(() => {
    if (mapStack.length > 0 && bcTrailRef.current) {
      bcTrailRef.current.scrollTo({ left: bcTrailRef.current.scrollWidth, behavior: 'smooth' })
    }
  }, [mapStack.length, diveContext])

  const savedIds          = useMemo(() => new Set(library.map(p => p.id)), [library])
  const readingListIds    = useMemo(() => new Set(readingList.map(p => p.id)), [readingList])
  const paperCollectionMap = useMemo(() => {
    const map = new Map()
    library.forEach(p => map.set(p.id, p.collection_ids || []))
    return map
  }, [library])

  const isSaved             = (id) => savedIds.has(id)
  const isInReadingList     = (id) => readingListIds.has(id)
  const savedCollectionIdsFor = (id) => paperCollectionMap.get(id) || []

  function addRecent(paper) {
    setRecentPapers(prev => [paper, ...prev.filter(p => p.id !== paper.id)].slice(0, 12))
  }
  function addRecentSearch(type, paper, qStr) {
    const entry = { type, paperNick: paper ? nicknameShort(paper) : null, query: qStr || null }
    setRecentSearches(prev => [entry, ...prev.slice(0, 19)])
  }

  // ── Search ──────────────────────────────────────────────────────────────────
  async function doSearch(q, filters = searchFilters) {
    const trimmed = q.trim()
    if (!trimmed) return
    setQuery(trimmed)
    setDiveContext(null)
    setMapStack([])
    setMapDrillSeed(null)
    setLoading(true)
    setError(null)
    setSelected(null)
    setActiveSection('search')
    setPendingDrillNodes({})
    pendingDrillRef.current = {}
    addRecentSearch('search', null, trimmed)
    try {
      const data = trimmed.startsWith('10.')
        ? await api.getByDoi(trimmed, 'oa').then(p => ({ results: [p], total: 1 }))
        : await api.search(trimmed, 1, 'oa', filters)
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
    if (query && !diveContext) doSearch(query, newFilters)
  }
  function handleYearClick(year) {
    const f = { ...searchFilters, year_from: year, year_to: year, years: [] }
    setSearchFilters(f)
    if (query && !diveContext) doSearch(query, f)
  }
  function handleJournalClick(journal) {
    const f = { ...searchFilters, journal }
    setSearchFilters(f)
    if (query && !diveContext) doSearch(query, f)
  }
  function handleSubmit(e) {
    e.preventDefault()
    doSearch(inputVal, searchFilters)
  }

  // ── Dive Deeper ─────────────────────────────────────────────────────────────
  async function diveDeeper(paper, type) {
    addRecent(paper)
    addRecentSearch(type, paper)
    setSelected(null)
    setMapDrillSeed(paper)
    setMapStack([])
    setDiveContext({ type, paper })
    setActiveSection('search')
    setLoading(true)
    setError(null)
    try {
      let data
      if (type === 'references') data = await api.getReferences(paper.id)
      else if (type === 'citations') data = await api.getCitations(paper.id)
      else data = await api.getSimilar(paper.id)
      setResults(data.results)
      setTotal(data.total ?? data.results?.length ?? 0)
    } catch (e) {
      setError(e.message)
      setResults([])
    } finally {
      setLoading(false)
    }
  }

  // Author chip clicked in the detail panel — fetch everything else by that author.
  // Mirrors diveDeeper's shape but the "subject" is an author, not a paper, so there's
  // no single node to seed the map with (mapDrillSeed stays null, like a plain search).
  async function diveByAuthor(author) {
    if (!author?.id) return
    addRecentSearch('author', null, author.name)
    setSelected(null)
    setMapDrillSeed(null)
    setMapStack([])
    setDiveContext({ type: 'author', author })
    setActiveSection('search')
    setLoading(true)
    setError(null)
    try {
      const data = await api.getAuthorWorks(author.id)
      setResults(data.results)
      setTotal(data.total ?? data.results?.length ?? 0)
    } catch (e) {
      setError(e.message)
      setResults([])
    } finally {
      setLoading(false)
    }
  }

  // ── Selection ───────────────────────────────────────────────────────────────
  function selectPaper(paper) {
    addRecent(paper)
    setSelected(paper)
  }

  // Execute drill into a specific direction (citations or refs)
  function _executeDrilldown(paper, drillResults, drillTotal, direction) {
    setMapStack(prev => [...prev, {
      results: [...results],
      selected,
      diveContext,
      total,
      mapDrillSeed,
      savedPending: { ...pendingDrillRef.current },
    }])
    addRecent(paper)
    setSelected(null)
    setMapDrillSeed(paper)
    setDiveContext({ type: direction === 'refs' ? 'references' : 'citations', paper })
    setResults(drillResults)
    setTotal(drillTotal)
    setError(null)
    pendingDrillRef.current = {}
    setPendingDrillNodes({})
  }

  // First click on a node: start fetching BOTH directions in parallel (non-blocking).
  // Subsequent canvas clicks on the same node are ignored — user picks direction via tooltip buttons.
  function handleMapDrilldown(paper) {
    const existing = pendingDrillRef.current[paper.id]
    if (existing) return  // already started — ignore canvas clicks, use tooltip buttons

    // New node: start both fetches simultaneously
    const blank = { status: 'loading', results: null, total: 0 }
    pendingDrillRef.current = { ...pendingDrillRef.current, [paper.id]: { paper, citations: { ...blank }, refs: { ...blank } } }
    setPendingDrillNodes({ ...pendingDrillRef.current })

    function update(dir, patch) {
      pendingDrillRef.current = {
        ...pendingDrillRef.current,
        [paper.id]: { ...pendingDrillRef.current[paper.id], [dir]: patch },
      }
      setPendingDrillNodes({ ...pendingDrillRef.current })
    }

    api.getCitations(paper.id)
      .then(d => update('citations', { status: 'done', results: d.results, total: d.total ?? d.results?.length ?? 0 }))
      .catch(e => update('citations', { status: 'error', results: null, total: 0, error: e.message }))

    api.getReferences(paper.id)
      .then(d => update('refs', { status: 'done', results: d.results, total: d.total ?? d.results?.length ?? 0 }))
      .catch(e => update('refs', { status: 'error', results: null, total: 0, error: e.message }))
  }

  // Called from CitationMap tooltip buttons to drill in a specific direction
  function handleDrillSelect(paper, direction) {
    const node = pendingDrillRef.current[paper.id]
    if (!node) return
    const dir = node[direction]
    if (dir?.status !== 'done') return
    _executeDrilldown(paper, dir.results, dir.total, direction)
  }

  // Jump to any depth in the drill history — restores that frame's full state and
  // truncates mapStack to everything before it. Breadcrumb crumbs call this directly
  // so you can hop back several levels in one click instead of stepping back one at a time.
  function jumpToMapStackFrame(index) {
    setMapStack(prev => {
      if (index < 0 || index >= prev.length) return prev
      const frame = prev[index]
      setResults(frame.results)
      setSelected(frame.selected)
      setDiveContext(frame.diveContext)
      setTotal(frame.total)
      setMapDrillSeed(frame.mapDrillSeed ?? null)
      setError(null)
      // Restore pending nodes as they were before that frame's drilldown
      const restored = frame.savedPending ?? {}
      pendingDrillRef.current = restored
      setPendingDrillNodes(restored)
      return prev.slice(0, index)
    })
  }
  function popMapStack() {
    jumpToMapStackFrame(mapStack.length - 1)
  }

  // ── Explore graph ────────────────────────────────────────────────────────────
  function startExplore(seedPaper, similarPapers) {
    const nodes = new Map()
    nodes.set(seedPaper.id, seedPaper)
    const edges = []
    similarPapers.forEach(p => {
      nodes.set(p.id, p)
      edges.push({ from: seedPaper.id, to: p.id })
    })
    setExploreGraph({
      seedId: seedPaper.id,
      nodes, edges,
      expanded: new Set([seedPaper.id]),
      loading: new Set(),
    })
    setView('map')
    setActiveSection('explore')
  }

  async function expandExploreNode(paper) {
    if (!exploreGraph || exploreGraph.expanded.has(paper.id)) return
    setExploreGraph(g => ({ ...g, loading: new Set([...g.loading, paper.id]) }))
    try {
      const data = await api.getSimilar(paper.id)
      setExploreGraph(g => {
        const nodes = new Map(g.nodes)
        const edges = [...g.edges]
        data.results.forEach(p => {
          if (!nodes.has(p.id)) nodes.set(p.id, p)
          if (!edges.some(e => e.from === paper.id && e.to === p.id))
            edges.push({ from: paper.id, to: p.id })
        })
        return { ...g, nodes, edges, expanded: new Set([...g.expanded, paper.id]), loading: new Set([...g.loading].filter(id => id !== paper.id)) }
      })
    } catch {
      setExploreGraph(g => ({ ...g, loading: new Set([...g.loading].filter(id => id !== paper.id)) }))
    }
  }

  // ── Library actions ──────────────────────────────────────────────────────────
  async function toggleSave(paper) {
    if (isSaved(paper.id)) await api.unsavePaper(paper.id)
    else await api.savePaper(paper)
    loadLibrary()
  }
  async function toggleReadingList(paper) {
    if (isInReadingList(paper.id)) {
      await api.removeFromReadingList(paper.id)
    } else {
      if (!isSaved(paper.id)) await api.savePaper(paper)
      await api.addToReadingList(paper.id)
    }
    loadLibrary()
  }
  async function addToCollection(paperId, colId) {
    const paper = results.find(p => p.id === paperId) || recentPapers.find(p => p.id === paperId) || selected
    if (paper && !isSaved(paperId)) await api.savePaper(paper)
    await api.addToCollection(colId, paperId)
    loadLibrary()
  }
  async function removeFromCollection(paperId, colId) {
    await api.removeFromCollection(colId, paperId)
    loadLibrary()
  }

  // ── PDF Library: paper found via DOI ────────────────────────────────────────
  function handlePaperFoundFromPdf(paper) {
    addRecent(paper)
    setSelected(paper)
    setResults([paper])
    setTotal(1)
    setQuery(paper.doi || paper.title || '')
    setActiveSection('search')
    setDiveContext(null)
    setMapStack([])
    setMapDrillSeed(null)
  }

  // ── Section navigation ───────────────────────────────────────────────────────
  async function showSection(section, col = null) {
    setActiveSection(section)
    setActiveCollection(col)
    setSelected(null)
    setDiveContext(null)
    setMapStack([])
    setMapDrillSeed(null)
    if (section === 'pdf-library') {
      // PdfLibrary manages its own data fetching
      setLoading(false)
      return
    }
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

  async function searchFromCollection(col) {
    if (!col) return
    setDiveContext(null)
    setSelected(null)
    setActiveSection('search')
    setLoading(true)
    setError(null)
    try {
      const data = await api.searchFromCollection(col.id)
      setResults(data.results)
      setTotal(data.total)
      setQuery(`Related to: ${col.name}`)
      addRecentSearch('collection', null, col.name)
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  // ── Drill-node loading/done Sets for CitationMap rendering ───────────────────
  const drillLoadingIds = useMemo(() => {
    const s = new Set()
    Object.entries(pendingDrillNodes).forEach(([id, n]) => {
      if (n.citations?.status === 'loading' || n.refs?.status === 'loading') s.add(id)
    })
    return s
  }, [pendingDrillNodes])

  const drillDoneIds = useMemo(() => {
    const s = new Set()
    Object.entries(pendingDrillNodes).forEach(([id, n]) => {
      if (n.citations?.status === 'done' || n.refs?.status === 'done') s.add(id)
    })
    return s
  }, [pendingDrillNodes])

  const drillErrorIds = useMemo(() => {
    const s = new Set()
    Object.entries(pendingDrillNodes).forEach(([id, n]) => {
      const bothErr = n.citations?.status === 'error' && n.refs?.status === 'error'
      const neitherDone = n.citations?.status !== 'done' && n.refs?.status !== 'done'
      const neitherLoading = n.citations?.status !== 'loading' && n.refs?.status !== 'loading'
      if (bothErr || (neitherDone && neitherLoading && (n.citations || n.refs))) s.add(id)
    })
    return s
  }, [pendingDrillNodes])

  // ── Year options derived from current results ─────────────────────────────────
  const yearOptions = useMemo(() => {
    const years = [...new Set(results.map(p => p.year).filter(Boolean))]
    return years.sort((a, b) => b - a)
  }, [results])

  // ── Export current results as BibTeX or RIS ───────────────────────────────────
  function handleExport(format) {
    if (!results.length) return
    let content, filename, mimeType
    if (format === 'bibtex') {
      content = results.map(p => {
        const key = `${(p.authors?.[0] || 'Unknown').split(' ').pop().toLowerCase().replace(/\W/g, '')}${p.year || ''}`
        const authors = (p.authors || []).join(' and ')
        return `@article{${key},\n  title     = {${(p.title || '').replace(/[{}]/g, '')}},\n  author    = {${authors}},\n  year      = {${p.year || ''}},\n  journal   = {${(p.journal || '').replace(/[{}]/g, '')}},\n  doi       = {${p.doi || ''}},\n}`
      }).join('\n\n')
      filename = 'results.bib'
      mimeType = 'application/x-bibtex'
    } else {
      content = results.map(p => {
        const lines = ['TY  - JOUR', `TI  - ${p.title || ''}`, `PY  - ${p.year || ''}`];
        (p.authors || []).forEach(a => lines.push(`AU  - ${a}`))
        if (p.journal) lines.push(`JO  - ${p.journal}`)
        if (p.doi) lines.push(`DO  - ${p.doi}`)
        lines.push('ER  - ')
        return lines.join('\n')
      }).join('\n\n')
      filename = 'results.ris'
      mimeType = 'application/x-research-info-systems'
    }
    const blob = new Blob([content], { type: mimeType })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = filename; a.click()
    URL.revokeObjectURL(url)
  }

  // Full-fidelity export — unlike handleExport's BibTeX/RIS (which only carry the
  // handful of fields those formats define), this dumps every field the app has
  // for each current result: abstract, topics, authorships (with institutions/
  // ORCID), locations, grants, SDGs, per-year citation counts, everything.
  function handleExportJSON() {
    if (!results.length) return
    const content = JSON.stringify(results, null, 2)
    const blob = new Blob([content], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = 'results.json'; a.click()
    URL.revokeObjectURL(url)
  }

  // Counterpart to handleExportJSON — load a previously exported results.json
  // back into `results` so the user can continue browsing/mapping those papers
  // exactly as if they'd just searched for them. Triggered by a hidden
  // <input type="file"> whose click() is proxied by the Import button.
  function handleImportJSONFile(e) {
    const file = e.target.files?.[0]
    e.target.value = ''  // allow re-importing the same filename later
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      let data
      try {
        data = JSON.parse(reader.result)
      } catch {
        setError('Import failed: not valid JSON.')
        return
      }
      if (!Array.isArray(data)) {
        setError('Import failed: expected a JSON array of papers (as produced by Export).')
        return
      }
      const shaped = data.filter(p => p && typeof p === 'object' && typeof p.id !== 'undefined' && typeof p.title === 'string')
      if (!shaped.length) {
        setError('Import failed: no paper-shaped objects found in that file.')
        return
      }
      setError(null)
      setResults(shaped)
      setTotal(shaped.length)
      setActiveSection('search')
      setSelected(null)
    }
    reader.onerror = () => setError('Import failed: could not read that file.')
    reader.readAsText(file)
  }

  // ── Computed ─────────────────────────────────────────────────────────────────
  const showHome    = activeSection === 'home'
  const showExplore = activeSection === 'explore' && !!exploreGraph
  // Map mode: map or split view, not on home page
  const isMapMode   = (view === 'map' || view === 'split' || showExplore) && !showHome
  // In drill-down mode use mapDrillSeed as the seed node (keeps canvas full-width, detail panel closed)
  const effectiveSeed = mapDrillSeed || selected
  // Dedupe: `results` can already contain the seed paper itself (e.g. a single-paper
  // DOI search or a PDF-library lookup) — without this, the rank-based x-layout spreads
  // the two identical-id nodes to opposite screen edges, hiding them under the floating
  // sidebar/detail-panel overlays and leaving the map looking empty.
  // Memoized: CitationMap resets its camera (pan/zoom) and replays the node entrance
  // animation whenever its `nodes` prop gets a *new array reference* — without this,
  // every re-render (e.g. clicking a node, which updates pendingDrillNodes/selected)
  // rebuilt this array from scratch and made the whole map look like it "reloaded".
  const mapNodes = useMemo(() => (
    effectiveSeed
      ? [effectiveSeed, ...results.filter(p => p.id !== effectiveSeed.id)]
      : results
  ), [effectiveSeed, results])

  // ── Shared: sidebar component ────────────────────────────────────────────────
  const sidebarEl = (
    <Sidebar
      collections={collections}
      library={library}
      readingList={readingList}
      recentPapers={recentPapers}
      activeSection={activeSection}
      activeCollection={activeCollection}
      onSection={showSection}
      onCreateCollection={async (name, color) => { await api.createCollection(name, color); loadLibrary() }}
    />
  )

  // ── Shared: paper detail component ───────────────────────────────────────────
  const detailEl = selected ? (
    <PaperDetail
      paper={selected}
      isSaved={isSaved(selected.id)}
      isInReadingList={isInReadingList(selected.id)}
      collections={collections}
      savedCollectionIds={savedCollectionIdsFor(selected.id)}
      onSave={toggleSave}
      onClose={() => setSelected(null)}
      onToggleReadingList={toggleReadingList}
      onAddToCollection={addToCollection}
      onRemoveFromCollection={removeFromCollection}
      onDiveDeeper={diveDeeper}
      onExplore={startExplore}
      onAuthorClick={diveByAuthor}
    />
  ) : null

  // Describe one drill-history frame (or the live current state) for a breadcrumb crumb.
  // The count badge's colour carries the meaning that used to be spelled out as text
  // ("References of" / "Citations of") — blue = references, orange = citations, purple
  // = the plain search root, violet = similar-to (no dedicated colour requested for it).
  function crumbInfo(frame) {
    if (frame.diveContext?.type === 'author') {
      return { title: frame.diveContext.author?.name, count: frame.total, badgeColor: 'green' }
    }
    if (frame.diveContext) {
      const badgeColor = frame.diveContext.type === 'references' ? 'blue'
                        : frame.diveContext.type === 'citations'  ? 'orange' : 'violet'
      return { title: nicknameShort(frame.diveContext.paper), count: frame.total, badgeColor }
    }
    if (frame.mapDrillSeed) return { title: nicknameShort(frame.mapDrillSeed), count: frame.total, badgeColor: 'violet' }
    return { title: query || null, count: frame.total, badgeColor: 'purple' }
  }

  // ── Shared: toolbar content ───────────────────────────────────────────────────
  const toolbarContent = (
    <div className="content-toolbar">
      <div className="content-toolbar-left">
        {mapStack.length > 0 ? (
          // Scrollable, clickable drill-history trail — jump straight to any earlier
          // level instead of stepping back one click at a time.
          <div className="bc-trail" ref={bcTrailRef}>
            {[...mapStack, { diveContext, mapDrillSeed, total }].map((frame, i, arr) => {
              const isCurrent = i === arr.length - 1
              const { title, count, badgeColor } = crumbInfo(frame)
              return (
                <span className="bc-crumb-wrap" key={i}>
                  {i > 0 && <span className="bc-chevron">›</span>}
                  <button
                    className={`bc-crumb ${isCurrent ? 'bc-crumb-current' : ''}`}
                    disabled={isCurrent}
                    onClick={() => jumpToMapStackFrame(i)}
                  >
                    {count != null && <span className={`bc-crumb-badge bc-badge-${badgeColor}`}>{count.toLocaleString()}</span>}
                    {title && <span className="bc-crumb-title">{title}</span>}
                  </button>
                </span>
              )
            })}
          </div>
        ) : showExplore ? (
          <>
            <span className="breadcrumb-row">
              <span className="bc-badge">{exploreGraph.nodes.size}</span>
              <span className="bc-of">papers · explore</span>
              <span className="bc-query">
                {[...exploreGraph.nodes.values()].find(p => p.id === exploreGraph.seedId)?.title?.slice(0, 50)}…
              </span>
            </span>
            <button
              className="bc-back-btn"
              onClick={() => { setExploreGraph(null); setActiveSection('search'); setView('verbose'); setMapStack([]); setMapDrillSeed(null) }}
            >← Back</button>
          </>
        ) : (
          <>
            <span className="breadcrumb-row">
              <span className="bc-badge">{total.toLocaleString()}</span>
              <span className="bc-of">
                {diveContext
                  ? (diveContext.type === 'references' ? 'references of' :
                     diveContext.type === 'citations'  ? 'citations of' :
                     diveContext.type === 'author'     ? 'papers by' : 'similar to')
                  : (activeSection === 'search'       ? 'results for' :
                     activeSection === 'library'      ? 'all articles' :
                     activeSection === 'reading-list' ? 'reading list' :
                     activeSection === 'recent'       ? 'recently found' : 'in')}
              </span>
              {diveContext ? (
                <span className="bc-paper-pill">
                  {diveContext.type === 'author' ? diveContext.author?.name : nicknameShort(diveContext.paper)}
                </span>
              ) : query && activeSection === 'search' ? (
                <span className="bc-query">{query}</span>
              ) : activeSection === 'collection' && activeCollection ? (
                <span className="bc-query">{activeCollection.name}</span>
              ) : null}
            </span>
            {diveContext && (
              <button
                className="bc-back-btn"
                onClick={() => {
                  setDiveContext(null)
                  setMapDrillSeed(null)
                  if (query) doSearch(query)
                  else { setResults([]); setActiveSection('home') }
                }}
              >← Back</button>
            )}
          </>
        )}
      </div>

      {activeSection === 'collection' && activeCollection && (
        <button
          className="pill pill-filled"
          style={{ fontSize: 12, padding: '4px 14px', flexShrink: 0 }}
          onClick={() => searchFromCollection(activeCollection)}
        >Search from Collection</button>
      )}

      <ViewToggle view={view} onChange={setView} />
    </div>
  )

  // ── Map/split mode: full-bleed map with overlay cards ────────────────────────
  if (isMapMode) {
    const exploreNodes = showExplore ? [...exploreGraph.nodes.values()] : mapNodes
    const exploreSeed  = showExplore ? exploreGraph.seedId : effectiveSeed?.id

    return (
      <div className="app">
        <header className="topbar">
          <button className="sidebar-toggle icon-btn" onClick={() => setSidebarOpen(v => !v)} title="Toggle sidebar">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/>
            </svg>
          </button>
          <button className="topbar-brand" onClick={() => { setActiveSection('home'); setSelected(null); setView('verbose') }}>
            <RabbitLogo />
            <span className="brand-name">ResearchHabbit</span>
          </button>
          <form className="topbar-search" onSubmit={handleSubmit}>
            <span className="topbar-search-icon"><SearchIcon /></span>
            <input ref={inputRef} className="topbar-search-input" value={inputVal}
              onChange={e => setInputVal(e.target.value)} placeholder="Title, authors, or keywords…" />
          </form>
          <nav className="topbar-nav">
            <button className={`nav-link ${activeSection === 'search' || activeSection === 'home' ? 'nav-active' : ''}`}
              onClick={() => { setActiveSection(results.length ? 'search' : 'home'); setSelected(null) }}>Search</button>
            <button className={`nav-link nav-pill ${activeSection === 'library' ? 'nav-active-pill' : ''}`}
              onClick={() => showSection('library')}>Library</button>
          </nav>
          <div className="topbar-right">
            <button className="pill pill-green" style={{ fontSize: 12, padding: '4px 12px' }}>Upgrade</button>
            <button
              className="project-btn"
              onClick={handleExportJSON}
              disabled={!results.length}
              title={results.length ? `Export all ${results.length} results as JSON` : 'No results to export'}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                <polyline points="7 10 12 15 17 10"/>
                <line x1="12" y1="15" x2="12" y2="3"/>
              </svg>
              Export
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept="application/json"
              style={{ display: 'none' }}
              onChange={handleImportJSONFile}
            />
            <button
              className="project-btn"
              onClick={() => importInputRef.current?.click()}
              title="Import a results JSON file previously produced by Export"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                <polyline points="7 8 12 3 17 8"/>
                <line x1="12" y1="3" x2="12" y2="15"/>
              </svg>
              Import
            </button>
            <div className="avatar">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
                <circle cx="12" cy="7" r="4"/>
              </svg>
            </div>
          </div>
        </header>

        {/* Toolbar strip above the map */}
        {toolbarContent}
        {error && <div className="error-msg">{error}</div>}

        {/* Full-bleed map workspace */}
        <div className="map-workspace">
          <CitationMap
            ref={citationMapRef}
            nodes={exploreNodes}
            seedId={exploreSeed}
            exploreEdges={showExplore ? exploreGraph.edges : undefined}
            expandedIds={showExplore ? exploreGraph.expanded : undefined}
            loadingIds={showExplore ? exploreGraph.loading : undefined}
            onExpand={showExplore ? expandExploreNode : undefined}
            onSelect={showExplore ? p => { addRecent(p); setSelected(p) } : handleMapDrilldown}
            drillLoadingIds={showExplore ? undefined : drillLoadingIds}
            drillDoneIds={showExplore ? undefined : drillDoneIds}
            drillErrorIds={showExplore ? undefined : drillErrorIds}
            pendingDrillNodes={showExplore ? undefined : pendingDrillNodes}
            onDrillSelect={showExplore ? undefined : handleDrillSelect}
            externalHoverId={hoveredPaperId}
          />

          {/* Sidebar overlay */}
          {sidebarOpen && (
            <div className="map-overlay map-overlay-sidebar">
              {sidebarEl}
            </div>
          )}

          {/* List overlay — only in split mode (not pure map, not explore) */}
          {view === 'split' && !showExplore && (
            <div className={`map-overlay map-overlay-list ${sidebarOpen ? '' : 'map-overlay-nosidebar'}`}>
              <PaperList
                papers={results}
                loading={loading}
                view="compact"
                savedIds={[...savedIds]}
                selectedId={selected?.id}
                onSelect={selectPaper}
                onSave={toggleSave}
                onYearClick={activeSection === 'search' && !diveContext ? handleYearClick : null}
                onJournalClick={activeSection === 'search' && !diveContext ? handleJournalClick : null}
                onHoverChange={setHoveredPaperId}
              />
            </div>
          )}

          {/* Detail overlay */}
          {selected && (
            <div className="map-overlay map-overlay-detail">
              {detailEl}
            </div>
          )}
        </div>
      </div>
    )
  }

  // ── List / home mode: normal flex layout ─────────────────────────────────────
  return (
    <div className="app">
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
          <input ref={inputRef} className="topbar-search-input" value={inputVal}
            onChange={e => setInputVal(e.target.value)} placeholder="Title, authors, or keywords…" />
        </form>
        <nav className="topbar-nav">
          <button className={`nav-link ${activeSection === 'search' || activeSection === 'home' ? 'nav-active' : ''}`}
            onClick={() => { setActiveSection(results.length ? 'search' : 'home'); setSelected(null) }}>Search</button>
          <button className={`nav-link nav-pill ${activeSection === 'library' ? 'nav-active-pill' : ''}`}
            onClick={() => showSection('library')}>Library</button>
        </nav>
        <div className="topbar-right">
          <button className="pill pill-green" style={{ fontSize: 12, padding: '4px 12px' }}>Upgrade</button>
          <button
            className="project-btn"
            onClick={handleExportJSON}
            disabled={!results.length}
            title={results.length ? `Export all ${results.length} results as JSON` : 'No results to export'}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
              <polyline points="7 10 12 15 17 10"/>
              <line x1="12" y1="15" x2="12" y2="3"/>
            </svg>
            Export
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept="application/json"
            style={{ display: 'none' }}
            onChange={handleImportJSONFile}
          />
          <button
            className="project-btn"
            onClick={() => importInputRef.current?.click()}
            title="Import a results JSON file previously produced by Export"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
              <polyline points="7 8 12 3 17 8"/>
              <line x1="12" y1="3" x2="12" y2="15"/>
            </svg>
            Import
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
        <div className={`sidebar-wrapper ${sidebarOpen ? '' : 'sidebar-collapsed'}`}>
          {sidebarEl}
        </div>

        {activeSection === 'pdf-library' ? (
          <div className="content" style={{ overflow: 'hidden' }}>
            <PdfLibrary onPaperFound={handlePaperFoundFromPdf} />
          </div>
        ) : showHome ? (
          <div className="home-hero">
            <div className="hero-banner">
              <div className="hero-text">
                <h1>Follow your curiosity</h1>
                <p>Discover, organize, and map academic papers — powered by OpenAlex</p>
                <form className="hero-search-form" onSubmit={handleSubmit}>
                  <span className="hero-search-icon"><SearchIcon /></span>
                  <input className="hero-search-input" value={inputVal}
                    onChange={e => setInputVal(e.target.value)}
                    placeholder="Title, authors, keywords, or DOI…" autoFocus />
                  <button className="pill pill-filled" type="submit">Search</button>
                </form>
                <div className="hero-year-row">
                  <span className="hero-year-label">Year</span>
                  {[
                    { label: 'Any',      from: null, to: null },
                    { label: 'Last 5 yr',  from: new Date().getFullYear() - 5,  to: new Date().getFullYear() },
                    { label: 'Last 10 yr', from: new Date().getFullYear() - 10, to: new Date().getFullYear() },
                    { label: 'Last 20 yr', from: new Date().getFullYear() - 20, to: new Date().getFullYear() },
                    { label: '2000s', from: 2000, to: 2009 },
                    { label: '1990s', from: 1990, to: 1999 },
                  ].map(p => {
                    const isActive = searchFilters.year_from === p.from && searchFilters.year_to === p.to && !(searchFilters.years?.length)
                    return (
                      <button key={p.label} type="button"
                        className={`hero-year-pill ${isActive ? 'hero-year-pill-active' : ''}`}
                        onClick={() => setSearchFilters(f => ({ ...f, year_from: p.from, year_to: p.to, years: [] }))}
                      >{p.label}</button>
                    )
                  })}
                </div>
                <p className="hero-note">250M+ papers · No account needed · Fully free via OpenAlex</p>
              </div>
            </div>

            {recentSearches.length > 0 && (
              <div className="home-recent">
                <div className="home-section-header">Recent Searches</div>
                <div className="home-searches-list">
                  {recentSearches.slice(0, 8).map((s, i) => (
                    <button key={i} className="home-search-item"
                      onClick={() => { if (s.type === 'search' && s.query) { setInputVal(s.query); doSearch(s.query) } }}
                    >
                      <span className="home-search-type-pill">
                        {s.type === 'references' ? '→ Refs' : s.type === 'citations' ? '← Cites' :
                         s.type === 'similar' ? '★ Similar' : s.type === 'collection' ? '📁' : '⌕'}
                      </span>
                      <span className="home-search-label">
                        {s.type === 'search' ? s.query : `${s.type} of ${s.paperNick || s.query}`}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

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
            {toolbarContent}
            {activeSection === 'search' && !diveContext && (
              <FilterBar
                filters={searchFilters}
                onChange={handleFilterChange}
                yearOptions={yearOptions}
                resultCount={results.length}
                onExport={handleExport}
              />
            )}
            {error && <div className="error-msg">{error}</div>}
            <PaperList
              papers={results}
              loading={loading}
              view={view}
              savedIds={[...savedIds]}
              selectedId={selected?.id}
              onSelect={selectPaper}
              onSave={toggleSave}
              onYearClick={activeSection === 'search' && !diveContext ? handleYearClick : null}
              onJournalClick={activeSection === 'search' && !diveContext ? handleJournalClick : null}
            />
          </div>
        )}

        {!selected && activeSection === 'search' && results.length > 0 && !diveContext && (
          <ActiveFilters filters={searchFilters} total={total} query={query} onChange={handleFilterChange} />
        )}
        {selected && detailEl}
      </div>
    </div>
  )
}
