import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react'
import { getSuggestions } from '../api'
import type { Suggestion } from '../types'
import type { RecognitionStatus } from '../voice/useSpeechRecognition'

interface SearchBarProps {
  query: string
  loading: boolean
  micState: RecognitionStatus
  micActive: boolean
  micDisabled: boolean
  micTitle?: string
  onQueryChange: (value: string) => void
  onSubmit: (value?: string) => void
  onToggleMic: () => void
}

const SUGGEST_DEBOUNCE_MS = 160
const LISTBOX_ID = 'qc-suggest-listbox'

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

function isAbortError(err: unknown): boolean {
  return (
    err instanceof DOMException
      ? err.name === 'AbortError'
      : !!err &&
        typeof err === 'object' &&
        'name' in err &&
        (err as { name: unknown }).name === 'AbortError'
  )
}

function MicIcon() {
  return (
    <svg
      className="qc-mic-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0" />
      <path d="M12 17.5V21" />
      <path d="M8.5 21h7" />
    </svg>
  )
}

function placeholderFor(micState: RecognitionStatus): string {
  if (micState === 'listening' || micState === 'speech') return 'Listening…'
  if (micState === 'transcribing') return 'Transcribing…'
  return 'Search products…'
}

function micStatusLabel(micState: RecognitionStatus): string {
  if (micState === 'listening') return 'Listening for voice input'
  if (micState === 'speech') return 'Speech detected, keep speaking'
  if (micState === 'transcribing') return 'Transcribing audio'
  return ''
}

function suggestionTypeLabel(type: Suggestion['type']): string {
  if (type === 'brand') return 'Brand'
  if (type === 'category') return 'Category'
  return 'Product'
}

export function SearchBar({
  query,
  loading,
  micState,
  micActive,
  micDisabled,
  micTitle,
  onQueryChange,
  onSubmit,
  onToggleMic,
}: SearchBarProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const requestSeqRef = useRef(0)
  const dismissedQueryRef = useRef<string | null>(null)

  const [focused, setFocused] = useState(false)
  const [suggestions, setSuggestions] = useState<Suggestion[]>([])
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)

  // Keyboard shortcuts: "/" or Ctrl/Cmd+K focuses search, Escape clears it.
  useEffect(() => {
    function handleKeyDown(event: globalThis.KeyboardEvent) {
      const input = inputRef.current
      if (!input) return
      const isShortcut =
        (event.key === '/' && !isEditableTarget(event.target)) ||
        ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k')
      if (isShortcut) {
        event.preventDefault()
        input.focus()
        input.select()
        return
      }
      if (
        event.key === 'Escape' &&
        document.activeElement === input &&
        input.value
      ) {
        event.preventDefault()
        onQueryChange('')
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onQueryChange])

  const trimmedQuery = query.trim()
  const canSuggest =
    focused &&
    !micActive &&
    micState === 'idle' &&
    !loading &&
    trimmedQuery.length >= 2

  useEffect(() => {
    requestSeqRef.current += 1
    const requestId = requestSeqRef.current

    if (
      !canSuggest ||
      dismissedQueryRef.current === trimmedQuery
    ) {
      setSuggestions([])
      setOpen(false)
      setActiveIndex(-1)
      return
    }

    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      getSuggestions(trimmedQuery, controller.signal)
        .then((items) => {
          if (requestId !== requestSeqRef.current) return
          setSuggestions(items)
          setOpen(items.length > 0)
          setActiveIndex(-1)
        })
        .catch((err) => {
          if (isAbortError(err) || requestId !== requestSeqRef.current) return
          setSuggestions([])
          setOpen(false)
          setActiveIndex(-1)
        })
    }, SUGGEST_DEBOUNCE_MS)

    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [trimmedQuery, canSuggest])

  function chooseSuggestion(suggestion: Suggestion) {
    dismissedQueryRef.current = suggestion.label.trim()
    setSuggestions([])
    setOpen(false)
    setActiveIndex(-1)
    onQueryChange(suggestion.label)
    onSubmit(suggestion.label)
  }

  function handleInputChange(value: string) {
    dismissedQueryRef.current = null
    onQueryChange(value)
  }

  function handleInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      event.stopPropagation()
      dismissedQueryRef.current = trimmedQuery
      setOpen(false)
      setActiveIndex(-1)
      return
    }
    if (!open || suggestions.length === 0) return

    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((index) => (index + 1) % suggestions.length)
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((index) =>
        index <= 0 ? suggestions.length - 1 : index - 1,
      )
      return
    }
    if (event.key === 'Enter' && activeIndex >= 0) {
      const suggestion = suggestions[activeIndex]
      if (suggestion) {
        event.preventDefault()
        chooseSuggestion(suggestion)
      }
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    dismissedQueryRef.current = trimmedQuery
    setOpen(false)
    onSubmit()
  }

  const micAriaLabel = micDisabled
    ? micTitle || 'Voice input unavailable'
    : micActive
      ? 'Stop voice input'
      : 'Start voice input'
  const listboxVisible = open && suggestions.length > 0

  return (
    <div className="qc-search-wrap">
      <form className="qc-search-row" role="search" onSubmit={handleSubmit}>
        <input
          ref={inputRef}
          className="qc-search-input"
          type="text"
          value={query}
          onChange={(event) => handleInputChange(event.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false)
            setOpen(false)
            setActiveIndex(-1)
          }}
          onKeyDown={handleInputKeyDown}
          placeholder={placeholderFor(micState)}
          aria-label="Search products"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={listboxVisible}
          aria-controls={listboxVisible ? LISTBOX_ID : undefined}
          aria-activedescendant={
            listboxVisible && activeIndex >= 0
              ? `qc-suggestion-${activeIndex}`
              : undefined
          }
          aria-keyshortcuts="/ Control+K Meta+K"
          enterKeyHint="search"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          title="Search products (press Enter, / or Ctrl/Cmd+K)"
        />
        <button
          type="button"
          className={`qc-mic-btn${
            micActive ? ' qc-mic-btn-active' : ''
          }${
            micState === 'transcribing' ? ' qc-mic-btn-transcribing' : ''
          }`}
          onClick={onToggleMic}
          disabled={micDisabled}
          aria-label={micAriaLabel}
          aria-pressed={micActive}
          title={micTitle}
          data-mic-state={micState}
        >
          {micState === 'transcribing' ? (
            <span className="qc-spinner qc-mic-spinner" aria-hidden="true" />
          ) : (
            <MicIcon />
          )}
        </button>
        <span className="sr-only" role="status" aria-live="polite">
          {micStatusLabel(micState)}
        </span>
        {loading && <span className="sr-only">Searching products…</span>}
      </form>
      {listboxVisible && (
        <ul
          id={LISTBOX_ID}
          className="qc-suggestions"
          role="listbox"
          aria-label="Product suggestions"
        >
          {suggestions.map((suggestion, index) => (
            <li
              key={`${suggestion.type}:${suggestion.label}`}
              id={`qc-suggestion-${index}`}
              className={`qc-suggestion${
                index === activeIndex ? ' qc-suggestion-active' : ''
              }`}
              role="option"
              aria-selected={index === activeIndex}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => chooseSuggestion(suggestion)}
            >
              <span className="qc-suggestion-label">{suggestion.label}</span>
              <span className="qc-suggestion-type">
                {suggestionTypeLabel(suggestion.type)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
