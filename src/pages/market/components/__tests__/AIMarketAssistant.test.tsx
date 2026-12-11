import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import AIMarketAssistant from '../AIMarketAssistant'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const {
  storedRows,
  selectMock,
  insertMock,
  deleteMock,
  eqCalls,
  callAssistantMock,
  executeActionMock,
  toastErrorMock,
  messState,
} = vi.hoisted(() => {
  const rows: Array<Record<string, unknown>> = []
  return {
    storedRows: rows,
    selectMock: vi.fn(),
    insertMock: vi.fn(async (row: Record<string, unknown>) => {
      rows.push({
        id: `user-msg-${rows.length + 1}`,
        created_at: new Date().toISOString(),
        profiles: { username: 'Siam', avatar_url: null },
        ...row,
      })
      return { error: null }
    }),
    deleteMock: vi.fn(async () => {
      rows.splice(0, rows.length)
      return { error: null }
    }),
    eqCalls: [] as Array<{ col: string; val: unknown }>,
    callAssistantMock: vi.fn(async () => {
      rows.push({
        id: 'ai-msg-1',
        mess_id: '11111111-1111-1111-1111-111111111111',
        sender_id: null,
        text: 'Ready to turn on dinner for tonight.',
        is_ai: true,
        is_daily_update: false,
        visibility: 'personal',
        owner_id: 'u-1',
        created_at: new Date().toISOString(),
      })
      return {
        text: 'Ready to turn on dinner for tonight.',
        savedMessageId: 'ai-msg-1',
        proposed_actions: [
          {
            id: 'act-0-toggle_meal-test',
            type: 'toggle_meal',
            status: 'ready',
            label: 'Update Meal Plan',
            summary: 'Siam · 2026-12-11 · Dinner: ON',
            payload: {
              targetUserId: 'u-1',
              targetUsername: 'Siam',
              isOverride: false,
              date: '2026-12-11',
              dinner: true,
            },
          },
        ],
      }
    }),
    executeActionMock: vi.fn(async () => ({
      ok: true as const,
      message: 'Meal updated',
    })),
    toastErrorMock: vi.fn(),
    messState: {
      currentMess: {
        id: '11111111-1111-1111-1111-111111111111',
        name: 'GreenLeaf Mess',
        location: 'Dhanmondi, Dhaka',
      },
    },
  }
})

vi.mock('react-hot-toast', () => ({
  default: {
    error: toastErrorMock,
    success: vi.fn(),
  },
}))

vi.mock('../../../../stores/authStore', () => ({
  useAuthStore: () => ({
    session: { access_token: 'tok-123' },
    user: { id: 'u-1' },
    profile: { id: 'u-1', username: 'Siam', avatar_url: null },
  }),
}))

vi.mock('../../../../stores/messStore', () => ({
  useMessStore: () => ({
    currentMess: messState.currentMess,
    members: [
      {
        user_id: 'u-1',
        role: 'manager',
        status: 'approved',
        profiles: { username: 'Siam' },
      },
    ],
  }),
}))

vi.mock('../../../../lib/aiAssistant', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../lib/aiAssistant')>()
  return {
    ...actual,
    callMarketAssistant: callAssistantMock,
  }
})

vi.mock('../../../../lib/executeAiAction', () => ({
  executeProposedAiAction: executeActionMock,
}))

vi.mock('../../../../lib/supabase', () => {
  const buildSelectChain = () => {
    let visFilter: unknown = undefined
    const chain = {
      select: (columns: string) => {
        selectMock(columns)
        return chain
      },
      eq: (col: string, val: unknown) => {
        eqCalls.push({ col, val })
        if (col === 'visibility') visFilter = val
        return chain
      },
      order: () => chain,
      limit: async () => ({
        data: [...storedRows].filter((r) => !visFilter || r.visibility === visFilter).reverse(),
        error: null,
      }),
    }
    return chain
  }
  const channelObj = {
    on: () => channelObj,
    subscribe: () => channelObj,
  }
  return {
    supabase: {
      from: () => ({
        ...buildSelectChain(),
        insert: insertMock,
        delete: () => ({
          eq: () => ({
            eq: () => ({
              eq: deleteMock,
            }),
          }),
        }),
      }),
      channel: () => channelObj,
      removeChannel: vi.fn(),
    },
  }
})

