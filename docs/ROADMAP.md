# 🗺️ NexMess — Commercialization & Production Scale Roadmap

> **Target:** Transitioning NexMess from a high-performance MVP into a fully commercialized, revenue-generating SaaS platform.  
> **Updated:** December 13, 2026 (`v2.25.6`)  
> **Status:** Active Reference & Execution Guide · See [PROGRESS.md](./PROGRESS.md) for the chronological session changelog

---

## 📊 Current State Assessment

| Domain | Current Grade | Status | Notes |
| :--- | :---: | :--- | :--- |
| **UI/UX & Design** | **A+** | Polished (`v2.25.6`) | Warm Sage & Stone MD3 design system, smooth sidebar/drawer motion, accessible Esc/focus dialogs, animated `SelectDropdown` & `SlidingTabs` (including Dual Shared Mess & Personal AI chats), floating `FinanceCalculator`, sole-manager `DangerZone` guidance, self-service Change Email UX, and interactive landing AI sandbox. |
| **System Architecture** | **A** | Robust | 3-tier architecture with Supabase PostgreSQL, hardened RLS multi-tenancy (`dual_market_ai_chats_v2_24`, `fix_verification_rls_v2_24`, `optimize_member_leave_v2_24` atomic `leave_or_remove_member()` & manager ownership transfer), and modular Edge Functions (`market-assistant` v29, `morning-reminder` approved-member guard). |
| **Feature Completeness** | **A+** | Full AI & Auth Suite | Meal tracking, cut-off locks, `All Members` Day Breakdown modal (`[LEFT]` parity), 5-tab finance suite + Voice-to-Bazaar Logger, AI Executive Summary PDFs, Group Chat with `@ai` mentions & pagination, Dual-Thread NexMessAI Action Co-Pilot, public AI demo, and self-service Change Email with manager alerts. |
| **Observability & Security** | **A** | Hardened (`v2.9.0`–`v2.25.6`) | Sentry/PostHog PII masking, XSS/URL guards, `sanitizeAppError` enforcement (`22023` sole-manager un-masking), SQL `v2.9.0`–`v2.25.6` RLS isolation (`meals UPDATE` active-member guard, `email_change_notification_v2_25` OAuth `provider`/`providers` sync & session revocation, `has_user_password()`, `soft_delete_account` collision-free purge), `AuthCallbackPage` revoked-session/PKCE guards, `AppLayout` `online`/`visibilitychange` sync, Google `prompt=select_account`, and notice/receipt rollback safety. |
| **Reliability & Testing** | **A+** | Implemented | `171` unit tests passing across `27` files (Vitest), Playwright E2E suite, GitHub Actions CI (Node 24), dynamic `APP_VERSION` sync, `88` PWA precache entries (`v2.25.5` build). |
| **Localization & Fonts** | **A+** | Implemented (Phase 4) | Full app-wide authentic Bengali localization across all AI & finance modules, Hind Siliguri + Noto Sans Bengali numerals typography, reactive theme synchronization. |
| **Commercialization & Mobile** | **Planned** | Future Roadmap (Phases 5 & 2) | Google Play Store TWA Release & Regional Payment Gateways (bKash/Nagad) saved for future expansion. |

---

## 🎯 Commercialization Phases

```
┌────────────────────────────────────────────────────────┐
│ Phase 1: Observability, Telemetry & Security [COMPLETED│
├────────────────────────────────────────────────────────┤
│ Phase 3: Automated Testing & CI/CD Pipelines [COMPLETED│
├────────────────────────────────────────────────────────┤
│ Phase 4: Localization & Theme Sync Engine    [COMPLETED│
├────────────────────────────────────────────────────────┤
│ 🔮 FUTURE ROADMAP (Saved for Future Expansion):        │
│   • Phase 5: Mobile App Store Release (Google Play TWA)│
│   • Phase 2: Payment Gateways & Subscription Gating    │
│   • Phase 6: Launch, Beta Cohort & Growth Marketing    │
└────────────────────────────────────────────────────────┘
```

---

## 📍 Phase 1: Observability, Telemetry & Security (Weeks 1–2) — ✅ COMPLETED

