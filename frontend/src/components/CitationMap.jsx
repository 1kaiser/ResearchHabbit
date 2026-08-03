import { useRef, useEffect, useState } from 'react'
import './CitationMap.css'

// ── Constants ───────────────────────────────────────────────────────────────
const PAD        = 60
const MIN_R      = 5
const MAX_R      = 22
const SEED_R     = 24
const ENTER_DUR  = 480
const STAGGER    = 20
const CAM_LERP   = 0.12
const FONT       = "'Plus Jakarta Sans', sans-serif"

// Colors — extracted from ResearchRabbit's bundle
const C_SEED        = '#3b82f6'
const C_SEED_SHADOW = 'rgba(59,130,246,0.28)'
const C_EDGE        = '#ACB8C6'
const C_EDGE_HV     = '#2782F7'
const C_HALO        = 'rgba(149, 204, 255, 1)'
const C_LABEL       = '#363B47'
const C_AXIS        = '#9ca3af'

// ── Layout settings — matches RR's DEFAULT_LAYOUT_SETTINGS structure ─────────
const DEFAULT_LAYOUT = {
  x:             'date',    // 'date' | 'fedges' | 'bedges'
  y:             'fedges',  // 'date' | 'fedges' | 'bedges'
  size:          'fedges',  // 'static' | 'fedges' | 'bedges'
  interpolation: 'log',     // 'log' | 'linear'
  logBase:       4,
  arrows:        true,
  showAuthors:   false,     // show/hide author nodes
}

// Mode metadata (labels + descriptions — from RR's `layouts` object)
const MODE_META = {
  date:   { label: 'Publication Date', desc: 'Recent articles are generally more accurate than old articles', axisLabel: (rev) => rev ? 'Older publications' : 'More recently published' },
  fedges: { label: 'Cite Count',       desc: 'Articles with a high citation count have had more impact on their field.', axisLabel: (rev) => rev ? 'Fewer citations' : 'More citations' },
  bedges: { label: 'Ref Count',        desc: 'Articles with high reference counts are likely to be Review Articles.', axisLabel: (rev) => rev ? 'Fewer references' : 'More references' },
  static: { label: 'Fixed Size',       desc: 'All articles shown at the same size.' },
}

// ── Pure helpers ─────────────────────────────────────────────────────────────
function easeOut3(t)      { return 1 - Math.pow(1 - Math.min(t, 1), 3) }
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)) }

// Axis-aligned bounding box overlap test
function boxesOverlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x &&
         a.y < b.y + b.h && a.y + a.h > b.y
}

// RR-style label placement: try sides in order, skip if all collide.
// Returns array of {node, lx, ly, text} — call AFTER nodes are drawn.
function placeLabels(screens, inverse_z, ctx, elapsed) {
  const placed = []         // bounding boxes of accepted labels
  const results = []
  const PAD_L = 3 * inverse_z   // gap between node edge and label

  // seed first (highest priority), then by size desc
  const sorted = [...screens].sort((a, b) => {
    if (a._isSeed && !b._isSeed) return -1
    if (!a._isSeed && b._isSeed) return  1
    return b._r - a._r
  })

  for (const n of sorted) {
    const progress = easeOut3(clamp((elapsed - n._delay) / ENTER_DUR, 0, 1))
    if (progress <= 0.45) continue

    const last  = n._isAuthor
      ? (n._authorName || '').split(' ').at(-1)
      : (n.authors?.[0] || 'Unknown').split(' ').at(-1)
    const text  = n._isAuthor ? last : `${last}, ${n.year || '?'}`
    const fPx   = 10 * inverse_z
    ctx.font    = `${(n._isSeed || n._isAuthor) ? '600 ' : ''}${fPx}px ${FONT}`
    const tw    = ctx.measureText(text).width
    const th    = fPx * 1.2
    const r     = n._r * progress
    const gap   = r + PAD_L

    // Candidate positions: bottom, right, left, top
    const candidates = [
      { side: 'bottom', lx: n.sx - tw / 2, ly: n.sy + gap,      align: 'left' },
      { side: 'right',  lx: n.sx + gap,     ly: n.sy - th / 2,   align: 'left' },
      { side: 'left',   lx: n.sx - gap - tw, ly: n.sy - th / 2,  align: 'left' },
      { side: 'top',    lx: n.sx - tw / 2,  ly: n.sy - gap - th, align: 'left' },
    ]

    let chosen = null
    for (const c of candidates) {
      const box = { x: c.lx - 2, y: c.ly - 2, w: tw + 4, h: th + 4 }
      if (!placed.some(p => boxesOverlap(p, box))) {
        chosen = c
        placed.push(box)
        break
      }
    }
    if (!chosen) continue   // all sides blocked — skip label

    results.push({ n, text, lx: chosen.lx, ly: chosen.ly })
  }
  return results
}

