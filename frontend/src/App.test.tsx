// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import type { ApiProduct, Filters } from './types'

interface RecognitionOptions {
  onFinalTranscript: (transcript: string) => void | Promise<void>
}

const recognitionMock = vi.hoisted(() => ({
  supported: true,
  secureContext: true,
  active: false,
  status: 'idle' as 'idle' | 'listening' | 'speech' | 'transcribing',
  error: null as string | null,
  notice: null as string | null,
  start: vi.fn(async () => {}),
  stop: vi.fn(),
  options: null as null | {
    onFinalTranscript: (transcript: string) => void | Promise<void>
  },
}))

vi.mock('./voice/useSpeechRecognition', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('./voice/useSpeechRecognition')>()
  return {
    ...actual,
    useSpeechRecognition: (options: RecognitionOptions) => {
      recognitionMock.options = options
      return {
        supported: recognitionMock.supported,
        secureContext: recognitionMock.secureContext,
        active: recognitionMock.active,
        status: recognitionMock.status,
        error: recognitionMock.error,
        notice: recognitionMock.notice,
        start: recognitionMock.start,
        stop: recognitionMock.stop,
      }
    },
  }
})

const BRANDS = [
  'Annapurna Demo',
  'Desi Sample',
  'GreenLeaf Mock',
  'Sagar Dummy',
  'Shakti Test',
]

const BASE_FILTERS: Filters = {
  semantic_query: 'toor dal',
  category: null,
  brand: null,
  min_price: null,
  max_price: null,
  pack_size: null,
  unit: null,
}

function apiProduct(overrides: Partial<ApiProduct> = {}): ApiProduct {
  return {
    id: 1,
    product_name: 'Shakti Test Toor Dal 1kg',
    brand: 'Shakti Test',
    category: 'Dal',
    pack_size: 1,
    unit: 'kg',
    mrp: 120,
    distance: 0.1,
    ...overrides,
  }
}

const TOOR_RESULTS = [
  apiProduct({ id: 1, product_name: 'Shakti Test Toor Dal 1kg' }),
  apiProduct({
    id: 2,
    product_name: 'Annapurna Demo Toor Dal 10kg',
    brand: 'Annapurna Demo',
    pack_size: 10,
    mrp: 900,
    distance: 0.2,
  }),
  apiProduct({
    id: 3,
    product_name: 'Sagar Dummy Toor Dal 5kg',
    brand: 'Sagar Dummy',
    pack_size: 5,
    mrp: 500,
    distance: 0.3,
  }),
]

const REFINED_RESULTS = [
  apiProduct({
    id: 10,
    product_name: 'Annapurna Demo 10kg',
    brand: 'Annapurna Demo',
    pack_size: 10,
    mrp: 900,
    distance: 0.1,
  }),
  apiProduct({
    id: 11,
    product_name: 'Sagar Dummy 10kg',
    brand: 'Sagar Dummy',
    pack_size: 10,
    mrp: 700,
    distance: 0.2,
  }),
]

interface RequestCall {
  url: string
  body: unknown
}

interface FetchHandlers {
  search?: (body: { query: string }) => Response | Promise<Response>
  refine?: (body: { filters: Filters; patch: Partial<Filters> }) =>
    | Response
    | Promise<Response>
  suggest?: (query: string) => Response | Promise<Response>
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response
}

function searchResponse(query: string, results: ApiProduct[]): Response {
  return jsonResponse({
    filters: { ...BASE_FILTERS, semantic_query: query },
    results,
  })
}

function setupFetch(handlers: FetchHandlers = {}) {
  const calls: RequestCall[] = []
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      let body: unknown = null
      if (typeof init?.body === 'string') {
        try {
          body = JSON.parse(init.body)
        } catch {
          body = init.body
        }
      }
      calls.push({ url, body })
      if (url === '/api/meta') {
        return jsonResponse({ brands: BRANDS, categories: [] })
      }
      if (url === '/api/search') {
        const payload = body as { query: string }
        return handlers.search
          ? handlers.search(payload)
          : searchResponse(payload.query, [])
      }
      if (url === '/api/refine') {
        const payload = body as { filters: Filters; patch: Partial<Filters> }
        return handlers.refine
          ? handlers.refine(payload)
          : jsonResponse({ filters: payload.filters, results: [] })
      }
      if (url.startsWith('/api/suggest?')) {
        const parsed = new URL(url, 'http://localhost')
        const q = parsed.searchParams.get('q') ?? ''
        return handlers.suggest
          ? handlers.suggest(q)
          : jsonResponse({ suggestions: [] })
      }
      throw new Error(`Unexpected fetch ${url}`)
    },
  )
  vi.stubGlobal('fetch', fetchMock)
  return { fetchMock, calls }
}

