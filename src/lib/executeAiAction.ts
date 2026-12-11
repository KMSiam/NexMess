import { supabase } from './supabase'
import type { ProposedAiAction } from './aiAssistant'
import { sanitizeAppError } from './errorHandler'
import { createNotifications } from './notifications'
import { dhakaToday, isMealCutoffPassed } from './utils'
import { expenseSchema, validateForm } from './validation/schemas'

export interface ExecuteAiActionContext {
  messId: string
  messName: string
  currentUserId: string
  currentUsername: string
  isManager: boolean
  approvedMemberIds: string[]
}

function isValidCalendarDate(dateStr?: string | null): dateStr is string {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false
  const [y, m, d] = dateStr.split('-').map(Number)
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false
  const dt = new Date(Date.UTC(y, m - 1, d))
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() + 1 === m &&
    dt.getUTCDate() === d
  )
}

function normalizeGuestCount(n: number | undefined): number | undefined {
  if (n === undefined) return undefined
  const rounded = Math.trunc(Number(n))
  if (!Number.isFinite(rounded)) return 0
  return Math.max(0, Math.min(20, rounded))
}

export async function executeProposedAiAction(
  action: ProposedAiAction,
  ctx: ExecuteAiActionContext
): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  if (action.status === 'blocked') {
    return { ok: false, error: action.blockReason || 'This action cannot be applied.' }
  }

  if (action.type === 'toggle_meal') {
    const p = action.payload
    if (!isValidCalendarDate(p.date)) {
      return { ok: false, error: 'Invalid calendar date.' }
    }
    if (!p.targetUserId) {
      return { ok: false, error: 'Could not resolve target member.' }
    }
    if (p.targetUserId !== ctx.currentUserId && !ctx.approvedMemberIds.includes(p.targetUserId)) {
      return { ok: false, error: 'Target user is not an approved member of this mess.' }
    }

    const guestLunch = normalizeGuestCount(p.guest_lunch)
    const guestDinner = normalizeGuestCount(p.guest_dinner)
    const touchesLunchCutoff =
      (p.lunch !== undefined || guestLunch !== undefined) && isMealCutoffPassed(p.date, 'lunch')
    const touchesDinnerCutoff =
      (p.dinner !== undefined || guestDinner !== undefined) && isMealCutoffPassed(p.date, 'dinner')
    const cutoffOrPast = p.date < dhakaToday() || touchesLunchCutoff || touchesDinnerCutoff
    const requiresManagerOverride =
      p.isOverride || p.targetUserId !== ctx.currentUserId || cutoffOrPast

    if (requiresManagerOverride) {
      if (!ctx.isManager) {
        if (p.targetUserId !== ctx.currentUserId) {
          return { ok: false, error: 'Only Mess Managers can edit another member’s meals.' }
        }
        if (p.date < dhakaToday()) {
          return { ok: false, error: 'Past date meals can only be modified by a manager.' }
        }
        if (touchesLunchCutoff) {
          return { ok: false, error: 'Lunch cut-off (10:00 AM Asia/Dhaka) has passed.' }
        }
        if (touchesDinnerCutoff) {
          return { ok: false, error: 'Dinner cut-off (4:00 PM Asia/Dhaka) has passed.' }
        }
        return { ok: false, error: 'Only Mess Managers can override meal cut-offs.' }
      }
      const { data: existing, error: fetchErr } = await supabase
        .from('meals')
        .select('lunch, dinner, guest_lunch, guest_dinner')
        .eq('user_id', p.targetUserId)
        .eq('mess_id', ctx.messId)
        .eq('date', p.date)
        .maybeSingle()

      if (fetchErr) {
        return { ok: false, error: sanitizeAppError(fetchErr, 'Failed to load existing meal record.') }
      }

      const { error } = await supabase.rpc('manager_upsert_meal', {
        p_user_id: p.targetUserId,
        p_mess_id: ctx.messId,
        p_date: p.date,
        p_lunch: p.lunch ?? existing?.lunch ?? false,
        p_dinner: p.dinner ?? existing?.dinner ?? false,
        p_guest_lunch: guestLunch ?? existing?.guest_lunch ?? 0,
        p_guest_dinner: guestDinner ?? existing?.guest_dinner ?? 0,
      })

      if (error) return { ok: false, error: sanitizeAppError(error, 'Failed to update meal.') }
      return { ok: true, message: `Updated ${p.targetUsername}’s meal for ${p.date}.` }
    }

    const patch: Record<string, unknown> = {
      user_id: p.targetUserId,
      mess_id: ctx.messId,
      date: p.date,
    }
    if (p.lunch !== undefined) patch.lunch = p.lunch
    if (p.dinner !== undefined) patch.dinner = p.dinner
    if (guestLunch !== undefined) patch.guest_lunch = guestLunch
    if (guestDinner !== undefined) patch.guest_dinner = guestDinner

    const { error } = await supabase
      .from('meals')
      .upsert(patch, { onConflict: 'user_id,mess_id,date' })

    if (error) return { ok: false, error: sanitizeAppError(error, 'Failed to update meal.') }
    return { ok: true, message: `Meal updated for ${p.date}.` }
  }

  if (action.type === 'add_expense') {
    const p = action.payload
    if (p.date && !isValidCalendarDate(p.date)) {
      return { ok: false, error: 'Invalid calendar date.' }
    }
    const validation = validateForm(expenseSchema, {
      amount: Number(p.amount),
      category: p.category,
      description: p.description ? p.description.trim() : null,
    })

    if (!validation.success) {
      return { ok: false, error: validation.error }
    }

    const { error } = await supabase.from('expenses').insert({
      mess_id: ctx.messId,
      amount: validation.data.amount,
      description: validation.data.description || null,
      category: validation.data.category,
      expense_type: validation.data.category === 'bazaar' ? 'bazaar' : 'other',
      created_by: ctx.currentUserId,
      date: p.date && isValidCalendarDate(p.date) ? p.date : dhakaToday(),
      receipt_url: null,
    })

    if (error) return { ok: false, error: sanitizeAppError(error, 'Failed to log expense.') }
    return { ok: true, message: `Logged expense of ৳${validation.data.amount}.` }
  }

  if (action.type === 'post_notice') {
    if (!ctx.isManager) {
      return { ok: false, error: 'Only Mess Managers can post notices.' }
    }

    const noticeText = action.payload.message.trim()
    if (!noticeText) {
      return { ok: false, error: 'Notice message cannot be empty.' }
    }
    if (noticeText.length > 500) {
      return { ok: false, error: 'Notice cannot exceed 500 characters.' }
    }

    const { data: createdNotice, error } = await supabase
      .from('notices')
      .insert({
        mess_id: ctx.messId,
        message: noticeText,
        created_by: ctx.currentUserId,
      })
      .select('id')
      .single()

    if (error || !createdNotice?.id) {
      return { ok: false, error: sanitizeAppError(error, 'Failed to post notice.') }
    }

    const { error: deactivateErr } = await supabase
      .from('notices')
      .update({ is_active: false })
      .eq('mess_id', ctx.messId)
      .eq('is_active', true)
      .neq('id', createdNotice.id)

    if (deactivateErr) {
      return {
        ok: false,
        error: sanitizeAppError(
          deactivateErr,
          'Notice posted, but failed to deactivate previous notices.'
        ),
      }
    }

    const recipientIds = ctx.approvedMemberIds.filter((uid) => uid !== ctx.currentUserId)
    if (recipientIds.length > 0 && createdNotice?.id) {
      void createNotifications(
        recipientIds.map((uid) => ({
          user_id: uid,
          mess_id: ctx.messId,
          type: 'notice_posted',
          title: `📢 ${ctx.messName}`,
          body: noticeText,
          url: '/dashboard',
          metadata: {
            mess_name: ctx.messName,
            notice_id: createdNotice.id,
          },
        }))
      )
    }

    return { ok: true, message: 'Notice posted to the Notice Board.' }
  }

  if (action.type === 'assign_bazaar') {
    if (!ctx.isManager) {
      return { ok: false, error: 'Only Mess Managers can assign bazaar duty.' }
    }
    const p = action.payload
    if (!p.user_id || !ctx.approvedMemberIds.includes(p.user_id)) {
      return { ok: false, error: 'Target user is not an approved member of this mess.' }
    }
    if (!isValidCalendarDate(p.assigned_date)) {
      return { ok: false, error: 'Invalid calendar date.' }
    }
    if (p.assigned_date < dhakaToday()) {
      return { ok: false, error: 'Cannot assign bazaar duty to a past date.' }
    }

    const { data: existingRows, error: fetchErr } = await supabase
      .from('market_schedules')
      .select('id, user_id')
      .eq('mess_id', ctx.messId)
      .eq('assigned_date', p.assigned_date)

    if (fetchErr) {
      return { ok: false, error: sanitizeAppError(fetchErr, 'Failed to check existing bazaar schedule.') }
    }

    const rows = existingRows ?? []
    if (rows.length === 1 && rows[0].user_id === p.user_id) {
      return {
        ok: true,
        message: `${p.username} is already assigned for bazaar duty on ${p.assigned_date}.`,
      }
    }

    // Insert/upsert the new assignment first so an insert failure never wipes an existing schedule
    if (!rows.some((r) => r.user_id === p.user_id)) {
      const { error: upsertErr } = await supabase.from('market_schedules').upsert(
        {
          mess_id: ctx.messId,
          user_id: p.user_id,
          assigned_date: p.assigned_date,
        },
        { onConflict: 'mess_id,user_id,assigned_date' }
      )
      if (upsertErr) {
        return { ok: false, error: sanitizeAppError(upsertErr, 'Failed to assign bazaar duty.') }
      }
    }

    const displacedIds = rows.filter((r) => r.user_id !== p.user_id).map((r) => r.id)
    if (displacedIds.length > 0) {
      const { error: delErr } = await supabase
        .from('market_schedules')
        .delete()
        .in('id', displacedIds)
        .eq('mess_id', ctx.messId)
      if (delErr) {
        return {
          ok: false,
          error: sanitizeAppError(delErr, 'Failed to replace previous bazaar assignment.'),
        }
      }
    }

    return {
      ok: true,
      message: `Assigned ${p.username} for bazaar duty on ${p.assigned_date}.`,
    }
  }

  return { ok: false, error: 'Unsupported action type.' }
}