function dataToCanvas(v, vMin, vMax, lo, hi) {
  if (vMax === vMin) return (lo + hi) / 2
  return lo + ((v - vMin) / (vMax - vMin)) * (hi - lo)
}

function hashJitter(str, salt = 0) {
  let h = salt * 31
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) & 0xfffffff
  return (h % 1000) / 1000
}

// Get a node's value for a given axis mode
function modeValue(n, mode) {
  if (mode === 'date')   return n.year || 0
  if (mode === 'fedges') return n.citation_count || 0
  if (mode === 'bedges') return n.reference_count || 0
  return 0
}

// Normalise value with log or linear interpolation (mirrors RR's applyLayoutSettingsToField)
function normalise(v, min, max, layout) {
  if (max === min) return 0.5
  if (layout.interpolation === 'log') {
    const base = layout.logBase || 4
    const logV   = Math.log(Math.max(v   - min + 1, 1)) / Math.log(base)
    const logMax = Math.log(Math.max(max - min + 1, 1)) / Math.log(base)
    return logMax === 0 ? 0.5 : clamp(logV / logMax, 0, 1)
  }
  return clamp((v - min) / (max - min), 0, 1)
}

// ── Build layout ─────────────────────────────────────────────────────────────
function buildLayout(nodes, seedId, layout) {
  if (!nodes.length) return { nodes: [], xMin: 0, xMax: 1, yMin: 0, yMax: 1 }

  const xVals = nodes.map(n => modeValue(n, layout.x))
  const yVals = nodes.map(n => modeValue(n, layout.y))
  const sVals = nodes.map(n => modeValue(n, layout.size === 'static' ? 'fedges' : layout.size))

  const xMin = Math.min(...xVals), xMax = Math.max(...xVals)
  const yMin = Math.min(...yVals), yMax = Math.max(...yVals)
  const sMax = Math.max(...sVals, 1)

  const laid = nodes.map((n, i) => {
    const xv = modeValue(n, layout.x)
    const yv = modeValue(n, layout.y)
    const sv = layout.size === 'static' ? 1 : modeValue(n, layout.size)

    const jx = (hashJitter(n.id, 0) - 0.5) * 0.02
    const jy = (hashJitter(n.id, 1) - 0.5) * 0.02

    const nx = normalise(xv, xMin, xMax, layout) + jx
    const ny = normalise(yv, yMin, yMax, layout) + jy

    let r
    if (n.id === seedId) {
      r = SEED_R
    } else if (layout.size === 'static') {
      r = (MIN_R + MAX_R) / 2
    } else {
      r = Math.round(MIN_R + (Math.log1p(sv) / Math.log1p(sMax)) * (MAX_R - MIN_R))
    }

    return {
      ...n,
      _r    : r,
      _nx   : nx,  // normalised x [0..1]
      _ny   : ny,  // normalised y [0..1]  (high = more citations = top of screen, so inverted on draw)
      _delay: i * STAGGER,
      _isSeed: n.id === seedId,
    }
  })

  // ── Author nodes — placed in a ring around papers' centroid (RR behaviour) ──
  // Collect top authors by paper count (max 8, to avoid clutter)
  const authorMap = {}  // name → { count, paperId[] }
  nodes.forEach(n => {
    (n.authors || []).slice(0, 3).forEach(a => {
      const name = a.trim()
      if (!name) return
      if (!authorMap[name]) authorMap[name] = { count: 0, papers: [] }
      authorMap[name].count++
      authorMap[name].papers.push(n.id)
    })
  })
  const topAuthors = Object.entries(authorMap)
    .filter(([, v]) => v.count >= 2)          // only authors appearing in 2+ papers
    .sort(([, a], [, b]) => b.count - a.count)
    .slice(0, 8)

  // Centroid of all paper nodes (in normalised space)
  const cx = laid.reduce((s, n) => s + n._nx, 0) / (laid.length || 1)
  const cy = laid.reduce((s, n) => s + n._ny, 0) / (laid.length || 1)
  const ringR = 0.38   // ring radius in normalised space

  const authorNodes = topAuthors.map(([name, meta], i) => {
    const angle = (Math.PI * 2 * i) / topAuthors.length - Math.PI / 2
    return {
      id       : `__author__${name}`,
      _isAuthor: true,
      _isSeed  : false,
      _authorName: name,
      _authorPapers: meta.papers,
      _r       : 10,
      _nx      : cx + Math.cos(angle) * ringR,
      _ny      : cy + Math.sin(angle) * ringR,
      _delay   : (laid.length + i) * STAGGER,
    }
  })

  if (!layout.showAuthors) return { nodes: laid, xMin, xMax, yMin, yMax }
  return { nodes: [...laid, ...authorNodes], xMin, xMax, yMin, yMax }
}