let root: Root | null = null
let container: HTMLDivElement | null = null
let speechSpeak: ReturnType<typeof vi.fn>

async function flush() {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve()
  })
}

async function renderApp() {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  const r = root
  await act(async () => {
    r.render(<App />)
  })
  await flush()
  return container
}

async function rerenderApp() {
  const r = root
  if (!r) throw new Error('App not rendered')
  await act(async () => {
    r.render(<App />)
  })
  await flush()
}

async function unmountApp() {
  const r = root
  root = null
  if (r) {
    await act(async () => {
      r.unmount()
    })
  }
  container?.remove()
  container = null
}

function appRoot(): HTMLDivElement {
  if (!container) throw new Error('App not rendered')
  return container
}

async function say(text: string) {
  const options = recognitionMock.options
  if (!options) throw new Error('Recognition options not captured')
  await act(async () => {
    await options.onFinalTranscript(text)
  })
  await flush()
}

async function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    'value',
  )?.set
  await act(async () => {
    setter?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function focusSearchInput() {
  const input = searchInput()
  await act(async () => {
    input.focus()
  })
  return input
}

async function waitForSuggestions(ms = 220) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })
  await flush()
}

function searchInput(): HTMLInputElement {
  const input = appRoot().querySelector<HTMLInputElement>('.qc-search-input')
  if (!input) throw new Error('Search input missing')
  return input
}

async function typeAndSearch(value: string) {
  const input = searchInput()
  await setInputValue(input, value)
  const form = appRoot().querySelector<HTMLFormElement>('form.qc-search-row')
  if (!form) throw new Error('Search form missing')
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  await flush()
}

function focusedName(): string | null {
  return (
    appRoot().querySelector('.qc-card.qc-focus .qc-name')?.textContent ?? null
  )
}

function noticeText(selector = '.qc-notice-info'): string {
  return appRoot().querySelector(selector)?.textContent ?? ''
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
    .IS_REACT_ACT_ENVIRONMENT = true
  recognitionMock.supported = true
  recognitionMock.secureContext = true
  recognitionMock.active = false
  recognitionMock.status = 'idle'
  recognitionMock.error = null
  recognitionMock.notice = null
  recognitionMock.options = null
  recognitionMock.start.mockClear()
  recognitionMock.stop.mockClear()
  window.localStorage.clear()

  speechSpeak = vi.fn()
  vi.stubGlobal('speechSynthesis', {
    speak: speechSpeak,
    cancel: vi.fn(),
  })
})

afterEach(async () => {
  await unmountApp()
  vi.unstubAllGlobals()
})

