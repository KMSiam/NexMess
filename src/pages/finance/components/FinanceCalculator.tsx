import { useState, useEffect, useCallback } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Calculator,
  X,
  Delete,
  Copy,
  Check,
  History,
  Trash2,
  Users,
  ArrowLeft,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { formatNumber } from '../../../lib/utils'
import {
  type CalcOperator,
  type CalcState,
  backspace,
  clearCalc,
  clearCalcHistory,
  createInitialCalcState,
  divideCurrentBy,
  evaluateEquals,
  formatTokensExpression,
  getActiveTrailingOperator,
  getCopyableResult,
  getLivePreview,
  hasActiveValue,
  inputDecimal,
  inputDigit,
  inputOperator,
  inputPercent,
  loadResultIntoCalc,
  toggleSign,
} from './calculatorEngine'

interface FinanceCalculatorProps {
  memberCount?: number
}

type KeyVariant = 'number' | 'utility' | 'danger' | 'operator' | 'equals'

interface KeypadButtonConfig {
  id: string
  label: string
  ariaLabel: string
  variant: KeyVariant
  op?: CalcOperator
  onPress: (prev: CalcState) => CalcState
}

const KEY_VARIANT_CLASSES: Record<KeyVariant, string> = {
  number:
    'bg-nex-elevated/80 hover:bg-nex-hover text-nex-text border border-nex-border/60 font-semibold',
  utility:
    'bg-nex-elevated hover:bg-nex-hover text-nex-text border border-nex-border/60 font-semibold',
  danger: 'bg-nex-danger-light text-nex-danger hover:opacity-90 border border-transparent font-semibold',
  operator:
    'bg-nex-primary-light text-nex-primary-ink hover:bg-nex-primary/20 border border-transparent font-bold',
  equals:
    'bg-nex-primary-dark hover:bg-[#2a4032] dark:bg-nex-primary dark:hover:bg-nex-primary-dark text-white shadow-sm font-bold',
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

export default function FinanceCalculator({ memberCount = 0 }: FinanceCalculatorProps) {
  const { t } = useTranslation()
  const [isOpen, setIsOpen] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [copied, setCopied] = useState(false)
  const [calc, setCalc] = useState<CalcState>(() => createInitialCalcState())

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1600)
    return () => window.clearTimeout(timer)
  }, [copied])

  const handleClose = useCallback(() => {
    setIsOpen(false)
    setShowHistory(false)
  }, [])

  useEffect(() => {
    if (!isOpen) return

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (isEditableElement(e.target)) return

      const key = e.key

      if (key === 'Escape') {
        e.preventDefault()
        handleClose()
        return
      }

      if (showHistory) return

      if (/^[0-9]$/.test(key)) {
        e.preventDefault()
        setCalc((prev) => inputDigit(prev, key))
        return
      }

      if (key === '.') {
        e.preventDefault()
        setCalc((prev) => inputDecimal(prev))
        return
      }

      if (key === '+' || key === '-' || key === '*' || key === '/') {
        e.preventDefault()
        setCalc((prev) => inputOperator(prev, key))
        return
      }

      if (key === 'x' || key === 'X') {
        e.preventDefault()
        setCalc((prev) => inputOperator(prev, '*'))
        return
      }

      if (key === '%') {
        e.preventDefault()
        setCalc((prev) => inputPercent(prev))
        return
      }

      if (key === '=' || (key === 'Enter' && !(e.target instanceof HTMLButtonElement))) {
        e.preventDefault()
        setCalc((prev) => evaluateEquals(prev))
        return
      }

      if (key === 'Backspace') {
        e.preventDefault()
        setCalc((prev) => backspace(prev))
        return
      }

      if (key === 'Delete' || key === 'c' || key === 'C') {
        e.preventDefault()
        setCalc((prev) => clearCalc(prev))
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, showHistory, handleClose])

  const handleCopy = async () => {
    const rawValue = getCopyableResult(calc)
    if (rawValue === null) return

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(rawValue)
        setCopied(true)
        return
      }
    } catch {
      // Fallback below when Clipboard API is restricted
    }

    try {
      const textarea = document.createElement('textarea')
      textarea.value = rawValue
      textarea.setAttribute('readonly', '')
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      document.body.appendChild(textarea)
      textarea.select()
      document.execCommand('copy')
      document.body.removeChild(textarea)
      setCopied(true)
    } catch {
      // Ignore if clipboard is completely unavailable
    }
  }

  const expressionDisplay = calc.error
    ? t('finance.calculator.error')
    : formatNumber(formatTokensExpression(calc.tokens))
  const lastExpressionDisplay = calc.lastExpression ? formatNumber(calc.lastExpression) : ''
  const livePreviewRaw = getLivePreview(calc)
  const livePreviewDisplay = livePreviewRaw ? formatNumber(livePreviewRaw) : null
  const activeOperator = getActiveTrailingOperator(calc)
  const copyableValue = getCopyableResult(calc)
  const showActiveDot = !isOpen && hasActiveValue(calc)

  const displayFontSizeClass =
    expressionDisplay.length > 22
      ? 'text-lg leading-tight'
      : expressionDisplay.length > 13
        ? 'text-xl leading-tight'
        : 'text-2xl leading-tight'

  const keypadButtons: KeypadButtonConfig[] = [
    {
      id: 'clear',
      label: 'AC',
      ariaLabel: t('finance.calculator.clear'),
      variant: 'danger',
      onPress: (prev) => clearCalc(prev),
    },
    {
      id: 'backspace',
      label: '⌫',
      ariaLabel: t('finance.calculator.backspace'),
      variant: 'utility',
      onPress: (prev) => backspace(prev),
    },
    {
      id: 'percent',
      label: '%',
      ariaLabel: t('finance.calculator.percent'),
      variant: 'utility',
      onPress: (prev) => inputPercent(prev),
    },
    {
      id: 'divide',
      label: '÷',
      ariaLabel: '÷',
      variant: 'operator',
      op: '/',
      onPress: (prev) => inputOperator(prev, '/'),
    },
    {
      id: 'digit-7',
      label: formatNumber('7'),
      ariaLabel: '7',
      variant: 'number',
      onPress: (prev) => inputDigit(prev, '7'),
    },
    {
      id: 'digit-8',
      label: formatNumber('8'),
      ariaLabel: '8',
      variant: 'number',
      onPress: (prev) => inputDigit(prev, '8'),
    },
    {
      id: 'digit-9',
      label: formatNumber('9'),
      ariaLabel: '9',
      variant: 'number',
      onPress: (prev) => inputDigit(prev, '9'),
    },
    {
      id: 'multiply',
      label: '×',
      ariaLabel: '×',
      variant: 'operator',
      op: '*',
      onPress: (prev) => inputOperator(prev, '*'),
    },
    {
      id: 'digit-4',
      label: formatNumber('4'),
      ariaLabel: '4',
      variant: 'number',
      onPress: (prev) => inputDigit(prev, '4'),
    },
    {
      id: 'digit-5',
      label: formatNumber('5'),
      ariaLabel: '5',
      variant: 'number',
      onPress: (prev) => inputDigit(prev, '5'),
    },
    {
      id: 'digit-6',
      label: formatNumber('6'),
      ariaLabel: '6',
      variant: 'number',
      onPress: (prev) => inputDigit(prev, '6'),
    },
    {
      id: 'subtract',
      label: '−',
      ariaLabel: '−',
      variant: 'operator',
      op: '-',
      onPress: (prev) => inputOperator(prev, '-'),
    },
    {
      id: 'digit-1',
      label: formatNumber('1'),
      ariaLabel: '1',
      variant: 'number',
      onPress: (prev) => inputDigit(prev, '1'),
    },
    {
      id: 'digit-2',
      label: formatNumber('2'),
      ariaLabel: '2',
      variant: 'number',
      onPress: (prev) => inputDigit(prev, '2'),
    },
    {
      id: 'digit-3',
      label: formatNumber('3'),
      ariaLabel: '3',
      variant: 'number',
      onPress: (prev) => inputDigit(prev, '3'),
    },
    {
      id: 'add',
      label: '+',
      ariaLabel: '+',
      variant: 'operator',
      op: '+',
      onPress: (prev) => inputOperator(prev, '+'),
    },
    {
      id: 'sign',
      label: '±',
      ariaLabel: t('finance.calculator.toggleSign'),
      variant: 'number',
      onPress: (prev) => toggleSign(prev),
    },
    {
      id: 'digit-0',
      label: formatNumber('0'),
      ariaLabel: '0',
      variant: 'number',
      onPress: (prev) => inputDigit(prev, '0'),
    },
    {
      id: 'decimal',
      label: '.',
      ariaLabel: '.',
      variant: 'number',
      onPress: (prev) => inputDecimal(prev),
    },
    {
      id: 'equals',
      label: '=',
      ariaLabel: t('finance.calculator.equals'),
      variant: 'equals',
      onPress: (prev) => evaluateEquals(prev),
    },
  ]

  return (
    <>
      <AnimatePresence>
        {isOpen && (
          <motion.section
            role="dialog"
            aria-label={t('finance.calculator.title')}
            initial={{ opacity: 0, y: 18, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 14, scale: 0.96 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="bg-nex-surface border-nex-border fixed right-4 bottom-[calc(9.25rem+env(safe-area-inset-bottom,0px))] z-[35] flex max-h-[calc(100dvh-10.5rem)] w-[calc(100vw-2rem)] max-w-[336px] flex-col overflow-hidden rounded-2xl border shadow-2xl md:right-6 md:bottom-24 md:max-h-[calc(100dvh-7.5rem)]"
          >
            {/* Header */}
            <div className="border-nex-border bg-nex-elevated/60 flex shrink-0 items-center justify-between border-b px-3.5 py-2.5">
              <div className="flex items-center gap-2">
                <div className="bg-nex-primary-light text-nex-primary-ink flex h-7 w-7 items-center justify-center rounded-lg">
                  <Calculator className="h-4 w-4" />
                </div>
                <h2 className="text-nex-text text-sm font-bold">{t('finance.calculator.title')}</h2>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setShowHistory((prev) => !prev)}
                  className={`flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition-colors ${
                    showHistory
                      ? 'bg-nex-primary-light text-nex-primary-ink'
                      : 'text-nex-muted hover:bg-nex-hover hover:text-nex-text'
                  }`}
                  aria-label={
                    showHistory
                      ? t('finance.calculator.backToKeypad')
                      : t('finance.calculator.history')
                  }
                  title={
                    showHistory
                      ? t('finance.calculator.backToKeypad')
                      : t('finance.calculator.history')
                  }
                >
                  {showHistory ? (
                    <>
                      <ArrowLeft className="h-3.5 w-3.5" />
                      <span>{t('finance.calculator.backToKeypad')}</span>
                    </>
                  ) : (
                    <>
                      <History className="h-3.5 w-3.5" />
                      {calc.history.length > 0 && (
                        <span className="tabular-nums">{formatNumber(calc.history.length)}</span>
                      )}
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleClose}
                  aria-label={t('finance.calculator.close')}
                  title={t('finance.calculator.close')}
                  className="text-nex-muted hover:text-nex-text hover:bg-nex-hover rounded-lg p-1.5 transition-colors"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="overflow-y-auto p-3.5">
              {showHistory ? (
                <div className="space-y-3">
                  {calc.history.length === 0 ? (
                    <div className="py-10 text-center">
                      <div className="bg-nex-elevated text-nex-muted mx-auto mb-2.5 flex h-10 w-10 items-center justify-center rounded-full">
                        <History className="h-5 w-5" />
                      </div>
                      <p className="text-nex-text text-sm font-medium">
                        {t('finance.calculator.emptyHistory')}
                      </p>
                      <p className="text-nex-muted mt-1 text-xs">
                        {t('finance.calculator.emptyHistoryDesc')}
                      </p>
                    </div>
                  ) : (
                    <>
                      <div className="divide-nex-border border-nex-border max-h-72 divide-y overflow-y-auto rounded-xl border">
                        {calc.history.map((entry) => (
                          <button
                            key={entry.id}
                            type="button"
                            onClick={() => {
                              setCalc((prev) => loadResultIntoCalc(prev, entry.rawResult))
                              setShowHistory(false)
                            }}
                            className="hover:bg-nex-hover flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2.5 text-left transition-colors"
                          >
                            <span className="text-nex-muted truncate text-xs tabular-nums">
                              {formatNumber(entry.expression)}
                            </span>
                            <span className="text-nex-text shrink-0 text-sm font-bold tabular-nums">
                              {formatNumber(entry.result)}
                            </span>
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => setCalc((prev) => clearCalcHistory(prev))}
                        className="text-nex-danger hover:bg-nex-danger-light flex w-full items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition-colors"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        {t('finance.calculator.clearHistory')}
                      </button>
                    </>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Display */}
                  <div className="bg-nex-elevated/80 dark:bg-nex-bg/80 border-nex-border/70 rounded-xl border p-3">
                    <div
                      className="text-nex-muted min-h-[18px] truncate text-right text-xs tabular-nums"
                      aria-live="off"
                    >
                      {lastExpressionDisplay}
                    </div>
                    <div
                      data-testid="calculator-display"
                      aria-live="polite"
                      className={`mt-1 min-h-[34px] text-right font-bold tracking-tight break-words tabular-nums ${
                        calc.error ? 'text-nex-danger text-base' : `text-nex-text ${displayFontSizeClass}`
                      }`}
                    >
                      {expressionDisplay}
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <div className="min-w-0 truncate text-xs font-semibold tabular-nums">
                        {livePreviewDisplay ? (
                          <span
                            data-testid="calculator-preview"
                            className="text-nex-primary-ink"
                          >
                            = {livePreviewDisplay}
                          </span>
                        ) : (
                          <span className="text-nex-muted hidden text-[11px] font-normal sm:inline">
                            {t('finance.calculator.keyboardHint')}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={handleCopy}
                        disabled={copyableValue === null}
                        className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition-colors disabled:opacity-40 ${
                          copied
                            ? 'bg-nex-success-light text-nex-success'
                            : 'bg-nex-surface text-nex-muted hover:text-nex-text border-nex-border border'
                        }`}
                        aria-label={copied ? t('finance.calculator.copied') : t('finance.calculator.copy')}
                      >
                        {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        <span>{copied ? t('finance.calculator.copied') : t('finance.calculator.copy')}</span>
                      </button>
                    </div>
                  </div>

                  {/* Quick Split Bar */}
                  {memberCount > 1 && (
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setCalc((prev) => divideCurrentBy(prev, memberCount))}
                        title={t('finance.calculator.splitMembersTitle', {
                          count: formatNumber(memberCount),
                        })}
                        className="bg-nex-primary-light text-nex-primary-ink hover:bg-nex-primary/20 inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors active:scale-95"
                      >
                        <Users className="h-3.5 w-3.5" />
                        <span>
                          {t('finance.calculator.splitMembers', {
                            count: formatNumber(memberCount),
                          })}
                        </span>
                      </button>
                      <span className="text-nex-muted text-[11px]">
                        {t('finance.calculator.perMemberHint')}
                      </span>
                    </div>
                  )}

                  {/* Keypad */}
                  <div className="grid grid-cols-4 gap-2">
                    {keypadButtons.map((btn) => {
                      const isActiveOp = btn.op !== undefined && activeOperator === btn.op
                      return (
                        <button
                          key={btn.id}
                          type="button"
                          onClick={() => setCalc((prev) => btn.onPress(prev))}
                          aria-label={btn.ariaLabel}
                          className={`flex h-11 cursor-pointer items-center justify-center rounded-xl text-base transition-all select-none active:scale-95 ${
                            KEY_VARIANT_CLASSES[btn.variant]
                          } ${isActiveOp ? 'ring-nex-primary ring-2' : ''}`}
                        >
                          {btn.id === 'backspace' ? <Delete className="h-4.5 w-4.5" /> : btn.label}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      {/* Floating Calculator Button */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-label={isOpen ? t('finance.calculator.close') : t('finance.calculator.open')}
        aria-expanded={isOpen}
        title={isOpen ? t('finance.calculator.close') : t('finance.calculator.open')}
        className={`fixed right-4 bottom-[calc(5.25rem+env(safe-area-inset-bottom,0px))] z-30 flex h-13 w-13 cursor-pointer items-center justify-center rounded-full shadow-xl transition-all duration-200 hover:scale-105 active:scale-95 sm:h-14 sm:w-14 md:right-6 md:bottom-6 ${
          isOpen
            ? 'bg-nex-surface text-nex-text border-nex-border hover:bg-nex-hover border'
            : 'bg-nex-primary-dark hover:bg-[#2a4032] shadow-nex-primary/30 dark:bg-nex-primary dark:hover:bg-nex-primary-dark text-white'
        }`}
      >
        {isOpen ? <X className="h-6 w-6" /> : <Calculator className="h-6 w-6" />}
        {showActiveDot && (
          <span
            className="border-nex-bg absolute top-0.5 right-0.5 h-3 w-3 rounded-full border-2 bg-amber-400"
            aria-hidden="true"
          />
        )}
      </button>
    </>
  )
}
