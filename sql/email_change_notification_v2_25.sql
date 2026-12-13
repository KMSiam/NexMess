-- =====================================================================
-- NexMess v2.25.0 Email Change Manager Notification
-- =====================================================================

ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check CHECK (
  type = ANY (ARRAY[
    'bazaar_reminder',
    'bazaar_removed',
    'market_reminder',
    'join_request',
    'join_approved',
    'join_rejected',
    'expense_added',
    'expense_updated',
    'expense_deleted',
    'deposit_recorded',
    'deposit_verified',
    'deposit_deleted',
    'fixed_cost_added',
    'fixed_cost_paid',
    'notice_posted',
    'meal_updated',
    'meal_reminder',
    'monthly_report',
    'balance_due',
    'role_transfer',
    'role_changed',
    'profile_verified',
    'member_removed',
    'member_left',
    'email_changed',
    'system'
  ]::text[])
);

CREATE OR REPLACE FUNCTION public.notify_managers_on_email_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_username  TEXT;
  v_mess      RECORD;
  v_mgr       RECORD;
  v_providers TEXT[];
BEGIN
  IF OLD.email IS NOT NULL AND NEW.email IS DISTINCT FROM OLD.email THEN
    -- Unlink stale external OAuth identities tied to the old email and sync providers
    DELETE FROM auth.identities
    WHERE user_id = NEW.id
      AND provider <> 'email'
      AND LOWER(COALESCE(identity_data->>'email', '')) <> LOWER(NEW.email);

    SELECT COALESCE(
      NULLIF(array_agg(DISTINCT i.provider ORDER BY i.provider), '{}'::text[]),
      ARRAY['email']::text[]
    )
    INTO v_providers
    FROM auth.identities i
    WHERE i.user_id = NEW.id;

    UPDATE auth.users
    SET raw_app_meta_data = jsonb_set(
      jsonb_set(
        COALESCE(raw_app_meta_data, '{}'::jsonb),
        '{providers}',
        to_jsonb(v_providers),
        true
      ),
      '{provider}',
      to_jsonb(CASE WHEN 'email' = ANY(v_providers) THEN 'email'::text ELSE v_providers[1] END),
      true
    )
    WHERE id = NEW.id;

    -- Revoke older sessions while keeping the active confirmation session
    DELETE FROM auth.sessions
    WHERE user_id = NEW.id
      AND updated_at < now() - INTERVAL '1 minute';

    SELECT username INTO v_username
    FROM public.profiles
    WHERE id = NEW.id;

    FOR v_mess IN
      SELECT mm.mess_id, m.name AS mess_name
      FROM public.mess_members mm
      JOIN public.messes m ON m.id = mm.mess_id
      WHERE mm.user_id = NEW.id
        AND mm.status = 'approved'
    LOOP
      FOR v_mgr IN
        SELECT mm_mgr.user_id
        FROM public.mess_members mm_mgr
        WHERE mm_mgr.mess_id = v_mess.mess_id
          AND mm_mgr.status = 'approved'
          AND mm_mgr.role = 'manager'
          AND mm_mgr.user_id <> NEW.id
      LOOP
        INSERT INTO public.notifications (user_id, mess_id, type, title, body, url, metadata)
        VALUES (
          v_mgr.user_id,
          v_mess.mess_id,
          'email_changed',
          'Email Address Updated',
          COALESCE(NULLIF(v_username, ''), 'A member') || ' updated their login email address in ' || COALESCE(NULLIF(v_mess.mess_name, ''), 'your mess') || '.',
          '/settings?tab=members',
          jsonb_build_object(
            'mess_name', COALESCE(NULLIF(v_mess.mess_name, ''), 'your mess'),
            'user_id', NEW.id
          )
        );
      END LOOP;
    END LOOP;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.notify_managers_on_email_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_email_changed ON auth.users;
CREATE TRIGGER on_auth_user_email_changed
AFTER UPDATE OF email ON auth.users
FOR EACH ROW
EXECUTE FUNCTION public.notify_managers_on_email_change();

CREATE OR REPLACE FUNCTION public.has_user_password()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM auth.users
    WHERE id = auth.uid()
      AND COALESCE(encrypted_password, '') <> ''
  );
$$;

REVOKE ALL ON FUNCTION public.has_user_password() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_user_password() TO authenticated;