describe('Unified search bar and text search parity', () => {
  it('keeps one pill search bar with an embedded mic and preserves raw typed search/ppu formatting', async () => {
    const { calls } = setupFetch({
      search: (body) =>
        searchResponse(body.query, [
          apiProduct({
            id: 7,
            product_name: 'Shakti Test Moong Dal',
            pack_size: 500,
            unit: 'g',
            mrp: 60,
            distance: 0.2,
          }),
        ]),
    })
    await renderApp()

    const form = appRoot().querySelector<HTMLFormElement>('form.qc-search-row')
    const input = searchInput()
    const mic = appRoot().querySelector<HTMLButtonElement>(
      'form.qc-search-row .qc-mic-btn',
    )
    expect(form).not.toBeNull()
    expect(mic).not.toBeNull()
    expect(form?.contains(input)).toBe(true)
    expect(form?.contains(mic)).toBe(true)
    expect(appRoot().querySelector('.qc-search-btn')).toBeNull()
    expect(appRoot().querySelector('.qc-voice-check')).toBeNull()
    expect(
      appRoot().querySelector('select[aria-label="Voice language"]'),
    ).toBeNull()
    expect(appRoot().querySelector('.qc-heard')).toBeNull()

    await typeAndSearch('moong dal')

    const searchCalls = calls.filter((call) => call.url === '/api/search')
    expect(searchCalls).toHaveLength(1)
    expect(searchCalls[0]).toMatchObject({ body: { query: 'moong dal' } })
    expect(
      calls.some(
        (call) =>
          call.url === '/api/transcribe' || call.url === '/api/refine',
      ),
    ).toBe(false)

    expect(appRoot().querySelector('.qc-summary')?.textContent).toContain(
      '1 product for “moong dal”',
    )
    expect(appRoot().querySelector('.qc-ppu')?.textContent).toContain('₹120.00')
    expect(appRoot().querySelector('.qc-ppu')?.textContent).toContain('per kg')
    expect(appRoot().querySelector('.qc-pack')?.textContent).toContain(
      '₹60.00 per pack',
    )
    expect(appRoot().querySelector('.qc-match')?.textContent).toContain(
      '80% match',
    )

    // Typing a voice phrase such as "next" is still a normal product search.
    await typeAndSearch('next')
    const allSearchCalls = calls.filter((call) => call.url === '/api/search')
    expect(allSearchCalls).toHaveLength(2)
    expect(allSearchCalls[1].body).toEqual({ query: 'next' })
    expect(searchInput().value).toBe('next')
    expect(speechSpeak).not.toHaveBeenCalled()
  })

  it('reflects idle, listening, and transcribing mic states in the pill', async () => {
    setupFetch()
    await renderApp()
    const input = searchInput()
    const mic = appRoot().querySelector<HTMLButtonElement>('.qc-mic-btn')
    if (!mic) throw new Error('Mic button missing')

    expect(mic.disabled).toBe(false)
    expect(mic.getAttribute('data-mic-state')).toBe('idle')
    expect(input.placeholder).toBe('Search products…')

    await act(async () => {
      mic.click()
    })
    await flush()
    expect(recognitionMock.start).toHaveBeenCalledTimes(1)

    recognitionMock.active = true
    recognitionMock.status = 'listening'
    await rerenderApp()
    const listening = appRoot().querySelector<HTMLButtonElement>('.qc-mic-btn')
    expect(listening?.getAttribute('data-mic-state')).toBe('listening')
    expect(listening?.getAttribute('aria-pressed')).toBe('true')
    expect(listening?.getAttribute('title')).toBe('Stop listening')
    expect(searchInput().placeholder).toBe('Listening…')

    await act(async () => {
      listening?.click()
    })
    await flush()
    expect(recognitionMock.stop).toHaveBeenCalledTimes(1)

    recognitionMock.active = true
    recognitionMock.status = 'transcribing'
    await rerenderApp()
    const transcribing =
      appRoot().querySelector<HTMLButtonElement>('.qc-mic-btn')
    expect(transcribing?.disabled).toBe(true)
    expect(transcribing?.getAttribute('data-mic-state')).toBe('transcribing')
    expect(transcribing?.getAttribute('aria-label')).toBe('Transcribing audio…')
    expect(searchInput().placeholder).toBe('Transcribing…')
    expect(
      appRoot().querySelector('.qc-mic-btn .qc-mic-spinner'),
    ).not.toBeNull()
  })
})

