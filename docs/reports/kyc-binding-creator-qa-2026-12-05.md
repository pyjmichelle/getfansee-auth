# Independent creator-qa — 2026-12-05

Fixed reviewed candidate: `c0bda7f3b0f8b9067eaee5ac70c85910ed3db770`.

Reviewer: `/root/qa_final_neutral`, read-only. Actually ran the same shared KYC95 and SQL75 test sets; these are not additional per-role totals. Creator processing ignores spoofed vendor_data, checks local owner/current session before dedupe and conditions writes on owner/session. Raw KYC table grants and founding INSERT/UPDATE are denied in local SQL; ordinary profile and service-role compatibility pass. Creator full acceptance remains BLOCKED by early processed markers, multi-table transactions, automatic role/age/reward eligibility and real integration gaps. New SQL is not applied remotely.

[Batch evidence and next gates](kyc-binding-2026-12-05.md).
