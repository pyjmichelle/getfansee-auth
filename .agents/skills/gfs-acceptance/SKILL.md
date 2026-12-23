---
name: gfs-acceptance
description: Review GetFanSee evidence for an MVP milestone or a release candidate independently.
---

# gfs-acceptance

Verify the complete Git SHA and environment. Compare the claimed change to its base. Match each requirement to a normal case, a denial or failure and a recovery case. Check actual output, exit code, executed case count and source identity. Separate code inspection, synthetic browser checks, local SQL and real isolated service evidence.

Record PASS, FAIL, BLOCKED or NOT RUN per check. Retain failures. A skipped test cannot establish success. For unchanged coverage cite its original SHA and reason for reuse. Rerun affected cases after a fix. Require a fresh full critical-path run on the final release candidate. Never count stale evidence as a new execution.

Return separate Fan and Creator findings plus UI and Security reviews for the same candidate. Include path, expected and observed result, evidence, severity, owner and retest scope. Reviewers never patch product files. Report the actual gap when evidence is missing. Release requires no open P0/P1 or critical gaps, legal and operations signoff, and separate authorization for rollout.

Adapted from obra/superpowers verification-before-completion and VoltAgent qa-expert. See docs/agents/upstream-2026-12-14/sources.json.

## Review history

Read docs/design/review-standards.md before work. Cite applicable rule IDs with actual results and evidence in each review. For a new failure, describe the user impact, counterexample, expected behavior and verification. The implementation owner updates the rule and regression coverage. Independent auditors stay read-only.
