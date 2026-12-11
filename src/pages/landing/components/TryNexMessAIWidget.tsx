import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  Loader2,
  MapPin,
  RotateCcw,
  Send,
  Sparkles,
  Users,
  Utensils,
  Wallet,
} from 'lucide-react'
import MarkdownRenderer from '../../../components/MarkdownRenderer'
import { callMarketAssistant, type PublicDemoResponse } from '../../../lib/aiAssistant'
import { formatNumber } from '../../../lib/utils'

interface DemoMessage {
  id: string
  text: string
  is_ai: boolean
}

const DEMO_AREAS = [
  {
    key: 'Dhanmondi, Dhaka',
    labelEn: 'Dhanmondi, Dhaka',
    labelBn: 'ধানমন্ডি, ঢাকা',
    messName: 'GreenLeaf Mess',
    members: 6,
    meals: 280,
    mealRate: 58.5,
  },
  {
    key: 'Mirpur 10, Dhaka',
    labelEn: 'Mirpur 10, Dhaka',
    labelBn: 'মিরপুর ১০, ঢাকা',
    messName: 'Campus Nest Mess',
    members: 5,
    meals: 235,
    mealRate: 56.0,
  },
  {
    key: 'Uttara, Dhaka',
    labelEn: 'Uttara, Dhaka',
    labelBn: 'উত্তরা, ঢাকা',
    messName: 'NorthPoint Mess',
    members: 7,
    meals: 325,
    mealRate: 61.0,
  },
] as const

const MAX_DEMO_USES = 6
const DEMO_STORAGE_KEY = 'nexmess-landing-ai-demo-uses'

function readDemoUsageCount(): number {
  try {
    const raw = localStorage.getItem(DEMO_STORAGE_KEY)
    const parsed = Number(raw)
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0
  } catch {
    return 0
  }
}

function saveDemoUsageCount(count: number): void {
  try {
    localStorage.setItem(DEMO_STORAGE_KEY, String(count))
  } catch {
    // Ignore storage failures in restricted contexts
  }
}

interface TryNexMessAIWidgetProps {
  isBangla: boolean
}

