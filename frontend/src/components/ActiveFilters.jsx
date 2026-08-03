import './ActiveFilters.css'

const SORT_OPTIONS = [
  { value: 'relevance', label: 'Relevance' },
  { value: 'cited',     label: 'Most cited' },
  { value: 'recent',   label: 'Newest first' },
  { value: 'oldest',   label: 'Oldest first' },
]

function XIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
      <path d="M18 6 6 18M6 6l12 12"/>
    </svg>
  )
}

export default function ActiveFilters({ filters, total, query, onChange }) {
  const hasYear    = filters.year_from || filters.year_to
  const hasYears   = (filters.years || []).length > 0
  const hasJournal = filters.journal
  const hasAny     = hasYear || hasYears || hasJournal

  function clear(key) {
    if (key === 'year')    onChange({ ...filters, year_from: null, year_to: null })
    if (key === 'years')   onChange({ ...filters, years: [] })
    if (key === 'journal') onChange({ ...filters, journal: null })
  }

  function clearAll() {
    onChange({ ...filters, year_from: null, year_to: null, years: [], journal: null, sort: 'relevance' })
  }

  return (
    <aside className="active-filters-panel">
      <div className="af-section">
        <div className="af-heading">Sort by</div>
        <div className="af-sort-list">
          {SORT_OPTIONS.map(opt => (
            <button
              key={opt.value}
              className={`af-sort-btn ${(filters.sort || 'relevance') === opt.value ? 'af-sort-active' : ''}`}
              onClick={() => onChange({ ...filters, sort: opt.value })}
            >
              <span className="af-radio" />
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {hasAny && (
        <div className="af-section">
          <div className="af-heading-row">
            <span className="af-heading">Active filters</span>
            <button className="af-clear-all" onClick={clearAll}>Clear all</button>
          </div>

          {hasYear && (
            <div className="af-chip">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/>
                <line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>
              </svg>
              <span>
                {filters.year_from && filters.year_to
                  ? `${filters.year_from} – ${filters.year_to}`
                  : filters.year_from ? `From ${filters.year_from}`
                  : `Up to ${filters.year_to}`}
              </span>
              <button className="af-chip-x" onClick={() => clear('year')}><XIcon /></button>
            </div>
          )}

          {hasYears && (
            <div className="af-chip">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/>
                <line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>
              </svg>
              <span className="af-chip-label">{[...(filters.years || [])].sort().join(', ')}</span>
              <button className="af-chip-x" onClick={() => clear('years')}><XIcon /></button>
            </div>
          )}

          {hasJournal && (
            <div className="af-chip">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>
              </svg>
              <span className="af-chip-label">{filters.journal}</span>
              <button className="af-chip-x" onClick={() => clear('journal')}><XIcon /></button>
            </div>
          )}
        </div>
      )}

      {total > 0 && query && (
        <div className="af-section af-stats">
          <div className="af-heading">Results</div>
          <div className="af-stat-num">{total.toLocaleString()}</div>
          <div className="af-stat-label">papers for "{query}"</div>
        </div>
      )}

      <div className="af-hint">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="10"/><path d="M12 16v-4m0-4h.01"/>
        </svg>
        Click a <strong>year</strong> or <strong>journal</strong> on any card to filter instantly
      </div>
    </aside>
  )
}
