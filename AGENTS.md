# Notes for coding agents

DiagView adds zoom, pan, a fullscreen viewer, search, export, a minimap, rotation and meeting mode to any SVG diagram already on a web page. Most of those diagrams come from Mermaid, which is why Mermaid comes first below. This file holds the rules you can't read from the code. For setup, the project layout and its design rules, the test commands and the commit convention, read `CONTRIBUTING.md`. For the build, read `BUILD.md`. For the browser test suites, read `tests/e2e/README.md`.

## Mermaid comes first

DiagView makes Mermaid's own output easier to view. The demo pages and the docs show every diagram in the default look of the Mermaid version they load. When a diagram looks wrong inside DiagView, such as text cut off or the diagram shrunk below the size Mermaid drew, fix DiagView's code or CSS. Leave the diagram's colours, fonts, shapes and Mermaid settings as they are. Mermaid loads from its own script, so a bigger Mermaid never counts against DiagView's size limit and is no reason to stay on an older version.

The demo diagrams show what the library does to a real diagram. On phones, leave them at the size and layout Mermaid drew. A wide diagram that needs panning on a small screen is the case DiagView is for.

## Demo pages

Every push to `main` publishes `demo/` to GitHub Pages through `.github/workflows/gh-pages.yml`, and the pages load the last release of DiagView from unpkg. So a demo page can use only what the last release has, and a demo of a new option waits for the release that ships it.

- A page switched to its commented-out `../dist/diagview.umd.js` tag to try a local build goes back to the unpkg tag before you commit. Pages publishes only `demo/`, so the live page would find no `dist/`.
- Mermaid, Panzoom and React load from jsDelivr and unpkg with an `integrity` hash. A new version of one of them needs the new file's hash in every page that loads it.

## The sanitizer

`src/core/sanitize.js` parses the SVG and walks it node by node. It removes blocked tags, event attributes and dangerous URL and CSS values. An earlier version stripped markup with regular expressions, and that broke Mermaid labels.

- To block something new, add a check for that one tag or value inside the DOM walk. Use a regular expression only on one value at a time, such as a URL or a piece of CSS, never on the SVG markup as a whole.
- Copy a diagram only through `cloneSVG()` in `src/core/svg-clone.js`, which copies into `inertDocument()` and takes its sanitizer settings from one place. A copy made in the page with `cloneNode()` loads its images at once, so an `onerror` handler runs before the sanitizer removes it. `verify-image-handler` checks this.
- Strict mode, the default, must keep every structure Mermaid draws, including `<foreignObject>` labels and `<style>` blocks. The "Mermaid fidelity" tests in `tests/sanitize.test.js` check this, so run them after any change and add a fixture when Mermaid draws something new.
- The `permissive` and `off` modes (`security.mode`) are looser on purpose, for sites that trust their own SVG.
- A way around strict mode is a security report. Send it through a private GitHub Security Advisory, as `SECURITY.md` says, not a public issue or pull request.

## The page and its diagram

- DiagView changes the page's own diagram only in the ways `docs/USAGE.md` lists under "SVG sanitization" and "Teardown and reinitialize", and never changes its ids. A new change to it needs its undo in `deinitializeDiagram()` in `src/features/diagram-init.js` and a line in those lists.
- DiagView's CSS styles only its own elements. Rules that reached inside the diagram's `<svg>` or onto the page took the underline off class diagram members, forced the page font on every label, blew up Mermaid label icons and restyled the page's own tooltips. Size only the diagram's root SVG, with `svg:not(svg *)`.
- Every `<button>` DiagView builds sets `type="button"`. A diagram can sit inside the page's `<form>`, and a plain button submits it. `verify-host-form` checks this.
- When DiagView changes something the page owns, it keeps the page's value and puts that one back, never a default. Closing the viewer once emptied the `overflow` the page set on `<html>` and `<body>`, pushed a history entry without the router's `history.state`, and took the page out of its own fullscreen.
- A diagram can sit in a shadow root the page passed to `initShadowRoot()`. Code that looks for diagrams or adds styles goes through `[document, ...state.shadowRoots]`, not `document` alone. `document.activeElement` names only the shadow host, so follow it inside as `saveFocus()` in `src/ui/focus-manager.js` does. Code that looked only at `document` left the toolbar unstyled, opened the wrong diagram from a share link, dropped focus on the page body and lost the saved rotation.

## The viewer's life

