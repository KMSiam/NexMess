# 📋 NexMess — Development Progress Log

> **Current Version:** `2.25.6` (`package.json` single source of truth via `APP_VERSION`)  
> **Repository:** `KMSiam/NexMess` (`main`) · **Live App:** `https://www.nexmess.shop`  
> **Companion Docs:** [ROADMAP.md](./ROADMAP.md) · [README.md](../README.md) · [SECURITY.md](./SECURITY.md)

---

## 🚀 Session Log — December 11–13, 2026 (`v2.24.6` – `v2.25.6`) — Atomic Member Lifecycle, Purge Hardening, Change Email & Audit Fixes

- **`v2.25.6` — Post-Release Audit & Auth/Membership Hardening:**
  - **OAuth Metadata & Error Un-masking:** Updated `notify_managers_on_email_change()` in [`sql/email_change_notification_v2_25.sql`](../sql/email_change_notification_v2_25.sql) to handle `COALESCE(identity_data->>'email', '')` when deleting stale OAuth identities and sync both `raw_app_meta_data.provider` (singular) and `providers`. Updated `leave_or_remove_member()` in [`sql/optimize_member_leave_v2_24.sql`](../sql/optimize_member_leave_v2_24.sql) from `check_violation` (`23514`) to `invalid_parameter_value` (`22023`) so `sanitizeAppError` surfaces the exact sole-manager message.
  - **Callback Session Guard & PKCE Edge Cases:** Hardened [`AuthCallbackPage.tsx`](../src/pages/auth/AuthCallbackPage.tsx) with `cancelled` cleanup, early `#error=` bailout so `AppInitializer` owns error routing, local `signOut()` + toast + `/login` redirect when `refreshSession()` fails (eliminating stale `getSession()` fallback), PKCE `exchangeCodeForSession` error toast + hash consumption, and `?redirect=` preservation.
  - **Offline Sync, Stale-State Self-Heal & Re-auth Filtering:** Added `online` and `visibilitychange` membership re-sync in [`AppLayout.tsx`](../src/components/layout/AppLayout.tsx), self-heal `fetchUserMesses`/`fetchMembers` refresh on stale-membership/`42501` errors in [`messStore.ts`](../src/stores/messStore.ts) (with modal cleanup in [`SettingsPage.tsx`](../src/pages/settings/SettingsPage.tsx) and regression tests in [`messStore.test.ts`](../src/stores/__tests__/messStore.test.ts)), filtered `reauthError` wrong-password notices strictly to invalid-credential errors in [`ProfileSection.tsx`](../src/pages/settings/components/ProfileSection.tsx) and [`UpdatePasswordPage.tsx`](../src/pages/auth/UpdatePasswordPage.tsx), and replaced `isRecoveryFlow` effect deps with `isRecoveryFlowRef`.

- **`v2.25.5` (`62e8e41`) — Stale OAuth Identity Unlinking, Session Revocation & Google Account Chooser:**
  - Updated `notify_managers_on_email_change()` in [`sql/email_change_notification_v2_25.sql`](../sql/email_change_notification_v2_25.sql) (`SET search_path TO 'public', 'auth'`) to unlink stale external `auth.identities` rows (`provider <> 'email'` where `LOWER(identity_data->>'email') <> LOWER(NEW.email)`), resync `auth.users.raw_app_meta_data.providers` from remaining identities, and revoke older `auth.sessions` (`updated_at < now() - INTERVAL '1 minute'`).
  - Added `queryParams: { prompt: 'select_account' }` to Google OAuth sign-in/sign-up in [`LoginPage.tsx`](../src/pages/auth/LoginPage.tsx) and [`RegisterPage.tsx`](../src/pages/auth/RegisterPage.tsx), and cleared `sessionStorage.removeItem('nexmess-post-login-redirect')` during [`authStore.ts`](../src/stores/authStore.ts) `signOut()`.
- **`v2.25.1` – `v2.25.4` (`09415dd` → `2569c41`) — Recovery Password Detection, Anti-Autofill & Confirmation Guidance:**
  - Added `has_user_password()` `SECURITY DEFINER` RPC in [`sql/email_change_notification_v2_25.sql`](../sql/email_change_notification_v2_25.sql) and async RPC fallback checks in [`SettingsPage.tsx`](../src/pages/settings/SettingsPage.tsx) and [`UpdatePasswordPage.tsx`](../src/pages/auth/UpdatePasswordPage.tsx) so Google OAuth accounts with a password set via Forgot Password / Recovery are detected accurately.
  - Masked the current-password field against browser autofill (`autoComplete="new-password"`, `data-lpignore="true"`, `data-1p-ignore="true"`) and restored the `Eye` / `EyeOff` password visibility toggle in [`ProfileSection.tsx`](../src/pages/settings/components/ProfileSection.tsx), plus clarified double-confirmation (both current and new inboxes) and post-change Email & Password sign-in notices in [`en.json`](../src/locales/en.json) and [`bn.json`](../src/locales/bn.json).
