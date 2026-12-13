# ⚡ NexMess — Smart Mess Management & Shared Living Ecosystem

> **NexMess** (also branded as **Nex Mess**) is a modern, enterprise-ready smart mess management platform built with React 19, TypeScript, Tailwind CSS v4, Zustand 5, and Supabase PostgreSQL. Deployed live at **[https://nexmess.shop/](https://nexmess.shop/)**.

---

### 📖 [Read the NexMess Project Showcase Report (PDF)](./docs/NexMess_Report/NexMess_Report.pdf) | [Interactive HTML Guide](./docs/NexMess_Report/NexMess_Report.html)

[![Live Web Application](https://img.shields.io/badge/Live_App-nexmess.shop-10B981?style=for-the-badge&logo=googlechrome&logoColor=white)](https://www.nexmess.shop/)
[![App Version](https://img.shields.io/badge/Version-2.25.6-3A5643?style=for-the-badge)](./package.json)
[![Project Showcase Report PDF](https://img.shields.io/badge/Project_Report-PDF-red?style=for-the-badge&logo=adobeacrobatreader&logoColor=white)](./docs/NexMess_Report/NexMess_Report.pdf)
[![React 19](https://img.shields.io/badge/React-19.2-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Supabase Cloud](https://img.shields.io/badge/Supabase-PostgreSQL-3ECF8E?style=for-the-badge&logo=supabase&logoColor=white)](https://supabase.com/)
[![Gemini AI](https://img.shields.io/badge/Gemini_AI-NexMessAI_Suite-4285F4?style=for-the-badge&logo=googlegemini&logoColor=white)](https://ai.google.dev/)
[![Tailwind CSS v4](https://img.shields.io/badge/Tailwind-CSS_v4-38B2AC?style=for-the-badge&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Vitest](https://img.shields.io/badge/Vitest-171_Unit_Tests-6E9F18?style=for-the-badge&logo=vitest&logoColor=white)](https://vitest.dev/)
[![CI Pipeline](https://github.com/KMSiam/NexMess/actions/workflows/ci.yml/badge.svg)](https://github.com/KMSiam/NexMess/actions/workflows/ci.yml)

---

## 📸 Website Landing Page Preview

![NexMess Public Landing Page Preview](docs/NexMess_Report/01_landing.png)

---

## 🏛️ 3-Tier System Architecture

NexMess is designed as a cloud-native 3-tier application:

1. **Client Presentation Tier (SPA & PWA)**: React 19, TypeScript, Tailwind CSS v4, Zustand 5 client stores, and Service Worker offline caching.
2. **Backend-as-a-Service Tier (Supabase BaaS & Edge Functions)**: Supabase Authentication (OAuth & PKCE), Realtime WebSocket channels, Storage buckets, and Deno Edge Functions (Multi-tier Google Gemini AI + OpenRouter free failover, Exa/Tavily cached live web search, Web Push, and Resend email).
3. **Database Tier (Managed PostgreSQL)**: Row Level Security (RLS) policies per mess workspace, automated SQL cut-off triggers, cached market price lookups, and ACID-compliant transactional accounting ledgers.

![NexMess 3-Tier System Architecture Diagram](docs/NexMess_Report/system_architecture.png)

---

## ✨ Core Features & Technical Highlights

- 🍽️ **Daily Meal Tracker & Live Cut-Off Countdown** — Log daily meals (lunch, dinner) and guest meals with timezone-aware (`Asia/Dhaka`, UTC+6) automatic cut-off locks (10:00 AM lunch / 4:00 PM dinner), live remaining countdown pills (`MealSelector` & `MealsPage`) with `<60m` urgency alerts, and Manager Override RPCs for historical edits.
- 💰 **Dynamic Meal Rate, 5-Tab Finance Suite, Voice Logger & Quick Calculator**:
  - **Expenses Tab + Voice-to-Bazaar Logger**: Itemized daily grocery/bill costs with client-side compressed receipt photo uploads, plus **Voice-to-Bazaar Logger** (`VoiceBazaarPanel`) supporting spoken audio (`MediaRecorder` + optional `SpeechRecognition`) or pasted text in **Bengali, Banglish, or English** to auto-extract items, quantities, category, and total amount.
  - **Deposits Tab**: Member payments with dual-sided Member Confirmation & Manager verification workflows.
  - **Fixed Costs Tab**: Shared utility expenses (apartment rent, Wi-Fi, maid/cook, gas) split evenly across active members in the month.
  - **Summary & History Tabs + AI Executive Summary PDFs**: Dependency-free **Visual Spending Breakdown**, live member balances, greedy debt settlement recommendations, automated monthly ledger archives, and one-click **vector PDF statements** (`jsPDF` & `jspdf-autotable`) reconciling bazaar vs. other shared expenses alongside a manager-cached **AI Executive Summary** card (with deterministic fallback if offline).
  - **Floating Quick Calculator**: Built-in finance calculator widget (`FinanceCalculator`) with per-member equal split (`÷ members`) and calculation history.
- 🤖 **Dual-Thread NexMessAI Co-Pilot, Live Market Search & Public Landing Sandbox**:
  - **Shared Mess vs. Personal AI Chats**: Split `/nexmess-ai` into two RLS-isolated threads with independent 20-message retention — **Shared Mess** (default tab: 7:00 AM BST daily bazaar briefings, Exa/Tavily cached local prices, shared recipes/lists) and **Personal** (private 1-on-1 `[YOU]` balance/meal Q&A, Clear Chat, and confirmable Co-Pilot actions).
  - **Natural-Language Action Co-Pilot**: Resilient multi-tier AI (`gemini-3.5-flash-lite` primary, Gemini model/key rotation, OpenRouter free failover) converting EN/Banglish/BN requests in Personal mode into **confirm-before-save action cards** (`toggle_meal`, `add_expense`, manager-only `post_notice` and `assign_bazaar`) validated against server-authoritative Asia/Dhaka clock cut-offs (`10:00 AM` / `4:00 PM`) and member RBAC.
  - **Public "Try NexMessAI" Sandbox**: Guest-friendly interactive demo on the landing page (`TryNexMessAIWidget`) with high-contrast UX, sample Dhaka mess presets, read-only price cache lookups, and per-IP/global rate limiting.
- 🛒 **Marketplace & Rotating Bazaar Roster** — Shared household shopping workflow combined with an automated 7-day round-robin bazaar duty calendar and timezone-accurate Today/Tomorrow dashboard badges.
- 🍲 **Meal Routines & Weekly Preferences** — Day-by-day weekly menu planner mapped to localized food names and category icons.
- 💬 **Real-Time Roommate Chat with `@ai` / `@nexmess` Mentions** — Instant group messaging room with compressed photo attachments, emoji reactions, 15-message continuous scroll-up pagination, and inline **`@ai` / `@nexmess` assistant replies** rendered in Markdown (`ChatBubble` + `MarkdownRenderer`).
- 🔗 **One-Tap Invite Links (`/join/:code`) & Multi-Tenant Lifecycle** — Create a mess with optional location (`CreateMessPage`) or invite roommates via code (`NEX-XXXX`), clickable `/join/:code` invite links preserved across sign-up/OAuth/onboarding, a native OS **Share** sheet (`navigator.share` with clipboard fallback), and atomic `leave_or_remove_member()` departure handling with automatic manager ownership transfer and future meal/bazaar duty cleanup.
- 🌐 **Full Bilingual EN/BN Localization & Localized Notifications** — Seamless English and Bengali UI switching (`en.json` / `bn.json`), localized digits (`toBengaliDigits`), self-hosted **Inter**, **Hind Siliguri**, and **Noto Sans Bengali** fonts, dynamically localized notification alerts (`notifications.ts`), and synchronized light/dark themes.
- 🗜️ **Automatic Client-Side Image Compression** — Lightweight HTML5 Canvas resizing/WebP compression (`fileValidator.ts`) before uploads across profile avatars, mess avatars, expense receipts, and chat images to save mobile bandwidth and storage.
- 📲 **Installable PWA & Web Push Notifications** — Progressive Web App with Workbox service worker caching and automated background Web Push alerts.
- 🛡️ **Hardened RLS, Auth Lifecycle & Observability** — Multi-tenant PostgreSQL Row Level Security (`security_hardening_v2_9_0.sql`, `dual_market_ai_chats_v2_24.sql`, `fix_verification_rls_v2_24.sql`, and `optimize_member_leave_v2_24.sql` locking `meals UPDATE` to active members), self-service **Change Email** (`Settings → Profile`) with password/recovery detection (`has_user_password()`), stale OAuth identity unlinking (`provider`/`providers` sync), older session revocation & `AuthCallbackPage` revoked-session guard, manager `email_changed` alerts, Google `prompt=select_account` picker, 30-day account purge anonymization (`soft_delete_account.sql`), `online`/`visibilitychange` membership sync, insert-before-deactivate notices & receipt storage rollback, `sanitizeAppError` error masking, strict CSP & security headers in `vercel.json`, SEO/LLM metadata (`public/llms.txt`), **Sentry** error tracking, and **PostHog** analytics.

---

## 🛠️ Technology Stack Matrix

| Architecture Layer | Technology / Framework | Role & Key Benefit |
| :--- | :--- | :--- |
| **Frontend UI** | **React 19 & TypeScript 5.7** | Fast responsive UI updates, strict type checking, clean modular components |
| **Styling & Typography** | **Tailwind CSS v4, Lucide & Fontsource** | Sage Green design system, dark/light themes, self-hosted Inter & Hind Siliguri fonts |
| **State & Validation** | **Zustand 5 & Zod 4** | Persisted client state stores and strict client-side schema validation |
| **Localization** | **i18next & react-i18next** | Complete English/Bengali UI, date/number formatting, and notification localization |
| **Backend & Database**| **Supabase Cloud PostgreSQL** | Hardened RLS policies, `SECURITY DEFINER` RPCs, triggers, Realtime, and Storage |
| **AI Infrastructure** | **Google Gemini AI, OpenRouter & Exa/Tavily** | Multi-tier resilient AI routing, dual Shared/Personal RLS-isolated threads, multimodal voice-to-bazaar parsing, confirmable Co-Pilot actions, PDF summaries, `@ai` chat replies, cached local bazaar prices, and public landing sandbox |
| **Document Engine** | **jsPDF & AutoTable** | Client-side vector PDF statement compilation and instant downloads |
| **PWA & Offline** | **Vite PWA Plugin & Workbox** | Installable home-screen web app with custom service worker caching |
| **Routing & Motion** | **React Router DOM 7 & Framer Motion** | Smooth page transitions, animated modals, public `/join/:code` invite route, and guards |
| **Observability** | **Sentry 11 & PostHog** | Automated client crash reporting with PII masking and product analytics |

---

## 👑 Role-Based Access Control (RBAC)

NexMess enforces strict permission boundaries between **Mess Managers** and **Mess Members**:

| Feature / Module | Mess Member | Mess Manager (Admin) |
| :--- | :---: | :---: |
| **View Dashboard & Balance** | ✅ Read-only | ✅ Full Access |
| **Log Personal & Guest Meals** | ✅ (Before Cut-off) | ✅ (Before Cut-off) |
| **Manager Meal Override (Past Dates / Others)** | ❌ Blocked | ✅ Full Edit Authority |
| **View Shared Finance & Summaries** | ✅ Read-only | ✅ Full Access |
| **Log Grocery Expense & Receipt** | ✅ Allowed | ✅ Edit / Delete Any |
| **Submit Deposit Payment** | ✅ Submit for Approval | ✅ Verify & Approve |
| **Manage Fixed Utility Bills (Rent/Wi-Fi)**| ❌ Blocked | ✅ Add / Edit / Mark Paid |
| **Export Monthly PDF Report** | ✅ Download | ✅ Generate & Archive |
| **Bazaar Roster Duty** | ✅ View Schedule | ✅ Auto-Assign & Swap Dates |
| **Notice Board Announcements** | ❌ Read-only | ✅ Publish & Pin Notices |
| **Approve / Reject New Join Requests** | ❌ Blocked | ✅ Full Authority |
| **Mess Settings & Delete Workspace** | ❌ Blocked | ✅ Full Authority (Danger Zone) |

---

## 📁 Repository & Project Structure

```
NexMess/
├── .env.example             # Environment variable template for new setups
├── .github/workflows/       # GitHub Actions CI pipeline (lint, type-check, test, build)
├── AGENTS.md                # Workspace release, version-bump, and verification rules
├── docs/                    # Project documentation, management & showcase reports
│   ├── NexMess_Report/      # Complete Showcase Report & Media Assets
│   │   ├── NexMess_Report.pdf   # Complete Project Showcase PDF Report
│   │   ├── NexMess_Report.html  # Standalone Interactive Web Showcase Report
│   │   ├── 01_landing.png ... 14_terms_of_service.png
│   │   └── system_architecture.png
│   ├── NexMess_Project_Report_seu.pdf # Full Project Report PDF
│   ├── PROGRESS.md          # Development progress log & pending rollout checklist
│   ├── ROADMAP.md           # Commercialization & production scale roadmap
│   └── SECURITY.md          # Security policy & vulnerability reporting
├── e2e/                     # Playwright end-to-end smoke tests
├── public/                  # Static assets, PWA icons, OG image, robots.txt, sitemap.xml, llms.txt
├── scripts/                 # Utility scripts (e.g. generate-vapid-keys.mjs)
├── sql/                     # PostgreSQL database schemas, triggers & RLS migrations
│   ├── market_ai_assistant.sql      # AI chat table & triggers
│   ├── dual_market_ai_chats_v2_24.sql # Dual Shared/Personal AI thread scope, RLS & 20-msg retention
│   ├── email_change_notification_v2_25.sql # Email-change manager alerts, OAuth unlink, session cleanup & has_user_password()
│   ├── fix_verification_rls_v2_24.sql # Blocks stale left-member managers from viewing verification docs
│   ├── market_price_cache_v2_20.sql # Persistent L2 cache for Exa/Tavily live market prices
│   ├── meal_cutoff_trigger.sql      # Automated cut-off enforcement
│   ├── monthly_reports.sql          # Monthly report calculation functions
│   ├── notification_system_v2_17.sql # Localized notification templates & delivery pipeline
│   ├── notification_high_signal_events_v2_18.sql # Selective high-signal push notification triggers
│   ├── optimize_member_leave_v2_24.sql # Atomic leave_or_remove_member() RPC, manager transfer & Dhaka boundary alignment
│   ├── push_subscriptions.sql       # Web Push subscriptions table
│   ├── rls_audit.sql                # RLS security verification audit
│   ├── secure_polish_migrations.sql # Storage buckets & verification policies
│   ├── security_hardening_v2_9_0.sql # Hardened RLS policies, invite RPC, search_path & guards
│   └── soft_delete_account.sql      # 30-day grace-period account deactivation & anonymized pg_cron purge
├── src/
│   ├── assets/              # Brand logo & icon SVGs
│   ├── components/          # Reusable UI components (AppLayout, PublicHeader, MarkdownRenderer, Modals, etc.)
│   ├── guards/              # Route protection guards (AuthGuard, GuestGuard, OnboardingGuard)
│   ├── hooks/               # Custom React hooks (useDashboardData, useFinanceData, useSEO, etc.)
│   ├── lib/                 # Supabase client, AI client/action/PDF helpers, canvas compression, i18n & core unit tests (27 total suites)
│   ├── locales/             # i18n translation dictionaries (en.json, bn.json)
│   ├── pages/               # App pages (landing + AI demo, auth, dashboard, meals, finance + voice logger, market, NexMessAI, chat + @ai, mess, settings, etc.)
│   ├── stores/              # Zustand stores (authStore, messStore, themeStore)
│   └── types/               # TypeScript interfaces & database definitions
├── supabase/
│   └── functions/           # Supabase Deno Edge Functions
│       ├── market-assistant/        # Modular Gemini/OpenRouter AI suite v29 (dual chat, Co-Pilot, voice, PDF summary, @ai chat, public demo, Exa/Tavily search)
│       ├── send-push/               # Web Push dispatcher
│       ├── send-feedback-email/     # User feedback email delivery via Resend
│       └── morning-reminder/        # Automated morning meal & AI bazaar briefing cron
├── index.html               # Main HTML entry point
├── package.json             # NPM dependencies and project scripts
├── README.md                # Main repository guide & setup instructions
├── vercel.json              # Vercel SPA rewrites, security headers, CSP & cache rules
└── vite.config.ts           # Vite build configuration with PWA plugin
```

---

## 🚀 Complete Step-by-Step Installation & Setup Guide

Follow this comprehensive guide to set up and run NexMess on your local machine or deploy it to production.

### Prerequisites

Make sure you have the following installed on your machine:
- **Node.js**: `v18.0.0` or higher ([Download Node.js](https://nodejs.org/))
- **Package Manager**: `npm` (comes with Node.js), `yarn`, or `pnpm`
- **Git**: Installed and configured ([Download Git](https://git-scm.com/))
- **Supabase Account**: A free account at [Supabase.com](https://supabase.com/)

---

### Step 1: Clone the Repository

Clone the project to your local machine and navigate into the project folder:

```bash
git clone https://github.com/KMSiam/NexMess.git
cd NexMess
```

---

### Step 2: Install Dependencies

Install all required frontend dependencies:

```bash
npm install
```

---

### Step 3: Configure Environment Variables

1. Copy the environment configuration template:
   ```bash
   cp .env.example .env
   ```
2. Open `.env` in your text editor. You will see:
   ```env
   # Supabase Configuration (Required)
   VITE_SUPABASE_URL=https://your-project-id.supabase.co
   VITE_SUPABASE_ANON_KEY=your-supabase-anon-key

   # Web Push Configuration (Optional)
   VITE_VAPID_PUBLIC_KEY=your-vapid-public-key

   # Observability & Telemetry (Optional - Phase 1)
   VITE_SENTRY_DSN=your-sentry-dsn
   VITE_POSTHOG_KEY=your-posthog-key
   VITE_POSTHOG_HOST=https://us.i.posthog.com
   ```
3. Replace the placeholder values with your actual project credentials (explained in Step 4 below).

---

### Step 4: Supabase Cloud Database & Authentication Setup

#### 1. Create a Supabase Project
1. Go to [https://supabase.com/dashboard](https://supabase.com/dashboard) and sign in.
2. Click **New Project**, choose an organization, name your project (e.g. `nexmess-dev`), set a secure database password, and select your preferred region.

#### 2. Get Your API Credentials
1. In your Supabase Dashboard, go to **Project Settings** (gear icon) -> **API** (or **Data API**).
2. Copy the **Project URL** and paste it as `VITE_SUPABASE_URL` in your `.env`.
3. Copy the **anon / public** API key and paste it as `VITE_SUPABASE_ANON_KEY` in your `.env`.

#### 3. Run Database Migrations (SQL Scripts)
NexMess uses PostgreSQL with Row Level Security (RLS). Run the provided SQL scripts in your Supabase **SQL Editor**:
1. Open the **SQL Editor** tab in Supabase.
2. Execute the migration scripts located in the `sql/` directory:
   - `sql/secure_polish_migrations.sql`: Sets up secure storage buckets (`verifications`, `receipts`) and base RLS policies.
   - `sql/avatars_chat_storage.sql`: Sets up public storage buckets for profile avatars and chat attachments.
   - `sql/meal_cutoff_trigger.sql`: Creates automated database triggers enforcing 10:00 AM / 4:00 PM meal cut-off locks.
   - `sql/market_ai_assistant.sql`: Sets up the table for the AI Market Assistant messages.
   - `sql/dual_market_ai_chats_v2_24.sql`: Adds `visibility` (`'shared' | 'personal'`), `owner_id`, scope-consistency RLS policies, and partitioned 20-message pruning for dual NexMessAI chats.
   - `sql/fix_verification_rls_v2_24.sql`: Updates the `storage.objects` `verifications` `SELECT` policy so managers of a former mess (`status = 'left'`) cannot view or sign a departed member's private identity documents.
   - `sql/optimize_member_leave_v2_24.sql`: Adds atomic `leave_or_remove_member()` RPC with row locking, manager ownership transfer, future meal/duty cleanup, `meals UPDATE` RLS hardening, and `Asia/Dhaka` month-boundary alignment.
   - `sql/soft_delete_account.sql`: Configures 30-day account deactivation and nightly `purge-deleted-users` `pg_cron` anonymization (`Deleted User (<id prefix>)`) with pending join request cleanup.
   - `sql/email_change_notification_v2_25.sql`: Adds `has_user_password()` RPC and `notify_managers_on_email_change()` trigger (`email_changed` manager alerts, stale external OAuth identity unlinking, `raw_app_meta_data` sync, and older session revocation).
   - `sql/market_price_cache_v2_20.sql`: Creates the `market_price_cache` table for 6-hour area-level Exa/Tavily price caching.
   - `sql/push_subscriptions.sql`: Creates the push notification subscription table.
   - `sql/monthly_reports.sql`: Adds calculation routines for monthly ledger statements.
   - `sql/chat_reactions.sql`: Adds emoji reactions for group chat messages.
   - `sql/security_hardening_v2_9_0.sql`: Adds `find_mess_by_code` & `has_mess_capacity` RPCs, hardens RLS (`messes`, `profiles`, `meals` delete cut-off, `deposits`, `mess_members`, `notifications`), pins `search_path`, adds financial CHECK constraints, and tightens RPC permissions.

#### 4. Configure Authentication & Redirect URLs
1. In the Supabase Dashboard, go to **Authentication** -> **URL Configuration**.
2. Set **Site URL** to:
   - Development: `http://localhost:5173`
   - Production: `https://your-domain.com` (or `https://nexmess.shop`)
3. Add the following to **Redirect URLs**:
   - `http://localhost:5173/auth/callback`
   - `http://localhost:5173/**`
   - `https://your-domain.com/auth/callback` (for production)

#### 5. Verify Storage Buckets
Ensure the following storage buckets exist under **Storage** in Supabase:
- `avatars` (Public: **Yes**, max 2 MB, image MIME types) — User and mess profile photos.
- `chat-media` (Public: **Yes**, max 5 MB, image MIME types, protected by RLS) — Group chat image attachments.
- `receipts` (Public: **Yes**, max 5 MB, image MIME types, protected by RLS) — Expense bill receipts.
- `verifications` (Public: **No**, max 2 MB, image MIME types, signed URLs protected by RLS) — Member identity verification documents.

---

### Step 5: Web Push Notifications Setup (Optional)

If you wish to enable browser Web Push notifications:
1. Run the key generator script:
   ```bash
   node scripts/generate-vapid-keys.mjs
   ```
2. Copy the generated `VITE_VAPID_PUBLIC_KEY` into your client `.env` file.
3. Save the private key and subject for your Supabase Edge Function (see Step 6).

---

### Step 6: Supabase Edge Functions & AI Assistant (Optional)

NexMess includes edge functions in `supabase/functions/`:
- `market-assistant` (`v29`): Powers NexMessAI (dual Shared Mess & Personal chats, server-authoritative Asia/Dhaka Action Co-Pilot, manager-only `generate_daily_update` & PDF `force_refresh`, Voice-to-Bazaar parser, PDF Executive Summary, `@ai` group chat replies, and public landing sandbox) using **Google Gemini AI** + OpenRouter failover.
- `send-push`: Sends Web Push notifications to subscribed devices.
- `send-feedback-email`: Sends user feedback emails via **Resend**.
- `morning-reminder`: Cron worker for morning meal reminders.

#### Setting Edge Function Secrets
Set the secrets via the Supabase Dashboard (**Edge Functions** -> **Secrets**) or via the Supabase CLI:

```bash
# Google Gemini API Key for NexMess AI (Primary Free Tier: gemini-3.5-flash-lite)
supabase secrets set GEMINI_API_KEY=your-gemini-api-key

# OpenRouter API Key for Automatic Free AI Failover (openrouter/free)
supabase secrets set OPENROUTER_API_KEY=your-openrouter-api-key

# Exa & Tavily API Keys for Cached Live Local Market Prices (Free Tier)
supabase secrets set EXA_API_KEY=your-exa-api-key
supabase secrets set TAVILY_API_KEY=your-tavily-api-key

# Resend API Key for Feedback Emails
supabase secrets set RESEND_API_KEY=your-resend-api-key

# Web Push VAPID credentials
supabase secrets set VAPID_PUBLIC_KEY=your-vapid-public-key
supabase secrets set VAPID_PRIVATE_KEY=your-vapid-private-key
supabase secrets set VAPID_SUBJECT=mailto:support@nexmess.shop

# Deploy Edge Functions
supabase functions deploy market-assistant
supabase functions deploy send-push
supabase functions deploy send-feedback-email
supabase functions deploy morning-reminder
```

> **Note:** A Google Gemini API key can be generated for free at [https://aistudio.google.com/](https://aistudio.google.com/).

---

### Step 7: Observability & Cloudflare DDoS Shield (Phase 1)

#### 1. Sentry Crash Reporting (Optional)
1. Create a free account at [sentry.io](https://sentry.io/).
2. Create a **React** project and copy your **DSN**.
3. Set `VITE_SENTRY_DSN` in your `.env`. If left empty, Sentry gracefully defaults to local console logging in development.

#### 2. PostHog Product Analytics (Optional)
1. Create a free account at [posthog.com](https://posthog.com/).
2. Copy your **Project API Key** and set `VITE_POSTHOG_KEY` and `VITE_POSTHOG_HOST` in `.env`.
3. PostHog automatically tracks route navigation pageviews and conversion funnels (`mess_created`, `meal_toggled`, `expense_added`, etc.).

#### 3. Cloudflare DNS & Security Proxy
1. Add your custom domain (e.g. `nexmess.shop`) to Cloudflare (Free Tier).
2. Point your registrar nameservers to Cloudflare.
3. In Cloudflare Dashboard -> **SSL/TLS**, set encryption mode to **Full (Strict)**.
4. Enable **Bot Fight Mode** and **Always Use HTTPS** to shield the API from scrapers and DDoS traffic.

---

### Step 8: Run the Local Development Server

Start the Vite development server:

```bash
npm run dev
```

Open your browser and navigate to **[http://localhost:5173](http://localhost:5173)**. You will see the NexMess landing page!

---

### Step 9: Build for Production & Preview

To build an optimized production bundle:

```bash
# Compile TypeScript and build production assets with Vite
npm run build

# Preview the production build locally
npm run preview
```

---

## 📜 Available NPM Scripts

| Script | Command | Purpose |
| :--- | :--- | :--- |
| `npm run dev` | `vite` | Starts local hot-reloading dev server at `http://localhost:5173` |
| `npm run build` | `tsc -b && vite build` | Type-checks codebase and builds minified production bundle in `dist/` |
| `npm test` | `vitest run` | Runs all 171 unit tests across 27 suites (AI chat/actions/features/router/search/context, landing AI widget, PDF reports, finance, calculator, chat, cutoff, invite, changeEmail, messStore, i18n, compression, notifications, version, security & analytics) |
| `npm run test:watch` | `vitest` | Runs Vitest in interactive watch mode for live test-driven development |
| `npm run test:coverage`| `vitest run --coverage` | Generates detailed code test coverage reports |
| `npm run test:e2e` | `playwright test` | Runs Playwright browser end-to-end smoke & navigation test suite |
| `npm run preview` | `vite preview` | Locally serves and previews the production build from `dist/` |
| `npm run lint` | `eslint .` | Runs ESLint 10 to check code quality and catch syntax issues |
| `npm run type-check`| `tsc --noEmit` | Validates all TypeScript types across the codebase |
| `npm run format` | `prettier --write .` | Automatically formats all TypeScript, JSX, CSS, and Markdown files |
| `npm run format:check`| `prettier --check .` | Checks for formatting discrepancies against Prettier rules |
| `npm run analyze` | `vite build --mode analyze` | Analyzes bundle sizes and visualizes chunk dependencies |

---

## 📖 Documentation & Project Showcase Reports

All project management notes, security documentation, and showcase reports are organized inside [`docs/`](./docs/):

- **Download / View Showcase Report (PDF)**: **[docs/NexMess_Report/NexMess_Report.pdf](./docs/NexMess_Report/NexMess_Report.pdf)**
- **Interactive Web Showcase Guide**: **[docs/NexMess_Report/NexMess_Report.html](./docs/NexMess_Report/NexMess_Report.html)**
- **Full Project Report (PDF)**: **[docs/NexMess_Project_Report_seu.pdf](./docs/NexMess_Project_Report_seu.pdf)**
- **Development Progress Log**: **[docs/PROGRESS.md](./docs/PROGRESS.md)**
- **Commercialization & Production Roadmap**: **[docs/ROADMAP.md](./docs/ROADMAP.md)**
- **Security Policy**: **[docs/SECURITY.md](./docs/SECURITY.md)**

---

## 📄 License & Attribution

This project is built and maintained by **[KMSiam](https://github.com/KMSiam)**. All rights reserved.
Developed with React 19, TypeScript, Tailwind CSS v4, and Supabase.
