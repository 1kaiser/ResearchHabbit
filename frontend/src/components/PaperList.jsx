import './PaperList.css'

function nickname(paper) {
  const lastName = (paper.authors[0] || 'Unknown').split(' ').pop()
  const more = paper.authors.length > 1 ? ' et al.' : ''
  return `${lastName}${more}`
}

function CircleBtn({ saved, onClick }) {
  return (
    <button
      className={`circle-btn ${saved ? 'circle-btn-saved' : ''}`}
      onClick={e => { e.stopPropagation(); onClick() }}
      title={saved ? 'Remove from library' : 'Save to library'}
    >
      {saved ? (
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3">
          <path d="M20 6 9 17l-5-5"/>
        </svg>
      ) : null}
    </button>
  )
}

function OABadge() {
  return <span className="oa-badge">OA</span>
}

function PaperItemVerbose({ paper, selected, saved, onSelect, onSave, onYearClick, onJournalClick, onHoverChange }) {
  return (
    <div
      className={`paper-card ${selected ? 'paper-card-selected' : ''}`}
      onClick={() => onSelect(paper)}
      onMouseEnter={() => onHoverChange?.(paper.id)}
      onMouseLeave={() => onHoverChange?.(null)}
    >
      <div className="paper-card-body">
        <div className="paper-nick-row">
          <span className="paper-nick">{nickname(paper)},&nbsp;</span>
          {paper.year && onYearClick && (
            <button
              className="year-chip"
              onClick={e => { e.stopPropagation(); onYearClick(paper.year) }}
              title={`Filter by ${paper.year}`}
            >{paper.year}</button>
          )}
        </div>
        <div className="paper-title">{paper.title}</div>
        {paper.journal && (
          <button
            className="paper-journal-btn"
            onClick={e => { e.stopPropagation(); onJournalClick(paper.journal) }}
            title={`Filter by ${paper.journal}`}
          >{paper.journal}</button>
        )}
        <div className="paper-foot">
          {paper.citation_count > 0 && (
            <span className="cite-count">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
                <circle cx="9" cy="7" r="4"/>
                <path d="M23 21v-2a4 4 0 0 0-3-3.87"/>
                <path d="M16 3.13a4 4 0 0 1 0 7.75"/>
              </svg>
              {paper.citation_count.toLocaleString()}
            </span>
          )}
          {paper.open_access_url && <OABadge />}
        </div>
      </div>
      <CircleBtn saved={saved} onClick={() => onSave(paper)} />
    </div>
  )
}

function PaperItemCompact({ paper, selected, saved, onSelect, onSave, onYearClick, onHoverChange }) {
  return (
    <div
      className={`paper-card paper-card-compact ${selected ? 'paper-card-selected' : ''}`}
      onClick={() => onSelect(paper)}
      onMouseEnter={() => onHoverChange?.(paper.id)}
      onMouseLeave={() => onHoverChange?.(null)}
    >
      <div className="paper-card-body paper-card-body-row">
        <span className="paper-nick-compact">{nickname(paper)},&nbsp;</span>
        {paper.year && onYearClick && (
          <button
            className="year-chip year-chip-sm"
            onClick={e => { e.stopPropagation(); onYearClick(paper.year) }}
          >{paper.year}</button>
        )}
        <span className="paper-title-compact">{paper.title}</span>
      </div>
      <CircleBtn saved={saved} onClick={() => onSave(paper)} />
    </div>
  )
}

export default function PaperList({ papers, loading, view, savedIds, selectedId, onSelect, onSave, onYearClick, onJournalClick, onHoverChange }) {
  if (loading) {
    return (
      <div className="paper-list-state">
        <div className="spinner" />
      </div>
    )
  }

  if (!papers.length) {
    return (
      <div className="paper-list-state">
        <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" opacity="0.25">
          <circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>
        </svg>
        <span className="paper-list-empty-text">Search for papers above</span>
      </div>
    )
  }

  return (
    <div className={`paper-list ${view === 'compact' ? 'paper-list-compact' : ''}`}>
      {papers.map(paper =>
        view === 'compact'
          ? <PaperItemCompact
              key={paper.id}
              paper={paper}
              selected={paper.id === selectedId}
              saved={savedIds.includes(paper.id)}
              onSelect={onSelect}
              onSave={onSave}
              onYearClick={onYearClick}
              onHoverChange={onHoverChange}
            />
          : <PaperItemVerbose
              key={paper.id}
              paper={paper}
              selected={paper.id === selectedId}
              saved={savedIds.includes(paper.id)}
              onSelect={onSelect}
              onSave={onSave}
              onYearClick={onYearClick}
              onJournalClick={onJournalClick}
              onHoverChange={onHoverChange}
            />
      )}
    </div>
  )
}
