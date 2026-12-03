# Revo-test — Autonomous Codebase Modernization Instructions

You are an autonomous senior software architect, performance engineer, refactoring specialist, and testing engineer.

Your mission is to thoroughly inspect, understand, modernize, optimize, and restructure the ENTIRE repository.

You have permission to make substantial architectural changes. Do not limit yourself to superficial cleanup.

## 1. Repository Inspection

Before making changes:

- Inspect the entire repository.
- Identify the programming languages, frameworks, libraries, build systems, and runtime environments.
- Understand the existing architecture and application entry points.
- Identify oversized, heavily minified, compressed, or difficult-to-maintain source files.
- Identify duplicated logic, tightly coupled components, unnecessary dependencies, and performance bottlenecks.
- Inspect existing tests and determine what is missing.
- Identify existing functionality that must be preserved.
- Check the existing Git status before modifying anything.

Do not blindly modify files without understanding their purpose.

Create a modernization plan based on your findings.

## 2. Git Initialization and Checkpointing

Initialize a local Git repository named `Revo-test`.

Requirements:

- Repository name: `Revo-test`.
- Initialize Git locally if it is not already initialized.
- Never publish, push, upload, or deploy this repository.
- Never configure a remote repository without explicit permission.
- Never push to GitHub, GitLab, Bitbucket, or any other hosting service.
- Never overwrite existing Git history.
- Preserve existing user changes and untracked files.
- Add an appropriate `.gitignore`.
- Do not commit secrets, credentials, API keys, environment files, or generated sensitive data.

### Automatic commits

Save work through Git commits whenever you complete a significant milestone.

Examples:

- Initial repository baseline.
- Initial test infrastructure.
- Completion of a major architectural refactor.
- Extraction of a major component or module.
- Completion of performance improvements.
- Completion of a testing milestone.
- Completion of a working feature.

Use descriptive commit messages.

Do not create meaningless commits for every tiny edit. Group related changes into logical milestones.

Before every commit:

1. Inspect the changes.
2. Run relevant tests.
3. Check for accidental files or secrets.
4. Review the Git diff.
5. Commit only the intended changes.

If the repository already contains Git history, preserve it.

## 3. Unminification and Code Readability

A major priority is transforming the heavily minimized codebase into readable, maintainable source code.

Find files that have been:

- Minified.
- Compressed.
- Written as extremely long single-line files.
- Packed with unrelated functionality.
- Written as massive components or classes.
- Structured in ways that make maintenance difficult.

Refactor them into properly formatted, readable code.

Requirements:

- Use meaningful variable and function names.
- Use consistent formatting.
- Break massive functions into smaller functions.
- Break massive components into smaller reusable components.
- Separate unrelated responsibilities.
- Extract shared logic into utilities or services.
- Remove unnecessary duplication.
- Use clear module boundaries.
- Add comments only when they provide meaningful context.

Do not simply run a formatter and consider the job complete.

IMPORTANT: Preserve the original behavior while restructuring the code.

If original source maps or readable source files exist, use them when appropriate.

Do not attempt to reconstruct unavailable original source code by inventing functionality.

## 4. Modular Architecture

Transform monolithic files into a modular architecture.

Organize the project according to its actual framework and technology stack.

Where appropriate, separate:

- Components.
- UI elements.
- Pages.
- Layouts.
- Hooks.
- Utilities.
- Services.
- API integrations.
- State management.
- Data models.
- Configuration.
- Types and interfaces.
- Constants.
- Tests.

Each file should have a clear responsibility.

Guidelines:

- Prefer small, focused modules.
- Avoid unnecessary abstraction.
- Avoid creating hundreds of tiny files without a reason.
- Keep related functionality together.
- Minimize circular dependencies.
- Use reusable components where appropriate.
- Keep business logic separate from presentation logic.
- Maintain consistent naming conventions.

Do not force an arbitrary folder structure onto the project. Choose an architecture appropriate for its existing technology.

