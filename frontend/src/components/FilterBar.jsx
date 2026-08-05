import { useState } from 'react'
import './FilterBar.css'

const THIS_YEAR = new Date().getFullYear()
const PRESETS = [
  { label: 'Any year', from: null, to: null },
  { label: 'Last 5 yr', from: THIS_YEAR - 5, to: THIS_YEAR },
  { label: 'Last 10 yr', from: THIS_YEAR - 10, to: THIS_YEAR },
  { label: 'Last 20 yr', from: THIS_YEAR - 20, to: THIS_YEAR },
  { label: '2000s', from: 2000, to: 2009 },
  { label: '1990s', from: 1990, to: 1999 },
]

export default function FilterBar({ filters, onChange, yearOptions = [], resultCount = 0, onExport }) {
  const [open, setOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [fromVal, setFromVal] = useState(filters.year_from || '')
  const [toVal, setToVal]     = useState(filters.year_to   || '')

  const selectedYears = filters.years || []
  const activePreset  = selectedYears.length === 0
    ? PRESETS.find(p => p.from === filters.year_from && p.to === filters.year_to)
    : null
  const hasFilter = filters.year_from || filters.year_to || selectedYears.length > 0

  function applyCustom(e) {
    e.preventDefault()
    const from = fromVal ? parseInt(fromVal) : null
    const to   = toVal   ? parseInt(toVal)   : null
    onChange({ ...filters, year_from: from, year_to: to, years: [] })
    setOpen(false)
  }

  function applyPreset(p) {
    setFromVal(p.from || '')
    setToVal(p.to || '')
    onChange({ ...filters, year_from: p.from, year_to: p.to, years: [] })
    setOpen(false)
  }

  function toggleYear(yr) {
    const next = selectedYears.includes(yr)
      ? selectedYears.filter(y => y !== yr)
      : [...selectedYears, yr]
    // selecting specific years clears the range preset
    onChange({ ...filters, years: next, year_from: null, year_to: null })
    setFromVal(''); setToVal('')
    setOpen(false)
  }

  function clearYears() {
    setFromVal(''); setToVal('')
    onChange({ ...filters, year_from: null, year_to: null, years: [] })
  }

  return (
    <div className="filter-bar">
      {/* Sort */}
      <div className="filter-group">
        <span className="filter-label">Sort</span>
        <select
          className="filter-select"
          value={filters.sort || 'relevance'}
          onChange={e => onChange({ ...filters, sort: e.target.value })}
        >
          <option value="relevance">Relevance</option>
          <option value="cited">Most cited</option>
          <option value="recent">Most recent</option>
          <option value="oldest">Oldest first</option>
        </select>
      </div>

      {/* Year range presets */}
      <div className="filter-group">
        <span className="filter-label">Year</span>
        <div className="filter-pills">
          {PRESETS.map(p => (
            <button
              key={p.label}
              className={`filter-pill ${activePreset === p ? 'filter-pill-active' : ''}`}
              onClick={() => applyPreset(p)}
            >{p.label}</button>
          ))}
          <button
            className={`filter-pill ${open ? 'filter-pill-active' : ''}`}
            onClick={() => setOpen(v => !v)}
          >Custom…</button>
        </div>

        {open && (
          <form className="year-custom" onSubmit={applyCustom}>
            <input
              className="year-input"
              type="number"
              placeholder="From"
              min="1800" max={THIS_YEAR}
              value={fromVal}
              onChange={e => setFromVal(e.target.value)}
            />
            <span className="year-dash">–</span>
            <input
              className="year-input"
              type="number"
              placeholder="To"
              min="1800" max={THIS_YEAR}
              value={toVal}
              onChange={e => setToVal(e.target.value)}
            />
            <button className="pill pill-filled" type="submit" style={{ fontSize: 12, padding: '4px 12px' }}>
              Apply
            </button>
          </form>
        )}
      </div>

      {/* Individual year multi-select chips — only when we have data-driven options */}
      {yearOptions.length > 0 && (
        <div className="filter-group">
          <span className="filter-label">Pick years</span>
          <div className="filter-pills">
            {yearOptions.map(yr => (
              <button
                key={yr}
                className={`filter-pill filter-pill-yr ${selectedYears.includes(yr) ? 'filter-pill-active' : ''}`}
                onClick={() => toggleYear(yr)}
                title={selectedYears.includes(yr) ? `Remove ${yr}` : `Add ${yr}`}
              >{yr}</button>
            ))}
          </div>
          {selectedYears.length > 0 && (
            <div className="filter-years-summary">
              {selectedYears.sort().join(', ')} selected
            </div>
          )}
        </div>
      )}

      <div className="filter-bar-right">
        {hasFilter && (
          <button className="filter-clear" onClick={clearYears}>
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M18 6 6 18M6 6l12 12"/>
            </svg>
            Clear
          </button>
        )}

        {onExport && resultCount > 0 && (
          <div className="export-wrap">
            <button
              className={`filter-pill export-btn ${exportOpen ? 'filter-pill-active' : ''}`}
              onClick={() => setExportOpen(v => !v)}
            >
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                <polyline points="7 10 12 15 17 10"/>
                <line x1="12" y1="15" x2="12" y2="3"/>
              </svg>
              Export {resultCount > 0 ? `(${resultCount})` : ''}
            </button>
            {exportOpen && (
              <div className="export-menu">
                <button onClick={() => { onExport('bibtex'); setExportOpen(false) }}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                    <polyline points="14 2 14 8 20 8"/>
                  </svg>
                  BibTeX (.bib)
                </button>
                <button onClick={() => { onExport('ris'); setExportOpen(false) }}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                    <polyline points="14 2 14 8 20 8"/>
                  </svg>
                  RIS / Zotero (.ris)
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
