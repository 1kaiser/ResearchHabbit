import { useState, useEffect, useRef } from 'react'
import { api } from '../api'
import './PdfLibrary.css'

// ── Singleton Web Worker ──────────────────────────────────────────────────────
let _worker = null
const _pending = new Map()
let _msgId = 0

function getWorker() {
  if (!_worker) {
    _worker = new Worker(new URL('../workers/cacheSearch.worker.js', import.meta.url))
    _worker.onmessage = ({ data }) => {
      const cb = _pending.get(data.id)
      if (cb) { cb(data); _pending.delete(data.id) }
    }
  }
  return _worker
}

function workerSend(type, payload) {
  return new Promise(resolve => {
    const id = String(++_msgId)
    _pending.set(id, resolve)
    getWorker().postMessage({ type, id, payload })
  })
}

// ── Icons ─────────────────────────────────────────────────────────────────────
function PdfIcon({ size = 14 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
      <polyline points="14 2 14 8 20 8"/>
      <line x1="16" y1="13" x2="8" y2="13"/>
      <line x1="16" y1="17" x2="8" y2="17"/>
    </svg>
  )
}

function CachedIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
      <polyline points="14 2 14 8 20 8"/>
      <polyline points="9 15 11 17 15 13"/>
    </svg>
  )
}

function EditIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
      <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
    </svg>
  )
}

function formatSize(bytes) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

