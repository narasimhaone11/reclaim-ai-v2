# Reclaim AI — Product Specification (`PROJECT_SPEC.md`)

**Project Name:** Reclaim AI — The Autonomous Lost & Found Detective
**Tagline:** Detect. Match. Verify. Reunite.
**Support Contact:** fluxxwave2m1@gmail.com
**Target Event:** PromptWars Hackathon
**Target Deployment:** Google Cloud Run (Containerized Node.js + Vite SPA)

---

## 1. Executive Summary & Problem Statement

Traditional lost-and-found systems rely on static manual bulletin boards, keyword search, and unverified public claims. Owners frequently lack photos of lost items, finders struggle to describe subtle distinguishing marks, and administrators lack structured tools to prevent fraudulent claims or resolve conflicting evidence.

**Reclaim AI** solves this through **autonomous multimodal investigations**. Whenever a lost or found report arrives, an orchestrated pipeline of specialized Gemini-powered agents extracts structured evidence (from text, photos, spatial, and temporal cues), searches across active cases (including zero-photo descriptions), detects contradictions and missing evidence coverage, runs adaptive confidential ownership verification challenges, maintains explainable agent activity logs, and coordinates secure, authorized item handover.

---

## 2. Core Functional Requirements

### 2.1 Reporting & Zero-Photo Support
- **Lost & Found Intake:** Structured submission of `lost` and `found` reports including item summary, detailed free-text description, category hints, event timestamp (or window), location coordinates/venue label, optional private photographs, and confidential owner/finder verification secrets.
- **Zero-Photo Matching:** Lost reports without photographs must remain first-class investigative inputs. Gemini extracts canonical attributes, brand/model hypotheses, material/color descriptors, wear/damage signatures, and spatial/temporal constraints from text alone, matching against both photo-backed and text-only found reports.

### 2.2 Multimodal Evidence Extraction (Gemini API)
- Server-side Gemini multimodal analysis (`@google/genai`) extracts structured `EvidenceProfile` records from uploaded images and descriptions:
  - Category, brand/model candidates, primary/secondary colors, materials, dimensions/form factor.
  - Distinctive markers (scratches, stickers, engravings, serial fragments, case accessories).
  - Extracted text/OCR cues (redacted/hashed when sensitive).
  - Confidence & provenance per extracted attribute (`visual`, `textual`, `inferred`).

### 2.3 Autonomous Multi-Agent Investigation & Matching
- **Event-Driven Orchestration:** Submitting, updating, or clarifying a report dispatches domain events (`REPORT_CREATED`, `REPORT_UPDATED`, `EVIDENCE_ADDED`) to the central `AgentOrchestrator`, coordinating six specialized agents (`EvidenceAgent`, `MatchingAgent`, `InvestigationAgent`, `VerificationAgent`, `NotificationAgent`, `RecoveryAgent`) with idempotency keys and stale-run guards.
- **Ambiguity Detection & Adaptive Clarification:** When multiple similar candidates exist (close top scores) or evidence coverage is low, the Investigation Agent asks 1–2 non-leaking follow-up questions (text, optional photo, or *"I don't remember"*) and immediately reassesses matches upon reply (capped at 2 rounds).
- **Five-Dimensional Scoring:**
  1. **Visual Evidence:** Structural, color, material, and accessory alignment.
  2. **Semantic Evidence:** Function, brand/model equivalence, and synonym/taxonomy alignment.
  3. **Spatial Evidence:** Distance and venue plausibility between lost and found locations.
  4. **Temporal Evidence:** Chronological consistency (found time $\ge$ earliest plausible lost time, decay over time).
  5. **Distinctive Evidence:** High-weight matching on unique identifiers (stickers, dents, engravings, serial suffixes).
- **Contradiction Detection & Evidence Coverage:**
  - Explicit detection of disqualifying or weakening conflicts (e.g., incompatible brand, contradictory color/damage, impossible timeline where item was found before it was lost).
  - Coverage score quantifying how many critical attributes could be compared vs. remained unknown.

### 2.4 Adaptive Ownership Verification & Fraud Defense
- **Confidential Evidence Vault:** Finders/owners supply private, non-public identifying details (AES-256-GCM sealed server-side) stored strictly outside opposing-party read surfaces.
- **Step-by-Step Non-Leaking Challenge Flow:** Claimants answer one non-leaking question at a time (`"I don't remember"` supported without unfair penalties) plus optional private supporting photos (`supportingMediaIds`). Questions never expose secrets, PINs, passwords, or pass/fail status of individual items.
- **Server-Side Semantic Evaluation & Fraud Controls:** Evaluations recognize equivalent phrasing (via Gemini multimodal evaluation and synonym fallbacks), detect prompt-injection or suspicious multi-claim patterns, enforce sliding-window rate limits, progressive cooldowns, and 3-attempt lockouts, and route uncertain or high-risk claims cleanly to authorized review or staff escalation.

