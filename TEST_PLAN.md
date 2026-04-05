# Digital Slam Book - Test Plan

This document covers unit, integration, system, security, performance, and UAT test scenarios for the current implementation.

## 1. Unit Testing Scope

Focus on isolated behavior:

1. Smart prompts generation.
2. AI insights summary calculation.
3. Gamification score, streak, and badges.
4. Blocked word detection.
5. CAPTCHA validation logic.
6. Rate limit evaluation behavior.

Suggested unit test cases:

1. `UT-001` Smart prompts return teammate-specific content for `relationship=teammate`.
2. `UT-002` AI insights returns neutral/default summary when no responses exist.
3. `UT-003` AI insights returns positive sentiment for high average ratings.
4. `UT-004` Gamification awards `First Pen` after first submission.
5. `UT-005` Gamification awards `On Fire` for 3-day streak.
6. `UT-006` Blocked word detector flags abusive words regardless of case.
7. `UT-007` Math CAPTCHA accepts correct answer.
8. `UT-008` Math CAPTCHA rejects incorrect answer.
9. `UT-009` Rate limiter allows requests below threshold.
10. `UT-010` Rate limiter blocks requests above threshold in active window.

## 2. Integration Testing Scope

Validate route + DB + session behavior end-to-end.

Suggested integration test cases:

1. `IT-001` Signup creates user and redirects to dashboard.
2. `IT-002` Login rejects invalid credentials.
3. `IT-003` Slam submission saves response with status `pending` when approval required.
4. `IT-004` Slam submission auto-flags response when blocked word is present.
5. `IT-005` Duplicate submission from same logged-in user is blocked.
6. `IT-006` Duplicate submission from same device fingerprint is blocked for anonymous flow.
7. `IT-007` Reporting an entry creates report record and marks response flagged.
8. `IT-008` Report resolution `approve` updates report + response status.
9. `IT-009` Report resolution `reject` updates report + response status.
10. `IT-010` Notifications are generated on new slam and moderation actions.
11. `IT-011` Smart prompts API requires auth and returns prompt list.
12. `IT-012` AI insights API requires auth and returns insight payload.

## 3. System / E2E Testing Scope

Run browser-based scenarios from user perspective.

Suggested E2E test cases:

1. `E2E-001` New user onboarding tour appears once and can be replayed.
2. `E2E-002` User shares QR link and another user submits slam successfully.
3. `E2E-003` Owner moderates pending slam and sees update in dashboard.
4. `E2E-004` Owner exports TXT and PDF successfully.
5. `E2E-005` User uploads image with slam and owner can preview image.
6. `E2E-006` User uploads audio with slam and owner can play audio.
7. `E2E-007` Group create/join works using invite code.
8. `E2E-008` Filters (status/group/favorites/search) work as expected.

## 4. Security Testing Scope

1. `SEC-001` Verify route auth enforcement for `/dashboard`, `/reports`, `/api/*` private routes.
2. `SEC-002` Verify rate limiting blocks brute-force login attempts.
3. `SEC-003` Verify CAPTCHA enforcement blocks slam submit when challenge is invalid.
4. `SEC-004` Verify malicious file types are rejected by upload filter.
5. `SEC-005` Verify oversized uploads are rejected.
6. `SEC-006` Verify report resolution is blocked for non-owner users.
7. `SEC-007` Verify session secret is provided via env in production.

## 5. Performance Testing Scope

1. `PERF-001` Measure p95 response time for dashboard under 50 concurrent users.
2. `PERF-002` Measure throughput for slam submit endpoint with and without media uploads.
3. `PERF-003` Validate DB growth impact on dashboard load at 10k responses.
4. `PERF-004` Ensure PDF export completes within acceptable time for 500 entries.

## 6. Regression Testing Scope

Run this set before every release:

1. Auth flow (signup/login/logout).
2. Slam submit flow with captcha.
3. Moderation + report lifecycle.
4. Exports (txt/pdf).
5. Notifications and timeline views.
6. AI summary + smart prompts API.
7. Gamification badges and streak display.

## 7. UAT (User Acceptance) Scenarios

1. `UAT-001` Student can create profile, share QR, and collect 5 entries without help.
2. `UAT-002` User can manage privacy and approval settings confidently.
3. `UAT-003` User can identify and resolve abusive entries from reports page.
4. `UAT-004` User understands dashboard onboarding within one minute.
5. `UAT-005` User can export memories and review timeline smoothly.

## 8. Automated Test Suite Added in Repo

Current automated tests are in:

- `tests/app.test.js`

Coverage currently includes:

1. Landing page render.
2. Signup validation.
3. Authenticated smart prompts API.
4. Duplicate slam submit prevention.
5. Login rate-limit behavior.

## 9. Bug Fixes Included for Testability

1. Server start is now conditional and exports app for tests.
2. DB path is now configurable using `DB_PATH` env for isolated test databases.

## 10. Suggested Next Automation

1. Add branch coverage reports with Jest.
2. Add Playwright E2E suite for browser flows.
3. Add CI pipeline to run tests on every push.
