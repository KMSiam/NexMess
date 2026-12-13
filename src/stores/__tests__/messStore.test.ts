import { describe, it, expect, vi, beforeEach } from 'vitest'

const mockFrom = vi.fn<(table: string) => unknown>()
const mockRpc = vi.fn<(fn: string, params?: unknown) => Promise<{ data: unknown; error?: unknown }>>()

vi.mock('../../lib/supabase', () => ({
  supabase: {
    from: (table: string) => mockFrom(table),
    rpc: (fn: string, params?: unknown) => mockRpc(fn, params),
  },
}))

import { useMessStore } from '../messStore'
import type { Mess, MessMember } from '../../types/database'

function createChain(result: { data?: unknown; error?: unknown }) {
  const chain: Record<string, unknown> = {}
  const methods = ['select', 'eq', 'in', 'order', 'limit']
  for (const m of methods) {
    chain[m] = vi.fn(() => chain)
  }
  chain.maybeSingle = vi.fn(() => Promise.resolve(result))
  chain.single = vi.fn(() => Promise.resolve(result))
  chain.then = (resolve: (val: unknown) => unknown, reject?: (err: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject)
  return chain
}

const makeMess = (id: string, name: string): Mess => ({
  id,
  name,
  unique_code: `CODE-${id}`,
  manager_id: 'u-mgr',
  public_info: {},
  max_members: 20,
  location: 'Dhaka',
  avatar_url: null,
  rules_and_info: null,
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
})

describe('useMessStore leave, removal & rejoin lifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useMessStore.getState().reset()
  })

  it('leaveMess calls leave_or_remove_member RPC and switches to remaining mess', async () => {
    const messA = makeMess('m-a', 'Mess A')
    const messB = makeMess('m-b', 'Mess B')
    useMessStore.setState({
      currentMess: messA,
      messes: [messA, messB],
      members: [{ mess_id: 'm-a', user_id: 'u-1', role: 'member', status: 'approved', joined_at: '2026-01-01' } as MessMember],
    })

    mockRpc.mockResolvedValueOnce({
      data: { ok: true, cleared_future_meals: 2, cleared_schedules: 1, new_manager_id: 'u-mgr' },
      error: null,
    })

    mockFrom.mockImplementation((table: string) => {
      if (table === 'mess_members') {
        return createChain({
          data: [{ mess_id: 'm-b', status: 'approved', role: 'member', messes: messB }],
          error: null,
        })
      }
      return createChain({ data: [], error: null })
    })

    const res = await useMessStore.getState().leaveMess('m-a', 'u-1')

    expect(mockRpc).toHaveBeenCalledWith('leave_or_remove_member', {
      p_mess_id: 'm-a',
      p_target_user_id: 'u-1',
    })
    expect(res.cleared_future_meals).toBe(2)
    expect(res.cleared_schedules).toBe(1)
    expect(useMessStore.getState().currentMess?.id).toBe('m-b')
    expect(useMessStore.getState().messes.map((m) => m.id)).toEqual(['m-b'])
    expect(useMessStore.getState().hasFetchedMesses).toBe(true)
  })

  it('leaveMess clears currentMess and members when user leaves their last mess', async () => {
    const messA = makeMess('m-a', 'Mess A')
    useMessStore.setState({
      currentMess: messA,
      messes: [messA],
      members: [{ mess_id: 'm-a', user_id: 'u-1', role: 'member', status: 'approved', joined_at: '2026-01-01' } as MessMember],
    })

    mockRpc.mockResolvedValueOnce({
      data: { ok: true, cleared_future_meals: 0, cleared_schedules: 0, new_manager_id: 'u-mgr' },
      error: null,
    })
    mockFrom.mockImplementation(() => createChain({ data: [], error: null }))

    await useMessStore.getState().leaveMess('m-a', 'u-1')

    expect(useMessStore.getState().currentMess).toBeNull()
    expect(useMessStore.getState().messes).toEqual([])
    expect(useMessStore.getState().members).toEqual([])
  })

  it('leaveMess throws error and preserves state when sole manager guard fails', async () => {
    const messA = makeMess('m-a', 'Mess A')
    useMessStore.setState({ currentMess: messA, messes: [messA] })

    mockRpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: '22023',
        message: 'You are the only manager. Make someone else manager or delete the mess to leave.',
      },
    })

    await expect(useMessStore.getState().leaveMess('m-a', 'u-mgr')).rejects.toThrow(
      'You are the only manager'
    )
    expect(useMessStore.getState().currentMess?.id).toBe('m-a')
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('leaveMess self-heals via fetchUserMesses when RPC reports already left', async () => {
    const messA = makeMess('m-a', 'Mess A')
    useMessStore.setState({
      currentMess: messA,
      messes: [messA],
      members: [{ mess_id: 'm-a', user_id: 'u-1', role: 'member', status: 'approved', joined_at: '2026-01-01' } as MessMember],
    })

    mockRpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: '22023',
        message: 'You have already left this mess.',
      },
    })
    mockFrom.mockImplementation(() => createChain({ data: [], error: null }))

    await expect(useMessStore.getState().leaveMess('m-a', 'u-1')).rejects.toThrow(
      'You have already left this mess.'
    )
    expect(mockFrom).toHaveBeenCalledWith('mess_members')
    expect(useMessStore.getState().currentMess).toBeNull()
    expect(useMessStore.getState().messes).toEqual([])
    expect(useMessStore.getState().members).toEqual([])
  })

  it('removeMember self-heals via fetchMembers when target already left', async () => {
    const messA = makeMess('m-a', 'Mess A')
    useMessStore.setState({
      currentMess: messA,
      messes: [messA],
      members: [
        { mess_id: 'm-a', user_id: 'u-mgr', role: 'manager', status: 'approved', joined_at: '2026-01-01' } as MessMember,
        { mess_id: 'm-a', user_id: 'u-2', role: 'member', status: 'approved', joined_at: '2026-01-02' } as MessMember,
      ],
    })

    mockRpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: '22023',
        message: 'This member has already left the mess.',
      },
    })

    const updatedMembers = [
      { mess_id: 'm-a', user_id: 'u-mgr', role: 'manager', status: 'approved', joined_at: '2026-01-01' },
      { mess_id: 'm-a', user_id: 'u-2', role: 'member', status: 'left', joined_at: '2026-01-02', left_at: '2026-12-13' },
    ]
    mockFrom.mockImplementation(() => createChain({ data: updatedMembers, error: null }))

    await expect(useMessStore.getState().removeMember('m-a', 'u-2', 'u-mgr')).rejects.toThrow(
      'This member has already left the mess.'
    )
    expect(mockFrom).toHaveBeenCalledWith('mess_members')
    expect(useMessStore.getState().members[1].status).toBe('left')
  })

  it('removeMember self-heals via fetchMembers and fetchUserMesses on insufficient_privilege (42501)', async () => {
    const messA = makeMess('m-a', 'Mess A')
    useMessStore.setState({ currentMess: messA, messes: [messA] })

    mockRpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: '42501',
        message: 'Only approved managers can remove members',
      },
    })
    mockFrom.mockImplementation(() => createChain({ data: [], error: null }))

    await expect(useMessStore.getState().removeMember('m-a', 'u-2', 'u-actor')).rejects.toThrow(
      'You do not have permission to perform this action.'
    )
    expect(mockFrom).toHaveBeenCalledTimes(2)
    expect(useMessStore.getState().currentMess).toBeNull()
  })

  it('removeMember refreshes mess members when removing another member', async () => {
    const messA = makeMess('m-a', 'Mess A')
    useMessStore.setState({ currentMess: messA, messes: [messA] })

    mockRpc.mockResolvedValueOnce({
      data: { ok: true, cleared_future_meals: 1, cleared_schedules: 1, new_manager_id: 'u-mgr' },
      error: null,
    })

    const updatedMembers = [
      { mess_id: 'm-a', user_id: 'u-mgr', role: 'manager', status: 'approved', joined_at: '2026-01-01' },
      { mess_id: 'm-a', user_id: 'u-2', role: 'member', status: 'left', joined_at: '2026-01-02', left_at: '2026-12-13' },
    ]
    mockFrom.mockImplementation(() => createChain({ data: updatedMembers, error: null }))

    const res = await useMessStore.getState().removeMember('m-a', 'u-2', 'u-mgr')

    expect(mockRpc).toHaveBeenCalledWith('leave_or_remove_member', {
      p_mess_id: 'm-a',
      p_target_user_id: 'u-2',
    })
    expect(res.cleared_schedules).toBe(1)
    expect(useMessStore.getState().members).toHaveLength(2)
    expect(useMessStore.getState().members[1].status).toBe('left')
  })

  it('joinMess resets joined_at and left_at when rejoining after leaving', async () => {
    const upsertSpy = vi.fn(() => Promise.resolve({ error: null }))

    mockRpc.mockResolvedValueOnce({
      data: {
        id: 'm-a',
        name: 'Mess A',
        location: 'Dhaka',
        avatar_url: null,
        is_active: true,
        max_members: 20,
        is_full: false,
      },
      error: null,
    })

    let selectCount = 0
    mockFrom.mockImplementation(() => ({
      select: () => ({
        eq: () => ({
          eq: () => {
            selectCount += 1
            if (selectCount === 1) {
              // allPending query
              return Promise.resolve({ data: [], error: null })
            }
            // existing membership query -> previously left
            return {
              maybeSingle: () => Promise.resolve({ data: { status: 'left' }, error: null }),
            }
          },
          in: () => Promise.resolve({ data: [], error: null }),
        }),
      }),
      upsert: upsertSpy,
    }))

    const result = await useMessStore.getState().joinMess('CODEA', 'u-1')

    expect(result).toEqual({ success: true })
    expect(upsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        mess_id: 'm-a',
        user_id: 'u-1',
        status: 'pending',
        role: 'member',
        left_at: null,
        joined_at: expect.any(String),
      })
    )
  })
})
