import { useState } from 'react'
import './SearchBar.css'

export default function SearchBar({ onSearch }) {
  const [value, setValue] = useState('')

  function handleSubmit(e) {
    e.preventDefault()
    if (value.trim()) onSearch(value.trim())
  }

  return (
    <form className="search-bar" onSubmit={handleSubmit}>
      <svg className="search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>
      </svg>
      <input
        className="search-input"
        value={value}
        onChange={e => setValue(e.target.value)}
        placeholder="Title, DOI, or keywords…"
      />
      <button className="search-btn btn btn-primary" type="submit">Search</button>
    </form>
  )
}
