# Monomoy Mechanical — Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants

1. **Shared Workspace & Legacy Isolation**: The shared company workspace lives at `/workspaces/monomoy_mechanical_shared` and is accessible to any verified Google user who holds a membership document at `/workspaces/monomoy_mechanical_shared/members/{uid}`. Legacy per-user workspaces `/workspaces/{uid}` remain strictly private to their owner for one-time migration.
2. **Master Gate on Subcollections**: Every write or single-document read in `technicians`, `installJobs`, and `serviceCalls` requires parent workspace ownership or active membership in `/workspaces/monomoy_mechanical_shared/members/{request.auth.uid}`.
3. **Email Verification**: Every read and write operation requires an authenticated user with `request.auth.token.email_verified == true`.
4. **No Self-Assigned Admin Roles**: Membership creation under `/workspaces/monomoy_mechanical_shared/members/{uid}` strictly requires `memberId == request.auth.uid`, `uid == request.auth.uid`, and `role == 'member'`.
5. **Immutable Identity & Creation Time**: `ownerId`, `workspaceId`, and `createdAt` can never be changed after creation. `createdAt` on create and `updatedAt` on create/update must equal `request.time`.
6. **Terminal State Locking**: Once an `InstallJob` or `ServiceCall` reaches `status == 'completed'` or `status == 'cancelled'`, arbitrary field edits are denied (only status reopening to `unscheduled`/`scheduled` or verified admin override is permitted).
7. **Volumetric & Type Bounds**: Every string enforces `.size()` limits matching `firebase-blueprint.json`, every array enforces `.size() <= MAX` and first-element type checks, and every document ID matches `^[a-zA-Z0-9_\-]+$`.
8. **Secure List Queries**: Every `allow list` block strictly evaluates `resource.data` without `get()`/`exists()` calls (`resource.data.workspaceId == 'monomoy_mechanical_shared'` for the shared workspace, or `resource.data.ownerId == request.auth.uid` for legacy personal workspaces).

## 2. The "Dirty Dozen" Adversarial Payloads

1. **Unverified Email Spoof**: Authenticated token with `email_verified: false` attempting `create` on `/workspaces/monomoy_mechanical_shared/members/{uid}`. Expected: `PERMISSION_DENIED`.
2. **Cross-Tenant Legacy Read (PII Leak)**: User B attempting `get` on `/workspaces/{userA}/installJobs/{jobId}`. Expected: `PERMISSION_DENIED`.
3. **Unfiltered Legacy List Scraping**: User B attempting `list` on `/workspaces/{userA}/installJobs` without matching `ownerId`. Expected: `PERMISSION_DENIED`.
4. **Shadow Ghost Field Injection**: Member creating an `InstallJob` with an extra `isAdminOverride: true` field. Expected: `PERMISSION_DENIED`.
5. **Identity Spoofing on Create**: User A creating a `Technician` in `monomoy_mechanical_shared` with `ownerId: "userB"`. Expected: `PERMISSION_DENIED`.
6. **Owner Hijack on Update**: Member updating an `InstallJob` to change `ownerId` or `workspaceId`. Expected: `PERMISSION_DENIED`.
7. **Client Timestamp Forgery**: Member creating an `InstallJob` with a backdated client timestamp instead of `request.time`. Expected: `PERMISSION_DENIED`.
8. **ID Poisoning Attack**: Member creating a document with a 200-character junk ID containing slashes/spaces. Expected: `PERMISSION_DENIED`.
9. **Array Overflow Attack**: Member submitting 25 entries in `technician.skills` (limit 10) or `installJob.assignedTechIds` (limit 8). Expected: `PERMISSION_DENIED`.
10. **Value Poisoning on Update**: Member updating `installJob.crewSize` to `99` (out of range 1..8). Expected: `PERMISSION_DENIED`.
11. **Terminal State Tampering**: Non-admin member attempting to edit `notes` on an `InstallJob` whose existing `status` is `'completed'`. Expected: `PERMISSION_DENIED`.
12. **Self-Assigned Admin Role**: User creating `/workspaces/monomoy_mechanical_shared/members/{uid}` with `role: 'admin'`. Expected: `PERMISSION_DENIED`.
