import './PaperDetail.css'

const TABS = [
  { key: 'references', label: '→ References' },
  { key: 'citations',  label: '← Citations' },
  { key: 'similar',   label: '⟷ Similar' },
]

export default function PaperDetail({ paper, tab, detailResults, detailLoading, detailTotal, isSaved, onTabChange, onDrillDown, onSave, onClose }) {
  const doi = paper.doi ? `https://doi.org/${paper.doi}` : null
  const oaUrl = paper.open_access_url

  return (
    <aside className="detail-panel">
      <div className="detail-header">
        <div className="detail-tabs">
          {TABS.map(t => (
            <button
              key={t.key}
              className={`detail-tab ${tab === t.key ? 'active' : ''}`}
              onClick={() => onTabChange(t.key)}
            >{t.label}</button>
          ))}
        </div>
        <button className="icon-btn" onClick={onClose} title="Close">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M18 6 6 18M6 6l12 12"/>
          </svg>
        </button>
      </div>

      <div className="detail-paper-card">
        <div className="detail-paper-title">{paper.title}</div>
        <div className="detail-paper-meta">
          <span>{paper.authors.slice(0,3).join(', ')}{paper.authors.length > 3 ? ` +${paper.authors.length - 3}` : ''}</span>
          {paper.year && <span>· {paper.year}</span>}
          {paper.journal && <span>· <em>{paper.journal}</em></span>}
        </div>
        <div className="detail-paper-actions">
          <button
            className={`btn ${isSaved ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => onSave(paper)}
          >
            {isSaved ? '✓ Saved' : '+ Save'}
          </button>
          {doi && (
            <a href={doi} target="_blank" rel="noreferrer" className="btn btn-ghost">DOI ↗</a>
          )}
          {oaUrl && (
            <a href={oaUrl} target="_blank" rel="noreferrer" className="btn btn-ghost" style={{ color: 'var(--green)' }}>Open Access ↗</a>
          )}
        </div>

        {paper.doi && (
          <div className="detail-doi">{paper.doi}</div>
        )}

        {paper.abstract && (
          <div className="detail-section">
            <div className="detail-section-label">Abstract</div>
            <div className="detail-abstract">{paper.abstract}</div>
          </div>
        )}

        {paper.concepts?.length > 0 && (
          <div className="detail-concepts">
            {paper.concepts.map(c => (
              <span key={c} className="tag">{c}</span>
            ))}
          </div>
        )}
      </div>

      <div className="detail-results-header">
        <span className="detail-results-count">
          {tab === 'references' ? '→' : tab === 'citations' ? '←' : '⟷'} {detailTotal} {tab}
        </span>
      </div>

      <div className="detail-results">
        {detailLoading ? (
          <div className="detail-loading">
            <div className="spinner" />
          </div>
        ) : detailResults.length === 0 ? (
          <div className="detail-empty">No {tab} found</div>
        ) : (
          detailResults.map(p => (
            <div key={p.id} className="detail-result-item" onClick={() => onDrillDown(p, 'references')}>
              <div className="detail-result-meta">
                <span className="author-year">{p.authors[0] || 'Unknown'}{p.authors.length > 1 ? ` +${p.authors.length - 1}` : ''}, {p.year || '?'}</span>
                {p.citation_count > 0 && <span className="cite-count">{p.citation_count.toLocaleString()}</span>}
              </div>
              <div className="detail-result-title">{p.title}</div>
              {p.journal && <div className="detail-result-journal">{p.journal}</div>}
            </div>
          ))
        )}
      </div>
    </aside>
  )
}
