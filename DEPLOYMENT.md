# Digital Slam Book - Deployment Checklist

This checklist is designed for your current Express + SQLite app with CAPTCHA, uploads, reports, and notification features.

## 1. Pre-deploy code checklist

- [ ] `npm install` runs successfully.
- [ ] `npm start` boots with no runtime errors.
- [ ] You can create account, login, submit slam, moderate entries, and open reports.
- [ ] `/export/pdf` and `/export/txt` both work.
- [ ] Media upload and preview works (image/audio).
- [ ] Rate limiting and CAPTCHA are active.

## 2. Environment setup

1. Copy `.env.example` to `.env`.
2. Set a strong `SESSION_SECRET`.
3. Set `CAPTCHA_MODE`:
   - `math` for fallback mode.
   - `turnstile` for production-grade CAPTCHA.
4. Set `NODE_ENV=production` in production.
5. If app is behind a reverse proxy/load balancer, set `TRUST_PROXY=true`.
6. Use a free `PORT` value (for local use when default 3000 is occupied).
7. If using Turnstile, set:
   - `TURNSTILE_SITE_KEY`
   - `TURNSTILE_SECRET_KEY`
8. Optional email notifications:
   - Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`.

## 3. Security checklist

- [ ] Run behind HTTPS (reverse proxy or platform TLS).
- [ ] Set cookie/session secret from env, not hard-coded.
- [ ] Verify secure cookies in production (`NODE_ENV=production`, `TRUST_PROXY=true` behind proxy).
- [ ] Restrict upload size and MIME types (already in app; keep as-is or stricter).
- [ ] Keep blocked words list and moderation settings reviewed regularly.
- [ ] Backup `slambook.db` on a schedule.
- [ ] Protect the uploads directory with regular malware scanning in production if available.

## 4. Data and storage planning

Current storage behavior:
- SQLite file: `slambook.db`
- Media files: `uploads/`

Production recommendations:
- Mount persistent disk/volume for DB + uploads.
- If scaling to multiple app instances, move media to object storage and DB to managed Postgres/MySQL.

## 5. Runtime process management

Use one of:
- PM2
- systemd service
- container runtime (Docker)

Minimum health checks:
- Process is running.
- `/` responds.
- Disk free space is healthy (for uploads).

## 6. Suggested deployment options

### Option A: Single VM (fastest)

1. Install Node.js LTS.
2. Clone/copy project.
3. Run `npm install`.
4. Create `.env` from `.env.example`.
5. Start with PM2:
   - `npx pm2 start server.js --name slam-book`
   - `npx pm2 save`
6. Put Nginx in front with HTTPS.

### Option B: Docker (portable)

1. Build image.
2. Mount persistent volume to app folder for DB/uploads.
3. Pass env vars from `.env`.
4. Expose app behind HTTPS ingress.

## 7. Post-deploy smoke tests

- [ ] Signup/login works.
- [ ] Public slam form is reachable.
- [ ] CAPTCHA challenge appears and validates.
- [ ] Duplicate-submission guard works.
- [ ] Report/resolve flow works.
- [ ] Dashboard AI summary refresh works.
- [ ] Email notification is received (if SMTP configured).

## 8. Operations checklist

- [ ] Daily DB backup.
- [ ] Weekly dependency update review.
- [ ] Monthly blocked words and moderation policy review.
- [ ] Log monitoring for abuse/rate-limit spikes.

## 9. Common issues and fixes

1. CAPTCHA fails always:
   - Check `CAPTCHA_MODE` and Turnstile keys.
   - For Turnstile, verify site/secret match your domain.

2. Email not sent:
   - Ensure SMTP env vars are set.
   - Confirm `email_notifications` is enabled for user profile.

3. Uploaded media not visible:
   - Check file permissions for `uploads/`.
   - Confirm reverse proxy is not blocking `/uploads` path.

4. High false positives in moderation:
   - Tune blocked words list and manual moderation process.