describe('Single-shot voice flow', () => {
  it('puts each transcript in the search bar and runs next → refine → local sort → question → reset without spoken replies', async () => {
    const { calls } = setupFetch({
      search: (body) => searchResponse(body.query, TOOR_RESULTS),
      refine: (body) => {
        expect(body.patch).toEqual({ pack_size: 10, unit: 'kg' })
        expect(body.filters).toEqual({
          ...BASE_FILTERS,
          semantic_query: 'toor dal',
        })
        return jsonResponse({
          filters: { ...body.filters, pack_size: 10, unit: 'kg' },
          results: REFINED_RESULTS,
        })
      },
    })
    await renderApp()
    await typeAndSearch('toor dal')
    expect(focusedName()).toBe('Shakti Test Toor Dal 1kg')

    await say('next')
    expect(searchInput().value).toBe('next')
    expect(focusedName()).toBe('Annapurna Demo Toor Dal 10kg')
    expect(
      calls.filter((call) => call.url === '/api/refine'),
    ).toHaveLength(0)
    expect(noticeText()).toBe('')

    await say('10 kg wala')
    expect(searchInput().value).toBe('10 kg wala')
    expect(
      calls.filter((call) => call.url === '/api/refine'),
    ).toHaveLength(1)
    expect(focusedName()).toBe('Annapurna Demo 10kg')
    expect(noticeText()).toBe('')

    await say('cheaper ones')
    expect(searchInput().value).toBe('cheaper ones')
    expect(
      calls.filter((call) => call.url === '/api/refine'),
    ).toHaveLength(1)
    expect(
      Array.from(appRoot().querySelectorAll('.qc-card .qc-name')).map(
        (node) => node.textContent,
      ),
    ).toEqual(['Sagar Dummy 10kg', 'Annapurna Demo 10kg'])
    expect(focusedName()).toBe('Sagar Dummy 10kg')
    expect(noticeText()).toBe('')

    await say("what's the price per kg?")
    expect(searchInput().value).toBe("what's the price per kg?")
    expect(
      calls.filter((call) => call.url === '/api/refine'),
    ).toHaveLength(1)
    expect(noticeText()).toContain('₹70.00 per kg.')

    await say('start over')
    expect(searchInput().value).toBe('start over')
    expect(appRoot().querySelector('.qc-results-section')).toBeNull()
    expect(noticeText()).toBe('')
    expect(
      calls.filter((call) => call.url === '/api/search'),
    ).toHaveLength(1)

    // No TTS, no Heard/Understood panel, no wake/language/reply settings.
    expect(speechSpeak).not.toHaveBeenCalled()
    expect(appRoot().querySelector('.qc-heard')).toBeNull()
    expect(appRoot().querySelector('.qc-voice-mic')).toBeNull()
    expect(
      appRoot().querySelector('select[aria-label="Voice language"]'),
    ).toBeNull()
    expect(appRoot().querySelector('.qc-voice-check')).toBeNull()
  })

  it('runs a voice search immediately, then keeps typed searches raw and command routing local', async () => {
    recognitionMock.active = true
    recognitionMock.status = 'listening'
    const { calls } = setupFetch({
      search: (body) => {
        if (body.query === '10 kg toor dal under 900') {
          return searchResponse(body.query, TOOR_RESULTS.slice(0, 2))
        }
        if (body.query === 'sugar') {
          return searchResponse(body.query, [
            apiProduct({ id: 20, product_name: 'Sagar Sugar 1kg', mrp: 40 }),
            apiProduct({ id: 21, product_name: 'Shakti Sugar 5kg', mrp: 180 }),
          ])
        }
        return searchResponse(body.query, [])
      },
    })
    await renderApp()

    await say('10 kg toor dal under 900')
    expect(searchInput().value).toBe('10 kg toor dal under 900')
    expect(appRoot().querySelector('.qc-summary')?.textContent).toContain(
      '2 products for “10 kg toor dal under 900”',
    )
    expect(recognitionMock.stop).not.toHaveBeenCalled()
    expect(noticeText()).toBe('')

    await typeAndSearch('sugar')
    expect(recognitionMock.stop).not.toHaveBeenCalled()
    expect(searchInput().value).toBe('sugar')
    expect(appRoot().querySelector('.qc-heard')).toBeNull()
    expect(appRoot().querySelector('.qc-summary')?.textContent).toContain(
      '2 products for “sugar”',
    )
    expect(focusedName()).toBe('Sagar Sugar 1kg')

    await say('next')
    expect(searchInput().value).toBe('next')
    expect(focusedName()).toBe('Shakti Sugar 5kg')
    expect(noticeText()).toBe('')

    await say('start over')
    expect(searchInput().value).toBe('start over')
    expect(appRoot().querySelector('.qc-results-section')).toBeNull()

    expect(
      calls
        .filter((call) => call.url === '/api/search')
        .map((call) => (call.body as { query: string }).query),
    ).toEqual(['10 kg toor dal under 900', 'sugar'])
    expect(calls.some((call) => call.url === '/api/transcribe')).toBe(false)
    expect(speechSpeak).not.toHaveBeenCalled()
  })

  it('keeps the previous results and shows a notice when a voice search fails', async () => {
    let failSearch = false
    setupFetch({
      search: (body) => {
        if (failSearch) {
          return jsonResponse({ error: 'backoff' }, 500)
        }
        return searchResponse(body.query, TOOR_RESULTS.slice(0, 2))
      },
    })
    await renderApp()
    await typeAndSearch('toor dal')
    expect(appRoot().querySelectorAll('.qc-card')).toHaveLength(2)

    failSearch = true
    await say('basmati rice')
    expect(searchInput().value).toBe('basmati rice')
    expect(noticeText('.qc-notice-error')).toContain('The search failed: backoff')
    expect(appRoot().querySelectorAll('.qc-card')).toHaveLength(2)
    expect(appRoot().querySelector('.qc-notice-loading')).toBeNull()
  })
})

