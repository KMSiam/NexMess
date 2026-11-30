-- =====================================================================
-- NexMess v2.20.0 — Live Market Price Search Cache (Exa / Tavily)
-- Stores short-lived local market search summaries by normalized
-- (location, date, query bucket) so repeated chats & daily reports
-- reuse today's live web prices at zero extra search credit cost.
-- Accessed exclusively by Edge Functions via service_role.
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.market_price_cache (
  cache_key   text        PRIMARY KEY,
  location    text        NOT NULL,
  query       text        NOT NULL,
  provider    text        NOT NULL,
  summary     text        NOT NULL,
  expires_at  timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS market_price_cache_expires_at_idx
  ON public.market_price_cache (expires_at);

ALTER TABLE public.market_price_cache ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.market_price_cache FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.market_price_cache TO service_role;
