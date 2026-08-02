import { useRef, useEffect, useCallback, useState } from 'react'
import './CitationMap.css'

// ── Constants ───────────────────────────────────────────────────────────────
const PAD        = 60
const MIN_R      = 6
const MAX_R      = 18
const SEED_R     = 24
const ENTER_DUR  = 480   // ms for node entrance
const STAGGER    = 20    // ms between nodes
const CAM_LERP   = 0.12  // camera easing per frame
const FONT       = "'Plus Jakarta Sans', sans-serif"

// Colors — matching ResearchRabbit style
const C_SEED        = '#3b82f6'               // blue seed
const C_SEED_SHADOW = 'rgba(59,130,246,0.28)'
const C_GHOST_FILL  = 'rgba(0,0,0,0)'         // transparent ghost
const C_GHOST_STRK  = '#c4c9d0'               // light grey stroke
const C_HOVER_FILL  = 'rgba(100,116,139,0.12)'
const C_HOVER_STRK  = '#64748b'
const C_EDGE        = 'rgba(0,0,0,0.09)'
const C_EDGE_HV     = 'rgba(59,130,246,0.30)'
const C_AXIS        = '#9ca3af'

// ── Pure helpers ─────────────────────────────────────────────────────────────
function easeOut3(t)      { return 1 - Math.pow(1 - Math.min(t, 1), 3) }
function lerp(a, b, t)    { return a + (b - a) * t }
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)) }

function dataToCanvas(v, vMin, vMax, lo, hi) {
  if (vMax === vMin) return (lo + hi) / 2
  return lo + ((v - vMin) / (vMax - vMin)) * (hi - lo)
}

function hashJitter(str, salt = 0) {
  let h = salt * 31
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) & 0xfffffff
  return (h % 1000) / 1000
}

// ── Build layout ─────────────────────────────────────────────────────────────
function buildLayout(nodes, seedId) {
  if (!nodes.length) return { nodes: [], minYear: 0, maxYear: 0, maxCites: 1 }
  const withYear  = nodes.filter(n => n.year)
  const minYear   = Math.min(...withYear.map(n => n.year)) - 0.5
  const maxYear   = Math.max(...withYear.map(n => n.year)) + 0.5
  const maxCites  = Math.max(...nodes.map(n => n.citation_count || 0), 1)

  const laid = nodes.map((n, i) => {
    const r = n.id === seedId
      ? SEED_R
      : Math.round(MIN_R + Math.sqrt((n.citation_count || 0) / maxCites) * (MAX_R - MIN_R))
    const jx = (hashJitter(n.id, 0) - 0.5) * 8
    const jy = (hashJitter(n.id, 1) - 0.5) * 8
    return {
      ...n,
      _r     : r,
      _dx    : (n.year || minYear) + 0.0001 * jx,
      _dy    : (n.citation_count || 0) + 0.01 * jy,
      _delay : i * STAGGER,
      _isSeed: n.id === seedId,
    }
  })

  return { nodes: laid, minYear, maxYear, maxCites }
}