describe('Edge cases: empty transcript, unknown command, refine failures', () => {
  it('ignores an empty transcript and handles an unknown command without a search', async () => {
    const { calls } = setupFetch()
    await renderApp()

    await say('   ')
    expect(searchInput().value).toBe('')
    expect(appRoot().querySelector('.qc-notice')).toBeNull()
    expect(speechSpeak).not.toHaveBeenCalled()

    await say('???')
    expect(searchInput().value).toBe('???')
    expect(noticeText()).toContain("I didn't understand that")
    expect(calls.filter((call) => call.url === '/api/search')).toHaveLength(0)
  })

  it('keeps previous results on a zero-result refine and on a refine error', async () => {
    let refineMode: 'empty' | 'error' = 'empty'
    const { calls } = setupFetch({
      search: (body) => searchResponse(body.query, TOOR_RESULTS),
      refine: (body) => {
        if (refineMode === 'error') {
          return jsonResponse({ error: 'refine exploded' }, 500)
        }
        return jsonResponse({
          filters: { ...body.filters, pack_size: 10, unit: 'kg' },
          results: [],
        })
      },
    })
    await renderApp()
    await typeAndSearch('toor dal')

    await say('10 kg wala')
    expect(searchInput().value).toBe('10 kg wala')
    expect(noticeText()).toContain('Pack size: 10 kg → 0.')
    expect(noticeText()).toContain('Purane results waise hi hain.')
    expect(appRoot().querySelectorAll('.qc-card')).toHaveLength(3)
    expect(focusedName()).toBe('Shakti Test Toor Dal 1kg')
    expect(appRoot().querySelector('.qc-notice-loading')).toBeNull()

    refineMode = 'error'
    await say('under 100')
    expect(searchInput().value).toBe('under 100')
    expect(noticeText('.qc-notice-error')).toContain(
      "Couldn't update the search",
    )
    expect(noticeText('.qc-notice-error')).toContain('refine exploded')
    expect(noticeText('.qc-notice-error')).toContain(
      'Keeping the previous results',
    )
    expect(appRoot().querySelectorAll('.qc-card')).toHaveLength(3)
    expect(appRoot().querySelector('.qc-notice-loading')).toBeNull()

    // Local "cheaper ones" still works on the kept results.
    refineMode = 'empty'
    await say('cheaper ones')
    expect(searchInput().value).toBe('cheaper ones')
    expect(focusedName()).toBe('Annapurna Demo Toor Dal 10kg')
    expect(
      calls.filter((call) => call.url === '/api/refine'),
    ).toHaveLength(2)
  })
})

describe('Confirmation yes / no / ambiguous', () => {
  it('requires an explicit yes or no and clears pending confirmation', async () => {
    const { calls } = setupFetch({
      search: (body) => searchResponse(body.query, TOOR_RESULTS.slice(0, 2)),
    })
    await renderApp()
    await typeAndSearch('toor dal')

    await say('add it to cart')
    expect(searchInput().value).toBe('add it to cart')
    const prompt =
      'Add Shakti Test Toor Dal 1kg, 1 kg to the cart? Say yes or no.'
    expect(noticeText()).toContain(prompt)

    await say('maybe')
    expect(searchInput().value).toBe('maybe')
    expect(noticeText()).toContain(`Please answer yes or no. ${prompt}`)

    await say('no')
    expect(searchInput().value).toBe('no')
    expect(noticeText()).toContain('Cancelled.')

    await say('next')
    expect(searchInput().value).toBe('next')
    expect(focusedName()).toBe('Annapurna Demo Toor Dal 10kg')
    expect(noticeText()).toBe('')

    await say('place order')
    expect(searchInput().value).toBe('place order')
    expect(noticeText()).toContain(
      'Place the order for 2 products? Say yes or no.',
    )

    await say('yes')
    expect(searchInput().value).toBe('yes')
    expect(noticeText()).toContain(
      "Confirmed, but cart and ordering aren't available yet.",
    )

    // Pending confirmation was cleared: "previous" navigates instead of confirming.
    await say('previous')
    expect(searchInput().value).toBe('previous')
    expect(focusedName()).toBe('Shakti Test Toor Dal 1kg')
    expect(noticeText()).toBe('')

    expect(
      calls.filter((call) => call.url === '/api/search'),
    ).toHaveLength(1)
    expect(
      calls.filter((call) => call.url === '/api/refine'),
    ).toHaveLength(0)
    expect(speechSpeak).not.toHaveBeenCalled()
  })
})