- **`v2.25.0` (`fd1bc57`) — Self-Service Personal Change Email & Manager Alerts:**
  - Added the self-service Change Email flow under `Settings → Profile` ([`ProfileSection.tsx`](../src/pages/settings/components/ProfileSection.tsx), [`SettingsPage.tsx`](../src/pages/settings/SettingsPage.tsx), `changeEmailSchema` in [`schemas.ts`](../src/lib/validation/schemas.ts)) with current-password re-authentication (`signInWithPassword`), `supabase.auth.updateUser({ email }, { emailRedirectTo: .../auth/callback?next=/settings })`, pending-email banner (`user.new_email`), and `#message=` confirmation toast/session refresh in [`AuthCallbackPage.tsx`](../src/pages/auth/AuthCallbackPage.tsx) and [`App.tsx`](../src/App.tsx).
  - Created [`sql/email_change_notification_v2_25.sql`](../sql/email_change_notification_v2_25.sql) (`notify_managers_on_email_change()` trigger on `auth.users` `UPDATE OF email` dispatching `'email_changed'` alerts) and added localized `'email_changed'` routing/templates in [`notifications.ts`](../src/lib/notifications.ts), plus unit tests in [`changeEmail.test.ts`](../src/lib/__tests__/changeEmail.test.ts) and [`notifications.test.ts`](../src/lib/__tests__/notifications.test.ts).
- **`v2.24.9` (`93da19b`) — Nightly User Purge Collision Fix & Deactivation Cleanup:**
  - Fixed the midnight `purge-deleted-users` `pg_cron` job in [`sql/soft_delete_account.sql`](../sql/soft_delete_account.sql) to write collision-free anonymized usernames (`'Deleted User (' || left(p.id::text, 8) || ')'`), clear `verification_doc_type` alongside other personal/verification fields, and delete lingering `pending` join requests before deleting `auth.users`.
  - Updated `handleConfirmDeleteAccount()` in [`SettingsPage.tsx`](../src/pages/settings/SettingsPage.tsx) with a concurrency lock and best-effort cleanup of pending `mess_members` rows and local Web Push subscription (`unsubscribeFromPush`) upon deactivation.
- **`v2.24.8` (`e6b6a05`) — Atomic Member Leave & Removal, Realtime Sync & Future Duty Cleanup:**
  - Implemented [`sql/optimize_member_leave_v2_24.sql`](../sql/optimize_member_leave_v2_24.sql): atomic `leave_or_remove_member()` `SECURITY DEFINER` RPC with `FOR UPDATE` row locking on `messes` & `mess_members`, automatic `messes.manager_id` transfer to the longest-tenured remaining approved manager, role demotion to `'member'`, cleanup of future meals (`Asia/Dhaka`, preserving past and already-locked today meals via `app.bypass_meal_cutoff`) and today/future `market_schedules`, direct `member_left` / `member_removed` notification inserts inside the transaction, `meals UPDATE` RLS hardening (`is_mess_member(auth.uid(), mess_id)`), and `Asia/Dhaka` `joined_at` / `left_at` boundary alignment in `calculate_member_balance()` and `archive_monthly_report()`.
  - Updated [`messStore.ts`](../src/stores/messStore.ts) (`leaveMess`, `removeMember`, `hasFetchedMesses`, rejoin `joined_at` reset in `joinMessByCode` + `SettingsPage.tsx`), centralized `mess_members` realtime sync & `MESS_SCOPED_ROUTES` guard in [`AppLayout.tsx`](../src/components/layout/AppLayout.tsx), added `market_schedules` realtime sync in [`useDashboardData.ts`](../src/hooks/useDashboardData.ts), added sole-manager guidance in [`DangerZone.tsx`](../src/pages/settings/components/DangerZone.tsx), `[LEFT]` parity in [`MealsPage.tsx`](../src/pages/meals/MealsPage.tsx) Day Breakdown Modal, departure entries in [`ActivityLogPage.tsx`](../src/pages/activity/ActivityLogPage.tsx), approved-member filtering in [`morning-reminder/index.ts`](../supabase/functions/morning-reminder/index.ts), and 7 store unit tests in [`messStore.test.ts`](../src/stores/__tests__/messStore.test.ts).
