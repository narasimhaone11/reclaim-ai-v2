# Engineering evaluation

The supplied project specification describes the expected lifecycle. It does not identify itself as the official PromptWars × NIAT problem statement or rubric. Confirm the official requirements before submission. The trace below covers the supplied project brief.

## Requirement trace

| Requirement | Implementation | Verification | Limit |
| --- | --- | --- | --- |
| Google identity and session | `AuthContext.tsx`, `firebaseTokenVerifier.ts`, `auth.ts` | Signed-token test cases and Firebase Auth emulator accounts | Live Google sign-in requires authorized deployment domains |
| Lost and found reporting | `FoundItemFlow.tsx`, `LostItemFlow.tsx`, `reports.routes.ts` | Browser and emulator saved a zero-photo lost report and a found report with an image; concurrent replay kept one report | Browser uses an isolated test session |
| Multimodal understanding | `geminiService.ts`, `ai.routes.ts`, `evidenceAgent.ts` | Tested validated contracts, missing key, simulated provider quota failure, and manual reporting | No live Gemini key or real multimodal output measurement |
| Evidence-based matching | `matchingAgent.ts`, `investigationAgent.ts`, `firestore.indexes.json` | 10 labeled deterministic pairs; emulator scenario created a match from text and a found photo | Dataset measures deterministic ranking on fixtures and cannot validate live visual comparison or population-level accuracy |
| Investigation and notifications | `orchestrator.ts`, `notificationAgent.ts` | Awaited investigation persisted a job and delivered owner notification in emulator; report and notification writes use deduplication keys | A terminated instance can leave an incomplete job; no durable queue |
| Ownership and handover | `verificationAgent.ts`, `recoveryAgent.ts`, `sealedVerification.ts`, `firestore.rules` | Emulator verified restricted evidence, finder approval, a single winning code redemption, and owner handover confirmation; mocked integration covers incorrect and expired codes and competing claims | Live IAM and deployed rules must be verified before public release |
| Cloud deployment and submission | `vercel.json`, `api/[...path].ts`, `DEPLOYMENT.md`, `DEMO.md` | Local production build and API entry tests | Live Vercel deployment and runtime credential verification are pending |

## Seven factors

| Factor | Readiness | Evidence and remaining gap |
| --- | --- | --- |
| Code quality | Verified | TypeScript check, Firestore rules lint, Vite build, typed API and orchestrator. Runtime dependency list excludes the build and lint tools. |
| Security | Partially verified | Forged tokens and cross-user API access are rejected. Emulator verifies single-use handover and role separation. Trusted transitions use the configured server identity. Direct simulated client writes are denied in the emulator. Live security configuration remains unverified. |
| Efficiency | Partially verified | Active candidate query with bounded category filtering, shortlist capped at five, cached extraction, and optimized private uploads. No live Gemini token or latency measurements. |
| Testing | Partially verified | 55 Node test cases, 53 passed and two live Gemini checks skipped. Scoped browser form and Firebase emulator workflow checks passed. No live Vercel tests or coverage estimate. |
| Accessibility | Partially verified | Chromium showed no horizontal overflow or tagged axe findings on the landing screen at 375, 768 and 1440 CSS pixels. Keyboard skip navigation reached the main landmark on all three widths. A full manual WCAG 2.2 AA and assistive technology audit remains. |
| Google services | Partially verified | Firebase Auth and Firestore emulator cover the complete lifecycle. Live Gemini, live Google OAuth and Vercel deployment remain pending. |
| Problem alignment | Partially verified | Reporting, matching, notification, review and handover exercised in the isolated workflow. Official organizer requirements were unavailable. |

## Investigation and measurements

The original application blindly parsed API responses as JSON. Standalone Vite returned an HTML SPA response on API GETs and an empty 404 on the original report and image POST endpoints. Unregistered Express API POSTs could also return HTML. The current stack routes APIs before static fallback and rejects unexpected response bodies in the client. The original deployed network response was unavailable for attribution.

Photo identification could fail before the Gemini call if the upload reached the wrong server. The previous hardcoded model was unverified, and this workspace had no live key. The current photo path uses a configurable documented model, server-side authentication, timeouts, validation and manual fallback. The emulator deliberately exercises missing credentials and a simulated quota error.

Measured locally in the Cloud workspace:

- JavaScript assets total 1,052,489 bytes across all generated chunks, or 309,599 bytes gzip-compressed in aggregate. This is the full route asset set.
- The health endpoint returned a median of 3.42 ms and p95 of 39.53 ms over 30 sequential loopback requests after warm-up.
- A concurrent found report submission through the completed deterministic investigation took 966 ms in one isolated Firestore emulator run.
- The existing labeled dataset had six positive and four negative cases, with zero false positives and zero false negatives at its configured threshold. These are fixture results.
- Live Gemini timings and production Firestore operation counts remain unmeasured.

## Release security decision

Trusted match, alert creation, claim, recovery, lock and terminal marker writes use the server identity. Rules deny those writes over ordinary Firebase sessions. Reads continue to use verified user tokens. The emulator test verifies that the API can complete the workflow and the owner cannot directly set finder-side confirmation fields. The Vercel runtime credentials, the active live rules, and the stable sealing secret need a live smoke test before deployment is verified.

A pattern scan of tracked content and local history found no private keys, obvious server API keys, access tokens, or service account key fields. The Firebase web client configuration is public by design. Bun’s advisory audit reported no entries. These checks cover known patterns and advisories and do not replace the release security review.

**Submission status: READY AFTER CONFIGURATION.** Verify the trusted-write IAM and rules rollout, configure authorized domains and server secrets, run live Gemini and Firebase checks in staging, obtain the official statement, and verify the Vercel project and repository settings. See [deployment](DEPLOYMENT.md) and [demonstration materials](DEMO.md).
