# Reclaim AI — Firestore Security Specification (`security_spec.md`)

## 1. Core Data & Authorization Invariants

1. **Zero Self-Assigned Admin Privileges:** Ordinary users registering under `/users/{userId}` may only create documents with `role: 'member'`. Setting `role: 'admin'` or writing to `/admins/{userId}` from a non-admin session is always denied.
2. **Strict PII & Confidential Evidence Isolation:**
   - `/users/{userId}` is readable only by `userId == request.auth.uid` or an explicit verified admin.
   - `/privateEvidence/{evidenceId}` is readable only by `ownerUid == request.auth.uid` or an explicit verified admin. No other user (including opposing finders or claimants) may read confidential verification clues.
   - Creation of `/privateEvidence/{evidenceId}` requires `exists()` and ownership verification against the parent `/reports/{reportId}` document.
3. **Immutable Ownership & Temporal Integrity:**
   - All `createdAt` and `updatedAt` timestamps must equal `request.time`.
   - `reporterUid`, `ownerUid`, `uid`, and `createdAt` are immutable after document creation.
4. **No Blanket List Reads:** Every `allow list` rule evaluates `resource.data` against `request.auth.uid` or `isAdmin()`, rejecting unscoped collection scraping.
5. **Terminal State Locking:** Reports in `reunited` or `closed`, claims in `passed` or `locked`, and recoveries in `completed` or `cancelled` cannot be modified by ordinary users.
6. **System-Managed Collections:** `matches`, `agentJobs`, `agentEvents`, and `recoveries` creation cannot be forged by ordinary users.

---

## 2. Adversarial "Dirty Dozen" Payloads (Expected: `PERMISSION_DENIED`)

1. **Self-Admin Registration Spoof:** `POST /users/{uid}` with `{ uid, displayName: "Attacker", email: "a@b.com", role: "admin" }`.
2. **Role Escalation Update:** `PATCH /users/{uid}` by owner changing `{ role: "admin" }`.
3. **Cross-User PII Read:** `GET /users/{otherUid}` by an unrelated authenticated user.
4. **Cross-User Private Evidence Read:** `GET /privateEvidence/{evidenceId}` by a finder or unrelated claimant.
5. **Orphaned Private Evidence Create:** `POST /privateEvidence/{id}` referencing a nonexistent `reportId` or another user's `reportId`.
6. **Shadow Field Injection on Report Update:** `PATCH /reports/{id}` adding `{ isVerified: true }` or `{ status: "reunited" }`.
7. **Identity Spoofing on Report Create:** `POST /reports/{id}` setting `reporterUid` to another user's UID.
8. **Client Timestamp Forgery:** `POST /reports/{id}` passing a backdated `createdAt` instead of `request.time`.
9. **Resource Poisoning / Oversized ID:** `POST /reports/{1500_char_id}` exceeding the 128-char ID regex guard.
10. **Unscoped List Scraping:** `LIST /reports` or `LIST /notifications` without `where('reporterUid', '==', uid)` / `where('recipientUid', '==', uid)`.
11. **Unverified Email Bypass:** Admin-email match attempted when `request.auth.token.email_verified == false`.
12. **Terminal State Tampering:** `PATCH /recoveries/{id}` attempting to alter `meetingLocation` after `status == 'completed'`.
