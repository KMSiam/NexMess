-- ==============================================================================
-- NexMess: Atomic & Optimized Member Leave / Removal Handling
-- ==============================================================================
-- Fixes:
-- 1. Atomic leave_or_remove_member() RPC with row-level locking to prevent race
--    conditions (e.g. concurrent last-manager leave).
-- 2. Transfers messes.manager_id to a remaining approved manager when the
--    original creator leaves or is removed, closing the stale-creator RLS leak.
-- 3. Demotes role to 'member' when leaving/removed.
-- 4. Cleans up future meals (Asia/Dhaka) and upcoming bazaar duties so cook
--    summaries, meal totals, and morning reminders stay accurate.
-- 5. Inserts 'member_left' / 'member_removed' notifications inside the
--    SECURITY DEFINER transaction (fixes RLS catch-22 where self-leave failed
--    to notify managers after status became 'left').
-- 6. Hardens meals UPDATE RLS policy to require active mess membership.
-- 7. Aligns joined_at / left_at date casts in calculate_member_balance() and
--    archive_monthly_report() with Asia/Dhaka timezone.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.leave_or_remove_member(
  p_mess_id uuid,
  p_target_user_id uuid DEFAULT auth.uid()
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_caller            uuid := auth.uid();
  v_target            uuid := COALESCE(p_target_user_id, auth.uid());
  v_is_self           boolean;
  v_mess              RECORD;
  v_caller_row        RECORD;
  v_target_row        RECORD;
  v_other_managers    int := 0;
  v_next_manager_id   uuid := NULL;
  v_today_dhaka       date := (now() AT TIME ZONE 'Asia/Dhaka')::date;
  v_dhaka_hour        int  := EXTRACT(HOUR FROM (now() AT TIME ZONE 'Asia/Dhaka'))::int;
  v_cleared_meals     int := 0;
  v_cleared_schedules int := 0;
  v_target_name       text;
  v_mgr_rec           RECORD;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Authentication required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  v_is_self := (v_target = v_caller);

  -- Lock the mess row and all membership rows for this mess to prevent concurrent
  -- last-manager leave or stale state races.
  SELECT id, name, manager_id
  INTO v_mess
  FROM public.messes
  WHERE id = p_mess_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Mess not found'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  PERFORM 1
  FROM public.mess_members
  WHERE mess_id = p_mess_id
  FOR UPDATE;

  IF NOT v_is_self THEN
    SELECT role, status
    INTO v_caller_row
    FROM public.mess_members
    WHERE mess_id = p_mess_id AND user_id = v_caller;

    IF NOT FOUND OR v_caller_row.status <> 'approved' OR v_caller_row.role <> 'manager' THEN
      RAISE EXCEPTION 'Only approved managers can remove members'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;

  SELECT role, status
  INTO v_target_row
  FROM public.mess_members
  WHERE mess_id = p_mess_id AND user_id = v_target;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User is not a member of this mess'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF v_target_row.status = 'left' THEN
    RAISE EXCEPTION '%',
      CASE WHEN v_is_self THEN 'You have already left this mess.'
           ELSE 'This member has already left the mess.' END
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF v_target_row.status <> 'approved' THEN
    RAISE EXCEPTION 'User is not an active member of this mess'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF v_target_row.role = 'manager' THEN
    SELECT COUNT(*)::int
    INTO v_other_managers
    FROM public.mess_members
    WHERE mess_id = p_mess_id
      AND status = 'approved'
      AND role = 'manager'
      AND user_id <> v_target;

    IF v_other_managers = 0 THEN
      RAISE EXCEPTION '%',
        CASE WHEN v_is_self THEN 'You are the only manager. Make someone else manager or delete the mess to leave.'
             ELSE 'This member is the only manager. Make someone else manager or delete the mess to remove them.' END
        USING ERRCODE = 'invalid_parameter_value';
    END IF;
  END IF;

  SELECT user_id
  INTO v_next_manager_id
  FROM public.mess_members
  WHERE mess_id = p_mess_id
    AND status = 'approved'
    AND role = 'manager'
    AND user_id <> v_target
  ORDER BY joined_at ASC
  LIMIT 1;

  -- Mark as left and demote role first so downstream triggers (e.g. notify_bazaar_removed)
  -- recognize the user is no longer an active member.
  UPDATE public.mess_members
  SET status = 'left',
      role = 'member',
      left_at = now()
  WHERE mess_id = p_mess_id
    AND user_id = v_target;

  -- Transfer messes.manager_id if the departing member was the recorded owner/creator
  IF v_mess.manager_id = v_target AND v_next_manager_id IS NOT NULL THEN
    UPDATE public.messes
    SET manager_id = v_next_manager_id
    WHERE id = p_mess_id;
  END IF;

  -- Clean up future meals (keep past meals & today's already-locked meals for accurate billing)
  PERFORM set_config('app.bypass_meal_cutoff', 'on', true);

  DELETE FROM public.meals
  WHERE mess_id = p_mess_id
    AND user_id = v_target
    AND date > v_today_dhaka;
  GET DIAGNOSTICS v_cleared_meals = ROW_COUNT;

  IF v_dhaka_hour < 10 THEN
    DELETE FROM public.meals
    WHERE mess_id = p_mess_id
      AND user_id = v_target
      AND date = v_today_dhaka;
  ELSIF v_dhaka_hour < 16 THEN
    UPDATE public.meals
    SET dinner = false,
        guest_dinner = 0
    WHERE mess_id = p_mess_id
      AND user_id = v_target
      AND date = v_today_dhaka
      AND (dinner = true OR COALESCE(guest_dinner, 0) > 0);

    DELETE FROM public.meals
    WHERE mess_id = p_mess_id
      AND user_id = v_target
      AND date = v_today_dhaka
      AND NOT COALESCE(lunch, false)
      AND NOT COALESCE(dinner, false)
      AND COALESCE(guest_lunch, 0) = 0
      AND COALESCE(guest_dinner, 0) = 0;
  END IF;

  -- Clean up today's & future bazaar duties
  DELETE FROM public.market_schedules
  WHERE mess_id = p_mess_id
    AND user_id = v_target
    AND assigned_date >= v_today_dhaka;
  GET DIAGNOSTICS v_cleared_schedules = ROW_COUNT;

  -- Dispatch notifications directly (avoids post-leave RLS failure)
  SELECT username INTO v_target_name FROM public.profiles WHERE id = v_target;

  IF v_is_self THEN
    FOR v_mgr_rec IN
      SELECT user_id
      FROM public.mess_members
      WHERE mess_id = p_mess_id
        AND status = 'approved'
        AND role = 'manager'
    LOOP
      INSERT INTO public.notifications (user_id, mess_id, type, title, body, url, metadata)
      VALUES (
        v_mgr_rec.user_id,
        p_mess_id,
        'member_left',
        'Member Left Mess',
        COALESCE(v_target_name, 'A member') || ' left ' || COALESCE(v_mess.name, 'your mess') || '.',
        '/settings?tab=members',
        jsonb_build_object(
          'mess_name', COALESCE(v_mess.name, 'your mess'),
          'user_id', v_target,
          'cleared_schedules', v_cleared_schedules
        )
      );
    END LOOP;
  ELSE
    INSERT INTO public.notifications (user_id, mess_id, type, title, body, url, metadata)
    VALUES (
      v_target,
      p_mess_id,
      'member_removed',
      'Removed from mess',
      'You have been removed from ' || COALESCE(v_mess.name, 'the mess') || ' by the manager.',
      '/dashboard',
      jsonb_build_object('mess_name', COALESCE(v_mess.name, 'the mess'))
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'cleared_future_meals', v_cleared_meals,
    'cleared_schedules', v_cleared_schedules,
    'new_manager_id', CASE WHEN v_mess.manager_id = v_target THEN v_next_manager_id ELSE v_mess.manager_id END
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.leave_or_remove_member(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.leave_or_remove_member(uuid, uuid) TO authenticated, service_role;

-- Backfill any messes whose manager_id points to a departed/inactive member
UPDATE public.messes m
SET manager_id = sub.next_mgr_id
FROM (
  SELECT DISTINCT ON (mm.mess_id) mm.mess_id, mm.user_id AS next_mgr_id
  FROM public.mess_members mm
  WHERE mm.status = 'approved' AND mm.role = 'manager'
  ORDER BY mm.mess_id, mm.joined_at ASC
) sub
WHERE m.id = sub.mess_id
  AND (
    m.manager_id IS NULL
    OR NOT EXISTS (
      SELECT 1 FROM public.mess_members cur
      WHERE cur.mess_id = m.id
        AND cur.user_id = m.manager_id
        AND cur.status = 'approved'
    )
  );

-- Harden meals UPDATE RLS policy so departed members cannot modify existing meal rows
DROP POLICY IF EXISTS "Users can update own meals" ON public.meals;
CREATE POLICY "Users can update own meals"
  ON public.meals
  FOR UPDATE
  TO authenticated
  USING ((auth.uid() = user_id) AND public.is_mess_member(auth.uid(), mess_id))
  WITH CHECK ((auth.uid() = user_id) AND public.is_mess_member(auth.uid(), mess_id));

-- Align calculate_member_balance & archive_monthly_report month boundaries to Asia/Dhaka
CREATE OR REPLACE FUNCTION public.calculate_member_balance(p_user_id uuid, p_mess_id uuid, p_month text)
 RETURNS TABLE(personal_meals numeric, total_mess_meals numeric, total_mess_bazaar numeric, meal_rate numeric, individual_cost numeric, total_deposits numeric, balance numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_month_start date;
  v_month_end   date;
  v_personal_meals NUMERIC;
  v_total_mess_meals NUMERIC;
  v_total_mess_bazaar NUMERIC;
  v_meal_rate NUMERIC;
  v_individual_cost NUMERIC;
  v_total_deposits NUMERIC;
  v_total_fixed NUMERIC;
  v_member_count INT;
  v_per_person_fixed NUMERIC;
  v_balance NUMERIC;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    IF NOT public.is_mess_member(auth.uid(), p_mess_id) THEN
      RAISE EXCEPTION 'Access denied: not an approved member of this mess'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSIF session_user NOT IN ('postgres', 'supabase_admin')
    AND COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_month !~ '^\d{4}-\d{2}$' THEN
    RAISE EXCEPTION 'Invalid month format (expected YYYY-MM): %', p_month
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  v_month_start := to_date(p_month, 'YYYY-MM');
  v_month_end   := to_date(p_month || '-01', 'YYYY-MM-DD') + INTERVAL '1 month' - INTERVAL '1 day';

  SELECT COALESCE(SUM(
    (CASE WHEN lunch THEN 1 ELSE 0 END) +
    (CASE WHEN dinner THEN 1 ELSE 0 END) +
    COALESCE(guest_lunch, 0) +
    COALESCE(guest_dinner, 0)
  ), 0)
  INTO v_personal_meals
  FROM public.meals
  WHERE user_id = p_user_id
    AND mess_id = p_mess_id
    AND date BETWEEN v_month_start AND v_month_end;

  SELECT COALESCE(SUM(
    (CASE WHEN lunch THEN 1 ELSE 0 END) +
    (CASE WHEN dinner THEN 1 ELSE 0 END) +
    COALESCE(guest_lunch, 0) +
    COALESCE(guest_dinner, 0)
  ), 0)
  INTO v_total_mess_meals
  FROM public.meals
  WHERE mess_id = p_mess_id
    AND date BETWEEN v_month_start AND v_month_end;

  SELECT COALESCE(SUM(amount), 0)
  INTO v_total_mess_bazaar
  FROM public.expenses
  WHERE mess_id = p_mess_id
    AND (expense_type = 'bazaar' OR expense_type IS NULL)
    AND date BETWEEN v_month_start AND v_month_end;

  IF v_total_mess_meals > 0 THEN
    v_meal_rate := v_total_mess_bazaar / v_total_mess_meals;
  ELSE
    v_meal_rate := 0;
  END IF;

  v_individual_cost := v_personal_meals * v_meal_rate;

  SELECT COALESCE(SUM(amount), 0)
  INTO v_total_deposits
  FROM public.deposits
  WHERE user_id = p_user_id
    AND mess_id = p_mess_id
    AND verified = true
    AND date BETWEEN v_month_start AND v_month_end;

  SELECT COALESCE(SUM(amount), 0)
  INTO v_total_fixed
  FROM public.fixed_costs
  WHERE mess_id = p_mess_id
    AND month = p_month;

  SELECT COUNT(DISTINCT user_id)::INT
  INTO v_member_count
  FROM (
    SELECT mm.user_id
    FROM public.mess_members mm
    WHERE mm.mess_id = p_mess_id
      AND mm.status IN ('approved', 'left')
      AND (mm.joined_at AT TIME ZONE 'Asia/Dhaka')::date <= v_month_end
      AND (mm.left_at IS NULL OR (mm.left_at AT TIME ZONE 'Asia/Dhaka')::date >= v_month_start)
    UNION
    SELECT m.user_id
    FROM public.meals m
    WHERE m.mess_id = p_mess_id
      AND m.date BETWEEN v_month_start AND v_month_end
    UNION
    SELECT d.user_id
    FROM public.deposits d
    WHERE d.mess_id = p_mess_id
      AND d.verified = true
      AND d.date BETWEEN v_month_start AND v_month_end
  ) active_members_in_month;

  IF v_member_count > 0 THEN
    v_per_person_fixed := v_total_fixed / v_member_count;
  ELSE
    v_per_person_fixed := 0;
  END IF;

  v_balance := v_total_deposits - (v_individual_cost + v_per_person_fixed);

  RETURN QUERY SELECT
    ROUND(v_personal_meals::NUMERIC, 2),
    ROUND(v_total_mess_meals::NUMERIC, 2),
    ROUND(v_total_mess_bazaar::NUMERIC, 2),
    ROUND(v_meal_rate::NUMERIC, 2),
    ROUND(v_individual_cost::NUMERIC, 2),
    ROUND(v_total_deposits::NUMERIC, 2),
    ROUND(v_balance::NUMERIC, 2);
END;
$function$;

CREATE OR REPLACE FUNCTION public.archive_monthly_report(p_mess_id uuid, p_month text)
 RETURNS monthly_reports
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_month_start date   := to_date(p_month, 'YYYY-MM');
  v_month_end   date   := to_date(p_month || '-01', 'YYYY-MM-DD') + INTERVAL '1 month' - INTERVAL '1 day';
  v_total_expenses numeric;
  v_total_deposits numeric;
  v_total_fixed    numeric;
  v_total_meals    int;
  v_meal_rate      numeric;
  v_member_count   int;
  v_balances       jsonb := '[]'::jsonb;
  v_fixed          jsonb := '[]'::jsonb;
  v_daily_expenses jsonb := '[]'::jsonb;
  v_daily_meals    jsonb := '[]'::jsonb;
  v_daily_deposits jsonb := '[]'::jsonb;
  v_summary        jsonb;
  v_row            public.monthly_reports%ROWTYPE;
  v_member         RECORD;
  v_bal            json;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    IF NOT public.is_mess_manager(auth.uid(), p_mess_id) THEN
      RAISE EXCEPTION 'Only managers can archive monthly reports'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSIF session_user NOT IN ('postgres', 'supabase_admin')
    AND COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_month !~ '^\d{4}-\d{2}$' THEN
    RAISE EXCEPTION 'Invalid month format (expected YYYY-MM): %', p_month
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT COALESCE(SUM(amount), 0) INTO v_total_expenses
  FROM public.expenses
  WHERE mess_id = p_mess_id AND date BETWEEN v_month_start AND v_month_end;

  SELECT COALESCE(SUM(amount), 0) INTO v_total_deposits
  FROM public.deposits
  WHERE mess_id = p_mess_id AND verified = true
    AND date BETWEEN v_month_start AND v_month_end;

  SELECT COALESCE(SUM(amount), 0) INTO v_total_fixed
  FROM public.fixed_costs
  WHERE mess_id = p_mess_id AND month = p_month;

  SELECT COALESCE(SUM(
    (CASE WHEN lunch  THEN 1 ELSE 0 END) +
    (CASE WHEN dinner THEN 1 ELSE 0 END) +
    COALESCE(guest_lunch, 0) + COALESCE(guest_dinner, 0)
  ), 0) INTO v_total_meals
  FROM public.meals
  WHERE mess_id = p_mess_id AND date BETWEEN v_month_start AND v_month_end;

  v_meal_rate := CASE WHEN v_total_meals > 0
                      THEN v_total_expenses / v_total_meals
                      ELSE 0 END;

  FOR v_member IN
    SELECT DISTINCT ru.user_id, ru.status, COALESCE(p.username, 'Member') AS username
    FROM (
      SELECT mm.user_id, mm.status
      FROM public.mess_members mm
      WHERE mm.mess_id = p_mess_id
        AND mm.status IN ('approved', 'left')
        AND (mm.joined_at AT TIME ZONE 'Asia/Dhaka')::date <= v_month_end
        AND (mm.left_at IS NULL OR (mm.left_at AT TIME ZONE 'Asia/Dhaka')::date >= v_month_start)
      UNION
      SELECT m.user_id, COALESCE(mm.status, 'left') AS status
      FROM public.meals m
      LEFT JOIN public.mess_members mm ON mm.mess_id = m.mess_id AND mm.user_id = m.user_id
      WHERE m.mess_id = p_mess_id AND m.date BETWEEN v_month_start AND v_month_end
      UNION
      SELECT d.user_id, COALESCE(mm.status, 'left') AS status
      FROM public.deposits d
      LEFT JOIN public.mess_members mm ON mm.mess_id = d.mess_id AND mm.user_id = d.user_id
      WHERE d.mess_id = p_mess_id AND d.verified = true AND d.date BETWEEN v_month_start AND v_month_end
    ) ru
    LEFT JOIN public.profiles p ON p.id = ru.user_id
    ORDER BY username ASC
  LOOP
    v_bal := NULL;
    SELECT row_to_json(r) INTO v_bal
    FROM public.calculate_member_balance(v_member.user_id, p_mess_id, p_month) r;

    IF v_bal IS NULL THEN
      v_bal := '{}'::json;
    END IF;

    v_balances := v_balances || jsonb_build_object(
      'user_id',         v_member.user_id,
      'username',        v_member.username,
      'status',          v_member.status,
      'personal_meals',  COALESCE((v_bal->>'personal_meals')::numeric, 0),
      'individual_cost', COALESCE((v_bal->>'individual_cost')::numeric, 0),
      'total_deposits',  COALESCE((v_bal->>'total_deposits')::numeric, 0)
    );
  END LOOP;

  v_member_count := jsonb_array_length(v_balances);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'description', fc.category || COALESCE(' (' || fc.label || ')', ''),
    'amount',      fc.amount
  )), '[]'::jsonb) INTO v_fixed
  FROM public.fixed_costs fc
  WHERE fc.mess_id = p_mess_id AND fc.month = p_month;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'date',        e.date,
    'category',    COALESCE(e.category, ''),
    'description', COALESCE(e.description, ''),
    'amount',      e.amount,
    'logged_by',   COALESCE(p.username, 'Unknown')
  ) ORDER BY e.date ASC), '[]'::jsonb) INTO v_daily_expenses
  FROM public.expenses e
  LEFT JOIN public.profiles p ON p.id = e.created_by
  WHERE e.mess_id = p_mess_id AND e.date BETWEEN v_month_start AND v_month_end;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'date',         m.date,
    'username',     COALESCE(p.username, 'Member'),
    'user_id',      m.user_id,
    'lunch',        m.lunch,
    'dinner',       m.dinner,
    'guest_lunch',  COALESCE(m.guest_lunch, 0),
    'guest_dinner', COALESCE(m.guest_dinner, 0)
  ) ORDER BY m.date ASC), '[]'::jsonb) INTO v_daily_meals
  FROM public.meals m
  LEFT JOIN public.profiles p ON p.id = m.user_id
  WHERE m.mess_id = p_mess_id AND m.date BETWEEN v_month_start AND v_month_end;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'date',      d.date,
    'username',  COALESCE(p.username, 'Member'),
    'amount',    d.amount,
    'note',      COALESCE(d.note, '')
  ) ORDER BY d.date ASC), '[]'::jsonb) INTO v_daily_deposits
  FROM public.deposits d
  LEFT JOIN public.profiles p ON p.id = d.user_id
  WHERE d.mess_id = p_mess_id AND d.verified = true AND d.date BETWEEN v_month_start AND v_month_end;

  v_summary := jsonb_build_object(
    'month',               p_month,
    'totalExpenses',       v_total_expenses,
    'totalDeposits',       v_total_deposits,
    'totalFixed',          v_total_fixed,
    'totalMeals',          v_total_meals,
    'mealRate',            v_meal_rate,
    'financeMembersCount', v_member_count,
    'balances',            v_balances,
    'fixedCosts',          v_fixed,
    'dailyExpenses',       v_daily_expenses,
    'dailyMeals',          v_daily_meals,
    'dailyDeposits',       v_daily_deposits
  );

  INSERT INTO public.monthly_reports (mess_id, month, generated_by, summary)
  VALUES (p_mess_id, p_month, NULL, v_summary)
  ON CONFLICT (mess_id, month) DO UPDATE
    SET summary      = EXCLUDED.summary,
        generated_at = now(),
        generated_by = COALESCE(monthly_reports.generated_by, EXCLUDED.generated_by)
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$function$;
