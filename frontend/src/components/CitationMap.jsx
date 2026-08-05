import { useRef, useEffect, useState, forwardRef } from 'react'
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
// Alpha multiplier for nodes/edges/labels NOT connected to the hovered node —
// dims them (doesn't hide them) so the hovered node's neighborhood stands out.
const HOVER_DIM  = 0.18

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

// Round a fractional year gap up to a human-friendly tick step
function pickNiceStep(raw) {
  const steps = [1, 2, 5, 10, 20, 25, 50, 100]
  for (const s of steps) if (s >= raw) return s
  return Math.ceil(raw / 100) * 100
}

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

// ── Fit-to-content camera ────────────────────────────────────────────────────
// Computes the pan/zoom that centers the actual node bounding box in the
// canvas, instead of always sitting at the identity {x:0,y:0,z:1} transform.
// Real paper data often clusters tightly (e.g. citation counts within a
// narrow band once log-compressed), which left the graph looking small and
// off-center at the default transform — this scales it up and centers it.
const FIT_PAD  = 70    // breathing room around the content bbox, in canvas px
const FIT_ZMIN = 0.35  // don't shrink huge/sparse graphs below this
const FIT_ZMAX = 2.2   // don't zoom in absurdly for a lone node or two

// The map canvas fills its whole workspace, but sidebar/list/detail cards float
// on top of it (see App.jsx's map-overlay-* elements) and visually cover part
// of it. Measure whichever of those are actually mounted right now so a fit
// centers content in the space the user can actually see, not the full canvas.
function measureOverlayInsets(canvas) {
  if (!canvas) return { left: 0, right: 0 }
  const canvasRect = canvas.getBoundingClientRect()
  const workspace = canvas.closest('.map-workspace')
  if (!workspace) return { left: 0, right: 0 }
  let left = 0, right = 0
  workspace.querySelectorAll(':scope > .map-overlay').forEach(el => {
    const r = el.getBoundingClientRect()
    if (r.left - canvasRect.left < 40)      left  = Math.max(left,  r.right - canvasRect.left)
    if (canvasRect.right - r.right < 40)    right = Math.max(right, canvasRect.right - r.left)
  })
  return { left: Math.max(left, 0), right: Math.max(right, 0) }
}

