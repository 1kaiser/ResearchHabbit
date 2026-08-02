import { useState } from 'react'
import './Sidebar.css'

const COLORS = ['#374151','#dc2626','#2563eb','#16a34a','#d97706','#7c3aed','#db2777']

export default function Sidebar({ collections, library, readingList, activeSection, activeCollection, onSection, onCreateCollection }) {
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [newColor, setNewColor] = useState(COLORS[0])

  async function createCol(e) {
    e.preventDefault()
    if (!newName.trim()) return
    await onCreateCollection(newName.trim(), newColor)
    setCreating(false)
    setNewName('')
  }

  return (
    <aside className="sidebar">
      <div className="sidebar-section">
        <button
          className={`sidebar-item ${activeSection === 'search' ? 'active' : ''}`}
          onClick={() => onSection('search')}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>
          </svg>
          <span>Search</span>
        </button>

        <button
          className={`sidebar-item ${activeSection === 'library' ? 'active' : ''}`}
          onClick={() => onSection('library')}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>
          </svg>
          <span>All Articles</span>
          {library.length > 0 && <span className="sidebar-count">{library.length}</span>}
        </button>

        <button
          className={`sidebar-item ${activeSection === 'reading-list' ? 'active' : ''}`}
          onClick={() => onSection('reading-list')}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="m19 21-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>
          </svg>
          <span>Reading List</span>
          {readingList.length > 0 && <span className="sidebar-count">{readingList.length}</span>}
        </button>
      </div>

      <div className="sidebar-section">
        <div className="sidebar-label">
          <span>Collections</span>
          <button className="icon-btn" onClick={() => setCreating(v => !v)} title="New collection">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M12 5v14M5 12h14"/>
            </svg>
          </button>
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
                  className={`swatch ${newColor === c ? 'selected' : ''}`}
                  style={{ background: c }}
                  onClick={() => setNewColor(c)}
                />
              ))}
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="submit" className="btn btn-primary" style={{ fontSize: 12, padding: '4px 10px' }}>Create</button>
              <button type="button" className="btn btn-ghost" style={{ fontSize: 12, padding: '4px 10px' }} onClick={() => setCreating(false)}>Cancel</button>
            </div>
          </form>
        )}

        {collections.map(col => (
          <button
            key={col.id}
            className={`sidebar-item ${activeSection === 'collection' && activeCollection?.id === col.id ? 'active' : ''}`}
            onClick={() => onSection('collection', col)}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill={col.color} stroke="none">
              <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
            </svg>
            <span>{col.name}</span>
            {col.paper_count > 0 && <span className="sidebar-count">{col.paper_count}</span>}
          </button>
        ))}
      </div>

      <div className="sidebar-footer">
        <a href="https://openalex.org" target="_blank" rel="noreferrer" className="powered-by">
          Powered by OpenAlex
        </a>
      </div>
    </aside>
  )
}