// ── Component ─────────────────────────────────────────────────────────────────
export default function PdfLibrary({ onPaperFound }) {
  const [folderInput, setFolderInput] = useState('')
  const [savedFolder, setSavedFolder] = useState(null)
  const [editingFolder, setEditingFolder] = useState(false)
  const [files, setFiles] = useState([])
  const [scanning, setScanning] = useState(false)
  const [scanProgress, setScanProgress] = useState(null)
  const [loadingFile, setLoadingFile] = useState(null)
  const [workerReady, setWorkerReady] = useState(false)
  const [filterQuery, setFilterQuery] = useState('')
  const [filteredFiles, setFilteredFiles] = useState([])
  const pollRef = useRef(null)

  useEffect(() => {
    api.pdfFolder.get().then(({ folder }) => {
      if (folder) {
        setSavedFolder(folder)
        setFolderInput(folder)
        refreshFiles()
        preloadWorker()
      }
    }).catch(() => {})
    return () => clearInterval(pollRef.current)
  }, [])

  // Filter files whenever query or file list changes
  useEffect(() => {
    if (!filterQuery.trim()) {
      setFilteredFiles(files)
      return
    }
    const q = filterQuery.toLowerCase()
    // Search worker for cached papers matching query
    workerSend('SEARCH', { query: q }).then(({ results }) => {
      const cachedStems = new Set(results.map(p => {
        // Try to match by title — not ideal, but stem→paper relationship is in worker
        return null // stems aren't returned from SEARCH, we match by file
      }))
      // For now just filter by filename
      setFilteredFiles(files.filter(f => f.name.toLowerCase().includes(q)))
    })
    setFilteredFiles(files.filter(f => f.name.toLowerCase().includes(q)))
  }, [filterQuery, files])

  async function refreshFiles() {
    try {
      const data = await api.pdfFolder.files()
      setFiles(data.files || [])
      setFilteredFiles(data.files || [])
    } catch {}
  }

  async function preloadWorker() {
    try {
      const { results } = await api.pdfCache.all()
      await workerSend('LOAD', results || [])
      setWorkerReady(true)
    } catch {}
  }

  async function saveFolder() {
    const f = folderInput.trim()
    try {
      const res = await api.pdfFolder.set(f)
      setSavedFolder(res.folder)
      setEditingFolder(false)
      await refreshFiles()
      await preloadWorker()
    } catch (e) {
      alert(e.message || 'Invalid folder path')
    }
  }

  async function scanAll() {
    setScanning(true)
    setScanProgress({ running: true, total: 0, done: 0, current: '', errors: [] })
    try {
      await api.pdfFolder.scan()
      pollRef.current = setInterval(async () => {
        try {
          const st = await api.pdfFolder.scanStatus()
          setScanProgress(st)
          if (!st.running) {
            clearInterval(pollRef.current)
            setScanning(false)
            await refreshFiles()
            await preloadWorker()
          }
        } catch {}
      }, 800)
    } catch (e) {
      setScanning(false)
      alert(e.message || 'Scan failed')
    }
  }

  async function explorePdf(file) {
    if (loadingFile) return
    setLoadingFile(file.stem)
    try {
      // Tier 1: Web Worker in-memory lookup (instant if previously explored this session)
      if (workerReady) {
        const { paper } = await workerSend('FIND', { stem: file.stem, doi: '' })
        if (paper) {
          onPaperFound(paper)
          return
        }
      }
      // Tier 2: Backend (disk cache → OpenAlex live fetch)
      const { paper } = await api.pdfFolder.explore(file.stem)
      // Add to worker for next lookup within this session
      workerSend('ADD', { stem: file.stem, paper })
      refreshFiles()
      onPaperFound(paper)
    } catch (e) {
      const msg = e.message || 'Failed to explore PDF'
      alert(msg.includes('422') ? 'No DOI found in this PDF' : msg)
    } finally {
      setLoadingFile(null)
    }
  }

  // ── Empty state ──────────────────────────────────────────────────────────────
  if (!savedFolder && !editingFolder) {
    return (
      <div className="pdf-library">
        <div className="pdf-lib-empty">
          <div className="pdf-lib-empty-icon"><PdfIcon size={40} /></div>
          <h3>PDF Library</h3>
          <p>
            Point to a folder on your machine. Drop PDFs into its{' '}
            <code>pdf_files/</code> subfolder and ResearchHabbit will extract
            their DOIs, fetch metadata from OpenAlex, and cache everything
            locally for offline use.
          </p>
          <div className="pdf-lib-folder-edit">
            <input
              className="pdf-lib-folder-input"
              value={folderInput}
              onChange={e => setFolderInput(e.target.value)}
              placeholder="/path/to/your/library"
              onKeyDown={e => e.key === 'Enter' && saveFolder()}
              autoFocus
            />
            <button className="pill pill-filled" onClick={saveFolder}>Set folder</button>
          </div>
          <p className="pdf-lib-hint">
            Expected layout: <code>folder/pdf_files/*.pdf</code> · cache stored
            in <code>folder/cache/</code>
          </p>
        </div>
      </div>
    )
  }

  const cachedCount = files.filter(f => f.cached).length

  return (
    <div className="pdf-library">
      {/* ── Folder path header ── */}
      <div className="pdf-lib-header">
        {editingFolder ? (
          <div className="pdf-lib-folder-edit">
            <input
              className="pdf-lib-folder-input"
              value={folderInput}
              onChange={e => setFolderInput(e.target.value)}
              placeholder="/path/to/your/library"
              autoFocus
              onKeyDown={e => {
                if (e.key === 'Enter') saveFolder()
                if (e.key === 'Escape') { setEditingFolder(false); setFolderInput(savedFolder || '') }
              }}
            />
            <div className="pdf-lib-folder-btns">
              <button className="pill pill-filled" style={{ fontSize: 12 }} onClick={saveFolder}>Save</button>
              <button className="pill pill-outline" style={{ fontSize: 12 }} onClick={() => { setEditingFolder(false); setFolderInput(savedFolder || '') }}>Cancel</button>
            </div>
          </div>
        ) : (
          <div className="pdf-lib-folder-row">
            <span className="pdf-lib-folder-path" title={savedFolder}>{savedFolder}</span>
            <button className="icon-btn" onClick={() => setEditingFolder(true)} title="Change folder">
              <EditIcon />
            </button>
          </div>
        )}
      </div>

      {/* ── Toolbar ── */}
      <div className="pdf-lib-toolbar">
        <span className="pdf-lib-stats">
          {files.length} PDF{files.length !== 1 ? 's' : ''}
          {cachedCount > 0 && <span className="pdf-lib-cached-badge">{cachedCount} cached</span>}
        </span>
        <button
          className="pill pill-outline pdf-lib-scan-btn"
          onClick={scanAll}
          disabled={scanning}
          title="Extract DOIs and cache OpenAlex metadata for all PDFs"
        >
          {scanning ? 'Scanning…' : 'Scan All'}
        </button>
      </div>

      {/* ── Scan progress ── */}
      {scanProgress && (
        <div className="pdf-lib-progress">
          {scanProgress.running ? (
            <>
              <div className="pdf-lib-progress-bar">
                <div
                  className="pdf-lib-progress-fill"
                  style={{
                    width: scanProgress.total > 0
                      ? `${(scanProgress.done / scanProgress.total) * 100}%`
                      : '0%',
                  }}
                />
              </div>
              <span className="pdf-lib-progress-text">
                {scanProgress.done}/{scanProgress.total}
                {scanProgress.current && ` · ${scanProgress.current}`}
              </span>
            </>
          ) : (
            <span className="pdf-lib-progress-done">
              Scan complete · {cachedCount} cached
              {scanProgress.errors?.length > 0 && (
                <span className="pdf-lib-progress-errors"> · {scanProgress.errors.length} error{scanProgress.errors.length > 1 ? 's' : ''}</span>
              )}
            </span>
          )}
        </div>
      )}

      {/* ── Filter / search ── */}
      {files.length > 4 && (
        <div className="pdf-lib-filter">
          <input
            className="pdf-lib-filter-input"
            value={filterQuery}
            onChange={e => setFilterQuery(e.target.value)}
            placeholder="Filter PDFs…"
          />
        </div>
      )}

      {/* ── File list ── */}
      <div className="pdf-lib-files">
        {filteredFiles.length === 0 ? (
          <div className="pdf-lib-no-files">
            {files.length === 0 ? (
              <>
                <p>No PDFs found.</p>
                <p className="pdf-lib-hint">
                  Drop your PDF files into<br />
                  <code>{savedFolder}/pdf_files/</code>
                </p>
              </>
            ) : (
              <p>No PDFs match "{filterQuery}"</p>
            )}
          </div>
        ) : (
          filteredFiles.map(file => (
            <button
              key={file.stem}
              className={`pdf-lib-file ${file.cached ? 'pdf-lib-file-cached' : ''} ${loadingFile === file.stem ? 'pdf-lib-file-loading' : ''}`}
              onClick={() => explorePdf(file)}
              disabled={!!loadingFile}
              title={file.cached ? 'Cached — click to explore in map' : 'Click to look up via DOI and cache'}
            >
              <span className="pdf-lib-file-icon">
                {file.cached ? <CachedIcon /> : <PdfIcon />}
              </span>
              <span className="pdf-lib-file-info">
                <span className="pdf-lib-file-name">{file.name.replace(/\.pdf$/i, '')}</span>
                <span className="pdf-lib-file-meta">
                  {formatSize(file.size)}
                  {file.cached && <span className="pdf-lib-tag">cached</span>}
                </span>
              </span>
              {loadingFile === file.stem && <span className="pdf-lib-spinner" />}
            </button>
          ))
        )}
      </div>

      {workerReady && files.length > 0 && (
        <div className="pdf-lib-worker-badge" title="Cache index loaded in Web Worker for instant lookup">
          <svg width="10" height="10" viewBox="0 0 10 10">
            <circle cx="5" cy="5" r="4" fill="currentColor" opacity="0.7"/>
          </svg>
          Worker ready
        </div>
      )}
    </div>
  )
}
