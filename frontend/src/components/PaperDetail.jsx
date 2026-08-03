import { useState, useEffect, useRef } from 'react'
import './PaperDetail.css'

function nickname(paper) {
  const lastName = (paper.authors[0] || 'Unknown').split(' ').pop()
  const more = paper.authors.length > 1 ? ' et al.' : ''
  return `${lastName}${more}, ${paper.year || '?'}`
}

function fmtCount(n) {
  if (!n) return null
  if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M'
  if (n >= 1000) return (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k'
  return n.toString()
}

const StarIcon = () => (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor">
    <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z"/>
  </svg>
)

export default function PaperDetail({
  paper, isSaved, isInReadingList,
  collections, savedCollectionIds,
  onSave, onClose,
  onToggleReadingList, onAddToCollection, onRemoveFromCollection,
  onDiveDeeper, onExplore,
}) {
  const [panelTab, setPanelTab] = useState('article')
  const [noteText, setNoteText] = useState('')
  const [showCollMenu, setShowCollMenu] = useState(false)
  const [showAllAuthors, setShowAllAuthors] = useState(false)
  const [showPdfModal, setShowPdfModal] = useState(false)
  const [pdfStatus, setPdfStatus] = useState('idle') // idle | checking | ready | not_pdf | error
  const collMenuRef = useRef(null)

  const doi = paper.doi ? `https://doi.org/${paper.doi}` : null
  const oaUrl = paper.open_access_url
  const authors = paper.authors || []
  const maxAuthorsShown = 3

  useEffect(() => {
    setNoteText(localStorage.getItem(`rh_note_${paper.id}`) || '')
    setPanelTab('article')
    setShowAllAuthors(false)
    setShowCollMenu(false)
    setShowPdfModal(false)
    setPdfStatus('idle')
  }, [paper.id])

  useEffect(() => {
    if (panelTab !== 'pdf' || !oaUrl || pdfStatus !== 'idle') return
    setPdfStatus('checking')
    fetch(`/api/proxy-pdf?url=${encodeURIComponent(oaUrl)}`, { method: 'HEAD' })
      .then(r => setPdfStatus(r.ok ? 'ready' : r.status === 415 ? 'not_pdf' : 'error'))
      .catch(() => setPdfStatus('error'))
  }, [panelTab, oaUrl, pdfStatus])

  useEffect(() => {
    if (!showPdfModal) return
    const handler = e => { if (e.key === 'Escape') setShowPdfModal(false) }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [showPdfModal])

  function saveNote(text) {
    setNoteText(text)
    if (text.trim()) localStorage.setItem(`rh_note_${paper.id}`, text)
    else localStorage.removeItem(`rh_note_${paper.id}`)
  }

  useEffect(() => {
    function handler(e) {
      if (collMenuRef.current && !collMenuRef.current.contains(e.target)) {
        setShowCollMenu(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  const displayedAuthors = showAllAuthors ? authors : authors.slice(0, maxAuthorsShown)
  const moreCount = authors.length - maxAuthorsShown
  const hasNotes = noteText.trim().length > 0

  const refsCount   = paper.reference_count  || 0
  const citesCount  = paper.citation_count   || 0

  return (
  <>
    <aside className="detail-panel">
      {/* ── Panel tabs: Article | Notes ── */}
      <div className="detail-panel-tabs">
        <button
          className={`detail-panel-tab ${panelTab === 'article' ? 'detail-panel-tab-active' : ''}`}
          onClick={() => setPanelTab('article')}
        >Article</button>
        <button
          className={`detail-panel-tab ${panelTab === 'notes' ? 'detail-panel-tab-active' : ''}`}
          onClick={() => setPanelTab('notes')}
        >
          Notes
          {hasNotes && <span className="detail-notes-dot" />}
        </button>
        {oaUrl && (
          <button
            className={`detail-panel-tab ${panelTab === 'pdf' ? 'detail-panel-tab-active' : ''}`}
            onClick={() => setPanelTab('pdf')}
          >
            PDF
            <span className="detail-oa-dot" title="Open Access">
              <svg width="6" height="6" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" fill="#16a34a"/></svg>
            </span>
          </button>
        )}
        <div style={{ flex: 1 }} />
        <button className="icon-btn" onClick={onClose} title="Close">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <path d="M18 6 6 18M6 6l12 12"/>
          </svg>
        </button>
      </div>

      <div className={`detail-scroll${panelTab === 'pdf' ? ' pdf-mode' : ''}`}>
        {panelTab === 'article' ? (
          <>
            {/* ── Paper header ── */}
            <div className="detail-paper-header">
              <div className="detail-paper-meta-row">
                <span className="detail-paper-nick">{nickname(paper)}</span>
                <div className="detail-paper-meta-icons">
                  {oaUrl && (
                    <span className="detail-oa-dot" title="Open Access">
                      <svg width="8" height="8" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" fill="#16a34a"/></svg>
                    </span>
                  )}
                  {doi && (
                    <a href={doi} target="_blank" rel="noreferrer" className="icon-btn" title="Open DOI ↗">
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>
                        <polyline points="15 3 21 3 21 9"/>
                        <line x1="10" y1="14" x2="21" y2="3"/>
                      </svg>
                    </a>
                  )}
                  <button
                    className={`detail-save-circle ${isSaved ? 'detail-save-circle-saved' : ''}`}
                    onClick={() => onSave(paper)}
                    title={isSaved ? 'Saved — click to remove' : 'Save to library'}
                  >
                    {isSaved ? (
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                        <path d="M20 6L9 17l-5-5"/>
                      </svg>
                    ) : (
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                        <path d="M12 5v14M5 12h14"/>
                      </svg>
                    )}
                  </button>
                </div>
              </div>

              <div className="detail-paper-title">
                {doi
                  ? <a href={doi} target="_blank" rel="noreferrer" className="detail-title-link">{paper.title}</a>
                  : paper.title}
              </div>

              {paper.journal && (
                <div className="detail-paper-journal">{paper.journal}</div>
              )}

              {authors.length > 0 && (
                <div className="detail-paper-authors">
                  {displayedAuthors.map((a, i) => (
                    <span key={i} className="detail-author-chip">{a}</span>
                  ))}
                  {!showAllAuthors && moreCount > 0 && (
                    <button className="detail-author-more" onClick={() => setShowAllAuthors(true)}>
                      ...+{moreCount}
                    </button>
                  )}
                  {showAllAuthors && authors.length > maxAuthorsShown && (
                    <button className="detail-author-more" onClick={() => setShowAllAuthors(false)}>show less</button>
                  )}
                </div>
              )}
            </div>

            {/* ── Your Library ── */}
            <div className="detail-library-section">
              <span className="detail-section-label">Your Library</span>
              <div className="detail-library-btns" ref={collMenuRef}>
                <div className="detail-lib-btn-wrap">
                  <button
                    className="detail-lib-btn"
                    onClick={() => setShowCollMenu(v => !v)}
                  >
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
                    </svg>
                    Collection +
                  </button>
                  {showCollMenu && (
                    <div className="detail-coll-menu">
                      {collections.length === 0 ? (
                        <div className="detail-coll-empty">No collections yet</div>
                      ) : collections.map(col => {
                        const inCol = (savedCollectionIds || []).includes(col.id)
                        return (
                          <button
                            key={col.id}
                            className={`detail-coll-item ${inCol ? 'detail-coll-item-active' : ''}`}
                            onClick={() => {
                              if (inCol) onRemoveFromCollection?.(paper.id, col.id)
                              else onAddToCollection?.(paper.id, col.id)
                              setShowCollMenu(false)
                            }}
                          >
                            <span className="detail-coll-dot" style={{ background: col.color }} />
                            <span style={{ flex: 1 }}>{col.name}</span>
                            {inCol && (
                              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                                <path d="M20 6L9 17l-5-5"/>
                              </svg>
                            )}
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>

                <button
                  className={`detail-lib-btn ${isInReadingList ? 'detail-lib-btn-rl-active' : ''}`}
                  onClick={() => onToggleReadingList?.(paper)}
                  title={isInReadingList ? 'Remove from reading list' : 'Add to reading list'}
                >
                  <svg width="10" height="10" viewBox="0 0 24 24"
                    fill={isInReadingList ? 'currentColor' : 'none'}
                    stroke="currentColor" strokeWidth="2">
                    <path d="m19 21-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>
                  </svg>
                  Reading List
                  {isInReadingList && (
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="m6 9 6 6 6-6"/>
                    </svg>
                  )}
                </button>
              </div>

              {(savedCollectionIds || []).length > 0 && (
                <div className="detail-coll-tags">
                  {(savedCollectionIds || []).map(cid => {
                    const col = collections.find(c => c.id === cid)
                    if (!col) return null
                    return (
                      <span key={cid} className="detail-coll-tag">
                        <span className="detail-coll-dot" style={{ background: col.color }} />
                        {col.name}
                        <button
                          className="detail-coll-tag-remove"
                          onClick={() => onRemoveFromCollection?.(paper.id, cid)}
                        >×</button>
                      </span>
                    )
                  })}
                </div>
              )}
            </div>

            {/* ── Abstract ── */}
            {paper.abstract && (
              <div className="detail-abstract-section">
                <div className="detail-section-label">Abstract</div>
                <p className="detail-abstract-body">{paper.abstract}</p>
              </div>
            )}

            {/* ── Concepts ── */}
            {paper.concepts?.length > 0 && (
              <div className="detail-concepts-section">
                {paper.concepts.map(c => <span key={c} className="tag">{c}</span>)}
              </div>
            )}
          </>
        ) : panelTab === 'pdf' ? (
          <div className="pdf-panel">
            <div className="pdf-panel-toolbar">
              <span className="pdf-panel-label">Open Access PDF</span>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <a href={oaUrl} target="_blank" rel="noreferrer" className="pdf-ext-link">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>
                    <polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>
                  </svg>
                  External
                </a>
                {pdfStatus === 'ready' && (
                  <button className="pdf-expand-btn" onClick={() => setShowPdfModal(true)}>
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/>
                    </svg>
                    Expand
                  </button>
                )}
              </div>
            </div>
            {pdfStatus === 'checking' && (
              <div className="pdf-status-msg">
                <div className="pdf-spinner" />
                <span>Loading PDF…</span>
              </div>
            )}
            {pdfStatus === 'not_pdf' && (
              <div className="pdf-status-msg">
                <p>No direct PDF link available for this paper.</p>
                <a href={oaUrl} target="_blank" rel="noreferrer" className="pdf-open-btn">Open in Browser ↗</a>
              </div>
            )}
            {pdfStatus === 'error' && (
              <div className="pdf-status-msg">
                <p>Could not load PDF.</p>
                <a href={oaUrl} target="_blank" rel="noreferrer" className="pdf-open-btn">Open in Browser ↗</a>
              </div>
            )}
            {pdfStatus === 'ready' && (
              <iframe
                key={oaUrl}
                className="pdf-iframe"
                src={`/api/proxy-pdf?url=${encodeURIComponent(oaUrl)}`}
                title="PDF Viewer"
              />
            )}
          </div>
        ) : (
          <div className="detail-notes-body">
            <textarea
              className="detail-notes-textarea"
              placeholder="Write notes about this paper..."
              value={noteText}
              onChange={e => saveNote(e.target.value)}
            />
          </div>
        )}
      </div>

      {/* ── Dive deeper ── */}
      <div className="detail-dive-deeper">
        <div className="detail-dive-header">
          <span>Dive deeper on this article</span>
          <div style={{ display: 'flex', gap: 6 }}>
            {onExplore && (
              <button
                className="detail-explore-map-btn"
                onClick={() => onExplore(paper, [])}
                title="Open exploration map"
              >Explore Map</button>
            )}
            <button
              className="detail-dive-collapse"
              onClick={e => e.currentTarget.closest('.detail-dive-deeper').classList.toggle('collapsed')}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path d="m18 15-6-6-6 6"/>
              </svg>
            </button>
          </div>
        </div>
        <div className="detail-dive-btns">
          <button
            className="detail-dive-btn"
            onClick={() => onDiveDeeper?.(paper, 'similar')}
          >
            <StarIcon />
            Similar
          </button>
          <button
            className="detail-dive-btn"
            onClick={() => onDiveDeeper?.(paper, 'references')}
          >
            Refs
            {refsCount > 0 && <span className="detail-dive-count">{refsCount}</span>}
          </button>
          <button
            className="detail-dive-btn"
            onClick={() => onDiveDeeper?.(paper, 'citations')}
          >
            Cited By
            {citesCount > 0 && <span className="detail-dive-count">{fmtCount(citesCount)}</span>}
          </button>
        </div>
      </div>
    </aside>

    {showPdfModal && (
      <div className="pdf-modal-overlay" onClick={() => setShowPdfModal(false)}>
        <div className="pdf-modal" onClick={e => e.stopPropagation()}>
          <div className="pdf-modal-header">
            <span className="pdf-modal-title">{paper.title}</span>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexShrink: 0 }}>
              <a href={oaUrl} target="_blank" rel="noreferrer" className="pdf-ext-link">Open externally ↗</a>
              <button className="pdf-modal-close" onClick={() => setShowPdfModal(false)}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <path d="M18 6 6 18M6 6l12 12"/>
                </svg>
              </button>
            </div>
          </div>
          <iframe
            key={`modal-${oaUrl}`}
            className="pdf-modal-iframe"
            src={`/api/proxy-pdf?url=${encodeURIComponent(oaUrl)}`}
            title="PDF Viewer Fullscreen"
          />
        </div>
      </div>
    )}
  </>
  )
}
