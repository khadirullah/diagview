/**
 * Font embedding for exports
 * @module features/export-fonts
 */

import { addCleanupFunction } from "../core/config.js";

/** The first 4 bytes of a WOFF2, WOFF, OpenType, TrueType or collection file */
const FONT_STARTS = ["wOF2", "wOFF", "OTTO", "true", "ttcf", "\0\x01\0\0"];

/**
 * Fetch a font file and return a base64 data URI, or null on failure or
 * when the reply is not a font file.
 * Used to embed fonts so export SVGs render consistently.
 * @private
 * @param {string} url - URL, relative ones resolve against base
 * @param {string} base - Base URL
 */
async function fetchAsDataURI(url, base) {
  const controller = new AbortController();
  // The time limit covers the whole download and read, since a server can
  // send the headers at once and then stall on the font file itself
  const timeoutId = setTimeout(() => controller.abort(), 5000);

  try {
    const resp = await fetch(new URL(url, base).href, { mode: "cors", signal: controller.signal });
    if (!resp.ok) return null;
    const blob = await resp.blob();
    const uri = await new Promise((res) => {
      const reader = new FileReader();
      reader.onload = () => res(reader.result);
      reader.onerror = () => res(null);
      controller.signal.addEventListener("abort", () => res(null));
      reader.readAsDataURL(blob);
    });
    if (!uri) return null;
    // A font url() can name any page on the site, and the reply goes into a
    // file the reader shares. So only a reply that starts like a font file
    // gets in, and any other reply counts as a failed download. The first 8
    // base64 characters hold the first 6 bytes.
    const start = atob(uri.split(",")[1].slice(0, 8)).slice(0, 4);
    return FONT_STARTS.includes(start) ? uri : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Font files already embedded, from absolute URL to the pending data URI.
 * Every export embeds the same fonts, so each file is fetched and encoded
 * once until destroy(). A failed fetch is not kept, so the next export
 * tries again.
 */
const fontCache = new Map();
const clearFontCache = () => fontCache.clear();

/**
 * fetchAsDataURI through the cache
 * @private
 * @param {string} url - URL, relative ones resolve against base
 * @param {string} base - Base URL
 * @returns {Promise<string|null>} The data URI, or null on failure
 */
function cachedDataURI(url, base) {
  let href;
  try {
    href = new URL(url, base).href;
  } catch {
    return Promise.resolve(null);
  }
  let uri = fontCache.get(href);
  if (!uri) {
    addCleanupFunction(clearFontCache);
    const pending = fetchAsDataURI(href, base);
    uri = pending;
    fontCache.set(href, pending);
    pending.then((dataURI) => {
      // A failed fetch leaves the cache so the next export tries again,
      // unless destroy() or a newer fetch has replaced the entry already
      if (!dataURI && fontCache.get(href) === pending) fontCache.delete(href);
    });
  }
  return uri;
}

/** Stylesheets already warned about in this page session */
const warned = new Set();
const unquote = (s) => s.replace(/["']/g, "").trim().toLowerCase();

/**
 * A CSS font-weight as numbers, "800 900" for a range. NaN when unreadable.
 * @private
 */
const weights = (v) =>
  (v || "400").split(" ").map((x) => (x == "bold" ? 700 : x == "normal" ? 400 : +x));

/**
 * True when a unicode-range covers one of the code points, or is missing
 * or can't be read.
 * @private
 */
const covers = (range, codes) =>
  !range ||
  range.split(",").some((part) => {
    const [a, b = a] = part.trim().slice(2).split("-");
    const lo = parseInt(a.replace(/\?/g, "0"), 16);
    const hi = parseInt(b.replace(/\?/g, "f"), 16);
    return !(hi >= 0) || codes.some((c) => c >= lo && c <= hi);
  });

/**
 * Pick the font face rules the text of an SVG can use, the way the browser
 * picks them. For each text element the first family in its font-family
 * list that has font face rules wins, then the closest style, then the
 * closest weight (CSS Fonts 4 font matching). Of those rules the ones whose
 * unicode-range covers a character of the text are kept. A rule whose
 * weight can't be read is kept.
 * @param {{family: string, weight: string, style: string, range: string}[]} faces - Font face
 *   descriptors, the family in lower case without quotes
 * @param {Element} svgEl - Export clone, with the computed fonts inline
 * @returns {Set<object>} The faces to embed
 */
export function pickFontFaces(faces, svgEl) {
  const keep = new Set();
  for (const el of svgEl.querySelectorAll("*")) {
    // The export clone carries each element's computed font inline
    const { fontFamily, fontStyle, fontWeight } = el.style || {};
    let text = "";
    for (const n of el.childNodes) if (n.nodeType == 3) text += n.data;
    if (!fontFamily || !text.trim()) continue;
    const family = fontFamily
      .split(",")
      .map(unquote)
      .find((f) => faces.some((x) => x.family == f));
    const order = fontStyle[0] == "i" ? "ion" : fontStyle[0] == "o" ? "oin" : "noi";
    const [w] = weights(fontWeight);
    const codes = [...text].map((c) => c.codePointAt(0));
    const scored = faces
      .filter((f) => f.family == family)
      .map((f) => {
        const [lo, hi = lo] = weights(f.weight);
        const heavier = lo > w;
        const lighter = hi < w;
        // Below 400 lighter faces come first, above 500 heavier ones, and
        // in between heavier ones up to 500, then lighter, then the rest
        const miss = w < 400 ? heavier : w > 500 ? lighter : heavier ? 2 * (lo > 500) : lighter;
        const off = Math.max(lo - w, w - hi, 0);
        return [f, order.indexOf((f.style || "n")[0]) * 1e4 + miss * 1e3 + off];
      });
    const best = Math.min(...scored.map((s) => s[1]).filter((n) => n >= 0));
    for (const [f, n] of scored) {
      if (!(n > best) && covers(f.range, codes)) keep.add(f);
    }
  }
  return keep;
}

/**
 * True when an @media, @import or @supports condition holds on the page now.
 * The export shows the diagram as the screen does, so a font face in a
 * @media print block stays out like it stays off the screen.
 * @private
 */
const applies = (rule) =>
  rule.media
    ? matchMedia(rule.media.mediaText).matches
    : !(rule instanceof CSSSupportsRule) || CSS.supports(rule.conditionText);

/**
 * Add the font face rules of a stylesheet to faces, with the ones inside
 * @layer, @media and @supports blocks and @import sheets
 * @private
 * @param {CSSStyleSheet} sheet - Stylesheet
 * @param {object[]} faces - Font face descriptors found so far
 * @param {Set<string>} seen - Stylesheet links read so far, as an @import
 *   can point back at a sheet that imports it
 */
function readFontFaces(sheet, faces, seen) {
  // A whole sheet loaded for print, as <link media="print"> does, stays out
  // like an @media print block inside a sheet
  const media = sheet.media?.mediaText;
  if (media && !matchMedia(media).matches) return;
  const href = sheet.href;
  if (href) {
    if (seen.has(href)) return;
    seen.add(href);
  }
  try {
    // Relative url()s inside a rule resolve against the stylesheet that
    // declares it (or the page for inline <style> blocks), not the export.
    // An @import sheet has a link of its own.
    const base = href || document.baseURI;
    const walk = (rules) => {
      for (const rule of rules) {
        if (rule instanceof CSSFontFaceRule) {
          const d = (p) => rule.style?.getPropertyValue(p) || "";
          faces.push({
            cssText: rule.cssText,
            base,
            family: unquote(d("font-family")),
            weight: d("font-weight"),
            style: d("font-style"),
            range: d("unicode-range"),
          });
        } else if (applies(rule)) {
          if (rule.styleSheet) readFontFaces(rule.styleSheet, faces, seen);
          else if (rule.cssRules) walk(rule.cssRules);
        }
      }
    };
    walk(sheet.cssRules);
  } catch {
    // Only a cross-origin stylesheet loaded without CORS gets here, or one
    // pulled in with @import, which never uses CORS. Say once per stylesheet
    // why its fonts are missing from the export.
    if (href && warned.size < warned.add(href).size) {
      console.warn(
        `DiagView: Can't read fonts from ${href}. Load it with a <link crossorigin="anonymous"> to embed them in exports.`,
      );
    }
  }
}

/**
 * True when the browser can use a font source with this format() and tech().
 * Every browser DiagView supports reads the four common formats, and
 * CSS.supports() answers for the rest in newer browsers.
 * @private
 * @param {string} [format] - format() value without quotes
 * @param {string} [tech] - tech() list
 */
const usable = (format, tech) =>
  (!format ||
    /^(woff2?|truetype|opentype)(-variations)?$/i.test(format) ||
    CSS.supports(`font-format(${format})`)) &&
  (!tech || tech.split(",").every((t) => CSS.supports(`font-tech(${t.trim()})`)));

/**
 * Collect font face rules from loaded document stylesheets
 * and embed referenced font files as base64 data URIs.
 * Mutates the SVG element's first/new <style> block.
 * @param {SVGSVGElement} svgEl - Export clone
 * @param {"used"|"all"|"none"} [mode] - exportFonts, "used" when missing
 * @param {boolean} [localOnly] - Empty any font link that could not be
 *   embedded, as strict mode keeps remote resources out of the file
 */
export async function embedDocumentFonts(svgEl, mode, localOnly) {
  if (mode == "none" || !document.fonts) return;

  // Wait for all fonts to be loaded before reading metrics / before export
  await document.fonts.ready;

  let fontFaceRules = [];
  const seen = new Set();
  for (const sheet of document.styleSheets) readFontFaces(sheet, fontFaceRules, seen);

  // Only embed the faces the text uses, so the file stays small
  if (mode != "all") {
    const used = pickFontFaces(fontFaceRules, svgEl);
    fontFaceRules = fontFaceRules.filter((f) => used.has(f));
  }
  if (!fontFaceRules.length) return;

  // Fetch and inline font files referenced by url(...)
  const inlined = await Promise.all(
    fontFaceRules.map(async ({ cssText, base }) => {
      // Replace the url(...) the browser would use with a base64 data URI.
      // That is the first source with a format and tech it reads whose file
      // loads, so later sources are not fetched. Relative and root-relative
      // references (self-hosted fonts) are made absolute first: copied
      // verbatim they cannot resolve inside a data:/blob: image. A data:
      // URL is left as it is, and when it comes first nothing is fetched.
      let result = cssText;
      let embedded = false;
      const sources = cssText.matchAll(
        /(url\((['"]?)([^'")\s]+)\2\))(?:\s*format\(\s*['"]?([^'")]*)['"]?\s*\))?(?:\s*tech\(([^)]*)\))?/gi,
      );
      for (const [, link, , rawUrl, format, tech] of sources) {
        if (rawUrl.startsWith("data:")) {
          embedded = embedded || usable(format, tech);
          continue;
        }
        const dataURI = !embedded && usable(format, tech) && (await cachedDataURI(rawUrl, base));
        if (dataURI) {
          embedded = true;
          result = result.replace(link, `url('${dataURI}')`);
        } else if (localOnly) {
          // Strict mode keeps other servers out of the file. An empty
          // data: URL fails like the link would, so the browser moves on
          // to the next source or the fallback font.
          result = result.replace(link, "url(data:,)");
        }
      }
      return result;
    }),
  );

  // Prepend a <style> with embedded @font-face rules to the SVG
  const styleEl = document.createElementNS("http://www.w3.org/2000/svg", "style");
  styleEl.classList.add("dv-font-embed");
  styleEl.textContent = inlined.join("\n");
  svgEl.prepend(styleEl);
}
