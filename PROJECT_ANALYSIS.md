# Digital Slam Book - Full Analysis and Startup Guide

## 1. Executive Summary

This project is a feature-rich Express + SQLite web application that implements a digital slam book platform with QR sharing, moderation, analytics, onboarding, gamification, media uploads, and export capabilities.

The current codebase is in strong MVP+ state and is suitable for:

- College/friend-circle memory capture use cases.
- Pilot deployment to small-to-medium user groups.
- Incremental hardening toward production scale.

## 2. Current Tech Stack

- Runtime: Node.js
- Framework: Express
- View layer: EJS templates
- Database: SQLite via better-sqlite3
- Auth/session: express-session + bcryptjs
- QR generation: qrcode
- PDF export: pdfkit
- File uploads: multer
- Email notifications (optional): nodemailer
- Env config: dotenv
- Testing: Jest + Supertest

## 3. Implemented Feature Inventory

### Core product flow

1. Signup/Login/Logout with session-based auth.
2. User profile and privacy settings.
3. Public slam form per user at `/u/:username`.
4. QR/link sharing from dashboard.
5. Slam response capture and dashboard review.

### Groups

1. Group creation and join by invite code.
2. Group tagging on slam submission.
3. Group display in dashboard.

### Moderation + safety

1. Blocked-word auto-flagging.
2. Manual report flow.
3. Reports review page.
4. Report resolution (approve/reject/dismiss).
5. Response status lifecycle: pending, approved, rejected, flagged.

### Anti-spam and abuse control

1. One submission per logged-in user per target profile.
2. One submission per device fingerprint for anonymous flow.
3. Owner override to reset submitter slot.
4. Rate limiting for signup/login/submission.
5. CAPTCHA support:
   - Math fallback mode.
   - Cloudflare Turnstile mode.

### Engagement and UX

1. Notification center with read/unread actions.
2. Timeline page for approved memories.
3. Dashboard analytics and filters.
4. AI-style summary endpoint and dashboard refresh action.
5. Smart prompt generator endpoint + form integration.
6. Gamification (XP, streaks, badges).
7. First-time onboarding tour with replay.

### Export and media

1. TXT export of approved entries.
2. Scrapbook-style PDF export.
3. Optional media upload (image/audio) and dashboard preview.

## 4. Data Model Overview

Main tables:

- users
- responses
- groups_data
- group_members
- reports
- notifications
- rate_limits

Important data notes:

1. Database path is configurable with `DB_PATH` for testing/deployment isolation.
2. Uploads are stored on disk under `uploads/` and served from `/uploads`.
3. `responses` includes moderation, anti-spam, and media metadata fields.

## 5. API and Page Surface

### Key pages

- `/` landing
- `/signup`
- `/login`
- `/dashboard`
- `/u/:username` (public slam form)
- `/timeline`
- `/notifications`
- `/reports`

### Key endpoints

- `/api/insights/me`
- `/api/smart-prompts`
- `/export/txt`
- `/export/pdf`
- report resolution and moderation POST routes

## 6. Testing Status

Automated tests exist in `tests/app.test.js` and currently cover:

1. Landing route availability.
2. Signup validation.
3. Smart prompts authenticated API access.
4. Duplicate submission prevention.
5. Login rate-limit behavior.

Broader test strategy is documented in `TEST_PLAN.md` including unit, integration, e2e, security, performance, and UAT matrices.

## 7. Code Quality and Bug Notes

### Fixed during analysis

1. Corrected schema foreign key reference in `db.js`:
   - `responses.group_id` now references `groups_data(id)` in table creation definition.

### Remaining considerations

1. Existing SQLite databases created before schema fix will keep old constraints until migrated/rebuilt.
2. In-memory/SQLite rate limit works for single-instance deployments; distributed deployments should use Redis.
3. Email notifications require SMTP env configuration and per-user opt-in.
4. Turnstile mode requires valid site/secret pair and correct domain setup.

## 8. How to Start the App (Local)

### Prerequisites

1. Node.js 18+ (recommended LTS).
2. npm.

### Steps

1. Open terminal in project root.
2. Install dependencies:

```bash
npm install
```

3. Create env file:

- Copy `.env.example` to `.env`
- Generate and set `SESSION_SECRET` (see Section 9 below)

4. Start app:

```bash
npm start
```

5. Open browser:

- `http://localhost:3000`

### Development mode (auto-reload)

```bash
npm run dev
```

## 9. Environment Setup (Detailed)

This section explains how to generate env values and configure optional providers.

### 9.1 Copy env template

In PowerShell:

```powershell
Copy-Item .env.example .env
```

### 9.2 Generate a strong SESSION_SECRET

Use one of these options.

Option A (PowerShell, no extra tools):

```powershell
[Convert]::ToBase64String((1..64 | ForEach-Object { Get-Random -Maximum 256 }))
```

Option B (Node):

```powershell
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
```

Paste output into:

```env
SESSION_SECRET=PASTE_GENERATED_VALUE
```

### 9.3 Choose CAPTCHA mode

1. Math CAPTCHA (default, easiest):

```env
CAPTCHA_MODE=math
```

2. Cloudflare Turnstile (recommended for production):

```env
CAPTCHA_MODE=turnstile
TURNSTILE_SITE_KEY=your_site_key
TURNSTILE_SECRET_KEY=your_secret_key
```

How to get Turnstile keys:

1. Go to Cloudflare dashboard.
2. Open Turnstile and create a new site.
3. Add your domain (for local dev include localhost entries if supported).
4. Copy Site Key and Secret Key into `.env`.

### 9.4 Configure SMTP (optional email notifications)

If you want email alerts for slam/report events, fill:

```env
SMTP_HOST=smtp.yourprovider.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your_user
SMTP_PASS=your_password_or_app_password
SMTP_FROM=no-reply@yourdomain.com
```

Notes:

1. For Gmail/Outlook, use app passwords where required.
2. Keep `SMTP_SECURE=false` for STARTTLS on 587.
3. Use `SMTP_SECURE=true` for implicit TLS (commonly port 465).
4. Users still need to enable `email_notifications` in dashboard profile settings.

### 9.5 Optional advanced env values

```env
PORT=3000
NODE_ENV=development
DB_PATH=./slambook.db
```

Use `DB_PATH` to isolate environments (for example staging/test database files).

### 9.6 Recommended .env examples

Minimal local setup:

```env
PORT=3000
NODE_ENV=development
SESSION_SECRET=your_generated_secret
CAPTCHA_MODE=math
```

Production-oriented setup:

```env
PORT=3000
NODE_ENV=production
SESSION_SECRET=your_generated_secret
CAPTCHA_MODE=turnstile
TURNSTILE_SITE_KEY=...
TURNSTILE_SECRET_KEY=...
SMTP_HOST=...
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=...
SMTP_PASS=...
SMTP_FROM=...
```

## 10. How to Run Tests

Run once:

```bash
npm test
```

Watch mode:

```bash
npm run test:watch
```

## 11. Production Readiness Checklist (Short)

1. Set `NODE_ENV=production` and strong `SESSION_SECRET`.
2. Configure Turnstile mode (or keep math mode only for internal deployments).
3. Configure SMTP if email notifications are required.
4. Run behind HTTPS reverse proxy.
5. Persist `slambook.db` and `uploads/` storage.
6. Configure backups for database and media files.
7. Review `DEPLOYMENT.md` for full production checklist.
