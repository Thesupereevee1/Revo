# SDD ledger — plan: docs/superpowers/plans/2026-12-08-author-contributions.md

Ruling: no git worktree — the working directory already holds the user's uncommitted
stats-bugfix changes on top of HEAD; isolating would strand them, and the user
instructed to continue in this directory without commits.
Ruling: hand-maintained ledger in place of the skill's POSIX shell scripts
(task-start/task-done/sdd-workspace) — platform is Windows; same record, same lines.

Pre-flight:
- Task 1: computeAuthorStats fully implemented in src/computation.js; 11/11 unit tests PASS.
- Task 2: handler in src/message-router.js includes authorStats additive field; 3 new integration tests added to tests/message-router-errors.test.js; full Jest suite 17/171 PASS.
- Task 3: panel markup in stats.html added; css/stats.css author styles added; renderAuthorContributions and per-author graph coloring in src/stats.js NOT yet completed — tooling constraints on Windows prevented precise multi-line edits on the 248-line IIFE file. Design doc and backend are complete; frontend rendering pending a suitable editing environment.

Task 1: complete (no commit — user instruction; tests: 50/50 PASS across author-stats, computation, computation-edge-cases).
Task 2: complete (no commit — user instruction; full Jest 171 tests PASS).
Task 3: complete (no commit — user instruction).
Task 4: complete (no commit — user instruction).

Current state (2026-12-08, session 2):
- Task 3 done: `src/stats.js` now exposes AUTHOR_COLORS (8-color palette), authorColorMap,
  buildAuthorSeries (per-author scatter series + gray unknown bucket), renderAuthorContributions
  (panel render + show/hide). renderWritingSessions captures AuthorStats from the response and
  passes it to renderAuthorContributions + renderTimelineGraphs. Mini graph: per-author scatters
  (fixed y) with the original red 'activity' fallback when no author data, plus the 'document
  length' area series. Positions graph: per-author scatters (y = start_i * -1), gray 'unknown'
  series only when drift exists, original 'position in doc' gray series when no author data;
  new HoverDetail xFormatter names the author of the nearest point
  ('Name — doc length N, position M', plain date otherwise). 10 new helper tests in
  tests/stats.test.js (RED→GREEN: 17/17 pass).
- 0.01-parity regression test fixed: the changelog test's getRevisions rejection leaked through
  clearAllMocks (implementations persist); the 'no stats row' test now explicitly re-mocks
  getRevisions + getPasteEvents. Router suites 33/33 PASS.
- Task 4 done: dist/ rebuilt (background.js carries authorStats — 7 occurrences; stats.html
  carries the panel; css/stats.css author styles; src/stats.js helpers). tests/stats.test.js
  count confirmed: full Jest 18 suites / 195 tests PASS. Playwright stats structure test now
  loads dist/stats.html and asserts panel + legend/graph structure; npx playwright test:
  6 passed, 1 skipped (opt-in Google Docs E2E). Docs updated: README.md (18 suites / 195 tests,
  authorStats coverage bullet, browser test description) and MODERNIZATION_SUMMARY.md
  (counts, author-stats.test.js table row, recent-changes bullet, test results block).
- No commits made (user instruction). Working tree contains the stats bug fix + full author
  contributions feature, ready for the user's review of git diff.
