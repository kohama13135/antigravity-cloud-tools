# Security Specification — Antigravity Cloud Tools Growth Planner

## 1. Data Invariants
1. **Strict Ownership**: Every document in `/growthPlans/{userId}`, `/growthPlans/{userId}/tactics/{tacticId}`, and `/growthPlans/{userId}/metrics/{entryId}` belongs solely to `userId == request.auth.uid` with `ownerUid == request.auth.uid`.
2. **Master Gate Relational Sync**: A tactic or metric entry cannot be created, read, updated, or deleted unless its parent `/growthPlans/{userId}` document exists and has `ownerUid == request.auth.uid`.
3. **Verified Identity**: All writes require `request.auth != null && request.auth.token.email_verified == true`.
4. **Immutable Audit Fields**: `ownerUid` and `createdAt` can never be altered after creation. `createdAt == request.time` on create; `updatedAt == request.time` on create and update.
5. **Bounded Payloads & Strict Schemas**: Every string and array enforces explicit `.size()` bounds matching `firebase-blueprint.json`. No shadow fields are permitted (`hasOnly`). No PII (`email`, `phone`, `address`) is stored in Firestore.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Unauthenticated Read**: `GET /growthPlans/userA` with `auth == null`.
2. **Cross-User Read**: `GET /growthPlans/userA` as `userB`.
3. **Unverified Email Write**: `CREATE /growthPlans/userA` where `email_verified == false`.
4. **Identity Spoofing**: `CREATE /growthPlans/userA` as `userA` with `ownerUid: "userB"`.
5. **Shadow / Ghost Field Injection**: `CREATE /growthPlans/userA` including extra field `isAdmin: true`.
6. **ID Poisoning**: `CREATE /growthPlans/userA/tactics/../../bad$id` or ID > 128 chars.
7. **Orphaned Subcollection Write**: `CREATE /growthPlans/userA/tactics/t1` when parent `/growthPlans/userA` does not exist.
8. **Immutable Field Tampering**: `UPDATE /growthPlans/userA` attempting to change `createdAt` or `ownerUid`.
9. **Client Timestamp Forgery**: `CREATE /growthPlans/userA/metrics/m1` with a backdated `createdAt` != `request.time`.
10. **Value / Resource Poisoning**: `UPDATE /growthPlans/userA/tactics/t1` with `notes` of 5,000 characters (> 2,000 limit) or `impact: 99`.
11. **Unbounded Array Attack**: `UPDATE /growthPlans/userA/tactics/t1` with `checkedStepIds` containing 20 elements (> 15 limit) or non-string element `[123]`.
12. **Cross-User List Scraping**: `LIST /growthPlans/userA/metrics` as `userB`.