describe('Hindi and Hinglish transcripts still update the bar and results', () => {
  it('routes Devanagari navigation and local sort without any TTS', async () => {
    setupFetch({
      search: (body) => searchResponse(body.query, TOOR_RESULTS.slice(0, 2)),
    })
    await renderApp()
    await typeAndSearch('toor dal')

    await say('अगला')
    expect(searchInput().value).toBe('अगला')
    expect(focusedName()).toBe('Annapurna Demo Toor Dal 10kg')
    expect(noticeText()).toBe('')

    await say('पिछला')
    expect(searchInput().value).toBe('पिछला')
    expect(focusedName()).toBe('Shakti Test Toor Dal 1kg')
    expect(noticeText()).toBe('')

    await say('सस्ता वाला')
    expect(searchInput().value).toBe('सस्ता वाला')
    expect(focusedName()).toBe('Annapurna Demo Toor Dal 10kg')
    expect(speechSpeak).not.toHaveBeenCalled()
  })
})

describe('Browser fallback states and mic notices', () => {
  it('shows clear inline messages and disables the mic when unsupported or insecure', async () => {
    recognitionMock.supported = false
    recognitionMock.secureContext = true
    setupFetch()
    await renderApp()
    const disabledButton =
      appRoot().querySelector<HTMLButtonElement>('.qc-mic-btn')
    expect(disabledButton?.disabled).toBe(true)
    expect(appRoot().querySelector('[role="alert"]')?.textContent).toContain(
      'Voice input needs MediaRecorder and WebAudio',
    )
    await unmountApp()

    recognitionMock.supported = true
    recognitionMock.secureContext = false
    await renderApp()
    const insecureButton =
      appRoot().querySelector<HTMLButtonElement>('.qc-mic-btn')
    expect(insecureButton?.disabled).toBe(true)
    expect(appRoot().querySelector('[role="alert"]')?.textContent).toContain(
      'Microphone requires localhost or HTTPS',
    )
    expect(recognitionMock.start).not.toHaveBeenCalled()
  })

  it('shows hook errors and no-speech notices under the bar', async () => {
    setupFetch()
    recognitionMock.notice = 'No speech detected. Try again.'
    await renderApp()
    expect(noticeText()).toBe('No speech detected. Try again.')
    expect(appRoot().querySelector('.qc-notice-error')).toBeNull()

    recognitionMock.notice = null
    recognitionMock.error =
      'Microphone permission denied. Allow mic access and try again.'
    await rerenderApp()
    expect(noticeText('.qc-notice-error')).toBe(
      'Microphone permission denied. Allow mic access and try again.',
    )
    expect(recognitionMock.start).not.toHaveBeenCalled()
  })
})

