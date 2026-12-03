# REVO — Google Docs Revision History Player

A Chrome extension that replays the writing history of Google Docs documents. Watch how documents were written, revision by revision.

## Architecture

### Directory Structure

```
revo-test/
├── src/                    # Source code (unminified)
│   ├── helpers.js          # Utility functions (escapeHtml, formatNumber, etc.)
│   ├── revo.js             # Content script - UI integration with Google Docs
│   ├── background.js       # Service worker - IndexedDB operations
│   ├── db-service.js       # IndexedDB data access layer
│   ├── computation.js      # Timeline/session/paste event calculations
│   └── message-router.js   # Chrome runtime message handlers
├── lib/                    # Third-party libraries (inline copies)
│   ├── jquery.js
│   ├── jquery-ui.js
│   ├── d3.js
│   ├── moment.js
│   ├── async.js
│   └── rickshaw.js
├── css/                    # Stylesheets
│   ├── playback.css
│   ├── stats.css
│   ├── progress.css
│   └── ...
├── tests/                  # Test suites
│   ├── helpers.test.js
│   ├── computation.test.js
│   ├── db-service.test.js
│   ├── message-router.test.js
│   ├── playback.test.js
│   └── stats.test.js
├── scripts/                # Build scripts
│   └── build.mjs           # Modernized build process
├── playback.html           # Playback page
├── stats.html              # Statistics page
├── manifest.json           # Chrome Extension MV3 manifest
├── package.json            # Node.js dependencies
└── eslint.config.js        # Linting configuration
```

### Key Components

| File | Purpose |
|------|---------|
| `src/revo.js` | Content script injected into Google Docs; creates the REVO button and handles UI interactions |
| `src/background.js` | Service worker handling IndexedDB storage and background processing |
| `src/helpers.js` | Shared utilities: HTML escaping, number formatting, time calculations |
| `src/db-service.js` | Abstracted IndexedDB layer with promisified database operations |
| `src/computation.js` | Business logic: timeline computation, session detection, paste event identification |
| `src/message-router.js` | Message routing between content scripts, background, and pages |

## Running Tests

```bash
# Run all tests
npm test

# Run tests in watch mode
npm run test:watch

# Run with coverage
npm test -- --coverage
```

## Building

```bash
# Build for distribution
npm run build

# Output will be in ./dist/
```

## Installation (Development)

1. Open Chrome and navigate to `chrome://extensions/`
2. Enable "Developer mode"
3. Click "Load unpacked"
4. Select the root directory of this project

## License

MIT
