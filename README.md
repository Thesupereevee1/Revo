# REVO — Google Docs Revision History Player

**Replay the writing process, one revision at a time.**

REVO is a Chrome extension that lets you explore and replay the revision history of Google Docs documents. Instead of simply viewing the finished document, REVO lets you watch how it evolved over time, revision by revision.

Explore document changes, navigate through writing sessions, identify potential paste events, and gain insights into how a document was created.

## Features

- **Revision Playback** — Replay a document's writing history revision by revision.
- **Interactive Timeline** — Navigate through document history and jump between individual revisions.
- **Document Reconstruction** — Rebuild document snapshots from revision change data.
- **Writing Session Analysis** — Identify writing sessions and explore activity over time.
- **Paste Event Detection** — Identify potential paste events within document revision history.
- **Document Statistics** — Explore writing activity, authors, sessions, and document statistics.
- **Local Data Storage** — Uses IndexedDB to manage collected revision data.

## Project Structure

```text
revo/
├── src/                         # Application source code
│   ├── helpers.js               # Shared utility functions
│   ├── revo.js                  # Google Docs content script and UI
│   ├── background.js             # Chrome MV3 service worker
│   ├── db-service.js             # IndexedDB data access layer
│   ├── computation.js            # Timeline and session calculations
│   ├── changelog.js              # Revision payload normalization
│   ├── render.js                 # Document snapshot reconstruction
│   ├── message-router.js         # Extension message routing
│   ├── playback.js               # Revision playback interface
│   └── stats.js                  # Statistics interface
│
├── lib/                         # Third-party libraries
├── css/                         # Application stylesheets
├── images/                      # Extension icons and UI assets
├── tests/                       # Automated tests
├── scripts/
│   ├── build.mjs                # Production build script
│   └── bench.cjs                # Benchmarks
│
├── playback.html                # Playback page
├── stats.html                   # Statistics page
├── data-getter.js               # Playback data-fetching script
├── injected.js                  # Main-world injected script
├── manifest.json                # Chrome extension manifest
├── package.json                 # Dependencies and npm scripts
├── playwright.config.cjs        # Playwright configuration
├── eslint.config.cjs             # ESLint configuration
├── LICENSE.md                   # EEVEE License
└── dist/                        # Generated extension build (gitignored)
```

### Core Modules

| Module                  | Description                                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------- |
| `src/revo.js`           | Injects the REVO interface into Google Docs and handles user interactions.                                    |
| `src/background.js`     | Initializes IndexedDB and coordinates background extension operations.                                        |
| `src/helpers.js`        | Provides shared utilities for HTML escaping, formatting, and time calculations.                               |
| `src/db-service.js`     | Provides a promise-based interface for IndexedDB operations.                                                  |
| `src/computation.js`    | Handles timeline generation, writing session detection, and paste event identification.                       |
| `src/changelog.js`      | Normalizes Google Docs `revisions/load` responses, including anti-XSSI prefixes and tuple-based change lists. |
| `src/render.js`         | Reconstructs document snapshots from normalized revision changes.                                             |
| `src/message-router.js` | Routes messages between content scripts, the background service worker, and extension pages.                  |
| `src/playback.js`       | Powers revision playback, timeline scrubbing, and tab switching.                                              |
| `src/stats.js`          | Powers document statistics, including writing sessions and author information.                                |

## Getting Started

### Prerequisites

Before installing REVO, make sure you have:

