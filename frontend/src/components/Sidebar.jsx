import { useState } from 'react'
import './Sidebar.css'

const COLORS = ['#6b7280','#dc2626','#2563eb','#16a34a','#d97706','#7c3aed','#db2777']

function ClockIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>
    </svg>
  )
}
function DocIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>
    </svg>
  )
}
function BookmarkIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="m19 21-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>
    </svg>
  )
}
function FolderIcon({ color }) {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill={color} stroke="none">
      <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
    </svg>
  )
}
function SortIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M3 6h18M7 12h10M11 18h2"/>
    </svg>
  )
}
function FilterIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>
    </svg>
  )
}
function PlusIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
      <path d="M12 5v14M5 12h14"/>
    </svg>
  )
}
function PdfLibIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
      <polyline points="14 2 14 8 20 8"/>
      <line x1="16" y1="13" x2="8" y2="13"/>
      <line x1="16" y1="17" x2="8" y2="17"/>
    </svg>
  )
}

export default function Sidebar({ collections, library, readingList, recentPapers, activeSection, activeCollection, onSection, onCreateCollection }) {
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [newColor, setNewColor] = useState(COLORS[0])

  async function createCol(e) {
    e.preventDefault()
    if (!newName.trim()) return
    await onCreateCollection(newName.trim(), newColor)
    setCreating(false)
    setNewName('')
    setNewColor(COLORS[0])
  }

  return (
    <aside className="sidebar">
      {/* ── Nav items ── */}
      <div className="sidebar-nav">
        <button
          className={`sidebar-item ${activeSection === 'recent' ? 'sidebar-item-active' : ''}`}
          onClick={() => onSection('recent')}
        >
          <span className="sidebar-item-icon"><ClockIcon /></span>
          <span className="sidebar-item-label">Recently Found</span>
          {recentPapers.length > 0 && <span className="sidebar-badge">{recentPapers.length}</span>}
        </button>

        <button
          className={`sidebar-item ${activeSection === 'library' ? 'sidebar-item-active' : ''}`}
          onClick={() => onSection('library')}
        >
          <span className="sidebar-item-icon"><DocIcon /></span>
          <span className="sidebar-item-label">All Articles</span>
          {library.length > 0 && <span className="sidebar-badge">{library.length}</span>}
        </button>

        <button
          className={`sidebar-item ${activeSection === 'reading-list' ? 'sidebar-item-active' : ''}`}
          onClick={() => onSection('reading-list')}
        >
          <span className="sidebar-item-icon"><BookmarkIcon /></span>
          <span className="sidebar-item-label">Reading List</span>
          {readingList.length > 0 && <span className="sidebar-badge">{readingList.length}</span>}
        </button>

        <button
          className={`sidebar-item ${activeSection === 'pdf-library' ? 'sidebar-item-active' : ''}`}
          onClick={() => onSection('pdf-library')}
        >
          <span className="sidebar-item-icon"><PdfLibIcon /></span>
          <span className="sidebar-item-label">PDF Library</span>
        </button>
      </div>

      {/* ── Collections ── */}
      <div className="sidebar-collections">
        <div className="collections-header">
          <span className="collections-label">Collections</span>
          <div className="collections-actions">
            <button className="icon-btn" title="Sort"><SortIcon /></button>
            <button className="icon-btn" title="Filter"><FilterIcon /></button>
            <button className="icon-btn" title="New collection" onClick={() => setCreating(v => !v)}>
              <PlusIcon />
            </button>
          </div>
        </div>

        {creating && (
          <form className="new-col-form" onSubmit={createCol}>
            <input
              autoFocus
              value={newName}
              onChange={e => setNewName(e.target.value)}
              placeholder="Collection name"
              className="new-col-input"
            />
            <div className="color-swatches">
              {COLORS.map(c => (
                <button
                  key={c}
                  type="button"
                  className={`swatch ${newColor === c ? 'swatch-selected' : ''}`}
                  style={{ background: c }}
                  onClick={() => setNewColor(c)}
                />
              ))}
            </div>
            <div className="new-col-btns">
              <button type="submit" className="pill pill-filled" style={{ fontSize: 12, padding: '4px 12px' }}>Create</button>
              <button type="button" className="pill pill-outline" style={{ fontSize: 12, padding: '4px 12px' }} onClick={() => setCreating(false)}>Cancel</button>
            </div>
          </form>
        )}

        <div className="collections-list">
          {collections.map(col => (
            <button
              key={col.id}
              className={`sidebar-item ${activeSection === 'collection' && activeCollection?.id === col.id ? 'sidebar-item-active' : ''}`}
              onClick={() => onSection('collection', col)}
            >
              <span className="sidebar-item-icon"><FolderIcon color={col.color} /></span>
              <span className="sidebar-item-label">{col.name}</span>
              {col.paper_count > 0 && <span className="sidebar-badge">{col.paper_count}</span>}
            </button>
          ))}
        </div>
      </div>

      {/* ── Footer ── */}
      <div className="sidebar-footer">
        <div className="sidebar-export-row">
          <a
            href="/api/library/export/bibtex"
            download="library.bib"
            className="sidebar-export-btn"
            title="Export library as BibTeX"
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
              <polyline points="7 10 12 15 17 10"/>
              <line x1="12" y1="15" x2="12" y2="3"/>
            </svg>
            BibTeX
          </a>
          <a
            href="/api/library/export/ris"
            download="library.ris"
            className="sidebar-export-btn"
            title="Export library as RIS (Zotero/Mendeley)"
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
              <polyline points="7 10 12 15 17 10"/>
              <line x1="12" y1="15" x2="12" y2="3"/>
            </svg>
            Zotero / RIS
          </a>
        </div>
        <a
          href="https://openalex.org"
          target="_blank"
          rel="noreferrer"
          className="footer-link"
        >Powered by OpenAlex</a>
      </div>
    </aside>
  )
}
