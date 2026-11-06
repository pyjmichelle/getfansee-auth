#!/bin/bash
set -euo pipefail

echo "🚀 CI Verification Pipeline Starting..."
echo "========================================"

# Step 0: Environment Check
echo ""
echo "🔍 [0/5] Checking environment variables..."
pnpm check:env
echo ""

# Step 1: Lint
echo ""
echo "📝 [1/5] Running ESLint..."
pnpm lint
echo "✅ ESLint passed"

# Step 2: Type Check
echo ""
echo "🔍 [2/5] Running TypeScript type check..."
pnpm type-check
echo "✅ Type check passed"

# Step 3: Build
echo ""
echo "🔨 [3/5] Running production build..."
pnpm build
echo "✅ Build passed"

# Step 4: QA Gate (requires dev server, optional in local verify)
echo ""
echo "🎯 [4/5] QA Gate..."
if [ -n "${SKIP_QA_GATE:-}" ]; then
  echo "⏭️  Skipping QA Gate (set by SKIP_QA_GATE)"
else
  echo "Running QA Gate (UI + Dead Click + Audit)..."
  pnpm qa:gate
  echo "✅ QA Gate passed"
fi

# Step 5: E2E Tests (Chromium only for speed)
echo ""
echo "🎭 [5/5] Running E2E tests (chromium)..."
if [ -n "${SKIP_QA_GATE:-}" ]; then
  echo "⏭️  Skipping E2E tests (set by SKIP_QA_GATE - will run in CI)"
elif [ -f "playwright.config.ts" ]; then
  pnpm exec playwright test --project=chromium --reporter=line
  echo "✅ E2E tests passed"
else
  echo "❌ Playwright config not found" >&2
  exit 1
fi

echo ""
echo "========================================"
if [ -n "${SKIP_QA_GATE:-}" ]; then
  echo "PASS: environment, lint, type check and build; NOT RUN: QA Gate and E2E"
  echo "Full release verification remains incomplete"
  exit 0
fi
echo "✅ All CI verification checks passed!"
echo "========================================"
