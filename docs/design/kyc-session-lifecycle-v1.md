# KYC session lifecycle v1

Local candidate, based on `75e8b6b9b679bb57ba4bd321e5d5acabbd3b160c`. The service requires `20261207130056_kyc_session_lifecycle.sql`; without it, reservation fails before any provider POST. Remote application is not authorized by this document.

## Durable attempt fields

`public.kyc_session_attempts` is private server data. Existing verification/session/event schemas retain their meanings.

| Field               | SQL type    | Required/default                          | Meaning                                                                                                                |
| ------------------- | ----------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| id                  | uuid        | PK, default `gen_random_uuid()`           | Internal operation identifier; never a browser credential                                                              |
| user_id             | uuid        | NOT NULL, FK auth.users ON DELETE CASCADE | Server-authenticated subject                                                                                           |
| state               | text        | NOT NULL; no default                      | `reserved`, `response_ready`, `completed` only                                                                         |
| expected_status     | text        | nullable; no default                      | Raw current status at reservation; NULL means no current row                                                           |
| expected_session_id | text        | nullable; no default                      | Current session binding at reservation                                                                                 |
| provider_response   | jsonb       | nullable while reserved                   | Allowlisted session_id, verification_url, session_token, workflow_id, status; no raw vendor payload/identity documents |
| created_at          | timestamptz | NOT NULL, default now()                   | Reservation creation time; not a lease                                                                                 |
| updated_at          | timestamptz | NOT NULL, default now()                   | Explicitly updated by response save/finalization                                                                       |

A partial unique index permits at most one row per user where state is not completed. Reserved requires NULL response; response_ready/completed require a response. Rows are not automatically deleted or expired; no retention duration is established here. Auth deletion cascades. Sensitive continuation URLs/tokens must remain within the existing private data boundary; the additional stored response is included in any future approved retention review.

## State and failure semantics

1. `reserve_kyc_session_v1(user_id)` serializes creation using a transaction-scoped advisory lock and a current-row lock. Before the current-row lock, it locks the existing locally bound session, matching the identity RPC's session/current order. A changed binding fails instead of accepting a stale read. Existing status and retry eligibility remain the existing nine-state contract, including legacy rejected/declined normalization. It never grants age, role, founding or referral qualification.
2. The reservation winner gets `reserved` plus attempt_id. Only this successful result allows this invocation's one external POST. A subsequent caller gets `uncertain`, including while the winner is still running. A timeout, restart, provider exception, invalid JSON/shape or response-save failure never releases the reservation or authorizes another POST. Reserved is a durable record of possible external work, not proof that the vendor created a session.
3. On a valid provider response, the service updates only the reserved attempt with matching id and user_id to `response_ready`, retaining only the allowlisted response. It requires the returned id, so an error or zero-row update cannot count as success. A lost save response may leave reserved or response_ready; subsequent reads distinguish these without another POST.
4. `finalize_kyc_session_v1(user_id, attempt_id)` reads the retained response, inserts the new session, locks/checks the current status/session snapshot, writes current verification and exactly one creation audit, and marks completed in one statement. Every critical write must affect one row. Any failure rolls back all finalization writes while the previously committed response_ready attempt remains available. A later `recover` reservation result retries only this RPC. There is no unconditional upsert over an updated verification. An absent-current race fails on constraints rather than overwriting the new row.
5. Completed finalization retries return the same continuation only while that owner's current matching session is initiated/in_progress. Advanced state returns unavailable and never creates a new reservation as a side effect. Normal POST requests resume through reserve and retain the existing approved/submitted conflicts.

RPC outcomes are internal. Reserve returns existing, reserved, recover, uncertain, legacy_orphan or unavailable. Finalize returns created/existing or unavailable; statement errors are failure. Malformed/unknown results fail closed. Successful browser DTO remains success/sessionId/verificationUrl/isExisting; no token or attempt_id is exposed. Recovery of an already created provider session sets isExisting true. All session responses retain private/no-store and Vary Cookie. Storage/provider/unknown/recovery failures return the existing safe 503; explicit business conflicts remain 409. This does not establish a new browser-facing operations workflow.

## Existing partial writes

A locally bound, owned Didit active session is resumable only if its creation audit exists or can be repaired in the reservation transaction. Repair writes session.created, NULL original status-before, initiated status-after and `{ "recovered": true }`; it does not pretend to know the lost original status. Audit insertion error or zero-row suppression prevents continuation success. The per-user lock prevents concurrent repair duplication through this writer.

An unbound historical session without a creation audit blocks creation as legacy_orphan. The system does not choose an orphan by timestamp or grant authority from vendor_data. Missing, owner-polluted or invalid bound sessions fail. Existing unknown external sessions that were never persisted cannot be reconstructed by this migration; it makes no historical inventory claim.

## Permissions and privacy

Both RPCs are SECURITY INVOKER, fixed search_path pg_catalog/pg_temp, with qualified table references. PUBLIC, anon and authenticated cannot execute them. Only service_role is granted execution. The attempt table enables RLS with no client policies, revokes all client/PUBLIC privileges, and grants only SELECT/INSERT/UPDATE to service_role. No client DELETE or read permission is introduced. The service obtains user_id from the existing requireUser boundary; external subject/metadata is never used as authority.

The migration explicitly grants service_role SELECT/INSERT/UPDATE on kyc_sessions and creator_verifications, and SELECT/INSERT on kyc_events, so invocation does not depend on installation default privileges. Existing client restrictions remain unchanged. Trusted service-role credentials remain powerful; this is not protection against a compromised server. No previously verified identity RPC/schema or qualification policy changes are made.

Server warnings for uncertain/orphan outcomes include internal userId, attemptId when known, and a bounded reason. They omit response bodies, tokens, URLs, email and documents. Persisted state and timestamps permit diagnosis without treating log delivery as transaction completion. Existing provider-client logging is unchanged.

## Operations limitations

Uncertain operations, current-state conflicts and legacy orphans require evidence-based reconciliation. No timeout takeover, lease expiry, automatic cancellation, operation reset, metadata-based binding, or manual success endpoint exists. A safe future operator workflow needs verified vendor lookup/idempotency/cancellation semantics, secure access and audit requirements, and rules for resolving an absent or competing external session. Those are **BLOCKED** until the actual contracts are supplied; an operator must not simply delete an attempt and retry POST. A response_ready operation can recover through the existing authenticated session endpoint when the recorded snapshot remains current. Its transaction failure must be resolved before retrying; it must never be relabelled completed to suppress the error.

Local PGlite tests exercise SQL semantics and sequential competing calls. They do not establish native multi-connection lock scheduling, real Auth/API/provider integration, hosted ACL readback, deployment acceptance or complete operations readiness.
