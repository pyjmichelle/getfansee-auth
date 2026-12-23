---
name: gfs-ui-review
description: Check GetFanSee responsive screens, real controls, keyboard interaction and screenshots against the design handoff.
---

# gfs-ui-review

Map the screen ID in docs/design/getfansee_mockup_2026-11-05.html to the PRD, the route, the actor and the server data. Supplementary references cannot approve business rules. Record missing features and mismatched fields. Do not invent financial values, statistics or working-looking controls.

Walk success, empty, unknown, zero, loading, failure, retry, expired session and denial states where relevant. Verify names and labels, native button/link behavior, Tab order, focus visibility, modal confinement, Escape and return to the opener. Check actual contrast, error announcements, reduced motion and mobile input obstruction. Measure controls after animations settle.

Inspect evidence at 320, 375, 390, 430, 768 and 1440px. Compare bounding rectangles with the viewport and clipping ancestors, including after keyboard interaction. Check 44px targets and safe areas. Look at actual images for open, error and settled states. Distinguish simulated services from real persistence. Report screen, width, file and line, reproduction and severity.

Project-specific checklist informed by Vercel Labs web-design-guidelines and VoltAgent accessibility-tester. Upstream snapshots are indexed in docs/agents/upstream-2026-12-14/sources.json.

## Size and typography review

Apply the locally adapted [UI UX Pro Max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) priorities for accessibility and touch, then [Web Interface Guidelines](https://github.com/vercel-labs/agent-skills/tree/main/skills/web-design-guidelines) for keyboard and forms. Reviewed SKILL.md blobs bf4593306c4fa9487cadeef295240305b5b1f7b1 and 6e67f6e080d104973fe89a7903464c74d980edca respectively. Use the original HTML for geometry and docs/design/DESIGN_V6_REFERENCE.md for local sizing.

Inspect computed rem sizes against styles/ui-scale.css. For S2 check the 20px visible circle independently from its 44px target, first-line alignment, keyboard focus, label click and legal links. Check form spacing after toggling hints. Verify 16px inputs and wrapping at enlarged text sizes. Recheck shared controls on both Fan and Creator surfaces.

## Review history

Read docs/design/review-standards.md before work. Cite applicable rule IDs with actual results and evidence in each review. For a new failure, describe the user impact, counterexample, expected behavior and verification. The implementation owner updates the rule and regression coverage. Independent auditors stay read-only.
