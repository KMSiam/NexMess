import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatMessage } from '../../../types/database'
import i18n, { changeLanguage } from '../../../lib/i18n'
import {
  CHAT_PAGE_SIZE,
  CHAT_SCROLL_TOP_THRESHOLD,
  detectRoommateAiMention,
  getOldestPersistedMessage,
  isAiChatMessage,
  isNearChatBottom,
  mergePageReactions,
  mergeRealtimeInsertMessage,
  prependUniqueMessages,
  reconcileSentMessage,
  shouldLoadOlderMessages,
} from '../chatUtils'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

interface QueryCall {
  table: string
  messId?: string
  ltValue?: string
  limitValue?: number
  orders: Array<{ column: string; ascending: boolean }>
}

const mockToastError = vi.fn()
const mockUseAuthStore = vi.fn()
const mockUseMessStore = vi.fn()
const mockFrom = vi.fn()
const mockChannel = vi.fn()
const mockRemoveChannel = vi.fn()

let realtimeHandlers: Record<string, (payload: unknown) => void> = {}
let queryCalls: QueryCall[] = []

vi.mock('react-hot-toast', () => ({
  default: {
    error: (...args: unknown[]) => mockToastError(...args),
    success: vi.fn(),
  },
}))

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => mockUseAuthStore(),
}))

vi.mock('../../../stores/messStore', () => ({
  useMessStore: () => mockUseMessStore(),
}))

vi.mock('../../../lib/supabase', () => ({
  supabase: {
    from: (table: string) => mockFrom(table),
    channel: (name: string) => mockChannel(name),
    removeChannel: (channel: unknown) => mockRemoveChannel(channel),
    storage: {
      from: () => ({
        upload: vi.fn(),
        getPublicUrl: vi.fn(() => ({ data: { publicUrl: '' } })),
      }),
    },
  },
}))

import ChatPage from '../ChatPage'

function makeMessage(index: number, overrides: Partial<ChatMessage> = {}): ChatMessage {
  const padded = String(index).padStart(2, '0')
  return {
    id: `msg-${padded}`,
    mess_id: 'mess-1',
    sender_id: index % 2 === 0 ? 'user-1' : 'user-2',
    text: `Message #${padded}`,
    message_type: 'text',
    created_at: `2026-12-01T10:${padded}:00.000Z`,
    profiles: {
      id: index % 2 === 0 ? 'user-1' : 'user-2',
      username: index % 2 === 0 ? 'Siam' : 'Rafi',
      avatar_url: null,
      is_verified: false,
      contact_no: null,
      updated_at: '2026-01-01T00:00:00.000Z',
    },
    ...overrides,
  }
}

function makeDataset(total: number, messId = 'mess-1'): ChatMessage[] {
  return Array.from({ length: total }, (_, idx) => makeMessage(idx + 1, { mess_id: messId }))
}

async function flushReactMicrotasks() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