- **`v2.24.6` – `v2.24.7` (`c9a1d83`, `38f7fd4`) — Living Technical Report & Mobile AI Switcher Fix:**
  - Added the standalone A4 living technical report (`docs/NexMess_Project_Report.html`) and eliminated duplicate scope tabs while stretching the mobile tab switcher in [`SlidingTabs.tsx`](../src/components/SlidingTabs.tsx) and [`AIMarketAssistant.tsx`](../src/pages/market/components/AIMarketAssistant.tsx) (verified in `AIMarketAssistant.test.tsx`).

### Verification Snapshot (`v2.25.6`)

- **Type-check (`npm run type-check`) & Lint (`npm run lint`):** `0` errors (`6` pre-existing warnings in `analytics.ts`, `sentry.ts`, `main.tsx`)
- **Unit Tests (`npm test`):** `27` test files, `171/171` tests passed
- **Production Build (`npm run build`, `v2.25.5`):** `3271` modules transformed, `dist/sw.js` generated with `88` PWA precache entries
- **Supabase Cloud:** `sql/optimize_member_leave_v2_24.sql`, `sql/soft_delete_account.sql`, and `sql/email_change_notification_v2_25.sql` (including `has_user_password()` and `notify_managers_on_email_change()` OAuth/session cleanup) applied live.

---

## 🚀 Session Log — December 11, 2026 (`v2.24.3` – `v2.24.5`) — Swarm Security, Timezone & UI/UX Hardening

- **`v2.24.5` *(Docs Sync & Release Report)*:**
  - Synchronized [`README.md`](../README.md), [`PROGRESS.md`](./PROGRESS.md), [`ROADMAP.md`](./ROADMAP.md), and [`SECURITY.md`](./SECURITY.md) with `v2.24.3`–`v2.24.4` security, timezone, finance, AI, and storage RLS updates, and verified [`llms.txt`](../public/llms.txt), [`FAQPage.tsx`](../src/pages/faq/FAQPage.tsx), and [`securityAudit.md`](./securityAudit.md).
- **`v2.24.4` (`4e5dc86`) — Full Swarm Security, Logic, Timezone & UI/UX Hardening (`market-assistant` `v29`):**
  - **Live Storage RLS & Edge Function Hardening (`v29`):** Applied [`fix_verification_rls_v2_24.sql`](../sql/fix_verification_rls_v2_24.sql) live on `storage.objects` so managers of a member's former mess (`status = 'left'`) can no longer read or sign private `verifications` documents (`owner_membership.status IN ('approved', 'pending')`). Updated [`supabase/functions/market-assistant/index.ts`](../supabase/functions/market-assistant/index.ts) and [`actionPlanner.ts`](../supabase/functions/market-assistant/actionPlanner.ts) and deployed `market-assistant` `v29` (`ACTIVE`): enforced manager-only `generate_daily_update` and PDF `force_refresh` / `aiSummary` caching (`monthly_reports`), and validated Co-Pilot meal/bazaar cut-offs against server-authoritative `dhakaClock.dateStr`.
  - **Client Error Masking & Data Atomicity:** Enforced `sanitizeAppError()` across [`executeAiAction.ts`](../src/lib/executeAiAction.ts), [`push.ts`](../src/lib/push.ts), [`useDashboardData.ts`](../src/hooks/useDashboardData.ts), [`useFinanceData.ts`](../src/hooks/useFinanceData.ts), [`authStore.ts`](../src/stores/authStore.ts), [`messStore.ts`](../src/stores/messStore.ts), and page components (`AIMarketAssistant`, `NotificationBell`, `MealsPage`, `BazaarSchedule`, `MemberManagement`, `ActivityLogPage`, `ChatPage`). Implemented insert-before-deactivate notice posting (in [`DashboardPage.tsx`](../src/pages/dashboard/DashboardPage.tsx) and `executeAiAction.ts`), orphan-mess rollback on `createMess` membership insert failure (`messStore.ts`), and receipt storage cleanup rollback (`rollbackReceipt`) on expense insert failure in [`FinancePage.tsx`](../src/pages/finance/FinancePage.tsx).
  - **Asia/Dhaka Timezone & Finance Reconciliation:** Added `dhakaDateStr()`, `getMonthBoundsDhaka()`, `isActiveFinanceMember()`, and `partitionMonthlyExpenses()` in [`src/lib/utils.ts`](../src/lib/utils.ts), keeping finance queries, left-member boundaries, meal calendars, and deposits/expenses aligned to `Asia/Dhaka` (`UTC+6`). Fixed PDF/Summary reconciliation in `FinancePage.tsx` so `bazaarExpenses` feed Section 4 (`dailyExpenses`) and `totalExpenses` (`totalBazaarExpenses`), while `otherExpenses` roll into `fixedCosts` / `totalFixed` without duplication.
  - **UI/UX, Accessibility & Test Expansion:** Added Escape dismissal, ARIA dialog attributes, and focus restoration to [`ConfirmDialog.tsx`](../src/components/ConfirmDialog.tsx), `MealsPage.tsx`, `BazaarSchedule.tsx`, and `MemberManagement.tsx`; fixed async loading/disabled states and mobile truncation across finance/dashboard/settings views; expanded Vitest coverage to **154/154 tests across 25 suites** (`cutoff.test.ts`, `executeAiAction.test.ts`, `finance.test.ts`, `aiFeatures.test.ts`, `AIMarketAssistant.test.tsx`, `dataLoading.test.tsx`), with `dist/sw.js` generating **90 PWA precache entries**.
