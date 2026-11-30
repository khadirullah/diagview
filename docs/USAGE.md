# DiagView usage guide

Complete guide from basic setup to advanced integration patterns.

---

## Table of contents

1. [Installation](#1-installation)
2. [Auto-initialization](#2-auto-initialization)
3. [Manual initialization](#3-manual-initialization)
4. [Layout modes](#4-layout-modes)
5. [Per-diagram overrides](#5-per-diagram-overrides)
6. [Search](#6-search)
7. [Export](#7-export)
8. [Share links](#8-share-links)
9. [Meeting mode](#9-meeting-mode)
10. [Rotation](#10-rotation)
11. [Text select mode](#11-text-select-mode)
12. [Minimap](#12-minimap)
13. [Theming](#13-theming)
14. [SVG sanitization](#14-svg-sanitization)
15. [Shadow DOM](#15-shadow-dom)
16. [Remember zoom](#16-remember-zoom)
17. [Keyboard shortcuts](#17-keyboard-shortcuts)
18. [Runtime updates](#18-runtime-updates)
19. [Callbacks](#19-callbacks)
20. [Framework integration](#20-framework-integration)
21. [Mermaid integration](#21-mermaid-integration)
22. [Advanced configuration](#22-advanced-configuration)
23. [Programmatic control](#23-programmatic-control)
24. [Troubleshooting](#24-troubleshooting)
25. [Watermark](#25-watermark)

---

## 1. Installation

### CDN

```html
<!-- Required: Panzoom (zoom/pan physics) -->
<script src="https://cdn.jsdelivr.net/npm/@panzoom/panzoom@4.5.1/dist/panzoom.min.js"></script>

<!-- DiagView (latest stable) -->
<script src="https://cdn.jsdelivr.net/npm/diagview@1.3.0/dist/diagview.umd.min.js"></script>
<!-- Or for auto-updates within v1: diagview@1 -->
```

### npm

```bash
npm install diagview @panzoom/panzoom
```

```javascript
import DiagView from "diagview"; // resolves dist/esm/index.js
```

CommonJS code and Jest use `require()`, which resolves `dist/diagview.umd.cjs`:

```javascript
const DiagView = require("diagview");
```

### Bundler (Vite, Webpack, Rollup)

```javascript
// vite.config.js
// Mark Panzoom as external if you load it from a CDN
export default {
  build: {
    rollupOptions: {
      external: ["@panzoom/panzoom"],
    },
  },
};
```

DiagView does not import Panzoom. It only reads `window.Panzoom` at runtime. If you install Panzoom locally, import it and assign it before the viewer first opens. DiagView checks for it each time the viewer opens. Set it before `init()` if you use share links, because a share link opens the viewer right after `init()`.

```javascript
import Panzoom from "@panzoom/panzoom";
window.Panzoom = Panzoom;
```

Without `window.Panzoom`, the viewer still opens but zoom and pan are off. The console logs "Panzoom library not found" and a toast says zoom needs Panzoom. Keyboard shortcuts other than `Esc` and `?` do nothing.

---

## 2. Auto-initialization

When the page has no `data-diagview-no-auto-init` attribute, DiagView automatically scans for diagrams and initializes itself after `DOMContentLoaded`. The default selector is:

```
.diagram, .chart, [data-diagram]
```

Any element containing an `<svg>` child that matches this selector is enhanced. The selector can also match the `<svg>` itself, as in `<svg class="diagram">`. That SVG gets the same card and toolbar, in the place where it stood. An `<svg>` drawn inside another SVG belongs to that drawing and is left alone. An empty `<svg>` that a script such as D3 fills later is set up once something is drawn in it.

```html
<!-- Auto-detected ✅ -->
<div class="diagram"><svg>...</svg></div>
<div class="chart"><svg>...</svg></div>
<div data-diagram><svg>...</svg></div>

<!-- Not detected by default ❌ -->
<figure class="my-svg"><svg>...</svg></figure>
```

Auto-init only runs when the page has at least one element that matches the default selector. An element with a `data-diagview-auto-init` attribute anywhere on the page forces auto-init, even when the script tag opts out.

To match a custom selector:

```html
<script src="diagview.umd.min.js" data-diagview-no-auto-init></script>
<script>
  DiagView.init({ diagramSelector: ".my-svg, figure.diagram" });
</script>
```

### Timing

Auto-init never runs synchronously. It is scheduled one task after `DOMContentLoaded` (or one task after the library finishes evaluating when it is loaded with `type="module"`, `defer`, or after the page has already parsed). A `DiagView.init({...})` call that runs before that task cancels the pending auto-init, and your options win. Calls from a bundler entry point, a `<script type="module">`, a `defer` script or a plain script right after the tag all run in time. The opt-out attribute is only required when your own `init()` happens later than that, for example after an `await` (Mermaid rendering, a fetch) or from a framework effect.

`init()` also works from a script in `<head>`. The page has no `<body>` at that point, so DiagView waits for `DOMContentLoaded` and starts then. The promise `init()` returns resolves once it has started. On a page that has finished loading and has no `<body>`, such as an SVG file, `init()` logs a warning and resolves without starting.

The opt-out attribute works on any element. Put it on the library's `<script>` tag, on your own script tag, or on `<html>`. A bundled app has no script named `diagview`, so use `<html>` or the app's own tag:

```html
<html data-diagview-no-auto-init></html>
```

---

## 3. Manual initialization

Use `data-diagview-no-auto-init` on the script tag to take full control:

```html
<script src="diagview.umd.min.js" data-diagview-no-auto-init></script>
<script>
  document.addEventListener("DOMContentLoaded", () => {
    DiagView.init({
      layout: "header",
      accentColor: "#6366f1",
    });
  });
</script>
```

**Order matters with async diagram libraries.** Always wait for the diagram library to finish rendering before calling `DiagView.init()`:

```javascript
// ✅ Mermaid renders first, then DiagView scans
await mermaid.run();
DiagView.init({ diagramSelector: ".mermaid" });

// ❌ DiagView scans before Mermaid outputs SVG
DiagView.init({ diagramSelector: ".mermaid" });
await mermaid.run();
```

---

## 4. Layout modes

In every layout a click on the diagram opens the fullscreen viewer. A click on a link or a Mermaid `click` node inside the diagram only does what that link or node does. A click with `Ctrl`, `Shift`, `Alt` or `Cmd` held leaves the viewer closed, and so does a click that a handler inside the diagram has already cancelled with `preventDefault()`.

### Floating (default)

The floating layout keeps the diagram area clean. On hover, the buttons fade in at the bottom of the card. On touch screens they are always shown and grow from 36px to 44px, so a finger hits them. They use the same `ui.buttons.style` as the header layout, so see [Button style](#button-style) to change their look. In fullscreen, a FAB (Floating Action Button) at the bottom-right gives access to export, share, rotate, and meeting mode.

```javascript
DiagView.init({ layout: "floating" });
```

### Header

A toolbar sits above each diagram. On desktop it fades in when you hover the diagram or tab into it; on touch screens it is always visible, and its buttons grow from 34px to 44px. It shows the diagram's title (from `data-title`, the SVG `<title>` element or a Mermaid chart title) on the left, and action buttons on the right. The title is a muted shade of the page text that keeps 4.5:1 against the page (see [Theming](#13-theming)). A long title wraps onto a second line. A title too long even for two lines ends in "...", and resting the mouse on it shows the whole title.

```javascript
DiagView.init({ layout: "header" });
```

**Title resolution order:**

1. `data-title` attribute on the container element
2. A `<title>` element directly inside the `<svg>`. Mermaid writes `accTitle` there. PlantUML and Graphviz put a `<title>` on every shape as a tooltip, and those do not count.
3. A chart title drawn on the diagram. Mermaid draws `title` this way for flowcharts and class, state, ER, requirement, pie, Gantt and git diagrams. Text deeper in the diagram, such as a node label, does not count.
4. Fallback: `"DIAGRAM"`

The diagram type, such as "flowchart" in Mermaid's `aria-roledescription`, is not used as a title. DiagView does not pick up the drawn title of other Mermaid diagrams, such as sequence, journey, timeline or C4 diagrams, so give those a `data-title` or an `accTitle`.

Export file names use the same order, with `diagram_export` as the fallback, and keep the first 50 characters of a longer title. A timestamp follows, as in `checkout_sequence_2026-09-28_011554.png`.

Screen readers get the title as well. In every layout, an `<svg>` with no name of its own gets an `aria-label` with the title, so a screen reader names the drawing on the page and its copy in the viewer. DiagView sets no `role`. An SVG that already has a `<title>`, an `aria-label` or an `aria-labelledby`, as Mermaid writes for `accTitle`, keeps its own name. So does an SVG marked `aria-hidden="true"`, `role="none"` or `role="presentation"`. A diagram without a title gets no label, and `destroy()` removes the label again.

```html
<!-- Shows "MY PIPELINE" in the header -->
<div class="diagram" data-title="My Pipeline">
  <svg>...</svg>
</div>

<!-- Shows "AUTH FLOW" from SVG title -->
<div class="diagram">
  <svg>
    <title>Auth Flow</title>
    ...
  </svg>
</div>

<!-- Shows "ORDER FLOW" from the Mermaid chart title -->
<pre class="mermaid">
---
title: Order flow
---
flowchart LR
  Cart --> Pay
</pre>
```

### Off

No controls are injected. Clicking the diagram opens the fullscreen viewer. Over it the cursor turns into the same `zoom-in` magnifier that a card shows in the other layouts. Links inside the diagram keep their own cursor. DiagView adds its stylesheet after the page's own CSS, and its rule is more specific than a single class, so `.diagram { cursor: pointer; }` loses. Add `!important`, as in `.diagram { cursor: pointer !important; }`, or use a selector such as `div.diagram[data-diagview-init]`.

`Tab` stops on the diagram, which then shows an outline in the accent colour. `Enter` or `Space` opens the viewer, and `Space` does not scroll the page. Closing the viewer puts focus back on the diagram. A mouse click or a tap shows no outline. Screen readers announce the diagram as a button. With `data-title="Order flow"`, an SVG `<title>` or a Mermaid chart title of "Order flow", its name is "Open Order flow in fullscreen". Without a title it is "Open diagram in fullscreen". A diagram with its own links, such as Mermaid `click` links, is a group named "Order flow, press Enter to open fullscreen" instead, since a button must not hold links. `Tab` goes on to each link. `Enter` on a link follows it. DiagView keeps a `tabindex`, `role` or `aria-label` you set on the element.

```javascript
DiagView.init({ layout: "off" });
```

This is the most performant layout for dense pages with many diagrams.

#### Hint that the diagram opens

The `zoom-in` cursor tells a mouse user that the diagram opens. A phone or tablet has no cursor, so nothing tells a visitor there. Set `offHint` to add a small hint. The default, `"none"`, adds nothing, so a page that does not set it looks the same as before.

```javascript
DiagView.init({ layout: "off", offHint: "label" });
```

| Value     | With a mouse                                                  | On a touch screen                                       |
| --------- | ------------------------------------------------------------- | ------------------------------------------------------- |
| `"none"`  | Nothing                                                       | Nothing                                                 |
| `"icon"`  | Round expand badge in the top-right corner, on hover or focus | The same badge, always shown                            |
| `"label"` | Badge with "Click to expand", on hover or focus               | Badge with "Tap to expand", always shown                |
| `"below"` | Nothing, since the cursor is the hint                         | "Tap to expand" with the icon, right aligned underneath |

The badge is 32px high and sits 8px in from the top-right corner of the diagram. With a mouse it fades in when the pointer is over the diagram or the diagram has keyboard focus. A device without hover shows it all the time.

The badge sits over the diagram, so it can cover a legend or a node in the top-right corner. Use `"below"` for such a diagram. To change the hint for one diagram only, set `data-diagview-off-hint` on its element:

```html
<div class="diagram" data-diagview-off-hint="below">...</div>
```

DiagView ignores an unknown value in the attribute and logs a warning.

`offHintText` sets the words. `"label"` uses `mouse` on a device with a mouse and `touch` on a touch screen. `"below"` uses only `touch`. Leave out a key to keep its default:

```javascript
DiagView.init({
  layout: "off",
  offHint: "label",
  offHintText: { mouse: "Click to enlarge", touch: "Tap to enlarge" },
});
```

Clicks on the hint go through to the diagram. A device with no hover or a coarse pointer counts as a touch screen, the same test the floating toolbar uses. Screen readers skip it, because the diagram's own name already says "Open ... in fullscreen". The hint shows only with `layout: "off"`, and never in the fullscreen viewer, in exports, in search or in the minimap. A diagram that failed to draw gets no hint, and `destroy()` removes it.

For `"icon"` and `"label"` DiagView adds the class `diagview-off-host` to the diagram element. It sets `position: relative` so the badge can sit in the corner. The hint itself has the classes `diagview-off-hint` and `diagview-off-hint--icon`, `diagview-off-hint--label` or `diagview-off-hint--below`, so the page can restyle it. The words use the font of the page's `<body>`, so a diagram inside a `<pre>` does not turn them monospace. When the selector matches the `<svg>` itself, the hint goes right after the SVG, under it and right aligned, since a badge cannot sit inside an SVG. The hint is then outside the SVG, so a tap on it does not open the diagram.

`"below"` is a block at the end of the diagram element. If the page makes that element a flex row, as some themes do for `.mermaid`, the line sits beside the SVG instead of under it. Set `flex-direction: column` on that element to move it under.

### Diagram size

In the floating and header layouts a diagram shows at its own size, centred in the card. A diagram wider than the card shrinks to fit. A tall diagram keeps its own height, as it does with `layout: "off"`, and the page scrolls past it. The card around a short diagram hugs it, with 24px of padding above and below, or 12px on a screen under 640px wide. The card has no padding at the sides, so a diagram that fills the card is as wide as it is with `layout: "off"`. To add room at the sides, set `--dv-card-padding`, for example `.diagview-wrapper { --dv-card-padding: 24px; }`. The markup does not change this. A `<pre class="mermaid">` on its own, the same `<pre>` inside a `<div class="diagram">`, and an `<svg>` in a `<figure>` with a caption all keep the width their tool drew, and the caption sits under the diagram. The caption keeps the page's own alignment, so add `figcaption { text-align: center; }` to the page to centre it under the diagram. An SVG with only a `viewBox` has no size of its own, so it fills the card. The fullscreen viewer fits every diagram to the screen either way. With `layout: "off"` DiagView adds no wrapper around the diagram, so the page's own CSS sets its size.

To make every diagram fill the card, as earlier versions did, add this rule to the page:

```css
.diagview-wrapper .diagview-viewport svg:not(svg *) {
  width: 100% !important;
  max-width: 100% !important;
}
```

DiagView adds its stylesheet at the end of `<head>` when it starts, after the page's own CSS, so keep `.diagview-wrapper` in the selector. The shorter `.diagview-viewport svg` loses to DiagView's `width` rule. `:not(svg *)` leaves an `<svg>` inside the diagram alone, such as a Mermaid icon in a label, so it keeps its own size. To enlarge only some diagrams, put a class such as `big` on the diagram element and use `.diagview-viewport .big svg:not(svg *)` as the selector.

To cap the height, set `--dv-max-height` on the page. A diagram taller than the cap shrinks until it fits, and a shorter one keeps its size. `80vh` is the cap earlier versions used:

```css
:root {
  --dv-max-height: 80vh;
}
```

Set it on one diagram element instead of `:root` to cap only that diagram. A tall diagram that fills the card through the rule above grows taller still, so pair that rule with the cap. The fullscreen viewer ignores both.

For a diagram in a shadow root, put the rule in a `<style>` inside that root. CSS on the page does not reach into a shadow root, and `initShadowRoot()` installs DiagView's stylesheet there. `--dv-max-height` on the page's `:root` is the exception. CSS variables inherit into a shadow root, so it caps those diagrams too.

---

## 5. Per-diagram overrides

Set any of the following `data-diagview-*` attributes directly on a diagram container to override the global configuration for that element only. All other diagrams are unaffected.

```html
<div
  class="diagram"
  data-diagview-layout="header"
  data-diagview-scale="8"
  data-diagview-sanitize="permissive"
  data-diagview-allow-remote="false"
  data-title="Network Topology"
>
  <svg>...</svg>
</div>
```

| Attribute                           | Type                               | Description                                                                     |
| ----------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------- |
| `data-diagview-layout`              | `header \| floating \| off`        | Layout for this diagram                                                         |
| `data-diagview-off-hint`            | `none \| icon \| label \| below`   | Hint that the diagram opens, with `layout: "off"` (see [Off](#off))             |
| `data-diagview-scale`               | Integer `1` to `10`                | Export `highResScale` for this diagram                                          |
| `data-diagview-sanitize`            | `strict` \| `permissive` \| `off`  | SVG sanitization mode                                                           |
| `data-diagview-allow-remote`        | `true` \| `false`                  | Keep remote CSS and fonts under `strict`                                        |
| `data-diagview-watermark`           | `true` \| `false`                  | Turn the watermark on or off for this diagram                                   |
| `data-diagview-watermark-text`      | Any string                         | Custom watermark text                                                           |
| `data-diagview-watermark-style`     | `corner` \| `background` \| `both` | Style override for this diagram                                                 |
| `data-diagview-watermark-pos`       | `top-left` \| `...`                | Position override for this diagram                                              |
| `data-diagview-watermark-placement` | `diagram` \| `margin`              | Placement override for this diagram                                             |
| `data-diagview-watermark-opacity`   | `0` to `1`                         | Opacity override for this diagram                                               |
| `data-title`                        | Any string                         | Header label, and export file names such as `my_pipeline_2026-09-29_101500.png` |

> **Requires `security.allowOverrides: true`** (the default) for `data-diagview-sanitize` and `data-diagview-allow-remote` to take effect.

`data-diagview-scale` and the watermark overrides apply to every export path: the inline toolbar, the fullscreen menu and the `exportTo*` functions. An `exportTo*` call with the `<svg>` itself, or with an inner element of a nested match, uses the `data-diagview-scale` of the diagram around it. On touch devices and narrow screens, `mobileScale` applies instead of `data-diagview-scale`.

---

## 6. Search

Search is available inside the fullscreen viewer. It highlights all nodes whose text content contains the search query. Case does not matter, and each run of spaces and line breaks counts as one space. Accents do not matter either, as in the browser's own find, so `resume` finds "Résumé" and `munchen` finds "München". This covers the accent marks of Latin, Greek and Cyrillic letters. Letters such as `ß`, `ø` and `ł` stay as they are. A label drawn over several lines reads with a space between the lines, so `firewall ufw` finds a node written as `Firewall<br>UFW`. The lines no longer run together, so `firewallufw` finds nothing. A `<br>` or a block element such as `<div>` or `<p>` in an HTML label starts a line. So does a `<tspan>` with a `y` of its own, or with an `x` and a `dy`, as Mermaid, timelines and most editors draw lines in plain SVG. A `<tspan>` that only styles a word, such as a bold word inside a line, adds no space. Some tools draw each line as its own `<text>`, like Mermaid sequence notes and messages, Graphviz and PlantUML. Two such texts count as one label when they share `x`, class and anchor and the second sits less than one and a half lines under the first. A match keeps every line undimmed and counts once. The title of a composite state in a Mermaid state diagram matches on its own, and so does an HTML label in no node, such as a box in a Mermaid event modeling diagram. A matched title outlines the frame of its state, unless that frame covers most of the diagram, and a matched event modeling label outlines its box. Everything outside a match drops to 15% opacity at once, including edges, arrowheads and labels. A matching node stays at full strength with its own colours and label, and its shape gets a 3px outline. In a plain hand-drawn SVG, a matching `<text>` also outlines the smallest filled shape under it. draw.io keeps a `<text>` copy of each label that the browser never draws. Search matches the HTML label on screen instead and outlines the box under it.

### Outline colour

DiagView picks the outline colour from the canvas background. It uses `#2563eb` on a light canvas and `#fbbf24` on a dark one. It stores the colour in the `--dv-search-ring` variable, set inline on `<html>` next to `--dv-bg`, `--dv-text-color` and `--dv-accent`. An inline value wins over a plain `:root` rule, so set your own colour on the modal instead, or add `!important`:

```css
#diagview-modal {
  --dv-search-ring: #db2777;
}
```

### Activating search

- **Keyboard:** Press `F` to open and focus the search bar
- **Mobile:** Tap the magnifying glass button in the top bar
- **Mouse:** Click the search field in the fullscreen topbar

### Behavior

- All matches are highlighted at once
- When you type a query and no match is in view, the view pans to the match nearest the middle and puts it there. The zoom stays as it is. A match that is already in view, even one of several, leaves the view where it is. A query from `openFullscreen()` or a share link never moves the view, so a shared view opens as it was sent
- `Enter` moves to the next match and `Shift`+`Enter` to the one before, in reading order on screen, row by row from the top and each row from left to right. The first `Enter` picks the first match in view. The view pans only when that match is not fully in view. The current match gets a 6px outline instead of 3px, and the `aria-live` region reads "Match 2 of 5"
- A match is measured by its label, so a large Mermaid group pans to its title. A label wider or taller than the view gets its middle in the middle of the view, and you can zoom out to see all of it
- The pan takes `panAnimationDuration`, follows rotation, and is instant when the system asks for reduced motion
- Screen readers name the search box "Search nodes", also while it holds a query. An `aria-live` region announces the match count
- Pressing `Esc` is two-stage: with a query it clears the query; with an empty query it exits search mode (the next `Esc` closes the viewer)
- Pressing the `✕` button clears the query

### Pre-fill search on open

```javascript
// Open a diagram pre-filled with a search query
DiagView.openFullscreen(element, { searchQuery: "auth service" });
```

On a phone the search bar opens with the query in it, so the reader can see and clear it. The keyboard stays closed. A share link with `dv-q` does the same.

### Search and export

An export made during a search keeps the dimming and the outline, unless `exportSearchHighlight` is `false`. See [Search highlight](#search-highlight).

### Search performance

The search module pre-warms its candidate cache during browser idle time, so the first keystroke is never slow even on 2,500-node diagrams.

---

## 7. Export

### From the UI

In fullscreen, open the FAB menu (bottom-right) and click any export button. The "Transparent" checkbox applies to PNG, WebP, and SVG only.

### Search highlight

An export from the fullscreen viewer shows what the viewer shows, so during a search the file has the dimmed nodes and the outlined match. With Readable on, labels have the same recoloured text as in the viewer, unless the file is transparent (see [Text colours](#text-colours)). Set `exportSearchHighlight: false` to export the plain diagram instead. The search in the viewer stays as it was.

```javascript
DiagView.configure({ exportSearchHighlight: false });
```

### Linked images

A diagram can hold an image in two ways. An embedded image carries its data in the SVG as a `data:` URL. A linked image points to a file, such as `<image href="logo.png">` or an `<img>` in an HTML label. The page and the SVG export show both, since the SVG file keeps the link.

PNG, JPEG, WebP, PDF and Copy Image leave linked images out. DiagView draws the SVG as an image to make these files, and the browser loads nothing an SVG drawn that way links to. The export then shows a warning in place of the saved notice, for example "4.0x PNG saved, but 2 linked images were left out. Only embedded images can go into image files." The file is still saved or copied, so `exportDiagram()` resolves to `true` and `onExport` fires. When the same export also finds labels that are hard to read (see [Text colours](#text-colours)), one warning says both: "4.0x PNG saved, but 1 linked image was left out and some labels are hard to read on this background. Turn on Readable and export again." With `silent: true` the plain saved notice shows instead. To keep an image in these files, embed it as a base64 `data:` URL of one of the `allowedImageTypes`.

A browser can also refuse to let DiagView read back the image it drew, and then the export fails. For PNG, JPEG, WebP and Copy Image, the notice says "Export blocked by cross-origin image" only when the copy links an image, a `<use>`, a CSS `url()` or an `@import` on another origin. A `data:` URL, a relative link or a link to your own site does not count. Any other failure of these four shows "Export Failed" with the browser's message. A PDF that fails shows "PDF Failed" with the message. SVG export and Copy SVG do not draw an image. When they fail, they show "SVG Failed" or "Copy SVG Failed". A diagram over `performance.criticalFileLimit` shows "Diagram blocked" in every format.

### Icons and shared definitions

A diagram can use an element from another SVG on the page. An icon sprite is the usual case, with `<use href="#icon-db">` drawing a `<symbol>` kept in a hidden SVG. A gradient, pattern, marker, clip path, mask or filter in a shared `<defs>` works the same way, through `url(#id)` in an attribute or a `style`. The exported file has no page around it, so every export copies each such element into a `<defs>` at the top of the file, along with anything that element uses in turn. The copies go through the same sanitizer as the rest of the export. Only `#id` links within the page count. A diagram that uses nothing from outside exports as before.

### Programmatic export

```javascript
const el = document.querySelector(".diagram");

// Individual format methods
await DiagView.exportToPNG(el);
await DiagView.exportToPNG(el, { transparent: true, filename: "my-diagram-2024" }); // omit extension
await DiagView.exportToSVG(el, { transparent: true });
await DiagView.exportToJPEG(el);
await DiagView.exportToWebP(el, { transparent: true });
await DiagView.exportToPDF(el);
await DiagView.copyToClipboard(el);

// Generic dispatcher. Resolves to true once the file is saved or copied.
const saved = await DiagView.exportDiagram(el, "png", { transparent: false });
```

`exportDiagram()` takes one of these modes: `png`, `jpeg`, `webp`, `svg`, `pdf`, `copy` (PNG to the clipboard), `copy-svg` (SVG markup to the clipboard), `png-transparent`, `webp-transparent` and `download` (a PNG). It uses `filename` when you pass one, and otherwise builds the name from the diagram title and a timestamp. The title comes from the same places as the header title (see [Header](#header)).

Every export function resolves without throwing when the element contains no `<svg>`, and a "No diagram found" toast shows instead. `exportDiagram()` resolves to `true` when the export succeeded and to `false` when it failed, was blocked or found no diagram. It also resolves to `false` when a PDF export falls back to PNG. A PNG, JPEG, WebP, PDF or Copy Image export of a diagram resolves to `false` at once and does nothing while another of these is still drawing the same diagram, so a second click on Download does not draw it twice. SVG and Copy SVG always run. The toolbar's copy and download buttons show their green tick only after a `true`. `copyToClipboard()` downloads the PNG when the browser denies the clipboard write (Safari does this once the click that started the export is over). `exportDiagram(el, "copy-svg")` downloads the .svg file in the same case.

### Options

| Option        | Type       | Default        | Description                                                                                                                                                                                                                              |
| ------------- | ---------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `transparent` | boolean    | `false`        | Transparent background (PNG/SVG/WebP). JPEG switches to a transparent PNG; PDF keeps the background                                                                                                                                      |
| `filename`    | string     | auto-generated | Output filename without extension                                                                                                                                                                                                        |
| `modalClone`  | SVGElement | `null`         | Internal, clone from the open modal                                                                                                                                                                                                      |
| `silent`      | boolean    | `false`        | Skips the "Processing" toast and the warning shown when a transparent JPEG is saved as PNG (PNG, JPEG, WebP and Copy Image), and the hard-to-read labels and linked images warnings (every format). Success and error toasts still show. |

### Resolution

```javascript
DiagView.init({
  highResScale: 4, // Desktop: output is 4× the SVG's intrinsic size
  mobileScale: 2, // Mobile: output is 2× (pointer: coarse or a viewport up to 768 px wide)
  maxPixels: 16777216, // Safety cap, larger exports are scaled down to fit
});
```

### Fonts

DiagView's buttons and menus use the page font. The diagram keeps the fonts it sets for itself, with a `font-family` attribute, a `style`, a `<style>` block or a page CSS rule, on the page, in fullscreen and in exports. Labels that set no font take the page font.

Exports embed the `@font-face` sources used by the diagram, including self-hosted fonts referenced by relative `url()` paths, so the file renders with the same fonts when opened elsewhere. DiagView reads `@font-face` rules at the top of a stylesheet, inside `@layer`, `@media` and `@supports` blocks, and in stylesheets loaded with `@import`. It leaves out a block whose condition does not hold on the screen at the time of the export, such as `@media print`, and a whole stylesheet loaded for print only, such as `<link media="print">`, because the page does not use those fonts either. DiagView embeds only the rules the labels need. It picks the family, style and weight the browser would pick for each label, and of those only the files whose `unicode-range` covers a character in the label. A rule's `src` can list several files, such as a `.woff2` and a `.woff`. DiagView embeds one of them, the first whose `format()` and `tech()` the browser supports. When that file cannot be fetched, it tries the next. DiagView embeds only a real font file, in WOFF2, WOFF, OpenType or TrueType format, and treats any other reply, such as a web page, like a file it could not fetch. A font file it does not embed is left as its original reference. In `strict` mode without `allowRemoteResources`, DiagView empties that reference instead, so the file never loads a font from another server and shows the next source or the fallback font.

The browser hides the rules of a stylesheet from another origin, such as Google Fonts, unless its `<link>` has `crossorigin="anonymous"`. A stylesheet from another origin loaded with `@import` always stays hidden, so load it with such a `<link>` instead. Otherwise DiagView cannot embed those fonts and logs a console warning once per stylesheet. The exported file then shows the labels in another font, which can be wider and cut off the end of a label.

`exportFonts` sets which page fonts go into exports:

```javascript
DiagView.init({
  exportFonts: "used", // default, the fonts the labels use
  // exportFonts: "all", // every @font-face rule on the page, a much larger file
  // exportFonts: "none", // no fonts, for fonts whose licence forbids embedding
});
```

With `"none"` DiagView fetches no font files and logs no warning. An SVG file names the fonts, and a computer without them shows the labels in a fallback font. PNG, JPEG, WebP, PDF and Copy Image lose the web fonts as well. DiagView draws these files from an SVG loaded as an image, and that image cannot use the page's `@font-face` fonts. Labels set in a web font then come out in a font installed on your computer.

### PDF

PDF export lazy-loads jsPDF from CDN on first use. To use a custom CDN or a locally hosted file:

```javascript
DiagView.init({
  pdfLibraryUrl: "/assets/jspdf.umd.min.js",
  pdfLibraryIntegrity: null, // optional, a custom URL without a hash already gets null
});
```

A custom `pdfLibraryUrl` without its own `pdfLibraryIntegrity` loads with no integrity check, so the `null` line is optional. For a file on a CDN you do not control, pass its SRI hash as `pdfLibraryIntegrity` instead.

When the page has its own `<script>` with the same URL, DiagView does not add a second one. A PDF export started while that script is still loading waits for it. If that script failed, so the page has no `window.jspdf`, DiagView adds its own.

If jsPDF has not loaded after 15 seconds, the export falls back to PNG with the "PDF engine unavailable" notice. The next PDF export tries to load jsPDF again. A jsPDF page is at most 14400 pt on a side, so a diagram wider or taller than about 10800 px, margin included, is scaled down to fit and keeps its shape.

---

## 8. Share links

Share the exact zoom level and pan position with anyone. The generated URL is the page address with DiagView's own parameters. It leaves out the page's other query parameters and its `#hash`, so auth tokens and similar values never end up in a shared link.

### URL parameters

| Parameter | Description                                                                                              |
| --------- | -------------------------------------------------------------------------------------------------------- |
| `dv-idx`  | Diagram index on the page (zero-based)                                                                   |
| `dv-z`    | Zoom scale (3 decimal places)                                                                            |
| `dv-cx`   | X coordinate at the viewport center, in the SVG's units after rotation, with the decimals the zoom needs |
| `dv-cy`   | Y coordinate at the viewport center, in the SVG's units after rotation, with the decimals the zoom needs |
| `dv-r`    | Rotation angle (90, 180 or 270), left out at 0                                                           |
| `dv-q`    | Active search query. DiagView reads the first 200 characters                                             |
| `dv-t`    | Canvas theme mode (`light`, `dark`, `custom`), left out in Auto mode                                     |
| `dv-c`    | Custom canvas background hex value (without `#`), only with `dv-t=custom`                                |
| `dv-x`    | Horizontal pan in pixels from older links. DiagView uses it only when `dv-cx` and `dv-cy` are missing    |
| `dv-y`    | Vertical pan in pixels from older links. DiagView uses it only when `dv-cx` and `dv-cy` are missing      |

### Example URL

```
https://example.com/docs?dv-idx=2&dv-z=2.500&dv-cx=450.3&dv-cy=299.8&dv-r=90&dv-t=custom&dv-c=0b0f19&dv-q=auth
```

`dv-idx` counts every diagram on the page at the moment the link is made. When a script adds a diagram above the others or removes one, DiagView numbers the rest again, so a new link opens the diagram it was made from.

### Activation

- **Keyboard:** Press `L` in fullscreen
- **UI:** Open FAB menu → click "Share Link"

Once DiagView has opened the diagram a share link points to, it removes every query parameter whose name starts with `dv-` from the address bar. A link that matches no diagram, such as `?dv-idx=99` or a lone `?dv-z=2`, goes too, 3 seconds after DiagView first read it. `destroy()` cancels that wait, and a later `init()` waits the full 3 seconds again. Other query parameters and the `#hash` stay. DiagView changes the address with `history.replaceState`, so no history entry is added.

Until then DiagView can try again. It also keeps the parameters while the page has no diagrams yet, and while the diagram the link points to has no `<svg>` yet. DiagView reads the link again when the page adds new elements, when you call `refresh()` and when you call `initShadowRoot()`. A diagram in a shadow root that you register within those 3 seconds still opens.

---

## 9. Meeting mode

Renders a red laser-pointer dot that follows the mouse (or touch point). Designed for screen-sharing presentations.

### Activation

- **Keyboard:** Press `M` in fullscreen
- **UI:** Open FAB menu → click "Meeting Mode"

### Behavior

- The cursor is hidden (`cursor: none`) over the diagram. Over the toolbar and the menu the normal cursor shows, and the dot stays at its last spot on the diagram
- The dot shows once the pointer moves over the diagram, so it never starts in a corner. It follows the mouse, a pen or the first finger, also while you drag to pan. During a pinch it stays with the first finger
- The dot pulses. With reduced motion on, it holds still at its normal size
- Toggling again removes the laser and restores the cursor
- Meeting mode is automatically disabled when the modal closes

---

## 10. Rotation

Rotates the diagram by 90° clockwise. By default each turn resets the view and fits the rotated diagram, so a zoomed-in view goes back to 100%.

Set `rotateKeepsView: true` to keep the view instead. The diagram turns about the point at the centre of the viewer, that point stays at the centre, and the diagram stays the same size on screen. The zoom % changes, because the rotated diagram fits the viewer at a different size. A wide diagram turned upright reads a higher zoom % than before. If the new zoom would pass `minZoomScale` or `maxZoomScale`, it stops at the limit and the diagram grows or shrinks by the difference.

```javascript
DiagView.init({ rotateKeepsView: true });
```

### Activation

- **Keyboard:** Press `R` in fullscreen
- **UI:** Open FAB menu → click "Rotate 90°"

Rotation state is included in share links (`dv-r=90`) and remembered between opens when `rememberZoom: true`.

---

## 11. Text select mode

By default, Panzoom captures all pointer events so dragging pans the diagram. Text Select Mode suspends pan/zoom and enables native browser text selection over SVG `<text>` nodes, so you can copy node labels.

### Activation

- **Keyboard:** Press `T` in fullscreen
- **UI (desktop):** Click the I-beam (text cursor) button in the topbar
- **UI (mobile):** Tap the I-beam icon in the topbar action row

A toast notification confirms when the mode is on or off. The topbar button shows a filled/active state.

---

## 12. Minimap

A thumbnail of the diagram appears in the bottom-left corner of the fullscreen viewer **only when the diagram is larger than the viewport** (more than 5% overflow in either dimension). The minimap:

- Accurately scales for both portrait and landscape diagrams
- Updates on every pan/zoom event (throttled to 100 ms)
- Shows a rectangle in the accent color indicating the current viewport
- Supports **click-to-navigate**. Clicking any region of the minimap pans the diagram to that area
- Is hidden on viewports 768 px wide or narrower

The minimap shows the diagram's `viewBox`. An SVG with no `viewBox` shows its `width` and `height`. When those are percentages or missing, it shows everything the SVG draws, with the same padding as the fullscreen view.

```javascript
DiagView.init({ showMinimap: true }); // enabled by default
DiagView.init({ showMinimap: false }); // disable
```

---

## 13. Theming

DiagView auto-detects the host page's theme using a cascade of checks:

1. A `dark` class on `<html>` or `<body>`, as in Tailwind
2. `data-theme="dark"` on `<html>` or `<body>`
3. `data-bs-theme="dark"` on `<html>`, as in Bootstrap
4. The OS preference, read with `window.matchMedia('(prefers-color-scheme: dark)')`

### CSS variable integration

DiagView reads these variables from your stylesheet:

```css
:root {
  --diagram-accent: #3b82f6; /* accent color */
  --diagram-text: #1e293b; /* text color */
  --background: #ffffff; /* background */
}

[data-theme="dark"] {
  --diagram-accent: #60a5fa;
  --diagram-text: #f1f5f9;
  --background: #0f172a;
}
```

The background comes from the computed background of `<body>`, then `<html>`. DiagView reads `--background`, then `--bg-color`, then `--body-bg` only when both are transparent, and skips a variable that holds no colour, such as shadcn's `0 0% 100%`. Without `--diagram-text` or `textColor`, DiagView uses `#1e293b` or `#f1f5f9`, whichever has more contrast on the canvas.

For the accent, DiagView takes the first of these that is set: `accentColor` from `init()` or `configure()`, then the page variable `--diagram-accent`, then its built-in blue. The built-in blue is `#3b82f6` on a light page and `#60a5fa` on a dark one. DiagView picks whichever of the two stands out better on both the page and the canvas, so a white page on a computer in dark mode still gets `#3b82f6`. A page with no background of its own counts as white here, because the browser paints it white unless the page sets `color-scheme: dark` in CSS or in a `<meta name="color-scheme">` tag. `--diagram-accent` counts only if it holds a colour, so bare numbers such as `222.2 47.4% 11.2%` are skipped. DiagView does not read the site's `--primary` or `--accent-color`. Many themes set those near black or white, and the accent buttons would blend into the page.

Text and icons on the accent are white while white reaches 3:1 against it, the minimum for icons and controls. Below that they turn near-black (`#0f172a`). The built-in blue and a red accent keep white, while amber, light green and the dark-page blue `#60a5fa` get dark text. DiagView stores the pick in `--dv-on-accent` on `<html>`, next to `--dv-accent`. Labels need 4.5:1, so the pressed and hovered buttons in the ☰ menu use the accent darkened just enough for white text to reach it. The built-in blue becomes `#3472d8` there. DiagView stores that colour in `--dv-accent-fill`.

An accent under 3:1 against the canvas or the page, such as `#fef9c3` on white, would hide the selected Auto and Original buttons, the focus ring, the menu button and the page toolbar icons. DiagView keeps the colour and gives those a thin edge in the text colour, and it logs one console warning per colour. The edge colour sits in `--dv-accent-edge` for the viewer and `--dv-page-edge` for the page. A readable accent gets no edge.

The toolbar above each diagram, the error box and the `offHint` badge sit on the page, so their text and lines follow the page's background, not the canvas. A white page on a computer in dark mode keeps dark toolbar text and grey lines. The lines and header wash in the viewer follow the canvas the same way. `textColor` and `--diagram-text` still apply, while `backgroundColor` and the canvas buttons change only the viewer. DiagView stores the page colours in `--dv-page-bg` and `--dv-page-text`. The header title and the error box message use a muted shade of the page text, stored in `--dv-page-muted`. DiagView works it out the same way as `--dv-muted-text` below, against the page and the header bar, so it keeps 4.5:1 on any page.

DiagView checks the page again when the `class`, `data-theme` or `style` attribute of `<html>` or `<body>` changes, so an accent picker that sets these variables applies at once. It also watches `data-bs-theme` on `<html>`. An `accentColor` from `init()` stays in place through those changes. To change it later, call `DiagView.configure({ accentColor })`.

### Manual override

```javascript
DiagView.init({
  accentColor: "#f59e0b",
  backgroundColor: "#0f172a",
  textColor: "#f1f5f9",
});
```

`accentColor`, `backgroundColor` and `textColor` accept any colour the browser accepts, including `oklch()`, `lab()` and `color(display-p3 ...)`. A value the browser rejects (a typo such as `#zzzzzz` or an unknown name) is ignored with a console warning and detection continues as if it were `null`.

A `backgroundColor` with transparency, such as `"transparent"` or `rgba(15, 23, 42, 0.5)`, lets the page show through the viewer. DiagView picks light or dark text and controls for the colour you actually see, which is the page colour with yours laid over it. `"transparent"` follows the page colour alone. PNG, WebP and SVG exports keep the see-through background. JPEG and PDF have none, so they get the colour you see in the viewer.

Warning notices, such as the one shown when a transparent JPEG is saved as PNG, are amber (`#f59e0b`). Set `warningColor` to use another colour. It accepts the same colours, and a value the browser rejects logs a console warning and keeps the amber. Success notices use the accent. Error notices are always red. DiagView picks white or near-black text for each notice so the text reaches 4.5:1 on its colour. When neither does, it darkens the colour until white text does. Warning notices stay on screen for 5 seconds, whatever `toastDuration` and `errorToastDuration` say. A notice slides in and fades out, on the page and in the viewer. With reduced motion on, it appears and goes at once, and only the ring of a progress notice keeps turning, more slowly.

Screen readers read each notice from a hidden live region with the id `diagview-toast-live`. DiagView adds the region empty and writes the notice into it a tenth of a second later, since many screen readers skip text that arrives with its region. Success, info and progress notices wait until the screen reader is idle. Errors and warnings interrupt it. When a result replaces its progress notice within that tenth of a second, only the result is read. The notice on screen is marked `aria-hidden`, so a screen reader in browse mode does not find it a second time.

### WCAG contrast enforcement

DiagView checks that the viewer's text colour reaches at least 4.5:1 against the canvas. When it falls short, DiagView logs a console warning and changes the colour. It turns black (`#000000`) or white (`#ffffff`), whichever has more contrast. This applies to its built-in colour, which can fall short on a mid-grey canvas, and to a `textColor` or `--diagram-text` you set. For example, `textColor: "#475569"` reaches 3.6:1 on a `#b3b3b3` canvas, so the viewer uses black at 10:1. The toolbar on the page gets the same check against the page background, without a warning. This check covers DiagView's own text colour, not the text inside your diagram.

The menu headings, the search placeholder and the DiagView name in the viewer's top bar use a lighter shade of the same colour, stored in `--dv-muted-text` on `<html>`. DiagView fades the text colour toward the canvas by up to 30% and stops before it drops under 4.5:1, on the canvas and on the search box's grey wash. On a canvas where the text only just passes, they stay at full strength.

### Canvas theme

The "Canvas Theme" section of the fullscreen menu sets the background behind the diagram:

- **Light** uses `#ffffff` and **Dark** uses `#0f172a`.
- **Auto** (default) follows the host page theme detected above, or `backgroundColor` when you set it. It updates when the page switches theme.
- The swatch row has a colour picker and four presets: White (`#ffffff`), Dark Slate (`#0b0f19`), Navy (`#0f172a`) and Charcoal (`#1e293b`).

Light, Dark and the swatches override `backgroundColor`. The viewer's own text and controls take their colour from the canvas. The toolbars on the page keep the page's colours. So do the key badges in the topbar and the ☰ menu, also on sites that style `kbd` themselves. DiagView does not save the choice; it lasts until the page reloads or `destroy()` runs. Share links carry it in `dv-t` and `dv-c` (see [Share links](#8-share-links)). The first time someone opens the viewer in a browser, a hint just above the menu button points to this menu for six seconds. It reads "Having visibility issues?" on one line and "Change the canvas theme from the menu ☰" on the next. Opening the menu closes it, and so does working with the diagram: a press, tap, drag or wheel on it, or an arrow or zoom key. DiagView stores in `localStorage` that the hint was shown, so it does not come back on later opens or page loads. Where the browser blocks storage, the hint never shows. Set `showFirstTimeThemeHint: false` to turn it off.

### Canvas grid

Set `canvasGrid: "dots"` to draw a faint dot grid behind the diagram in the fullscreen viewer. The default is `"none"`.

```javascript
DiagView.init({ canvasGrid: "dots" });
```

The dots move with the diagram as you pan and zoom. Their spacing doubles or halves to stay between 16 and 32 pixels, so they neither blur into grey when zoomed out nor thin out when zoomed in. They take the viewer's text colour at low opacity, so they follow the canvas theme. The grid is a CSS background on the viewer, so exports, clipboard copies and the diagram on the page never show it. `configure({ canvasGrid })` turns it on or off while the viewer is open. There is no per-diagram attribute for it.

### Text colours

The Canvas Theme section of the fullscreen menu changes only the background behind the diagram. The diagram keeps its author's colours, so dark text drawn for a light page can be hard to read on a dark canvas. The "Text Colours" row under the swatches has two buttons:

- **Original** (default) keeps the diagram's text in the author's colours.
- **Readable** recolours text whose contrast against what sits behind it is under 4.5:1 (WCAG AA).

DiagView checks a label against its own background first, as with Mermaid edge labels. If the label has none, it uses the filled shape under the text, then the canvas. A dark label inside a light node stays as it is. A dark message label drawn straight on a dark canvas turns light. The new colour keeps the hue, so red text on a dark canvas becomes a lighter red rather than white. DiagView changes the lightness until the label reaches 7:1 (WCAG AAA). If no shade of that hue gets there, it uses white or black. A label or shape faded with `opacity`, on itself or on a group around it, is checked as it looks on screen. The fade stays after a recolour, so a faint label may turn white or black.

Readable works on any SVG, including HTML labels inside `<foreignObject>` (Mermaid, draw.io). It skips text painted with a gradient and text over a gradient-filled shape. Lines, arrows and shape outlines keep their colours.

Readable follows canvas changes, including page theme changes in Auto mode, and stays on when you reopen the viewer. A page reload or `destroy()` resets it to Original, and DiagView does not save it to `localStorage`. There is no `init()` option for it. The diagram on the page always keeps the author's colours.

Exports follow what you see. With Readable on, an export with a background gets the same recoloured labels, worked out against the export background. This covers PNG, JPEG, WebP, PDF, SVG and Copy Image, from the fullscreen menu, the page toolbar and the export functions. A toolbar export uses the canvas colour you last picked as its background, so it gets Readable colours too while Readable is on. Transparent PNG, WebP and SVG files keep the author's colours, since light text would vanish on a white page. Copy SVG has no background, so it keeps them as well.

With Readable off, DiagView checks the labels before a PNG, JPEG, WebP, PDF, SVG or Copy Image export. If a label drawn straight on the background is under 4.5:1, a warning shows in place of the saved notice, for example "4.0x PNG saved, but some labels are hard to read on this background. Turn on Readable, or pick Light, and export again." The file is still saved or copied. On a background where black text reads better than white, the warning leaves out "or pick Light", since Light would not help. Labels inside a filled shape do not count, since the shape stays behind them in the file. The warning shows at most once each time you open the viewer. Toolbar exports use the canvas colour too, so they warn the same way, once per diagram until the page reloads. Transparent exports and exports with `silent: true` never warn. A diagram drawn for a white page does not warn on the Light canvas.

---

## 14. SVG sanitization

DiagView never sanitizes or rewrites the content of the SVG on your page, and the browser renders it as is. The security mode applies only to DiagView's own copies, which are the fullscreen view, exports and clipboard copies. DiagView cleans each copy before the browser loads anything in it, so code the mode removes never runs, not even once. Sanitize untrusted SVG yourself before you put it on the page, for example with `DiagView.utils.sanitizeSVG()`.

Setting up a diagram changes the page's `<svg>` element itself in a few small ways. DiagView adds the class `dv-svg-content` and sets `transition: filter 0.3s ease` in its inline style. An SVG with no name of its own gets an `aria-label` with the diagram's title (see [Header](#header)). In the header and floating layouts it also sets `color: inherit`. An SVG that fails validation gets `display: none` and sits hidden behind the error placeholder. `destroy()` removes the class and the label and puts each of these inline values back as it was. A `class` or `style` attribute that DiagView created is removed once it is empty.

In the header and floating layouts, DiagView moves the diagram element into its wrapper when it sets the diagram up, and `destroy()` moves it back. Every browser reloads an `<iframe>`, `<object>` or `<embed>` inside the element each time it moves. Their content starts again from the beginning and loses its state, such as a scroll position or a half-filled form. Safari also reloads images, so an image with an `onerror` handler may run that handler once more. This is your page's own code, which already ran when the page loaded. DiagView's copies never run it. With `layout: "off"` DiagView never moves the element, so nothing reloads.

The Security modes panel on the [demo page](https://diagview.khadirullah.com/#security) runs one small diagram through all three modes side by side.

### Choosing a mode

- **`strict` (default).** Use it for any diagram. Keep it for diagrams other people can write, such as wiki or CMS uploads, pasted SVGs and SVGs from an API.
- **`permissive`.** Use it for your own diagrams that animate with SMIL, such as `<animate>` or `<animateTransform>`. It keeps the `form` attribute, so a button in the diagram can still submit a form on your page from the fullscreen view. A `formaction` with an `https://` URL on that button sends the form's fields to that address.
- **`off`.** Use it only for your own diagrams whose inline click handlers or `javascript:` links you need in fullscreen. Other links work in every mode. The copy keeps every script and handler. Inline event handlers such as `onclick`, `onload` and `onerror` run in the fullscreen copy. A `<script>` element stays in the copy but never runs there, in any browser. Exports keep both unless `security.exportMode` is `"strict"`, and a browser that opens a downloaded SVG file runs its scripts.

`security.exportMode` picks the mode for exports, downloads and clipboard copies. With `"same"`, the default, each export uses its diagram's own mode. With `"strict"`, DiagView cleans every export and copy in `strict` mode, whatever mode the page or the diagram uses on screen. Use it when you need click handlers in fullscreen but want clean files, since a downloaded file reaches people who never saw your page:

```javascript
DiagView.init({ security: { mode: "off", exportMode: "strict" } });
```

`exportMode` has no `data-diagview-*` attribute, so one diagram cannot loosen it. `allowRemoteResources` and `data-diagview-allow-remote` still apply to exports.

### What each mode removes

| Removed from the copy                                                                                                                                                      | `strict` | `permissive` | `off` |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------------ | ----- |
| `<script>`, `<iframe>`, `<object>`, `<applet>`, `<embed>`, `<form>`, `<link>`, `<base>`, `<meta>`, `<template>`                                                            | Yes      | Yes          | No    |
| `on*` event handler attributes such as `onclick`, `onload` and `onerror`                                                                                                   | Yes      | Yes          | No    |
| `javascript:`, `vbscript:` and `data:` URLs in `href`, `xlink:href`, `src`, `action` and `formaction`. Base64 images of the `allowedImageTypes` stay                       | Yes      | Yes          | No    |
| Comments and processing instructions. CDATA sections become plain text with the same content, so labels and CSS in them stay                                               | Yes      | Yes          | No    |
| SMIL animations whose `attributeName` is `href`, `xlink:href` or an `on*` handler                                                                                          | Yes      | Yes          | No    |
| All other SMIL animations: `<animate>`, `<animateColor>`, `<animateMotion>`, `<animateTransform>`, `<set>`                                                                 | Yes      | No           | No    |
| `<discard>`, `<mpath>`, `<tref>`, `<math>`, `<feImage>`                                                                                                                    | Yes      | No           | No    |
| `<foreignObject>` whose `src` or `data` is an `http(s)` URL. Other `<foreignObject>` elements stay, since Mermaid and draw.io put their labels in them                     | Yes      | No           | No    |
| The `form` attribute, which ties a button or field in the diagram to a form on the page                                                                                    | Yes      | No           | No    |
| `href` on a `<use>` that points to another origin                                                                                                                          | Yes      | No           | No    |
| A `style` attribute with `expression()`, `javascript:` or `vbscript:`, also when hidden by CSS escapes or comments, or with `@import` or a remote `url()` or `image-set()` | Yes      | No           | No    |
| A `<style>` block with the same patterns. The whole block goes                                                                                                             | Yes      | No           | No    |
| `fill`, `stroke`, `cursor`, `filter`, `mask` or another attribute read as CSS, when its `url()` is remote                                                                  | Yes      | No           | No    |

A URL is remote when the browser would load it from another origin than the page. `https://`, `http://` and `//` links to another host count, and so do backslash forms such as `/\host` or `\\host`, which the browser reads as `//host`. Relative paths, `#id` references, `data:` URLs and links to the page's own origin do not.

With `allowRemoteResources: true`, `@import`, remote `url()` and remote `image-set()` stay in `strict` too. See [Allowing remote resources](#allowing-remote-resources).

### What readers notice

- Under `strict`, SMIL animations stand still in fullscreen and in exports. CSS `@keyframes` animations in a `<style>` block keep running.
- Under `strict` and `permissive`, a click handler does nothing in fullscreen, and a `javascript:` link no longer opens anything.
- In every mode, `off` included, a Mermaid `click` callback does nothing in fullscreen. Mermaid binds it to the diagram on the page, and the copy does not carry it. Mermaid `click` links work.
- Under `strict`, a `<style>` block that loads a remote font or stylesheet goes away whole, so the copy loses every rule in it.
- The diagram on the page keeps everything, so it can behave differently from its fullscreen view.
- With `exportMode: "strict"`, a file can lose an animation or a click handler that still works in fullscreen.

### Console warning for removed code

When `strict` or `permissive` removes code from a diagram, DiagView logs one warning for that diagram per page load. Code means `<script>` elements, `on*` event handlers and `javascript:` links, including ones an animation would write. The warning appears the first time DiagView copies the diagram for fullscreen, an export or a clipboard copy. For example:

```text
DiagView: Removed code from this diagram in strict mode: 1 event handler (onerror). Use security.mode "off" only for diagrams you trust.
```

The warning passes the diagram's element along, so the browser console shows it next to the message. Hover or click it there to find the diagram on the page. Animations, CSS and remote resources that `strict` removes do not trigger the warning, and `off` never warns. Code that `exportMode: "strict"` removes from an export does not warn either, since you asked for it.

### Setting the mode

```javascript
// Global
DiagView.init({ security: { mode: "permissive" } });

// Per-element (requires security.allowOverrides: true, the default)
```

```html
<div class="diagram" data-diagview-sanitize="permissive">
  <svg><!-- diagram with SMIL animations such as <animate> --></svg>
</div>
```

`data-diagview-sanitize` changes the mode for that one diagram. The mode covers its fullscreen view and every export and copy of it, from the page toolbar or the fullscreen menu, unless `security.exportMode` is `"strict"`. It works only while `security.allowOverrides` is `true`, which is the default. Set `allowOverrides: false` when page authors should not be able to turn sanitizing off.

A mistyped mode logs a warning. An unknown `security.mode` uses `strict`. An unknown `data-diagview-sanitize` value uses the global mode and warns once per value. An unknown `security.exportMode` warns and uses `"same"`.

### Allowing remote resources

By default, `@import` and external `url()` in SVG `<style>` blocks are blocked in strict mode. `permissive` and `off` never remove them, whatever this option says. To allow them in strict mode (e.g. for Google Fonts embedded in a diagram):

```javascript
DiagView.init({ security: { allowRemoteResources: true } });
// or per-element:
```

```html
<div class="diagram" data-diagview-allow-remote="true">...</div>
```

---

## 15. Shadow DOM

DiagView can initialize diagrams inside a Shadow DOM root after the main `init()` call:

```javascript
const host = document.getElementById("my-host");
const shadow = host.attachShadow({ mode: "open" });

// Render content into shadow root
shadow.innerHTML = `
  <div class="diagram">
    <svg viewBox="0 0 400 300">...</svg>
  </div>
`;

// Initialize DiagView globally first
DiagView.init();

// Then scan the shadow root
DiagView.initShadowRoot(shadow);
```

Call `init()` first. Before that, `initShadowRoot()` only logs "Call init() before initShadowRoot()".

The modal lives in the main document so the fullscreen overlay works correctly. The inline toolbar is built inside the shadow root, so `initShadowRoot()` also installs the DiagView stylesheet there, through `adoptedStyleSheets` or a `<style>` tag in browsers without it. `destroy()` removes it again together with the wrappers.

Closing the viewer puts focus back on the button or diagram inside the shadow root that opened it, the same as in the document. This needs an open shadow root. A closed root hides which of its elements has focus, so there focus does not go back inside it.

DiagView does not watch shadow roots for new diagrams, and `refresh()` scans only the document. After you add a diagram to a shadow root, call `initShadowRoot()` on that root again. Diagrams it has already set up keep their toolbar. `destroy()` forgets every root, so call `initShadowRoot()` again after the next `init()`.

Diagrams inside shadow roots are numbered after the ones in the document, in the order the roots were passed to `initShadowRoot()`. Share links (`dv-idx`) use that numbering, so a link to a shadow diagram opens again as long as the page calls `initShadowRoot()` for the same roots in the same order.

---

## 16. Remember zoom

When enabled, DiagView remembers each diagram's zoom level, pan position, and rotation after every change, whether it comes from dragging, the mouse wheel, the keyboard or the toolbar buttons. On the next open, the saved state is restored automatically.

```javascript
DiagView.init({ rememberZoom: true });
```

- State is keyed per `data-diagview-id`. DiagView sets this unique ID when it sets up the diagram, or when the viewer first opens it if that comes sooner. A diagram opened with `openFullscreen()` before it scrolls into view is remembered too, and keeps the same ID when it gets its toolbar
- State is kept in memory until the page reloads or `DiagView.destroy()` runs. Nothing is written to `sessionStorage` or `localStorage`
- A diagram that leaves the page for more than about 100 ms, as on a route change, is released and its saved state is dropped, so it starts at the default view when it comes back. See [Teardown and reinitialize](#teardown-and-reinitialize)
- It also works in private windows, where browser storage can be blocked

---

## 17. Keyboard shortcuts

The table lists the keys in the order of the `?` help panel.

| Key(s)                                 | Action                                      | Notes                                                                                                                                                                                                                       |
| -------------------------------------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Esc`                                  | Close help, search or menu, then the viewer | Each press closes one thing. The shortcut panel goes first. While the search box has focus, `Esc` clears the query, then leaves search. An open ☰ menu closes next and focus returns to its button. Then the viewer closes |
| `Space` / `0`                          | Reset / Fit to screen                       | On a focused link inside the diagram, `Space` follows the link                                                                                                                                                              |
| `F`                                    | Open search                                 | On mobile, opens the search bar first                                                                                                                                                                                       |
| `Enter`                                | Next search match                           | In the search box. See [Search](#6-search)                                                                                                                                                                                  |
| `Shift` + `Enter`                      | Previous search match                       | In the search box                                                                                                                                                                                                           |
| `T`                                    | Toggle text select (copy SVG labels)        | See [Text select mode](#11-text-select-mode)                                                                                                                                                                                |
| `R`                                    | Rotate 90° clockwise                        |                                                                                                                                                                                                                             |
| `M`                                    | Meeting mode (laser pointer)                | Press again to turn it off                                                                                                                                                                                                  |
| `L`                                    | Copy share link                             | Clipboard API on HTTPS or localhost, `execCommand('copy')` elsewhere                                                                                                                                                        |
| `+` / `=`                              | Zoom in                                     |                                                                                                                                                                                                                             |
| `-` / `_`                              | Zoom out                                    |                                                                                                                                                                                                                             |
| `↑` `↓` `←` `→`                        | Pan diagram                                 | 40 px at 100% zoom. The step grows with the zoom, so at 200% one press moves the diagram 80 px on screen. `naturalPanning` sets the direction                                                                               |
| `Shift` + `Arrows`                     | Fast pan                                    | 120 px at 100% zoom, and it grows with the zoom the same way                                                                                                                                                                |
| `?`                                    | Show or hide this help                      | Does nothing while you type in a text field, so `?` can go into a search. Needs `showKeyboardHelp: true`                                                                                                                    |
| `Ctrl`, `Cmd` or `Alt` + any other key | Ignored                                     | DiagView leaves the key to the browser, so shortcuts such as `Ctrl+F` keep working. `Esc` still works with a modifier held                                                                                                  |

Shortcuts are disabled when the modal is closed. On the page, `Tab` stops on a diagram with `layout: "off"`, and `Enter` or `Space` opens it. [Off](#off) has the details. While you type in a text field, such as the search box, all shortcuts except `Esc` are suspended. In the search box `Enter` moves to the next match and `Shift`+`Enter` to the one before, see [Search](#6-search). When a button, link or the colour picker has focus, `Space` and `Enter` press it. A focused checkbox ticks with `Space` only, as the browser does nothing for `Enter` there. Every other shortcut still works on these controls. After `Esc` closes the ☰ menu, focus stays on the menu button, so `F` opens search straight away.

On a keyboard layout with no Latin letters, such as Russian or Greek, the letter shortcuts work from the keys where a US keyboard has `F`, `T`, `R`, `M` and `L`. A layout with Latin letters, such as AZERTY or Dvorak, uses the letter printed on the key.

While the viewer is open, a key it acts on stops there, so a `keydown` listener of your page does not run for it as well. An `Esc` that closes the viewer does not also close a dialog of your page behind it. Keys DiagView leaves alone still reach the page. That covers keys with `Ctrl`, `Cmd` or `Alt` held, typing in a text field, and every key while the viewer is closed.

The mouse wheel zooms about 12% per notch, at the pointer. A trackpad pinch or a two-finger scroll zooms in small steps that follow the fingers. A double click on the canvas resets the view, as `0` does. On a touch screen a double tap does the same, with the second tap within 300 ms and 40 px of the first. Lifting the last finger of a pinch does not count as a tap, and neither does a touch that moved more than 10 px to pan the diagram. Neither works while text select mode is on.

`Tab` also reaches the links inside the diagram, after the topbar and before the ☰ menu button, and `Enter` or `Space` follows the focused link. Chrome and Firefox draw an accent outline around it. Safari draws no outline on SVG links, so there the focused link shows no ring.

The button with keyboard focus shows a ring in the accent colour, on the page toolbar and in the viewer. Windows High Contrast and other forced colour modes leave that ring out, so there the button gets an outline in the system highlight colour instead. In those modes a selected button also takes the system highlight colours, and the canvas swatches keep their own colours with an edge around each.

Screen readers announce the viewer as a dialog named "Diagram viewer" when it opens, and read the pan, zoom and reset keys as its description. The keys work wherever focus is in the viewer. A screen reader in browse mode uses most of these keys itself, so switch it to focus mode to use them, with `NVDA+Space` in NVDA for example. Browse mode reads the labels and links in the diagram.

A link to a part of the page, such as `#details` or a Mermaid `click` link to `#details`, closes the viewer and then scrolls the page to that part. A link to a node of the same diagram lands on that node in the diagram on the page. In a diagram taller than the window, the node comes to the top of the window, below any `scroll-padding-top` the page sets for a sticky header. A link to the part the address already names scrolls there again. Back then works as it does after any other link to a part of the page. A link with a `target`, or held with `Ctrl`, `Cmd` or `Shift`, is left to the browser.

While the ☰ menu is open, `Tab` and `Shift+Tab` go through its items and the menu button, and `↑` and `↓` step through its items instead of panning. From the menu button, `↓` goes to the first item and `↑` to the last. `←` and `→` do nothing there. `Esc` closes the menu and the arrows pan again.

The `?` panel takes focus each time it opens and keeps `Tab` inside it. While it is open, no other shortcut acts on the diagram. `Esc` or `?` closes it, `Enter` or `Space` on its close button does too, and the arrow keys scroll its list. However it closes, focus goes back to where it was before.

`showKeyboardHelp` (default `true`) allows the `?` panel. `false` turns the panel off and hides the "Press ? for shortcuts" hint in the topbar. `DiagView.configure()` switches both at runtime.

The `?` panel opens with focus on its close button, and it does not close by itself while focus is inside it. A keyboard or screen reader user can read it for as long as they like. A click or tap on the panel's text moves focus from the close button to the panel itself, so the arrow keys still scroll its list and `Tab` goes back to the close button. From then on `helpTimeout` (default `8000`) is the time in milliseconds before the panel closes by itself. `0` keeps it open until you close it. A mouse moving over the panel holds the timer, and moving it off starts the timer again. A mouse that rests where the panel opens does not hold it.

```javascript
DiagView.init({ showKeyboardHelp: true, helpTimeout: 0 });
```

On a touch-only screen, such as a phone or a tablet without a mouse, the ☰ menu leaves out its key badges and the topbar leaves out the hint. A key press outside a text field means a keyboard is plugged in, so the first one shows both for the rest of the page visit. The on-screen keyboard only types into text fields, so it does not count. A laptop with a touch screen and a mouse shows them from the start.

The hint shows in the topbar on screens 640 px wide or wider. A phone page without a viewport meta tag is laid out wider than the phone's screen, so there the topbar leaves out the hint, the zoom percentage and the DiagView name to give the search box room. To hide it and keep the `?` panel, add this rule to your stylesheet:

```css
#diagview-modal .diagview-shortcut-hint {
  display: none;
}
```

---

## 18. Runtime updates

### Change configuration

```javascript
DiagView.configure({
  accentColor: "#f59e0b",
  layout: "header",
  showBranding: false,
});
```

`configure()` calls `updateConfig()` internally and re-syncs the theme, Readable text colours, the canvas grid and branding visibility. It does not re-initialize diagrams.

Options such as `layout` and the button settings apply to diagrams DiagView initializes after the call. To change them for diagrams already on the page, call `destroy()` and then `init()`.

### Scan for new diagrams

When content is added to the DOM dynamically (e.g. after an API call), call `refresh()`:

```javascript
// After adding new .diagram elements to the DOM
DiagView.refresh();
```

> **Note:** DiagView also uses a `MutationObserver` to detect and initialize newly added diagrams automatically (with a 100 ms debounce). On a page that never stops changing for 100 ms, such as one with a ticking clock, it still looks at least every 500 ms. `refresh()` skips that debounce. Either way, DiagView initializes each diagram once it comes within 200 px of the viewport.

`refresh()` also checks again every diagram that is already set up. A diagram in the error placeholder whose SVG is now valid gets its toolbar. The `MutationObserver` does the same on its own when a new SVG arrives in a diagram, so a page that draws a diagram again in the same element needs no `refresh()` (see [Drawing a diagram again](#drawing-a-diagram-again)).

### Teardown and reinitialize

```javascript
await DiagView.destroy();

// Configure differently and reinitialize
DiagView.init({ layout: "header", accentColor: "#ff6b6b" });
```

`destroy()` returns every diagram to its pre-init state: wrappers and toolbars are removed, the `data-diagview-*` attributes DiagView added, the `dv-svg-content` class, inline styles, click handlers, error placeholders and the `--dv-*` variables on `<html>` are all cleared, in every layout and in shadow roots as well. If nothing had focus when the viewer opened, closing it focuses the diagram and gives it `tabindex="-1"` until focus leaves. `destroy()` removes that too, and the `tabindex`, `role` and `aria-label` a diagram with `layout: "off"` gets, and the `aria-label` an SVG gets from its title. A `tabindex`, `role` or `aria-label` the page set itself stays. A `style` or `class` attribute that DiagView added and then emptied is removed, so `<html>`, `<body>`, the diagram and its SVG get their original markup back. This holds when `destroy()` runs with the viewer open as well. Attributes the page wrote itself stay, even empty ones. The one trace left is the `diagview-canvas-hint-shown` key in `localStorage`, so the theme hint does not show again after the next `init()`. The next `init()` therefore applies its own options to all diagrams again. `destroy()` also resets the configuration to the defaults, the Canvas Theme to Auto and Text Colours to Original.

A single-page app that keeps DiagView running does not need `destroy()` when it swaps a route. This includes a router such as Turbo that replaces the whole `<body>`. DiagView finds the diagrams in the new one and builds the viewer again. Within about 100 ms of a diagram leaving the page, DiagView releases it the way `destroy()` would. The removed markup gets back its own nodes, without the wrapper, toolbar, click handlers or `data-diagview-*` attributes, and DiagView holds on to none of it, so the browser can free the old route. If the page took the diagram out of its card itself, the empty card goes too. A diagram that comes back later is set up again like a new one. A diagram that is moved, or taken out and put back before those 100 ms are up, keeps its toolbar. Diagrams in a shadow root passed to `initShadowRoot()` stay set up until `destroy()`.

Because of that reset, an `init()` with no options after `destroy()` uses the default `diagramSelector`. A page that set its own selector, such as `.mermaid`, then gets no toolbars, and DiagView logs a warning that names both selectors. Pass the options again, or save them with `getConfiguration()` before `destroy()`:

```javascript
const options = DiagView.getConfiguration();
await DiagView.destroy();
DiagView.init(options);
```

---

## 19. Callbacks

```javascript
DiagView.init({
  onOpen: () => {
    console.log("Fullscreen opened");
    analytics.track("diagram_opened");
  },

  onClose: () => {
    console.log("Fullscreen closed");
  },

  onExport: (format, filename) => {
    console.log(`Exported as ${format}: ${filename}`);
    analytics.track("diagram_exported", { format });
  },

  onZoomChange: (scale) => {
    document.getElementById("zoom-display").textContent = `${Math.round(scale * 100)}%`;
  },

  onError: (error) => {
    console.error("SVG validation failed:", error.message);
    // error.message is "DiagView: " followed by the placeholder title and a short
    // reason, then Mermaid's parser message when Mermaid 12 gives one
  },
});
```

`onExport` fires for the toolbar and menu buttons and for `exportDiagram()`, and only after the export succeeds. It does not fire when the export fails or is blocked, such as by the size limit. Copy Image counts as a success when it downloads the PNG instead. A PDF export that falls back to PNG because jsPDF did not load does not fire it. `format` is the normalised mode, such as `png`, `copy` or `copy-svg`. For image downloads it is the format of the file that was made. `png-transparent` and `download` arrive as `png`, and `webp-transparent` arrives as `webp`. A WebP that the browser cannot make, as in Safari, is saved as a PNG and arrives as `png`. A transparent JPEG is saved as a PNG and arrives as `png`, and so does an unknown mode. The per-format `exportTo*` functions and `copyToClipboard()` do not call it. `onError` fires when a diagram fails validation and shows the error placeholder. `onZoomChange` fires once with the scale the viewer opens at, then each time the scale changes. A pan or a turn alone does not fire it. An error thrown in any of these callbacks is logged to the console and does not stop the viewer.

---

## 20. Framework integration

Live example: [React 18 + StrictMode demo](https://diagview.khadirullah.com/framework-react.html). It is a real React dev-build tree that mounts, unmounts, remounts and replaces diagrams, with an "unsafe pattern" toggle that shows the error the rule below prevents. `demo/framework-react.html` in the repo, verified by `tests/e2e/verify-react-strictmode.spec.mjs`.

> **The one rule:** keep the diagram element (the one matching `diagramSelector`, which can be the `<svg>` itself) nested inside a container that your component renders and owns. With the `floating` and `header` layouts DiagView moves the diagram element into a wrapper so it can place the toolbar next to it. Your framework still believes the element sits where it rendered it, so if it later removes that exact element (unmount, conditional render, key change) the browser throws `NotFoundError: The node to be removed is not a child of this node`. Removing the outer container instead is always safe, because the wrapper is inside it and goes away with it.
>
> Drawing a new SVG inside the diagram element is fine. DiagView sees the new SVG and sets the diagram up again, as [Drawing a diagram again](#drawing-a-diagram-again) explains. What breaks is the framework replacing the diagram element itself.
>
> If you would rather DiagView never touch the DOM around your element, use `layout: "off"`. It leaves the element where it is and adds only a click and a key handler, `tabindex="0"`, a `role` and an `aria-label` when the element has none, the `data-diagview-init`, `data-diagview-id` and `data-diagview-index` attributes, and the `dv-svg-content` class, a `filter` transition and, when it has no name, an `aria-label` with the title on the SVG. With [`offHint`](#off) set it also adds the hint element, last inside the diagram element or right after it when the element is the `<svg>`, and for `"icon"` or `"label"` the `diagview-off-host` class. `destroy()` removes them again. Fullscreen, zoom, search, minimap and export all still work; only the inline toolbar is dropped. Closing the viewer puts focus back on the diagram. Pair it with `DiagView.openFullscreen(el)` / `DiagView.exportDiagram(el, ...)` from your own buttons if you need them.
>
> **React StrictMode / hot reload:** the development-only destroy-then-init sequence is handled by `init()` itself, which queues behind an in-flight `destroy()`. You do not need to await either call in an effect.
>
> **Unmount vs detach:** unmounting a component removes its DOM, diagram included, in every layout; DiagView is not deleting anything, its toolbar just goes with the diagram. Call `destroy()` in the cleanup so handlers are released. To remove only the viewer and keep the diagram on the page, leave the component mounted and call `destroy()`; the diagram is returned to where your framework rendered it, and `init()` enhances it again.
>
> **Routers and Back:** opening the viewer adds one history entry, so Back closes the viewer instead of leaving the page. That entry copies the object your router keeps in `history.state` and adds `diagviewModal: true` to it, so the router still finds its own data there. A `history.state` that is not a plain object is not copied.

### React with cleanup

```jsx
import { useEffect } from "react";
import DiagView from "diagview";

function DiagramViewer({ svgContent }) {
  useEffect(() => {
    DiagView.init({ layout: "floating" });
    return () => {
      DiagView.destroy();
    };
  }, []);

  // The outer div is owned by React and is what React removes on unmount.
  // The inner .diagram div is what DiagView wraps; React never removes it directly.
  return (
    <div className="diagram-host">
      <div className="diagram" dangerouslySetInnerHTML={{ __html: svgContent }} />
    </div>
  );
}
```

### React without an inline toolbar (`layout: "off"`)

```jsx
useEffect(() => {
  DiagView.init({ layout: "off" });
  return () => {
    DiagView.destroy();
  };
}, []);

// DiagView adds no wrapper, only handlers, attributes and, with offHint, a hint element.
return <div className="diagram" dangerouslySetInnerHTML={{ __html: svgContent }} />;
```

### React with SSR (Next.js)

```javascript
// Ensure DiagView only runs on the client
if (typeof window !== "undefined") {
  import("diagview").then(({ default: DiagView }) => {
    DiagView.init({ layout: "floating" });
  });
}
```

### Vue 3 Composition API

```vue
<script setup>
import { onMounted, onUnmounted } from "vue";
import DiagView from "diagview";

onMounted(() => DiagView.init({ layout: "floating" }));
onUnmounted(() => DiagView.destroy());
</script>

<template>
  <div class="diagram-host">
    <div class="diagram"><svg>...</svg></div>
  </div>
</template>
```

### Angular

```typescript
import { Component, OnInit, OnDestroy } from "@angular/core";

declare const DiagView: any;

@Component({
  selector: "app-root",
  template: `
    <div class="diagram-host">
      <div class="diagram"><svg>...</svg></div>
    </div>
  `,
})
export class AppComponent implements OnInit, OnDestroy {
  ngOnInit() {
    DiagView.init({ layout: "floating" });
  }
  ngOnDestroy() {
    DiagView.destroy();
  }
}
```

### Svelte

```svelte
<script>
  import { onMount, onDestroy } from 'svelte';
  import DiagView from 'diagview';

  onMount(() => DiagView.init({ layout: 'floating' }));
  onDestroy(() => DiagView.destroy());
</script>

<div class="diagram-host">
  <div class="diagram"><svg>...</svg></div>
</div>
```

---

## 21. Mermaid integration

```html
<script src="https://cdn.jsdelivr.net/npm/@panzoom/panzoom@4.5.1/dist/panzoom.min.js"></script>
<script
  src="https://cdn.jsdelivr.net/npm/diagview@1/dist/diagview.umd.min.js"
  data-diagview-no-auto-init
></script>
<script type="module">
  import mermaid from "https://cdn.jsdelivr.net/npm/mermaid@12/dist/mermaid.esm.min.mjs";

  mermaid.initialize({ startOnLoad: false, theme: "default" });
  await mermaid.run(); // must finish before DiagView scans
  DiagView.init({ diagramSelector: ".mermaid, .diagram" });
</script>
```

A module script runs after the page has parsed, so it needs no `DOMContentLoaded` handler.

When one match sits inside another, such as a `.mermaid` inside a `.diagram`, only one of them gets a toolbar. If the outer element holds a single diagram, the outer one gets it, and its `data-title` names the header and the export files. For `data-diagview-scale`, `data-diagview-sanitize`, `data-diagview-allow-remote` and the `data-diagview-watermark-*` attributes, DiagView reads the outer element first. If the outer element leaves one out, the value on the inner one counts. So with `data-diagview-watermark="false"` on the `.diagram` and `data-diagview-sanitize="permissive"` on the `.mermaid`, the export has no watermark and the viewer keeps the diagram's animations. `data-diagview-layout` and `data-diagview-off-hint` count only on the outer element. If it holds two or more, each inner diagram gets its own toolbar and the outer element gets none. DiagView counts the `<svg>` elements inside to decide. `refresh()` and diagrams added later follow the same rule. A match without a toolbar keeps its place in the numbering, so share links (`dv-idx`) still open the same diagrams.

**Dark mode with Mermaid:**

```javascript
const isDark = document.documentElement.classList.contains("dark");
mermaid.initialize({
  startOnLoad: false,
  theme: isDark ? "dark" : "default",
});
```

Mermaid fixes the theme when it draws, so a later theme switch leaves the diagrams as they were. To follow the switch, draw them again as shown in the [FAQ](FAQ.md#theming).

### Drawing a diagram again

A live editor, a docs site with hot reload or a framework component may draw a diagram again in the same element:

```javascript
el.removeAttribute("data-processed");
el.textContent = code;
await mermaid.run({ nodes: [el] });
```

DiagView notices the new SVG within 100 ms and checks it again:

- A diagram that showed the error placeholder and now draws without errors gets its toolbar. A new error gets a new placeholder, and `onError` runs again.
- A working diagram that now holds an error gives up its toolbar for the placeholder. If the viewer is open on it, the viewer keeps the diagram it opened with until you close it.
- A working diagram that gets another valid SVG keeps its toolbar. The buttons act on the SVG the element holds when you press them.

Shapes that a script adds inside a working diagram's SVG, as an animated chart does, do not count as a new SVG. Diagrams inside a shadow root are not watched, so call `initShadowRoot()` on the root again after you draw them.

---

## 22. Advanced configuration

### Button style

`ui.buttons.style` sets the look of the copy, download and fullscreen buttons next to each diagram. The header and floating layouts use the same styles.

| Style         | Look                                                     |
| ------------- | -------------------------------------------------------- |
| `accent`      | Accent-coloured icon with a thin accent border (default) |
| `solid`       | Accent background with a light or dark icon on top       |
| `neutral`     | Grey background with an icon in the page text colour     |
| `transparent` | Accent-coloured icon with no background and no border    |

```javascript
DiagView.init({ ui: { buttons: { style: "neutral" } } });
```

The built-in icons are outline drawings in the button colour. With a mouse, the card gets a shadow and the button under the pointer lifts and tints. Touch screens skip these hover looks, so a tapped button or card does not keep them after the tap. The same goes for the buttons in the viewer.

### Custom button icons

You can replace any built-in icon with your own SVG string. DiagView draws a custom icon as written, after removing scripts, event handlers and `javascript:` links as strict mode does for diagrams, whatever `security.mode` is. An icon that is not valid SVG shows the built-in icon instead. Use `currentColor` for its fill or stroke to follow the button colour. An icon with no `fill` attribute on its `<svg>` element is filled with the button colour, so Material-style icons work as they are. The outline icon below sets `fill="none"` and a `currentColor` stroke:

```javascript
DiagView.init({
  ui: {
    buttons: {
      icons: {
        copy: `<svg viewBox="0 0 24 24" stroke="currentColor" fill="none">
          <rect x="9" y="9" width="13" height="13" rx="2"/>
          <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/>
        </svg>`,
        download: null, // null = keep built-in
        fullscreen: null,
      },
    },
  },
});
```

### Custom diagram selector

```javascript
DiagView.init({
  diagramSelector: ".mermaid, .graphviz, [data-diagram], figure.chart",
});
```

Where one match sits inside another, each diagram still gets one toolbar. See [Mermaid integration](#21-mermaid-integration) for which element gets it.

### Natural panning

By default, `ArrowUp` moves the diagram downward (camera moves up), the way a page scrolls. Set `naturalPanning: true` to make each arrow key move the diagram in the arrow's direction, so `ArrowUp` moves the diagram up.

```javascript
DiagView.init({ naturalPanning: true });
```

### Performance limits

```javascript
DiagView.init({
  performance: {
    criticalFileLimit: 10000000, // Block processing above 10,000,000 characters of serialized SVG
  },
  maxPixels: 25000000, // Allow up to 25MP export (use carefully)
});
```

`performance.largeFileThreshold` (default `1000000`) has no effect. DiagView still accepts it so older configs keep working.

### Animations

```javascript
DiagView.init({
  animateOpen: true,
  zoomAnimationDuration: 200,
  panAnimationDuration: 200,
});
```

- `animateOpen` (default `true`) fades the viewer in and grows it from 95% to full size over 0.3 seconds when it opens. With reduced motion on, the viewer opens without it.
- `zoomAnimationDuration` (default `200`) is how many milliseconds zoom in, zoom out and every reset take to animate. That covers the reset button, `0` and `Space`, a double click or double tap, and the reset after the window grows or shrinks by more than a fifth. `0` turns the animation off.
- `panAnimationDuration` (default `200`) is how many milliseconds one arrow key pan takes to animate. `0` turns the animation off.

With reduced motion on, DiagView's viewer, menus and notices change at once instead of animating. Animations inside the diagram are left alone. A Mermaid edge with `animate: true` crawls on the page and in fullscreen just as it does without DiagView.

---

## 23. Programmatic control

### Open fullscreen from code

```javascript
const diagram = document.querySelector(".diagram");

// Basic open
DiagView.openFullscreen(diagram);

// Open at specific zoom
DiagView.openFullscreen(diagram, { zoom: 2.5 });

// Open with pre-filled search
DiagView.openFullscreen(diagram, { searchQuery: "database" });

// Both
DiagView.openFullscreen(diagram, { zoom: 1.5, searchQuery: "auth" });
```

`openFullscreen()` does nothing while the modal is already open. To switch to another diagram, close first:

```javascript
await DiagView.closeModal();
DiagView.openFullscreen(otherDiagram);
```

### Close from code

```javascript
DiagView.closeModal();
```

### Read current state (read-only)

```javascript
const state = DiagView.state;
console.log(state.isModalOpen); // boolean
console.log(state.rotationAngle); // 0 | 90 | 180 | 270
console.log(state.currentDiagramIndex); // number
console.log(state.meetingMode); // boolean
```

### SVG sanitization utility

```javascript
const clean = DiagView.utils.sanitizeSVG(rawSvgString, "strict");
const el = document.querySelector(".diagram");
el.innerHTML = clean;
DiagView.refresh();
```

### Version check

```javascript
console.log(DiagView.version); // e.g. "1.2.0"
```

---

## 24. Troubleshooting

### Diagrams not showing interactive controls

1. Check the selector: does your element match `diagramSelector`?
2. Ensure the element contains an `<svg>` with visible content, or is that `<svg>` itself. A `viewBox` is not required; width/height-only SVGs work
3. Check the browser console, where errors from SVG validation appear
4. Confirm DiagView initialized: `console.log(DiagView.state.isInitialized)`

### Error placeholder instead of a diagram

DiagView shows a placeholder titled "Syntax Error", "Parse Error" or "Diagram Error" when the `<svg>` fails validation. That happens when the SVG:

- contains a `<parsererror>` element
- is a diagram library's error output, for example a Mermaid syntax error
- has no `g`, `text`, `foreignObject`, `path`, `rect`, `circle`, `ellipse`, `line`, `polygon`, `polyline`, `image` or `use` element
- declares a `viewBox` with zero width or height
- has text but no `path`, `rect`, `circle`, `ellipse`, `line`, `polygon`, `polyline`, `image` or `use` element, and the text contains "error" or "failed". HTML in a `foreignObject` counts as text here.

A container without an `<svg>` gets no placeholder. DiagView leaves it alone and sets it up once an `<svg>` appears in it. The same goes for an empty `<svg>` that the selector matches itself. For such an SVG the placeholder goes right after it, since an SVG cannot hold it.

Mermaid 12 writes its parser message into the error picture it draws, such as "Parse error on line 3: ...A[Start] --> B{Check Expecting 'SQE', ..., got '1'". The placeholder shows that message on a third line, in a monospace font, and `onError` gets it at the end of `error.message`. DiagView reads it as text, so code in it never runs, and cuts it at 300 characters. It leaves out the line of dashes ending in `^`, which only points at the right column in Mermaid's own picture. Mermaid 10 and 11 draw only "Syntax error in text" and their version, so with them the placeholder shows its title and the short sentence only. To show the message from Mermaid 10 or 11, catch the error that `mermaid.run()` or `mermaid.parse()` throws and show `error.message` on your page.

Fix the diagram and draw it again in the same element, for example with `mermaid.run()`. DiagView sees the new SVG, removes the placeholder and sets the diagram up with its toolbar. If you change the SVG some other way, `DiagView.refresh()` checks it again at once. See [Drawing a diagram again](#drawing-a-diagram-again).

### "Already initialized" warning and my options are ignored

Auto-init ran before your `DiagView.init({...})`. This happens when your call comes after an `await` or from a framework effect. The warning then reads "Already initialized by auto-init, so these options were ignored". Add `data-diagview-no-auto-init` to the script tag or to `<html>`, or call `init()` synchronously after the library loads (see [Timing](#timing)).

### `diagramSelector` change has no effect

`configure()` validates the selector with `document.querySelector`. An invalid selector logs a warning and keeps the previous selector.

### Zoom/pan not working in fullscreen

- Ensure `@panzoom/panzoom` is loaded before you open the viewer, or before `init()` if you use share links
- Check that `window.Panzoom` is defined in the console
- Look for "Panzoom library not found" in the console

### Exports are blurry

Increase `highResScale`:

```javascript
DiagView.init({ highResScale: 8 });
```

### PDF export not working

- Check the network tab to see whether jsPDF loaded from the CDN. A download that takes longer than 15 seconds counts as failed
- If behind a CSP, host jsPDF locally and point to it:

```javascript
DiagView.init({
  pdfLibraryUrl: "/assets/vendor/jspdf.umd.min.js",
  pdfLibraryIntegrity: null, // optional, a custom URL without a hash already gets null
});
```

### Clipboard copy fails

Copying the image needs the Clipboard API, which browsers only offer on HTTPS or `localhost`. Without it, or when the browser denies the write, DiagView downloads the PNG instead. Safari and Firefox allow the write only during a click. The toolbar and menu buttons start it within the click and hand the image or the SVG markup over once it is ready. When you call `copyToClipboard()`, `exportDiagram(el, "copy")` or `exportDiagram(el, "copy-svg")` yourself, call it from a click handler before any `await` of your own. Copy SVG and share links fall back to `document.execCommand('copy')` on HTTP. When the browser refuses the copy, Copy SVG downloads the .svg file instead.

### Search highlights nothing

Search reads the text of every `<text>` element and of every element with the class `node`, `cluster`, `cluster-label`, `label` or `edgePath`, HTML labels inside them included. It also reads every HTML label in a `<foreignObject>` outside those. It finds nothing in these cases:

- The text is drawn as paths, as when an editor converts text to outlines, or it is part of an embedded image.
- The query runs across two lines that DiagView reads as two labels. Lines drawn as separate `<text>` elements join only when they share `x`, class and anchor and sit one line apart. Search for words from one line.
- The query skips the space between two lines, as in `firewallufw` for `Firewall<br>UFW`. Type the space.
- Panzoom did not load. Search starts only when zoom and pan do. See [Zoom/pan not working in fullscreen](#zoompan-not-working-in-fullscreen).

### Share link not working

- On HTTPS or `localhost` the link is copied with the Clipboard API; elsewhere DiagView falls back to `document.execCommand('copy')`
- DiagView removes the `dv-*` parameters from the address bar once it has read the link. A link that matches no diagram goes after 3 seconds. Check that `dv-idx` points at a diagram that exists on the page (see [Share links](#8-share-links))

### Mobile controls drift when pinch-zooming

No setting is needed. When the modal opens, DiagView syncs its UI to the visual viewport and keeps it in sync while the browser is pinch-zoomed. If you still see drift, please open an issue with the device and browser version.

### "Double prefixing" on SVG IDs

DiagView never mutates your original SVG's IDs. ID namespacing only happens on the internal clone used in the fullscreen modal. If you see IDs changing on the host page, please open an issue.

---

## 25. Watermark

DiagView can automatically inject a watermark into your diagrams when they are downloaded or exported. This is a "silent" feature. The watermark never shows in the viewer on your website, only on the saved image.

### Basic setup

Enable watermarking in your initialization call:

```javascript
DiagView.init({
  watermark: {
    enabled: true,
    text: "khadirullah.com",
    style: "background",
    opacity: 0.08,
  },
});
```

### Configuration options

| Option      | Type    | Default          | Description                                                                                                                               |
| ----------- | ------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `enabled`   | boolean | `false`          | Whether to inject branding on export/download                                                                                             |
| `text`      | string  | `""`             | The branding text (e.g. your domain or name)                                                                                              |
| `style`     | string  | `"corner"`       | `corner` \| `background` (PowerPoint style) \| `both`                                                                                     |
| `position`  | string  | `"bottom-right"` | `top-left` \| `top-right` \| `bottom-left` \| `bottom-right` \| `center` \| `four-sides`. `four-sides` needs the `corner` or `both` style |
| `placement` | string  | `"diagram"`      | `diagram` \| `margin`. Where corner and side text goes. See [Placement](#placement)                                                       |
| `opacity`   | number  | `0.2`            | Transparency level (0.0 to 1.0)                                                                                                           |

### Values DiagView does not know

Export checks `style`, `position`, `placement` and `opacity` each time it draws the watermark, from the config and from the `data-diagview-watermark-*` attributes. Case and spaces around the value do not matter at runtime, so `"Corner"` and `"TOP-LEFT"` work. A mistake never removes the watermark. DiagView draws it with the fallback below and logs a console warning that names the value it used.

| Option      | Valid values                                                                   | Missing or empty           | Anything else                                                                                                                                        |
| ----------- | ------------------------------------------------------------------------------ | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `style`     | `corner`, `background`, `both`                                                 | `corner`, no warning       | `corner`, with a warning                                                                                                                             |
| `position`  | `top-left`, `top-right`, `bottom-left`, `bottom-right`, `center`, `four-sides` | `bottom-right`, no warning | `bottom-right`, with a warning                                                                                                                       |
| `placement` | `diagram`, `margin`                                                            | `diagram`, no warning      | `diagram`, with a warning                                                                                                                            |
| `opacity`   | A number from 0 to 1, such as `0.2` or `"0.2"`                                 | `0.2`, no warning          | Below 0 uses 0 and above 1 uses 1. Anything that is not a number uses 0.2 in the config, and the config opacity in an attribute. Each logs a warning |

For example, `opacity: 5` draws at full strength, `opacity: "abc"` draws at 0.2, and `data-diagview-watermark-opacity="abc"` keeps whatever opacity the config sets.

### Turning it off for one diagram

To watermark every diagram except one or two, enable it in the config and add `data-diagview-watermark="false"` to the diagrams that should not have it. Downloads, copies and `exportTo*()` calls for those diagrams then have no watermark. The attribute wins over the config.

The reverse also works. Leave `enabled` false and add `data-diagview-watermark="true"` to the diagrams that need one, with the text in the config or in `data-diagview-watermark-text`. The attribute must be exactly `"true"` or `"false"`. Any other non-empty value also turns the watermark off.

The attribute goes on the element that `diagramSelector` matches. For Mermaid, that is the element holding the Mermaid code:

```html
<!-- Watermarked -->
<div class="mermaid">graph LR; A --> B</div>

<!-- Not watermarked -->
<div class="mermaid" data-diagview-watermark="false">graph LR; C --> D</div>

<script type="module">
  await mermaid.run();
  DiagView.init({
    diagramSelector: ".mermaid",
    watermark: { enabled: true, text: "khadirullah.com" },
  });
</script>
```

### Branding styles

#### 1. Full-canvas overlay

Places a large, faint version of your text in the center of the diagram, rotated at -30 degrees. This is the most protective option as it covers the main content area. Note: This style is always centered and ignores the `position` setting. With the `corner` style, `position: "center"` draws this layer in place of the corner signature.

#### 2. Corner (professional signature)

Places a small signature in the corner of your choice. This style obeys the `position` setting.

#### 3. Both (ultimate protection)

Shows **both** the large background text AND the corner signature.

#### 4. Four sides

With the `corner` or `both` style, `position: "four-sides"` places your text on all four edges of the image. The `background` style ignores the position.

### Placement

`placement` decides where the small corner and side text goes. It applies to the `corner` style, to the small text of `both`, and to `four-sides`.

- `"diagram"` (the default) draws the text on the diagram, just inside its edge. Nobody can crop it off without cutting into the diagram. It can cover a shape that sits close to the edge. On a long or tall diagram the text gets smaller, so each mark stays in its corner and the four-sides marks stay apart.
- `"margin"` draws the text in the blank margin that every export adds around the diagram. It never covers a shape. A crop to the diagram's edge removes it.

Pick `"margin"` when a clean diagram matters more than a mark that is hard to remove. In the margin, corner text lines up with the diagram's left or right edge, and four-sides text sits in the middle of each side.

```javascript
DiagView.init({
  watermark: {
    enabled: true,
    text: "khadirullah.com",
    position: "four-sides",
    placement: "margin",
  },
});
```

The large centred mark of `background`, `both` and `position: "center"` goes over the middle of the diagram whatever the placement, so it covers the shapes there at the set opacity. DiagView measures the text in bold sans-serif and shrinks the font until the text fits across the diagram at its slant. The corner and side text shrinks the same way to fit its space. Where the browser cannot measure text, DiagView estimates 0.6 of the font size per letter, and a name of wide letters such as "W" and "M" can then run past its space. To set the placement for one diagram, use `data-diagview-watermark-placement="margin"` or `"diagram"`.

### File size note

Adding watermarks increases the complexity of the exported image. While the impact is minimal for most diagrams, using the `both` style or `four-sides` position will slightly increase the final file size of your exported PNG, SVG, or PDF files.

### Visibility optimization

DiagView uses a "Contrast Stroke" technique to ensure your watermark is visible on any background. If your diagram has light yellow boxes (like Mermaid charts) or dark nodes, the watermark will remain legible by using a subtle outline of the opposite color.
