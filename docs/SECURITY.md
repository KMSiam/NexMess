# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in NexMess, please report it responsibly:

1. **Email**: Open a private issue or contact the maintainer directly
2. **Do NOT** open a public issue for security vulnerabilities
3. You should receive a response within **48 hours**

## Scope

The following are in scope:

- Authentication and authorization bypasses
- Row-Level Security (RLS) policy violations
- Data exposure via API endpoints
- Cross-site scripting (XSS) in user inputs
- Supabase Edge Function vulnerabilities

## Security Measures

NexMess implements the following security practices:

- **Supabase Row-Level Security (RLS)** on all database tables and storage buckets, including [`sql/fix_verification_rls_v2_24.sql`](../sql/fix_verification_rls_v2_24.sql) (which restricts `storage.objects` `verifications` `SELECT` access so managers of a former mess (`status = 'left'`) cannot view or sign a departed member's private identity documents) and [`sql/optimize_member_leave_v2_24.sql`](../sql/optimize_member_leave_v2_24.sql) (which locks `meals` `UPDATE` access to active members via `is_mess_member(auth.uid(), mess_id)`)
- **Atomic member lifecycle & 30-day purge anonymization** — [`leave_or_remove_member()`](../sql/optimize_member_leave_v2_24.sql) runs under `FOR UPDATE` row locking on `messes` and `mess_members` to prevent concurrent last-manager races, transfers `messes.manager_id` to a remaining approved manager, demotes departed roles to `'member'`, clears future meals and upcoming bazaar duties, surfaces sole-manager guidance via `invalid_parameter_value` (`22023`), and dispatches departure notifications inside the `SECURITY DEFINER` transaction. [`AppLayout.tsx`](../src/components/layout/AppLayout.tsx) and [`messStore.ts`](../src/stores/messStore.ts) re-sync memberships on `online`/`visibilitychange` and self-heal stale-membership errors. [`sql/soft_delete_account.sql`](../sql/soft_delete_account.sql) schedules a midnight `pg_cron` purge after 30 days using collision-free anonymized usernames (`Deleted User (<id prefix>)`), clears `verification_doc_type` and all verification/contact fields, and cleans up pending join requests alongside client deactivation cleanup (`SettingsPage.tsx`).
- **VAPID-based Web Push** — server-side key validation
- **Input sanitization & error masking** — message length limits, file type/size validation, and [`sanitizeAppError()`](../src/lib/errorHandler.ts) enforcement across AI actions, Web Push (`sendPushToUser`), hooks, stores, and pages to prevent raw database or Edge Function error leakage
- **Transactional & storage rollback safety** — insert-before-deactivate notice posting (`DashboardPage.tsx`, `executeAiAction.ts`) so failed inserts never deactivate active notices, orphan-mess cleanup on failed membership creation (`messStore.ts`), and automatic `receipts` storage removal (`rollbackReceipt`) if an expense insert fails (`FinancePage.tsx`)
- **OAuth 2.0 & self-service email/password lifecycle** via Supabase Auth (Google provider with `prompt=select_account` chooser and `signOut` redirect storage cleanup, plus self-service personal Change Email under `Settings → Profile` requiring current-password re-authentication with strict invalid-credential error filtering and double-confirmation). [`sql/email_change_notification_v2_25.sql`](../sql/email_change_notification_v2_25.sql) provides `has_user_password()` (accurately detecting recovery-set passwords on Google OAuth accounts) and `notify_managers_on_email_change()` (notifying active mess managers via `email_changed`, unlinking stale external `auth.identities`, resyncing both `raw_app_meta_data.provider` and `providers`, and revoking older `auth.sessions`), paired with revoked-session and PKCE error guards in [`AuthCallbackPage.tsx`](../src/pages/auth/AuthCallbackPage.tsx).
- **Secure password recovery** flow with email verification
- **Environment variable isolation** — secrets never bundled in client code
- **AI Co-Pilot & Edge Function guardrails (`market-assistant` v29)** — JWT + approved-membership enforcement on private mess AI endpoints, manager-only authorization for `generate_daily_update`, PDF `force_refresh`, and `monthly_reports.summary.aiSummary` caching, `market_chat_messages` row-level scope isolation (`visibility` + `owner_id = auth.uid()`, blocking client `is_ai` / `is_daily_update` spoofing via `INSERT` RLS), server-authoritative `dhakaClock.dateStr` Asia/Dhaka meal/bazaar cut-off validation in `index.ts` and `actionPlanner.ts` (managers only override when explicitly targeting another roommate) & manager RBAC validation on confirmable AI actions (enabled strictly in private Personal mode), authoritative DB snapshot lookup for PDF summaries, and strict per-IP/global rate limiting with read-only price cache access on the public landing AI sandbox
