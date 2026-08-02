import './PaperList.css'

function AuthorYear({ paper }) {
  const first = paper.authors[0] || 'Unknown'
  const more = paper.authors.length > 1 ? ` +${paper.authors.length - 1}` : ''
  return <span className="author-year">{first}{more}, {paper.year || '?'}</span>
}

function SaveBtn({ saved, onClick }) {
  return (
    <button
      className={`save-btn ${saved ? 'saved' : ''}`}
      onClick={e => { e.stopPropagation(); onClick() }}
      title={saved ? 'Unsave' : 'Save to library'}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill={saved ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2">
        <circle cx="12" cy="12" r="10"/>
        {saved && <path d="M8 12l3 3 5-5" stroke="white" strokeWidth="2.5" fill="none"/>}
      </svg>
    </button>
  )
}

function PaperItemCompact({ paper, selected, saved, onSelect, onSave }) {
  return (
    <div className={`paper-item compact ${selected ? 'selected' : ''}`} onClick={() => onSelect(paper)}>
      <div className="paper-compact-main">
        <AuthorYear paper={paper} />
        <span className="paper-title-compact">{paper.title}</span>
      </div>
      <SaveBtn saved={saved} onClick={() => onSave(paper)} />
    </div>
  )
}

function PaperItemVerbose({ paper, selected, saved, onSelect, onSave }) {
  return (
    <div className={`paper-item verbose ${selected ? 'selected' : ''}`} onClick={() => onSelect(paper)}>
      <div className="paper-meta">
        <AuthorYear paper={paper} />
        {paper.citation_count > 0 && (
          <span className="cite-count">{paper.citation_count.toLocaleString()} citations</span>
        )}
      </div>
      <div className="paper-title">{paper.title}</div>
      {paper.journal && <div className="paper-journal">{paper.journal}</div>}
      {paper.abstract && (
        <div className="paper-abstract">{paper.abstract.slice(0, 200)}…</div>
      )}
      <SaveBtn saved={saved} onClick={() => onSave(paper)} />
    </div>
  )
}

export default function PaperList({ papers, loading, view, savedIds, selectedId, onSelect, onSave }) {
  if (loading) return (
    <div className="paper-list-empty">
      <div className="spinner" />
      <span>Loading…</span>
    </div>
  )

  if (!papers.length) return (
    <div className="paper-list-empty">
      <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" opacity="0.3">
        <circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>
      </svg>
      <span>Search for papers above, or browse your library</span>
    </div>
  )

  return (
    <div className="paper-list">
      {papers.map(paper => (
        view === 'compact'
          ? <PaperItemCompact
              key={paper.id}
              paper={paper}
              selected={paper.id === selectedId}
              saved={savedIds.includes(paper.id)}
              onSelect={onSelect}
              onSave={onSave}
            />
          : <PaperItemVerbose
              key={paper.id}
              paper={paper}
              selected={paper.id === selectedId}
              saved={savedIds.includes(paper.id)}
              onSelect={onSelect}
              onSave={onSave}
            />
      ))}
    </div>
  )
}