- [x] **Sentry Error Monitoring**:
  - Installed `@sentry/react` to catch unhandled client crashes, broken API responses, and edge-case exceptions in real time.
  - Implemented `src/lib/sentry.ts` with PII stripping, graceful fallback if DSN is not set, and custom `Sentry.ErrorBoundary` in `src/main.tsx`.
- [x] **Product Analytics (PostHog Telemetry)**:
  - Installed `posthog-js` and implemented `src/lib/analytics.ts` with automatic SPA pageview tracking on React Router route changes.
  - Added user identification (`identifyUser`), session reset on logout, and standard SaaS conversion funnel events (`AnalyticsEvents`).
- [x] **Rate Limiting & Abuse Prevention**:
  - Implemented in-memory sliding-window rate limiting on all Supabase Edge Functions (`market-assistant`, `send-push`, `send-feedback-email`) with standard HTTP 429 and `Retry-After` headers.
- [x] **Cloudflare DNS & DDoS Shield Setup**:
  - Documented complete step-by-step setup guide for proxying `nexmess.shop` through Cloudflare (Full Strict SSL, bot fight mode, and security headers).

---

## 🧪 Phase 3: Automated Testing & CI/CD Pipelines (Weeks 6–7) — ✅ COMPLETED

- [x] **Unit Tests (Vitest & Testing Library)**:
  - Installed Vitest & JSDOM test harness (`vitest.config.ts`, `src/test/setup.ts`).
  - Tested core meal rate calculation engine (`Meal Rate = Total Grocery / Total Meals`, zero-meal divide guard) in `src/lib/__tests__/finance.test.ts`.
  - Tested centralized Mess Treasury debt settlement algorithm in `src/lib/__tests__/finance.test.ts`.
  - Tested timezone cut-off locks (Asia/Dhaka UTC+6) in `src/lib/__tests__/cutoff.test.ts`.
  - Tested binary magic byte and file upload security in `src/lib/__tests__/fileValidator.test.ts`.
  - Tested analytics telemetry safety and event tracking in `src/lib/__tests__/analytics.test.ts`.
- [x] **End-to-End (E2E) Tests (Playwright)**:
  - Configured `playwright.config.ts` and automated navigation/smoke test suite in `e2e/smoke.spec.ts`.
- [x] **GitHub Actions CI Pipeline**:
  - Implemented `.github/workflows/ci.yml` running lint, TypeScript type-check, Vitest unit tests, and production build on every push and pull request.

---

## 🌐 Phase 4: Localization & Theme Sync Engine (Weeks 8–9) — ✅ COMPLETED

- [x] **Comprehensive Multi-Language Support (i18n)**:
  - Integrated `i18next`, `react-i18next`, and `i18next-browser-languagedetector`.
  - Built comprehensive English and Bengali (`বাংলা`) localization dictionaries in `src/locales/en.json` and `src/locales/bn.json`.
  - 100% component localization coverage across all views:
    - **Authentication**: `RegisterPage.tsx`, `LoginPage.tsx`, `ForgotPasswordPage.tsx`, `UpdatePasswordPage.tsx`, `VerifyEmailPage.tsx`, `OnboardingPage.tsx`.
    - **Mess Setup**: `CreateMessPage.tsx`, `JoinMessPage.tsx`.
    - **Dashboard**: `WelcomeCard.tsx`, `StatsGrid.tsx`, `MealSelector.tsx`, `AlertBanners.tsx`, `BazaarScheduleCard.tsx`, `CookSummary.tsx`, `NoticeBoard.tsx`, `EmergencyContacts.tsx`, `RecentActivity.tsx`.
    - **Meals**: `MealsPage.tsx` (daily overrides, guest counters, lock status, meal timeline).
    - **Finance**: `ExpenseTab.tsx`, `DepositTab.tsx`, `FixedCostTab.tsx`, `SummaryTab.tsx`, `HistoryTab.tsx`, `SettleUpSheet.tsx`.
    - **Market & AI**: `MarketPage.tsx`, `BazaarSchedule.tsx`, `MealRoutine.tsx`, `AIMarketAssistant.tsx`.
    - **Settings**: `PreferencesSection.tsx`, `ProfileSection.tsx`, `MemberManagement.tsx`, `MessDetailsSection.tsx`, `PushNotificationSection.tsx`, `DangerZone.tsx`.
    - **Public & Modals**: `LandingPage.tsx`, `NotFoundPage.tsx`, `ActivityLogPage.tsx`, `NotificationBell.tsx`, `ConfirmDialog.tsx`, `SupportModal.tsx`.
  - Authentic Bangladeshi mess terminology: *খালা/বাবুর্চির বিল*, *বাজারের দায়িত্ব*, *ফিক্সড খরচ*, *মিল চালু/বন্ধ*, *তহবিল*, *মিল রেট*, *ব্যালেন্স শিট*, *আজকের খাবার*.
  - Bengali digit conversion utility (`toBengaliDigits`).
  - Added dynamic document `lang` attribute synchronizer and `localStorage` persistence.