### 2.5 Persistent Real-Time Notifications, Handover & Workflows
- **Real-Time & Deduplicated Notifications:** Deterministic `NotificationAgent` emits deduplicated alerts (`dedupKey`) with direct route targets (`matches` or `reports`), synced live via Firestore `onSnapshot` and REST fallback, never including sensitive recovery codes in notifications.
- **Secure Authorized Handover:** Approving a claim atomically locks `/foundClaimsLock/{foundReportId}` and issues an owner-only, 24-hour expiring, single-use 6-digit recovery code (HMAC-SHA256 hashed + owner-AAD AES-256-GCM sealed, with 5-attempt lockout, regeneration, and revocation). Finders verify the code in person (`handover_pending_confirmation`), owners confirm physical receipt (`completed`), competing claims/matches close automatically, and `/recoveredItems` prevents future false matches.
- **Three Distinct Role Workflows:**
  - **Owner:** File lost reports (with or without photos), answer adaptive follow-up questions inline, complete step-by-step ownership verification, view their private 6-digit recovery code, and confirm physical item recovery.
  - **Finder:** File found reports with camera/gallery photos and private identifying details, review claims (approve, request additional evidence, reject, or escalate), verify the owner's 6-digit recovery code at pickup, or cancel handover authorization if needed.
  - **Administrator:** Oversee all active investigations, inspect agent logs and contradiction/fraud flags, resolve escalated/locked/high-value claims, and audit system health.

### 2.6 Explainable AI & Actual Agent Activity Logs
- Every automated decision (extraction, candidate filtering, scoring breakdown, contradiction flagging, clarification prompting, verification judgment, handover completion) records a persistent, timestamped `AgentActivityLog` entry referencing real inputs, actions, outcomes, and latency—surfaced via an optional collapsible **Investigation Details** drawer.

---

## 3. Technical Architecture & Stack

- **Frontend:** React 19, TypeScript, Tailwind CSS v4, Lucide icons, Motion, Firebase Web SDK (`onSnapshot`).
- **Backend:** Node.js (v22+) with Express (`server.ts`), serving API routes under `/api/v1/*` and Vite middleware in development / static bundle in production.
- **AI Engine:** `@google/genai` SDK invoked exclusively on the server using `process.env.GEMINI_API_KEY` (`gemini-4-hydrogen` with structured JSON schemas and `<untrusted_item_data>` prompt-injection boundaries).
- **Authentication & Database:** Firebase Authentication (Google sign-in) and Cloud Firestore with hardened `firestore.rules` and `firebase-blueprint.json`.
- **Private Image Storage:** Private, server-mediated image storage with client/server EXIF stripping, server-authenticated access, and cached `mediaAnalysis` reuse.
- **Validation:** Shared `zod` schemas in `src/validation/` enforced on both client forms and Express API middleware.

---

## 4. Non-Functional & Hackathon Constraints

| Constraint | Requirement |
| :--- | :--- |
| **Repository Hygiene** | Public GitHub repo, single `main` branch, total tracked size **under 10 MB**. |
| **Secrets & Dependencies** | Zero committed secrets (`.env*` ignored except `.env.example`), zero committed `node_modules/` or `dist/`. |
| **Authenticity** | 100% real Gemini API calls, real Firestore persistence, real Firebase Auth—no simulated AI or stubbed success responses. |
| **Authorization & Validation** | Every mutating or sensitive API route verifies caller identity (`Authorization: Bearer <Firebase ID Token>`), enforces RBAC/ownership, and validates payloads with `zod`. |
| **Accessibility & Responsiveness** | WCAG AA contrast, keyboard navigation, visible focus states, semantic landmarks, `prefers-reduced-motion` support, mobile-to-desktop responsive layout. |

---

## 5. Hackathon Evaluation Alignment (7 Pillars)

1. **Code Quality:** Modular monolith separation (`shared/`, `validation/`, `server/routes/`, `server/services/`, `server/agents/`, `server/repositories/`, `client/`), strict TypeScript, clear error boundaries.
2. **Security:** Server-side Gemini key isolation, Firebase ID token verification, hardened Firestore rules, private image access, confidential evidence isolation, input size/MIME validation.
3. **Efficiency:** Pre-filtering candidates before deep multimodal comparisons, bounded Firestore queries, structured JSON schemas (`responseSchema`) to minimize token overhead.
4. **Testing:** Automated unit, schema validation, agent contract, authorization, and integration tests under `tests/`.
5. **Accessibility:** Semantic HTML, ARIA attributes, high contrast typography, full keyboard navigability.
6. **Problem Alignment:** End-to-end zero-photo matching, contradiction detection, adaptive verification, and custody handover directly solve real lost-and-found failure modes.
7. **Google Services:** Gemini API (`@google/genai`), Firebase Authentication, Cloud Firestore, Private Cloud/Firebase Storage, and Google Cloud Run target deployment.
