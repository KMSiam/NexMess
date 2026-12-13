import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { supabase } from '../lib/supabase'
import { sanitizeAppError } from '../lib/errorHandler'
import { Mess, MessMember } from '../types/database'

let membersRequestSeq = 0
let messesRequestSeq = 0

function isStaleMembershipError(error: { message?: string; code?: string }): boolean {
  if (error.code === '42501') return true
  const msg = (error.message || '').toLowerCase()
  return (
    msg.includes('already left') ||
    msg.includes('not an active member') ||
    msg.includes('not a member') ||
    msg.includes('mess not found') ||
    msg.includes('only approved managers') ||
    msg.includes('insufficient_privilege') ||
    msg.includes('permission')
  )
}

export interface LeaveOrRemoveResult {
  ok: boolean
  cleared_future_meals: number
  cleared_schedules: number
  new_manager_id: string | null
}

export interface MessInvitePreview {
  id: string
  name: string
  location: string | null
  avatar_url: string | null
  is_active: boolean
  max_members: number
  is_full: boolean
}

interface MessState {
  currentMess: Mess | null
  messes: Mess[]
  pendingRequests: { mess_id: string; messes: Mess }[]
  members: MessMember[]
  loading: boolean
  hasFetchedMesses: boolean

  fetchUserMesses: (userId: string) => Promise<void>
  setCurrentMess: (mess: Mess) => void
  fetchMembers: (messId: string) => Promise<void>
  createMess: (name: string, userId: string, location?: string | null) => Promise<Mess | null>
  updateMess: (messId: string, updates: Partial<Mess>) => Promise<void>
  findMessByCode: (code: string) => Promise<MessInvitePreview | null>
  joinMess: (code: string, userId: string) => Promise<{ success: boolean; error?: string }>
  cancelJoinRequest: (messId: string, userId: string) => Promise<void>
  leaveMess: (messId: string, userId: string) => Promise<LeaveOrRemoveResult>
  removeMember: (messId: string, targetUserId: string, actorUserId: string) => Promise<LeaveOrRemoveResult>
  reset: () => void
}

