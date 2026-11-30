export type CalcOperator = '+' | '-' | '*' | '/'

export interface CalcHistoryEntry {
  id: string
  expression: string
  result: string
  rawResult: string
}

export interface CalcState {
  tokens: string[]
  justEvaluated: boolean
  lastExpression: string
  lastBinaryOp: { op: CalcOperator; rhs: string } | null
  error: boolean
  history: CalcHistoryEntry[]
}

const OPERATORS = new Set<string>(['+', '-', '*', '/'])
const MAX_OPERAND_CHARS = 15
const MAX_HISTORY_ITEMS = 12

const OPERATOR_SYMBOLS: Record<CalcOperator, string> = {
  '+': '+',
  '-': '−',
  '*': '×',
  '/': '÷',
}

export function isOperatorToken(token: string | undefined): token is CalcOperator {
  return token !== undefined && OPERATORS.has(token)
}

export function createInitialCalcState(): CalcState {
  return {
    tokens: ['0'],
    justEvaluated: false,
    lastExpression: '',
    lastBinaryOp: null,
    error: false,
    history: [],
  }
}

export function cleanFloat(n: number): number {
  if (Object.is(n, -0) || Math.abs(n) < 1e-12) return 0
  if (Math.abs(n) < 1e12) {
    return Number(n.toPrecision(12))
  }
  return n
}

export function toRawNumberString(n: number): string {
  const cleaned = cleanFloat(n)
  return String(cleaned)
}

interface ParsedOperand {
  num: number
  isPercent: boolean
}

function parseOperand(token: string): ParsedOperand | null {
  const isPercent = token.endsWith('%')
  const numericPart = isPercent ? token.slice(0, -1) : token
  if (!numericPart || numericPart === '-' || numericPart === '.') return null
  const num = Number(numericPart)
  if (!Number.isFinite(num)) return null
  return { num, isPercent }
}

/**
 * Evaluates calculator tokens using standard operator precedence (* and / before + and -).
 * Supports trailing percentage operands intuitively:
 * - Standalone or multiplicative `X%` evaluates as `X / 100`
 * - Additive `A + B%` or `A - B%` evaluates `B%` as `A * (B / 100)`
 */
export function evaluateTokens(tokens: string[]): number | null {
  if (tokens.length === 0) return null
  const active = isOperatorToken(tokens[tokens.length - 1]) ? tokens.slice(0, -1) : tokens
  if (active.length === 0) return null

  interface CollapsedTerm {
    value: number
    isPercent: boolean
    rawNum: number
  }

  const additiveOperands: CollapsedTerm[] = []
  const additiveOps: Array<'+' | '-'> = []

  const first = parseOperand(active[0])
  if (!first) return null

  let currentTerm: CollapsedTerm = {
    value: first.isPercent ? first.num / 100 : first.num,
    isPercent: first.isPercent,
    rawNum: first.num,
  }

  for (let i = 1; i < active.length; i += 2) {
    const op = active[i]
    const rawRhs = active[i + 1]
    if (!isOperatorToken(op) || rawRhs === undefined) return null

    const rhs = parseOperand(rawRhs)
    if (!rhs) return null

    if (op === '*' || op === '/') {
      const rhsVal = rhs.isPercent ? rhs.num / 100 : rhs.num
      if (op === '/' && rhsVal === 0) return null
      const combined = op === '*' ? currentTerm.value * rhsVal : currentTerm.value / rhsVal
      if (!Number.isFinite(combined)) return null
      currentTerm = {
        value: combined,
        isPercent: false,
        rawNum: combined,
      }
    } else {
      additiveOperands.push(currentTerm)
      additiveOps.push(op)
      currentTerm = {
        value: rhs.isPercent ? rhs.num / 100 : rhs.num,
        isPercent: rhs.isPercent,
        rawNum: rhs.num,
      }
    }
  }

  additiveOperands.push(currentTerm)

  let acc = additiveOperands[0].value
  for (let i = 0; i < additiveOps.length; i++) {
    const op = additiveOps[i]
    const rhs = additiveOperands[i + 1]
    const delta = rhs.isPercent ? acc * (rhs.rawNum / 100) : rhs.value
    acc = op === '+' ? acc + delta : acc - delta
    if (!Number.isFinite(acc)) return null
  }

  return cleanFloat(acc)
}

