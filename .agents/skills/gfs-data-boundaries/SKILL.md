---
name: gfs-data-boundaries
description: Review Postgres migrations, Supabase RLS, service permissions, idempotency and sensitive data in GetFanSee.
---

# gfs-data-boundaries

Trace a request from authenticated subject through validation, API, RPC, tables, RLS, Storage and response. Document field type, unit, required/default/null behavior, owner, privacy, retention decision and tests. Test anonymous, owner, another account and admin. Treat client identifiers as untrusted. Keep identity, age, Creator approval, moderation and rewards independent.

Read [RLS](references/security-rls-basics.md), [least privilege](references/security-privileges.md) and [short transactions](references/lock-short-transactions.md). These upstream examples illustrate patterns. Derive authorization from the trusted session. Never trust a client-set identity variable or apply sample grants verbatim.

Review effective grants and denied direct reads/writes. Verify rollback after each critical write and safe retry, including stale events, zero affected rows and concurrent calls. Keep external requests outside database locks. Reconcile uncertain provider results before another side effect. Compare empty database bootstrap and existing-data upgrades in isolation. Distinguish local SQL from native multi-connection evidence. No hosted migrations by default. Never retry DDL solely because readback timed out.

Supabase reference files are pinned in docs/agents/upstream-2026-12-14/sources.json.

## Review history

Read docs/design/review-standards.md before work. Cite applicable rule IDs with actual results and evidence in each review. For a new failure, describe the user impact, counterexample, expected behavior and verification. The implementation owner updates the rule and regression coverage. Independent auditors stay read-only.
