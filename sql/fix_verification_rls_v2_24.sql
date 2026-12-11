-- =====================================================================
-- Security Fix (v2.24): Block stale managers of left members from
-- viewing private verification documents in storage.objects.
--
-- Previously, the SELECT policy on bucket_id = 'verifications' joined
-- owner_membership on mess_id without filtering owner_membership.status,
-- allowing managers of a user's former mess (where status = 'left')
-- to retain read/sign access to that user's verification documents.
-- =====================================================================

DROP POLICY IF EXISTS "Only owner and managers can view verification docs" ON storage.objects;
CREATE POLICY "Only owner and managers can view verification docs"
ON storage.objects FOR SELECT
TO authenticated
USING (
  bucket_id = 'verifications'
  AND (
    -- Rule A: User is the owner of the document
    auth.uid()::text = (storage.foldername(name))[1]
    OR
    -- Rule B: User is an approved manager of a mess where the owner is currently approved or pending
    EXISTS (
      SELECT 1 FROM public.mess_members owner_membership
      JOIN public.mess_members caller_membership
        ON caller_membership.mess_id = owner_membership.mess_id
      WHERE owner_membership.user_id = (storage.foldername(name))[1]::uuid
        AND owner_membership.status IN ('approved', 'pending')
        AND caller_membership.user_id = auth.uid()
        AND caller_membership.role = 'manager'
        AND caller_membership.status = 'approved'
    )
  )
);
