import './PaperDetail.css'

function nickname(paper) {
  const lastName = (paper.authors[0] || 'Unknown').split(' ').pop()
  const more = paper.authors.length > 1 ? ' et al.' : ''
  return `${lastName}${more}, ${paper.year || '?'}`
}

const TABS = [
  { key: 'references', label: '→ References' },
  { key: 'citations',  label: '← Citations' },
  { key: 'similar',   label: 'Similar' },
]

export default function PaperDetail({ paper, tab, detailResults, detailLoading, detailTotal, isSaved, onTabChange, onDrillDown, onSave, onClose, onExplore }) {
  const doi = paper.doi ? `https://doi.org/${paper.doi}` : null
  const oaUrl = paper.open_access_url

  return (
    <aside className="detail-panel">
      {/* ── Tab header ── */}
      <div className="detail-header">
        <div className="detail-tabs">
          {TABS.map(t => (
            <button
              key={t.key}
              className={`detail-tab ${tab === t.key ? 'detail-tab-active' : ''}`}
              onClick={() => onTabChange(t.key)}
            >
              {t.label}
              {t.key === tab && detailTotal > 0 && (
                <span className="detail-tab-count">{detailTotal}</span>
              )}
            </button>
          ))}
        </div>
        {tab === 'similar' && onExplore && (
          <button
            className="pill pill-filled"
            style={{ fontSize: 11, padding: '3px 10px', marginRight: 4 }}
            onClick={() => onExplore(paper, detailResults)}
            title="Open interactive exploration map"
          >Explore Map</button>
        )}
        <button className="icon-btn" onClick={onClose} title="Close">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <path d="M18 6 6 18M6 6l12 12"/>
          </svg>
        </button>
      </div>

      {/* ── Seed paper card ── */}
      <div className="detail-seed">
        <div className="detail-seed-nick">{nickname(paper)}</div>
        <div className="detail-seed-title">{paper.title}</div>
        {paper.journal && (
          <div className="detail-seed-journal">{paper.journal}</div>
        )}
        {paper.abstract && (
          <details className="detail-abstract-toggle">
            <summary>Abstract</summary>
            <p className="detail-abstract-text">{paper.abstract}</p>
          </details>
        )}
        {paper.concepts?.length > 0 && (
          <div className="detail-concepts">
            {paper.concepts.map(c => <span key={c} className="tag">{c}</span>)}
          </div>
        )}
        <div className="detail-seed-actions">
          <button
            className={`pill ${isSaved ? 'pill-filled' : 'pill-outline'}`}
            style={{ fontSize: 12, padding: '4px 14px' }}
            onClick={() => onSave(paper)}
          >
            {isSaved ? '✓ Saved' : '+ Save'}
          </button>
          {doi && (
            <a href={doi} target="_blank" rel="noreferrer"
              className="pill pill-outline" style={{ fontSize: 12, padding: '4px 14px' }}>
              DOI ↗
            </a>
          )}
          {oaUrl && (
            <a href={oaUrl} target="_blank" rel="noreferrer"
              className="pill pill-outline" style={{ fontSize: 12, padding: '4px 14px', color: 'var(--green)' }}>
              Open Access ↗
            </a>
          )}
        </div>
      </div>

      {/* ── Result list ── */}
      <div className="detail-results">
        {detailLoading ? (
          <div className="detail-loading"><div className="spinner" /></div>
        ) : detailResults.length === 0 ? (
          <div className="detail-empty">No {tab} found</div>
        ) : (
          detailResults.map(p => (
            <div key={p.id} className="detail-item" onClick={() => onDrillDown(p)}>
              <div className="detail-item-nick">{nickname(p)}</div>
              <div className="detail-item-title">{p.title}</div>
              {p.journal && <div className="detail-item-journal">{p.journal}</div>}
              <div className="detail-item-foot">
                {p.citation_count > 0 && (
                  <span className="cite-count-sm">{p.citation_count.toLocaleString()} citations</span>
                )}
                {p.open_access_url && <span className="oa-badge-sm">OA</span>}
              </div>
            </div>
          ))
        )}
      </div>
    </aside>
  )
}