- [x] **Premium Bengali Typography (Hind Siliguri)**:
  - Embedded `@fontsource/hind-siliguri` (Weights: 300, 400, 500, 600, 700) for 100% offline PWA caching on all mobile devices.
  - Linked Google Fonts CDN (`Hind Siliguri` + `Noto Sans Bengali`) with preconnect for zero layout shifts.
  - Custom font-family switching (`font-bangla`) with tailored letter-spacing and line heights for Bengali ascenders/descenders.
- [x] **Reactive Theme Synchronization**:
  - Unified theme state management across tabs using `window.addEventListener('storage')`.
  - Fixed light/dark indicator badge selection ring and active state highlighting in `PreferencesSection.tsx`.
  - Synchronized theme switching between navigation bar toggle and settings preferences.
- [x] **Automated i18n & Theme Test Suite**:
  - Created `src/lib/__tests__/i18n.test.ts` verifying translation key parity, language switching, and Bengali digit formatting.
  - Created `src/lib/__tests__/theme.test.ts` verifying theme persistence, system preferences, and state synchronization.

---

## 📱 Phase 5: Google Play Store Release — 🔮 FUTURE PLAN

> **Status:** Saved for future expansion. The current focus remains on the core responsive Web & PWA experience.

- [ ] **Trusted Web Activity (TWA)**:
  - Package the existing Vite PWA into an Android `.apk` / `.aab` using **Bubblewrap** or **Capacitor**.
  - Publish to **Google Play Store** under the NexMess developer account.
  - Direct app install links on the landing page increase organic mobile signups significantly.

---

## 💳 Phase 2: Payment Gateways & Monetization — 🔮 FUTURE PLAN

> **Status:** Saved for future expansion. The free MVP operational model remains active with full access for initial users.

### 1. Revenue Model & Tiers
- **Free Tier (Free Forever)**:
  - Up to 6 members per mess.
  - Basic daily meal tracking & split ledger.
  - 20 AI market queries per month.
- **Pro Tier (৳149/mo or ৳1,490/yr per mess)**:
  - Unlimited mess members.
  - Unlimited multi-tier Google Gemini AI assistant, Voice-to-Bazaar, Co-Pilot actions, and `@ai` chat queries.
  - Monthly PDF financial audit reports with AI Executive Summaries and export history.
  - Dedicated priority WhatsApp/email support.

### 2. Payment Gateway Integration
- [ ] **Regional Payments (Bangladesh / South Asia)**:
  - Integrate **bKash Merchant API**, **Nagad**, or **SSLCommerz / Shurjopay**.
  - Setup webhook listener in Supabase Edge Functions to auto-activate Pro tier upon payment confirmation.
- [ ] **International Payments**:
  - Integrate **Stripe Checkout** or **Paddle** for diaspora / international hostels.
- [ ] **Database Schema Updates**:
  - Add subscription columns to `public.messes`:
    ```sql
    ALTER TABLE public.messes
    ADD COLUMN subscription_tier text DEFAULT 'free' CHECK (subscription_tier IN ('free', 'pro')),
    ADD COLUMN subscription_expires_at timestamptz NULL,
    ADD COLUMN payment_id text NULL;
    ```
- [ ] **Subscription Gating & Paywall Modals**:
  - Add client guards & UI paywall modal when:
    - A mess manager attempts to approve member #6 on the Free tier.
    - A user exceeds monthly AI market queries.
    - A manager requests premium PDF exports.

---

## 🚀 Phase 6: Growth & Launch Strategy (Weeks 11–12)

