import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n, { changeLanguage } from '../../../../lib/i18n'
import FinanceCalculator from '../FinanceCalculator'
import {
  backspace,
  clearCalc,
  createInitialCalcState,
  divideCurrentBy,
  evaluateEquals,
  evaluateTokens,
  getCopyableResult,
  getLivePreview,
  inputDecimal,
  inputDigit,
  inputOperator,
  inputPercent,
  loadResultIntoCalc,
  toggleSign,
} from '../calculatorEngine'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('calculatorEngine', () => {
  it('evaluates basic arithmetic with standard operator precedence and clean floats', () => {
    expect(evaluateTokens(['100', '+', '20', '*', '3'])).toBe(160)
    expect(evaluateTokens(['0.1', '+', '0.2'])).toBe(0.3)
    expect(evaluateTokens(['1200', '-', '450', '/', '2'])).toBe(975)
  })

  it('handles percentage expressions intuitively for discounts, additions, and ratios', () => {
    expect(evaluateTokens(['50%'])).toBe(0.5)
    expect(evaluateTokens(['200', '+', '10%'])).toBe(220)
    expect(evaluateTokens(['500', '-', '10%'])).toBe(450)
    expect(evaluateTokens(['200', '*', '10%'])).toBe(20)
  })

  it('guards against division by zero and recovers cleanly on next input', () => {
    let state = createInitialCalcState()
    state = inputDigit(state, '1')
    state = inputDigit(state, '0')
    state = inputOperator(state, '/')
    state = inputDigit(state, '0')
    state = evaluateEquals(state)

    expect(state.error).toBe(true)
    expect(getCopyableResult(state)).toBeNull()

    state = inputDigit(state, '5')
    expect(state.error).toBe(false)
    expect(state.tokens).toEqual(['5'])
  })

  it('supports operator replacement, decimal guard, sign toggle, backspace, and repeat equals', () => {
    let state = createInitialCalcState()
    state = inputDigit(state, '1')
    state = inputDecimal(state)
    state = inputDecimal(state)
    state = inputDigit(state, '5')
    expect(state.tokens).toEqual(['1.5'])

    state = inputOperator(state, '+')
    state = inputOperator(state, '*')
    state = inputDigit(state, '4')
    expect(getLivePreview(state)).toBe('6')

    state = evaluateEquals(state)
    expect(state.tokens).toEqual(['6'])
    expect(state.history).toHaveLength(1)

    // Repeat equals applies * 4 again
    state = evaluateEquals(state)
    expect(state.tokens).toEqual(['24'])

    state = toggleSign(state)
    expect(state.tokens).toEqual(['-24'])

    state = backspace(state)
    expect(state.tokens).toEqual(['-2'])
    state = backspace(state)
    expect(state.tokens).toEqual(['0'])

    state = inputPercent(inputDigit(clearCalc(state), '5'))
    expect(evaluateTokens(state.tokens)).toBe(0.05)
  })

  it('divides running expression totals across mess members and reloads history results', () => {
    let state = createInitialCalcState()
    state = inputDigit(state, '1')
    state = inputDigit(state, '2')
    state = inputDigit(state, '0')
    state = inputDigit(state, '0')
    state = inputOperator(state, '+')
    state = inputDigit(state, '3')
    state = inputDigit(state, '0')
    state = inputDigit(state, '0')

    state = divideCurrentBy(state, 5)
    expect(state.tokens).toEqual(['300'])
    expect(state.lastExpression).toContain('÷ 5 =')
    expect(state.history[0].rawResult).toBe('300')

    state = clearCalc(state)
    state = loadResultIntoCalc(state, state.history[0].rawResult)
    expect(state.tokens).toEqual(['300'])
  })
})

