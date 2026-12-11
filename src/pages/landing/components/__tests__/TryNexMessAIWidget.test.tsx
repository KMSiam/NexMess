import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import TryNexMessAIWidget from '../TryNexMessAIWidget'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('../../../../lib/aiAssistant', () => ({
  callMarketAssistant: vi.fn(async () => ({
    text: '| Day | Lunch |\n| --- | --- |\n| Day 1 | Rice & Dal |',
    provider: 'gemini',
    model: 'gemini-3.5-flash-lite',
    demo: true,
  })),
}))

describe('TryNexMessAIWidget', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    localStorage.clear()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    container.remove()
    document.body.innerHTML = ''
    vi.clearAllMocks()
  })

  it('renders readable white text directly on user bubble paragraphs and cleans AI bubble borders', async () => {
    await act(async () => {
      root.render(
        <MemoryRouter>
          <TryNexMessAIWidget isBangla={false} />
        </MemoryRouter>
      )
    })

    const promptBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('3-Day Budget Menu')
    )
    expect(promptBtn).toBeDefined()

    await act(async () => {
      promptBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    const userParagraph = Array.from(container.querySelectorAll('p')).find((p) =>
      p.textContent?.includes('3-day lunch and dinner menu')
    )
    expect(userParagraph).toBeDefined()
    expect(userParagraph?.className).toContain('text-white')

    const aiTableCell = Array.from(container.querySelectorAll('td')).find((td) =>
      td.textContent?.includes('Rice & Dal')
    )
    expect(aiTableCell).toBeDefined()

    const aiBubble = aiTableCell?.closest('div.rounded-2xl')
    expect(aiBubble).toBeTruthy()
    expect(aiBubble?.className).not.toContain('border-l-4')

    const clearBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Clear')
    )
    expect(clearBtn).toBeDefined()

    await act(async () => {
      clearBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    expect(container.querySelector('table')).toBeNull()
  })
})