- [ ] **University & College Dorm Beta Testing**:
  - Recruit 10–20 pilot bachelor messes across universities (BUET, DU, NSU, BRAC, etc.).
  - Offer 6 months of free Pro tier in exchange for weekly feedback.
- [ ] **Content Marketing & SEO**:
  - Publish short guides: *"How to manage a bachelor mess without disputes"*, *"Monthly mess budget calculator"*.
  - Share onboarding video tutorials on YouTube and Facebook groups.

---

## 📌 Quick Task Reference

| Status | Next Immediate Action |
| :--- | :--- |
| **Phase 1** | ✅ Complete: Sentry, PostHog, Edge rate-limiters & Cloudflare instructions installed. |
| **Phase 3** | ✅ Complete: `38` Vitest unit tests (`8` suites), Playwright config, and GitHub Actions CI pipeline active. |
| **Phase 4** | ✅ Complete: App-wide authentic Bengali localization, Hind Siliguri + Noto Sans Bengali digits, and reactive theme synchronization. |
| **v2.0.0–v2.22.3** | ✅ Complete: Security hardening, `v2.9.0` RLS migrations, MD3 Sage & Stone design, sliding tabs & dropdowns, localized notifications, multi-tier Gemini/OpenRouter + Exa/Tavily cached market search, floating `FinanceCalculator`, and 15-message chat pagination. |
| **v2.23.0–v2.23.1** | ✅ Complete: Massive NexMessAI expansion (Voice-to-Bazaar Logger, Natural-Language Action Co-Pilot, AI Executive Summary PDFs, `@ai`/`@nexmess` Roommate Chat, Public Landing AI Sandbox), Edge Function `v25` live, `134` tests (`22` suites), and full docs sync. |
| **v2.23.2–v2.24.2** | ✅ Complete: AI security/atomicity audit (`generate_pdf_summary` DB snapshot, `assign_bazaar`), landing AI sandbox contrast/UX overhaul, Dual Shared Mess & Personal AI chats (`dual_market_ai_chats_v2_24.sql` RLS + partitioned 20-msg retention), Banglish Co-Pilot & manager cut-off target guards, `market-assistant` `v28` live, `142` tests (`25` suites), and full docs sync. |
| **v2.24.3–v2.24.5** | ✅ Complete: Disambiguated `profiles!market_chat_messages_sender_id_fkey` join (`PGRST201`), full swarm security/logic/timezone/UI hardening (`fix_verification_rls_v2_24.sql` live, `market-assistant` `v29` live with manager-only `generate_daily_update`/PDF `force_refresh` & server `dhakaClock.dateStr` cut-offs, `sanitizeAppError` enforcement, insert-before-deactivate notices, receipt rollback, `bazaarExpenses` PDF alignment, `154` tests across `25` suites), and `v2.24.5` docs sync. |
| **v2.24.6–v2.25.6** | ✅ Complete: A4 living technical report (`v2.24.6`), mobile AI tab switcher fix (`v2.24.7`), atomic `leave_or_remove_member()` RPC with manager transfer, future meal/duty cleanup, `Asia/Dhaka` boundaries & centralized `AppLayout` sync (`v2.24.8`), collision-free 30-day `purge-deleted-users` anonymization & deactivation cleanup (`v2.24.9`), self-service Change Email with `has_user_password()`, `notify_managers_on_email_change()` (`email_changed` alerts, stale OAuth identity unlinking, `provider`/`providers` sync, session revocation), anti-autofill + Eye toggle, Google `prompt=select_account` (`v2.25.0`–`v2.25.5`), and `v2.25.6` audit hardening (`AuthCallbackPage` revoked-session/PKCE guards, `22023` error un-masking, `online`/`visibilitychange` membership sync, `messStore` self-heal, `reauthError` filtering, and `171` tests across `27` suites). |
| **Next Up** | ⏳ Roll out strict `CRON_SECRET` enforcement on `morning-reminder` (`x-cron-secret` header in `pg_cron`) and migrate `chat-media` (and `receipts`) to private buckets with signed URLs (`createSignedUrl`). |
| **Future Plans** | 🔮 **Phase 5** (Play Store TWA) & **Phase 2** (Payment Gateways & Subscriptions) saved for future expansion. |
| **Current Focus** | Production deployment sync, approved backend security rollouts, user onboarding, and stability. |
