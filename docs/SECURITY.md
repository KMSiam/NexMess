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

- **Supabase Row-Level Security (RLS)** on all 20 database tables
- **VAPID-based Web Push** — server-side key validation
- **Input sanitization** — message length limits, file type/size validation
- **OAuth 2.0** via Supabase Auth (Google provider)
- **Secure password recovery** flow with email verification
- **Environment variable isolation** — secrets never bundled in client code
- **AI Co-Pilot & Edge Function guardrails** — JWT + approved-membership enforcement on private mess AI endpoints, `market_chat_messages` row-level scope isolation (`visibility` + `owner_id = auth.uid()`, blocking client `is_ai` / `is_daily_update` spoofing via `INSERT` RLS), Asia/Dhaka meal cut-off enforcement (managers only override when explicitly targeting another roommate) & manager RBAC validation on confirmable AI actions (enabled strictly in private Personal mode), authoritative DB snapshot lookup for PDF summaries, and strict per-IP/global rate limiting with read-only price cache access on the public landing AI sandbox