- **`v2.24.3` (`15855e5`) — Disambiguate `market_chat_messages` Profiles Join (`PGRST201`):**
  - Fixed PostgREST `PGRST201` ambiguous relationship error on `/nexmess-ai` refresh by specifying `profiles!market_chat_messages_sender_id_fkey(username, avatar_url)` in [`AIMarketAssistant.tsx`](../src/pages/market/components/AIMarketAssistant.tsx), added sanitized error toast handling on fetch failure, and added regression assertions in [`AIMarketAssistant.test.tsx`](../src/pages/market/components/__tests__/AIMarketAssistant.test.tsx).

### Verification Snapshot (`v2.24.4` / Pre-`v2.24.5` Docs Release)

- **Type-check (`npm run type-check`) & Lint (`npm run lint`):** `0` errors (`6` pre-existing warnings in `analytics.ts`, `sentry.ts`, `main.tsx`)
- **Unit Tests (`npm test`):** `25` test files, `154/154` tests passed
- **Production Build (`npm run build`):** `3271` modules transformed, `dist/sw.js` generated with `90` PWA precache entries
- **Supabase Cloud:** `sql/fix_verification_rls_v2_24.sql` applied live on `storage.objects`; `market-assistant` Edge Function deployed at `v29` (`ACTIVE`).

---

## 🚀 Session Log — December 11, 2026 (`v2.23.2` – `v2.24.2`) — Dual NexMessAI Threads, Co-Pilot Hardening & Landing UX

- **`v2.24.2` *(Docs & FAQ Sync)*:**
  - Synchronized [`README.md`](../README.md), [`PROGRESS.md`](./PROGRESS.md), [`ROADMAP.md`](./ROADMAP.md), [`SECURITY.md`](./SECURITY.md), [`llms.txt`](../public/llms.txt), and [`FAQPage.tsx`](../src/pages/faq/FAQPage.tsx) with the `v2.23.2`–`v2.24.1` AI architecture, dual-thread RLS isolation, and security audit fixes.
- **`v2.24.1` (`61ab3da`) — Co-Pilot Cut-off & Fallback Audit (`market-assistant` `v28`):**
  - Tightened [`executeAiAction.ts`](../src/lib/executeAiAction.ts) so managers only bypass lunch (`10:00 AM` BST) / dinner (`4:00 PM` BST) cut-off locks when explicitly targeting another roommate (`targetUserId && targetUserId !== currentUserId`), preserving cut-off enforcement on managers' own meals.
  - Added deterministic fallback reply formatting when `isActionCommand` returns valid JSON without `replyText` in [`supabase/functions/market-assistant/index.ts`](../supabase/functions/market-assistant/index.ts), deployed `market-assistant` `v28` (`ACTIVE`), and added `executeAiAction.test.ts` (4 unit tests).
  - Live-verified Postgres constraints, RLS policies, and per-thread pruning trigger (`0` anomalous rows in `market_chat_messages`).