- The viewer element is built once, and each open makes a new copy of the diagram and a new Panzoom. A listener or cleanup for one open goes through `addModalListener()` or `addModalCleanupFunction()`, and one for the element's whole life through `addManagedListener()` or `addCleanupFunction()`. Mixing them stopped the `T` shortcut after the first close, lost the focus trap and kept each closed copy in memory.
- Code that resumes after an `await` checks that the same viewer is still open before it acts, as `_isSessionLive()` in `src/ui/modal.js` and `sameViewerCheck()` in `src/features/keyboard.js` do. Without it, a lazy chunk that loaded late turned the laser on, or rotated and zoomed the next diagram.
- Load a feature in `src/features/lazy/` through `loadChunk()` in `src/core/lifecycle.js`, and end the chain with a `.catch`. In the ESM build a chunk fails to load offline, under a strict Content-Security-Policy or when a CDN errors, and the viewer keeps working without it. Closing the viewer and `destroy()` reset only the chunks that already loaded and download none. Most e2e suites load the UMD bundle, which has no chunks, so `tests/lazy-chunk-failure.test.js` and `tests/destroy-chunks.test.js` check this.
- A new shortcut reads its letter through `letterKey(e)` and stops the key with `consume(e)` in `src/features/keyboard.js`. Then it works on a Russian or Greek keyboard, and the page's own key listeners never see it. It also goes in `SHORTCUTS` in `src/ui/keyboard-help.js`, the keyboard shortcuts section of `docs/USAGE.md` and the table in `README.md`.

## Choices that look like bugs

- DiagView never imports Panzoom. It reads `window.Panzoom` each time the viewer opens, so the page brings its own copy as a peer dependency, and without it the viewer opens with zoom and pan off. Check for it with `checkPanzoomDependency()` in `src/core/utils.js`, which wants a function, because an element with `id="Panzoom"` also shows up as `window.Panzoom`.
- Rotation turns an inner `<g class="dv-rot-g">` inside the viewer's SVG, and Panzoom moves the SVG itself, so pans need no rotation correction. The arrow keys, the minimap, search and share links all rely on this. A saved angle goes back through `applyRotationAngle()` in `src/features/lazy/rotate.js`. Writing only `state.rotationAngle` leaves the minimap turned over a diagram that is not. Panzoom resets any pan made right after it starts, so a restored pan waits one more task, as the share link restore and `rememberZoom` do.
- The viewer SVG gets `will-change: transform` only while a pan or zoom runs, and loses it 400 ms after the last move (`armWillChange` in `src/features/panzoom-integration.js`). Set all the time, it makes the zoomed diagram blurry. Never set, it makes Firefox pans jerky.
- Text Colours "Readable" (`src/features/lazy/readable-text.js`) changes the colour of label text that is hard to read against what sits behind it. It changes the fullscreen copy and an export with a background, and the diagram on the page always keeps the colours its author chose. It leaves arrows, strokes and fills alone. Recolouring those needs tests on many real diagrams first, from Mermaid, Graphviz, PlantUML and draw.io.

## Exports

An exported SVG or PNG has to look like the diagram on the page, with nothing from the page around it. The export copies in what the page supplied from outside the SVG: the computed styles listed in `DEFAULT_STYLE_PROPS` in `src/core/svg-clone.js`, the sprite symbols a `<use>` points at, and the fonts the diagram uses on screen (`src/features/export-fonts.js`). Each of these has gone wrong before. A missing `fill-opacity` made dark exports look washed out. When an export looks different from the page, find what the page supplied that the export left out or took by mistake, and check the fix with an e2e test on the exported file, like the `verify-export-*` suites in `tests/e2e/`.

Copy Image and Copy SVG start the clipboard write inside the click, with a promise of the file that is not ready yet (`startCopy` in `src/features/export/clipboard.js`). Safari and Firefox refuse a write that starts later, so the code between a click and `copyToClipboard()` or the Copy SVG call has no `await`. `verify-copy-image` checks this.

## The public API

- A new option gets its default and its JSDoc type in `src/core/config-defaults.js`. DiagView drops any key that is missing there, with an "Unknown config key" warning. Its check goes in `src/core/config-validation.js`, which lists the on/off options by hand.
- A new API call goes in both the `DiagView` object and the named `export` list at the end of `src/index.js`. A new public type also goes in the `DiagView` namespace in `src/index.d.cts`.
- Both need a line in `tests/types/api.ts`, a test in `tests/config.test.js` for an option, and the docs listed in the next section.
- Pages style and set the `diagview-` classes, `--dv-` variables and `data-diagview-` attributes that `README.md` and `docs/` mention. Keep each one working like an API call, or say in `CHANGELOG.md` what changed.
- Share links already sent keep opening, so a change to the `dv-` parameters in the share link table of `docs/USAGE.md` still reads the old ones, as `dv-x` and `dv-y` show. Anyone can write a share link, so cap and check each value, as `dv-q` keeps only its first 200 characters. The `dv:toggle-text-select` event, the `DiagView.state` fields `docs/API.md` lists and the `diagview-canvas-hint-shown` key in `localStorage` count as public too.