export const useMessStore = create<MessState>()(
  persist(
    (set, get) => ({
      currentMess: null,
      messes: [],
      pendingRequests: [],
      members: [],
      loading: false,
      hasFetchedMesses: false,

      fetchUserMesses: async (userId: string) => {
        const reqId = ++messesRequestSeq
        set({ loading: true })
        try {
          const { data: memberships, error } = await supabase
            .from('mess_members')
            .select('mess_id, status, role, messes(*)')
            .eq('user_id', userId)
            .in('status', ['approved', 'pending'])

          if (reqId !== messesRequestSeq) return

          if (error) {
            console.error('[messStore] fetchUserMesses failed:', sanitizeAppError(error, 'Failed to load messes'))
            return
          }

          if (memberships) {
            const approved = memberships.filter((m: any) => m.status === 'approved')
            const pending = memberships.filter((m: any) => m.status === 'pending')

            const messes = approved.map((m: any) => m.messes).filter(Boolean) as Mess[]
            const pendingRequests = pending
              .map((m: any) => ({ mess_id: m.mess_id, messes: m.messes }))
              .filter((m) => m.messes)

            set({ messes, pendingRequests })

            const current = get().currentMess
            if (current) {
              const stillMember = messes.find((m) => m.id === current.id)
              if (stillMember) {
                set({ currentMess: stillMember })
                void get().fetchMembers(stillMember.id)
              } else if (messes.length > 0) {
                get().setCurrentMess(messes[0])
              } else {
                membersRequestSeq += 1
                set({ currentMess: null, members: [] })
              }
            } else if (messes.length > 0) {
              get().setCurrentMess(messes[0])
            }
          }
        } finally {
          if (reqId === messesRequestSeq) {
            set({ loading: false, hasFetchedMesses: true })
          }
        }
      },

      setCurrentMess: (mess) => {
        membersRequestSeq += 1
        set({ currentMess: mess, members: [] })
        void get().fetchMembers(mess.id)
      },

      fetchMembers: async (messId) => {
        const reqId = ++membersRequestSeq
        const { data, error } = await supabase
          .from('mess_members')
          .select('*, profiles(*)')
          .eq('mess_id', messId)
          .order('joined_at', { ascending: true })

        if (error) {
          console.error('[messStore] fetchMembers failed:', sanitizeAppError(error, 'Failed to load members'))
          return
        }
        if (reqId !== membersRequestSeq || get().currentMess?.id !== messId) return
        if (data) {
          set({ members: data as MessMember[] })
        }
      },

      createMess: async (name, userId, location) => {
        const cleanLocation = location?.trim() || null
        const { data: mess, error } = await supabase
          .from('messes')
          .insert({ name, manager_id: userId, location: cleanLocation })
          .select()
          .single()

        if (error) {
          throw new Error(sanitizeAppError(error, 'Failed to create mess'))
        }
        if (!mess) return null

        const { error: memberError } = await supabase.from('mess_members').insert({
          mess_id: mess.id,
          user_id: userId,
          status: 'approved',
          role: 'manager',
        })

        if (memberError) {
          const { error: rollbackError } = await supabase.from('messes').delete().eq('id', mess.id)
          if (rollbackError) {
            console.error('[messStore] Failed to rollback orphaned mess:', sanitizeAppError(rollbackError))
          }
          throw new Error(sanitizeAppError(memberError, 'Failed to create mess'))
        }

        membersRequestSeq += 1
        set({ currentMess: mess as Mess, members: [] })
        await get().fetchUserMesses(userId)
        await get().fetchMembers(mess.id)
        return mess as Mess
      },

      updateMess: async (messId, updates) => {
        const { data, error } = await supabase
          .from('messes')
          .update(updates)
          .eq('id', messId)
          .select()
          .single()

        if (error) throw new Error(sanitizeAppError(error, 'Failed to update mess'))
        if (data) {
          set((state) => ({
            currentMess: state.currentMess?.id === messId ? (data as Mess) : state.currentMess,
            messes: state.messes.map((m) => (m.id === messId ? (data as Mess) : m)),
          }))
        }
      },

      findMessByCode: async (code) => {
        const cleanCode = code.toUpperCase().trim()
        if (!cleanCode) return null

        const { data, error } = await supabase.rpc('find_mess_by_code', { p_code: cleanCode })
        if (error || !data) return null

        const row = Array.isArray(data) ? data[0] : data
        return (row as MessInvitePreview) || null
      },

      joinMess: async (code, userId) => {
        const mess = await get().findMessByCode(code)

        if (!mess) return { success: false, error: 'Mess not found. Check the code and try again.' }
        if (mess.is_full) {
          return { success: false, error: 'This mess has reached its maximum member capacity.' }
        }

        const { data: allPending, error: pendingError } = await supabase
          .from('mess_members')
          .select('status')
          .eq('user_id', userId)
          .eq('status', 'pending')

        if (pendingError) {
          return { success: false, error: sanitizeAppError(pendingError, 'Failed to check join requests.') }
        }

        if (allPending && allPending.length > 0) {
          return {
            success: false,
            error: 'You already have a pending request. Please cancel it first.',
          }
        }

        const { data: existing, error: existingError } = await supabase
          .from('mess_members')
          .select('status')
          .eq('mess_id', mess.id)
          .eq('user_id', userId)
          .maybeSingle()

        if (existingError) {
          return { success: false, error: sanitizeAppError(existingError, 'Failed to check membership.') }
        }

        if (existing && existing.status === 'approved') {
          return { success: false, error: 'You are already a member.' }
        }
        if (existing && existing.status === 'pending') {
          return { success: false, error: 'You already have a pending request for this mess.' }
        }

        const { error } = await supabase.from('mess_members').upsert({
          mess_id: mess.id,
          user_id: userId,
          status: 'pending',
          role: 'member',
          joined_at: new Date().toISOString(),
          left_at: null,
        })

        if (error) return { success: false, error: sanitizeAppError(error, 'Failed to join. Try again.') }

        await get().fetchUserMesses(userId)
        return { success: true }
      },

      cancelJoinRequest: async (messId, userId) => {
        const { error } = await supabase
          .from('mess_members')
          .delete()
          .eq('mess_id', messId)
          .eq('user_id', userId)
          .eq('status', 'pending')
        if (error) {
          throw new Error(sanitizeAppError(error, 'Failed to cancel join request'))
        }
        await get().fetchUserMesses(userId)
      },

      leaveMess: async (messId, userId) => {
        const { data, error } = await supabase.rpc('leave_or_remove_member', {
          p_mess_id: messId,
          p_target_user_id: userId,
        })
        if (error) {
          if (isStaleMembershipError(error)) {
            await get().fetchUserMesses(userId)
          }
          throw new Error(sanitizeAppError(error, 'Failed to leave mess'))
        }
        await get().fetchUserMesses(userId)
        return (data as LeaveOrRemoveResult) ?? {
          ok: true,
          cleared_future_meals: 0,
          cleared_schedules: 0,
          new_manager_id: null,
        }
      },

      removeMember: async (messId, targetUserId, actorUserId) => {
        const { data, error } = await supabase.rpc('leave_or_remove_member', {
          p_mess_id: messId,
          p_target_user_id: targetUserId,
        })
        if (error) {
          if (isStaleMembershipError(error)) {
            if (targetUserId === actorUserId) {
              await get().fetchUserMesses(actorUserId)
            } else {
              await get().fetchMembers(messId)
              if (
                error.code === '42501' ||
                (error.message || '').toLowerCase().includes('only approved managers')
              ) {
                await get().fetchUserMesses(actorUserId)
              }
            }
          }
          throw new Error(sanitizeAppError(error, 'Failed to remove member'))
        }
        if (targetUserId === actorUserId) {
          await get().fetchUserMesses(actorUserId)
        } else {
          await get().fetchMembers(messId)
        }
        return (data as LeaveOrRemoveResult) ?? {
          ok: true,
          cleared_future_meals: 0,
          cleared_schedules: 0,
          new_manager_id: null,
        }
      },

      reset: () => {
        messesRequestSeq += 1
        membersRequestSeq += 1
        set({
          currentMess: null,
          messes: [],
          pendingRequests: [],
          members: [],
          loading: false,
          hasFetchedMesses: false,
        })
      },
    }),
    {
      name: 'nexmess-store',
      partialize: (state) => ({ currentMess: state.currentMess }),
    }
  )
)