export function formatTokenNumber(raw: string): string {
  if (!raw) return '0'
  const isPercent = raw.endsWith('%')
  const core = isPercent ? raw.slice(0, -1) : raw
  const isNegative = core.startsWith('-')
  const unsigned = isNegative ? core.slice(1) : core

  const dotIndex = unsigned.indexOf('.')
  const intRaw = dotIndex === -1 ? unsigned : unsigned.slice(0, dotIndex)
  const fracRaw = dotIndex === -1 ? null : unsigned.slice(dotIndex + 1)

  let formattedInt = intRaw || '0'
  if (intRaw.length > 0 && intRaw.length <= 15 && /^\d+$/.test(intRaw)) {
    formattedInt = Number(intRaw).toLocaleString('en-BD')
  }

  const signPrefix = isNegative ? '-' : ''
  const decimalPart = fracRaw !== null ? `.${fracRaw}` : ''
  const percentSuffix = isPercent ? '%' : ''
  return `${signPrefix}${formattedInt}${decimalPart}${percentSuffix}`
}

export function formatTokensExpression(tokens: string[]): string {
  return tokens
    .map((token) => (isOperatorToken(token) ? OPERATOR_SYMBOLS[token] : formatTokenNumber(token)))
    .join(' ')
}

function stripTrailingDot(token: string): string {
  return token.endsWith('.') ? token.slice(0, -1) : token
}

function appendHistory(
  history: CalcHistoryEntry[],
  expression: string,
  rawResult: string
): CalcHistoryEntry[] {
  const formattedResult = formatTokenNumber(rawResult)
  const latest = history[0]
  if (latest && latest.expression === expression && latest.rawResult === rawResult) {
    return history
  }
  const entry: CalcHistoryEntry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    expression,
    result: formattedResult,
    rawResult,
  }
  return [entry, ...history].slice(0, MAX_HISTORY_ITEMS)
}

export function inputDigit(state: CalcState, digit: string): CalcState {
  if (!/^(?:[0-9]|00)$/.test(digit)) return state

  if (state.error || state.justEvaluated) {
    return {
      ...state,
      tokens: [digit === '00' ? '0' : digit],
      justEvaluated: false,
      lastExpression: '',
      lastBinaryOp: null,
      error: false,
    }
  }

  const nextTokens = [...state.tokens]
  const last = nextTokens[nextTokens.length - 1]

  if (isOperatorToken(last)) {
    nextTokens.push(digit === '00' ? '0' : digit)
    return { ...state, tokens: nextTokens }
  }

  if (last.endsWith('%')) {
    return state
  }

  const unsignedLen = last.replace('-', '').replace('.', '').length
  if (unsignedLen >= MAX_OPERAND_CHARS) {
    return state
  }

  if (last === '0' || last === '-0') {
    const prefix = last.startsWith('-') ? '-' : ''
    if (digit === '0' || digit === '00') {
      return state
    }
    nextTokens[nextTokens.length - 1] = `${prefix}${digit}`
    return { ...state, tokens: nextTokens }
  }

  const remaining = MAX_OPERAND_CHARS - unsignedLen
  const toAppend = digit === '00' && remaining < 2 ? '0' : digit
  nextTokens[nextTokens.length - 1] = `${last}${toAppend}`
  return { ...state, tokens: nextTokens }
}

export function inputDecimal(state: CalcState): CalcState {
  if (state.error || state.justEvaluated) {
    return {
      ...state,
      tokens: ['0.'],
      justEvaluated: false,
      lastExpression: '',
      lastBinaryOp: null,
      error: false,
    }
  }

  const nextTokens = [...state.tokens]
  const last = nextTokens[nextTokens.length - 1]

  if (isOperatorToken(last)) {
    nextTokens.push('0.')
    return { ...state, tokens: nextTokens }
  }

  if (last.endsWith('%') || last.includes('.')) {
    return state
  }

  nextTokens[nextTokens.length - 1] = `${last}.`
  return { ...state, tokens: nextTokens }
}

