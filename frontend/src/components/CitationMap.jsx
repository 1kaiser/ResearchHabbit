import { useRef, useEffect, useCallback, useState } from 'react'
import './CitationMap.css'

const SEED_COLOR  = '#1a1a1a'
const REF_COLOR   = '#2563eb'
const CITE_COLOR  = '#16a34a'
const OTHER_COLOR = '#9ca3af'
const EDGE_COLOR  = 'rgba(0,0,0,0.12)'
const EDGE_HOVER  = 'rgba(0,0,0,0.35)'
const NODE_R      = 18
const SEED_R      = 24
const PADDING     = 72

function buildLayout(nodes, seedId) {
  if (!nodes.length) return { positioned: [], minYear: 0, maxYear: 0, maxCites: 1 }

  const years = nodes.map(n => n.year).filter(Boolean)
  const cites = nodes.map(n => n.citation_count || 0)
  const minYear  = Math.min(...years) - 1
  const maxYear  = Math.max(...years) + 1
  const maxCites = Math.max(...cites, 1)

  const positioned = nodes.map(n => ({
    ...n,
    _x: n.year ? n.year : minYear,
    _y: n.citation_count || 0,
    _r: n.id === seedId ? SEED_R : NODE_R,
    _color: n.id === seedId ? SEED_COLOR : OTHER_COLOR,
  }))

  return { positioned, minYear, maxYear, maxCites }
}

function toCanvas(val, min, max, lo, hi) {
  if (max === min) return (lo + hi) / 2
  return lo + ((val - min) / (max - min)) * (hi - lo)
}