describe('Loading, error, keyboard support and responsive markup', () => {
  it('shows loading and error states while allowing keyboard navigation', async () => {
    let resolveSearch: ((response: Response) => void) | null = null
    let mode: 'pending' | 'error' = 'pending'
    const { fetchMock } = setupFetch({
      search: () =>
        new Promise<Response>((resolve) => {
          if (mode === 'error') {
            resolve(jsonResponse({ error: 'boom' }, 500))
          } else {
            resolveSearch = resolve
          }
        }),
    })
    await renderApp()

    const input = searchInput()

    // "/" focuses search; Escape clears the typed query.
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: '/', bubbles: true }),
      )
    })
    expect(document.activeElement).toBe(input)
    await setInputValue(input, 'toor dal')
    expect(input.value).toBe('toor dal')
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      )
    })
    expect(input.value).toBe('')

    // Ctrl/Cmd+K also focuses search.
    input.blur()
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }),
      )
    })
    expect(document.activeElement).toBe(input)

    // Submit while the request is pending: loading state is announced.
    await setInputValue(input, 'toor dal')
    const form = appRoot().querySelector<HTMLFormElement>('form.qc-search-row')
    await act(async () => {
      form?.dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      )
    })
    expect(appRoot().querySelector('.qc-notice-loading')?.textContent).toContain(
      'Searching products…',
    )
    expect(appRoot().querySelector('.qc-spinner')).not.toBeNull()
    expect(appRoot().querySelector('main')?.getAttribute('aria-busy')).toBe(
      'true',
    )
    expect(
      appRoot().querySelector<HTMLButtonElement>('.qc-mic-btn')?.disabled,
    ).toBe(true)

    // Resolve with results, then navigate cards with the keyboard.
    await act(async () => {
      resolveSearch?.(searchResponse('toor dal', TOOR_RESULTS.slice(0, 2)))
    })
    await flush()
    expect(appRoot().querySelector('.qc-notice-loading')).toBeNull()
    expect(appRoot().querySelector('main')?.getAttribute('aria-busy')).toBe(
      'false',
    )
    expect(
      appRoot().querySelector<HTMLButtonElement>('.qc-mic-btn')?.disabled,
    ).toBe(false)
    const cards = Array.from(
      appRoot().querySelectorAll<HTMLButtonElement>('.qc-card'),
    )
    expect(cards).toHaveLength(2)
    cards[0].focus()
    await act(async () => {
      cards[0].dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'ArrowDown',
          bubbles: true,
          cancelable: true,
        }),
      )
    })
    expect(document.activeElement).toBe(cards[1])
    expect(cards[1].classList.contains('qc-focus')).toBe(true)
    expect(focusedName()).toBe('Annapurna Demo Toor Dal 10kg')

    // A failed typed search shows a friendly error notice.
    mode = 'error'
    await typeAndSearch('toor dal')
    expect(appRoot().querySelector('.qc-notice-error')?.textContent).toContain(
      'The search failed: boom',
    )
    expect(fetchMock).toHaveBeenCalled()
  })

  it('maps network failures to a friendly message and supports Home/End/ArrowUp', async () => {
    setupFetch({
      search: () => {
        throw new TypeError('fetch failed')
      },
    })
    await renderApp()
    await typeAndSearch('toor dal')
    expect(appRoot().querySelector('.qc-notice-error')?.textContent).toContain(
      'Could not reach the QuickCart server. Check that the API is running and try again.',
    )

    // Re-render with results to exercise the remaining result-card keys.
    await unmountApp()
    setupFetch({
      search: (body) => searchResponse(body.query, TOOR_RESULTS),
    })
    await renderApp()
    await typeAndSearch('toor dal')
    const cards = Array.from(
      appRoot().querySelectorAll<HTMLButtonElement>('.qc-card'),
    )
    const press = async (card: HTMLButtonElement, key: string) => {
      await act(async () => {
        card.dispatchEvent(
          new KeyboardEvent('keydown', {
            key,
            bubbles: true,
            cancelable: true,
          }),
        )
      })
    }
    cards[0].focus()
    await press(cards[0], 'End')
    expect(document.activeElement).toBe(cards[2])
    expect(focusedName()).toBe('Sagar Dummy Toor Dal 5kg')
    await press(cards[2], 'Home')
    expect(document.activeElement).toBe(cards[0])
    await press(cards[0], 'ArrowDown')
    await press(cards[1], 'ArrowUp')
    expect(document.activeElement).toBe(cards[0])
    expect(focusedName()).toBe('Shakti Test Toor Dal 1kg')
  })
})