// ── Component ─────────────────────────────────────────────────────────────────
export default function CitationMap({ nodes, seedId, onSelect }) {
  const canvasRef  = useRef(null)
  const rafRef     = useRef(null)
  const layoutRef  = useRef({ nodes: [], minYear: 0, maxYear: 0, maxCites: 1 })
  const camRef     = useRef({ x: 0, y: 0, z: 1 })
  const camTgtRef  = useRef({ x: 0, y: 0, z: 1 })
  const t0Ref      = useRef(performance.now())
  const dragRef    = useRef(null)
  const hoverRef   = useRef(null)
  const isDragging = useRef(false)
  const [tooltip, setTooltip] = useState(null)

  // ── Layout rebuild ────────────────────────────────────────────────────────
  useEffect(() => {
    layoutRef.current = buildLayout(nodes, seedId)
    t0Ref.current     = performance.now()
    camRef.current    = { x: 0, y: 0, z: 1 }
    camTgtRef.current = { x: 0, y: 0, z: 1 }
    startLoop()
    return stopLoop
  }, [nodes, seedId])

  // ── RAF loop ──────────────────────────────────────────────────────────────
  function startLoop() {
    stopLoop()
    function tick() {
      const done = frame()
      if (!done) rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
  }
  function stopLoop() {
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null }
  }

  function frame() {
    const canvas = canvasRef.current
    if (!canvas) return true
    const ctx = canvas.getContext('2d')
    const W   = canvas.width
    const H   = canvas.height

    const cam = camRef.current
    const tgt = camTgtRef.current
    const dx  = tgt.x - cam.x, dy = tgt.y - cam.y, dz = tgt.z - cam.z
    const settled = Math.abs(dx) < 0.15 && Math.abs(dy) < 0.15 && Math.abs(dz) < 0.005
    if (!settled) {
      cam.x += dx * CAM_LERP
      cam.y += dy * CAM_LERP
      cam.z += dz * CAM_LERP
    } else {
      cam.x = tgt.x; cam.y = tgt.y; cam.z = tgt.z
    }

    const now     = performance.now()
    const elapsed = now - t0Ref.current
    const { nodes: laid, minYear, maxYear, maxCites } = layoutRef.current
    const lastDelay  = (laid.length - 1) * STAGGER + ENTER_DUR
    const enterDone  = elapsed > lastDelay

    drawFrame(ctx, W, H, laid, minYear, maxYear, maxCites, elapsed)
    return settled && enterDone
  }

  // ── Draw one frame ────────────────────────────────────────────────────────
  function drawFrame(ctx, W, H, laid, minYear, maxYear, maxCites, elapsed) {
    ctx.clearRect(0, 0, W, H)

    // Subtle background gradient — like RR's off-white canvas
    const grad = ctx.createRadialGradient(W * 0.75, H * 0.15, 0, W * 0.5, H * 0.5, W * 0.8)
    grad.addColorStop(0, 'rgba(219,234,254,0.22)')
    grad.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, W, H)

    // Axis layout
    const lo_x = PAD + 16, hi_x = W - PAD
    const lo_y = H - PAD - 16, hi_y = PAD + 8
    const { x: cx, y: cy, z } = camRef.current

    // ── X-axis year labels ──
    ctx.fillStyle  = C_AXIS
    ctx.font       = `11px ${FONT}`
    ctx.textAlign  = 'center'
    const yearStep = Math.max(1, Math.ceil((maxYear - minYear) / 7))
    for (let yr = Math.ceil(minYear); yr <= maxYear; yr += yearStep) {
      const sx = dataToCanvas(yr, minYear, maxYear, lo_x, hi_x) * z + cx
      ctx.fillText(yr, sx, H - 12)
    }

    // ── Y-axis label (rotated) ──
    ctx.save()
    ctx.fillStyle = C_AXIS
    ctx.font      = `11px ${FONT}`
    ctx.textAlign = 'center'
    ctx.translate(12, H / 2)
    ctx.rotate(-Math.PI / 2)
    ctx.fillText('More citations →', 0, 0)
    ctx.restore()

    // ── X-axis bottom label ──
    ctx.fillStyle = C_AXIS
    ctx.font      = `11px ${FONT}`
    ctx.textAlign = 'center'
    ctx.fillText('← More recently published →', W / 2, H - 2)

    ctx.save()
    ctx.translate(cx, cy)
    ctx.scale(z, z)

    // Screen coords for all nodes
    const screens = laid.map(n => ({
      ...n,
      sx: dataToCanvas(n._dx, minYear, maxYear, lo_x, hi_x),
      sy: dataToCanvas(n._dy, 0, maxCites, lo_y, hi_y),
    }))

    // ── Edges: straight lines from seed to each related node ──
    const seed = screens.find(n => n._isSeed)
    if (seed) {
      screens.forEach(n => {
        if (n._isSeed) return
        const t    = easeOut3(clamp((elapsed - n._delay) / ENTER_DUR, 0, 1))
        if (t <= 0) return
        const isHv = n.id === hoverRef.current
        ctx.globalAlpha = t * (isHv ? 0.45 : 0.12)
        ctx.beginPath()
        ctx.moveTo(seed.sx, seed.sy)
        ctx.lineTo(n.sx, n.sy)
        ctx.strokeStyle = isHv ? C_EDGE_HV : C_EDGE
        ctx.lineWidth   = (isHv ? 1.5 : 1) / z
        ctx.stroke()
      })
      ctx.globalAlpha = 1
    }

    // ── Nodes ──
    screens.forEach(n => {
      const progress = easeOut3(clamp((elapsed - n._delay) / ENTER_DUR, 0, 1))
      if (progress <= 0) return
      const isHv = n.id === hoverRef.current
      const r    = n._r * progress
      const sx   = n.sx, sy = n.sy

      ctx.save()
      ctx.translate(sx, sy)
      ctx.globalAlpha = progress

      if (n._isSeed) {
        // Blue seed circle with soft shadow
        ctx.shadowColor = C_SEED_SHADOW
        ctx.shadowBlur  = 14
        ctx.beginPath()
        ctx.arc(0, 0, r, 0, Math.PI * 2)
        ctx.fillStyle = C_SEED
        ctx.fill()
        ctx.shadowBlur = 0
      } else {
        // Ghost circle: transparent fill, grey stroke
        ctx.beginPath()
        ctx.arc(0, 0, r, 0, Math.PI * 2)
        ctx.fillStyle   = isHv ? C_HOVER_FILL : C_GHOST_FILL
        ctx.fill()
        ctx.strokeStyle = isHv ? C_HOVER_STRK : C_GHOST_STRK
        ctx.lineWidth   = (isHv ? 1.8 : 1.3) / z
        ctx.stroke()
      }

      // Label always below the circle — like ResearchRabbit
      if (progress > 0.45) {
        const last  = (n.authors?.[0] || 'Unknown').split(' ').at(-1)
        const label = `${last}, ${n.year || '?'}`
        const fSize = clamp(10 / z, 9, 12)
        ctx.font         = `${n._isSeed ? 700 : 500} ${fSize}px ${FONT}`
        ctx.textAlign    = 'center'
        ctx.textBaseline = 'top'
        ctx.fillStyle    = n._isSeed ? '#1e40af' : (isHv ? '#374151' : '#6b7280')
        ctx.fillText(label, 0, r + 4 / z)
      }

      ctx.globalAlpha = 1
      ctx.restore()
    })

    ctx.restore()
  }

  // ── Resize observer ───────────────────────────────────────────────────────
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ro = new ResizeObserver(() => {
      canvas.width  = canvas.offsetWidth
      canvas.height = canvas.offsetHeight
      startLoop()
    })
    ro.observe(canvas)
    canvas.width  = canvas.offsetWidth
    canvas.height = canvas.offsetHeight
    return () => ro.disconnect()
  }, [])

  // ── Hit test ──────────────────────────────────────────────────────────────
  function hitTest(clientX, clientY) {
    const canvas = canvasRef.current
    if (!canvas) return null
    const rect = canvas.getBoundingClientRect()
    const { x: cx, y: cy, z } = camRef.current
    const { nodes: laid, minYear, maxYear, maxCites } = layoutRef.current
    const W = canvas.width, H = canvas.height
    const lo_x = PAD + 16, hi_x = W - PAD
    const lo_y = H - PAD - 16, hi_y = PAD + 8
    const mx = (clientX - rect.left - cx) / z
    const my = (clientY - rect.top  - cy) / z
    for (const n of [...laid].reverse()) {
      const sx = dataToCanvas(n._dx, minYear, maxYear, lo_x, hi_x)
      const sy = dataToCanvas(n._dy, 0, maxCites, lo_y, hi_y)
      if (Math.hypot(mx - sx, my - sy) <= n._r + 6) return n
    }
    return null
  }

  // ── Events ───────────────────────────────────────────────────────────────
  function onMouseMove(e) {
    const n    = hitTest(e.clientX, e.clientY)
    const prev = hoverRef.current
    hoverRef.current = n?.id || null
    if (hoverRef.current !== prev) startLoop()
    setTooltip(n ? { x: e.clientX, y: e.clientY, paper: n } : null)
    if (dragRef.current) {
      isDragging.current = true
      camTgtRef.current.x += e.movementX
      camTgtRef.current.y += e.movementY
      startLoop()
    }
  }

  function onMouseDown(e) { dragRef.current = true; isDragging.current = false }
  function onMouseUp()    { dragRef.current = false }

  function onClick(e) {
    if (isDragging.current) return
    const n = hitTest(e.clientX, e.clientY)
    if (n) onSelect(n)
  }

  function onWheel(e) {
    e.preventDefault()
    const factor = e.deltaY < 0 ? 1.12 : 0.88
    const canvas  = canvasRef.current
    const rect    = canvas.getBoundingClientRect()
    const mx = e.clientX - rect.left
    const my = e.clientY - rect.top
    const tgt = camTgtRef.current
    tgt.z = clamp(tgt.z * factor, 0.15, 10)
    const realFactor = tgt.z / (camRef.current.z || 1)
    tgt.x = mx - realFactor * (mx - camTgtRef.current.x)
    tgt.y = my - realFactor * (my - camTgtRef.current.y)
    startLoop()
  }

  function fitView()  { camTgtRef.current = { x: 0, y: 0, z: 1 }; startLoop() }
  function zoomIn()   { camTgtRef.current.z = clamp(camTgtRef.current.z * 1.3, 0.15, 10); startLoop() }
  function zoomOut()  { camTgtRef.current.z = clamp(camTgtRef.current.z * 0.77, 0.15, 10); startLoop() }

  return (
    <div className="citation-map">
      <canvas
        ref={canvasRef}
        className="map-canvas"
        style={{ cursor: dragRef.current ? 'grabbing' : hoverRef.current ? 'pointer' : 'grab' }}
        onMouseMove={onMouseMove}
        onMouseDown={onMouseDown}
        onMouseUp={onMouseUp}
        onClick={onClick}
        onWheel={onWheel}
      />

      <div className="map-controls">
        <button className="icon-btn map-ctrl-btn" onClick={fitView} title="Fit view">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/>
          </svg>
        </button>
        <button className="icon-btn map-ctrl-btn" onClick={zoomIn} title="Zoom in">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>
            <line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/>
          </svg>
        </button>
        <button className="icon-btn map-ctrl-btn" onClick={zoomOut} title="Zoom out">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>
            <line x1="8" y1="11" x2="14" y2="11"/>
          </svg>
        </button>
      </div>

      {tooltip && (
        <div className="map-tooltip" style={{ left: tooltip.x + 16, top: tooltip.y - 14 }}>
          <div className="tooltip-title">
            {tooltip.paper.title?.slice(0, 90)}{(tooltip.paper.title?.length || 0) > 90 ? '…' : ''}
          </div>
          <div className="tooltip-meta">
            {tooltip.paper.authors?.[0]}, {tooltip.paper.year}
            {tooltip.paper.citation_count > 0 ? ` · ${tooltip.paper.citation_count.toLocaleString()} citations` : ''}
          </div>
        </div>
      )}
    </div>
  )
}