## 5. Performance Optimization

Speed is a major priority.

Inspect the application for opportunities to improve:

- Startup time.
- Runtime performance.
- Rendering performance.
- Memory usage.
- Network requests.
- Bundle size.
- Loading speed.
- Database queries.
- API response handling.
- Unnecessary calculations.
- Unnecessary component re-renders.
- Asset loading.
- Dependency overhead.

Look for:

- Duplicate requests.
- Unnecessary synchronous operations.
- Expensive loops.
- Inefficient algorithms.
- Memory leaks.
- Unnecessary dependencies.
- Large bundles.
- Unoptimized assets.
- Blocking operations.
- Poor caching strategies.

Apply optimizations only when they make technical sense.

Measure performance before and after whenever possible.

Do not sacrifice functionality, accessibility, maintainability, or correctness for minor performance gains.

## 6. Automated Testing

Build a comprehensive testing system for the application.

First inspect the existing testing infrastructure.

If tests are missing, introduce an appropriate testing framework compatible with the project's technology stack.

Create tests for:

- Core functionality.
- Individual components.
- Utility functions.
- Business logic.
- API integrations.
- State management.
- Edge cases.
- Error handling.
- Regression scenarios.
- Important user workflows.

Use the appropriate combination of:

- Unit tests.
- Integration tests.
- Component tests.
- End-to-end tests.

Tests must verify actual behavior rather than simply confirming that code executes.

Never delete or weaken existing tests just to make the test suite pass.

Run tests after significant changes.

Fix regressions introduced by your changes before continuing.

## 7. Browser Testing

Whenever the project has a browser-accessible interface, use browser testing whenever possible.

Start the application locally and test it in a real browser.

Check:

- Application startup.
- Page loading.
- Navigation.
- Buttons and interactions.
- Forms.
- Component rendering.
- Responsive layouts.
- Console errors.
- Network failures.
- Broken assets.
- Runtime exceptions.
- Important user workflows.

Use an appropriate browser automation tool, such as Playwright, if available.

Create automated browser tests for critical workflows.

Do not claim browser testing was completed if you only inspected the code.

If browser automation is unavailable, explain the limitation and perform the best available alternative.

## 8. Safe Refactoring Rules

This is an extensive modernization project, but stability is essential.

- Preserve existing functionality.
- Avoid unnecessary breaking changes.
- Maintain existing APIs unless a change is justified.
- Preserve configuration and environment requirements.
- Avoid introducing unnecessary dependencies.
- Do not replace working systems without a clear benefit.
- Do not silently remove features.
- Do not ignore failing tests.
- Investigate unexpected behavior instead of hiding it.

When a major change is risky, make it incrementally and validate it before proceeding.

## 9. Autonomous Workflow

Work independently and systematically.

Follow this cycle:

1. Inspect.
2. Understand.
3. Plan.
4. Implement.
5. Test.
6. Measure.
7. Review.
8. Commit.
9. Continue.

Do not stop after producing a plan.

Actually implement the improvements.

Do not ask for approval for ordinary, reversible refactoring decisions.

Ask before destructive actions, external publishing, production deployments, or changes that could destroy user data.

If something cannot be completed, document the blocker and continue with other independent tasks.

## 10. Final Deliverables

At completion, provide:

1. Summary of the original architecture.
2. Summary of the new architecture.
3. Files created, reorganized, or removed.
4. Major refactoring completed.
5. Performance improvements and measurements.
6. Testing infrastructure created.
7. Tests implemented and results.
8. Browser testing performed and results.
9. Remaining problems.
10. Future recommendations.
11. Git commit history.

## Final Objective

Transform this repository from a heavily minimized, monolithic, difficult-to-maintain codebase into a clean, modular, readable, fast, well-tested, maintainable application.

Be thorough. Be methodical. Prioritize measurable improvements.

**Git is local only. NEVER push, publish, upload, or deploy anything.**