## Browsers

The oldest browsers DiagView supports are in "Browser support" in `docs/API.md`. Babel builds for the `browserslist` field in `package.json`, which today means only the newest browsers, so it passes the source through as written and adds no missing functions. Write syntax the oldest supported browsers can read, because one line they cannot parse stops the whole bundle from loading. Check for a newer function before calling it, as `focus-manager.js` does for `checkVisibility`. Give a newer CSS feature a fallback line, as the `rgba()` line before each `color-mix()` in `styles.css` does. In a media query, join conditions with a comma, not `or`. Chrome before 104 and Safari before 16.4 drop a whole block they cannot read. List in that section what an older browser loses.

## Accessibility

DiagView's own text keeps 4.5:1 and its icons and controls 3:1 against the page or canvas they sit on, so fade text with `--dv-muted-text` or `--dv-page-muted`, never `opacity`. The toolbar buttons on each diagram grow to 44px on a touch screen, so a finger hits them. A new control also gets its look under `prefers-reduced-motion` and `forced-colors`, as the blocks at the end of `styles.css` do. Those reduced-motion rules quiet only DiagView's own viewer, menus, notices and buttons, and leave animations inside the diagram running. A panel or the viewer that takes focus gives it back where it was when it closes, and Tab stays inside the open viewer.

## Every change carries its docs

Update whatever describes a change in the same pull request:

- `README.md`, `docs/API.md`, `docs/USAGE.md` and `docs/FAQ.md` for anything a user sees or sets.
- The JSDoc types the build turns into `dist/index.d.ts`, plus `src/index.d.cts` and `tests/types/`, for a change to the public API.
- `SECURITY.md`, which lists what each sanitizer mode removes, for a sanitizer change.
- `CONTRIBUTING.md` and `BUILD.md` for a new module, npm script, build step or size limit.
- `tests/e2e/README.md` for a new or changed e2e suite. Its table gives each suite's check count and the total.
- The demo pages in `demo/` when they show the changed behaviour, and the screenshots in `media/` that `README.md` shows when the part of the viewer they picture changes.
- `CHANGELOG.md` for every change a user can notice.
- This file when a rule or a path in it changes.

A changelog entry goes under `## [Unreleased]` at the top, in the section that fits. Add that heading when the last release removed it. Write the entry like the newest ones in the file. A bold title, then what the user saw go wrong, then what DiagView does now. Give real numbers where there are any, such as a file size before and after.

## Size

`npm run size` checks the compressed size of the minified UMD bundle and the ESM build against the limits in `package.json`. The UMD bundle is close to its limit. `src/ui/styles.css` is minified into both bundles, so CSS counts against the limit too. Measure a change with `npm run build && npm run size` before you add code, and prefer a small change to an old function over a new module.

## Tests

- Before you call a change done, run every check in the `test` job of `.github/workflows/test.yml`. Step 4 of the pull request process in `CONTRIBUTING.md` runs them in one command. `npm test` alone misses the coverage thresholds that CI enforces.
- Fix a bug with a test that fails first. A unit test in `tests/` runs in jsdom, which has no layout, no `matchMedia` and no `CSS.supports`, so a fix that depends on how the browser draws or measures also needs an e2e test in `tests/e2e/`.
- CI runs the e2e suites in Chromium's headless shell, Firefox and WebKit, with the GitHub runner's fonts (DejaVu Sans). Locally, the Chromium suites use the installed Chrome. When an e2e test passes locally and fails in CI, check text widths and fonts first, then fixed waits.
- In a layout test, pin the font, and poll for the state you expect rather than waiting a fixed time. WebKit on the runner is slow enough that a wait of a few hundred milliseconds misses a fade.

## Releases

The maintainer releases. A GitHub release on the tip of `main` runs `.github/workflows/publish.yml`, which publishes to npm with provenance. Leave the version in `package.json` and the git tags as they are.

`package.json` is the only place the version is typed. The build puts it into the bundles, and `scripts/sync-version.js`, which `npm run build` runs first, writes it into the demo pages, the `diagview@x.y.z` links in `README.md` and `docs/`, the bug report template, and the Jest global `__DV_VERSION__` in `package.json`. Leave those version strings to the script. The short `diagview@1` links stay as they are on purpose, because they load the newest 1.x. When you add a full version number to a file the script does not cover, add that file to the script and to the list under Versioning in `BUILD.md`.
