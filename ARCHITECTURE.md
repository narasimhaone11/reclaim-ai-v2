# Reclaim AI — System Architecture (`ARCHITECTURE.md`)

## 1. Architectural Pattern: Event-Driven Modular Monolith

Reclaim AI uses a single deployable Node.js + TypeScript modular monolith designed for **Google Cloud Run**, separating presentation, API gateway validation, autonomous multi-agent orchestration, Gemini multimodal intelligence, and Firestore persistence.

```text
/
├── server.ts                     # Express + Vite (dev) / Static SPA (prod) entrypoint on :3000
├── src/
│   ├── shared/                   # Pure TypeScript types, case states, domain events & label helpers
│   ├── validation/               # Shared Zod schemas (Client forms + Express middleware + Gemini outputs)
│   ├── server/
│   │   ├── config/               # Environment validation & capability flags
│   │   ├── middleware/           # Auth (Firebase ID token verification), Zod validation, Rate limiting, Error handling
│   │   ├── routes/               # Express HTTP controllers (/api/v1/*)
│   │   ├── agents/               # 6 Specialized Agents + Central Event-Driven Orchestrator
│   │   │   ├── evidenceAgent.ts
│   │   │   ├── matchingAgent.ts
│   │   │   ├── investigationAgent.ts
│   │   │   ├── verificationAgent.ts
│   │   │   ├── notificationAgent.ts
│   │   │   ├── recoveryAgent.ts
│   │   │   └── orchestrator.ts
│   │   ├── services/             # Gemini 4 service, AES-256-GCM sealing, HMAC 6-digit recovery codes, EXIF sanitization
│   │   └── repositories/         # Firestore REST persistence & atomic transaction locks
│   ├── components/               # Reusable UI primitives, StepByStepVerificationCard, ClaimReviewPanel, HandoverStatusCards
│   ├── features/                 # Minimal consumer UI views (Home, Lost, Found, Reports, Matches, Notifications, Admin)
│   ├── services/                 # Typed frontend HTTP & Firebase client adapters
│   ├── lib/                      # Firebase client SDK initialization & Firestore error boundary helpers
│   └── App.tsx                   # React SPA root shell + real-time Firestore notification listener
└── tests/                        # Unit, security, matching, verification, recovery & multi-agent integration tests
```

---

## 2. Multi-Agent Investigation Architecture

- **Central Agent Orchestrator (`src/server/agents/orchestrator.ts`):**
  - Event-driven coordinator reacting to `REPORT_CREATED`, `REPORT_UPDATED`, and `EVIDENCE_ADDED`.
  - Enforces idempotency via `(reportId, reportVersion, eventType)` keys, stale-run guards, terminal/recovered report skipping, and bounded clarification rounds (max 2).
- **Six Coordinated Agents:**
  1. **Evidence Agent (`evidenceAgent.ts`):** Normalizes text/photo signals, reuses cached `mediaAnalysis` records, runs Gemini multimodal extraction (`gemini-4-hydrogen`), seals confidential clues (`AES-256-GCM`) without fabricating unknown secrets, and builds non-PII `matchingProfiles`.
  2. **Matching Agent (`matchingAgent.ts`):** Queries active non-recovered opposite-type profiles (filtering `/recoveredItems` and `/foundClaimsLock`) and shortlists top 5 compatible candidates via deterministic 5-dimension scoring.
  3. **Investigation Agent (`investigationAgent.ts`):** Performs selective Gemini comparison on shortlisted pairs, merges deterministic + AI contradictions, detects ambiguous multi-candidate/low-coverage cases, and generates non-leaking follow-up questions.
  4. **Verification Agent (`verificationAgent.ts`):** Issues step-by-step non-leaking ownership challenges, grades answers semantically (including *"I don't remember"* and optional private proof photos), applies rate limits, progressive cooldowns, 3-attempt lockouts, prompt-injection/fraud flagging, and safe fallback to manual review.
  5. **Notification Agent (`notificationAgent.ts`):** Purely deterministic notification dispatcher (zero LLM calls) with deduplication (`dedupKey` / `relatedEntityId`) and direct navigation targets (`matches` / `reports`), never embedding plaintext recovery codes.
  6. **Recovery Agent (`recoveryAgent.ts`):** Atomically locks `/foundClaimsLock/{foundReportId}` on approval, issues owner-only AES-256-GCM sealed + HMAC-hashed 6-digit recovery codes (24h expiry, 5-attempt lockout, regeneration, revocation), verifies codes in person, requires dual confirmation before marking recovered, closes competing claims/matches, and writes `/recoveredItems/{reportId}` exclusion markers.

---

## 3. Trust Boundaries & Security Design

1. **Browser Client (`src/App.tsx`, `src/features/*`):**
   - Never receives `GEMINI_API_KEY` or sealed verification payloads.
   - Sends `Authorization: Bearer <Firebase ID Token>` to `/api/v1/*` and subscribes to user-scoped `notifications` via Firestore `onSnapshot` only after `authReady && user`.
2. **Firestore Security Rules (`firestore.rules`):**
   - Strictly isolates `users`, `reports`, `privateEvidence`, `privateMedia`, `mediaAnalysis`, `clarifications`, `agentJobs`, `agentEvents`, `claims`, `matches`, `recoveries`, `foundClaimsLock`, and `recoveredItems` per `firebase-blueprint.json`.
   - Enforces immutable ownership, terminal state locks (`reunited`/`closed`), admin grant protection, and non-leaking verification boundaries.
3. **Prompt Injection Defense:**
   - Untrusted report text and descriptions are isolated inside `<untrusted_item_data>` blocks in Gemini prompts, with `zod` schema validation and post-generation leak checks on all clarification and verification prompts.
4. **Support Contact vs. Auth/Admin Identity:**
   - Public support contact is `fluxxwave2m1@gmail.com`, decoupled from admin RBAC (`gopinaidukoppula542@gmail.com`).
