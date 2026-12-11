import { supabase } from './supabase'
import type { ProposedAiAction } from './aiAssistant'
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

export async function executeProposedAiAction(
  action: ProposedAiAction,
  ctx: ExecuteAiActionContext
): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  if (action.status === 'blocked') {
    return { ok: false, error: action.blockReason || 'This action cannot be applied.' }
  }

  if (action.type === 'toggle_meal') {
    const p = action.payload
    if (!p.isOverride && p.targetUserId !== ctx.currentUserId) {
      return { ok: false, error: 'Only Mess Managers can edit another member’s meals.' }
    }

    if (p.isOverride) {
      if (!ctx.isManager) {
        return { ok: false, error: 'Only Mess Managers can override meal cut-offs.' }
      }
      const { data: existing } = await supabase
        .from('meals')
        .select('lunch, dinner, guest_lunch, guest_dinner')
        .eq('user_id', p.targetUserId)
        .eq('mess_id', ctx.messId)
        .eq('date', p.date)
        .maybeSingle()

      const { error } = await supabase.rpc('manager_upsert_meal', {
        p_user_id: p.targetUserId,
        p_mess_id: ctx.messId,
        p_date: p.date,
        p_lunch: p.lunch ?? existing?.lunch ?? false,
        p_dinner: p.dinner ?? existing?.dinner ?? false,
        p_guest_lunch: p.guest_lunch ?? existing?.guest_lunch ?? 0,
        p_guest_dinner: p.guest_dinner ?? existing?.guest_dinner ?? 0,
      })

      if (error) return { ok: false, error: error.message }
      return { ok: true, message: `Updated ${p.targetUsername}’s meal for ${p.date}.` }
    }

    // Standard member self-update with cut-off check
    if (p.date < dhakaToday()) {
      return { ok: false, error: 'Past date meals can only be modified by a manager.' }
    }

    if (
      (p.lunch !== undefined || p.guest_lunch !== undefined) &&
      isMealCutoffPassed(p.date, 'lunch')
    ) {
      return { ok: false, error: 'Lunch cut-off (10:00 AM Asia/Dhaka) has passed.' }
    }

    if (
      (p.dinner !== undefined || p.guest_dinner !== undefined) &&
      isMealCutoffPassed(p.date, 'dinner')
    ) {
      return { ok: false, error: 'Dinner cut-off (4:00 PM Asia/Dhaka) has passed.' }
    }

    const patch: Record<string, unknown> = {
      user_id: p.targetUserId,
      mess_id: ctx.messId,
      date: p.date,
    }
    if (p.lunch !== undefined) patch.lunch = p.lunch
    if (p.dinner !== undefined) patch.dinner = p.dinner
    if (p.guest_lunch !== undefined) patch.guest_lunch = p.guest_lunch
    if (p.guest_dinner !== undefined) patch.guest_dinner = p.guest_dinner

    const { error } = await supabase
      .from('meals')
      .upsert(patch, { onConflict: 'user_id,mess_id,date' })

    if (error) return { ok: false, error: error.message }
    return { ok: true, message: `Meal updated for ${p.date}.` }
  }

  if (action.type === 'add_expense') {
    const p = action.payload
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
      date: p.date || dhakaToday(),
      receipt_url: null,
    })

    if (error) return { ok: false, error: error.message }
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

    await supabase
      .from('notices')
      .update({ is_active: false })
      .eq('mess_id', ctx.messId)
      .eq('is_active', true)

    const { data: createdNotice, error } = await supabase
      .from('notices')
      .insert({
        mess_id: ctx.messId,
        message: noticeText,
        created_by: ctx.currentUserId,
      })
      .select('id')
      .single()

    if (error) return { ok: false, error: error.message }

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
    if (!p.user_id) {
      return { ok: false, error: 'Could not resolve target member.' }
    }

    await supabase
      .from('market_schedules')
      .delete()
      .eq('mess_id', ctx.messId)
      .eq('assigned_date', p.assigned_date)

    const { error } = await supabase.from('market_schedules').upsert(
      {
        mess_id: ctx.messId,
        user_id: p.user_id,
        assigned_date: p.assigned_date,
      },
      { onConflict: 'mess_id,user_id,assigned_date' }
    )

    if (error) return { ok: false, error: error.message }
    return {
      ok: true,
      message: `Assigned ${p.username} for bazaar duty on ${p.assigned_date}.`,
    }
  }

  return { ok: false, error: 'Unsupported action type.' }
}