- **`v2.24.0` (`d0f865d`) — Dual NexMessAI Threads & Banglish Action Co-Pilot:**
  - Split `/nexmess-ai` ([`AIMarketAssistant.tsx`](../src/pages/market/components/AIMarketAssistant.tsx)) via `SlidingTabs` into **Shared Mess** (default tab: Daily Bazaar Updates, shared prices/recipes/shopping lists) and **Personal** (private 1-on-1 `[YOU]` balance/meal Q&A, Confirm-Before-Save **Action Co-Pilot**, and Clear Chat), backed by `AIMarketAssistant.test.tsx`.
  - Applied database migration [`dual_market_ai_chats_v2_24.sql`](../sql/dual_market_ai_chats_v2_24.sql): added `visibility` (`'shared' | 'personal'`), `owner_id`, scope-consistency `CHECK` constraints, hardened `SELECT` / `INSERT` / `DELETE` RLS policies (`owner_id = auth.uid()`, blocking client spoofing of `is_ai` / `is_daily_update`), and partitioned `clean_old_market_messages()` to retain 20 messages independently per shared mess thread and per personal user thread.
  - Updated `market-assistant` Edge Function (`v27` → `v28`): scoped `scope: 'shared' | 'personal'`, blocked Action Co-Pilot and `[YOU]` personalization in Shared mode, and expanded `detectActionIntent()` / planner hints in [`actionPlanner.ts`](../supabase/functions/market-assistant/actionPlanner.ts) for Banglish meal commands (e.g. `"ajk rater meal ta add koro"`).
- **`v2.23.3` (`ca7dc9b`) — Public Landing AI Widget Polish:**
  - Fixed white text contrast (`text-white`), removed `border-l-4` corner artifact on AI chat bubbles, expanded sandbox chat height with header + Clear bar in [`TryNexMessAIWidget.tsx`](../src/components/landing/TryNexMessAIWidget.tsx), and added `TryNexMessAIWidget.test.tsx`.
- **`v2.23.2` (`24b28c9`) — AI Security & Atomicity Hardening:**
  - Enforced authoritative server DB snapshot lookup in `generate_pdf_summary`, hardened `extractTrustedClientIp` and `isValidIsoDate`, added unmount/abort/audio-size guards in `VoiceBazaarPanel.tsx`, made `assign_bazaar` atomic in [`executeAiAction.ts`](../src/lib/executeAiAction.ts), and switched `AIMarketAssistant.tsx` action card state to unique message ID keys.

### Verification Snapshot (`v2.24.2`)

- **Type-check (`npm run type-check`) & Lint (`npm run lint`):** `0` errors
- **Unit Tests (`npm test`):** `25` test files, `142/142` tests passed
- **Production Build (`npm run build`):** Built `dist/` and `dist/sw.js` (`89` precache entries)
- **Supabase Cloud:** `market-assistant` Edge Function deployed at `v28` (`ACTIVE`), `public_demo` smoke-tested live with `gemini` provider, and `dual_market_ai_chats_v2_24.sql` schema/RLS verified live.

---

## 🚀 Session Log — December 11, 2026 (`v2.23.0` – `v2.23.1`) — Massive NexMessAI Suite Expansion

### Summary of New AI Capabilities (`v2.23.0`, Commit `9b7cc66`)

| Feature | Module / Surface | Key Capabilities & Safeguards |
| :--- | :--- | :--- |
| **Voice-to-Bazaar Logger** | `ExpenseTab` (`VoiceBazaarPanel.tsx`) + `voiceBazaar.ts` | Bilingual **Bengali / Banglish / English** `MediaRecorder` audio capture (up to 45s) + optional live `SpeechRecognition` preview + typed Banglish note parser; auto-extracts items, quantities, category, and total amount via Gemini JSON mode (`parse_bazaar_voice`) and pre-fills the expense modal. |
| **Natural-Language Action Co-Pilot** | `AIMarketAssistant.tsx`, `AiActionCards.tsx`, `executeAiAction.ts` + `actionPlanner.ts` | Converts imperative EN/Banglish/BN chat commands into **Confirm & Apply** action cards for `toggle_meal` (including guest counts & manager overrides), `add_expense`, and manager-only `post_notice` / `assign_bazaar`. Strictly enforces Asia/Dhaka cut-offs (`10:00 AM` lunch / `4:00 PM` dinner) and RBAC before proposing or saving. |
| **AI Executive Summary in PDF Reports** | `reportPdf.ts`, `pdfAiSummary.ts`, `FinancePage.tsx`, `HistoryTab.tsx` + `pdfSummary.ts` | Generates WinAnsi ASCII-safe executive summary boxes (headline, 3 data-backed bullets, next-month recommendation) comparing against prior archived months, caches `aiSummary` inside `monthly_reports.summary`, and falls back deterministically when offline. |
| **`@ai` / `@nexmess` in Roommate Chat** | `ChatPage.tsx`, `ChatBubble.tsx`, `chatUtils.ts` + `roommateChat.ts` | Adds a quick `@ai` mention button and live mention detection (`@ai` / `@nexmess`) inside Group Chat, inserting real-time `NexMessAI` Markdown replies (`sender_id: null`, `message_type: 'system'`) with recent message context. |
| **Public "Try NexMessAI" Sandbox** | `LandingPage.tsx` (`TryNexMessAIWidget.tsx`) + `publicDemo.ts` | Guest-accessible interactive AI demo on the homepage with 3 Dhaka sample mess presets, quick prompts, read-only `market_price_cache` lookup, strict topic guardrails, and per-IP/global sliding-window rate limiting. |
| **Edge Function & Router Upgrade** | `supabase/functions/market-assistant/` (`v25` live) | Extended `aiRouter.ts` with multimodal `inlineMedia` audio parts, `responseMimeType: 'application/json'`, and `extractJsonFromAiText`; deployed `market-assistant` `v25` to Supabase and verified `public_demo` live. |

