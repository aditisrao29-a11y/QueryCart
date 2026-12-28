import { useEffect, useRef, useState } from 'react'
import { getMeta, refineSearch, searchProducts } from './api'
import { FocusedProductPanel } from './components/FocusedProductPanel'
import { ResultsList } from './components/ResultsList'
import { SearchBar } from './components/SearchBar'
import { StatusNotice } from './components/StatusNotice'
import type { Filters, Product, SortMode } from './types'
import { normaliseProduct, sortProducts } from './utils/products'
import {
  parseCommand,
  type PendingConfirmation,
} from './voice/commands'
import {
  answerProductQuestion,
  navigationIndex,
  productLabel,
} from './voice/engine'
import {
  describeRefinement,
  detectLanguage,
  getReplies,
} from './voice/responses'
import {
  INSECURE_CONTEXT_MESSAGE,
  UNSUPPORTED_BROWSER_MESSAGE,
  useSpeechRecognition,
} from './voice/useSpeechRecognition'

interface LastSearch {
  filters: Filters
  searchedFor: string
}

interface NoticeState {
  kind: 'info' | 'error'
  message: string
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function relaxationMessage(fields: string[]): string {
  const relaxed = new Set(fields)
  const labels: string[] = []
  if (relaxed.has('pack_size') || relaxed.has('unit')) labels.push('pack size')
  if (relaxed.has('min_price') || relaxed.has('max_price')) {
    labels.push('price limit')
  }
  if (relaxed.has('brand')) labels.push('brand')
  if (relaxed.has('category')) labels.push('category')
  if (labels.length === 0) return 'No exact match — showing closest results.'
  return `No exact match — showing closest results with ${labels.join(', ')} relaxed.`
}

function App() {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<Product[] | null>(null)
  const [lastSearch, setLastSearch] = useState<LastSearch | null>(null)
  const [sortMode, setSortMode] = useState<SortMode>('relevance')
  const [focus, setFocus] = useState(0)
  const [loading, setLoading] = useState(false)
  const [busyLabel, setBusyLabel] = useState('Searching products…')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<NoticeState | null>(null)
  const [pendingConfirmation, setPendingConfirmation] =
    useState<PendingConfirmation | null>(null)

  const busyRef = useRef(false)
  const brandsRef = useRef<string[]>([])

  useEffect(() => {
    let active = true
    getMeta()
      .then((data) => {
        if (active) brandsRef.current = data.brands
      })
      .catch(() => {
        // Brand-name refinement falls back to a normal search if meta is down.
      })
    return () => {
      active = false
    }
  }, [])

  const safeFocus =
    results && results.length > 0
      ? Math.min(Math.max(focus, 0), results.length - 1)
      : 0
  const focusedProduct =
    results && results.length > 0 ? results[safeFocus] : null

  /**
   * Typed search: always the raw text through /api/search. This path never
   * touches the voice command router, so typing "next" searches for "next".
   */
  async function runSearch(explicitQuery?: string) {
    const q = (explicitQuery ?? query).trim()
    if (!q || busyRef.current) return

    busyRef.current = true
    setBusyLabel('Searching products…')
    setLoading(true)
    setError(null)
    setNotice(null)
    setPendingConfirmation(null)
    try {
      const data = await searchProducts(q)
      setResults(data.results.map(normaliseProduct))
      setLastSearch({ filters: data.filters, searchedFor: q })
      if (data.relaxations?.length) {
        setNotice({
          kind: 'info',
          message: relaxationMessage(data.relaxations),
        })
      }
      setSortMode('relevance')
      setFocus(0)
    } catch (err) {
      setResults(null)
      setLastSearch(null)
      setSortMode('relevance')
      setFocus(0)
      setError(`The search failed: ${errorMessage(err)}`)
    } finally {
      busyRef.current = false
      setLoading(false)
    }
  }

  function showNotice(kind: NoticeState['kind'], message: string) {
    setNotice({ kind, message })
  }

  async function handleVoiceCommand(transcript: string) {
    const raw = transcript.trim()
    if (!raw) return

    const language = detectLanguage(raw, 'auto')
    const replies = getReplies(language)

    if (busyRef.current) {
      showNotice('info', replies.busy)
      return
    }

    setError(null)
    setNotice(null)
    const intent = parseCommand(raw, {
      brands: brandsRef.current,
      hasSearch: lastSearch !== null,
      pendingConfirmation,
    })

    switch (intent.type) {
      case 'confirm': {
        if (!pendingConfirmation) {
          showNotice('info', replies.unknownCommand)
          return
        }
        if (intent.accepted === true) {
          // Only an explicit yes reaches this branch. Cart/ordering itself is
          // not implemented yet, so the scaffold reports that gracefully.
          setPendingConfirmation(null)
          showNotice('info', replies.confirmAcceptedUnavailable)
        } else if (intent.accepted === false) {
          setPendingConfirmation(null)
          showNotice('info', replies.confirmCancelled)
        } else {
          showNotice(
            'info',
            replies.confirmRepeat(pendingConfirmation.prompt),
          )
        }
        return
      }

      case 'navigate': {
        const list = results
        if (!list || list.length === 0) {
          showNotice('info', replies.noResultsToNavigate)
          return
        }
        const next = navigationIndex(list.length, safeFocus, intent.target)
        if (next === null) {
          const rank =
            typeof intent.target === 'number' ? intent.target + 1 : 1
          showNotice('info', replies.outOfRange(rank, list.length))
          return
        }
        setFocus(next)
        return
      }

      case 'reset': {
        setResults(null)
        setLastSearch(null)
        setSortMode('relevance')
        setFocus(0)
        setPendingConfirmation(null)
        return
      }

      case 'ask': {
        const list = results
        if (!list || list.length === 0) {
          showNotice('info', replies.noFocusedProduct)
          return
        }
        showNotice(
          'info',
          answerProductQuestion(list[safeFocus], intent.topic, replies),
        )
        return
      }

      case 'refine': {
        if (!lastSearch) {
          showNotice('info', replies.noSearchForRefine)
          return
        }
        const patch = intent.patch
        const sort = intent.sort
        const summary = describeRefinement(patch, sort, language)

        // "cheaper ones" is a local sort only — zero network calls.
        if (Object.keys(patch).length === 0) {
          const list = results
          if (!list || list.length === 0) {
            showNotice('info', replies.noProductsToSort)
            return
          }
          if (!sort) {
            showNotice('info', replies.unknownCommand)
            return
          }
          const sorted = sortProducts(list, sort)
          setResults(sorted)
          setSortMode(sort)
          setFocus(0)
          return
        }

        busyRef.current = true
        setBusyLabel('Updating results…')
        setLoading(true)
        try {
          const data = await refineSearch({
            filters: lastSearch.filters,
            patch,
          })
          const refined = data.results.map(normaliseProduct)
          if (refined.length === 0) {
            // Zero-result refinement keeps the old results and says so.
            showNotice('info', `${summary} → 0. ${replies.refineNoMatch}`)
            return
          }
          const nextSortMode = sort ?? sortMode
          const sorted = sortProducts(refined, nextSortMode)
          setResults(sorted)
          setLastSearch({
            filters: data.filters,
            searchedFor: lastSearch.searchedFor,
          })
          if (sort) setSortMode(sort)
          setFocus(0)
        } catch (err) {
          showNotice('error', replies.refineError(errorMessage(err)))
        } finally {
          busyRef.current = false
          setLoading(false)
        }
        return
      }

      case 'action': {
        if (intent.action === 'add_to_cart') {
          if (!focusedProduct) {
            showNotice('info', replies.noFocusedProduct)
            return
          }
          const label = productLabel(focusedProduct)
          const prompt = replies.confirmAddToCart(label)
          setPendingConfirmation({ action: 'add_to_cart', prompt })
          showNotice('info', prompt)
          return
        }
        if (!results || results.length === 0) {
          showNotice('info', replies.noProductsToOrder)
          return
        }
        const prompt = replies.confirmPlaceOrder(results.length)
        setPendingConfirmation({ action: 'place_order', prompt })
        showNotice('info', prompt)
        return
      }

      case 'search': {
        setQuery(raw)
        setPendingConfirmation(null)
        busyRef.current = true
        setBusyLabel('Searching products…')
        setLoading(true)
        try {
          const data = await searchProducts(raw)
          const normalised = data.results.map(normaliseProduct)
          setResults(normalised)
          setLastSearch({ filters: data.filters, searchedFor: raw })
          if (data.relaxations?.length) {
            showNotice('info', relaxationMessage(data.relaxations))
          }
          setSortMode('relevance')
          setFocus(0)
        } catch (err) {
          // Keep the previous results on failure; the notice explains why.
          showNotice('error', replies.searchFailed(errorMessage(err)))
        } finally {
          busyRef.current = false
          setLoading(false)
        }
        return
      }

      case 'unknown': {
        showNotice(
          'info',
          intent.empty ? replies.emptyHeard : replies.unknownCommand,
        )
        return
      }
    }
  }

  async function handleFinalTranscript(transcript: string) {
    const raw = transcript.trim()
    if (!raw) return
    // The bar always shows the latest transcript, including for commands.
    setQuery(raw)
    await handleVoiceCommand(raw)
  }

  const recognition = useSpeechRecognition({
    onFinalTranscript: handleFinalTranscript,
  })

  const unavailableMessage = !recognition.secureContext
    ? INSECURE_CONTEXT_MESSAGE
    : !recognition.supported
      ? UNSUPPORTED_BROWSER_MESSAGE
      : null
  const micDisabled =
    unavailableMessage !== null ||
    loading ||
    recognition.status === 'transcribing'
  let micTitle = 'Search by voice'
  if (!recognition.secureContext) {
    micTitle = 'Microphone requires localhost or HTTPS'
  } else if (!recognition.supported) {
    micTitle = 'Voice input is not supported in this browser'
  } else if (recognition.status === 'transcribing') {
    micTitle = 'Transcribing audio…'
  } else if (recognition.active) {
    micTitle = 'Stop listening'
  }

  return (
    <main className="qc-app" aria-busy={loading}>
      <header className="qc-header">
        <h1 className="qc-title">QuickCart</h1>
        <p className="qc-sub">Wholesale groceries. Type what you need, or say it.</p>
      </header>

      <SearchBar
        query={query}
        loading={loading}
        micState={recognition.status}
        micActive={recognition.active}
        micDisabled={micDisabled}
        micTitle={micTitle}
        onQueryChange={setQuery}
        onSubmit={runSearch}
        onToggleMic={() => {
          if (recognition.active) recognition.stop()
          else void recognition.start()
        }}
      />

      {unavailableMessage && (
        <StatusNotice kind="error" message={unavailableMessage} />
      )}
      {!unavailableMessage && recognition.error && (
        <StatusNotice kind="error" message={recognition.error} />
      )}
      {!unavailableMessage && !recognition.error && recognition.notice && (
        <StatusNotice kind="info" message={recognition.notice} />
      )}
      {notice && <StatusNotice kind={notice.kind} message={notice.message} />}
      {loading && <StatusNotice kind="loading" message={busyLabel} />}
      {error && <StatusNotice kind="error" message={error} />}

      {results !== null && (
        <section className="qc-results-section" aria-busy={loading}>
          {results.length === 0 ? (
            <StatusNotice
              kind="info"
              message="No products matched. Try fewer words, or remove the price limit."
            />
          ) : (
            <>
              <p className="qc-summary" aria-live="polite">
                {results.length} {results.length === 1 ? 'product' : 'products'} for “
                {lastSearch?.searchedFor}”
              </p>
              {focusedProduct && (
                <FocusedProductPanel
                  product={focusedProduct}
                  rank={safeFocus + 1}
                  total={results.length}
                />
              )}
              <ResultsList
                results={results}
                focus={safeFocus}
                onFocusChange={setFocus}
              />
            </>
          )}
        </section>
      )}
    </main>
  )
}

export default App