export function inputOperator(state: CalcState, op: CalcOperator): CalcState {
  if (state.error) {
    return {
      ...state,
      tokens: ['0', op],
      justEvaluated: false,
      lastExpression: '',
      lastBinaryOp: null,
      error: false,
    }
  }

  const nextTokens = [...state.tokens]
  const last = nextTokens[nextTokens.length - 1]

  if (isOperatorToken(last)) {
    nextTokens[nextTokens.length - 1] = op
  } else {
    nextTokens[nextTokens.length - 1] = stripTrailingDot(last)
    nextTokens.push(op)
  }

  return {
    ...state,
    tokens: nextTokens,
    justEvaluated: false,
    lastExpression: '',
    lastBinaryOp: null,
  }
}

export function inputPercent(state: CalcState): CalcState {
  if (state.error) return state

  if (state.justEvaluated) {
    const val = evaluateTokens(state.tokens)
    if (val === null) return state
    const divided = cleanFloat(val / 100)
    const rawResult = toRawNumberString(divided)
    const expression = `${formatTokenNumber(state.tokens[0])}% =`
    return {
      ...state,
      tokens: [rawResult],
      justEvaluated: true,
      lastExpression: expression,
      lastBinaryOp: null,
      history: appendHistory(state.history, expression, rawResult),
    }
  }

  const nextTokens = [...state.tokens]
  const last = nextTokens[nextTokens.length - 1]
  if (isOperatorToken(last) || last.endsWith('%')) {
    return state
  }

  nextTokens[nextTokens.length - 1] = `${stripTrailingDot(last)}%`
  return { ...state, tokens: nextTokens }
}

export function toggleSign(state: CalcState): CalcState {
  if (state.error) return state
  const nextTokens = [...state.tokens]
  const last = nextTokens[nextTokens.length - 1]

  if (isOperatorToken(last)) return state
  if (last === '0' || last === '0.' || last === '0%') return state

  nextTokens[nextTokens.length - 1] = last.startsWith('-') ? last.slice(1) : `-${last}`
  return {
    ...state,
    tokens: nextTokens,
    justEvaluated: state.justEvaluated && nextTokens.length === 1,
  }
}

export function backspace(state: CalcState): CalcState {
  if (state.error) {
    return {
      ...state,
      tokens: ['0'],
      justEvaluated: false,
      lastExpression: '',
      lastBinaryOp: null,
      error: false,
    }
  }

  if (state.justEvaluated) {
    const current = state.tokens[0] || '0'
    const sliced = current.slice(0, -1)
    const nextVal = !sliced || sliced === '-' ? '0' : sliced
    return {
      ...state,
      tokens: [nextVal],
      justEvaluated: false,
      lastExpression: '',
      lastBinaryOp: null,
    }
  }

  const nextTokens = [...state.tokens]
  const last = nextTokens[nextTokens.length - 1]

  if (isOperatorToken(last)) {
    nextTokens.pop()
    return { ...state, tokens: nextTokens.length > 0 ? nextTokens : ['0'] }
  }

  const sliced = last.slice(0, -1)
  if (!sliced || sliced === '-') {
    if (nextTokens.length === 1) {
      return { ...state, tokens: ['0'] }
    }
    nextTokens.pop()
    return { ...state, tokens: nextTokens }
  }

  nextTokens[nextTokens.length - 1] = sliced
  return { ...state, tokens: nextTokens }
}

export function clearCalc(state: CalcState, clearHistory = false): CalcState {
  return {
    tokens: ['0'],
    justEvaluated: false,
    lastExpression: '',
    lastBinaryOp: null,
    error: false,
    history: clearHistory ? [] : state.history,
  }
}

export function clearCalcHistory(state: CalcState): CalcState {
  return { ...state, history: [] }
}