export default function CitationMap({ nodes, seedId, onSelect }) {
  const canvasRef  = useRef(null)
  const camRef     = useRef({ x: 0, y: 0, z: 1 })
  const dragRef    = useRef(null)
  const layoutRef  = useRef(null)
  const hoverRef   = useRef(null)
  const [tooltip, setTooltip]   = useState(null)
  const [yAxis, setYAxis]       = useState('citations') // citations | year

  // Build layout whenever nodes change
  useEffect(() => {
    layoutRef.current = buildLayout(nodes, seedId)
    camRef.current = { x: 0, y: 0, z: 1 } // reset on new data
    draw()
  }, [nodes, seedId, yAxis])

  const draw = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    const W = canvas.width
    const H = canvas.height
    const { positioned, minYear, maxYear, maxCites } = layoutRef.current || {}
    if (!positioned) return

    ctx.clearRect(0, 0, W, H)

    const { x: cx, y: cy, z } = camRef.current
    const lo_x = PADDING, hi_x = W - PADDING
    const lo_y = H - PADDING, hi_y = PADDING

    // Map data → screen coords (before camera)
    const screen = positioned.map(n => ({
      ...n,
      sx: toCanvas(n._x, minYear, maxYear, lo_x, hi_x),
      sy: toCanvas(n._y, 0, maxCites, lo_y, hi_y),
    }))

    // Apply camera transform
    ctx.save()
    ctx.translate(cx, cy)
    ctx.scale(z, z)

    // Draw edges from seed to all others
    const seed = screen.find(n => n.id === seedId)
    if (seed) {
      screen.forEach(n => {
        if (n.id === seedId) return
        ctx.beginPath()
        ctx.moveTo(seed.sx, seed.sy)
        ctx.lineTo(n.sx, n.sy)
        ctx.strokeStyle = n.id === hoverRef.current ? EDGE_HOVER : EDGE_COLOR
        ctx.lineWidth = 1.2
        ctx.stroke()
      })
    }

    // Draw nodes
    screen.forEach(n => {
      const r = n._r
      const isHover = n.id === hoverRef.current

      ctx.beginPath()
      ctx.arc(n.sx, n.sy, r, 0, Math.PI * 2)
      ctx.fillStyle = n.id === seedId ? SEED_COLOR : isHover ? '#374151' : '#ffffff'
      ctx.fill()
      ctx.strokeStyle = n.id === seedId ? 'transparent' : isHover ? '#374151' : '#d1d5db'
      ctx.lineWidth = 1.5
      ctx.stroke()

      // Label: author + year
      const label = `${n.authors?.[0]?.split(' ').at(-1) || '?'}, ${n.year || '?'}`
      ctx.fillStyle = n.id === seedId ? '#ffffff' : '#374151'
      ctx.font = `${n.id === seedId ? 600 : 500} ${n.id === seedId ? 11 : 10}px Inter,sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'

      // Only draw label inside if it fits
      const textWidth = ctx.measureText(label).width
      if (textWidth < r * 2 - 4) {
        ctx.fillText(label, n.sx, n.sy)
      } else {
        ctx.fillStyle = '#374151'
        ctx.fillText(label, n.sx, n.sy + r + 12)
      }
    })

    ctx.restore()

    // Axis labels (fixed, outside transform)
    ctx.fillStyle = '#9ca3af'
    ctx.font = '11px Inter,sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText('More recently published →', W / 2, H - 12)
    ctx.save()
    ctx.translate(14, H / 2)
    ctx.rotate(-Math.PI / 2)
    ctx.fillText('More citations ↑', 0, 0)
    ctx.restore()
  }, [seedId, yAxis])

  // Canvas resize observer
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ro = new ResizeObserver(() => {
      canvas.width  = canvas.offsetWidth
      canvas.height = canvas.offsetHeight
      draw()
    })
    ro.observe(canvas)
    canvas.width  = canvas.offsetWidth
    canvas.height = canvas.offsetHeight
    return () => ro.disconnect()
  }, [draw])

  // ── Interaction ────────────────────────────────────────────────────────────

  function getNode(ex, ey) {
    const canvas = canvasRef.current
    const rect   = canvas.getBoundingClientRect()
    const { positioned, minYear, maxYear, maxCites } = layoutRef.current || {}
    if (!positioned) return null
    const { x: cx, y: cy, z } = camRef.current
    const W = canvas.width, H = canvas.height
    const lo_x = PADDING, hi_x = W - PADDING
    const lo_y = H - PADDING, hi_y = PADDING
    const mx = (ex - rect.left - cx) / z
    const my = (ey - rect.top  - cy) / z
    for (const n of positioned) {
      const sx = toCanvas(n._x, minYear, maxYear, lo_x, hi_x)
      const sy = toCanvas(n._y, 0, maxCites, lo_y, hi_y)
      const d  = Math.hypot(mx - sx, my - sy)
      if (d <= n._r + 4) return n
    }
    return null
  }

  function onMouseMove(e) {
    const n = getNode(e.clientX, e.clientY)
    const prev = hoverRef.current
    hoverRef.current = n?.id || null
    if (hoverRef.current !== prev) draw()
    if (n) {
      setTooltip({ x: e.clientX, y: e.clientY, paper: n })
    } else {
      setTooltip(null)
    }

    if (dragRef.current) {
      camRef.current.x += e.movementX
      camRef.current.y += e.movementY
      draw()
    }
  }

  function onMouseDown(e) {
    dragRef.current = true
  }

  function onMouseUp(e) {
    if (!dragRef.current) return
    dragRef.current = false
  }

  function onClick(e) {
    const n = getNode(e.clientX, e.clientY)
    if (n) onSelect(n)
  }

  function onWheel(e) {
    e.preventDefault()
    const factor = e.deltaY < 0 ? 1.1 : 0.9
    const canvas  = canvasRef.current
    const rect    = canvas.getBoundingClientRect()
    const mx = e.clientX - rect.left
    const my = e.clientY - rect.top
    const cam = camRef.current
    cam.x = mx - factor * (mx - cam.x)
    cam.y = my - factor * (my - cam.y)
    cam.z = Math.max(0.1, Math.min(8, cam.z * factor))
    draw()
  }

  function fitView() {
    camRef.current = { x: 0, y: 0, z: 1 }
    draw()
  }

  return (
    <div className="citation-map">
      <canvas
        ref={canvasRef}
        className="map-canvas"
        onMouseMove={onMouseMove}
        onMouseDown={onMouseDown}
        onMouseUp={onMouseUp}
        onClick={onClick}
        onWheel={onWheel}
        style={{ cursor: dragRef.current ? 'grabbing' : hoverRef.current ? 'pointer' : 'grab' }}
      />

      <div className="map-controls">
        <button className="icon-btn" onClick={fitView} title="Fit view">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/>
          </svg>
        </button>
        <button className="icon-btn" onClick={() => { camRef.current.z = Math.min(8, camRef.current.z * 1.3); draw() }} title="Zoom in">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/>
          </svg>
        </button>
        <button className="icon-btn" onClick={() => { camRef.current.z = Math.max(0.1, camRef.current.z * 0.77); draw() }} title="Zoom out">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/><line x1="8" y1="11" x2="14" y2="11"/>
          </svg>
        </button>
      </div>

      <div className="map-legend">
        <span className="legend-item"><span className="legend-dot" style={{ background: SEED_COLOR }} /> Seed paper</span>
        <span className="legend-item"><span className="legend-dot" style={{ background: '#ffffff', border: '1.5px solid #d1d5db' }} /> Related papers</span>
      </div>

      {tooltip && (
        <div className="map-tooltip" style={{ left: tooltip.x + 12, top: tooltip.y - 8 }}>
          <div className="tooltip-title">{tooltip.paper.title?.slice(0, 80)}{tooltip.paper.title?.length > 80 ? '…' : ''}</div>
          <div className="tooltip-meta">{tooltip.paper.authors?.[0]}, {tooltip.paper.year} · {tooltip.paper.citation_count?.toLocaleString()} citations</div>
        </div>
      )}
    </div>
  )
}
