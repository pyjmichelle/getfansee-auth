# Didit identity fact transaction v1

## Boundary and authority

This is a security tightening of identity persistence. A signed Didit identity
`Approved` records an identity fact only. It does not write `profiles` (including
`age_verified`, `role`, `is_verified`, `is_founding_creator`), `creators`, any
referral tables, or `creator_verifications.kyc_age_verified`, and does not call
`transitionToKycVerified`. It introduces no age threshold or qualification/reward
policy and does not remove historical qualifications.

Creator onboarding remains incomplete: manual review continues returning 409
without writes. Identity approval does not automatically make an account a
Creator. Existing onboarding/card activation copy and redirects need a separate
UI correction; they are not evidence of qualification.

## Authenticated fact and receipt

Existing route runtime validation, V2/Simple signature handling and production
missing-secret failure remain. Simple authenticates core fields, not `vendor_data`,
`event_id`, body timestamps, metadata or decisions. Only `(session_id, status,
webhook_type)` is consumed. Those three fields, in that order, are encoded as
`didit-identity-fact:v1:` followed by each UTF-8 byte length, `:`, and exact value,
then SHA256 hashed. The application and database independently derive this key.

The key identifies one status fact per local session/type/status, not each vendor
notification. Changing unsigned extras neither changes the key nor creates a
hash conflict. Notifications with equal core share a durable receipt and one
audit event. No application receipt clock or vendor event identifier is trusted.
The dedicated receipt table is private, RLS enabled and explicitly grants only
SELECT/INSERT to service_role. It is not subject to legacy webhook cleanup.
Old `webhook_events` processed rows remain untouched: they are not replayed,
migrated into receipts, or accepted as proof of complete atomic processing.

## Database transaction and binding

`apply_didit_identity_fact_v1(text,text,text)` is SECURITY INVOKER with fixed
`pg_catalog, pg_temp` search_path, schema-qualified relations, explicit dependency
grants and EXECUTE revoked from PUBLIC/anon/authenticated. Only service_role can
call through the API. Existing private KYC table ACLs stay private.

The RPC locks the local Didit session then that session owner's current
verification. No subject parameter exists. The local session, provider and current
binding determine authority; vendor data cannot select the subject or workflow.
Missing bindings, wrong providers and simultaneous local age/identity bindings
fail closed. A preflight routing read is not the write authority: the RPC checks
again under locks. Session creation/resume must cooperate with current-row locks;
the external creation/attempt recovery problem remains out of scope.

A current fact inserts a durable receipt, conditionally updates exactly one current
verification and session, then inserts exactly one audit. Suppressed zero-row
writes and raised failures abort the statement. Exceptions are not swallowed:
all preceding writes roll back, including the receipt, so delivery can retry.
Unrecognized RPC responses and database errors do not return HTTP success.

Stale local sessions, unsupported event types, unknown vendor status and invalid
transitions record a receipt and explicit audit reason without modifying current
verification or session. Repeated facts return duplicate only after resolving the
local session and owner. Missing current records are retryable failure.

## Conservative transition contract

Only `status.updated` can change identity state. `data.updated`, user-level and
unknown event types are audited skips. Recognized statuses are Not Started,
In Progress, In Review, Approved, Declined, Abandoned and Expired; unknown vendor
values never overwrite current state. Abandoned maps to expired.

Allowed same-session transitions are explicit:

| Current          | Allowed next                                        |
| ---------------- | --------------------------------------------------- |
| initiated        | in_progress, submitted, approved, declined, expired |
| in_progress      | submitted, approved, declined, expired              |
| submitted        | approved, declined, expired                         |
| all other states | none                                                |

Legacy pending/rejected normalize to submitted/declined for the transition
comparison, as in the public read DTO. The nine public states and owner/filter,
503 and manual-review 409 contracts remain. Equal state is an audited skip.
Terminal states cannot flip based on numeric priority, notification arrival order,
unsigned timestamp or another terminal result. Vendor reconsideration, reopening
and eligibility decisions require a separately reviewed business policy, not an
inferred legal rule. New local session creation is a separate lifecycle.

## Verification and limits

Receipts are durable across ordinary webhook retries, not permanent audit
records: `user_id` references `auth.users` with `ON DELETE CASCADE`, so Auth-user
deletion can remove them. Retention, controlled deletion and operations-facing
read DTOs require a separate privacy/operations contract; this migration does
not approve a retention period or promise immutable lifetime storage.

Session-only delivery is the supported scope. Entity events without a
`session_id` still fail the route's required-field validation; new vendor
statuses are explicitly skipped rather than claimed as supported. Real vendor
delivery/workflow compatibility remains unverified. The historical
`scripts/verify-kyc-flow.ts` is blocked: its direct qualification writes and old
`webhook_events` uniqueness checks cannot validate this transaction. Use the
current unit and SQL regressions for local evidence; genuine service acceptance
requires isolated resources and the current production API path.

The local SQL regression uses the complete reviewed 69-migration empty-schema
bootstrap and all four earlier timestamped patches in PGlite. It injects raised
and zero-row failures into verification/session/audit, checks complete rollback,
retries, duplicate facts, binding errors, stale/unsupported/unknown/terminal
skips, client EXECUTE denial and exact snapshots proving zero changes to profiles,
creators and every referral table. Unit tests exercise key stability and RPC
failure/response validation, preserving all 28 previous binding behaviors.

PGlite proves actual statement transaction rollback, not native multi-connection
concurrency. Cross-connection locking, deadlock behavior, hosted deployment and
real vendor integration remain unverified. No remote database migration or
supplier interaction is performed by this work. No build/browser/full-unit claim
is made for this isolated implementation.
