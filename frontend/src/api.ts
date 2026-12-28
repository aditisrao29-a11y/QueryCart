import type {
  MetaResponse,
  RefineRequest,
  SearchResponse,
  Suggestion,
} from './types'

const NETWORK_ERROR =
  'Could not reach the QuickCart server. Check that the API is running and try again.'

async function parseError(response: Response): Promise<string> {
  const fallback = `Request failed (${response.status})`
  try {
    const body = await response.json()
    if (typeof body?.error === 'string') return body.error
    if (typeof body?.detail === 'string') return body.detail
    return fallback
  } catch {
    return fallback
  }
}

async function request(url: string, init?: RequestInit): Promise<Response> {
  let response: Response
  try {
    response = await fetch(url, init)
  } catch (err) {
    if (
      err &&
      typeof err === 'object' &&
      'name' in err &&
      (err as { name: unknown }).name === 'AbortError'
    ) {
      throw err
    }
    throw new Error(NETWORK_ERROR)
  }
  if (!response.ok) {
    throw new Error(await parseError(response))
  }
  return response
}

async function postJson<T>(url: string, payload: unknown): Promise<T> {
  const response = await request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return (await response.json()) as T
}

export function searchProducts(query: string): Promise<SearchResponse> {
  return postJson<SearchResponse>('/api/search', { query })
}

export async function getSuggestions(
  query: string,
  signal?: AbortSignal,
): Promise<Suggestion[]> {
  const params = new URLSearchParams({ q: query, limit: '8' })
  const response = await request(`/api/suggest?${params.toString()}`, {
    signal,
  })
  const data = (await response.json()) as { suggestions?: Suggestion[] }
  if (!Array.isArray(data.suggestions)) return []
  return data.suggestions.filter(
    (item): item is Suggestion =>
      !!item &&
      typeof item.label === 'string' &&
      (item.type === 'product' ||
        item.type === 'brand' ||
        item.type === 'category'),
  )
}

export function refineSearch(payload: RefineRequest): Promise<SearchResponse> {
  return postJson<SearchResponse>('/api/refine', payload)
}

function audioExtension(mimeType: string): string {
  const type = mimeType.toLowerCase()
  if (type.includes('mp4') || type.includes('m4a')) return 'mp4'
  if (type.includes('ogg')) return 'ogg'
  if (type.includes('wav')) return 'wav'
  return 'webm'
}

/** Send one recorded utterance to the local faster-whisper endpoint. */
export async function transcribeAudio(
  blob: Blob,
  language?: string,
): Promise<string> {
  const form = new FormData()
  const extension = audioExtension(blob.type)
  form.append('file', blob, `utterance.${extension}`)
  if (language) form.append('language', language)
  const response = await request('/api/transcribe', {
    method: 'POST',
    body: form,
  })
  const data = (await response.json()) as { text?: string }
  return typeof data.text === 'string' ? data.text : ''
}

let metaCache: MetaResponse | null = null
let metaPromise: Promise<MetaResponse> | null = null

/** Fetch brand/category metadata once per page load (cached in memory). */
export function getMeta(): Promise<MetaResponse> {
  if (metaCache) return Promise.resolve(metaCache)
  if (!metaPromise) {
    metaPromise = request('/api/meta')
      .then(async (response) => {
        const data = (await response.json()) as MetaResponse
        metaCache = data
        return data
      })
      .catch((err) => {
        metaPromise = null
        throw err
      })
  }
  return metaPromise
}