function setupSupabaseMocks(
  allMessages: ChatMessage[],
  options?: {
    reactions?: Array<{ id: string; message_id: string; user_id: string; emoji: string }>
  }
) {
  const allReactions = options?.reactions ?? []
  queryCalls = []
  realtimeHandlers = {}

  const channelObj = {
    on: vi.fn((_event: string, filter: { table: string }, cb: (payload: unknown) => void) => {
      realtimeHandlers[filter.table] = cb
      return channelObj
    }),
    subscribe: vi.fn(() => channelObj),
  }
  mockChannel.mockReturnValue(channelObj)
  mockRemoveChannel.mockResolvedValue('ok')

  mockFrom.mockImplementation((table: string) => {
    if (table === 'chat_messages') {
      const callRecord: QueryCall = { table, orders: [] }
      queryCalls.push(callRecord)

      const state: { messId?: string; ltCreatedAt?: string; limitVal?: number } = {}
      const chain: Record<string, unknown> = {
        select: vi.fn(() => chain),
        eq: vi.fn((col: string, val: string) => {
          if (col === 'mess_id') {
            state.messId = val
            callRecord.messId = val
          }
          return chain
        }),
        lt: vi.fn((col: string, val: string) => {
          if (col === 'created_at') {
            state.ltCreatedAt = val
            callRecord.ltValue = val
          }
          return chain
        }),
        order: vi.fn((col: string, opts?: { ascending?: boolean }) => {
          callRecord.orders.push({ column: col, ascending: opts?.ascending ?? true })
          return chain
        }),
        limit: vi.fn((limitVal: number) => {
          state.limitVal = limitVal
          callRecord.limitValue = limitVal
          return chain
        }),
        insert: vi.fn((payload: Record<string, unknown>) => ({
          select: vi.fn(() => ({
            single: vi.fn(() =>
              Promise.resolve({
                data: makeMessage(99, {
                  id: 'msg-99',
                  text: String(payload.text ?? ''),
                  sender_id: String(payload.sender_id ?? 'user-1'),
                  created_at: '2026-12-01T12:00:00.000Z',
                }),
                error: null,
              })
            ),
          })),
        })),
        then: (resolve: (val: unknown) => unknown, reject?: (err: unknown) => unknown) => {
          let filtered = allMessages.filter((m) => !state.messId || m.mess_id === state.messId)
          if (state.ltCreatedAt) {
            filtered = filtered.filter((m) => m.created_at < state.ltCreatedAt!)
          }
          filtered.sort((a, b) => b.created_at.localeCompare(a.created_at))
          if (typeof state.limitVal === 'number') {
            filtered = filtered.slice(0, state.limitVal)
          }
          return Promise.resolve({ data: filtered, error: null }).then(resolve, reject)
        },
      }
      return chain
    }

    if (table === 'chat_reactions') {
      let requestedIds: string[] = []
      const chain: Record<string, unknown> = {
        select: vi.fn(() => chain),
        in: vi.fn((_col: string, ids: string[]) => {
          requestedIds = ids
          return chain
        }),
        then: (resolve: (val: unknown) => unknown, reject?: (err: unknown) => unknown) => {
          const filtered = allReactions.filter((r) => requestedIds.includes(r.message_id))
          return Promise.resolve({ data: filtered, error: null }).then(resolve, reject)
        },
      }
      return chain
    }

    return {}
  })
}

function attachDynamicScrollMetrics(
  scrollBox: HTMLDivElement,
  clientHeight = 500,
  pxPerBubble = 70
) {
  let currentTop = 0
  const scrollToSpy = vi.fn(({ top }: { top: number }) => {
    currentTop = top
  })

  Object.defineProperty(scrollBox, 'scrollHeight', {
    configurable: true,
    get: () => {
      const count = scrollBox.querySelectorAll('.group\\/bubble').length
      return Math.max(clientHeight, count * pxPerBubble)
    },
  })
  Object.defineProperty(scrollBox, 'clientHeight', {
    configurable: true,
    get: () => clientHeight,
  })
  Object.defineProperty(scrollBox, 'scrollTop', {
    configurable: true,
    get: () => currentTop,
    set: (val: number) => {
      currentTop = val
    },
  })
  Object.defineProperty(scrollBox, 'scrollTo', {
    configurable: true,
    value: scrollToSpy,
  })

  return {
    getScrollTop: () => currentTop,
    setScrollTop: (val: number) => {
      currentTop = val
    },
    scrollToSpy,
  }
}