// ── Map Settings Panel ───────────────────────────────────────────────────────
const POSITION_OPTIONS = ['date', 'fedges', 'bedges']
const SIZE_OPTIONS     = ['static', 'fedges', 'bedges']

function MapSettingsPanel({ layout, onChange, onClose }) {
  const [tab, setTab] = useState('y-axis')

  function setMode(axis, mode) {
    onChange({ ...layout, [axis]: mode })
  }

  function renderAxisTab(axis) {
    const options = POSITION_OPTIONS
    const current = layout[axis]
    return (
      <div className="msp-body">
        {options.map(opt => (
          <label key={opt} className={`msp-option ${current === opt ? 'msp-option-active' : ''}`}
            onClick={() => setMode(axis, opt)}>
            <span className="msp-radio" />
            <div>
              <div className="msp-option-label">{MODE_META[opt].label}</div>
              <div className="msp-option-desc">{MODE_META[opt].desc}</div>
            </div>
          </label>
        ))}
        {(current === 'fedges' || current === 'bedges') && (
          <div className="msp-interp">
            <div className="msp-interp-row">
              <span className="msp-interp-label">Interpolation</span>
              <div className="msp-interp-btns">
                {['linear', 'log'].map(m => (
                  <button key={m}
                    className={`msp-interp-btn ${layout.interpolation === m ? 'msp-interp-btn-active' : ''}`}
                    onClick={() => onChange({ ...layout, interpolation: m })}
                  >{m === 'log' ? 'Logarithmic' : 'Linear'}</button>
                ))}
              </div>
            </div>
            {layout.interpolation === 'log' && (
              <div className="msp-interp-row">
                <span className="msp-interp-label">Log base</span>
                <div className="msp-interp-btns">
                  {[2, 4, 8].map(b => (
                    <button key={b}
                      className={`msp-interp-btn ${layout.logBase === b ? 'msp-interp-btn-active' : ''}`}
                      onClick={() => onChange({ ...layout, logBase: b })}
                    >{b}</button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    )
  }

  function renderSizeTab() {
    const current = layout.size
    return (
      <div className="msp-body">
        {SIZE_OPTIONS.map(opt => (
          <label key={opt} className={`msp-option ${current === opt ? 'msp-option-active' : ''}`}
            onClick={() => onChange({ ...layout, size: opt })}>
            <span className="msp-radio" />
            <div>
              <div className="msp-option-label">{MODE_META[opt].label}</div>
              <div className="msp-option-desc">{MODE_META[opt].desc}</div>
            </div>
          </label>
        ))}
      </div>
    )
  }

  function renderAdvancedTab() {
    return (
      <div className="msp-body">
        <div className="msp-adv-row">
          <span className="msp-adv-label">Show arrows</span>
          <button
            className={`msp-toggle ${layout.arrows ? 'msp-toggle-on' : ''}`}
            onClick={() => onChange({ ...layout, arrows: !layout.arrows })}
          >
            <span className="msp-toggle-knob" />
          </button>
        </div>
        <div className="msp-adv-row">
          <span className="msp-adv-label">Show author nodes</span>
          <button
            className={`msp-toggle ${layout.showAuthors ? 'msp-toggle-on' : ''}`}
            onClick={() => onChange({ ...layout, showAuthors: !layout.showAuthors })}
          >
            <span className="msp-toggle-knob" />
          </button>
        </div>
      </div>
    )
  }

  const TABS = [
    { id: 'x-axis', label: 'X Axis' },
    { id: 'y-axis', label: 'Y Axis' },
    { id: 'size',   label: 'Size'   },
    { id: 'advanced', label: 'Advanced' },
  ]

  const isDefault = JSON.stringify(layout) === JSON.stringify(DEFAULT_LAYOUT)

  return (
    <div className="map-settings-panel">
      <div className="msp-header">
        <div className="msp-tabs">
          {TABS.map(t => (
            <button key={t.id}
              className={`msp-tab ${tab === t.id ? 'msp-tab-active' : ''}`}
              onClick={() => setTab(t.id)}
            >{t.label}</button>
          ))}
        </div>
        <button className="icon-btn msp-close" onClick={onClose}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <path d="M18 6 6 18M6 6l12 12"/>
          </svg>
        </button>
      </div>

      {tab === 'x-axis'    && renderAxisTab('x')}
      {tab === 'y-axis'    && renderAxisTab('y')}
      {tab === 'size'      && renderSizeTab()}
      {tab === 'advanced'  && renderAdvancedTab()}

      <div className="msp-footer">
        <button
          className="msp-reset"
          disabled={isDefault}
          onClick={() => onChange({ ...DEFAULT_LAYOUT })}
        >Reset to defaults</button>
      </div>
    </div>
  )
}

// ── Component ─────────────────────────────────────────────────────────────────
export default function CitationMap({ nodes, seedId, onSelect, exploreEdges, expandedIds, loadingIds, onExpand }) {
  const isExploreMode = !!exploreEdges
  const canvasRef  = useRef(null)
  const rafRef     = useRef(null)
  const layoutRef  = useRef({ nodes: [], xMin: 0, xMax: 1, yMin: 0, yMax: 1 })
  const camRef     = useRef({ x: 0, y: 0, z: 1 })
  const camTgtRef  = useRef({ x: 0, y: 0, z: 1 })
  const t0Ref      = useRef(performance.now())
  const dragRef    = useRef(null)
  const hoverRef   = useRef(null)
  const isDragging = useRef(false)
  const [tooltip, setTooltip]         = useState(null)
  const [mapLayout, setMapLayout]     = useState(DEFAULT_LAYOUT)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const mapLayoutRef    = useRef(mapLayout)
  const exploreEdgesRef = useRef(exploreEdges)
  const expandedIdsRef  = useRef(expandedIds)
  const loadingIdsRef   = useRef(loadingIds)

  useEffect(() => { mapLayoutRef.current    = mapLayout    }, [mapLayout])
  useEffect(() => { exploreEdgesRef.current = exploreEdges; startLoop() }, [exploreEdges])
  useEffect(() => { expandedIdsRef.current  = expandedIds;  startLoop() }, [expandedIds])
  useEffect(() => { loadingIdsRef.current   = loadingIds;   startLoop() }, [loadingIds])

  // ── Layout rebuild ────────────────────────────────────────────────────────
  useEffect(() => {
    layoutRef.current  = buildLayout(nodes, seedId, mapLayout)
    t0Ref.current      = performance.now()
    camRef.current     = { x: 0, y: 0, z: 1 }
    camTgtRef.current  = { x: 0, y: 0, z: 1 }
    startLoop()
    return stopLoop
  }, [nodes, seedId, mapLayout])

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
    const W = canvas.width, H = canvas.height

    const cam = camRef.current, tgt = camTgtRef.current
    const dx = tgt.x - cam.x, dy = tgt.y - cam.y, dz = tgt.z - cam.z
    const settled = Math.abs(dx) < 0.15 && Math.abs(dy) < 0.15 && Math.abs(dz) < 0.005
    if (!settled) { cam.x += dx * CAM_LERP; cam.y += dy * CAM_LERP; cam.z += dz * CAM_LERP }
    else          { cam.x = tgt.x; cam.y = tgt.y; cam.z = tgt.z }

    const now     = performance.now()
    const elapsed = now - t0Ref.current
    const { nodes: laid } = layoutRef.current
    const lastDelay  = (laid.length - 1) * STAGGER + ENTER_DUR
    const enterDone  = elapsed > lastDelay

    drawFrame(ctx, W, H, laid, elapsed)
    return settled && enterDone
  }

  // ── Draw one frame ────────────────────────────────────────────────────────
  function drawFrame(ctx, W, H, laid, elapsed) {
    ctx.clearRect(0, 0, W, H)

    // Subtle background gradient
    const grad = ctx.createRadialGradient(W * 0.75, H * 0.15, 0, W * 0.5, H * 0.5, W * 0.8)
    grad.addColorStop(0, 'rgba(219,234,254,0.22)')
    grad.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, W, H)

    const lo_x = PAD + 16, hi_x = W - PAD
    const lo_y = H - PAD - 16, hi_y = PAD + 8
    const { x: cx, y: cy, z } = camRef.current
    const layout = mapLayoutRef.current

    // ── Axis labels (screen space) ──
    ctx.fillStyle = C_AXIS
    ctx.font      = `11px ${FONT}`
    ctx.textAlign = 'center'

    // X-axis tick labels (only for date mode)
    if (layout.x === 'date') {
      const { xMin, xMax } = layoutRef.current
      const yearStep = Math.max(1, Math.ceil((xMax - xMin) / 7))
      for (let yr = Math.ceil(xMin); yr <= xMax; yr += yearStep) {
        const nx = clamp((yr - xMin) / (xMax - xMin), 0, 1)
        const sx = dataToCanvas(nx, 0, 1, lo_x, hi_x) * z + cx
        ctx.fillText(yr, sx, H - 12)
      }
    }

    // X-axis bottom label
    ctx.fillText(`← ${MODE_META[layout.x].axisLabel(false)} →`, W / 2, H - 2)

    // Y-axis label (rotated)
    ctx.save()
    ctx.translate(12, H / 2)
    ctx.rotate(-Math.PI / 2)
    ctx.fillText(`${MODE_META[layout.y].axisLabel(false)} →`, 0, 0)
    ctx.restore()

    ctx.save()
    ctx.translate(cx, cy)
    ctx.scale(z, z)

    // Canvas coords for all nodes (Y inverted: high value = top of canvas)
    const screens = laid.map(n => ({
      ...n,
      sx: dataToCanvas(n._nx, 0, 1, lo_x, hi_x),
      sy: dataToCanvas(1 - n._ny, 0, 1, lo_y, hi_y), // invert Y so more = higher up
    }))

    const inverse_z = 1 / z

    // ── Author→paper edges (drawn under everything) ──
    const authors = screens.filter(n => n._isAuthor)
    authors.forEach(a => {
      const t = easeOut3(clamp((elapsed - a._delay) / ENTER_DUR, 0, 1))
      if (t <= 0) return
      ;(a._authorPapers || []).forEach(pid => {
        const p = screens.find(n => n.id === pid)
        if (!p) return
        ctx.globalAlpha = t * 0.3
        ctx.beginPath()
        ctx.moveTo(a.sx, a.sy)
        ctx.lineTo(p.sx, p.sy)
        ctx.strokeStyle = '#94a3b8'
        ctx.lineWidth   = 0.8 * inverse_z
        ctx.setLineDash([3 * inverse_z, 3 * inverse_z])
        ctx.stroke()
        ctx.setLineDash([])
      })
    })
    ctx.globalAlpha = 1

    // ── Paper edges ──
    const screenMap = new Map(screens.map(n => [n.id, n]))
    const _exploreEdges = exploreEdgesRef.current
    const _expandedIds  = expandedIdsRef.current
    const _loadingIds   = loadingIdsRef.current
    const edgePairs = isExploreMode
      ? (_exploreEdges || [])
      : screens.filter(n => !n._isSeed && !n._isAuthor).map(n => ({
          from: seedId, to: n.id,
        }))

    edgePairs.forEach(({ from, to }) => {
      const fromN = screenMap.get(from), toN = screenMap.get(to)
      if (!fromN || !toN) return
      const tFrom = easeOut3(clamp((elapsed - (fromN._delay || 0)) / ENTER_DUR, 0, 1))
      const tTo   = easeOut3(clamp((elapsed - (toN._delay   || 0)) / ENTER_DUR, 0, 1))
      const t     = Math.min(tFrom, tTo)
      if (t <= 0) return
      const isHv = toN.id === hoverRef.current || fromN.id === hoverRef.current
      ctx.globalAlpha = t * (isHv ? 0.85 : 0.55)
      ctx.beginPath()
      ctx.moveTo(fromN.sx, fromN.sy)
      ctx.lineTo(toN.sx, toN.sy)
      ctx.strokeStyle = isHv ? C_EDGE_HV : C_EDGE
      ctx.lineWidth   = (isHv ? 1.5 : 1) * inverse_z
      ctx.stroke()

      // Arrow head
      if (layout.arrows && t > 0.6) {
        const dx = toN.sx - fromN.sx, dy = toN.sy - fromN.sy
        const len = Math.hypot(dx, dy)
        if (len < 1) return
        const ux = dx / len, uy = dy / len
        const tipX = toN.sx - ux * (toN._r + 2) * inverse_z
        const tipY = toN.sy - uy * (toN._r + 2) * inverse_z
        const arrowLen = 8 * inverse_z, arrowW = 4 * inverse_z
        const px = -uy, py = ux
        ctx.beginPath()
        ctx.moveTo(tipX, tipY)
        ctx.lineTo(tipX - ux * arrowLen + px * arrowW, tipY - uy * arrowLen + py * arrowW)
        ctx.lineTo(tipX - ux * arrowLen - px * arrowW, tipY - uy * arrowLen - py * arrowW)
        ctx.closePath()
        ctx.fillStyle   = isHv ? C_EDGE_HV : C_EDGE
        ctx.globalAlpha = t * (isHv ? 0.85 : 0.55)
        ctx.fill()
      }
    })
    ctx.globalAlpha = 1

    // ── Nodes ──
    screens.forEach(n => {
      const progress = easeOut3(clamp((elapsed - n._delay) / ENTER_DUR, 0, 1))
      if (progress <= 0) return
      const isHv = n.id === hoverRef.current
      const r    = n._r * progress
      const sx   = n.sx, sy = n.sy

      ctx.save()
      ctx.globalAlpha = 1

      // destination-out: punch clean hole (RR technique)
      ctx.beginPath()
      ctx.arc(sx, sy, r + 4 * inverse_z, 0, Math.PI * 2)
      ctx.globalCompositeOperation = 'destination-out'
      ctx.fillStyle = '#000'
      ctx.fill()
      ctx.globalCompositeOperation = 'source-over'

      ctx.globalAlpha = progress

      if (isHv) {
        ctx.strokeStyle = C_HALO
        ctx.lineWidth   = 2 * inverse_z
        ctx.beginPath()
        ctx.arc(sx, sy, r + 6 * inverse_z, 0, Math.PI * 2)
        ctx.stroke()
      }

      if (n._isAuthor) {
        // Author node: teal filled circle with a small person icon
        ctx.beginPath()
        ctx.arc(sx, sy, r, 0, Math.PI * 2)
        ctx.fillStyle = isHv ? '#0d9488' : '#14b8a6'
        ctx.fill()
        // Simple person silhouette drawn scaled into the circle
        ctx.fillStyle = '#fff'
        const s = r * 0.5
        ctx.beginPath()
        ctx.arc(sx, sy - s * 0.6, s * 0.5, 0, Math.PI * 2)  // head
        ctx.fill()
        ctx.beginPath()
        ctx.ellipse(sx, sy + s * 0.35, s * 0.6, s * 0.7, 0, 0, Math.PI * 2)  // body
        ctx.fill()
      } else if (isExploreMode && !n._isSeed && !n._isAuthor) {
        const isExpanded = _expandedIds?.has(n.id)
        const isLoading  = _loadingIds?.has(n.id)
        if (isLoading) {
          // pulsing teal ring while loading
          const pulse = 0.5 + 0.5 * Math.sin(elapsed / 300)
          ctx.strokeStyle = `rgba(20,184,166,${0.5 + 0.4 * pulse})`
          ctx.lineWidth   = 2 * inverse_z
          ctx.setLineDash([4 * inverse_z, 4 * inverse_z])
          ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.stroke()
          ctx.setLineDash([])
        } else if (isExpanded) {
          // expanded: solid dark fill — user already explored it
          ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2)
          ctx.fillStyle = '#374151'; ctx.fill()
        } else {
          // unexpanded: dashed ring — click to expand
          ctx.strokeStyle = isHv ? C_HALO : '#6b7280'
          ctx.lineWidth   = (isHv ? 2 : 1.5) * inverse_z
          ctx.setLineDash(isHv ? [] : [4 * inverse_z, 3 * inverse_z])
          ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.stroke()
          ctx.setLineDash([])
          // "+" hint on hover
          if (isHv) {
            ctx.fillStyle = '#6b7280'
            ctx.font      = `bold ${r * 1.2 * inverse_z}px ${FONT}`
            ctx.textAlign = 'center'
            ctx.textBaseline = 'middle'
            ctx.fillText('+', sx, sy)
          }
        }
      } else if (n._isSeed) {
        ctx.shadowColor = C_SEED_SHADOW
        ctx.shadowBlur  = 14
        ctx.beginPath()
        ctx.arc(sx, sy, r, 0, Math.PI * 2)
        ctx.fillStyle = C_SEED
        ctx.fill()
        ctx.shadowBlur = 0
      } else {
        ctx.strokeStyle = isHv ? C_HALO : 'black'
        ctx.lineWidth   = (isHv ? 2 : 1.5) * inverse_z
        ctx.beginPath()
        ctx.arc(sx, sy, r, 0, Math.PI * 2)
        ctx.stroke()
      }

      ctx.globalAlpha = 1
      ctx.restore()
    })

    // ── Labels (collision-free, drawn after all nodes) ──
    const labelList = placeLabels(screens, inverse_z, ctx, elapsed)
    ctx.textBaseline = 'top'
    ctx.textAlign    = 'left'
    for (const { n, text, lx, ly } of labelList) {
      const fPx = 10 * inverse_z
      ctx.font        = `${(n._isSeed || n._isAuthor) ? '600 ' : ''}${fPx}px ${FONT}`
      ctx.shadowColor = 'rgba(255,255,255,0.95)'
      ctx.shadowBlur  = 4 * inverse_z
      ctx.fillStyle   = n._isAuthor ? '#0f766e' : n._isSeed ? C_SEED : C_LABEL
      ctx.fillText(text, lx, ly)
      ctx.shadowBlur = 0
    }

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

  // ── Non-passive wheel (React's onWheel is passive — preventDefault ignored) ──
  const onWheelRef = useRef(null)
  onWheelRef.current = onWheel
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const handler = (e) => onWheelRef.current(e)
    canvas.addEventListener('wheel', handler, { passive: false })
    return () => canvas.removeEventListener('wheel', handler)
  }, [])

  // ── Hit test ──────────────────────────────────────────────────────────────
  function hitTest(clientX, clientY) {
    const canvas = canvasRef.current
    if (!canvas) return null
    const rect = canvas.getBoundingClientRect()
    const { x: cx, y: cy, z } = camRef.current
    const { nodes: laid } = layoutRef.current
    const W = canvas.width, H = canvas.height
    const lo_x = PAD + 16, hi_x = W - PAD
    const lo_y = H - PAD - 16, hi_y = PAD + 8
    const mx = (clientX - rect.left - cx) / z
    const my = (clientY - rect.top  - cy) / z
    for (const n of [...laid].reverse()) {
      if (n._isAuthor) continue
      const sx = dataToCanvas(n._nx, 0, 1, lo_x, hi_x)
      const sy = dataToCanvas(1 - n._ny, 0, 1, lo_y, hi_y)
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
    if (!n) return
    if (isExploreMode && !expandedIds?.has(n.id) && onExpand) {
      onExpand(n)
    } else {
      onSelect(n)
    }
  }

  function onWheel(e) {
    e.preventDefault()
    const factor = e.deltaY < 0 ? 1.12 : 0.88
    const canvas = canvasRef.current
    const rect   = canvas.getBoundingClientRect()
    const mx = e.clientX - rect.left, my = e.clientY - rect.top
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
      />

      {/* ── Settings panel ── */}
      {settingsOpen && (
        <MapSettingsPanel
          layout={mapLayout}
          onChange={setMapLayout}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {/* ── Controls ── */}
      <div className="map-controls">
        <button
          className={`icon-btn map-ctrl-btn ${settingsOpen ? 'map-ctrl-btn-active' : ''}`}
          onClick={() => setSettingsOpen(v => !v)}
          title="Layout settings"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/>
            <line x1="4" y1="18" x2="20" y2="18"/>
            <circle cx="9"  cy="6"  r="2" fill="currentColor" stroke="none"/>
            <circle cx="15" cy="12" r="2" fill="currentColor" stroke="none"/>
            <circle cx="9"  cy="18" r="2" fill="currentColor" stroke="none"/>
          </svg>
        </button>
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
