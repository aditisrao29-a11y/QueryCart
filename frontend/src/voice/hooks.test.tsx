// @vitest-environment jsdom
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  IDLE_TIMEOUT_MS,
  NO_SPEECH_NOTICE_MS,
  UNSUPPORTED_BROWSER_MESSAGE,
  canUseLocalCapture,
  micErrorMessage,
  pickRecorderMimeType,
  useSpeechRecognition,
} from './useSpeechRecognition'

let currentRms = 0

const fakeAnalyser = {
  fftSize: 2048,
  smoothingTimeConstant: 0.2,
  connect() {},
  getFloatTimeDomainData(buffer: Float32Array) {
    buffer.fill(currentRms)
  },
}

const audioContexts: FakeAudioContext[] = []

class FakeAudioContext {
  state = 'running'
  destination = {}
  constructor() {
    audioContexts.push(this)
  }
  createMediaStreamSource() {
    return { connect() {} }
  }
  createAnalyser() {
    return fakeAnalyser
  }
  createGain() {
    return { gain: { value: 0 }, connect() {} }
  }
  async resume() {
    this.state = 'running'
  }
  async close() {
    this.state = 'closed'
  }
}

let supportedMimeTypes = new Set([
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/mp4',
])
let failMimeType: string | null = null
let recorderInstances: FakeMediaRecorder[] = []
let recorderOptions: Array<{ mimeType?: string } | undefined> = []

class FakeMediaRecorder {
  static isTypeSupported = vi.fn((type: string) => supportedMimeTypes.has(type))
  stream: MediaStream
  mimeType = ''
  state: 'inactive' | 'recording' | 'paused' = 'inactive'
  ondataavailable: ((event: { data: Blob }) => void) | null = null
  onstop: ((event?: Event) => void) | null = null
  onerror: ((event?: Event) => void) | null = null
  timeslice: number | null = null

  constructor(stream: MediaStream, options?: { mimeType?: string }) {
    if (options?.mimeType && options.mimeType === failMimeType) {
      throw new Error('mime type rejected')
    }
    this.stream = stream
    this.mimeType = options?.mimeType ?? ''
    recorderInstances.push(this)
    recorderOptions.push(options)
  }

  start(timeslice?: number) {
    this.state = 'recording'
    this.timeslice = timeslice ?? null
  }

  stop() {
    if (this.state === 'inactive') return
    this.state = 'inactive'
    const chunk = new Blob([new Uint8Array([1, 2, 3, 4])], {
      type: this.mimeType || 'audio/webm',
    })
    this.ondataavailable?.({ data: chunk })
    this.onstop?.()
  }
}

interface TranscribeRequest {
  language: FormDataEntryValue | null
  file: FormDataEntryValue | null
}

let transcribeRequests: TranscribeRequest[] = []
let nextTranscript = 'next'
let transcribeShouldFail = false
let fetchMock: ReturnType<typeof vi.fn>

let mediaStreamStops: Array<ReturnType<typeof vi.fn>> = []
let userMediaMock: ReturnType<typeof vi.fn>

let capture: ReturnType<typeof useSpeechRecognition> | null = null
let finalTranscripts: string[] = []
let root: Root | null = null
let container: HTMLDivElement | null = null

function Harness() {
  const recognition = useSpeechRecognition({
    onFinalTranscript: async (text) => {
      finalTranscripts.push(text)
    },
  })

  useEffect(() => {
    capture = recognition
  })

  return (
    <div>
      <span data-testid="status">{recognition.status}</span>
      <span data-testid="active">{String(recognition.active)}</span>
      <span data-testid="supported">{String(recognition.supported)}</span>
      <span data-testid="secure">{String(recognition.secureContext)}</span>
      <span data-testid="error">{recognition.error ?? ''}</span>
      <span data-testid="notice">{recognition.notice ?? ''}</span>
    </div>
  )
}

function text(testId: string): string {
  return container?.querySelector(`[data-testid="${testId}"]`)?.textContent ?? ''
}

async function flush() {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve()
  })
}

async function renderHarness() {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  const r = root
  await act(async () => {
    r.render(<Harness />)
  })
  await flush()
}

