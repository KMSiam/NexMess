-- 1. Add deleted_at column to public.profiles
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP WITH TIME ZONE NULL;

-- 2. Drop the foreign key from profiles to auth.users if it exists so deleting auth.users doesn't delete the profile
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_id_fkey;

-- 3. Configure pg_cron scheduler job to run daily at midnight
-- This job will:
--   a) Select users past the 30-day grace period whose auth.users record still exists
--   b) Scrub personal data from profiles with a unique placeholder username so
--      profiles_username_key never collides and historical records remain intact
--   c) Remove any lingering pending mess join requests
--   d) Permanently delete the user from auth.users
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'purge-deleted-users') THEN
    PERFORM cron.unschedule('purge-deleted-users');
  END IF;
END
$$;

SELECT cron.schedule(
  'purge-deleted-users',
  '0 0 * * *',
  $$
  WITH deleted_candidates AS (
    SELECT p.id
    FROM public.profiles p
    WHERE p.deleted_at IS NOT NULL
      AND p.deleted_at < NOW() - INTERVAL '30 days'
      AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p.id)
  ),
  scrubbed_profiles AS (
    UPDATE public.profiles p
    SET
      username = 'Deleted User (' || left(p.id::text, 8) || ')',
      avatar_url = NULL,
      contact_no = NULL,
      verification_doc_type = NULL,
      verification_doc_no = NULL,
      verification_doc_url = NULL,
      emergency_contact_no = NULL,
      is_verified = false
    WHERE p.id IN (SELECT id FROM deleted_candidates)
    RETURNING p.id
  ),
  cleaned_pending_requests AS (
    DELETE FROM public.mess_members
    WHERE user_id IN (SELECT id FROM deleted_candidates)
      AND status = 'pending'
  )
  DELETE FROM auth.users
  WHERE id IN (SELECT id FROM deleted_candidates);
  $$
);