export default function TryNexMessAIWidget({ isBangla }: TryNexMessAIWidgetProps) {
  const [selectedAreaKey, setSelectedAreaKey] = useState<string>(DEMO_AREAS[0].key)
  const [messages, setMessages] = useState<DemoMessage[]>([])
  const [inputText, setInputText] = useState('')
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [usedCount, setUsedCount] = useState<number>(() => readDemoUsageCount())
  const scrollBoxRef = useRef<HTMLDivElement>(null)
  const msgSeqRef = useRef(0)

  const activeArea = DEMO_AREAS.find((a) => a.key === selectedAreaKey) || DEMO_AREAS[0]
  const remainingTries = Math.max(0, MAX_DEMO_USES - usedCount)

  useEffect(() => {
    const el = scrollBoxRef.current
    if (!el) return
    const raf = requestAnimationFrame(() => {
      el.scrollTo?.({ top: el.scrollHeight, behavior: 'smooth' })
    })
    return () => cancelAnimationFrame(raf)
  }, [messages, loading])

  const prompts = isBangla
    ? [
        {
          label: '৫০০ টাকার বাজার ফর্দ',
          text: `${activeArea.labelBn} এলাকায় ৬ জনের জন্য ৫০০ টাকা বাজেটে আজকের বাজারের ফর্দ ও দাম দেখাও।`,
        },
        {
          label: 'মিল রেট ও হিসাব ব্যাখ্যা',
          text: `আমাদের স্যাম্পল মেসের মিল রেট কীভাবে ৫৮.৫০ টাকা হলো এবং ভাড়া কীভাবে ভাগ হয় তা বোঝাও।`,
        },
        {
          label: 'সাপ্তাহিক বাজেট মেন্যু',
          text: 'ব্যাচেলর মেসের জন্য ৩ দিনের সাশ্রয়ী লাঞ্চ ও ডিনার মেন্যু সাজেস্ট করো।',
        },
        {
          label: 'ভয়েস ও @ai ফিচার',
          text: 'নেক্সমেসে Voice-to-Bazaar এবং চ্যাটে @ai ব্যবহার করে কী কী করা যায়?',
        },
      ]
    : [
        {
          label: '৳500 Bazaar List',
          text: `Build a ৳500 daily grocery shopping list with estimated prices for ${activeArea.members} members in ${activeArea.labelEn}.`,
        },
        {
          label: 'Meal Rate & Split Math',
          text: 'Explain how NexMess calculates our sample meal rate and splits fixed utility bills.',
        },
        {
          label: '3-Day Budget Menu',
          text: 'Suggest a student-friendly 3-day lunch and dinner menu under a tight mess budget.',
        },
        {
          label: 'Voice & @ai Features',
          text: 'What can roommates do with Voice-to-Bazaar logging and @ai mentions inside NexMess?',
        },
      ]

  const sendDemoQuery = async (rawPrompt: string) => {
    const clean = rawPrompt.trim()
    if (!clean || loading) return

    if (remainingTries <= 0) {
      setErrorMsg(
        isBangla
          ? 'ফ্রি ডেমো লিমিট শেষ হয়েছে। আনলিমিটেড ব্যবহারের জন্য ফ্রি অ্যাকাউন্ট খুলুন!'
          : 'You have reached the guest demo limit. Create a free mess for unlimited AI access!'
      )
      return
    }

    setErrorMsg(null)
    setInputText('')
    const userMsg: DemoMessage = {
      id: `demo-u-${++msgSeqRef.current}`,
      text: clean,
      is_ai: false,
    }
    const historySnapshot = messages.slice(-4).map((m) => ({ text: m.text, is_ai: m.is_ai }))
    setMessages((prev) => [...prev, userMsg])
    setLoading(true)

    try {
      const res = await callMarketAssistant<PublicDemoResponse>({
        action: 'public_demo',
        area: selectedAreaKey,
        message: clean.slice(0, 280),
        history: historySnapshot,
      })

      const nextCount = usedCount + 1
      setUsedCount(nextCount)
      saveDemoUsageCount(nextCount)

      setMessages((prev) => [
        ...prev,
        {
          id: `demo-a-${++msgSeqRef.current}`,
          text: res.text,
          is_ai: true,
        },
      ])
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : isBangla
            ? 'এই মুহূর্তে ডেমো রেসপন্স আনা যায়নি। একটু পরে আবার চেষ্টা করুন।'
            : 'Demo assistant is briefly unavailable. Try again in a moment.'
      )
    } finally {
      setLoading(false)
    }
  }

  return (
    <section
      id="try-nexmess-ai"
      className="bg-nex-bg border-nex-border/60 border-b py-16 sm:py-24"
    >
      <div className="mx-auto max-w-6xl px-5 sm:px-8 lg:px-12">
        <div className="mx-auto mb-10 max-w-2xl space-y-3 text-center">
          <span className="border-nex-primary/25 bg-nex-primary-light text-nex-primary-ink inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-bold tracking-wider uppercase">
            <Sparkles className="h-3.5 w-3.5" />
            {isBangla ? 'সাইন-আপ ছাড়াই লাইভ টেস্ট করুন' : 'Interactive Live Sandbox'}
          </span>
          <h2 className="text-nex-text text-2xl font-extrabold tracking-tight sm:text-3xl lg:text-4xl">
            {isBangla ? 'নেক্সমেস এআই (NexMessAI) ব্যবহার করে দেখুন' : 'Try NexMessAI Right Here'}
          </h2>
          <p className="text-nex-muted text-sm sm:text-base">
            {isBangla
              ? 'স্যাম্পল মেসের ডেটা দিয়ে বাজার ফর্দ, মিল রেট হিসাব ও বাজেট পরামর্শ পরীক্ষা করুন — কোনো লগইন ছাড়াই।'
              : 'Test grocery lists, Dhaka meal-rate math, and budget suggestions on a live sample mess — no sign-up required.'}
          </p>
        </div>

        <div className="nex-card grid grid-cols-1 overflow-hidden lg:grid-cols-[320px_minmax(0,1fr)]">
          {/* Left Sample Mess Context Panel */}
          <div className="bg-nex-elevated/60 border-nex-border flex flex-col justify-between gap-5 border-b p-5 lg:border-r lg:border-b-0">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-[#2F4B39] via-[#3A5643] to-emerald-600 text-white">
                    <Sparkles className="h-4 w-4" />
                  </span>
                  <div>
                    <p className="text-nex-text text-sm font-bold">{activeArea.messName}</p>
                    <p className="text-nex-muted text-[11px]">
                      {isBangla ? 'ডেমো মেস প্রোফাইল' : 'Sample Mess Profile'}
                    </p>
                  </div>
                </div>
                <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                  {isBangla
                    ? `${formatNumber(remainingTries)}/${formatNumber(MAX_DEMO_USES)} ফ্রি`
                    : `${remainingTries}/${MAX_DEMO_USES} tries`}
                </span>
              </div>

              <div className="space-y-1.5">
                <span className="text-nex-muted flex items-center gap-1 text-[11px] font-semibold uppercase">
                  <MapPin className="h-3 w-3" />
                  {isBangla ? 'এলাকা নির্বাচন' : 'Sample Area'}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {DEMO_AREAS.map((area) => (
                    <button
                      key={area.key}
                      type="button"
                      onClick={() => setSelectedAreaKey(area.key)}
                      className={`cursor-pointer rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        selectedAreaKey === area.key
                          ? 'border-nex-primary bg-nex-primary text-white'
                          : 'border-nex-border bg-nex-surface text-nex-text hover:bg-nex-hover'
                      }`}
                    >
                      {isBangla ? area.labelBn : area.labelEn}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="bg-nex-surface border-nex-border rounded-xl border p-2.5 text-center">
                  <Users className="text-nex-primary mx-auto mb-1 h-3.5 w-3.5" />
                  <p className="text-nex-text text-xs font-bold">
                    {formatNumber(activeArea.members)}
                  </p>
                  <p className="text-nex-muted text-[10px]">
                    {isBangla ? 'সদস্য' : 'Members'}
                  </p>
                </div>
                <div className="bg-nex-surface border-nex-border rounded-xl border p-2.5 text-center">
                  <Utensils className="text-nex-secondary mx-auto mb-1 h-3.5 w-3.5" />
                  <p className="text-nex-text text-xs font-bold">
                    {formatNumber(activeArea.meals)}
                  </p>
                  <p className="text-nex-muted text-[10px]">{isBangla ? 'মিল' : 'Meals'}</p>
                </div>
                <div className="bg-nex-surface border-nex-border rounded-xl border p-2.5 text-center">
                  <Wallet className="text-nex-success mx-auto mb-1 h-3.5 w-3.5" />
                  <p className="text-nex-text text-xs font-bold">
                    ৳{formatNumber(activeArea.mealRate)}
                  </p>
                  <p className="text-nex-muted text-[10px]">
                    {isBangla ? 'মিল রেট' : 'Rate'}
                  </p>
                </div>
              </div>
            </div>

            <Link
              to="/register"
              className="nex-btn-primary flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-semibold"
            >
              <span>{isBangla ? 'নিজের ফ্রি মেস খুলুন' : 'Create Your Free Mess'}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          {/* Right Interactive Sandbox */}
          <div className="bg-nex-surface flex h-[460px] flex-col select-text sm:h-[520px]">
            {/* Compact Sandbox Header */}
            <div className="border-nex-border bg-nex-elevated/35 flex items-center justify-between gap-2 border-b px-4 py-2.5 sm:px-5">
              <div className="flex min-w-0 items-center gap-2">
                <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
                <span className="text-nex-text truncate text-xs font-semibold">
                  {isBangla ? 'নেক্সমেস এআই স্যান্ডবক্স' : 'NexMessAI Sandbox'}
                </span>
                <span className="text-nex-muted hidden text-[11px] sm:inline">
                  · {isBangla ? activeArea.labelBn : activeArea.labelEn}
                </span>
              </div>
              {messages.length > 0 && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    setMessages([])
                    setErrorMsg(null)
                  }}
                  className="text-nex-muted hover:text-nex-text hover:bg-nex-hover inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-45"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>{isBangla ? 'নতুন চ্যাট' : 'Clear'}</span>
                </button>
              )}
            </div>

            <div
              ref={scrollBoxRef}
              className="min-h-0 flex-1 space-y-3.5 overflow-y-auto px-4 py-4 pb-6 sm:px-5"
            >
              {messages.length === 0 ? (
                <div className="flex min-h-full flex-col justify-center space-y-4">
                  <div className="space-y-1 text-center">
                    <p className="text-nex-text text-sm font-bold">
                      {isBangla
                        ? 'যেকোনো একটি প্রম্পট ক্লিক করুন অথবা নিজে লিখুন'
                        : 'Pick a quick prompt or ask your own question'}
                    </p>
                    <p className="text-nex-muted text-xs">
                      {isBangla
                        ? 'বাংলা, বাংলিশ অথবা ইংরেজিতে প্রশ্ন করতে পারেন'
                        : 'Supports English, Bengali & Banglish'}
                    </p>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {prompts.map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        disabled={loading || remainingTries <= 0}
                        onClick={() => void sendDemoQuery(p.text)}
                        className="border-nex-border bg-nex-bg/70 hover:bg-nex-hover flex cursor-pointer items-center justify-between gap-2 rounded-xl border p-3 text-left text-xs font-semibold transition-colors disabled:opacity-50"
                      >
                        <span className="text-nex-text">{p.label}</span>
                        <ArrowRight className="text-nex-primary h-3.5 w-3.5 shrink-0" />
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <>
                  {messages.map((m) => (
                    <div
                      key={m.id}
                      className={`flex ${m.is_ai ? 'justify-start' : 'justify-end'}`}
                    >
                      <div
                        className={`overflow-hidden px-4 py-3 ${
                          m.is_ai
                            ? 'bg-nex-elevated/85 border-nex-border max-w-[94%] rounded-2xl rounded-tl-sm border shadow-2xs sm:max-w-[90%]'
                            : 'max-w-[86%] rounded-2xl rounded-br-sm bg-gradient-to-br from-[#355340] to-[#4A6D56] text-white shadow-xs sm:max-w-[78%]'
                        }`}
                      >
                        {m.is_ai ? (
                          <MarkdownRenderer text={m.text} />
                        ) : (
                          <p className="text-[13px] leading-relaxed break-words whitespace-pre-wrap text-white">
                            {m.text}
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                  {loading && (
                    <div className="flex justify-start">
                      <div className="bg-nex-elevated/85 border-nex-border inline-flex items-center gap-2 rounded-2xl rounded-tl-sm border px-3.5 py-2 text-xs shadow-2xs">
                        <Loader2 className="text-nex-primary h-3.5 w-3.5 animate-spin" />
                        <span className="text-nex-muted">
                          {isBangla ? 'নেক্সমেস এআই ভাবছে...' : 'NexMessAI is thinking...'}
                        </span>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            {errorMsg && (
              <div className="border-nex-border bg-nex-warning-light/40 text-nex-warning flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2 text-xs">
                <span>{errorMsg}</span>
                <Link to="/register" className="font-bold underline">
                  {isBangla ? 'সাইন আপ করুন' : 'Sign up free'}
                </Link>
              </div>
            )}

            <div className="border-nex-border bg-nex-elevated/40 border-t p-3 sm:px-4">
              {messages.length > 0 && (
                <div className="scrollbar-none mb-2 flex gap-1.5 overflow-x-auto pb-0.5">
                  {prompts.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      disabled={loading || remainingTries <= 0}
                      onClick={() => void sendDemoQuery(p.text)}
                      className="border-nex-border bg-nex-surface hover:bg-nex-hover text-nex-text shrink-0 cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap disabled:opacity-50"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  void sendDemoQuery(inputText)
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  maxLength={280}
                  disabled={loading || remainingTries <= 0}
                  placeholder={
                    isBangla
                      ? 'এলাকার বাজার দর বা মেস বাজেট নিয়ে প্রশ্ন লিখুন...'
                      : 'Ask about local grocery lists or mess budgeting...'
                  }
                  className="nex-input flex-1 text-sm"
                  data-testid="landing-ai-demo-input"
                />
                <button
                  type="submit"
                  disabled={loading || !inputText.trim() || remainingTries <= 0}
                  className="nex-btn-primary flex h-10 w-10 shrink-0 items-center justify-center rounded-xl p-0 disabled:opacity-45"
                  aria-label={isBangla ? 'পাঠান' : 'Send'}
                  data-testid="landing-ai-demo-send"
                >
                  {loading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                </button>
              </form>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