### Milestone Catch-Up Summary (`v2.5.0` → `v2.22.3`)

| Version(s) | Commits | Highlights |
| :--- | :--- | :--- |
| **v2.5.0 – v2.9.3** | `5ffc250` (and prior) | Deployed `v2.9.0` RLS & invite hardening (`find_mess_by_code`, `has_mess_capacity`, `security_hardening_v2_9_0.sql`), native OS Share invites, and Today/Tomorrow bazaar badge alignment. |
| **v2.10.0 – v2.16.0** | `e2937ec` → `cb4e304` | Vector PDF ledger redesign + lazy `jsPDF` loading (`v2.11.0`), expanded fixed-cost & food categories (`v2.12.0`–`v2.13.0`), unified MD3 Warm Sage & Stone color system (`v2.14.0`–`v2.14.1`), sliding tabs (`v2.15.0`), and animated `SelectDropdown` menus (`v2.16.0`). |
| **v2.17.0 – v2.18.4** | `5b2909f` → `4969ce1` | Overhauled localized notification routing & push pipeline (`v2.17.0`), selective high-signal events & paginated notification center (`v2.18.0`–`v2.18.1`), Lucide meal/routine icons (`v2.18.2`), first-click routing & loader hardening (`v2.18.3`), and CI Node 24 upgrade (`v2.18.4`). |
| **v2.19.0 – v2.21.1** | `e7b36be` → `b8ebeeb` | Multi-tier Gemini (`gemini-3.5-flash-lite` primary) & OpenRouter failover (`v2.19.0`–`v2.19.1`), free Exa/Tavily live market search with 6h `market_price_cache` (`v2.20.0`), dated briefings with clickable sources + full member read-only mess context (`v2.21.0`), and developer profile metadata (`v2.21.1`). |
| **v2.22.0 – v2.22.3** | `cd068d6` → `6b8dd94` | Floating `FinanceCalculator` widget with member split & history (`v2.22.0`), business profile verification tags (`v2.22.1`–`v2.22.2`), and 15-message continuous scroll-up pagination in Group Chat (`v2.22.3`). |
| **v2.23.1** | *(this update)* | Synchronized `README.md`, `docs/PROGRESS.md`, `docs/ROADMAP.md`, `docs/SECURITY.md`, `public/llms.txt`, and `FAQPage.tsx` with the `v2.23.0` AI suite. |

### Verification Snapshot (`v2.23.1`)
- **Typecheck (`npm run type-check`):** Passed (`0` errors)
- **Lint (`npm run lint`):** Passed (`0` errors; `6` pre-existing warnings in `analytics.ts`, `sentry.ts`, `main.tsx`)
- **Unit Tests (`npm test`):** `22` test files, `134/134` tests passed (including `aiFeatures.test.ts`, `aiRouter.test.ts`, `marketSearch.test.ts`, `messContext.test.ts`, `reportPdf.test.ts`, `ChatPage.test.tsx`, `FinanceCalculator.test.tsx`, `i18n.test.ts`, `security.test.ts`, `version.test.ts`)
- **Production Build (`npm run build`):** Passed (`tsc -b && vite build`, `dist/sw.js` with `89` PWA precache entries)
- **Supabase Cloud:** `market-assistant` Edge Function deployed at `v25` (`ACTIVE`), `public_demo` live-verified with `gemini-3.5-flash-lite`.

---

## 📅 Session Log — November 25–26, 2026 (`v1.27.0` → `v2.4.0`)

### Summary of Completed Work

