import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2, Mic, Sparkles, Square, CheckCircle2, Wand2 } from 'lucide-react'
import toast from 'react-hot-toast'
import {
  callMarketAssistant,
  type ParsedVoiceBazaar,
  type ParseVoiceBazaarResponse,
} from '../../../lib/aiAssistant'
import { sanitizeAppError } from '../../../lib/errorHandler'
import { formatCurrency } from '../../../lib/utils'

interface SpeechRecognitionAlternativeLike {
  transcript: string
}

interface SpeechRecognitionResultLike {
  isFinal: boolean
  0: SpeechRecognitionAlternativeLike
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>
}

interface SpeechRecognitionInstanceLike {
  continuous: boolean
  interimResults: boolean
  lang: string
  onresult: ((event: SpeechRecognitionEventLike) => void) | null
  onerror: (() => void) | null
  start: () => void
  stop: () => void
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstanceLike

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor
    webkitSpeechRecognition?: SpeechRecognitionCtor
  }
  return w.SpeechRecognition || w.webkitSpeechRecognition || null
}

function pickSupportedAudioMime(): string {
  if (typeof MediaRecorder === 'undefined') return ''
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ]
  for (const mime of candidates) {
    if (typeof MediaRecorder.isTypeSupported !== 'function' || MediaRecorder.isTypeSupported(mime)) {
      return mime
    }
  }
  return ''
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      const idx = result.indexOf(',')
      resolve(idx >= 0 ? result.slice(idx + 1) : result)
    }
    reader.onerror = () => reject(new Error('Failed to read recorded audio'))
    reader.readAsDataURL(blob)
  })
}

const MAX_RECORD_SECONDS = 45

interface VoiceBazaarPanelProps {
  messId: string
  accessToken: string | null | undefined
  initialExpanded?: boolean
  onParsed: (parsed: ParsedVoiceBazaar) => void
}