- [Google Chrome](https://www.google.com/chrome/)
- [Node.js](https://nodejs.org/) and npm
- Git

### Installation

Clone the repository:

```bash
git clone https://github.com/Thesupereevee1/Revo
cd revo
```

Install dependencies:

```bash
npm install
```

## Building

Generate the Chrome extension build:

```bash
npm run build
```

This creates the `dist/` directory, containing the complete unpacked Chrome extension.

### Loading the Extension

1. Open Google Chrome.
2. Navigate to `chrome://extensions/`.
3. Enable **Developer mode**.
4. Click **Load unpacked**.
5. Select the project's `dist/` directory.
6. Open a Google Docs document and look for the REVO interface.

The extension must be rebuilt after source changes for those changes to appear in the generated build.

## Development

To automatically rebuild the extension when source files change:

```bash
npm run dev
```

### Build Process

The build script (`scripts/build.mjs`) handles the following operations:

**1. Background Service Worker Bundling**

- Uses esbuild to bundle `src/background.js`.
- Produces a self-contained classic IIFE at `dist/background.js`.
- Ensures compatibility with Chrome Manifest V3 service workers, which do not support CommonJS `require()`.

**2. Application Asset Compilation**

Copies the required application assets into `dist/`, including:

- Content scripts and page scripts
- Third-party libraries from `lib/`
- Stylesheets from `css/`
- Images and extension icons
- HTML pages
- `injected.js`

**3. Manifest Generation**

Generates `dist/manifest.json` and configures the background service worker to use the bundled `dist/background.js`.

The resulting `dist/` directory contains everything required to load REVO as an unpacked Chrome extension.

**Note:** The `dist/` directory is generated automatically. Make source changes in the appropriate project directories rather than editing generated files directly.

## Testing

REVO includes automated unit, integration, and browser tests.

### Jest — Unit and Integration Tests

Jest runs the unit and integration test suites using jsdom.

Run all tests with coverage:

```bash
npm test
```

Run all tests without coverage:

```bash
npx jest
```

Run tests in watch mode:

```bash
npm run test:watch
```

Run source-focused tests:

```bash
npm run test:unit
```

The Jest test suites cover:

- Shared utility functions
- Timeline and session computations
- IndexedDB operations
- Message routing
- Revision payload normalization
- Document reconstruction
- Google Docs integration
- Playback functionality
- Statistics functionality
- Per-author contribution aggregation (`computeAuthorStats` / `authorStats`)
- Background service worker integration
- Edge cases
- CSS asset checks
- Extension page asset references (HTML script tags resolve to existing files)

**Verified results:** 18 test suites and 195 tests passing.

### Playwright — Browser Tests

Playwright runs browser-level tests in headless Chromium.

Run the browser tests:

```bash
npx playwright test
```

The three browser test files are:

| Test File                             | Description                                                                             |
| ------------------------------------- | --------------------------------------------------------------------------------------- |
| `tests/browser-playwright.test.cjs`   | Loads the extension in a real browser context; verifies the built `stats.html` structure, including the Author contributions panel. |
| `tests/extension-playwright.test.cjs` | Launches Chromium with the extension and verifies the service worker and `injected.js`. |
| `tests/revo-click-mock.test.cjs`      | Tests an actual click on `#revo` using a mock Google Docs page.                         |

Playwright is configured through `playwright.config.cjs` and uses the `.test.cjs` pattern to keep browser tests separate from Jest's `.test.js` suites.

## Console Inspection

Two DevTools-console commands on any Google Doc with REVO active:

- `await REVO.revisions()` / `await REVO.revision(n)` — retrieve the document's revision history in Google Docs' **original wire format**: byte-exact raw response (including the `)]}'` anti-XSSI prefix), untouched `[op, timestamp, uid, revno]` tuples, `ibi`/`si`/`ei` offsets, per-revision inspection. Ranges: `REVO.revisions({ start, end })`.
- `await REVO.document()` — inspect the current document exactly as the existing script sees it: per-tab character cells, explicit paragraph boundaries, suggestion spans (`sug`/`sugd`), character counts, rendered snapshots from `render.js`. Three explicit zones: `sourceData` (verbatim source) vs `reconstructed` (what `render.js` builds) vs `unavailableFromSource` (page breaks, section breaks + layout, headers/footers, table objects, named styles — what the source cannot provide; nothing is invented).

Same authentication + shared URL construction as the built-in pipeline (lives on `window.revo`); no new permissions or endpoints. Errors are explicit (`TOKEN_MISSING`, `HTTP_403`, `PARSE_FAILED`, ...). Caching is explicit: `REVO.revisions()` / `REVO.document()` always fetch live; `REVO.revision(n)` reuses the last fetch only when it covers `n`, tagged `fromCache` + `fetchedAt`.

Full documentation + examples: [docs/console-inspection.md](docs/console-inspection.md)

## Technology Stack

| Technology                    | Purpose                            |
| ----------------------------- | ---------------------------------- |
| JavaScript (CommonJS)         | Application source modules         |
| Chrome Extensions Manifest V3 | Browser extension platform         |
| IndexedDB                     | Local revision data storage        |
| esbuild                       | Background service worker bundling |
| Jest                          | Unit and integration testing       |
| jsdom                         | Browser environment simulation     |
| Playwright                    | Real-browser testing               |
| jQuery / jQuery UI            | UI functionality                   |
| D3.js                         | Data visualization                 |
| Rickshaw                      | Timeline and chart visualization   |
| Moment.js                     | Date and time handling             |
| Async.js                      | Asynchronous utilities             |

## License

REVO is licensed under the **EEVEE License**.

Copyright (c) 2026 Thesupereevee

See [LICENSE.md](LICENSE.md) for the complete license terms.

All copies, forks, and derivative works must be distributed under the same EEVEE License. Alternative licenses are not permitted.

---

**REVO — See how the document came to be.**
