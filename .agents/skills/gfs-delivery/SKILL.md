---
name: gfs-delivery
description: Plan GetFanSee releases, assign parallel work and reconcile shared API or migration changes.
---

# gfs-delivery

Start with docs/planning/mvp-execution-2026-12-14.md and the original HTML and PRD. Identify the next user outcome, pending policy decisions and a measurable exit test. Record the base SHA, owner, branch, exact files, dependencies and verification for each task before editing.

Split by independent failure domain. Assign separate worktrees and branches to writers. Keep shared types, shared components, migration ordering and integration under one owner at a time. Never copy env files, sessions, secrets or customer records. Verify executable hooks in each checkout. A worktree does not isolate credentials or services.

Agree the request, response, persistence and permission contract before parallel UI and API work. Integrate dependency first. Check diffs for overlapping edits and hook evidence. For changed code run targeted tests, governance, check-all, type-check and the default build as appropriate. Use gfs-acceptance for independent review. Report blockers without stalling independent tasks. Never merge to main, deploy or make production changes as part of this workflow.

Adapted from obra/superpowers writing-plans and dispatching-parallel-agents. See docs/agents/upstream-2026-12-14/sources.json.

## Review history

Read docs/design/review-standards.md before work. Cite applicable rule IDs with actual results and evidence in each review. For a new failure, describe the user impact, counterexample, expected behavior and verification. The implementation owner updates the rule and regression coverage. Independent auditors stay read-only.
