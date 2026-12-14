---
name: gfs-ui-review
description: Check GetFanSee responsive screens, real controls, keyboard interaction and screenshots against the design handoff.
---

# gfs-ui-review

Map the screen ID in docs/design/getfansee_mockup_2026-11-05.html to the PRD, the route, the actor and the server data. Supplementary references cannot approve business rules. Record missing features and mismatched fields. Do not invent financial values, statistics or working-looking controls.

Walk success, empty, unknown, zero, loading, failure, retry, expired session and denial states where relevant. Verify names and labels, native button/link behavior, Tab order, focus visibility, modal confinement, Escape and return to the opener. Check actual contrast, error announcements, reduced motion and mobile input obstruction. Measure controls after animations settle.

Inspect evidence at 320, 375, 390, 430, 768 and 1440px. Compare bounding rectangles with the viewport and clipping ancestors, including after keyboard interaction. Check 44px targets and safe areas. Look at actual images for open, error and settled states. Distinguish simulated services from real persistence. Report screen, width, file and line, reproduction and severity.

Project-specific checklist informed by Vercel Labs web-design-guidelines and VoltAgent accessibility-tester. Upstream snapshots are indexed in docs/agents/upstream-2026-12-14/sources.json.
