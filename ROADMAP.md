# Reclaim AI — Phased Implementation Roadmap (`ROADMAP.md`)

This roadmap structures incremental delivery across six focused phases so each capability is built, verified, and tested end-to-end without mock shortcuts.

---

## Phase 1: Architecture, Specification & Application Shell *(Current Phase)*
- **Deliverables:**
  - `PROJECT_SPEC.md`, `ROADMAP.md`, and `ARCHITECTURE.md` defining system boundaries and trust zones.
  - Modular monolith directory layout (`src/shared/`, `src/validation/`, `src/server/`, `src/components/`, `tests/`).
  - Shared TypeScript domain contracts (`Report`, `EvidenceProfile`, `Investigation`, `MatchCandidate`, `VerificationChallenge`, `HandoverRecord`, `NotificationItem`, `AgentActivityLog`, `UserProfile`).
  - Shared `zod` validation schemas for reports, verification, and handover inputs.
  - Express + Vite full-stack entry point (`server.ts`) exposing a real `GET /api/v1/health` readiness endpoint.
  - Minimal, accessible React application shell wired to live server readiness status.
- **Exit Criteria:** Clean `tsc --noEmit`, successful `vite build`, zero runtime errors on port 3000, initial unit tests passing.

---

## Phase 2: Identity, Persistence & Private Media Storage
- **Deliverables:**
  - Interactive Firebase provisioning (`firebase-blueprint.json`, `firestore.rules` with full security audit).
  - Firebase Authentication (Google Sign-In) + server-side Firebase ID token verification middleware (`verifyIdToken`).
  - Role resolution (`owner`, `finder`, `admin`) backed by Firestore and bootstrapped admin authorization.
  - Private image upload & authenticated retrieval service (strictly gating confidential and item evidence images by owner/finder/admin authorization).
  - Firestore repository implementations for Reports, User Profiles, Notifications, and Agent Logs.
- **Exit Criteria:** Authenticated sign-in/out works; unauthorized reads/writes rejected by both Express middleware and Firestore rules.

---

## Phase 3: Report Intake & Multimodal Evidence Extraction
- **Deliverables:**
  - Lost & Found report submission workflows (including **zero-photo** lost reports and optional confidential verification secrets).
  - Real Gemini multimodal extraction service (`@google/genai`) producing structured `EvidenceProfile` JSON (`responseSchema`).
  - Evidence coverage analyzer and extraction provenance logging into `AgentActivityLog`.
  - Report detail views displaying extracted evidence, provenance, and confidential secret masking.
- **Exit Criteria:** Submitting text-only or photo+text reports persists real records and produces real Gemini-extracted structured evidence profiles.

---

## Phase 4: Autonomous Investigation, 5D Matching & Contradiction Detection
- **Deliverables:**
  - Automatic investigation trigger upon report creation (`POST /api/v1/reports` -> async/tracked investigation pipeline).
  - Candidate pre-filter (category, temporal window, spatial bounds) followed by Gemini 5-dimensional matching (`visual`, `semantic`, `spatial`, `temporal`, `distinctive`).
  - Contradiction detector identifying disqualifiers and evidence coverage gaps.
  - Explainable Match Inspector UI showing dimension-by-dimension reasoning, contradictions, and real-time `AgentActivityLog` trace.
- **Exit Criteria:** Creating a matching lost/found pair automatically generates scored, explainable match candidates and contradiction flags without manual search.

---

## Phase 5: Adaptive Verification, Notifications & Secure Handover
- **Deliverables:**
  - Adaptive verification agent generating non-leading challenge questions from confidential owner/finder evidence.
  - Server-side answer evaluation with attempt limits, confidence scoring, and audit logs.
  - Persistent notification center for match alerts, verification challenges, and handover approvals.
  - Authorized handover workflow issuing single-use verification codes, custody confirmation, and case closure (`reunited`).
- **Exit Criteria:** Verified owners receive handover authorization codes; unverified users fail verification and cannot view private handover details or confidential evidence.

---

## Phase 6: Admin Console, Automated Test Suite & Cloud Run Hardening
- **Deliverables:**
  - Administrator command console (dispute resolution, manual review overrides, investigation re-runs, audit log explorer).
  - Comprehensive test suite covering validation schemas, authorization boundaries, scoring/contradiction invariants, and API integration paths.
  - Production Cloud Run packaging verification (`npm run build` + `npm start` on port 3000), accessibility audit (keyboard nav, contrast, ARIA), and repository size check (<10 MB).
- **Exit Criteria:** All tests pass, production build starts cleanly, repo hygiene and security checks verified.