describe('FinanceCalculator component', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(async () => {
    await changeLanguage('en')
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    act(() => {
      root.unmount()
    })
    container.remove()
    document.body.innerHTML = ''
    vi.restoreAllMocks()
    await changeLanguage('en')
  })

  const renderCalculator = (memberCount = 5) => {
    act(() => {
      root.render(
        <I18nextProvider i18n={i18n}>
          <FinanceCalculator memberCount={memberCount} />
        </I18nextProvider>
      )
    })
  }

  const clickButtonByAriaLabel = (label: string) => {
    const btn = container.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null
    expect(btn).not.toBeNull()
    act(() => {
      btn!.click()
    })
  }

  it('opens from the floating button, calculates values, splits among members, and copies raw number', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })

    renderCalculator(5)

    const fab = container.querySelector('button[aria-label="Open calculator"]') as HTMLButtonElement
    expect(fab).not.toBeNull()
    expect(fab.getAttribute('aria-expanded')).toBe('false')
    expect(container.querySelector('[role="dialog"]')).toBeNull()

    act(() => {
      fab.click()
    })

    expect(container.querySelector('[role="dialog"]')).not.toBeNull()

    // 450 + 320 = 770
    clickButtonByAriaLabel('4')
    clickButtonByAriaLabel('5')
    clickButtonByAriaLabel('0')
    clickButtonByAriaLabel('+')
    clickButtonByAriaLabel('3')
    clickButtonByAriaLabel('2')
    clickButtonByAriaLabel('0')
    expect(container.querySelector('[data-testid="calculator-preview"]')?.textContent).toContain('770')

    clickButtonByAriaLabel('Equals')
    expect(container.querySelector('[data-testid="calculator-display"]')?.textContent).toBe('770')

    // Split 770 ÷ 5 = 154
    const splitBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Split ÷ 5')
    ) as HTMLButtonElement
    expect(splitBtn).toBeDefined()
    act(() => {
      splitBtn.click()
    })
    expect(container.querySelector('[data-testid="calculator-display"]')?.textContent).toBe('154')

    // Copy raw numeric result
    await act(async () => {
      const copyBtn = container.querySelector('button[aria-label="Copy"]') as HTMLButtonElement
      copyBtn.click()
    })
    expect(writeText).toHaveBeenCalledWith('154')
    expect(container.querySelector('button[aria-label="Copied"]')).not.toBeNull()
  })

  it('supports keyboard shortcuts without hijacking external input elements and closes on Escape', async () => {
    renderCalculator(0)

    const externalInput = document.createElement('input')
    document.body.appendChild(externalInput)

    const fab = container.querySelector('button[aria-label="Open calculator"]') as HTMLButtonElement
    act(() => {
      fab.click()
    })
    expect(fab.getAttribute('aria-expanded')).toBe('true')

    // Keystrokes from an external input must not affect calculator display
    act(() => {
      externalInput.focus()
      externalInput.dispatchEvent(new KeyboardEvent('keydown', { key: '9', bubbles: true }))
    })
    expect(container.querySelector('[data-testid="calculator-display"]')?.textContent).toBe('0')

    // Keystrokes on window drive the calculator
    act(() => {
      ;(document.activeElement as HTMLElement | null)?.blur?.()
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '5', bubbles: true }))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '+', bubbles: true }))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '3', bubbles: true }))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '=', bubbles: true }))
    })
    expect(container.querySelector('[data-testid="calculator-display"]')?.textContent).toBe('8')

    // Escape closes calculator while preserving active state indicator on the FAB
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(fab.getAttribute('aria-expanded')).toBe('false')
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 260))
    })
    expect(container.querySelector('[role="dialog"]')).toBeNull()
  })

  it('localizes display numerals and history view in Bengali mode', async () => {
    await changeLanguage('bn')
    renderCalculator(4)

    const fab = container.querySelector('button[aria-label="ক্যালকুলেটর খুলুন"]') as HTMLButtonElement
    expect(fab).not.toBeNull()
    act(() => {
      fab.click()
    })

    clickButtonByAriaLabel('2')
    clickButtonByAriaLabel('0')
    clickButtonByAriaLabel('0')
    clickButtonByAriaLabel('+')
    clickButtonByAriaLabel('5')
    clickButtonByAriaLabel('0')
    clickButtonByAriaLabel('সমান')

    expect(container.querySelector('[data-testid="calculator-display"]')?.textContent).toBe('২৫০')

    const historyBtn = container.querySelector(
      'button[aria-label="হিসাবের তালিকা"]'
    ) as HTMLButtonElement
    act(() => {
      historyBtn.click()
    })
    expect(container.textContent).toContain('২৫০')
  })
})