function fitCameraToNodes(laid, W, H, insetLeft = 0, insetRight = 0) {
  if (!laid?.length || !W || !H) return { x: 0, y: 0, z: 1 }
  const lo_x = PAD + 16, hi_x = W - PAD
  const lo_y = H - PAD - 16, hi_y = PAD + 8
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  laid.forEach(n => {
    const sx = dataToCanvas(n._nx, 0, 1, lo_x, hi_x)
    const sy = dataToCanvas(1 - n._ny, 0, 1, lo_y, hi_y)
    const r  = (n._r || MIN_R) + 20   // leave room for the node's label
    if (sx - r < minX) minX = sx - r
    if (sx + r > maxX) maxX = sx + r
    if (sy - r < minY) minY = sy - r
    if (sy + r > maxY) maxY = sy + r
  })
  const contentW = Math.max(maxX - minX, 1)
  const contentH = Math.max(maxY - minY, 1)
  const availW   = Math.max(W - insetLeft - insetRight - FIT_PAD * 2, 1)
  const availH   = Math.max(H - FIT_PAD * 2, 1)
  const z  = clamp(Math.min(availW / contentW, availH / contentH), FIT_ZMIN, FIT_ZMAX)
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2
  // Center within the visible region (between the insets), not the full canvas
  const visibleCenterX = insetLeft + (W - insetLeft - insetRight) / 2
  return { x: visibleCenterX - cx * z, y: H / 2 - cy * z, z }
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
  if (!nodes.length) return { nodes: [], xMin: 0, xMax: 1, yMin: 0, yMax: 1, xRankMap: null }

  const xVals = nodes.map(n => modeValue(n, layout.x))
  const yVals = nodes.map(n => modeValue(n, layout.y))
  const sVals = nodes.map(n => modeValue(n, layout.size === 'static' ? 'fedges' : layout.size))

  const xMin = Math.min(...xVals), xMax = Math.max(...xVals)
  const yMin = Math.min(...yVals), yMax = Math.max(...yVals)
  const sMax = Math.max(...sVals, 1)

  // ── Rank-based X positions (default when x='date' and not explicitly linear) ──
  // Rank spacing: papers sorted by year get evenly-spaced positions [0..1].
  // A lone 1994 paper alongside 15 from 2012 won't push everything far right.
  // Switching interpolation to 'linear' in settings gives true equal-year spacing.
  const useXRank = layout.x === 'date' && layout.interpolation !== 'linear'
  let xRanks = null, xRankMap = null
  if (useXRank && xVals.length > 0) {
    const n = xVals.length
    const indexed = xVals.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v || a.i - b.i)
    xRanks = new Array(n)
    indexed.forEach(({ i }, rank) => { xRanks[i] = n > 1 ? rank / (n - 1) : 0.5 })
    // Year → average rank position (for axis tick placement)
    const yearGroups = {}
    indexed.forEach(({ v }, rank) => {
      if (!yearGroups[v]) yearGroups[v] = []
      yearGroups[v].push(n > 1 ? rank / (n - 1) : 0.5)
    })
    xRankMap = new Map(Object.entries(yearGroups).map(([yr, ranks]) => [
      Number(yr), ranks.reduce((a, b) => a + b, 0) / ranks.length,
    ]))
  }

  const laid = nodes.map((n, i) => {
    const xv = modeValue(n, layout.x)
    const yv = modeValue(n, layout.y)
    const sv = layout.size === 'static' ? 1 : modeValue(n, layout.size)

    const jx = (hashJitter(n.id, 0) - 0.5) * 0.02
    const jy = (hashJitter(n.id, 1) - 0.5) * 0.02

    // X: rank-based by default (date), linear when user picks Linear interpolation
    const nx = useXRank && xRanks
      ? clamp(xRanks[i] + jx, 0, 1)
      : normalise(xv, xMin, xMax, { ...layout, interpolation: 'linear' }) + jx
    // Y: log interpolation for citation counts (compresses huge ranges), linear for date
    const yLayout = layout.y === 'date' ? { ...layout, interpolation: 'linear' } : layout
    const ny = normalise(yv, yMin, yMax, yLayout) + jy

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

  // ── Cross-reference edges between nodes in this set ──────────────────────
  // Each paper carries referenced_works[] from OpenAlex. If two papers in the
  // current set cite each other we draw a lighter cross-edge between them.
  const nodeIdSet = new Set(nodes.filter(n => !n._isAuthor).map(n => n.id))
  const crossEdges = []
  nodes.forEach(n => {
    if (n._isAuthor) return
    ;(n.referenced_works || []).forEach(refId => {
      if (refId !== n.id && nodeIdSet.has(refId)) {
        crossEdges.push({ from: n.id, to: refId, isCross: true })
      }
    })
  })

  if (!layout.showAuthors) return { nodes: laid, xMin, xMax, yMin, yMax, xRankMap, crossEdges }
  return { nodes: [...laid, ...authorNodes], xMin, xMax, yMin, yMax, xRankMap, crossEdges }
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

// ── Tooltip drill panel ───────────────────────────────────────────────────────
function DirRow({ label, dirState, direction, paper, onDrillSelect }) {
  const s = dirState?.status
  const cls = s === 'done' ? 'done' : s === 'loading' ? 'loading' : 'error'
  const count = s === 'done' && dirState.total > 0 ? ` (${dirState.total.toLocaleString()})` : s === 'loading' ? '…' : ''
  const icon  = s === 'loading' ? '⟳' : s === 'done' ? '✓' : '✗'
  return (
    <div className="tooltip-dir-row">
      <span className={`tooltip-dir-label ${cls}`}>{icon} {label}{count}</span>
      {s === 'done' && (
        <button
          className="tooltip-dir-btn"
          onClick={e => { e.stopPropagation(); onDrillSelect?.(paper, direction) }}
        >View →</button>
      )}
    </div>
  )
}

function TooltipDrillPanel({ pnd, paper, onDrillSelect }) {
  if (!pnd) {
    return <div className="tooltip-drill tooltip-drill-hint">Click to fetch both directions</div>
  }
  return (
    <div className="tooltip-dir-panel">
      <DirRow label="Cited by"   dirState={pnd.citations} direction="citations" paper={paper} onDrillSelect={onDrillSelect} />
      <DirRow label="References" dirState={pnd.refs}      direction="refs"      paper={paper} onDrillSelect={onDrillSelect} />
    </div>
  )
}

// ── Component ─────────────────────────────────────────────────────────────────
const CitationMap = forwardRef(function CitationMap(
  { nodes, seedId, onSelect, exploreEdges, expandedIds, loadingIds, onExpand,
    drillLoadingIds, drillDoneIds, drillErrorIds, pendingDrillNodes, onDrillSelect,
    externalHoverId },
  fwdRef
) {
  const isExploreMode = !!exploreEdges
  const canvasRef  = useRef(null)
  const rafRef     = useRef(null)
  const layoutRef  = useRef({ nodes: [], xMin: 0, xMax: 1, yMin: 0, yMax: 1, xRankMap: null, crossEdges: [] })
  const camRef     = useRef({ x: 0, y: 0, z: 1 })
  const camTgtRef  = useRef({ x: 0, y: 0, z: 1 })
  const t0Ref      = useRef(performance.now())
  const dragRef    = useRef(null)
  const hoverRef   = useRef(null)          // mouse-driven hover (canvas hit-test)
  const externalHoverIdRef = useRef(null)  // hover driven from outside (e.g. sidebar list row)
  const isDragging = useRef(false)
  const [tooltip, setTooltip]         = useState(null)
  const [tooltipPinned, setTooltipPinned] = useState(false)
  const tooltipPinnedRef = useRef(false)
  const [mapLayout, setMapLayout]     = useState(DEFAULT_LAYOUT)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const mapLayoutRef       = useRef(mapLayout)
  const exploreEdgesRef    = useRef(exploreEdges)
  const expandedIdsRef     = useRef(expandedIds)
  const loadingIdsRef      = useRef(loadingIds)
  const drillLoadingIdsRef   = useRef(drillLoadingIds)
  const drillDoneIdsRef      = useRef(drillDoneIds)
  const drillErrorIdsRef     = useRef(drillErrorIds)
  const pendingDrillNodesRef = useRef(pendingDrillNodes)
  const arrowHitZonesRef     = useRef([])

  useEffect(() => { mapLayoutRef.current    = mapLayout    }, [mapLayout])
  useEffect(() => { exploreEdgesRef.current = exploreEdges; startLoop() }, [exploreEdges])
  useEffect(() => { expandedIdsRef.current  = expandedIds;  startLoop() }, [expandedIds])
  useEffect(() => { loadingIdsRef.current   = loadingIds;   startLoop() }, [loadingIds])
  useEffect(() => { drillLoadingIdsRef.current = drillLoadingIds; startLoop() }, [drillLoadingIds])
  useEffect(() => { drillDoneIdsRef.current    = drillDoneIds;    startLoop() }, [drillDoneIds])
  useEffect(() => { drillErrorIdsRef.current   = drillErrorIds;   startLoop() }, [drillErrorIds])
  useEffect(() => { externalHoverIdRef.current = externalHoverId ?? null; startLoop() }, [externalHoverId])
  useEffect(() => { pendingDrillNodesRef.current = pendingDrillNodes }, [pendingDrillNodes])

  // ── Layout rebuild ────────────────────────────────────────────────────────
  useEffect(() => {
    const built = buildLayout(nodes, seedId, mapLayout)
    layoutRef.current  = built
    t0Ref.current      = performance.now()
    camRef.current     = { x: 0, y: 0, z: 1 }
    // Camera eases from identity into the fitted/centered position as the
    // nodes fade in, instead of snapping straight there.
    const canvas = canvasRef.current
    const { left, right } = measureOverlayInsets(canvas)
    camTgtRef.current = canvas
      ? fitCameraToNodes(built.nodes, canvas.offsetWidth, canvas.offsetHeight, left, right)
      : { x: 0, y: 0, z: 1 }
    // Clear any stale pinned tooltip from the previous paper set
    setTooltip(null)
    setTooltipPinned(false)
    tooltipPinnedRef.current = false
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
    const hasLoadingNodes = (loadingIdsRef.current?.size > 0) || (drillLoadingIdsRef.current?.size > 0)

    drawFrame(ctx, W, H, laid, elapsed)
    return settled && enterDone && !hasLoadingNodes
  }

  // ── Draw one frame ────────────────────────────────────────────────────────
  function drawFrame(ctx, W, H, laid, elapsed) {
    ctx.clearRect(0, 0, W, H)
    // Leave canvas transparent — background provided by CSS on .citation-map or .map-workspace

    const lo_x = PAD + 16, hi_x = W - PAD
    const lo_y = H - PAD - 16, hi_y = PAD + 8
    const { x: cx, y: cy, z } = camRef.current
    const layout = mapLayoutRef.current

    // ── Axis labels (screen space) ──
    ctx.fillStyle = C_AXIS
    ctx.font      = `11px ${FONT}`
    ctx.textAlign = 'center'

    // X-axis tick labels — rank-based (default) or linear (when user picks Linear)
    if (layout.x === 'date') {
      const { xMin, xMax, xRankMap } = layoutRef.current
      const useRank = !!xRankMap  // rank mode when xRankMap present

      if (useRank) {
        // Rank mode: tick at each unique year using its average rank position
        const years = [...xRankMap.entries()].sort((a, b) => a[0] - b[0])
        let lastScreenX = -Infinity
        const minSpacing = 55  // px between labels
        for (const [yr, rankPos] of years) {
          const screenX = (lo_x + rankPos * (hi_x - lo_x)) * z + cx
          if (screenX < 0 || screenX > W) continue
          if (screenX - lastScreenX < minSpacing) continue
          ctx.fillStyle = 'rgba(156,163,175,0.6)'
          ctx.fillRect(Math.round(screenX), H - PAD - 2, 1, 6)
          ctx.fillStyle = C_AXIS
          ctx.fillText(yr, screenX, H - PAD + 10)
          lastScreenX = screenX
        }
      } else if (xMax > xMin) {
        // Linear mode: zoom-aware equal-year ticks
        const pixPerYear = (hi_x - lo_x) * z / (xMax - xMin)
        const step = pickNiceStep(65 / pixPerYear)
        const toYear = (sx) => xMin + (((sx - cx) / z - lo_x) / (hi_x - lo_x)) * (xMax - xMin)
        const yrLeft  = Math.floor(toYear(0) / step) * step
        const yrRight = Math.ceil (toYear(W) / step) * step + step
        for (let yr = yrLeft; yr <= yrRight; yr += step) {
          const screenX = (lo_x + ((yr - xMin) / (xMax - xMin)) * (hi_x - lo_x)) * z + cx
          if (screenX < -30 || screenX > W + 30) continue
          ctx.fillStyle = 'rgba(156,163,175,0.6)'
          ctx.fillRect(Math.round(screenX), H - PAD - 2, 1, 6)
          ctx.fillStyle = C_AXIS
          ctx.fillText(yr, screenX, H - PAD + 10)
        }
      }
    }

    // X-axis bottom label
    ctx.fillText(`← ${MODE_META[layout.x].axisLabel(false)} →`, W / 2, H - 3)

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
    // Merge mouse-driven canvas hover with hover coming from outside (e.g. a sidebar
    // list row) — either one highlights the same node. Mouse hover wins if both are
    // somehow active at once.
    const hoverId = hoverRef.current || externalHoverIdRef.current

    // ── Author→paper edges (drawn under everything) ──
    const authors = screens.filter(n => n._isAuthor)
    authors.forEach(a => {
      const t = easeOut3(clamp((elapsed - a._delay) / ENTER_DUR, 0, 1))
      if (t <= 0) return
      ;(a._authorPapers || []).forEach(pid => {
        const p = screens.find(n => n.id === pid)
        if (!p) return
        const dim = hoverId && a.id !== hoverId && pid !== hoverId ? HOVER_DIM : 1
        ctx.globalAlpha = t * 0.3 * dim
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
    const _exploreEdges    = exploreEdgesRef.current
    const _expandedIds     = expandedIdsRef.current
    const _loadingIds      = loadingIdsRef.current
    const _drillLoadingIds = drillLoadingIdsRef.current
    const _drillDoneIds    = drillDoneIdsRef.current
    const _drillErrorIds   = drillErrorIdsRef.current
    const { crossEdges: _crossEdges = [] } = layoutRef.current
    const seedToNodeEdges = isExploreMode
      ? (_exploreEdges || [])
      : screens.filter(n => !n._isSeed && !n._isAuthor).map(n => ({ from: seedId, to: n.id }))
    // Cross-edges between reference nodes (lighter, drawn first so they sit under seed edges)
    const allEdges = isExploreMode
      ? seedToNodeEdges
      : [..._crossEdges, ...seedToNodeEdges]

    // Neighborhood of the hovered node — itself + anything directly edge-connected
    // to it. Drives hover dimming below: the connected subgraph stays fully lit,
    // everything unrelated fades instead of the hovered node isolating alone.
    let connectedIds = null
    if (hoverId) {
      connectedIds = new Set([hoverId])
      allEdges.forEach(({ from, to }) => {
        if (from === hoverId) connectedIds.add(to)
        else if (to === hoverId) connectedIds.add(from)
      })
      authors.forEach(a => {
        const touches = a.id === hoverId || (a._authorPapers || []).includes(hoverId)
        if (touches) {
          connectedIds.add(a.id)
          ;(a._authorPapers || []).forEach(pid => connectedIds.add(pid))
        }
      })
    }

    allEdges.forEach(({ from, to, isCross }) => {
      const fromN = screenMap.get(from), toN = screenMap.get(to)
      if (!fromN || !toN) return
      const tFrom = easeOut3(clamp((elapsed - (fromN._delay || 0)) / ENTER_DUR, 0, 1))
      const tTo   = easeOut3(clamp((elapsed - (toN._delay   || 0)) / ENTER_DUR, 0, 1))
      const t     = Math.min(tFrom, tTo)
      if (t <= 0) return
      const isHv = toN.id === hoverId || fromN.id === hoverId
      const dim  = hoverId && !isHv ? HOVER_DIM : 1
      // Cross-edges: thinner, more transparent, distinct hover colour
      const alpha   = (isCross ? t * (isHv ? 0.65 : 0.25) : t * (isHv ? 0.85 : 0.55)) * dim
      const color   = isCross ? (isHv ? '#6366f1' : '#c7d2fe') : (isHv ? C_EDGE_HV : C_EDGE)
      const lw      = isCross ? (isHv ? 1.2 : 0.7) : (isHv ? 1.5 : 1)
      ctx.globalAlpha = alpha
      ctx.beginPath()
      ctx.moveTo(fromN.sx, fromN.sy)
      ctx.lineTo(toN.sx, toN.sy)
      ctx.strokeStyle = color
      ctx.lineWidth   = lw * inverse_z
      ctx.stroke()

      // Arrow head (skip for cross-edges at low zoom to keep it readable)
      if (layout.arrows && t > 0.6 && (!isCross || isHv)) {
        const dx = toN.sx - fromN.sx, dy = toN.sy - fromN.sy
        const len = Math.hypot(dx, dy)
        if (len < 1) return
        const ux = dx / len, uy = dy / len
        const tipX = toN.sx - ux * (toN._r + 2) * inverse_z
        const tipY = toN.sy - uy * (toN._r + 2) * inverse_z
        const arrowLen = (isCross ? 6 : 8) * inverse_z, arrowW = (isCross ? 3 : 4) * inverse_z
        const px = -uy, py = ux
        ctx.beginPath()
        ctx.moveTo(tipX, tipY)
        ctx.lineTo(tipX - ux * arrowLen + px * arrowW, tipY - uy * arrowLen + py * arrowW)
        ctx.lineTo(tipX - ux * arrowLen - px * arrowW, tipY - uy * arrowLen - py * arrowW)
        ctx.closePath()
        ctx.fillStyle   = color
        ctx.globalAlpha = alpha
        ctx.fill()
      }
    })
    ctx.globalAlpha = 1

    // ── Nodes ──
    const tempZones = []
    screens.forEach(n => {
      const progress = easeOut3(clamp((elapsed - n._delay) / ENTER_DUR, 0, 1))
      if (progress <= 0) return
      const isHv = n.id === hoverId
      const dim  = hoverId && !(connectedIds && connectedIds.has(n.id)) ? HOVER_DIM : 1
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

      ctx.globalAlpha = progress * dim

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
      } else if (!isExploreMode && _drillLoadingIds?.has(n.id)) {
        // Pulsing blue ring — references are being fetched
        const pulse = 0.5 + 0.5 * Math.sin(elapsed / 300)
        ctx.strokeStyle = `rgba(59,130,246,${0.55 + 0.4 * pulse})`
        ctx.lineWidth   = 2.5 * inverse_z
        ctx.setLineDash([4 * inverse_z, 4 * inverse_z])
        ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.stroke()
        ctx.setLineDash([])
        // Spinner dot orbiting the circle
        const angle = (elapsed / 500) % (Math.PI * 2)
        const dotX  = sx + Math.cos(angle) * r
        const dotY  = sy + Math.sin(angle) * r
        ctx.beginPath(); ctx.arc(dotX, dotY, 2.5 * inverse_z, 0, Math.PI * 2)
        ctx.fillStyle = `rgba(59,130,246,${0.7 + 0.3 * pulse})`
        ctx.fill()
      } else if (!isExploreMode && _drillDoneIds?.has(n.id)) {
        // Filled blue-green — fetched, click to dive in
        ctx.shadowColor = 'rgba(16,185,129,0.30)'
        ctx.shadowBlur  = isHv ? 18 : 10
        ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2)
        ctx.fillStyle   = isHv ? '#059669' : '#10b981'
        ctx.fill()
        ctx.shadowBlur = 0
        // Small tick mark inside
        const ts = r * 0.45 * inverse_z
        ctx.strokeStyle = 'rgba(255,255,255,0.9)'
        ctx.lineWidth   = 1.5 * inverse_z
        ctx.lineCap     = 'round'
        ctx.beginPath()
        ctx.moveTo(sx - ts * 0.6, sy)
        ctx.lineTo(sx - ts * 0.1, sy + ts * 0.6)
        ctx.lineTo(sx + ts * 0.7, sy - ts * 0.5)
        ctx.stroke()
        ctx.lineCap = 'butt'
        // ← Refs / Citations → arrow buttons beside the done node
        const pnd2 = pendingDrillNodesRef.current?.[n.id]
        const refsReady = pnd2?.refs?.status === 'done'
        const citsReady = pnd2?.citations?.status === 'done'
        if (refsReady || citsReady) {
          const btnR  = Math.max(8, r * 0.55) * inverse_z
          const gap   = r + btnR + 5 * inverse_z
          const fSize = btnR * 1.5
          ctx.font         = `bold ${fSize}px ${FONT}`
          ctx.textAlign    = 'center'
          ctx.textBaseline = 'middle'
          if (refsReady) {
            const bx = sx - gap, by = sy
            ctx.beginPath(); ctx.arc(bx, by, btnR, 0, Math.PI * 2)
            ctx.fillStyle = isHv ? '#1d4ed8' : 'rgba(59,130,246,0.88)'
            ctx.fill()
            ctx.fillStyle = '#fff'
            ctx.fillText('←', bx, by)
            tempZones.push({ id: n.id, paper: n, cx: bx, cy: by, r: btnR, dir: 'refs' })
          }
          if (citsReady) {
            const bx = sx + gap, by = sy
            ctx.beginPath(); ctx.arc(bx, by, btnR, 0, Math.PI * 2)
            ctx.fillStyle = isHv ? '#1d4ed8' : 'rgba(59,130,246,0.88)'
            ctx.fill()
            ctx.fillStyle = '#fff'
            ctx.fillText('→', bx, by)
            tempZones.push({ id: n.id, paper: n, cx: bx, cy: by, r: btnR, dir: 'citations' })
          }
        }
      } else if (!isExploreMode && _drillErrorIds?.has(n.id)) {
        // Red ring — fetch failed
        ctx.strokeStyle = isHv ? '#ef4444' : '#fca5a5'
        ctx.lineWidth   = (isHv ? 2 : 1.5) * inverse_z
        ctx.setLineDash([3 * inverse_z, 3 * inverse_z])
        ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.stroke()
        ctx.setLineDash([])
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

    arrowHitZonesRef.current = tempZones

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
      ctx.globalAlpha = hoverId && !(connectedIds && connectedIds.has(n.id)) ? HOVER_DIM : 1
      ctx.fillText(text, lx, ly)
      ctx.globalAlpha = 1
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

  // ── Escape to dismiss pinned tooltip ─────────────────────────────────────
  useEffect(() => {
    const handler = (e) => {
      if (e.key === 'Escape' && tooltipPinnedRef.current) {
        setTooltipPinned(false)
        tooltipPinnedRef.current = false
        setTooltip(null)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  // Current on-screen (viewport) center + radius of a node, for anchoring the
  // tooltip precisely under it regardless of where the cursor is within it.
  function nodeScreenCenter(n) {
    const canvas = canvasRef.current
    if (!canvas || !n) return null
    const rect = canvas.getBoundingClientRect()
    const { x: cx, y: cy, z } = camRef.current
    const W = canvas.width, H = canvas.height
    const lo_x = PAD + 16, hi_x = W - PAD
    const lo_y = H - PAD - 16, hi_y = PAD + 8
    const sx = dataToCanvas(n._nx, 0, 1, lo_x, hi_x)
    const sy = dataToCanvas(1 - n._ny, 0, 1, lo_y, hi_y)
    return {
      x: rect.left + sx * z + cx,
      y: rect.top  + sy * z + cy,
      r: (n._r || MIN_R) * z,
    }
  }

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
    let n = hitTest(e.clientX, e.clientY)
    // Arrow buttons sit outside the node radius — treat them as hovering the node
    if (!n) { const zone = arrowZoneAt(e.clientX, e.clientY); if (zone) n = zone.paper }
    const prev = hoverRef.current
    hoverRef.current = n?.id || null
    if (hoverRef.current !== prev) startLoop()
    if (!tooltipPinnedRef.current) {
      const center = n && nodeScreenCenter(n)
      setTooltip(center ? { x: center.x, y: center.y + center.r, paper: n } : null)
    }
    if (dragRef.current) {
      isDragging.current = true
      camTgtRef.current.x += e.movementX
      camTgtRef.current.y += e.movementY
      startLoop()
    }
  }

  function onMouseDown(e) { dragRef.current = true; isDragging.current = false }
  function onMouseUp()    { dragRef.current = false }

  function arrowZoneAt(clientX, clientY) {
    if (isExploreMode || !arrowHitZonesRef.current.length) return null
    const canvas = canvasRef.current
    if (!canvas) return null
    const rect = canvas.getBoundingClientRect()
    const { x: cx, y: cy, z } = camRef.current
    const mx = (clientX - rect.left - cx) / z
    const my = (clientY - rect.top  - cy) / z
    for (const zone of arrowHitZonesRef.current) {
      if (Math.hypot(mx - zone.cx, my - zone.cy) <= zone.r + 2) return zone
    }
    return null
  }

  function onClick(e) {
    if (isDragging.current) return
    const zone = arrowZoneAt(e.clientX, e.clientY)
    if (zone) { onDrillSelect?.(zone.paper, zone.dir); return }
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

  function fitView() {
    const canvas = canvasRef.current
    const { left, right } = measureOverlayInsets(canvas)
    camTgtRef.current = canvas
      ? fitCameraToNodes(layoutRef.current.nodes, canvas.offsetWidth, canvas.offsetHeight, left, right)
      : { x: 0, y: 0, z: 1 }
    startLoop()
  }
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
        <div
          className="map-tooltip"
          style={{ left: tooltip.x, top: tooltip.y + 14, transform: 'translateX(-50%)' }}
          onMouseEnter={() => { setTooltipPinned(true); tooltipPinnedRef.current = true }}
          onMouseLeave={() => { setTooltipPinned(false); tooltipPinnedRef.current = false; setTooltip(null) }}
        >
          <div className="tooltip-title">
            {tooltip.paper.title?.slice(0, 90)}{(tooltip.paper.title?.length || 0) > 90 ? '…' : ''}
          </div>
          <div className="tooltip-meta">
            {tooltip.paper.authors?.[0]}, {tooltip.paper.year}
            {tooltip.paper.citation_count > 0 ? ` · ${tooltip.paper.citation_count.toLocaleString()} citations` : ''}
          </div>

          {!isExploreMode && !tooltip.paper._isSeed && <TooltipDrillPanel
            pnd={pendingDrillNodes?.[tooltip.paper.id]}
            paper={tooltip.paper}
            onDrillSelect={onDrillSelect}
          />}
        </div>
      )}
    </div>
  )
})

export default CitationMap