describe('chatUtils', () => {
  it('uses a page size of 15 and identifies oldest persisted cursor', () => {
    expect(CHAT_PAGE_SIZE).toBe(15)
    const msgs = [
      makeMessage(1, { id: 'temp-1' }),
      makeMessage(2, { id: 'msg-02' }),
      makeMessage(3, { id: 'msg-03' }),
    ]
    expect(getOldestPersistedMessage(msgs)?.id).toBe('msg-02')
  })

  it('prepends older messages without duplicates', () => {
    const existing = [makeMessage(4), makeMessage(5)]
    const older = [makeMessage(2), makeMessage(3), makeMessage(4)]
    const merged = prependUniqueMessages(existing, older)
    expect(merged.map((m) => m.id)).toEqual(['msg-02', 'msg-03', 'msg-04', 'msg-05'])
  })

  it('reconciles realtime and HTTP insert responses without duplicate messages', () => {
    const temp = makeMessage(10, { id: 'temp-abc', sender_id: 'user-1', text: 'Hello' })
    const saved = makeMessage(10, { id: 'msg-10', sender_id: 'user-1', text: 'Hello' })

    const afterRealtime = mergeRealtimeInsertMessage([temp], saved, 'user-1')
    expect(afterRealtime).toHaveLength(1)
    expect(afterRealtime[0].id).toBe('msg-10')

    const afterHttp = reconcileSentMessage(afterRealtime, 'temp-abc', saved)
    expect(afterHttp).toHaveLength(1)
    expect(afterHttp[0].id).toBe('msg-10')
  })

  it('merges reactions by page message IDs and enforces scroll load thresholds', () => {
    const merged = mergePageReactions(
      [
        { id: 'r1', message_id: 'msg-01', user_id: 'u1', emoji: '👍' },
        { id: 'r2', message_id: 'msg-02', user_id: 'u1', emoji: '❤️' },
      ],
      [{ id: 'r3', message_id: 'msg-01', user_id: 'u2', emoji: '😂' }],
      ['msg-01']
    )
    expect(merged.map((r) => r.id)).toEqual(['r2', 'r3'])

    expect(
      shouldLoadOlderMessages({
        scrollTop: CHAT_SCROLL_TOP_THRESHOLD,
        hasMore: true,
        loadingOlder: false,
        initialLoading: false,
        hasPersistedCursor: true,
      })
    ).toBe(true)

    expect(
      shouldLoadOlderMessages({
        scrollTop: CHAT_SCROLL_TOP_THRESHOLD + 1,
        hasMore: true,
        loadingOlder: false,
        initialLoading: false,
        hasPersistedCursor: true,
      })
    ).toBe(false)

    expect(isNearChatBottom({ scrollHeight: 1000, clientHeight: 500, scrollTop: 400 })).toBe(true)
    expect(isNearChatBottom({ scrollHeight: 1000, clientHeight: 500, scrollTop: 100 })).toBe(false)
  })
})