| Version | Commit | Focus Area | Key Changes |
| :--- | :--- | :--- | :--- |
| **v2.0.0** | `28eb415` | Security Hardening, Stack Cleanup & UX Polish | Audited full stack (`26` findings documented), retired `nexmess-next` references, patched `18/22` npm advisories (`0` Critical/High/Low/Runtime left), hardened client XSS/auth/PII/error handling + local Edge Functions, and polished Desktop/Tablet/Mobile UX across 25 files. |
| **v2.0.0** | `f7019ce` | Dynamic Versioning | Centralized `APP_VERSION` in `src/lib/version.ts` sourced at build/test time from `package.json` (`vite.config.ts`, `vitest.config.ts`, `index.html`, Settings, Landing, Privacy, Terms, Sentry, + `version.test.ts`). |
| **v2.1.0** | `fcc8b56`, `10e18b5` | Smooth Sidebar & Drawer Motion | Optimized sidebar collapse/expand (`w-[72px]` ↔ `w-64`, smooth width easing, stable icon alignment, border-anchored chevron toggle) and mobile `More` drawer `<AnimatePresence>` transitions. |
| **v2.2.0** | `2a0080d` | Settings Tabs Slider & Collapsed Logout | Kept all 6 Settings tabs in a single-line horizontal slider (`scrollbar-none`, resize-aware edge chevrons, `scrollIntoView`), prevented `<main>` horizontal expansion (`min-w-0`), and added a dedicated visible Sign Out button in the collapsed `72px` sidebar footer. |
| **v2.3.0** | `03de303` | NexMessAI & Chat Scrolling Fix | Switched `<main>` to `overflow-x-clip` (`AppLayout.tsx`), constrained `AIMarketAssistant` grid rows (`grid-rows-[minmax(0,1fr)]` + `min-h-0` + scrollable left column), and ensured chat input bars remain visible and pinned inside short laptop & mobile viewports. |
| **v2.4.0** | `cac0a4b` | Mobile Pull-to-Refresh Restore | Replaced `overscroll-behavior-y: none` with `overscroll-behavior-y: auto` on `html`/`body`, and switched `body` plus public page wrappers (`LandingPage`, `FAQPage`, `PrivacyPage`, `TermsPage`) from `overflow-x-hidden` to `overflow-x-clip` so native mobile scroll-down refresh works cleanly. |
| **v2.4.0** | *(this update)* | Repo Cleanup & Progress Tracking | Removed tracked VitePWA dev cache `dev-dist/` and added `dev-dist` to `.gitignore`; updated `ROADMAP.md` and created `PROGRESS.md`. |

---

### Detailed Breakdown

#### 1. Technology Cleanup & Dependency Alignment
- **Retired Prototype Excluded:** Confirmed zero links, dependencies, routes, or configs in active `NexMess` connect to retired `nexmess-next` (`Clerk`, `Neon`, `Drizzle`, `Cloudflare R2`, `Pusher`).
- **Removed Obsolete Files & Packages:**
  - Deleted unused Tailwind v3 `tailwind.config.js` and starter SVG assets (`public/icons.svg`, `src/assets/react.svg`, `src/assets/vite.svg`).
  - Uninstalled unused devDependencies `autoprefixer` and `@testing-library/react`.
  - Removed tracked Vite dev SW cache (`dev-dist/registerSW.js`) and ignored `dev-dist` in `.gitignore`.
- **Vulnerability Patching (`npm audit fix`):** Reduced total npm advisories from **22** (`0` Crit, `6` High, `14` Mod, `2` Low) to **4 Moderate dev/build-only advisories** (`vite-plugin-pwa` → `workbox-build`, `0` Runtime vulnerabilities).

#### 2. Security Remediation Completed in Code (`v2.0.0`)
- **XSS / URL Sinks (`SEC-011`, `SEC-026`):** Added `isSafeHttpUrl()` and tightened `isSafeUrl()` in `src/lib/utils.ts`; enforced safe URL checks across `ExpenseTab`, `ChatBubble`, `FinancePage`, `ProfileSection`, `MemberManagement`, and `src/sw.ts` (`resolveSafeSwUrl()`).
- **Telemetry PII Masking (`SEC-017`):** Enabled `maskAllText`, `blockAllMedia`, `maskAllInputs` in Sentry Replay (`src/lib/sentry.ts`), masked PostHog inputs/attributes + scrubbed PII fields (`src/lib/analytics.ts`), and passed pseudonymous user IDs only in `src/App.tsx`.
- **Client Auth & Input (`SEC-020`, `SEC-022`, `SEC-023`):** Sanitized `next` callback redirects (`AuthCallbackPage`), replaced signup email enumeration toast (`RegisterPage`), required current password re-auth outside recovery flows (`UpdatePasswordPage`), switched `generateMessCode()` and `generateSafeFileName()` to CSPRNG (`crypto`), sanitized DB errors via `sanitizeAppError()`, standardized `isApprovedManager()` checks, fixed `user_id`-based bazaar duty checks (`useDashboardData`), aligned Zod schemas (`schemas.ts`) & ID doc upload MIME types (`ProfileSection`), and added `src/lib/__tests__/security.test.ts`.
- **Local Edge Function Patches *(Not Yet Cloud-Deployed)*:** Hardened CORS allowlists, constant-time secret verification, membership validation, `x-goog-api-key` header usage, safe push URL checks, `'bazaar_reminder'` notification key, and `mailto:` email validation across `supabase/functions/{market-assistant,morning-reminder,send-push,send-feedback-email}`.

