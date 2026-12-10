# Engineering improvement candidate

Changes relative to uploaded f71b7f0 archive:
- Ignore obsolete asynchronous authentication session results and reset roles during account transitions.
- Cancel obsolete private image requests, revoke late object URLs, and refresh on account changes.
- Set private/no-store for API responses, including errors; extend existing API routing regression test.
- Avoid displaying raw exception messages in production error boundary; announce error accessibly.

Validation: full build/typecheck/test suite not executed: dependencies unavailable in offline npm cache, runtime Node 22 rather than project Node 24. Run bun install --frozen-lockfile, bun run lint, bun run test, bun run lint:rules, and bun run build with existing Firebase web configuration before deploying. Test account switching and photo loading manually.

Remaining deployment/security review: existing hardcoded bootstrap admin in server and Firestore rules requires coordinated authorized migration; existing sealed verification fallback to Gemini key or ephemeral seed requires stable dedicated secret and migration of existing sealed data; in-memory rate limits are per instance; Firestore-backed base64 media is a documented constraint. Do not change production credentials or rules blindly. No score increase is guaranteed. Keep original submission unchanged unless organizers authorize updates.
