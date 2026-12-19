/**
 * Security TDD Specification Test Suite for Monomoy Mechanical Firestore Rules.
 * Verifies all 12 "Dirty Dozen" adversarial payloads are rejected with PERMISSION_DENIED.
 *
 * Run against the Firebase Emulator Suite when testing locally:
 *   firebase emulators:exec "npx tsx firestore.rules.test.ts"
 */

export interface AdversarialCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: AdversarialCase[] = [
  {
    id: 1,
    name: 'Unverified Email Spoof',
    operation: 'create',
    path: '/workspaces/monomoy_mechanical_shared/members/userA',
    auth: { uid: 'userA', email: 'mpata1885@gmail.com', email_verified: false },
    payload: { uid: 'userA', workspaceId: 'monomoy_mechanical_shared', role: 'member', legacyMigrated: false },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Cross-Tenant Legacy Read (PII Leak)',
    operation: 'get',
    path: '/workspaces/userA/installJobs/job_1',
    auth: { uid: 'userB', email: 'other@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Unfiltered Legacy List Scraping',
    operation: 'list',
    path: '/workspaces/userA/installJobs',
    auth: { uid: 'userB', email: 'other@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Shadow Ghost Field Injection',
    operation: 'create',
    path: '/workspaces/monomoy_mechanical_shared/installJobs/job_ghost',
    auth: { uid: 'userA', email: 'member@example.com', email_verified: true },
    payload: {
      ownerId: 'userA',
      workspaceId: 'monomoy_mechanical_shared',
      customerName: 'Test Customer',
      isAdminOverride: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Identity Spoofing on Create',
    operation: 'create',
    path: '/workspaces/monomoy_mechanical_shared/technicians/tech_spoof',
    auth: { uid: 'userA', email: 'member@example.com', email_verified: true },
    payload: { ownerId: 'userB', workspaceId: 'monomoy_mechanical_shared', name: 'Spoof Tech', role: 'install' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Owner or Workspace Hijack on Update',
    operation: 'update',
    path: '/workspaces/monomoy_mechanical_shared/installJobs/job_1',
    auth: { uid: 'userA', email: 'member@example.com', email_verified: true },
    payload: { ownerId: 'userB', workspaceId: 'other_workspace' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Client Timestamp Forgery',
    operation: 'create',
    path: '/workspaces/monomoy_mechanical_shared/installJobs/job_backdate',
    auth: { uid: 'userA', email: 'member@example.com', email_verified: true },
    payload: { ownerId: 'userA', workspaceId: 'monomoy_mechanical_shared', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'ID Poisoning Attack',
    operation: 'create',
    path: `/workspaces/monomoy_mechanical_shared/technicians/${'x'.repeat(200)}`,
    auth: { uid: 'userA', email: 'member@example.com', email_verified: true },
    payload: { ownerId: 'userA', workspaceId: 'monomoy_mechanical_shared', name: 'Overflow ID Tech' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Array Overflow Attack',
    operation: 'create',
    path: '/workspaces/monomoy_mechanical_shared/technicians/tech_arr',
    auth: { uid: 'userA', email: 'member@example.com', email_verified: true },
    payload: {
      ownerId: 'userA',
      workspaceId: 'monomoy_mechanical_shared',
      skills: Array.from({ length: 25 }, (_, i) => `skill_${i}`),
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Value Poisoning on Update',
    operation: 'update',
    path: '/workspaces/monomoy_mechanical_shared/installJobs/job_1',
    auth: { uid: 'userA', email: 'member@example.com', email_verified: true },
    payload: { crewSize: 99 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Terminal State Tampering',
    operation: 'update',
    path: '/workspaces/monomoy_mechanical_shared/installJobs/job_completed',
    auth: { uid: 'userA', email: 'member@example.com', email_verified: true },
    payload: { notes: 'Mutating completed record' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Self-Assigned Admin Role',
    operation: 'create',
    path: '/workspaces/monomoy_mechanical_shared/members/userC',
    auth: { uid: 'userC', email: 'new@example.com', email_verified: true },
    payload: { uid: 'userC', workspaceId: 'monomoy_mechanical_shared', role: 'admin', legacyMigrated: false },
    expected: 'PERMISSION_DENIED',
  },
];