export default function VoiceBazaarPanel({
  messId,
  accessToken,
  initialExpanded = false,
  onParsed,
}: VoiceBazaarPanelProps) {
  const { t, i18n } = useTranslation()
  const isBangla = (i18n.language || 'en').startsWith('bn')

  const [expanded, setExpanded] = useState(initialExpanded)
  const [languageHint, setLanguageHint] = useState<'auto' | 'bn-BD' | 'en-US'>(
    isBangla ? 'bn-BD' : 'auto'
  )
  const [recording, setRecording] = useState(false)
  const [parsing, setParsing] = useState(false)
  const [elapsedSec, setElapsedSec] = useState(0)
  const [noteText, setNoteText] = useState('')
  const [parsedPreview, setParsedPreview] = useState<ParsedVoiceBazaar | null>(null)

  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const mediaStreamRef = useRef<MediaStream | null>(null)
  const speechRef = useRef<SpeechRecognitionInstanceLike | null>(null)
  const chunksRef = useRef<BlobPart[]>([])
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const liveTranscriptRef = useRef('')
  const unmountedRef = useRef(false)
  const cancelledRecordingRef = useRef(false)
  const parseAbortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    setExpanded(initialExpanded)
  }, [initialExpanded])

  const cleanupMedia = (cancelRecording = false) => {
    if (cancelRecording) {
      cancelledRecordingRef.current = true
    }
    if (timerRef.current) {
      clearInterval(timerRef.current)
      timerRef.current = null
    }
    if (speechRef.current) {
      try {
        speechRef.current.stop()
      } catch {
        // Ignore stop errors if already stopped
      }
      speechRef.current = null
    }
    const activeRecorder = mediaRecorderRef.current
    if (activeRecorder) {
      if (cancelRecording) {
        activeRecorder.ondataavailable = null
        activeRecorder.onstop = null
      }
      if (activeRecorder.state !== 'inactive') {
        try {
          activeRecorder.stop()
        } catch {
          // Ignore stop errors if already stopped
        }
      }
      mediaRecorderRef.current = null
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop())
      mediaStreamRef.current = null
    }
    if (cancelRecording) {
      chunksRef.current = []
    }
  }

  useEffect(() => {
    unmountedRef.current = false
    return () => {
      unmountedRef.current = true
      parseAbortRef.current?.abort()
      cleanupMedia(true)
    }
  }, [])

  const parseWithAi = async (payload: {
    transcript?: string
    audio_base64?: string
    audio_mime_type?: string
  }) => {
    if (!messId || !accessToken || unmountedRef.current) return
    parseAbortRef.current?.abort()
    const controller = new AbortController()
    parseAbortRef.current = controller
    setParsing(true)
    try {
      const res = await callMarketAssistant<ParseVoiceBazaarResponse>(
        {
          mess_id: messId,
          action: 'parse_bazaar_voice',
          language_hint: languageHint,
          ...payload,
        },
        accessToken,
        controller.signal
      )
      if (unmountedRef.current || controller.signal.aborted) return
      setParsedPreview(res.parsed)
      if (res.parsed.transcript) {
        setNoteText(res.parsed.transcript)
      }
      onParsed(res.parsed)
      toast.success(
        res.parsed.amount > 0
          ? t('finance.voice.parsedSuccess', {
              amount: formatCurrency(res.parsed.amount),
            })
          : t('finance.voice.parsedLowConfidence')
      )
    } catch (err) {
      if (
        unmountedRef.current ||
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError')
      ) {
        return
      }
      toast.error(sanitizeAppError(err, t('finance.voice.parseError')))
    } finally {
      if (parseAbortRef.current === controller) {
        parseAbortRef.current = null
      }
      if (!unmountedRef.current) {
        setParsing(false)
      }
    }
  }

  const stopRecordingAndParse = () => {
    const recorder = mediaRecorderRef.current
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop()
    } else {
      cleanupMedia(false)
      setRecording(false)
    }
  }

  const startRecording = async () => {
    if (recording || parsing) return

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      toast.error(t('finance.voice.micUnsupported'))
      setExpanded(true)
      return
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      mediaStreamRef.current = stream
      const mimeType = pickSupportedAudioMime()
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream)

      chunksRef.current = []
      liveTranscriptRef.current = ''
      setElapsedSec(0)
      setParsedPreview(null)

      // Optional live browser SpeechRecognition preview when supported (Chrome/Edge/Android)
      const SpeechCtor = getSpeechRecognitionCtor()
      if (SpeechCtor) {
        try {
          const sr = new SpeechCtor()
          sr.continuous = true
          sr.interimResults = true
          sr.lang = languageHint === 'en-US' ? 'en-US' : 'bn-BD'
          sr.onresult = (event) => {
            const combined: string[] = []
            for (let i = 0; i < event.results.length; i++) {
              const part = event.results[i]?.[0]?.transcript?.trim()
              if (part) combined.push(part)
            }
            const nextText = combined.join(' ').trim()
            if (nextText) {
              liveTranscriptRef.current = nextText
              setNoteText(nextText)
            }
          }
          sr.onerror = () => {
            // Silently ignore — MediaRecorder audio is the primary reliable source
          }
          sr.start()
          speechRef.current = sr
        } catch {
          speechRef.current = null
        }
      }

      cancelledRecordingRef.current = false
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          chunksRef.current.push(e.data)
        }
      }

      recorder.onstop = () => {
        if (unmountedRef.current || cancelledRecordingRef.current) {
          cleanupMedia(true)
          return
        }
        const finalMime = recorder.mimeType || mimeType || 'audio/webm'
        const blob = new Blob(chunksRef.current, { type: finalMime })
        const capturedTranscript = liveTranscriptRef.current.trim()
        cleanupMedia(false)
        setRecording(false)

        if (blob.size < 400 && !capturedTranscript) {
          toast.error(t('finance.voice.tooShort'))
          return
        }

        void (async () => {
          const base64 = await blobToBase64(blob)
          if (unmountedRef.current || cancelledRecordingRef.current) return
          if (base64.length > 3_100_000) {
            if (capturedTranscript) {
              await parseWithAi({ transcript: capturedTranscript })
            } else {
              toast.error(t('finance.voice.parseError'))
            }
            return
          }
          await parseWithAi({
            audio_base64: base64,
            audio_mime_type: finalMime,
            ...(capturedTranscript ? { transcript: capturedTranscript } : {}),
          })
        })()
      }

      recorder.start(250)
      mediaRecorderRef.current = recorder
      setRecording(true)
      setExpanded(true)

      timerRef.current = setInterval(() => {
        setElapsedSec((prev) => {
          if (prev + 1 >= MAX_RECORD_SECONDS) {
            stopRecordingAndParse()
            return MAX_RECORD_SECONDS
          }
          return prev + 1
        })
      }, 1000)
    } catch {
      cleanupMedia()
      setRecording(false)
      toast.error(t('finance.voice.micDenied'))
      setExpanded(true)
    }
  }

  const handleTextParse = () => {
    const clean = noteText.trim()
    if (!clean || parsing || recording) return
    void parseWithAi({ transcript: clean })
  }

  if (!expanded) {
    return (
      <button
        type="button"
        onClick={() => setExpanded(true)}
        className="border-nex-primary/30 bg-nex-primary-light/70 text-nex-primary-ink hover:bg-nex-primary-light flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border border-dashed px-3.5 py-2.5 text-left text-xs font-semibold transition-colors"
      >
        <span className="flex items-center gap-2">
          <Mic className="h-4 w-4 shrink-0" />
          <span>{t('finance.voice.bannerPrompt')}</span>
        </span>
        <span className="bg-nex-surface/80 rounded-full px-2 py-0.5 text-[10px] font-bold">
          EN / বাংলিশ / বাংলা
        </span>
      </button>
    )
  }

  const formatTimer = (secs: number) =>
    `0:${String(Math.min(secs, MAX_RECORD_SECONDS)).padStart(2, '0')}`

  return (
    <div className="border-nex-primary/25 bg-nex-elevated/70 space-y-2.5 rounded-xl border p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="bg-nex-primary flex h-6 w-6 items-center justify-center rounded-lg text-white">
            <Sparkles className="h-3.5 w-3.5" />
          </span>
          <span className="text-nex-text text-xs font-bold">{t('finance.voice.title')}</span>
        </div>

        <div className="bg-nex-surface border-nex-border flex items-center gap-0.5 rounded-lg border p-0.5 text-[10px] font-semibold">
          {(
            [
              { key: 'auto', label: 'Auto' },
              { key: 'bn-BD', label: 'বাংলা' },
              { key: 'en-US', label: 'EN' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.key}
              type="button"
              disabled={recording || parsing}
              onClick={() => setLanguageHint(opt.key)}
              className={`cursor-pointer rounded-md px-2 py-0.5 transition-colors ${
                languageHint === opt.key
                  ? 'bg-nex-primary text-white'
                  : 'text-nex-muted hover:text-nex-text'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <p className="text-nex-muted text-[11px] leading-snug">{t('finance.voice.hint')}</p>

      <div className="flex flex-wrap items-center gap-2">
        {!recording ? (
          <button
            type="button"
            disabled={parsing}
            onClick={() => void startRecording()}
            className="bg-nex-primary hover:bg-nex-primary-dark flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-white transition-all active:scale-[0.98] disabled:opacity-55"
            data-testid="voice-record-btn"
          >
            {parsing ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>{t('finance.voice.parsing')}</span>
              </>
            ) : (
              <>
                <Mic className="h-3.5 w-3.5" />
                <span>{t('finance.voice.startBtn')}</span>
              </>
            )}
          </button>
        ) : (
          <button
            type="button"
            onClick={stopRecordingAndParse}
            className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl bg-rose-600 px-3 py-2 text-xs font-semibold text-white shadow-sm transition-all hover:bg-rose-700"
            data-testid="voice-stop-btn"
          >
            <span className="h-2 w-2 animate-ping rounded-full bg-white" />
            <Square className="h-3 w-3 fill-current" />
            <span>
              {t('finance.voice.stopBtn')} ({formatTimer(elapsedSec)} / 0:{MAX_RECORD_SECONDS})
            </span>
          </button>
        )}
      </div>

      <div className="flex items-center gap-1.5">
        <input
          type="text"
          value={noteText}
          onChange={(e) => setNoteText(e.target.value)}
          disabled={recording || parsing}
          placeholder={t('finance.voice.textPlaceholder')}
          className="nex-input flex-1 py-1.5 text-base sm:text-xs"
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              handleTextParse()
            }
          }}
        />
        <button
          type="button"
          disabled={!noteText.trim() || recording || parsing}
          onClick={handleTextParse}
          className="nex-btn-secondary shrink-0 px-2.5 py-1.5 text-xs disabled:opacity-45"
          title={t('finance.voice.parseTextBtn')}
        >
          <Wand2 className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">{t('finance.voice.parseTextBtn')}</span>
        </button>
      </div>

      {parsedPreview && (
        <div className="border-nex-border bg-nex-surface/90 space-y-1.5 rounded-lg border p-2.5 text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {t('finance.voice.autoFilled')}
            </span>
            {parsedPreview.amount > 0 && (
              <span className="text-nex-text font-bold">
                {formatCurrency(parsedPreview.amount)}
              </span>
            )}
          </div>
          {parsedPreview.items.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {parsedPreview.items.map((item, idx) => (
                <span
                  key={`${item.name}-${idx}`}
                  className="bg-nex-elevated border-nex-border text-nex-text rounded-md border px-2 py-0.5 text-[10px]"
                >
                  {item.name}
                  {item.qty ? ` · ${item.qty}` : ''}
                  {item.price !== undefined ? ` (${formatCurrency(item.price)})` : ''}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