describe('ChatPage pagination and continuous scroll', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(async () => {
    vi.clearAllMocks()
    await changeLanguage('en')

    mockUseAuthStore.mockReturnValue({
      profile: {
        id: 'user-1',
        username: 'Siam',
        avatar_url: null,
      },
    })
    mockUseMessStore.mockReturnValue({
      currentMess: { id: 'mess-1', name: 'Test Mess' },
      members: [],
    })

    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    container.remove()
  })

  async function renderChatPage() {
    await act(async () => {
      root.render(
        <I18nextProvider i18n={i18n}>
          <ChatPage />
        </I18nextProvider>
      )
    })
    await flushReactMicrotasks()
  }

  it('loads only the last 15 messages initially and continuously loads older batches of 15 on scroll up', async () => {
    const dataset = makeDataset(35)
    setupSupabaseMocks(dataset)

    await renderChatPage()

    expect(container.textContent).toContain('Message #35')
    expect(queryCalls[0]?.limitValue).toBe(16)
    expect(container.textContent).toContain('Message #21')
    expect(container.textContent).not.toContain('Message #20')
    expect(container.textContent).toContain('Load older messages')

    const scrollBox = container.querySelector(
      '[data-testid="chat-messages-container"]'
    ) as HTMLDivElement
    const metrics = attachDynamicScrollMetrics(scrollBox, 500, 70)

    // First scroll up into threshold (80 <= 120) -> loads messages 6..20 (15 messages, +1050px)
    metrics.setScrollTop(80)
    await act(async () => {
      scrollBox.dispatchEvent(new Event('scroll', { bubbles: true }))
    })
    await flushReactMicrotasks()

    expect(queryCalls[1]?.ltValue).toBe('2026-12-01T10:21:00.000Z')
    expect(queryCalls[1]?.limitValue).toBe(16)
    expect(container.textContent).toContain('Message #06')
    expect(container.textContent).not.toContain('Message #05')
    // Scroll position preserved: 80 + (30 * 70 - 15 * 70) = 1130
    expect(metrics.getScrollTop()).toBe(1130)
    expect(container.textContent).toContain('Load older messages')

    // Second scroll up into threshold (40 <= 120) -> loads remaining messages 1..5 (+350px)
    metrics.setScrollTop(40)
    await act(async () => {
      scrollBox.dispatchEvent(new Event('scroll', { bubbles: true }))
    })
    await flushReactMicrotasks()

    expect(queryCalls[2]?.ltValue).toBe('2026-12-01T10:06:00.000Z')
    expect(container.textContent).toContain('Message #01')
    expect(container.textContent).toContain('Beginning of conversation')
    expect(container.textContent).not.toContain('Load older messages')
    // Preserved again: 40 + (35 * 70 - 30 * 70) = 390
    expect(metrics.getScrollTop()).toBe(390)
  })

  it('loads older messages on upward wheel gesture even when container does not yet overflow', async () => {
    const dataset = makeDataset(20)
    setupSupabaseMocks(dataset)

    await renderChatPage()

    const scrollBox = container.querySelector(
      '[data-testid="chat-messages-container"]'
    ) as HTMLDivElement
    // Tall viewport: 15 messages (1050px) fit inside clientHeight (1200px), so scrollTop is stuck at 0
    attachDynamicScrollMetrics(scrollBox, 1200, 70)

    await act(async () => {
      scrollBox.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true }))
    })
    await flushReactMicrotasks()

    expect(container.textContent).toContain('Message #01')
    expect(container.textContent).toContain('Beginning of conversation')
  })

  it('does not yank scroll position when a realtime message arrives while user is scrolled up reading older history', async () => {
    const dataset = makeDataset(25)
    setupSupabaseMocks(dataset)

    await renderChatPage()

    const scrollBox = container.querySelector(
      '[data-testid="chat-messages-container"]'
    ) as HTMLDivElement
    const metrics = attachDynamicScrollMetrics(scrollBox, 500, 70)
    metrics.setScrollTop(150)

    await act(async () => {
      scrollBox.dispatchEvent(new Event('scroll', { bubbles: true }))
    })
    metrics.scrollToSpy.mockClear()

    await act(async () => {
      realtimeHandlers['chat_messages']?.({
        new: makeMessage(26, { text: 'New live message' }),
      })
    })

    expect(container.textContent).toContain('New live message')
    expect(metrics.scrollToSpy).not.toHaveBeenCalled()
    expect(metrics.getScrollTop()).toBe(150)
  })

  it('shows a loading skeleton initially instead of flashing empty state, then shows empty state when no messages exist', async () => {
    let resolveFetch: ((val: { data: ChatMessage[]; error: null }) => void) | null = null
    queryCalls = []
    realtimeHandlers = {}
    const channelObj = {
      on: vi.fn().mockReturnThis(),
      subscribe: vi.fn().mockReturnThis(),
    }
    mockChannel.mockReturnValue(channelObj)
    mockRemoveChannel.mockResolvedValue('ok')

    mockFrom.mockImplementation(() => {
      const chain: Record<string, unknown> = {
        select: vi.fn(() => chain),
        eq: vi.fn(() => chain),
        order: vi.fn(() => chain),
        limit: vi.fn(() => chain),
        then: (resolve: (val: { data: ChatMessage[]; error: null }) => unknown) =>
          new Promise<{ data: ChatMessage[]; error: null }>((res) => {
            resolveFetch = res
          }).then(resolve),
      }
      return chain
    })

    await act(async () => {
      root.render(
        <I18nextProvider i18n={i18n}>
          <ChatPage />
        </I18nextProvider>
      )
    })
    await flushReactMicrotasks()

    expect(container.querySelector('[data-testid="chat-loading-skeleton"]')).not.toBeNull()
    expect(container.textContent).not.toContain('No messages yet')
    expect(resolveFetch).toBeTypeOf('function')

    await act(async () => {
      resolveFetch?.({ data: [], error: null })
    })
    await flushReactMicrotasks()

    expect(container.textContent).toContain('No messages yet')
  })

  it('ignores stale initial-load responses after switching messes', async () => {
    let resolveFirstMess: ((val: { data: ChatMessage[]; error: null }) => void) | null = null
    const mess2Messages = makeDataset(3, 'mess-2').map((m) => ({ ...m, text: `Mess2 ${m.text}` }))

    let currentMessState = { id: 'mess-1', name: 'Mess 1' }
    mockUseMessStore.mockImplementation(() => ({
      currentMess: currentMessState,
      members: [],
    }))

    const channelObj = {
      on: vi.fn().mockReturnThis(),
      subscribe: vi.fn().mockReturnThis(),
    }
    mockChannel.mockReturnValue(channelObj)
    mockRemoveChannel.mockResolvedValue('ok')

    mockFrom.mockImplementation((table: string) => {
      if (table === 'chat_messages') {
        let eqMess = ''
        const chain: Record<string, unknown> = {
          select: vi.fn(() => chain),
          eq: vi.fn((_col: string, val: string) => {
            eqMess = val
            return chain
          }),
          order: vi.fn(() => chain),
          limit: vi.fn(() => chain),
          then: (resolve: (val: { data: ChatMessage[]; error: null }) => unknown) => {
            if (eqMess === 'mess-1') {
              return new Promise<{ data: ChatMessage[]; error: null }>((res) => {
                resolveFirstMess = res
              }).then(resolve)
            }
            return Promise.resolve({ data: [...mess2Messages].reverse(), error: null }).then(
              resolve
            )
          },
        }
        return chain
      }
      return {
        select: vi.fn().mockReturnThis(),
        in: vi.fn().mockReturnThis(),
        then: (resolve: (val: { data: unknown[]; error: null }) => unknown) =>
          Promise.resolve({ data: [], error: null }).then(resolve),
      }
    })

    await act(async () => {
      root.render(
        <I18nextProvider i18n={i18n}>
          <ChatPage />
        </I18nextProvider>
      )
    })
    await flushReactMicrotasks()

    // Switch to mess-2 while mess-1 request is still pending
    currentMessState = { id: 'mess-2', name: 'Mess 2' }
    await act(async () => {
      root.render(
        <I18nextProvider i18n={i18n}>
          <ChatPage />
        </I18nextProvider>
      )
    })
    await flushReactMicrotasks()

    expect(container.textContent).toContain('Mess2 Message #03')

    // Now stale mess-1 response resolves -> must NOT overwrite mess-2 messages
    await act(async () => {
      resolveFirstMess?.({ data: [makeMessage(1, { text: 'Stale Mess1 Msg' })], error: null })
    })
    await flushReactMicrotasks()

    expect(container.textContent).toContain('Mess2 Message #03')
    expect(container.textContent).not.toContain('Stale Mess1 Msg')
  })

  it('renders NexMessAI system bubbles and supports @ai tag insertion', async () => {
    expect(detectRoommateAiMention('@ai who has bazaar duty?')).toBe(true)
    expect(detectRoommateAiMention('hello roommates')).toBe(false)

    const aiReply = makeMessage(16, {
      id: 'msg-ai-1',
      sender_id: null,
      message_type: 'system',
      text: '**Siam** is on bazaar duty tomorrow.',
      profiles: undefined,
    })
    expect(isAiChatMessage(aiReply)).toBe(true)

    setupSupabaseMocks([makeMessage(1), aiReply])

    await act(async () => {
      root.render(
        <I18nextProvider i18n={i18n}>
          <ChatPage />
        </I18nextProvider>
      )
    })
    await flushReactMicrotasks()

    expect(container.textContent).toContain('NexMessAI')
    expect(container.textContent).toContain('Siam is on bazaar duty tomorrow.')

    const tagBtn = container.querySelector('[data-testid="chat-tag-ai-btn"]') as HTMLButtonElement | null
    const inputEl = container.querySelector('#chat-input') as HTMLInputElement | null
    expect(tagBtn).not.toBeNull()
    expect(inputEl).not.toBeNull()

    await act(async () => {
      tagBtn?.click()
    })
    expect(inputEl?.value).toBe('@ai ')
  })
})
