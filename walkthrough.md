# Security Summary

**Reviewed Files**: 28
**Issues Resolved**: 5

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Rate Limiting | `src/server/routes/media.routes.ts`, `src/server/routes/ai.routes.ts`, `src/server/routes/reports.routes.ts`, `src/server/routes/workspace.routes.ts` | Multiple | Authenticated upload, Gemini photo analysis, report submission, clarification, and job-retry endpoints lacked per-user rate throttling. | Medium | Fixed | Enforced per-user sliding-window limits via `defaultRateLimiter` returning HTTP `429` when abused. |
| Outbound Timeout Bounds | `src/server/services/geminiService.ts`, `src/server/repositories/firestoreRestClient.ts` | 371, 224 | Outbound Gemini SDK and Firestore REST requests lacked explicit timeout caps and could stall Cloud Run request workers. | Medium | Fixed | Added a `25s` timeout race on Gemini calls and a `15s` `AbortSignal.timeout` on Firestore REST calls. |
| Header Input Sanitization | `src/server/routes/auth.routes.ts` | 29 | The `x-user-display-name` header was trimmed and capped at 80 characters without stripping control characters. | Low | Fixed | Stripped ASCII control characters and collapsed irregular whitespace before persisting profile names. |
| Identifier Generation | `src/components/forms/PrivatePhotoUploader.tsx` | 22 | Local draft photo identifiers used `Math.random()`. | Low | Fixed | Switched to browser `crypto.randomUUID()` for unique client-side attachment IDs. |
| Secret Config Clarity | `.env.example` | 20 | `VERIFICATION_SEAL_SECRET` was omitted from `.env.example`, making production secret setup less obvious. | Low | Fixed | Added a blank `VERIFICATION_SEAL_SECRET=` placeholder in `.env.example` alongside `GEMINI_API_KEY`. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Sealed Evidence | `src/server/services/geminiService.ts`, `src/server/services/sealedVerification.ts` | Gemini API credentials and AES-256-GCM verification seal keys live strictly on the server via `process.env` and never enter client bundles. |
| Authentication & Role Control | `src/server/middleware/auth.ts`, `firestore.rules` | Every protected route verifies the Firebase ID token signature and issuer/audience, and administrator privileges require server-side grants or the allowlisted admin email. |
| Database Access Isolation | `firestore.rules` | Private evidence, verification challenges, verification submissions, and private media deny cross-user reads and client secret leakage. |
| Privacy & Metadata Stripping | `src/server/services/imageSanitizer.ts`, `src/server/middleware/requestContext.ts` | Uploaded photos have EXIF/GPS metadata stripped server-side, responses include `nosniff`, `Referrer-Policy`, and `Permissions-Policy`, and `X-Frame-Options` is omitted for iframe compatibility. |

## PoC Verification

### Unbounded Upload and AI Endpoint Burst Protection

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Per-User Rate Throttling |
| Impact | Medium |
| Affected File | `src/server/routes/media.routes.ts:27` & `src/server/routes/ai.routes.ts:43` |
| Test Scenario | Sending 21 consecutive `POST /api/v1/media` uploads or 16 consecutive `POST /api/v1/ai/analyze-media` calls from the same signed-in `uid` within 5 minutes |

#### How It Was Fixed
Added sliding-window per-user rate checks via `defaultRateLimiter.checkAndConsume` on upload, AI analysis, report write/clarify/edit, and agent job retry handlers.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Authenticated requests hit `POST /api/v1/media` or `POST /api/v1/ai/analyze-media` | Request passes bearer verification and reaches route handler |
| 2 | `defaultRateLimiter.checkAndConsume` counts requests in the active sliding window per `uid` | Requests above limit (20 uploads / 15 AI analyses / 12 reports) fail threshold check |
| 3 | Middleware converts thrown `AppHttpError(429, 'RATE_LIMITED', ...)` into HTTP `429` JSON response | **Handled Safely** |

#### Conclusion
**Fix Verified** - Repeated bursts from a single account are throttled at the API boundary before invoking storage writes or Gemini calls.

### Control Character Injection in Display Name Header

#### Summary
| Field | Value |
|---|---|
| Issue Type | Unsanitized Request Header Value |
| Impact | Low |
| Affected File | `src/server/routes/auth.routes.ts:29` |
| Test Scenario | Sending `x-user-display-name: "Alex\u0000\u0007   Student\t\n..."` to `POST /api/v1/auth/session` |

#### How It Was Fixed
Removed ASCII control characters (`\u0000-\u001F`, `\u007F`), normalized runs of whitespace to single spaces, and capped the result at 80 characters.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Header arrives at `POST /api/v1/auth/session` | Raw header read safely as string |
| 2 | Sanitizer regex strips control characters and normalizes spacing to max 80 chars | Sanitized display name computed |
| 3 | Stored profile and returned session object exclude control characters | **Handled Safely** |

#### Conclusion
**Fix Verified** - Control characters and oversized header strings are stripped before profile storage or response serialization.
