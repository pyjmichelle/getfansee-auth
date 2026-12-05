# Independent security — 2026-12-05

Fixed reviewed candidate: `c0bda7f3b0f8b9067eaee5ac70c85910ed3db770`.

Reviewer: `/root/security_final_neutral`, read-only. At candidate actually ran3files95 KYC tests. At unchanged privacy migration1dbec1d independently ran75 SQL checks and9 extra adversarial checks: PUBLIC-only inherited access, forged JWT role, UPSERT and disabled-trigger attempts, both profile guards and ordinary editing. No new scoped blocker found; this is not global KYC security acceptance.

P0 remains: state read/write lacks old-status CAS/locks; after current-session conditional write, later profile/creator/founding/referral side effects can race a replacement; processed precedes business/audit and survives failure; privileges/rewards remain coupled to identity approval. Simple signature leaves event_id/body timestamp untrusted for current receipt keys. Age browser callback uses checkId-only update and can race the improved webhook. Cross-KYC/age unique binding uses separate reads without a database uniqueness transaction. Historical grants/awards and exposed data are not repaired. Global release BLOCKED.

[Batch evidence and next gates](kyc-binding-2026-12-05.md).
