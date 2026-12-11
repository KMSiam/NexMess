-- =====================================================================
-- Dual Shared Mess & Personal AI Chat Scopes on market_chat_messages (v2.24.0)
-- =====================================================================

ALTER TABLE public.market_chat_messages
  ADD COLUMN IF NOT EXISTS visibility text NOT NULL DEFAULT 'shared';

ALTER TABLE public.market_chat_messages
  ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'market_chat_messages_visibility_check'
      AND conrelid = 'public.market_chat_messages'::regclass
  ) THEN
    ALTER TABLE public.market_chat_messages
      ADD CONSTRAINT market_chat_messages_visibility_check
      CHECK (visibility IN ('shared', 'personal'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'market_chat_messages_scope_consistency'
      AND conrelid = 'public.market_chat_messages'::regclass
  ) THEN
    ALTER TABLE public.market_chat_messages
      ADD CONSTRAINT market_chat_messages_scope_consistency
      CHECK (
        (visibility = 'shared' AND owner_id IS NULL)
        OR (visibility = 'personal' AND owner_id IS NOT NULL)
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'market_chat_messages_daily_update_shared_check'
      AND conrelid = 'public.market_chat_messages'::regclass
  ) THEN
    ALTER TABLE public.market_chat_messages
      ADD CONSTRAINT market_chat_messages_daily_update_shared_check
      CHECK (NOT (visibility = 'personal' AND is_daily_update = true));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS market_chat_messages_scope_idx
  ON public.market_chat_messages (mess_id, visibility, owner_id, created_at DESC);

-- SELECT: approved members read shared messages + only their own personal messages
DROP POLICY IF EXISTS "Members can view mess chat messages" ON public.market_chat_messages;
CREATE POLICY "Members can view mess chat messages"
ON public.market_chat_messages FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.mess_members
    WHERE mess_id = market_chat_messages.mess_id
      AND user_id = auth.uid()
      AND status = 'approved'
  )
  AND (
    visibility = 'shared'
    OR (visibility = 'personal' AND owner_id = auth.uid())
  )
);

-- INSERT: approved members can only post non-AI messages as themselves in valid scope
DROP POLICY IF EXISTS "Members can insert mess chat messages" ON public.market_chat_messages;
CREATE POLICY "Members can insert mess chat messages"
ON public.market_chat_messages FOR INSERT
TO authenticated
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.mess_members
    WHERE mess_id = market_chat_messages.mess_id
      AND user_id = auth.uid()
      AND status = 'approved'
  )
  AND sender_id = auth.uid()
  AND is_ai = false
  AND is_daily_update = false
  AND (
    (visibility = 'shared' AND owner_id IS NULL)
    OR (visibility = 'personal' AND owner_id = auth.uid())
  )
);

-- DELETE: approved members can clear only their own personal AI thread
DROP POLICY IF EXISTS "Members can delete own personal AI messages" ON public.market_chat_messages;
CREATE POLICY "Members can delete own personal AI messages"
ON public.market_chat_messages FOR DELETE
TO authenticated
USING (
  visibility = 'personal'
  AND owner_id = auth.uid()
  AND EXISTS (
    SELECT 1 FROM public.mess_members
    WHERE mess_id = market_chat_messages.mess_id
      AND user_id = auth.uid()
      AND status = 'approved'
  )
);

-- Prune newest 20 rows independently per shared mess thread OR per member personal thread
CREATE OR REPLACE FUNCTION public.clean_old_market_messages()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.visibility = 'personal' THEN
    DELETE FROM public.market_chat_messages
    WHERE id IN (
      SELECT id
      FROM public.market_chat_messages
      WHERE mess_id = NEW.mess_id
        AND visibility = 'personal'
        AND owner_id = NEW.owner_id
      ORDER BY created_at DESC, id DESC
      OFFSET 20
    );
  ELSE
    DELETE FROM public.market_chat_messages
    WHERE id IN (
      SELECT id
      FROM public.market_chat_messages
      WHERE mess_id = NEW.mess_id
        AND visibility = 'shared'
      ORDER BY created_at DESC, id DESC
      OFFSET 20
    );
  END IF;
  RETURN NEW;
END;
$$;