export function evaluateEquals(state: CalcState): CalcState {
  if (state.error) return state

  if (state.justEvaluated && state.lastBinaryOp && state.tokens.length === 1) {
    const repeatTokens = [state.tokens[0], state.lastBinaryOp.op, state.lastBinaryOp.rhs]
    const result = evaluateTokens(repeatTokens)
    if (result === null) {
      return {
        ...state,
        tokens: ['0'],
        justEvaluated: false,
        lastExpression: '',
        lastBinaryOp: null,
        error: true,
      }
    }
    const rawResult = toRawNumberString(result)
    const expression = `${formatTokensExpression(repeatTokens)} =`
    return {
      ...state,
      tokens: [rawResult],
      justEvaluated: true,
      lastExpression: expression,
      history: appendHistory(state.history, expression, rawResult),
    }
  }

  const active = isOperatorToken(state.tokens[state.tokens.length - 1])
    ? state.tokens.slice(0, -1)
    : state.tokens

  if (active.length === 0) return state

  const sanitized = active.map((tok) => (isOperatorToken(tok) ? tok : stripTrailingDot(tok)))
  const result = evaluateTokens(sanitized)

  if (result === null) {
    return {
      ...state,
      tokens: ['0'],
      justEvaluated: false,
      lastExpression: '',
      lastBinaryOp: null,
      error: true,
    }
  }

  const rawResult = toRawNumberString(result)
  const hadCalculation = sanitized.length > 1 || sanitized[0].endsWith('%')
  const expression = hadCalculation ? `${formatTokensExpression(sanitized)} =` : state.lastExpression

  let nextLastBinaryOp: { op: CalcOperator; rhs: string } | null = null
  if (sanitized.length >= 3) {
    const op = sanitized[sanitized.length - 2]
    const rhs = sanitized[sanitized.length - 1]
    if (isOperatorToken(op) && !rhs.endsWith('%')) {
      nextLastBinaryOp = { op, rhs }
    }
  }

  return {
    ...state,
    tokens: [rawResult],
    justEvaluated: true,
    lastExpression: expression,
    lastBinaryOp: nextLastBinaryOp,
    error: false,
    history: hadCalculation ? appendHistory(state.history, expression, rawResult) : state.history,
  }
}

export function divideCurrentBy(state: CalcState, divisor: number): CalcState {
  if (!Number.isFinite(divisor) || divisor <= 0) return state

  const active = state.error
    ? ['0']
    : isOperatorToken(state.tokens[state.tokens.length - 1])
      ? state.tokens.slice(0, -1)
      : state.tokens

  const currentValue = evaluateTokens(active)
  if (currentValue === null) {
    return {
      ...state,
      tokens: ['0'],
      justEvaluated: false,
      lastExpression: '',
      lastBinaryOp: null,
      error: true,
    }
  }

  const splitVal = cleanFloat(currentValue / divisor)
  const rawResult = toRawNumberString(splitVal)
  const baseFormatted = formatTokenNumber(toRawNumberString(currentValue))
  const expression = `${baseFormatted} ÷ ${formatTokenNumber(String(divisor))} =`

  return {
    ...state,
    tokens: [rawResult],
    justEvaluated: true,
    lastExpression: expression,
    lastBinaryOp: { op: '/', rhs: String(divisor) },
    error: false,
    history: appendHistory(state.history, expression, rawResult),
  }
}

export function loadResultIntoCalc(state: CalcState, rawResult: string): CalcState {
  const parsed = Number(rawResult)
  if (!Number.isFinite(parsed)) return state
  return {
    ...state,
    tokens: [toRawNumberString(parsed)],
    justEvaluated: false,
    lastExpression: '',
    lastBinaryOp: null,
    error: false,
  }
}

export function getLivePreview(state: CalcState): string | null {
  if (state.error || state.justEvaluated) return null
  const last = state.tokens[state.tokens.length - 1]
  const hasOperator = state.tokens.some((tok) => isOperatorToken(tok))
  const isSinglePercent = state.tokens.length === 1 && last.endsWith('%')

  if (!hasOperator && !isSinglePercent) return null
  if (isOperatorToken(last) && state.tokens.length < 3) return null

  const value = evaluateTokens(state.tokens)
  if (value === null) return null
  return formatTokenNumber(toRawNumberString(value))
}

export function getCopyableResult(state: CalcState): string | null {
  if (state.error) return null
  const value = evaluateTokens(state.tokens)
  if (value === null) return null
  return toRawNumberString(value)
}

export function getActiveTrailingOperator(state: CalcState): CalcOperator | null {
  const last = state.tokens[state.tokens.length - 1]
  return isOperatorToken(last) ? last : null
}

export function hasActiveValue(state: CalcState): boolean {
  return state.error || state.tokens.length > 1 || state.tokens[0] !== '0'
}
