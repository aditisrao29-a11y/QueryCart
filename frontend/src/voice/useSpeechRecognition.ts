import { useEffect, useRef, useState } from 'react'
import { transcribeAudio } from '../api'

export type RecognitionStatus =
  | 'idle'
  | 'listening'
  | 'speech'
  | 'transcribing'

export interface SpeechRecognitionOptions {
  onFinalTranscript: (transcript: string) => void | Promise<void>
  onError?: (message: string) => void
}

export interface SpeechRecognitionControls {
  supported: boolean
  secureContext: boolean
  active: boolean
  status: RecognitionStatus
  error: string | null
  notice: string | null
  start: () => Promise<void>
  stop: () => void
}

export const IDLE_TIMEOUT_MS = 6000
export const NO_SPEECH_NOTICE_MS = 3500
export const INSECURE_CONTEXT_MESSAGE =
  'Microphone requires localhost or HTTPS. Open QuickCart on http://localhost or an HTTPS URL.'
export const UNSUPPORTED_BROWSER_MESSAGE =
  'Voice input needs MediaRecorder and WebAudio. Use a current Chrome, Edge, or Safari.'

const TICK_MS = 60
const START_FRAMES = 2
const SPEECH_START_RMS = 0.018
const SPEECH_CONTINUE_RMS = 0.011
const SILENCE_MS = 1300
const MAX_UTTERANCE_MS = 15_000
const NO_SPEECH_MESSAGE = 'No speech detected. Try again.'

export function canUseLocalCapture(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getUserMedia === 'function' &&
    typeof MediaRecorder !== 'undefined' &&
    typeof window.AudioContext !== 'undefined'
  )
}

export function pickRecorderMimeType(): string | undefined {
  if (
    typeof MediaRecorder === 'undefined' ||
    typeof MediaRecorder.isTypeSupported !== 'function'
  ) {
    return undefined
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ]
  return candidates.find((type) => MediaRecorder.isTypeSupported(type))
}

export function micErrorMessage(err: unknown): string {
  const name =
    err instanceof DOMException
      ? err.name
      : err && typeof err === 'object' && 'name' in err
        ? String((err as { name: unknown }).name)
        : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Microphone permission denied. Allow mic access and try again.'
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No microphone found on this device.'
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Microphone is busy or unavailable. Close other apps using it and retry.'
  }
  return 'Could not start the microphone. Check localhost/HTTPS and permissions.'
}

/**
 * One-click, single-shot microphone capture using MediaRecorder + WebAudio VAD.
 *
 * Recording starts as soon as the mic is ready so the first short word (for
 * example "ek" in "ek kilo wala") is never clipped. While no speech is heard,
 * the session stays in ``listening`` and turns itself off after
 * ``IDLE_TIMEOUT_MS``. Once speech starts, a longer silence window ends the
 * utterance (or ``MAX_UTTERANCE_MS`` caps it), the audio is sent to the local
 * faster-whisper `/api/transcribe` endpoint, the transcript is handed to
 * ``onFinalTranscript``, and the mic turns off. It does not auto-restart; the
 * user clicks the mic again for another utterance.
 */
