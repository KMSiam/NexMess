import { describe, expect, it, vi, beforeEach } from 'vitest'
import { executeProposedAiAction, type ExecuteAiActionContext } from '../executeAiAction'
import { sendPushToUser } from '../push'

const { rpcMock, upsertMock, deleteMock, invokeMock, fromMock } = vi.hoisted(() => ({
  rpcMock: vi.fn(async () => ({ error: null })),
  upsertMock: vi.fn(async () => ({ error: null })),
  deleteMock: vi.fn(() => ({
    in: () => ({
      eq: async () => ({ error: null }),
    }),
  })),
  invokeMock: vi.fn(async () => ({ data: { sent: 1 }, error: null })),
  fromMock: vi.fn(),
}))

vi.mock('../supabase', () => ({
  supabase: {
    rpc: rpcMock,
    from: fromMock,
    functions: {
      invoke: invokeMock,
    },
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
    invokeMock.mockReset()
    invokeMock.mockImplementation(async () => ({ data: { sent: 1 }, error: null }))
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

  it('aborts manager toggle_meal override if fetching existing meal fails and sanitizes error', async () => {
    fromMock.mockImplementation(() => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: null,
                error: {
                  code: '42P01',
                  message: 'relation "public.meals" does not exist',
                },
              }),
            }),
          }),
        }),
      }),
    }))

    const res = await executeProposedAiAction(
      {
        id: 'act-5',
        type: 'toggle_meal',
        status: 'ready',
        label: 'Manager Meal Override',
        summary: 'Siam · 2024-01-01',
        payload: {
          targetUserId: 'u-1',
          targetUsername: 'Siam',
          isOverride: true,
          date: '2024-01-01',
          lunch: true,
        },
      },
      baseCtx
    )

    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.error).not.toContain('public.meals')
      expect(res.error).toBe('The requested service resource is temporarily unavailable.')
    }
    expect(rpcMock).not.toHaveBeenCalled()
  })

  it('inserts new notice first and deactivates older notices excluding new id, checking errors', async () => {
    const callOrder: string[] = []
    let capturedNeq: [string, unknown] | null = null

    fromMock.mockImplementation(() => ({
      insert: () => ({
        select: () => ({
          single: async () => {
            callOrder.push('insert')
            return { data: { id: 'notice-new-1' }, error: null }
          },
        }),
      }),
      update: () => ({
        eq: () => ({
          eq: () => ({
            neq: async (col: string, val: unknown) => {
              callOrder.push('deactivate')
              capturedNeq = [col, val]
              return { error: null }
            },
          }),
        }),
      }),
    }))

    const okRes = await executeProposedAiAction(
      {
        id: 'act-6',
        type: 'post_notice',
        status: 'ready',
        label: 'Post Notice Board Alert',
        summary: 'Pay rent by 5th',
        payload: { message: 'Pay rent by 5th' },
      },
      baseCtx
    )

    expect(okRes).toEqual({ ok: true, message: 'Notice posted to the Notice Board.' })
    expect(callOrder).toEqual(['insert', 'deactivate'])
    expect(capturedNeq).toEqual(['id', 'notice-new-1'])

    // If insert fails, older notices must NOT be deactivated and raw RLS error is sanitized
    const updateSpy = vi.fn()
    fromMock.mockImplementation(() => ({
      insert: () => ({
        select: () => ({
          single: async () => ({
            data: null,
            error: {
              code: '42501',
              message: 'new row violates row-level security policy for table "notices"',
            },
          }),
        }),
      }),
      update: updateSpy,
    }))

    const failInsertRes = await executeProposedAiAction(
      {
        id: 'act-7',
        type: 'post_notice',
        status: 'ready',
        label: 'Post Notice Board Alert',
        summary: 'Test',
        payload: { message: 'Test' },
      },
      baseCtx
    )

    expect(failInsertRes).toEqual({
      ok: false,
      error: 'You do not have permission to perform this action.',
    })
    expect(updateSpy).not.toHaveBeenCalled()

    // If deactivate fails after insert, return sanitized error
    fromMock.mockImplementation(() => ({
      insert: () => ({
        select: () => ({
          single: async () => ({ data: { id: 'notice-new-2' }, error: null }),
        }),
      }),
      update: () => ({
        eq: () => ({
          eq: () => ({
            neq: async () => ({
              error: { message: 'violates row-level security policy on notices' },
            }),
          }),
        }),
      }),
    }))

    const failDeactivateRes = await executeProposedAiAction(
      {
        id: 'act-8',
        type: 'post_notice',
        status: 'ready',
        label: 'Post Notice Board Alert',
        summary: 'Test 2',
        payload: { message: 'Test 2' },
      },
      baseCtx
    )
    expect(failDeactivateRes).toEqual({
      ok: false,
      error: 'You do not have permission to perform this action.',
    })
  })

  it('sanitizes edge function errors thrown from sendPushToUser', async () => {
    invokeMock.mockResolvedValueOnce({
      data: null,
      error: {
        message: 'Edge Function returned a non-2xx status code',
        context: {
          text: async () =>
            JSON.stringify({
              error: 'SELECT * FROM push_subscriptions failed on postgres host db.supabase.co',
            }),
        },
      },
    } as never)

    await expect(sendPushToUser('u-2', 'Test', 'Body')).rejects.toThrow(
      'Failed to send push notification.'
    )
  })
})