#### 3. UI/UX & Responsiveness Improvements (`v2.0.0` – `v2.4.0`)
- **Shell & Navigation:** 92% `.nex-glass` chrome opacity, z-index layering, `72px` tablet compact sidebar collapse (`<1024px`), smooth CSS width/opacity transitions, always-visible Sign Out icon in collapsed footer, Framer Motion mobile `More` drawer animations, auth-aware `PublicHeader` & `NotFoundPage`, and deduplicated `NotificationBell` emojis.
- **Dashboard & Meals:** Clean `MY MEALS` layout without toggle/lock wrapping (`MealSelector`), clearer divider dot (`WelcomeCard`), unified KPI colors, zero mobile calendar overflow, cutoff legend bar, and interactive `All Members` **Day Breakdown Modal** (`MealsPage`).
- **Finance, Market & Activity:** Mobile `2×2` KPI grid (`FinanceOverview`), modal/bottom-sheet expense/deposit/fixed-cost/assign forms with Esc dismissal, themed `<ConfirmDialog>` instead of `window.confirm()`, PDF export from both Summary & History tabs, live search + category filter chips + `Show More` pagination on `ActivityLogPage`, and header-docked `Support & Contact` button pre-filled with logged-in profile details on `SettingsPage`.
- **Settings, AI, Chat & Mobile Gesture Fixes:** Single-line horizontal tab slider on Settings (`v2.2.0`), fixed `NexMessAI` & `ChatPage` vertical scroll + visible input bars (`v2.3.0`), polished AI Markdown tables (`MarkdownRenderer`), and restored native mobile pull-to-refresh (`v2.4.0`).

---

### Verification Snapshot (`v2.4.0` — Historical)
- **Typecheck (`npm run type-check`):** Passed (`0` errors)
- **Lint (`npm run lint`):** Passed (`0` errors; `6` pre-existing warnings in `analytics.ts`, `sentry.ts`, `main.tsx`)
- **Unit Tests (`npm test`):** `8` test files, `38/38` tests passed (`analytics`, `cutoff`, `fileValidator`, `finance`, `i18n`, `security`, `theme`, `version`)
- **Production Build (`npm run build`):** Passed (`dist/` built with `74` PWA precache entries, `APP_VERSION` = `2.4.0`)
- **Browser Preview (`http://localhost:4173`):** Visually verified across Desktop (`1280×650`, `1280×800`, `1366×768`), Tablet (`1024×768`), and Mobile (`390×844`) with `0` console errors and `0` failed local HTTP requests.

---

## ⏳ Next Up / Pending Actions (For Next Session)

### High Priority — Operational & Security Rollout Notes
- [ ] **`morning-reminder` Strict `CRON_SECRET` Rollout:** Provision `CRON_SECRET` in Supabase Edge Secrets and update the `morning-bazaar-reminder` `pg_cron` job (`sql/morning_cron.sql`) to send `x-cron-secret`, removing reliance on the legacy anon-key fallback when `CRON_SECRET` is unset (`supabase/functions/morning-reminder/index.ts`).
- [ ] **`chat-media` & `receipts` Private Signed-URL Migration (`SEC-012`):** Migrate `chat-media` (and `receipts`) from `public: true` + `getPublicUrl()` to `public: false` storage buckets storing object paths and issuing short-lived `createSignedUrl()` URLs protected by `storage.objects` RLS (matching `verifications`).
- [ ] **Supabase Auth & Billing Checks:** Verify Supabase **Leaked Password Protection** in Auth settings, confirm PostHog ingestion credentials (`VITE_POSTHOG_KEY` / `VITE_POSTHOG_HOST`), and monitor Gemini/OpenRouter quota usage on `market-assistant` `v29`.
- [ ] **Playwright Local Binary:** Run `npx playwright install chromium` locally before running `npm run test:e2e`.
- [ ] **Optional Enhancement:** Add quick self-service guest `+`/`-` popover directly inside the `/meals` `My Meals` monthly calendar.

### Long-Term Commercial Roadmap
- See [ROADMAP.md](./ROADMAP.md) for **Phase 5** (Google Play Store TWA) and **Phase 2** (bKash/Nagad/Stripe subscriptions & Pro gating).