export function useSpeechRecognition(
  options: SpeechRecognitionOptions,
): SpeechRecognitionControls {
  const [supported] = useState(() => canUseLocalCapture())
  const [secureContext] = useState(
    () => typeof window === 'undefined' || window.isSecureContext !== false,
  )
  const [active, setActive] = useState(false)
  const [status, setStatus] = useState<RecognitionStatus>('idle')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const activeRef = useRef(false)
  const onFinalRef = useRef(options.onFinalTranscript)
  const onErrorRef = useRef(options.onError)
  const startRequestRef = useRef(0)
  const sessionSeqRef = useRef(0)

  const streamRef = useRef<MediaStream | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const sampleBufferRef = useRef<Float32Array<ArrayBuffer> | null>(null)
  const monitorTimerRef = useRef<number | null>(null)
  const noticeTimerRef = useRef<number | null>(null)

  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const listeningStartedAtRef = useRef(0)
  const speechStartedAtRef = useRef(0)
  const lastSpeechAtRef = useRef(0)
  const speechFramesRef = useRef(0)
  const speechDetectedRef = useRef(false)
  const processingRef = useRef(false)

  useEffect(() => {
    onFinalRef.current = options.onFinalTranscript
  }, [options.onFinalTranscript])
  useEffect(() => {
    onErrorRef.current = options.onError
  }, [options.onError])

  function clearNoticeTimer() {
    if (noticeTimerRef.current != null) {
      window.clearTimeout(noticeTimerRef.current)
      noticeTimerRef.current = null
    }
  }

  function readRms(): number {
    const analyser = analyserRef.current
    if (!analyser) return 0
    let buffer = sampleBufferRef.current
    if (!buffer || buffer.length !== analyser.fftSize) {
      buffer = new Float32Array(analyser.fftSize)
      sampleBufferRef.current = buffer
    }
    analyser.getFloatTimeDomainData(buffer)
    let sum = 0
    for (let i = 0; i < buffer.length; i += 1) {
      const value = buffer[i]
      sum += value * value
    }
    return Math.sqrt(sum / buffer.length)
  }

  function stopMonitor() {
    if (monitorTimerRef.current != null) {
      window.clearInterval(monitorTimerRef.current)
      monitorTimerRef.current = null
    }
  }

  function discardRecorder() {
    const recorder = recorderRef.current
    recorderRef.current = null
    chunksRef.current = []
    if (!recorder) return
    recorder.ondataavailable = null
    recorder.onstop = null
    recorder.onerror = null
    if (recorder.state !== 'inactive') {
      try {
        recorder.stop()
      } catch {
        // Recorder was already stopping.
      }
    }
  }

  function cleanupCapture() {
    stopMonitor()
    discardRecorder()
    const stream = streamRef.current
    streamRef.current = null
    if (stream) {
      for (const track of stream.getTracks()) track.stop()
    }
    const ctx = audioCtxRef.current
    audioCtxRef.current = null
    analyserRef.current = null
    sampleBufferRef.current = null
    if (ctx && ctx.state !== 'closed') {
      void ctx.close().catch(() => {
        // Context may already be closing.
      })
    }
  }

  useEffect(() => {
    return () => {
      startRequestRef.current += 1
      sessionSeqRef.current += 1
      activeRef.current = false
      processingRef.current = false
      speechDetectedRef.current = false
      clearNoticeTimer()
      cleanupCapture()
    }
    // cleanupCapture/clearNoticeTimer only touch refs; run once on unmount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function finishSession() {
    sessionSeqRef.current += 1
    activeRef.current = false
    processingRef.current = false
    speechDetectedRef.current = false
    speechFramesRef.current = 0
    cleanupCapture()
    setActive(false)
    setStatus('idle')
  }

  function failWithError(message: string) {
    finishSession()
    clearNoticeTimer()
    setNotice(null)
    setError(message)
    onErrorRef.current?.(message)
  }

  function finishWithNotice(message: string) {
    finishSession()
    clearNoticeTimer()
    setNotice(message)
    noticeTimerRef.current = window.setTimeout(() => {
      noticeTimerRef.current = null
      setNotice(null)
    }, NO_SPEECH_NOTICE_MS)
  }

  function startRecorder(): boolean {
    const stream = streamRef.current
    if (!stream) return false

    const mimeType = pickRecorderMimeType()
    let recorder: MediaRecorder
    try {
      recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream)
    } catch {
      try {
        recorder = new MediaRecorder(stream)
      } catch {
        failWithError('Audio recording is not supported in this browser.')
        return false
      }
    }

    chunksRef.current = []

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        chunksRef.current.push(event.data)
      }
    }
    recorder.onerror = () => {
      if (recorderRef.current === recorder) recorderRef.current = null
      chunksRef.current = []
      if (activeRef.current) {
        failWithError('Audio capture failed. Please try again.')
      }
    }
    recorder.onstop = () => {
      if (recorderRef.current === recorder) recorderRef.current = null
      const chunks = chunksRef.current
      chunksRef.current = []
      if (!activeRef.current) return
      if (!speechDetectedRef.current || chunks.length === 0) {
        finishWithNotice(NO_SPEECH_MESSAGE)
        return
      }
      const type =
        recorder.mimeType || mimeType || chunks[0]?.type || 'audio/webm'
      const blob = new Blob(chunks, { type })
      const sessionId = sessionSeqRef.current
      void handleUtterance(blob, sessionId)
    }

    recorderRef.current = recorder
    try {
      recorder.start(250)
    } catch {
      recorderRef.current = null
      chunksRef.current = []
      failWithError('Could not start recording audio. Please try again.')
      return false
    }
    return true
  }

  function stopRecording() {
    const recorder = recorderRef.current
    if (!recorder || recorder.state === 'inactive') return
    try {
      recorder.stop()
    } catch {
      recorderRef.current = null
    }
  }

  async function handleUtterance(blob: Blob, sessionId: number) {
    if (!activeRef.current || sessionId !== sessionSeqRef.current) return
    if (blob.size === 0) {
      finishWithNotice(NO_SPEECH_MESSAGE)
      return
    }

    processingRef.current = true
    setStatus('transcribing')
    // Stop listening as soon as the utterance is captured; only transcribe now.
    cleanupCapture()

    let text = ''
    try {
      text = (await transcribeAudio(blob)).trim()
    } catch (err) {
      if (!activeRef.current || sessionId !== sessionSeqRef.current) return
      const detail = err instanceof Error ? err.message : String(err)
      failWithError(`Couldn't transcribe audio: ${detail}`)
      return
    }

    if (!activeRef.current || sessionId !== sessionSeqRef.current) return
    if (!text) {
      finishWithNotice(NO_SPEECH_MESSAGE)
      return
    }

    const onFinal = onFinalRef.current
    // The session is done as soon as the transcript is ready.
    sessionSeqRef.current += 1
    activeRef.current = false
    processingRef.current = false
    speechDetectedRef.current = false
    cleanupCapture()
    clearNoticeTimer()
    setNotice(null)
    setActive(false)
    setStatus('idle')
    try {
      await onFinal(text)
    } catch {
      // The handler reports its own errors.
    }
  }

  function monitorTick() {
    if (!activeRef.current || processingRef.current) return
    const rms = readRms()
    const now = performance.now()

    if (!speechDetectedRef.current) {
      if (now - listeningStartedAtRef.current >= IDLE_TIMEOUT_MS) {
        finishWithNotice(NO_SPEECH_MESSAGE)
        return
      }

      if (rms > SPEECH_START_RMS) {
        speechFramesRef.current += 1
        if (speechFramesRef.current >= START_FRAMES) {
          speechFramesRef.current = 0
          speechDetectedRef.current = true
          speechStartedAtRef.current = now
          lastSpeechAtRef.current = now
          setStatus('speech')
        }
      } else {
        speechFramesRef.current = 0
      }
      return
    }

    if (rms > SPEECH_CONTINUE_RMS) {
      lastSpeechAtRef.current = now
    }
    const elapsed = now - speechStartedAtRef.current
    const silentFor = now - lastSpeechAtRef.current
    if (elapsed >= MAX_UTTERANCE_MS || silentFor >= SILENCE_MS) {
      stopRecording()
    }
  }

  async function start() {
    if (activeRef.current) return
    if (!secureContext) {
      failWithError(INSECURE_CONTEXT_MESSAGE)
      return
    }
    if (!supported) {
      failWithError(UNSUPPORTED_BROWSER_MESSAGE)
      return
    }

    const requestId = (startRequestRef.current += 1)
    let acquiredStream: MediaStream | null = null
    let acquiredContext: AudioContext | null = null
    clearNoticeTimer()
    setError(null)
    setNotice(null)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })
      acquiredStream = stream
      if (requestId !== startRequestRef.current) {
        for (const track of stream.getTracks()) track.stop()
        return
      }

      const ctx = new window.AudioContext()
      acquiredContext = ctx
      if (ctx.state === 'suspended') await ctx.resume()
      if (requestId !== startRequestRef.current) {
        for (const track of stream.getTracks()) track.stop()
        void ctx.close().catch(() => {})
        return
      }

      const source = ctx.createMediaStreamSource(stream)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 2048
      analyser.smoothingTimeConstant = 0.2
      const sink = ctx.createGain()
      sink.gain.value = 0
      source.connect(analyser)
      analyser.connect(sink)
      sink.connect(ctx.destination)

      streamRef.current = stream
      audioCtxRef.current = ctx
      analyserRef.current = analyser
      sampleBufferRef.current = null

      sessionSeqRef.current += 1
      activeRef.current = true
      processingRef.current = false
      speechDetectedRef.current = false
      speechFramesRef.current = 0
      listeningStartedAtRef.current = performance.now()
      if (!startRecorder()) return

      setActive(true)
      setStatus('listening')
      stopMonitor()
      monitorTimerRef.current = window.setInterval(monitorTick, TICK_MS)
    } catch (err) {
      if (acquiredStream && streamRef.current !== acquiredStream) {
        for (const track of acquiredStream.getTracks()) track.stop()
      }
      if (
        acquiredContext &&
        audioCtxRef.current !== acquiredContext &&
        acquiredContext.state !== 'closed'
      ) {
        void acquiredContext.close().catch(() => {})
      }
      failWithError(micErrorMessage(err))
    }
  }

  function stop() {
    startRequestRef.current += 1
    const wasActive = activeRef.current
    sessionSeqRef.current += 1
    activeRef.current = false
    processingRef.current = false
    speechDetectedRef.current = false
    speechFramesRef.current = 0
    clearNoticeTimer()
    cleanupCapture()
    setNotice(null)
    if (wasActive) {
      setActive(false)
      setStatus('idle')
      setError(null)
    }
  }

  return {
    supported,
    secureContext,
    active,
    status,
    error,
    notice,
    start,
    stop,
  }
}