async function startCapture() {
  if (!capture) throw new Error('Harness not mounted')
  await act(async () => {
    await capture?.start()
  })
  await flush()
}

async function advanceTicks(count: number, rms?: number) {
  for (let i = 0; i < count; i += 1) {
    await act(async () => {
      if (rms !== undefined) currentRms = rms
      vi.advanceTimersByTime(60)
    })
  }
}

async function recordUtterance() {
  await advanceTicks(2, 0.05)
  await advanceTicks(3, 0.05)
  currentRms = 0
  await advanceTicks(24, 0)
  await flush()
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: [
      'setInterval',
      'clearInterval',
      'setTimeout',
      'clearTimeout',
      'performance',
      'Date',
    ],
  })
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
    .IS_REACT_ACT_ENVIRONMENT = true
  currentRms = 0
  supportedMimeTypes = new Set([
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ])
  failMimeType = null
  recorderInstances = []
  recorderOptions = []
  audioContexts.length = 0
  transcribeRequests = []
  nextTranscript = 'next'
  transcribeShouldFail = false
  mediaStreamStops = []
  finalTranscripts = []
  capture = null

  Object.defineProperty(window, 'isSecureContext', {
    value: true,
    configurable: true,
    writable: true,
  })
  Object.defineProperty(window, 'AudioContext', {
    value: FakeAudioContext,
    configurable: true,
    writable: true,
  })
  vi.stubGlobal('MediaRecorder', FakeMediaRecorder)

  userMediaMock = vi.fn(async () => {
    const stop = vi.fn()
    mediaStreamStops.push(stop)
    return {
      getTracks: () => [{ stop }],
    } as unknown as MediaStream
  })
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: userMediaMock },
    configurable: true,
  })

  fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const form = init?.body as FormData
    transcribeRequests.push({
      language: form.get('language'),
      file: form.get('file'),
    })
    if (transcribeShouldFail) {
      return {
        ok: false,
        status: 500,
        json: async () => ({ error: 'stt down' }),
      } as Response
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ text: nextTranscript }),
    } as Response
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(async () => {
  const r = root
  root = null
  if (r) {
    await act(async () => {
      r.unmount()
    })
  }
  container?.remove()
  container = null
  capture = null
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('single-shot voice capture hook', () => {
  it('records one utterance, omits language, emits the transcript, and turns the mic off', async () => {
    await renderHarness()
    expect(text('supported')).toBe('true')
    expect(text('secure')).toBe('true')
    expect(text('status')).toBe('idle')

    await startCapture()
    expect(text('active')).toBe('true')
    expect(text('status')).toBe('listening')
    // Recording starts immediately so the first word is captured as pre-roll.
    expect(recorderInstances).toHaveLength(1)
    expect(recorderInstances[0].state).toBe('recording')
    expect(userMediaMock).toHaveBeenCalledTimes(1)
    expect(userMediaMock).toHaveBeenCalledWith({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    })

    nextTranscript = 'next'
    await recordUtterance()
    expect(transcribeRequests).toHaveLength(1)
    expect(transcribeRequests[0].language).toBeNull()
    expect(transcribeRequests[0].file).toBeInstanceOf(File)
    expect((transcribeRequests[0].file as File).name).toBe('utterance.webm')
    expect(finalTranscripts).toEqual(['next'])
    expect(recorderInstances).toHaveLength(1)
    expect(recorderInstances[0].state).toBe('inactive')
    expect(text('status')).toBe('idle')
    expect(text('active')).toBe('false')
    expect(text('error')).toBe('')
    expect(text('notice')).toBe('')
    expect(mediaStreamStops[0]).toHaveBeenCalledTimes(1)
    expect(audioContexts[0].state).toBe('closed')

    // Staying idle never auto-restarts capture or emits a no-speech notice.
    await act(async () => {
      vi.advanceTimersByTime(IDLE_TIMEOUT_MS * 2)
    })
    expect(transcribeRequests).toHaveLength(1)
    expect(recorderInstances).toHaveLength(1)
    expect(finalTranscripts).toEqual(['next'])
    expect(text('status')).toBe('idle')

    // A second click starts a fresh capture session.
    nextTranscript = 'cheaper ones'
    await startCapture()
    expect(userMediaMock).toHaveBeenCalledTimes(2)
    await recordUtterance()
    expect(transcribeRequests).toHaveLength(2)
    expect(finalTranscripts).toEqual(['next', 'cheaper ones'])
    expect(text('status')).toBe('idle')
    expect(text('active')).toBe('false')
  })

  it('keeps listening through a natural mid-phrase pause before stopping on silence', async () => {
    await renderHarness()
    await startCapture()

    await advanceTicks(2, 0.05)
    expect(text('status')).toBe('speech')
    // 15 quiet ticks (~900 ms) is shorter than the 1.3 s end-of-speech window.
    await advanceTicks(15, 0)
    expect(text('status')).toBe('speech')
    expect(transcribeRequests).toHaveLength(0)

    // Speech resumes, extending the utterance.
    await advanceTicks(2, 0.05)
    await advanceTicks(15, 0)
    expect(transcribeRequests).toHaveLength(0)

    currentRms = 0
    await advanceTicks(9, 0)
    await flush()
    expect(transcribeRequests).toHaveLength(1)
    expect(finalTranscripts).toEqual(['next'])
    expect(text('status')).toBe('idle')
  })

  it('turns itself off after six seconds with no speech and clears the notice', async () => {
    await renderHarness()
    await startCapture()
    expect(text('active')).toBe('true')

    await act(async () => {
      vi.advanceTimersByTime(IDLE_TIMEOUT_MS + 60)
    })
    await flush()

    expect(text('active')).toBe('false')
    expect(text('status')).toBe('idle')
    expect(text('notice')).toBe('No speech detected. Try again.')
    expect(text('error')).toBe('')
    expect(transcribeRequests).toHaveLength(0)
    expect(finalTranscripts).toHaveLength(0)
    expect(mediaStreamStops[0]).toHaveBeenCalledTimes(1)
    expect(audioContexts[0].state).toBe('closed')

    await act(async () => {
      vi.advanceTimersByTime(NO_SPEECH_NOTICE_MS + 100)
    })
    expect(text('notice')).toBe('')

    // The next click still works after a no-speech timeout.
    nextTranscript = 'next'
    await startCapture()
    expect(userMediaMock).toHaveBeenCalledTimes(2)
    await recordUtterance()
    expect(finalTranscripts).toEqual(['next'])
  })

  it('treats an empty transcript as no speech and returns to idle', async () => {
    await renderHarness()
    await startCapture()
    nextTranscript = '   '
    await recordUtterance()
    expect(transcribeRequests).toHaveLength(1)
    expect(finalTranscripts).toHaveLength(0)
    expect(text('active')).toBe('false')
    expect(text('status')).toBe('idle')
    expect(text('notice')).toBe('No speech detected. Try again.')
    expect(mediaStreamStops[0]).toHaveBeenCalledTimes(1)
  })

  it('reports transcription errors, returns to idle, and allows retry', async () => {
    await renderHarness()
    await startCapture()
    transcribeShouldFail = true
    await recordUtterance()

    expect(text('error')).toContain("Couldn't transcribe audio: stt down")
    expect(text('active')).toBe('false')
    expect(text('status')).toBe('idle')
    expect(finalTranscripts).toHaveLength(0)

    transcribeShouldFail = false
    nextTranscript = 'next'
    await startCapture()
    expect(text('error')).toBe('')
    expect(text('status')).toBe('listening')
    await recordUtterance()
    expect(finalTranscripts).toEqual(['next'])
    expect(text('error')).toBe('')
    expect(text('active')).toBe('false')
  })

  it('cancels listening or recording without transcribing when stop is called', async () => {
    await renderHarness()
    await startCapture()
    await act(async () => {
      capture?.stop()
    })
    expect(text('active')).toBe('false')
    expect(text('status')).toBe('idle')
    expect(transcribeRequests).toHaveLength(0)
    expect(mediaStreamStops[0]).toHaveBeenCalledTimes(1)
    expect(audioContexts[0].state).toBe('closed')

    await startCapture()
    await advanceTicks(2, 0.05)
    expect(text('status')).toBe('speech')
    expect(recorderInstances.at(-1)?.state).toBe('recording')
    await act(async () => {
      capture?.stop()
    })
    expect(text('active')).toBe('false')
    expect(text('status')).toBe('idle')
    expect(recorderInstances.at(-1)?.state).toBe('inactive')
    expect(transcribeRequests).toHaveLength(0)
    expect(finalTranscripts).toHaveLength(0)
  })

  it('drops a late transcription response if the user stopped the session', async () => {
    await renderHarness()
    let resolveFetch: ((response: Response) => void) | null = null
    fetchMock.mockImplementationOnce((_input: RequestInfo | URL, init?: RequestInit) => {
      const form = init?.body as FormData
      transcribeRequests.push({
        language: form.get('language'),
        file: form.get('file'),
      })
      return new Promise<Response>((resolve) => {
        resolveFetch = resolve
      })
    })

    await startCapture()
    nextTranscript = 'next'
    await recordUtterance()
    expect(text('status')).toBe('transcribing')
    expect(text('active')).toBe('true')

    await act(async () => {
      capture?.stop()
    })
    await act(async () => {
      resolveFetch?.({
        ok: true,
        status: 200,
        json: async () => ({ text: 'next' }),
      } as Response)
      await Promise.resolve()
    })
    await flush()

    expect(finalTranscripts).toHaveLength(0)
    expect(text('status')).toBe('idle')
    expect(text('active')).toBe('false')
  })
})

describe('browser support and error paths', () => {
  it('exposes helper checks and rejects insecure contexts clearly', async () => {
    expect(canUseLocalCapture()).toBe(true)
    expect(pickRecorderMimeType()).toBe('audio/webm;codecs=opus')
    expect(micErrorMessage({ name: 'NotFoundError' })).toBe(
      'No microphone found on this device.',
    )

    Object.defineProperty(window, 'isSecureContext', {
      value: false,
      configurable: true,
      writable: true,
    })
    await renderHarness()
    expect(text('secure')).toBe('false')
    await startCapture()
    expect(text('error')).toContain('Microphone requires localhost or HTTPS')
    expect(text('active')).toBe('false')
    expect(userMediaMock).not.toHaveBeenCalled()
  })

  it('reports unsupported browsers and permission denials', async () => {
    vi.stubGlobal('MediaRecorder', undefined)
    await renderHarness()
    expect(text('supported')).toBe('false')
    await startCapture()
    expect(text('error')).toBe(UNSUPPORTED_BROWSER_MESSAGE)
    expect(text('active')).toBe('false')

    const r = root
    if (r) {
      await act(async () => {
        r.unmount()
      })
    }
    root = null
    container?.remove()
    container = null
    capture = null

    vi.stubGlobal('MediaRecorder', FakeMediaRecorder)
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia: vi.fn(async () => {
          throw { name: 'NotAllowedError' }
        }),
      },
      configurable: true,
    })
    await renderHarness()
    expect(text('supported')).toBe('true')
    await startCapture()
    expect(text('error')).toContain(
      'Microphone permission denied. Allow mic access and try again.',
    )
    expect(text('active')).toBe('false')
    expect(text('status')).toBe('idle')
  })

  it('falls back to the next supported recorder mime type (mp4)', async () => {
    supportedMimeTypes = new Set(['audio/mp4'])
    await renderHarness()
    await startCapture()
    await recordUtterance()
    expect(recorderOptions[0]).toEqual({ mimeType: 'audio/mp4' })
    expect(transcribeRequests[0].language).toBeNull()
    expect((transcribeRequests[0].file as File).name).toBe('utterance.mp4')
    expect(finalTranscripts).toEqual(['next'])
    expect(text('status')).toBe('idle')
  })

  it('retries MediaRecorder construction without options when a mime type is rejected', async () => {
    failMimeType = 'audio/webm;codecs=opus'
    await renderHarness()
    await startCapture()
    await recordUtterance()
    expect(recorderInstances).toHaveLength(1)
    expect(recorderOptions[0]).toBeUndefined()
    expect(recorderInstances[0].state).toBe('inactive')
    expect(finalTranscripts).toEqual(['next'])
    expect(text('error')).toBe('')
    expect(text('status')).toBe('idle')
  })
})
