import './ViewToggle.css'

export default function ViewToggle({ view, onChange }) {
  return (
    <div className="view-toggle">
      <button className={`icon-btn ${view === 'compact' ? 'active' : ''}`} onClick={() => onChange('compact')} title="Compact list">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/>
          <line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/>
        </svg>
      </button>
      <button className={`icon-btn ${view === 'verbose' ? 'active' : ''}`} onClick={() => onChange('verbose')} title="Detailed list">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>
        </svg>
      </button>
      <button className={`icon-btn ${view === 'split' ? 'active' : ''}`} onClick={() => onChange('split')} title="Split: list + map">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="3" y="3" width="18" height="18" rx="1.5"/>
          <line x1="12" y1="3" x2="12" y2="21"/>
          <circle cx="7" cy="9" r="1.2" fill="currentColor" stroke="none"/>
          <circle cx="7" cy="13" r="1.2" fill="currentColor" stroke="none"/>
          <circle cx="18" cy="9" r="1.2" fill="currentColor" stroke="none"/>
          <line x1="15" y1="12" x2="21" y2="8"/>
          <line x1="15" y1="12" x2="21" y2="16"/>
        </svg>
      </button>
      <button className={`icon-btn ${view === 'map' ? 'active' : ''}`} onClick={() => onChange('map')} title="Citation map">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="6" cy="6" r="2"/><circle cx="18" cy="6" r="2"/><circle cx="12" cy="18" r="2"/>
          <line x1="8" y1="6" x2="16" y2="6"/><line x1="7" y1="7.5" x2="11" y2="16.5"/><line x1="17" y1="7.5" x2="13" y2="16.5"/>
        </svg>
      </button>
    </div>
  )
}