describe('Autocomplete suggestions', () => {
  it('debounces /api/suggest, shows a listbox, and applies keyboard selection', async () => {
    const { calls } = setupFetch({
      suggest: (query) => {
        if (query !== 'bes') return jsonResponse({ suggestions: [] })
        return jsonResponse({
          suggestions: [
            { label: 'Besan', type: 'product' },
            { label: 'Besan 5kg', type: 'product' },
            { label: 'Shakti Test', type: 'brand' },
          ],
        })
      },
      search: (body) =>
        searchResponse(body.query, [
          apiProduct({ id: 30, product_name: 'Shakti Test Besan 1kg' }),
        ]),
    })
    await renderApp()
    const input = await focusSearchInput()
    await setInputValue(input, 'bes')
    await flush()

    // Nothing until the debounce window finishes.
    expect(
      calls.filter((call) => call.url.startsWith('/api/suggest?')),
    ).toHaveLength(0)
    await waitForSuggestions()

    const suggestCalls = calls.filter((call) =>
      call.url.startsWith('/api/suggest?'),
    )
    expect(suggestCalls).toHaveLength(1)
    expect(suggestCalls[0].url).toContain('q=bes')
    expect(suggestCalls[0].url).toContain('limit=8')

    const listbox = appRoot().querySelector('[role="listbox"]')
    expect(listbox).not.toBeNull()
    const options = appRoot().querySelectorAll('[role="option"]')
    expect(Array.from(options).map((node) => node.textContent)).toEqual([
      'BesanProduct',
      'Besan 5kgProduct',
      'Shakti TestBrand',
    ])
    expect(input.getAttribute('aria-expanded')).toBe('true')
    expect(input.getAttribute('aria-controls')).toBe('qc-suggest-listbox')

    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
      )
    })
    expect(options[0].getAttribute('aria-selected')).toBe('true')
    expect(input.getAttribute('aria-activedescendant')).toBe(
      'qc-suggestion-0',
    )

    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      )
    })
    await flush()

    expect(input.value).toBe('Besan')
    const searchCalls = calls.filter((call) => call.url === '/api/search')
    expect(searchCalls).toHaveLength(1)
    expect(searchCalls[0].body).toEqual({ query: 'Besan' })
    expect(appRoot().querySelector('[role="listbox"]')).toBeNull()
    expect(appRoot().querySelector('.qc-summary')?.textContent).toContain(
      '1 product for “Besan”',
    )
    // Selecting a suggestion does not fetch suggestions again for that value.
    await waitForSuggestions()
    expect(
      calls.filter((call) => call.url.startsWith('/api/suggest?')),
    ).toHaveLength(1)
  })

  it('applies a clicked suggestion and runs search for it', async () => {
    const { calls } = setupFetch({
      suggest: () =>
        jsonResponse({
          suggestions: [
            { label: 'Toor Dal', type: 'product' },
            { label: 'Dal', type: 'category' },
          ],
        }),
      search: (body) => searchResponse(body.query, []),
    })
    await renderApp()
    const input = await focusSearchInput()
    await setInputValue(input, 'toor')
    await waitForSuggestions()

    const options = appRoot().querySelectorAll<HTMLElement>('[role="option"]')
    expect(options).toHaveLength(2)
    await act(async () => {
      options[0].dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, cancelable: true }),
      )
      options[0].click()
    })
    await flush()
    expect(input.value).toBe('Toor Dal')
    const searchCalls = calls.filter((call) => call.url === '/api/search')
    expect(searchCalls).toHaveLength(1)
    expect(searchCalls[0].body).toEqual({ query: 'Toor Dal' })
    expect(appRoot().querySelector('[role="listbox"]')).toBeNull()
  })

  it('closes the suggestion list on Escape before clearing the query', async () => {
    const { calls } = setupFetch({
      suggest: () =>
        jsonResponse({ suggestions: [{ label: 'Besan', type: 'product' }] }),
    })
    await renderApp()
    const input = await focusSearchInput()
    await setInputValue(input, 'bes')
    await waitForSuggestions()
    expect(appRoot().querySelector('[role="listbox"]')).not.toBeNull()

    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      )
    })
    expect(appRoot().querySelector('[role="listbox"]')).toBeNull()
    expect(input.value).toBe('bes')
    expect(calls.filter((call) => call.url === '/api/search')).toHaveLength(0)
  })
})

describe('Filter relaxation notices', () => {
  it('shows which filters were relaxed while keeping results visible', async () => {
    setupFetch({
      search: () =>
        jsonResponse({
          filters: { ...BASE_FILTERS, max_price: 500 },
          results: TOOR_RESULTS.slice(0, 2),
          relaxations: ['pack_size', 'unit', 'max_price'],
          relaxed: true,
        }),
    })
    await renderApp()
    await typeAndSearch('5 kg toor dal under 500')

    expect(appRoot().querySelector('.qc-summary')?.textContent).toContain(
      '2 products for “5 kg toor dal under 500”',
    )
    expect(noticeText()).toContain('No exact match')
    expect(noticeText()).toContain('pack size')
    expect(noticeText()).toContain('price limit')
  })

  it('shows relaxed notices for voice product searches too', async () => {
    setupFetch({
      search: () =>
        jsonResponse({
          filters: BASE_FILTERS,
          results: TOOR_RESULTS,
          relaxations: ['brand', 'category'],
          relaxed: true,
        }),
    })
    await renderApp()
    await say('toor dal')
    expect(noticeText()).toContain('brand')
    expect(noticeText()).toContain('category')
  })
})
