import { describe, expect, it, vi, beforeEach } from 'vitest'
import { executeProposedAiAction, type ExecuteAiActionContext } from '../executeAiAction'

const { rpcMock, upsertMock, deleteMock, fromMock } = vi.hoisted(() => ({
  rpcMock: vi.fn(async () => ({ error: null })),
  upsertMock: vi.fn(async () => ({ error: null })),
  deleteMock: vi.fn(() => ({
    in: () => ({
      eq: async () => ({ error: null }),
    }),
  })),
  fromMock: vi.fn(),
}))

vi.mock('../supabase', () => ({
  supabase: {
    rpc: rpcMock,
    from: fromMock,
  },
}))

vi.mock('../notifications', () => ({
  createNotifications: vi.fn(async () => {}),
}))

const baseCtx: ExecuteAiActionContext = {
  messId: '11111111-1111-1111-1111-111111111111',
  messName: 'GreenLeaf Mess',
  currentUserId: 'u-1',
  currentUsername: 'Siam',
  isManager: true,
  approvedMemberIds: ['u-1', 'u-2'],
}

describe('executeProposedAiAction security & cutoff guards', () => {
  beforeEach(() => {
    rpcMock.mockClear()
    upsertMock.mockClear()
    fromMock.mockReset()
    fromMock.mockImplementation(() => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
            then: undefined,
          }),
        }),
      }),
      upsert: upsertMock,
      delete: deleteMock,
    }))
  })

  it('rejects impossible calendar dates before hitting Supabase', async () => {
    const res = await executeProposedAiAction(
      {
        id: 'act-1',
        type: 'toggle_meal',
        status: 'ready',
        label: 'Update Meal Plan',
        summary: 'Siam · 2026-02-31',
        payload: {
          targetUserId: 'u-1',
          targetUsername: 'Siam',
          isOverride: false,
          date: '2026-02-31',
          lunch: true,
        },
      },
      baseCtx
    )
    expect(res).toEqual({ ok: false, error: 'Invalid calendar date.' })
    expect(rpcMock).not.toHaveBeenCalled()
    expect(fromMock).not.toHaveBeenCalled()
  })

  it('automatically routes manager confirmations on past/locked dates through manager_upsert_meal', async () => {
    const res = await executeProposedAiAction(
      {
        id: 'act-2',
        type: 'toggle_meal',
        status: 'ready',
        label: 'Update Meal Plan',
        summary: 'Siam · 2024-01-01 · Dinner: ON',
        payload: {
          targetUserId: 'u-1',
          targetUsername: 'Siam',
          isOverride: false,
          date: '2024-01-01',
          dinner: true,
        },
      },
      baseCtx
    )
    expect(res.ok).toBe(true)
    expect(rpcMock).toHaveBeenCalledWith(
      'manager_upsert_meal',
      expect.objectContaining({
        p_user_id: 'u-1',
        p_date: '2024-01-01',
        p_dinner: true,
      })
    )
  })

  it('blocks non-managers from updating past/locked dates even if confirmed late', async () => {
    const res = await executeProposedAiAction(
      {
        id: 'act-3',
        type: 'toggle_meal',
        status: 'ready',
        label: 'Update Meal Plan',
        summary: 'Rafi · 2024-01-01',
        payload: {
          targetUserId: 'u-2',
          targetUsername: 'Rafi',
          isOverride: false,
          date: '2024-01-01',
          lunch: false,
        },
      },
      { ...baseCtx, currentUserId: 'u-2', currentUsername: 'Rafi', isManager: false }
    )
    expect(res.ok).toBe(false)
    expect(rpcMock).not.toHaveBeenCalled()
    expect(upsertMock).not.toHaveBeenCalled()
  })

  it('avoids deleting or rewriting market_schedules when target user is already solely assigned', async () => {
    fromMock.mockImplementation(() => ({
      select: () => ({
        eq: () => ({
          eq: async () => ({ data: [{ id: 'sched-1', user_id: 'u-2' }], error: null }),
        }),
      }),
      upsert: upsertMock,
      delete: deleteMock,
    }))

    const res = await executeProposedAiAction(
      {
        id: 'act-4',
        type: 'assign_bazaar',
        status: 'ready',
        label: 'Assign Bazaar Duty',
        summary: 'Rafi · 2099-12-12',
        payload: {
          user_id: 'u-2',
          username: 'Rafi',
          assigned_date: '2099-12-12',
        },
      },
      baseCtx
    )
    expect(res.ok).toBe(true)
    expect(upsertMock).not.toHaveBeenCalled()
    expect(deleteMock).not.toHaveBeenCalled()
  })
})