describe('AIMarketAssistant Dual Chat (Shared Mess vs Personal)', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    storedRows.length = 0
    eqCalls.length = 0
    messState.currentMess = {
      id: '11111111-1111-1111-1111-111111111111',
      name: 'GreenLeaf Mess',
      location: 'Dhanmondi, Dhaka',
    }
    selectMock.mockClear()
    insertMock.mockClear()
    deleteMock.mockClear()
    callAssistantMock.mockClear()
    executeActionMock.mockClear()
    toastErrorMock.mockClear()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    Element.prototype.scrollIntoView = vi.fn()
    Element.prototype.scrollTo = vi.fn()
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    container.remove()
    document.body.innerHTML = ''
  })

  it('defaults to Shared Mess, switches to Personal for private Co-Pilot actions, and shows Clear', async () => {
    await act(async () => {
      root.render(
        <MemoryRouter>
          <AIMarketAssistant />
        </MemoryRouter>
      )
    })

    // Default active tab is Shared Mess (role="tab" aria-selected="true")
    const tabs = Array.from(container.querySelectorAll('[role="tab"]'))
    const sharedTab = tabs.find((el) => el.textContent?.includes('Shared Mess'))
    const personalTab = tabs.find((el) => el.textContent?.includes('Personal'))
    const desktopWrapper = container.querySelector('[data-testid="ai-scope-tabs-desktop"]')
    const mobileWrapper = container.querySelector('[data-testid="ai-scope-tabs-mobile"]')
    expect(desktopWrapper?.className).toContain('hidden sm:block')
    expect(mobileWrapper?.className).toContain('sm:hidden')
    const mobileButtons = Array.from(mobileWrapper?.querySelectorAll('[role="tab"]') ?? [])
    expect(mobileButtons).toHaveLength(2)
    expect(mobileButtons.every((b) => /\bflex-1\b/.test(b.className))).toBe(true)
    expect(sharedTab?.getAttribute('aria-selected')).toBe('true')
    expect(selectMock).toHaveBeenCalledWith(
      '*, profiles!market_chat_messages_sender_id_fkey(username, avatar_url)'
    )
    expect(eqCalls.some((c) => c.col === 'visibility' && c.val === 'shared')).toBe(true)
    expect(eqCalls.some((c) => c.col === 'visibility' && c.val === 'personal')).toBe(true)

    // Switch to Personal tab
    await act(async () => {
      personalTab!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(personalTab?.getAttribute('aria-selected')).toBe('true')
    expect(container.textContent).toContain('Try Action Co-Pilot')

    // Send a Banglish meal command inside Personal tab
    const input = container.querySelector('#ai-chat-input') as HTMLTextAreaElement
    const form = input.closest('form')!
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value'
      )?.set
      setter?.call(input, 'ajk rater meal ta add koro')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })

    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

    expect(insertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        visibility: 'personal',
        owner_id: 'u-1',
        sender_id: 'u-1',
        is_ai: false,
        is_daily_update: false,
      })
    )
    expect(callAssistantMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'chat',
        scope: 'personal',
        message: 'ajk rater meal ta add koro',
      }),
      'tok-123'
    )
    expect(container.querySelector('[data-testid="ai-action-card-toggle_meal"]')).toBeTruthy()
    expect(container.querySelector('[data-testid="clear-personal-ai-btn"]')).toBeTruthy()
  })

  it('ignores in-flight handleSend response after switching messes', async () => {
    let resolveAssistant!: (val: Awaited<ReturnType<typeof callAssistantMock>>) => void
    callAssistantMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAssistant = resolve
        })
    )

    await act(async () => {
      root.render(
        <MemoryRouter>
          <AIMarketAssistant />
        </MemoryRouter>
      )
    })

    const input = container.querySelector('#ai-chat-input') as HTMLTextAreaElement
    const form = input.closest('form')!
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
      setter?.call(input, 'Egg price today?')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })

    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

    // Switch to another mess while callMarketAssistant is still in flight
    messState.currentMess = {
      id: '22222222-2222-2222-2222-222222222222',
      name: 'BlueSky Mess',
      location: 'Banani, Dhaka',
    }
    storedRows.length = 0
    await act(async () => {
      root.render(
        <MemoryRouter>
          <AIMarketAssistant />
        </MemoryRouter>
      )
    })

    await act(async () => {
      resolveAssistant({
        text: 'Old mess leaked AI reply',
        savedMessageId: 'ai-leaked-1',
        proposed_actions: [
          {
            id: 'act-leaked',
            type: 'toggle_meal',
            status: 'ready',
            label: 'Leaked Action',
            summary: 'Should never render in BlueSky Mess',
            payload: {
              targetUserId: 'u-1',
              targetUsername: 'Siam',
              isOverride: false,
              date: '2026-12-11',
              dinner: true,
            },
          },
        ],
      })
    })

    expect(container.textContent).not.toContain('Old mess leaked AI reply')
    expect(container.querySelector('[data-testid="ai-action-card-toggle_meal"]')).toBeNull()
  })

  it('sanitizes action execution errors via sanitizeAppError before toasting', async () => {
    executeActionMock.mockResolvedValueOnce({
      ok: false as never,
      message: '',
      error: 'new row violates row-level security policy for table "meals"',
    } as never)

    await act(async () => {
      root.render(
        <MemoryRouter>
          <AIMarketAssistant />
        </MemoryRouter>
      )
    })

    const tabs = Array.from(container.querySelectorAll('[role="tab"]'))
    const personalTab = tabs.find((el) => el.textContent?.includes('Personal'))
    await act(async () => {
      personalTab!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    const input = container.querySelector('#ai-chat-input') as HTMLTextAreaElement
    const form = input.closest('form')!
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
      setter?.call(input, 'ajk rater meal ta add koro')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })

    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

    const cardButtons = container.querySelectorAll(
      '[data-testid="ai-action-card-toggle_meal"] button'
    )
    const confirmBtn = cardButtons[cardButtons.length - 1] as HTMLButtonElement | undefined
    expect(confirmBtn).toBeTruthy()

    await act(async () => {
      confirmBtn!.click()
    })

    expect(toastErrorMock).toHaveBeenCalledWith('Could not apply action.')
  })
})
