import { jest } from "@jest/globals";
import "jest-canvas-mock";
import {
  exportDiagram,
  renderToCanvas,
  copySVGCode,
  exportToSVG,
  exportToPNG,
  exportToJPEG,
  exportToWebP,
  exportToPDF,
  copyToClipboard,
  generateFilename,
} from "../src/features/export.js";
import { hideToast } from "../src/ui/toast.js";
import { clearThemeCache } from "../src/core/theme.js";
import { state, updateConfig } from "../src/core/config.js";

// A new notice replaces the last one, so keep every notice that was shown
const recordToasts = () => {
  const seen = [];
  const note = (records) => {
    for (const r of records) {
      for (const n of r.addedNodes) {
        if (n.classList?.contains("diagview-toast")) seen.push(n.textContent);
        n.querySelectorAll?.(".diagview-toast").forEach((t) => seen.push(t.textContent));
      }
    }
  };
  const mo = new MutationObserver(note);
  mo.observe(document.body, { childList: true, subtree: true });
  return () => {
    note(mo.takeRecords());
    mo.disconnect();
    return seen;
  };
};

describe("Export Functionality", () => {
  let container, svg;

  beforeEach(() => {
    // Setup DOM
    container = document.createElement("div");
    container.className = "diagview-wrapper";

    svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", "100");
    svg.setAttribute("height", "100");
    svg.setAttribute("viewBox", "0 0 100 100");
    container.appendChild(svg);
    document.body.appendChild(container);

    // Update config via official API
    updateConfig({
      highResScale: 2,
      mobileScale: 1,
      maxPixels: 16000000,
      security: { mode: "strict" },
    });

    // Mock URL methods
    global.URL.createObjectURL = jest.fn().mockReturnValue("blob:mock-url");
    global.URL.revokeObjectURL = jest.fn();

    // Mock Image load - using real element for JSDOM compatibility
    global.Image = jest.fn(() => {
      const img = document.createElement("img");
      Object.defineProperty(img, "src", {
        set(val) {
          this._src = val;
          // Simulate async load
          setTimeout(() => {
            if (this.onload) this.onload();
          }, 10);
        },
        get() {
          return this._src;
        },
      });
      return img;
    });
  });

  afterEach(() => {
    if (container && container.parentNode) {
      document.body.removeChild(container);
    }
    jest.clearAllMocks();
  });

  test("renderToCanvas generates a high-res canvas by default", async () => {
    const { canvas, scale } = await renderToCanvas(container);

    expect(scale).toBe(2);
    // 100 width + 40 padding = 140. 140 * 2 scale = 280
    expect(canvas.width).toBe(280);
    expect(canvas.height).toBe(280);
  });

  test("maxPixels safety limit downscales massive diagrams", async () => {
    // Mock a huge diagram via viewBox (which getRobustDimensions reads)
    svg.setAttribute("viewBox", "0 0 10000 10000");
    updateConfig({ maxPixels: 1000000 }); // 1MP limit

    const { scale } = await renderToCanvas(container);

    // 10000 * 10000 becomes 11000 * 11000 after padding (5% each side)
    // To fit 1,000,000 pixels, scale should be sqrt(1M / 121M) = 1/11 ≈ 0.0909
    expect(scale).toBeCloseTo(0.0909);
  });

  test("a long, flat diagram keeps each canvas side at or under 16383 pixels", async () => {
    // With padding 20000 x 300 is 22000 x 2300. The 256 MP maxPixels ceiling
    // allows 2.3x, a canvas over 50000 px wide, which Firefox refuses.
    svg.setAttribute("viewBox", "0 0 20000 300");
    updateConfig({ highResScale: 4, maxPixels: 268435456 });
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});

    const { canvas, scale } = await renderToCanvas(container);

    expect(canvas.width).toBe(16383);
    expect(canvas.height).toBeLessThanOrEqual(16383);
    expect(scale).toBeLessThan(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("Auto-scaled"));
  });

  test("a diagram within both limits keeps its scale", async () => {
    // 3300 x 600 with padding, so 13200 x 2400 at 4x
    svg.setAttribute("viewBox", "0 0 3000 300");
    updateConfig({ highResScale: 4, maxPixels: 268435456 });
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});

    const { scale } = await renderToCanvas(container);

    expect(scale).toBe(4);
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining("Auto-scaled"));
  });

  test("exportDiagram triggers download with correct format", async () => {
    // Clear previous calls
    global.URL.createObjectURL.mockClear();

    await exportDiagram(container, "png", { filename: "test-export" });

    // verify success via URL.createObjectURL being called
    expect(global.URL.createObjectURL).toHaveBeenCalled();
  });

  test("renderToCanvas loads an SVG over 1 MB through a data: URL, not a blob: URL", async () => {
    // Chrome taints the canvas for a blob: SVG with <foreignObject>
    const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
    text.textContent = "x".repeat(1100000);
    svg.appendChild(text);

    await renderToCanvas(container);

    const img = global.Image.mock.results[0].value;
    expect(img.src.startsWith("data:image/svg+xml")).toBe(true);
    expect(img.src.length).toBeGreaterThan(1100000);
    expect(global.URL.createObjectURL).not.toHaveBeenCalled();
  });

  describe("when the browser refuses the data: URL", () => {
    const imageFailing = (failBlob) =>
      jest.fn(() => {
        const img = document.createElement("img");
        img.tried = [];
        Object.defineProperty(img, "src", {
          set(val) {
            this._src = val;
            this.tried.push(val.slice(0, 5));
            const fails = val.startsWith("data:") || failBlob;
            setTimeout(() => (fails ? this.onerror?.() : this.onload?.()), 10);
          },
          get() {
            return this._src;
          },
        });
        return img;
      });

    test("retries through a blob: URL and frees it after drawing", async () => {
      global.Image = imageFailing(false);

      const { canvas } = await renderToCanvas(container);

      const img = global.Image.mock.results[0].value;
      expect(img.tried).toEqual(["data:", "blob:"]);
      expect(canvas.width).toBe(280);
      expect(global.URL.revokeObjectURL).toHaveBeenCalledWith("blob:mock-url");
    });

    test("rejects with the size message when the blob: URL fails too", async () => {
      global.Image = imageFailing(true);

      await expect(renderToCanvas(container)).rejects.toThrow("SVG may be too large");
      expect(global.URL.revokeObjectURL).toHaveBeenCalledWith("blob:mock-url");
    });

    test("frees the blob: URL and the canvas when drawing fails", async () => {
      global.Image = imageFailing(false);
      const failing = {
        fillRect() {},
        drawImage() {
          throw new Error("Out of memory");
        },
      };
      const canvas = await withContext(failing, () =>
        expect(renderToCanvas(container)).rejects.toThrow("Out of memory"),
      );
      expect(global.URL.revokeObjectURL).toHaveBeenCalledWith("blob:mock-url");
      expect([canvas.width, canvas.height]).toEqual([0, 0]);
    });
  });

  /**
   * Run fn while every canvas gives this 2D context. Resolves to the last
   * canvas asked for one.
   */
  async function withContext(context, fn) {
    const { getContext } = HTMLCanvasElement.prototype;
    let canvas;
    HTMLCanvasElement.prototype.getContext = function () {
      canvas = this;
      return context;
    };
    try {
      await fn();
    } finally {
      HTMLCanvasElement.prototype.getContext = getContext;
    }
    return canvas;
  }

  test("renderToCanvas says so when the browser gives no canvas", async () => {
    const canvas = await withContext(null, () =>
      expect(renderToCanvas(container)).rejects.toThrow("no canvas to draw on"),
    );
    expect([canvas.width, canvas.height]).toEqual([0, 0]);
  });

  test("visibility guard warns when exporting hidden elements", async () => {
    const consoleSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
    svg.style.display = "none";

    await renderToCanvas(container);

    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining("Exporting a hidden element"));
    consoleSpy.mockRestore();
  });

  test("copySVGCode serializes SVG markup to clipboard", async () => {
    let copiedText = "";
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: jest.fn().mockImplementation((text) => {
          copiedText = text;
          return Promise.resolve();
        }),
      },
      configurable: true,
    });
    Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });

    await exportDiagram(container, "copy-svg");

    expect(navigator.clipboard.writeText).toHaveBeenCalled();
    expect(copiedText).toContain("<svg");
  });

  test("renderToCanvas honours data-diagview-scale on the exported element", async () => {
    container.dataset.diagviewScale = "3";

    const { canvas, scale } = await renderToCanvas(container);

    expect(scale).toBe(3);
    expect(canvas.width).toBe(420); // (100 + 40 padding) * 3
  });

  describe("data-diagview-scale on the diagram around the SVG", () => {
    beforeEach(() => updateConfig({ diagramSelector: ".diagram, .mermaid" }));
    afterEach(() => {
      updateConfig({ diagramSelector: ".diagram, .chart, [data-diagram]" });
      state.activeSourceElement = null;
    });

    test("an exported <svg> takes the scale of its container", async () => {
      container.className = "diagram";
      container.dataset.diagviewScale = "3";

      const { scale } = await renderToCanvas(svg);

      expect(scale).toBe(3);
    });

    test("a nested match takes the scale of the outer element", async () => {
      // .diagram[data-diagview-scale] > .mermaid > svg. Init gives the
      // toolbar to the outer element.
      container.className = "diagram";
      container.dataset.diagviewInit = "1";
      container.dataset.diagviewScale = "3";
      const inner = document.createElement("div");
      inner.className = "mermaid";
      inner.appendChild(svg);
      container.appendChild(inner);

      expect((await renderToCanvas(inner)).scale).toBe(3);
      expect((await renderToCanvas(svg)).scale).toBe(3);
    });

    test("the attribute on the element passed in wins", async () => {
      container.className = "diagram";
      container.dataset.diagviewScale = "3";
      const inner = document.createElement("div");
      inner.className = "mermaid";
      inner.dataset.diagviewScale = "5";
      inner.appendChild(svg);
      container.appendChild(inner);

      expect((await renderToCanvas(inner)).scale).toBe(5);
    });

    test("a diagram without the attribute ignores the one open in the viewer", async () => {
      container.className = "diagram";
      const open = document.createElement("div");
      open.dataset.diagviewScale = "5";
      state.activeSourceElement = open;

      expect((await renderToCanvas(container)).scale).toBe(2);
      expect((await renderToCanvas(svg)).scale).toBe(2);
    });
  });

  describe("data-diagview-watermark-* on a diagram inside a wrapper", () => {
    // .diagram[data-diagview-init] > .mermaid > svg. Init sets up the outer
    // .diagram, as it holds one diagram.
    let inner;

    beforeEach(() => {
      updateConfig({
        diagramSelector: ".diagram, .mermaid",
        watermark: { enabled: true, text: "GLOBALMARK" },
      });
      container.className = "diagram";
      container.dataset.diagviewInit = "1";
      inner = document.createElement("div");
      inner.className = "mermaid";
      inner.appendChild(svg);
      container.appendChild(inner);
    });

    afterEach(() => {
      updateConfig({
        diagramSelector: ".diagram, .chart, [data-diagram]",
        watermark: { enabled: false, text: "" },
      });
      state.activeSourceElement = null;
      document.getElementById("diagview-modal")?.remove();
    });

    // The SVG file the export downloads
    const exportedMarkup = async (element, options = {}) => {
      let downloaded = "";
      const click = jest
        .spyOn(HTMLAnchorElement.prototype, "click")
        .mockImplementation(function () {
          downloaded = this.href;
        });
      try {
        await exportToSVG(element, { filename: "wm", ...options });
      } finally {
        click.mockRestore();
      }
      return decodeURIComponent(downloaded.replace(/^data:image\/svg\+xml;charset=utf-8,/, ""));
    };

    // From the inline toolbar, and from the viewer with its copy open
    const paths = {
      "an export": () => exportedMarkup(container),
      "an export from the viewer": () => {
        const modal = document.createElement("div");
        modal.id = "diagview-modal";
        const modalClone = svg.cloneNode(true);
        modal.appendChild(modalClone);
        document.body.appendChild(modal);
        state.activeSourceElement = container;
        return exportedMarkup(container, { modalClone });
      },
    };

    const cases = [
      ["the outer element alone", { diagviewWatermark: "false" }, {}, null],
      ["the inner element alone", {}, { diagviewWatermark: "false" }, null],
      [
        "both, where the outer element wins",
        { diagviewWatermarkText: "OUTERMARK" },
        { diagviewWatermark: "false", diagviewWatermarkText: "INNERMARK" },
        null,
      ],
      [
        "both, where the outer element wins the other way",
        { diagviewWatermark: "true", diagviewWatermarkText: "OUTERMARK" },
        { diagviewWatermark: "false", diagviewWatermarkText: "INNERMARK" },
        "OUTERMARK",
      ],
      [
        "the switch on the outer, the text on the inner",
        { diagviewWatermark: "true" },
        { diagviewWatermarkText: "INNERMARK" },
        "INNERMARK",
      ],
      [
        "the text on the outer, the switch on the inner",
        { diagviewWatermarkText: "OUTERMARK" },
        { diagviewWatermark: "true" },
        "OUTERMARK",
      ],
    ];

    for (const [path, run] of Object.entries(paths)) {
      test.each(cases)(`${path} reads %s`, async (_name, onOuter, onInner, mark) => {
        Object.assign(container.dataset, onOuter);
        Object.assign(inner.dataset, onInner);
        const markup = await run();
        for (const text of ["GLOBALMARK", "OUTERMARK", "INNERMARK"]) {
          expect(markup.includes(text)).toBe(text === mark);
        }
      });
    }

    test("each attribute comes from the element that sets it", async () => {
      container.dataset.diagviewWatermarkText = "OUTERMARK";
      container.dataset.diagviewWatermarkStyle = "corner";
      inner.dataset.diagviewWatermarkStyle = "background";
      inner.dataset.diagviewWatermarkOpacity = "0.42";

      const markup = await exportedMarkup(container);

      // The diagram has no text of its own, so every <text> is a mark
      const marks = new DOMParser().parseFromString(markup, "text/html").querySelectorAll("text");
      expect(marks.length).toBeGreaterThan(0);
      for (const mark of marks) {
        expect(mark.textContent).toBe("OUTERMARK");
        expect(mark.getAttribute("fill-opacity")).toBe("0.42");
        // A corner mark is not rotated, a background one is
        expect(mark.hasAttribute("transform")).toBe(false);
      }
    });
  });

  test("exportToSVG(el) applies the element's data-diagview-watermark-* overrides", async () => {
    updateConfig({ watermark: { enabled: false, text: "GLOBALMARK" } });
    state.activeSourceElement = null; // no modal open: inline toolbar / public API path
    container.dataset.diagviewWatermark = "true";
    container.dataset.diagviewWatermarkText = "LOCALMARK";

    let downloaded = "";
    const click = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () {
      downloaded = this.href;
    });

    await exportToSVG(container, { filename: "wm" });

    click.mockRestore();
    delete container.dataset.diagviewWatermark;
    delete container.dataset.diagviewWatermarkText;

    const markup = decodeURIComponent(
      downloaded.replace(/^data:image\/svg\+xml;charset=utf-8,/, ""),
    );
    expect(markup).toContain("LOCALMARK");
    expect(markup).not.toContain("GLOBALMARK");
  });

  test("the watermark colour follows the page background, not the OS setting", async () => {
    updateConfig({ watermark: { enabled: true, text: "MARK" } });
    state.activeSourceElement = null;
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = (query) => ({ matches: query === "(prefers-color-scheme: dark)" });
    let downloaded = "";
    const click = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () {
      downloaded = this.href;
    });
    const fillOn = async (pageBg) => {
      document.body.style.backgroundColor = pageBg;
      clearThemeCache();
      await exportToSVG(container, { filename: "wm" });
      const markup = decodeURIComponent(
        downloaded.replace(/^data:image\/svg\+xml;charset=utf-8,/, ""),
      );
      const doc = new DOMParser().parseFromString(markup, "text/html");
      const mark = [...doc.querySelectorAll("text")].find((t) => t.textContent === "MARK");
      return mark?.getAttribute("fill");
    };
    try {
      // A white page on a dark OS gets a dark mark
      expect(await fillOn("rgb(255, 255, 255)")).toBe("#000000");
      // A dark page with no dark mode markers gets a light one
      window.matchMedia = () => ({ matches: false });
      expect(await fillOn("rgb(15, 23, 42)")).toBe("#ffffff");
    } finally {
      click.mockRestore();
      window.matchMedia = originalMatchMedia;
      document.body.style.backgroundColor = "";
      clearThemeCache();
      updateConfig({ watermark: { enabled: false, text: "" } });
    }
  });

  test("an SVG file's viewBox is the same whole size as its width and height", async () => {
    // Mermaid-like fractional bounds
    svg.setAttribute("viewBox", "-8 -8 516.3 216.7");
    let downloaded = "";
    const click = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () {
      downloaded = this.href;
    });
    try {
      await exportToSVG(container, { filename: "size" });
    } finally {
      click.mockRestore();
    }
    const markup = decodeURIComponent(
      downloaded.replace(/^data:image\/svg\+xml;charset=utf-8,/, ""),
    );
    const root = new DOMParser().parseFromString(markup, "text/html").querySelector("svg");
    const [x, y, w, h] = root.getAttribute("viewBox").split(" ").map(Number);
    expect(w).toBe(Number(root.getAttribute("width")));
    expect(h).toBe(Number(root.getAttribute("height")));
    expect(Number.isInteger(w) && Number.isInteger(h)).toBe(true);
    // The drawing stays centred in the grown view
    expect(x + w / 2).toBeCloseTo(-8 + 516.3 / 2, 6);
    expect(y + h / 2).toBeCloseTo(-8 + 216.7 / 2, 6);
  });

  describe("watermark values DiagView does not know", () => {
    let warn, click, downloaded;
    beforeEach(() => {
      state.activeSourceElement = null;
      warn = jest.spyOn(console, "warn").mockImplementation(() => {});
      downloaded = "";
      click = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () {
        downloaded = this.href;
      });
    });
    afterEach(() => {
      warn.mockRestore();
      click.mockRestore();
      for (const key of Object.keys(container.dataset)) delete container.dataset[key];
      updateConfig({
        watermark: {
          enabled: false,
          text: "",
          style: "corner",
          position: "bottom-right",
          opacity: 0.2,
        },
      });
    });
    const markup = () =>
      decodeURIComponent(downloaded.replace(/^data:image\/svg\+xml;charset=utf-8,/, ""));
    const warnings = () =>
      warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes("atermark"));

    test("an unknown position or opacity warns and uses the default or nearest value", async () => {
      updateConfig({ watermark: { enabled: true, text: "MARK" } });
      container.dataset.diagviewWatermarkStyle = "corner";
      container.dataset.diagviewWatermarkPos = "middle";
      container.dataset.diagviewWatermarkOpacity = "5";

      await exportToSVG(container, { filename: "wm" });

      expect(warnings()).toEqual([
        expect.stringContaining('position "middle"'),
        expect.stringContaining('opacity "5"'),
      ]);
      expect(warnings()[0]).toContain("Using bottom-right.");
      expect(warnings()[1]).toContain("Using 1.");
      expect(markup()).toContain("MARK");
      expect(markup()).toContain('fill-opacity="1"');
      expect(markup()).toContain('text-anchor="end"'); // bottom-right
    });

    test("each bad value logs one warning, in the order of the settings", async () => {
      updateConfig({
        watermark: {
          enabled: true,
          text: "MARK",
          style: "Fancy",
          position: "middle",
          placement: "outside",
          opacity: "2",
        },
      });

      await exportToSVG(container, { filename: "wm" });

      expect(warnings()).toEqual([
        'DiagView: Unknown watermark style "Fancy", expected corner, background, both. Using corner.',
        'DiagView: Unknown watermark position "middle", expected bottom-right, bottom-left, top-right, top-left, center, four-sides. Using bottom-right.',
        'DiagView: Unknown watermark placement "outside", expected diagram, margin. Using diagram.',
        'DiagView: Watermark opacity "2" should be a number from 0 to 1. Using 1.',
      ]);
      // Case and spaces do not matter, and a good value logs nothing
      warn.mockClear();
      updateConfig({
        watermark: { style: " BOTH ", position: "Top-Left", placement: "", opacity: " 0.5 " },
      });
      await exportToSVG(container, { filename: "wm" });
      expect(warnings()).toEqual([]);
    });

    test('"both" writes its scaled opacities rounded to three decimals', async () => {
      updateConfig({ watermark: { enabled: true, text: "MARK", style: "both", opacity: 0.2 } });

      await exportToSVG(container, { filename: "wm" });

      const opacities = [...markup().matchAll(/(?:fill|stroke)-opacity="([^"]*)"/g)].map(
        (m) => m[1],
      );
      // 0.2 * 0.8 for the corner mark, 0.2 * 0.6 for the centre one, halved for the outline
      expect(opacities).toEqual(expect.arrayContaining(["0.16", "0.08", "0.12", "0.06"]));
      expect(opacities.every((o) => o.length <= 5)).toBe(true);
    });

    test("an unknown style warns and draws the corner watermark", async () => {
      updateConfig({ watermark: { enabled: true, text: "MARK", style: "fancy" } });

      await exportToSVG(container, { filename: "wm" });

      expect(warnings()).toEqual([expect.stringContaining('style "fancy"')]);
      expect(warnings()[0]).toContain("Using corner.");
      expect(markup()).toContain("MARK");
      expect(markup()).toContain('text-anchor="end"');
      expect(markup()).not.toContain("rotate(-30");
    });

    test("a negative opacity is raised to 0", async () => {
      updateConfig({ watermark: { enabled: true, text: "MARK", opacity: -1 } });

      await exportToSVG(container, { filename: "wm" });

      expect(warnings()).toEqual([expect.stringContaining("Using 0.")]);
      expect(markup()).toContain('fill-opacity="0"');
    });

    test("an opacity that is not a number warns and uses the default", async () => {
      for (const opacity of [true, "abc", NaN]) {
        warn.mockClear();
        updateConfig({ watermark: { enabled: true, text: "MARK", opacity } });
        await exportToSVG(container, { filename: "wm" });
        expect(warnings()).toEqual([expect.stringContaining("should be a number from 0 to 1")]);
        expect(warnings()[0]).toContain("Using 0.2.");
        expect(markup()).toContain('fill-opacity="0.2"');
      }
    });

    test("an unknown style from an attribute uses corner", async () => {
      updateConfig({ watermark: { enabled: true, text: "MARK" } });
      container.dataset.diagviewWatermarkStyle = "fancy";

      await exportToSVG(container, { filename: "wm" });

      expect(warnings()).toEqual([expect.stringContaining("Using corner.")]);
      expect(markup()).toContain('text-anchor="end"');
    });

    test("an unknown position with the background style still draws the centred mark", async () => {
      updateConfig({
        watermark: { enabled: true, text: "MARK", style: "background", position: "middle" },
      });

      await exportToSVG(container, { filename: "wm" });

      expect(warnings()).toEqual([expect.stringContaining("Using bottom-right.")]);
      expect(markup()).toContain("rotate(-30");
      expect(markup()).not.toContain('text-anchor="end"');
    });

    test("a background watermark with a bad opacity uses 0.2", async () => {
      updateConfig({
        watermark: { enabled: true, text: "MARK", style: "background", opacity: "abc" },
      });

      await exportToSVG(container, { filename: "wm" });

      expect(warnings()).toEqual([expect.stringContaining("Using 0.2.")]);
      expect(markup()).toContain('fill-opacity="0.2"');
    });

    test("an infinite opacity is clamped to 1", async () => {
      updateConfig({ watermark: { enabled: true, text: "MARK", opacity: Infinity } });

      await exportToSVG(container, { filename: "wm" });

      expect(warnings()).toEqual([expect.stringContaining("Using 1.")]);
      expect(markup()).toContain('fill-opacity="1"');
    });

    test("valid values with spaces around them or a numeric string opacity do not warn", async () => {
      updateConfig({
        watermark: {
          enabled: true,
          text: "MARK",
          style: " corner ",
          position: " top-left",
          opacity: "0.5",
        },
      });

      await exportToSVG(container, { filename: "wm" });

      expect(warnings()).toEqual([]);
      expect(markup()).toContain('text-anchor="start"');
      expect(markup()).toContain('fill-opacity="0.5"');
    });

    test("an empty opacity uses 0.2 without a warning", async () => {
      for (const opacity of ["", "  ", null]) {
        warn.mockClear();
        updateConfig({ watermark: { enabled: true, text: "MARK", opacity } });
        await exportToSVG(container, { filename: "wm" });
        expect(warnings()).toEqual([]);
        expect(markup()).toContain('fill-opacity="0.2"');
      }
    });

    test("an opacity attribute that is not a number warns and keeps the config opacity", async () => {
      updateConfig({ watermark: { enabled: true, text: "MARK", opacity: 0.4 } });
      container.dataset.diagviewWatermarkOpacity = "0.5abc";

      await exportToSVG(container, { filename: "wm" });

      expect(warnings()).toEqual([
        expect.stringContaining('data-diagview-watermark-opacity "0.5abc"'),
      ]);
      expect(markup()).toContain('fill-opacity="0.4"');
    });

    test('data-diagview-watermark="false" turns off a watermark enabled in the config', async () => {
      updateConfig({ watermark: { enabled: true, text: "MARK" } });
      container.dataset.diagviewWatermark = "false";

      await exportToSVG(container, { filename: "wm" });

      expect(warnings()).toEqual([]);
      expect(markup()).not.toContain("MARK");
    });

    test("known values in any case do not warn", async () => {
      updateConfig({
        watermark: {
          enabled: true,
          text: "MARK",
          style: "Both",
          position: "FOUR-SIDES",
          opacity: 0,
        },
      });

      await exportToSVG(container, { filename: "wm" });

      expect(warnings()).toEqual([]);
      expect(markup()).toContain("rotate(-30"); // the "both" centre mark
      expect(markup().match(/rotate\(-?90/g)).toHaveLength(2); // left and right edges
      expect(markup()).toContain('fill-opacity="0"');
    });
  });

  // The test diagram is 100 by 100 at the origin, and the export adds a
  // 20 unit margin around it
  describe("watermark.placement", () => {
    let warn, click, downloaded;
    beforeEach(() => {
      state.activeSourceElement = null;
      warn = jest.spyOn(console, "warn").mockImplementation(() => {});
      downloaded = "";
      click = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () {
        downloaded = this.href;
      });
    });
    afterEach(() => {
      warn.mockRestore();
      click.mockRestore();
      for (const key of Object.keys(container.dataset)) delete container.dataset[key];
      updateConfig({
        watermark: {
          enabled: false,
          text: "",
          style: "corner",
          position: "bottom-right",
          placement: "diagram",
          opacity: 0.2,
        },
      });
    });
    const exportWith = async (watermark) => {
      updateConfig({
        watermark: {
          enabled: true,
          text: "MARK",
          style: "corner",
          position: "bottom-right",
          placement: "diagram",
          opacity: 0.2,
          ...watermark,
        },
      });
      await exportToSVG(container, { filename: "wm" });
      return decodeURIComponent(downloaded.replace(/^data:image\/svg\+xml;charset=utf-8,/, ""));
    };
    const marks = (markup) =>
      [...new DOMParser().parseFromString(markup, "text/html").querySelectorAll("text")].map(
        (t) => ({
          x: Number(t.getAttribute("x")),
          y: Number(t.getAttribute("y")),
          anchor: t.getAttribute("text-anchor"),
          baseline: t.getAttribute("dominant-baseline"),
          transform: t.getAttribute("transform"),
        }),
      );
    const warnings = () =>
      warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes("atermark"));
    const inDiagram = (m) => m.x >= 0 && m.x <= 100 && m.y >= 0 && m.y <= 100;
    const inMargin = (m) =>
      m.x >= -20 &&
      m.x <= 120 &&
      m.y >= -20 &&
      m.y <= 120 &&
      !(m.x > 0 && m.x < 100 && m.y > 0 && m.y < 100);

    const styles = ["corner", "background", "both"];
    const positions = [
      "top-left",
      "top-right",
      "bottom-left",
      "bottom-right",
      "center",
      "four-sides",
    ];

    test('"diagram" gives the same file as no placement at all', async () => {
      for (const style of styles) {
        for (const position of positions) {
          const unset = await exportWith({ style, position, placement: undefined });
          const diagram = await exportWith({ style, position, placement: "diagram" });
          expect(diagram).toBe(unset);
        }
      }
      expect(warnings()).toEqual([]);
    });

    test('"diagram" draws corner and side marks inside the diagram', async () => {
      for (const position of [
        "top-left",
        "top-right",
        "bottom-left",
        "bottom-right",
        "four-sides",
      ]) {
        const found = marks(await exportWith({ position }));
        expect(found.length).toBeGreaterThan(0);
        for (const m of found) {
          expect(inDiagram(m)).toBe(true);
          expect(m.baseline).toBeNull();
        }
      }
    });

    test('"margin" centres four-sides marks in the margin on each side', async () => {
      const found = marks(await exportWith({ position: "four-sides", placement: "margin" }));
      expect(found).toEqual([
        { x: 50, y: -10, anchor: "middle", baseline: "middle", transform: null },
        { x: 50, y: 110, anchor: "middle", baseline: "middle", transform: null },
        { x: -10, y: 50, anchor: "middle", baseline: "middle", transform: "rotate(-90, -10, 50)" },
        { x: 110, y: 50, anchor: "middle", baseline: "middle", transform: "rotate(90, 110, 50)" },
      ]);
    });

    test.each([
      ["top-left", 0, -10, "start"],
      ["top-right", 100, -10, "end"],
      ["bottom-left", 0, 110, "start"],
      ["bottom-right", 100, 110, "end"],
    ])(
      '"margin" puts %s text in the margin, lined up with the diagram edge',
      async (position, x, y, anchor) => {
        const found = marks(await exportWith({ position, placement: "margin" }));
        expect(found).toEqual([{ x, y, anchor, baseline: "middle", transform: null }]);
        expect(inMargin(found[0])).toBe(true);
      },
    );

    test('"margin" keeps 2.5% of the long side and fits it inside the margin', async () => {
      const fontSize = (markup) => parseFloat(markup.match(/font-size="([\d.]+)px"/)[1]);
      for (const width of [100, 600, 2000]) {
        svg.setAttribute("viewBox", `0 0 ${width} 100`);
        svg.setAttribute("width", String(width));
        const markup = await exportWith({ position: "bottom-right", placement: "margin" });
        const pad = -Number(markup.match(/viewBox="(-?[\d.]+)/)[1]);
        expect(fontSize(markup)).toBeCloseTo(width * 0.025);
        expect(fontSize(markup)).toBeLessThanOrEqual(pad * 0.6);
        expect(marks(markup)[0]).toMatchObject({ x: width, y: 100 + pad / 2 });
      }
    });

    test("corner marks on a long or tall diagram stay in their corner and apart", async () => {
      const size = (markup) =>
        [...markup.matchAll(/font-size="([\d.]+)px"/g)].map((m) => parseFloat(m[1]));
      for (const [w, h] of [
        [4000, 200],
        [200, 3000],
      ]) {
        svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
        svg.setAttribute("width", String(w));
        svg.setAttribute("height", String(h));
        const short = Math.min(w, h);

        // One corner: the baseline and the text above it stay on the diagram
        for (const position of ["top-left", "bottom-right"]) {
          const markup = await exportWith({ position });
          const [f] = size(markup);
          const [m] = marks(markup);
          expect(f).toBeLessThanOrEqual(short / 3 + 1e-9);
          expect(m.y - f).toBeGreaterThanOrEqual(0);
          expect(m.y).toBeLessThanOrEqual(h);
        }

        // Four sides: the marks on opposite sides are a full text height apart
        const markup = await exportWith({ position: "four-sides" });
        const f = Math.max(...size(markup));
        const [top, bottom, left, right] = marks(markup);
        expect(f).toBeLessThanOrEqual(short / 5 + 1e-9);
        expect(bottom.y - f - top.y).toBeGreaterThanOrEqual(f - 1e-9);
        expect(right.x - f - left.x).toBeGreaterThanOrEqual(f - 1e-9);
      }
    });

    test("corner marks on a normal diagram keep 2.5% of the long side", async () => {
      svg.setAttribute("viewBox", "0 0 800 600");
      for (const position of ["top-left", "four-sides"]) {
        const markup = await exportWith({ position });
        expect(markup).toContain('font-size="20px"');
      }
    });

    test('"center" and "background" stay on the diagram with "margin"', async () => {
      for (const [style, position] of [
        ["corner", "center"],
        ["background", "bottom-right"],
        ["background", "four-sides"],
      ]) {
        const diagram = await exportWith({ style, position });
        const margin = await exportWith({ style, position, placement: "margin" });
        expect(margin).toBe(diagram);
        expect(marks(margin)).toEqual([
          { x: 50, y: 50, anchor: "middle", baseline: "middle", transform: "rotate(-30, 50, 50)" },
        ]);
      }
    });

    test('"both" keeps the centre mark on the diagram and moves the small marks', async () => {
      const found = marks(
        await exportWith({ style: "both", position: "four-sides", placement: "margin" }),
      );
      expect(found).toHaveLength(5);
      expect(found[0].transform).toBe("rotate(-30, 50, 50)");
      for (const m of found.slice(1)) expect(inMargin(m)).toBe(true);
    });

    test("a wide name shrinks to its measured width, not the 0.6 estimate", async () => {
      // Bold "W" is about 0.9 of the font size wide, well over the 0.6 average
      const measure = jest
        .spyOn(CanvasRenderingContext2D.prototype, "measureText")
        .mockImplementation(function (text) {
          return { width: parseFloat(this.font.match(/(\d+)px/)[1]) * 0.9 * text.length };
        });
      const text = "W".repeat(30);
      const markup = await exportWith({ text, position: "bottom-right" });
      measure.mockRestore();

      const size = parseFloat(markup.match(/font-size="([\d.]+)px"/)[1]);
      // The corner mark gets 35% of the 100 px wide diagram
      expect(size * 0.9 * text.length).toBeCloseTo(35, 5);
    });

    test("data-diagview-watermark-placement overrides the config", async () => {
      container.dataset.diagviewWatermarkPlacement = "margin";
      expect(marks(await exportWith({ placement: "diagram" }))[0]).toMatchObject({
        x: 100,
        y: 110,
      });

      container.dataset.diagviewWatermarkPlacement = "diagram";
      expect(inDiagram(marks(await exportWith({ placement: "margin" }))[0])).toBe(true);
      expect(warnings()).toEqual([]);
    });

    test("placement matches without regard to case or spaces", async () => {
      const found = marks(await exportWith({ placement: " MARGIN " }));
      expect(found[0]).toMatchObject({ x: 100, y: 110 });
      expect(warnings()).toEqual([]);
    });

    test("an unknown placement warns once and uses diagram", async () => {
      const found = marks(await exportWith({ position: "four-sides", placement: "outside" }));
      expect(warnings()).toEqual([
        'DiagView: Unknown watermark placement "outside", expected diagram, margin. Using diagram.',
      ]);
      for (const m of found) expect(inDiagram(m)).toBe(true);
    });

    test("an unknown placement from an attribute warns and uses diagram", async () => {
      container.dataset.diagviewWatermarkPlacement = "edge";
      const found = marks(await exportWith({ placement: "margin" }));
      expect(warnings()).toEqual([expect.stringContaining('placement "edge"')]);
      expect(warnings()[0]).toContain("Using diagram.");
      expect(inDiagram(found[0])).toBe(true);
    });
  });
});

// ---------------------------------------------------------------------------
// Export regressions (one describe per fix)
// ---------------------------------------------------------------------------
describe("Export keeps structural <g> transforms", () => {
  let container, svg;

  beforeEach(() => {
    container = document.createElement("div");
    svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 100 100");
    const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
    g.setAttribute("style", "transform: translate(40px, 0px)");
    const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    rect.setAttribute("width", "10");
    rect.setAttribute("height", "10");
    g.appendChild(rect);
    svg.appendChild(g);
    container.appendChild(svg);
    document.body.appendChild(container);
    updateConfig({ security: { mode: "strict" } });
  });

  afterEach(() => {
    container.remove();
    jest.clearAllMocks();
  });

  test("a <g style='transform: translate(...)'> survives into the exported SVG", async () => {
    let copiedText = "";
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: jest.fn((t) => ((copiedText = t), Promise.resolve())) },
      configurable: true,
    });
    Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });

    await copySVGCode(container);

    expect(copiedText).toContain("<svg");
    expect(copiedText).toMatch(/translate\(40px/);
  });
});

describe("Export keeps the author's text colours", () => {
  let container, modalClone, text;

  beforeEach(() => {
    container = document.createElement("div");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 100 100");
    container.appendChild(svg);
    document.body.appendChild(container);

    // The modal clone with one label recoloured for the canvas
    modalClone = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    modalClone.setAttribute("viewBox", "0 0 100 100");
    text = document.createElementNS("http://www.w3.org/2000/svg", "text");
    text.setAttribute("fill", "#333333");
    text.textContent = "Label";
    text.setAttribute("data-dv-text-orig", "");
    text.setAttribute("data-dv-text-prio", "");
    text.style.setProperty("fill", "rgb(250, 250, 250)", "important");
    modalClone.appendChild(text);
    document.body.appendChild(modalClone);

    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: jest.fn(() => Promise.resolve()) },
      configurable: true,
    });
    Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
    updateConfig({ security: { mode: "strict" } });
  });

  afterEach(() => {
    container.remove();
    modalClone.remove();
    jest.clearAllMocks();
  });

  test("copied SVG markup has the original colours, the modal keeps the readable ones", async () => {
    await copySVGCode(container, { modalClone });

    const copied = navigator.clipboard.writeText.mock.calls[0][0];
    expect(copied).toContain("Label");
    expect(copied).not.toContain("rgb(250, 250, 250)");
    expect(copied).not.toContain("data-dv-text");

    expect(text.style.getPropertyValue("fill")).toBe("rgb(250, 250, 250)");
    expect(text.style.getPropertyPriority("fill")).toBe("important");
    expect(text.getAttribute("data-dv-text-orig")).toBe("");
  });
});

describe("Export keeps each shape's fill opacity", () => {
  const SVG_NS = "http://www.w3.org/2000/svg";
  let container, pageStyle;

  // A node whose rect sits in a group with the given class
  const addNode = (svg, className) => {
    const group = document.createElementNS(SVG_NS, "g");
    group.setAttribute("class", `node ${className}`);
    const rect = document.createElementNS(SVG_NS, "rect");
    rect.setAttribute("width", "40");
    rect.setAttribute("height", "20");
    group.appendChild(rect);
    svg.appendChild(group);
  };

  const copiedRects = async () => {
    await copySVGCode(container);
    const copied = navigator.clipboard.writeText.mock.calls[0][0];
    const doc = new DOMParser().parseFromString(copied, "text/html");
    return Array.from(doc.querySelectorAll("rect"));
  };

  beforeEach(() => {
    container = document.createElement("div");
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 100 100");
    // The diagram's own rule fades a shape that has a fill in its style
    // attribute, which the export writes on every shape
    const own = document.createElementNS(SVG_NS, "style");
    own.textContent = '.node [style*="fill:"] { fill-opacity: 0.22; }';
    svg.appendChild(own);
    addNode(svg, "plain");
    addNode(svg, "faded");
    container.appendChild(svg);
    document.body.appendChild(container);

    // Page rules outside the SVG, which the exported file does not carry.
    // A browser reports fill-opacity 1 for a shape nothing fades, but jsdom
    // has no default values, so the solid shape sets its 1 here.
    pageStyle = document.createElement("style");
    pageStyle.textContent =
      ".node.plain rect { fill: rgb(15, 39, 70); fill-opacity: 1; }\n" +
      ".node.faded rect { fill: rgb(200, 0, 0); fill-opacity: 0.3; }";
    document.head.appendChild(pageStyle);

    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: jest.fn(() => Promise.resolve()) },
      configurable: true,
    });
    Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
    updateConfig({ security: { mode: "strict" } });
  });

  afterEach(() => {
    container.remove();
    pageStyle.remove();
    jest.clearAllMocks();
  });

  test("a solid shape stays solid when the diagram's CSS matches on the style attribute", async () => {
    const [plain] = await copiedRects();
    expect(plain.style.getPropertyValue("fill-opacity")).toBe("1");
  });

  test("a fill opacity set by page CSS outside the SVG is kept", async () => {
    const [, faded] = await copiedRects();
    expect(faded.style.getPropertyValue("fill")).toBe("rgb(200, 0, 0)");
    expect(faded.style.getPropertyValue("fill-opacity")).toBe("0.3");
  });
});

describe("Exports follow the Readable text colours", () => {
  const NS = "http://www.w3.org/2000/svg";
  let container, label, downloads, clickSpy, imageSrcs;

  const place = (el, x, y, w, h) => {
    el.getBoundingClientRect = () => ({
      left: x,
      top: y,
      width: w,
      height: h,
      right: x + w,
      bottom: y + h,
    });
  };
  const svgMarkup = () =>
    decodeURIComponent(downloads[0].href.replace(/^data:image\/svg\+xml;charset=utf-8,/, ""));
  const imageMarkup = () =>
    decodeURIComponent(imageSrcs[0].replace(/^data:image\/svg\+xml;charset=utf-8,/, ""));
  // The fill the exported label ends up with
  const labelFill = (markup) => markup.match(/<text[^>]*style="[^"]*fill: ([^;"]+)/)?.[1];

  beforeEach(() => {
    container = document.createElement("div");
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 100 100");
    // Dark text straight on the canvas, like a sequence message
    label = document.createElementNS(NS, "text");
    label.setAttribute("style", "fill: #333333");
    label.textContent = "Label";
    place(label, 10, 10, 60, 12);
    svg.appendChild(label);
    container.appendChild(svg);
    document.body.appendChild(container);
    updateConfig({ highResScale: 1, maxPixels: 16000000, security: { mode: "strict" } });

    downloads = [];
    clickSpy = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () {
      downloads.push({ name: this.download, href: this.href });
    });
    imageSrcs = [];
    global.URL.createObjectURL = jest.fn().mockReturnValue("blob:mock-url");
    global.URL.revokeObjectURL = jest.fn();
    global.Image = jest.fn(() => {
      const img = document.createElement("img");
      Object.defineProperty(img, "src", {
        set(val) {
          imageSrcs.push(val);
          setTimeout(() => this.onload && this.onload(), 5);
        },
      });
      return img;
    });
    HTMLCanvasElement.prototype.toBlob = function (cb, type) {
      cb(new Blob(["img"], { type: type || "image/png" }));
    };

    state.activeCanvasThemeMode = "dark";
    state.readableText = true;
    state.themeCache = null;
  });

  afterEach(() => {
    container.remove();
    clickSpy.mockRestore();
    state.activeCanvasThemeMode = "auto";
    state.readableText = false;
    state.themeCache = null;
    hideToast();
  });

  test("an SVG export on a dark canvas gets the light label, the page keeps its own", async () => {
    await exportToSVG(container, { filename: "d" });

    const fill = labelFill(svgMarkup());
    expect(fill).toMatch(/^rgb.*!important$/);
    // Light enough to read on the dark background
    expect(Math.min(...fill.match(/\d+/g).map(Number))).toBeGreaterThan(150);

    expect(label.getAttribute("style")).toBe("fill: #333333");
    expect(label.hasAttribute("data-dv-text-orig")).toBe(false);
  });

  test("a fullscreen export repaints from the author's colour and keeps the view as it is", async () => {
    // The modal clone, its label already recoloured for the viewer's canvas
    const modalClone = container.querySelector("svg").cloneNode(true);
    const shown = modalClone.querySelector("text");
    place(shown, 10, 10, 60, 12);
    shown.setAttribute("data-dv-text-orig", "#333333");
    shown.setAttribute("data-dv-text-prio", "");
    shown.style.setProperty("fill", "rgb(1, 2, 3)", "important");
    document.body.appendChild(modalClone);

    await exportToSVG(container, { filename: "d", modalClone });

    const markup = svgMarkup();
    expect(markup).not.toContain("data-dv-text");
    expect(markup).not.toContain("rgb(1, 2, 3)");
    expect(labelFill(markup)).toMatch(/^rgb.*!important$/);
    expect(shown.style.getPropertyValue("fill")).toBe("rgb(1, 2, 3)");
    modalClone.remove();
  });

  test("a PNG export draws the same light label", async () => {
    await exportDiagram(container, "png", { filename: "d" });

    expect(labelFill(imageMarkup())).toMatch(/^rgb.*!important$/);
  });

  test.each([
    ["transparent SVG", () => exportToSVG(container, { transparent: true })],
    ["png-transparent", () => exportDiagram(container, "png-transparent")],
  ])("a %s export keeps the author's colours", async (_name, run) => {
    await run();

    const markup = imageSrcs.length ? imageMarkup() : svgMarkup();
    expect(labelFill(markup)).toBe("#333333");
  });

  test("with Readable off the export keeps the author's colours", async () => {
    state.readableText = false;
    await exportToSVG(container, { filename: "d" });

    expect(labelFill(svgMarkup())).toBe("#333333");
  });
});

describe("Warning about labels that are hard to read in the file", () => {
  const NS = "http://www.w3.org/2000/svg";
  const WARNING = "some labels are hard to read on this background.";
  let container, svg, label, clickSpy;

  const place = (el, x, y, w, h) => {
    el.getBoundingClientRect = () => ({
      left: x,
      top: y,
      width: w,
      height: h,
      right: x + w,
      bottom: y + h,
    });
  };
  const warnings = async (run) => {
    const stop = recordToasts();
    await run();
    return stop().some((t) => t.includes(WARNING));
  };

  beforeEach(() => {
    container = document.createElement("div");
    svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 100 100");
    // Dark text straight on the canvas, like a sequence message
    label = document.createElementNS(NS, "text");
    label.setAttribute("style", "fill: #333333");
    label.textContent = "Label";
    place(label, 10, 10, 60, 12);
    svg.appendChild(label);
    container.appendChild(svg);
    document.body.appendChild(container);
    updateConfig({ highResScale: 1, maxPixels: 16000000, security: { mode: "strict" } });

    clickSpy = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    global.URL.createObjectURL = jest.fn().mockReturnValue("blob:mock-url");
    global.URL.revokeObjectURL = jest.fn();
    global.Image = jest.fn(() => {
      const img = document.createElement("img");
      Object.defineProperty(img, "src", {
        set() {
          setTimeout(() => this.onload && this.onload(), 5);
        },
      });
      return img;
    });
    HTMLCanvasElement.prototype.toBlob = function (cb, type) {
      cb(new Blob(["img"], { type: type || "image/png" }));
    };

    state.activeCanvasThemeMode = "dark";
    state.themeCache = null;
  });

  afterEach(() => {
    container.remove();
    clickSpy.mockRestore();
    state.activeCanvasThemeMode = "auto";
    state.readableText = false;
    state.themeCache = null;
    hideToast();
  });

  test("a PNG export on a dark canvas warns in one notice that also says it saved", async () => {
    const stop = recordToasts();
    await exportDiagram(container, "png");
    const seen = stop().filter((t) => !t.startsWith("Processing"));

    expect(seen).toEqual([
      "1.0x PNG saved, but some labels are hard to read on this background. Turn on Readable, or pick Light, and export again.",
    ]);
  });

  test.each([
    ["#6b7280", "#333333", "Turn on Readable, or pick Light, and export again."],
    ["#b3b3b3", "#999999", "Turn on Readable and export again."],
  ])(
    "a %s canvas warns too, and suggests Light only where it helps",
    async (canvas, fill, advice) => {
      state.activeCanvasThemeMode = "custom";
      state.customCanvasColor = canvas;
      label.setAttribute("style", `fill: ${fill}`);
      const stop = recordToasts();
      await exportToSVG(container);
      const seen = stop();
      state.customCanvasColor = null;

      expect(seen).toContain(
        `SVG saved, but some labels are hard to read on this background. ${advice}`,
      );
    },
  );

  test("warns once per viewer open, not on every export", async () => {
    const modalClone = svg.cloneNode(true);
    place(modalClone.querySelector("text"), 10, 10, 60, 12);
    document.body.appendChild(modalClone);

    expect(await warnings(() => exportDiagram(container, "svg", { modalClone }))).toBe(true);
    expect(await warnings(() => exportDiagram(container, "png", { modalClone }))).toBe(false);
    expect(await warnings(() => exportDiagram(container, "webp", { modalClone }))).toBe(false);

    // The next open has a new clone
    const nextOpen = svg.cloneNode(true);
    place(nextOpen.querySelector("text"), 10, 10, 60, 12);
    document.body.appendChild(nextOpen);
    expect(await warnings(() => exportDiagram(container, "png", { modalClone: nextOpen }))).toBe(
      true,
    );
    modalClone.remove();
    nextOpen.remove();
  });

  test.each([
    ["Readable is on", () => (state.readableText = true), () => exportToSVG(container)],
    ["the export is transparent", () => {}, () => exportDiagram(container, "png-transparent")],
    ["the export is silent", () => {}, () => exportDiagram(container, "svg", { silent: true })],
    ["a copy is silent", () => {}, () => exportDiagram(container, "copy", { silent: true })],
    ["copyToClipboard is silent", () => {}, () => copyToClipboard(container, { silent: true })],
    [
      "the canvas is light",
      () => (state.activeCanvasThemeMode = "light"),
      () => exportToSVG(container),
    ],
    [
      "the label sits in a light node",
      () => {
        const node = document.createElementNS(NS, "rect");
        node.setAttribute("style", "fill: #ececff");
        place(node, 0, 0, 100, 40);
        svg.insertBefore(node, label);
      },
      () => exportToSVG(container),
    ],
  ])("no warning when %s", async (_name, setup, run) => {
    setup();
    expect(await warnings(run)).toBe(false);
  });

  test.each([
    ["png", "1.0x PNG saved"],
    ["webp", "1.0x WebP saved"],
  ])("a %s that also leaves out linked images shows one notice", async (mode, saved) => {
    const image = document.createElementNS(NS, "image");
    image.setAttribute("href", "logo.png");
    svg.appendChild(image);
    const stop = recordToasts();
    await exportDiagram(container, mode);
    const seen = stop().filter((t) => !t.startsWith("Processing"));

    expect(seen).toEqual([
      `${saved}, but 1 linked image was left out and some labels are hard to read on this background. Turn on Readable, or pick Light, and export again.`,
    ]);
  });

  test("a silent export skips the label check, which only feeds the warning", async () => {
    const measure = jest.spyOn(label, "getBoundingClientRect");
    await exportDiagram(container, "png", { silent: true });
    await exportDiagram(container, "svg", { silent: true });
    expect(measure).not.toHaveBeenCalled();

    // Without silent, and with Readable on, the labels are checked
    await exportDiagram(container, "png");
    expect(measure).toHaveBeenCalled();
    measure.mockClear();
    state.readableText = true;
    await exportDiagram(container, "png", { silent: true });
    expect(measure).toHaveBeenCalled();
  });

  test("a copy without silent warns", async () => {
    const stop = recordToasts();
    await exportDiagram(container, "copy");
    const seen = stop().filter((t) => t.includes(WARNING));
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatch(
      /^(Copied to clipboard|PNG downloaded \(Clipboard unavailable\)), but some/,
    );
  });

  test("a silent copy skips the Processing toast", async () => {
    const stop = recordToasts();
    await copyToClipboard(container, { silent: true });
    expect(stop().some((t) => /Processing/.test(t))).toBe(false);
  });
});

describe("exportSearchHighlight", () => {
  let container, modalClone, match, other, css;

  beforeEach(() => {
    container = document.createElement("div");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 100 100");
    container.appendChild(svg);
    document.body.appendChild(container);

    // The modal clone during a search, one shape matched and one dimmed
    modalClone = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    modalClone.setAttribute("viewBox", "0 0 100 100");
    modalClone.setAttribute("class", "dv-searching");
    match = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    match.setAttribute("class", "dv-search-match");
    other = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    other.setAttribute("class", "node");
    modalClone.append(match, other);
    document.body.appendChild(modalClone);

    css = document.createElement("style");
    css.textContent =
      ".dv-searching rect:not(.dv-search-match) { opacity: 0.15; }" +
      ".dv-searching rect.dv-search-match { stroke: rgb(37, 99, 235); }";
    document.head.appendChild(css);

    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: jest.fn(() => Promise.resolve()) },
      configurable: true,
    });
    Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
    updateConfig({ security: { mode: "strict" } });
  });

  afterEach(() => {
    container.remove();
    modalClone.remove();
    css.remove();
    updateConfig({ exportSearchHighlight: true });
    jest.clearAllMocks();
  });

  test("is on by default and keeps the search look in the export", async () => {
    expect(state.config.exportSearchHighlight).toBe(true);
    await copySVGCode(container, { modalClone });

    const copied = navigator.clipboard.writeText.mock.calls[0][0];
    expect(copied).toContain("dv-search-match");
    expect(copied).toContain("opacity: 0.15");
    expect(copied).toContain("rgb(37, 99, 235)");
  });

  test("false leaves the search look out and keeps the on-screen search", async () => {
    updateConfig({ exportSearchHighlight: false });
    // The match Enter moved to
    match.classList.add("dv-search-current");
    await copySVGCode(container, { modalClone });

    const copied = navigator.clipboard.writeText.mock.calls[0][0];
    expect(copied).not.toContain("dv-search");
    expect(copied).not.toContain("0.15");
    expect(copied).not.toContain("rgb(37, 99, 235)");
    expect(copied).toContain('class="node"');

    expect(modalClone.getAttribute("class")).toBe("dv-searching");
    expect(match.getAttribute("class")).toBe("dv-search-match dv-search-current");
    expect(getComputedStyle(other).opacity).toBe("0.15");
  });
});

describe("Export embeds self-hosted fonts referenced by relative urls", () => {
  let container, styleEl, fetchMock;

  beforeEach(() => {
    container = document.createElement("div");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 100 100");
    svg.innerHTML = '<text style="font-family: DvTest">Label</text>';
    container.appendChild(svg);
    document.body.appendChild(container);

    styleEl = document.createElement("style");
    styleEl.textContent =
      "@font-face { font-family: DvTest; src: url(fonts/x.woff2) format('woff2'), " +
      "url('/fonts/y.woff') format('woff'), url(data:font/woff2;base64,QUJD) format('woff2'), " +
      "url(https://cdn.example.com/z.woff2) format('woff2'); }";
    document.head.appendChild(styleEl);

    // jsdom has neither document.fonts nor a global CSSFontFaceRule
    const rule = document.styleSheets[document.styleSheets.length - 1].cssRules[0];
    global.CSSFontFaceRule = Object.getPrototypeOf(rule).constructor;
    Object.defineProperty(document, "fonts", {
      value: { ready: Promise.resolve() },
      configurable: true,
    });

    fetchMock = jest.fn(async (url) => {
      // The first source fails, so export moves on to the second
      if (url.includes("x.woff2")) return { ok: false };
      // A WOFF2 file starts with "wOF2"
      return { ok: true, blob: async () => new Blob(["wOF2 font"], { type: "font/woff2" }) };
    });
    global.fetch = fetchMock;

    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: jest.fn(() => Promise.resolve()) },
      configurable: true,
    });
    Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
    updateConfig({ security: { mode: "strict" } });
  });

  afterEach(() => {
    container.remove();
    styleEl.remove();
    delete global.CSSFontFaceRule;
    delete global.fetch;
    delete document.fonts;
    jest.clearAllMocks();
  });

  test("relative and root-relative urls are resolved against the page and inlined", async () => {
    await copySVGCode(container);

    // Fetching stops at the first source that loads, so the data: URL and
    // the remote one after it are never fetched
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      "http://localhost/fonts/x.woff2",
      "http://localhost/fonts/y.woff",
    ]);

    const text = navigator.clipboard.writeText.mock.calls[0][0];
    expect(text).toContain("@font-face");
    expect(text).not.toContain("url(fonts/x.woff2)");
    expect(text).not.toContain("url('/fonts/y.woff')");
    expect(text).toMatch(/url\('data:font\/woff2;base64,[A-Za-z0-9+/=]+'\)/);
    // the pre-existing data: URL is kept untouched
    expect(text).toContain("data:font/woff2;base64,QUJD");
    // a failed fetch does not fail the export, and strict mode empties the
    // urls it did not embed so the file loads nothing from another server
    expect(text).not.toContain("cdn.example.com");
    expect(text.match(/url\(data:,\)/g)).toHaveLength(2);
  });
});

describe("Per-format export functions guard against elements without an <svg>", () => {
  const lastToastText = () =>
    document.getElementById("diagview-toast-container")?.lastChild?.textContent || "";

  afterEach(() => {
    hideToast();
    document.getElementById("diagview-toast-container")?.remove();
  });

  test.each([
    ["exportToSVG", exportToSVG],
    ["exportToPNG", exportToPNG],
    ["exportToJPEG", exportToJPEG],
    ["exportToWebP", exportToWebP],
    ["exportToPDF", exportToPDF],
    ["copyToClipboard", copyToClipboard],
  ])("%s resolves and shows a toast instead of throwing", async (_name, fn) => {
    const empty = document.createElement("div");
    document.body.appendChild(empty);
    await expect(fn(empty)).resolves.toBeUndefined();
    expect(lastToastText()).toContain("No diagram found");
    empty.remove();
  });
});

describe("copyToClipboard falls back to download when the clipboard write is denied", () => {
  let container;
  const toastTexts = () =>
    Array.from(document.querySelectorAll("#diagview-toast-container .diagview-toast")).map(
      (t) => t.textContent,
    );

  beforeEach(() => {
    container = document.createElement("div");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", "100");
    svg.setAttribute("height", "100");
    svg.setAttribute("viewBox", "0 0 100 100");
    container.appendChild(svg);
    document.body.appendChild(container);
    updateConfig({ highResScale: 1, maxPixels: 16000000, security: { mode: "strict" } });

    global.URL.createObjectURL = jest.fn().mockReturnValue("blob:mock-url");
    global.URL.revokeObjectURL = jest.fn();
    global.Image = jest.fn(() => {
      const img = document.createElement("img");
      Object.defineProperty(img, "src", {
        set(val) {
          this._src = val;
          setTimeout(() => this.onload && this.onload(), 5);
        },
        get() {
          return this._src;
        },
      });
      return img;
    });
    global.ClipboardItem = class {
      constructor(items) {
        this.items = items;
      }
    };
    HTMLCanvasElement.prototype.toBlob = function (cb, type) {
      cb(new Blob(["png"], { type: type || "image/png" }));
    };
    Object.defineProperty(navigator, "clipboard", {
      value: {
        write: jest.fn(() => Promise.reject(new DOMException("Denied", "NotAllowedError"))),
      },
      configurable: true,
    });
  });

  afterEach(() => {
    container.remove();
    hideToast();
    document.getElementById("diagview-toast-container")?.remove();
    delete global.ClipboardItem;
    jest.clearAllMocks();
  });

  test("NotAllowedError triggers the download path and a success toast", async () => {
    const clickSpy = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    await copyToClipboard(container, { filename: "denied" });

    expect(navigator.clipboard.write).toHaveBeenCalledTimes(1);
    expect(global.URL.createObjectURL).toHaveBeenCalled();
    expect(clickSpy).toHaveBeenCalled();
    const texts = toastTexts();
    expect(texts.some((t) => /downloaded/i.test(t))).toBe(true);
    expect(texts.some((t) => /Export Failed/i.test(t))).toBe(false);
    clickSpy.mockRestore();
  });
});

describe("Copy Image and Copy SVG start the clipboard write during the click", () => {
  let container, onExport, clickSpy;
  const toastTexts = () =>
    Array.from(document.querySelectorAll("#diagview-toast-container .diagview-toast")).map(
      (t) => t.textContent,
    );
  // ClipboardItem as Safari, Firefox and Chrome 98 and later have it
  class PromiseItem {
    constructor(items) {
      this.items = items;
    }
  }
  // ClipboardItem as Chrome before 98 has it, a Blob only
  class BlobOnlyItem {
    constructor(items) {
      for (const v of Object.values(items)) {
        if (!(v instanceof Blob)) throw new TypeError("Failed to convert value to 'Blob'.");
      }
      this.items = items;
    }
  }
  // A clipboard that waits for each file, like the browsers do
  const clipboard = (result = () => undefined, extra = {}) => {
    const written = [];
    const write = jest.fn(async ([item]) => {
      const blob = await Object.values(item.items)[0];
      written.push(blob);
      return result(write.mock.calls.length);
    });
    Object.defineProperty(navigator, "clipboard", {
      value: { write, ...extra },
      configurable: true,
    });
    return written;
  };
  const readText = (blob) =>
    new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsText(blob);
    });

  beforeEach(() => {
    container = document.createElement("div");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 100 100");
    svg.appendChild(document.createElementNS("http://www.w3.org/2000/svg", "rect"));
    container.appendChild(svg);
    document.body.appendChild(container);
    onExport = jest.fn();
    updateConfig({ highResScale: 1, maxPixels: 16000000, onExport });
    global.URL.createObjectURL = jest.fn().mockReturnValue("blob:mock-url");
    global.URL.revokeObjectURL = jest.fn();
    global.Image = jest.fn(() => {
      const img = document.createElement("img");
      Object.defineProperty(img, "src", {
        set(val) {
          this._src = val;
          setTimeout(() => this.onload?.(), 5);
        },
        get() {
          return this._src;
        },
      });
      return img;
    });
    HTMLCanvasElement.prototype.toBlob = function (cb, type) {
      cb(new Blob(["png"], { type: type || "image/png" }));
    };
    global.ClipboardItem = PromiseItem;
    clickSpy = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    jest.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    container.remove();
    hideToast();
    document.getElementById("diagview-toast-container")?.remove();
    updateConfig({ onExport: null, performance: { criticalFileLimit: 50000000 } });
    delete global.ClipboardItem;
    delete navigator.clipboard;
    jest.restoreAllMocks();
  });

  test("exportDiagram calls clipboard.write before it returns, with a promise of the PNG", async () => {
    const written = clipboard();
    const done = exportDiagram(container, "copy", { filename: "ok" });
    expect(navigator.clipboard.write).toHaveBeenCalledTimes(1);
    const [[item]] = navigator.clipboard.write.mock.calls[0];
    expect(item).toBeInstanceOf(PromiseItem);
    expect(item.items["image/png"]).toBeInstanceOf(Promise);

    expect(await done).toBe(true);
    expect(written).toHaveLength(1);
    expect(written[0].type).toBe("image/png");
    expect(navigator.clipboard.write).toHaveBeenCalledTimes(1);
    expect(clickSpy).not.toHaveBeenCalled();
    expect(toastTexts()).toContain("Copied to clipboard!");
    expect(onExport).toHaveBeenCalledWith("copy", "ok");
  });

  test("copyToClipboard calls clipboard.write before it returns", async () => {
    clipboard();
    const done = copyToClipboard(container);
    expect(navigator.clipboard.write).toHaveBeenCalledTimes(1);
    await done;
    expect(toastTexts()).toContain("Copied to clipboard!");
  });

  test("a ClipboardItem that takes only a Blob gets the finished PNG", async () => {
    global.ClipboardItem = BlobOnlyItem;
    const written = clipboard();
    const done = exportDiagram(container, "copy");
    expect(navigator.clipboard.write).not.toHaveBeenCalled();
    expect(await done).toBe(true);
    expect(navigator.clipboard.write).toHaveBeenCalledTimes(1);
    expect(written[0]).toBeInstanceOf(Blob);
    expect(clickSpy).not.toHaveBeenCalled();
    expect(toastTexts()).toContain("Copied to clipboard!");
  });

  test("a denied write downloads the PNG and does not write again", async () => {
    clipboard(() => {
      throw new DOMException("Denied", "NotAllowedError");
    });
    expect(await exportDiagram(container, "copy", { filename: "denied" })).toBe(true);
    expect(navigator.clipboard.write).toHaveBeenCalledTimes(1);
    expect(clickSpy.mock.contexts[0].download).toBe("denied.png");
    expect(toastTexts()).toContain("PNG downloaded (Clipboard unavailable)");
    expect(onExport).toHaveBeenCalledWith("copy", "denied");
  });

  test("a write that fails another way tries once more with the finished PNG", async () => {
    const written = clipboard((n) => {
      if (n === 1) throw new TypeError("Promise values are not supported");
    });
    expect(await exportDiagram(container, "copy")).toBe(true);
    expect(navigator.clipboard.write).toHaveBeenCalledTimes(2);
    expect(navigator.clipboard.write.mock.calls[1][0][0].items["image/png"]).toBeInstanceOf(Blob);
    expect(written).toHaveLength(2);
    expect(clickSpy).not.toHaveBeenCalled();
    expect(toastTexts()).toContain("Copied to clipboard!");
  });

  test("without ClipboardItem the PNG downloads and nothing throws", async () => {
    delete global.ClipboardItem;
    clipboard();
    expect(await exportDiagram(container, "copy", { filename: "plain" })).toBe(true);
    expect(navigator.clipboard.write).not.toHaveBeenCalled();
    expect(clickSpy.mock.contexts[0].download).toBe("plain.png");
    expect(toastTexts()).toContain("PNG downloaded (Clipboard unavailable)");
    expect(toastTexts().some((t) => t.includes("Export Failed"))).toBe(false);
  });

  test("an export the size limit blocks rejects the waiting write", async () => {
    updateConfig({ performance: { criticalFileLimit: 10 } });
    const settled = [];
    const write = jest.fn(([item]) =>
      item.items["image/png"].then(
        () => settled.push("resolved"),
        () => settled.push("rejected"),
      ),
    );
    Object.defineProperty(navigator, "clipboard", { value: { write }, configurable: true });
    expect(await exportDiagram(container, "copy")).toBe(false);
    await Promise.resolve();
    expect(settled).toEqual(["rejected"]);
    expect(toastTexts().some((t) => t.includes("Diagram blocked"))).toBe(true);
    expect(onExport).not.toHaveBeenCalled();
  });
  test("Copy SVG calls clipboard.write before it returns, with a promise of the markup", async () => {
    const written = clipboard();
    const writeText = jest.fn();
    navigator.clipboard.writeText = writeText;
    const done = exportDiagram(container, "copy-svg", { filename: "ok" });
    expect(navigator.clipboard.write).toHaveBeenCalledTimes(1);
    const [[item]] = navigator.clipboard.write.mock.calls[0];
    expect(item).toBeInstanceOf(PromiseItem);
    expect(Object.keys(item.items)).toEqual(["text/plain"]);
    expect(item.items["text/plain"]).toBeInstanceOf(Promise);

    expect(await done).toBe(true);
    expect(written).toHaveLength(1);
    expect(written[0].type).toBe("text/plain");
    expect(await readText(written[0])).toMatch(/^<svg[^>]*>.*<rect/s);
    expect(writeText).not.toHaveBeenCalled();
    expect(clickSpy).not.toHaveBeenCalled();
    expect(toastTexts()).toContain("SVG Code copied to clipboard!");
    expect(onExport).toHaveBeenCalledWith("copy-svg", "ok");
  });

  test("copySVGCode calls clipboard.write before it returns", async () => {
    clipboard();
    const done = copySVGCode(container);
    expect(navigator.clipboard.write).toHaveBeenCalledTimes(1);
    await done;
    expect(toastTexts()).toContain("SVG Code copied to clipboard!");
  });

  test("a denied Copy SVG write downloads the .svg file and does not write again", async () => {
    clipboard(() => {
      throw new DOMException("Denied", "NotAllowedError");
    });
    expect(await exportDiagram(container, "copy-svg", { filename: "denied" })).toBe(true);
    expect(navigator.clipboard.write).toHaveBeenCalledTimes(1);
    expect(clickSpy.mock.contexts[0].download).toBe("denied.svg");
    expect(toastTexts()).toContain("SVG downloaded (Clipboard unavailable)");
  });

  test("a ClipboardItem that takes only a Blob gets the finished markup", async () => {
    global.ClipboardItem = BlobOnlyItem;
    const written = clipboard();
    expect(await exportDiagram(container, "copy-svg")).toBe(true);
    expect(navigator.clipboard.write).toHaveBeenCalledTimes(1);
    expect(written[0].type).toBe("text/plain");
    expect(toastTexts()).toContain("SVG Code copied to clipboard!");
  });

  test("Copy SVG without ClipboardItem copies with writeText as before", async () => {
    delete global.ClipboardItem;
    const writeText = jest.fn(() => Promise.resolve());
    clipboard(undefined, { writeText });
    expect(await exportDiagram(container, "copy-svg")).toBe(true);
    expect(navigator.clipboard.write).not.toHaveBeenCalled();
    expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/^<svg/));
    expect(toastTexts()).toContain("SVG Code copied to clipboard!");
  });

  test("a Copy SVG the size limit blocks rejects the waiting write", async () => {
    updateConfig({ performance: { criticalFileLimit: 10 } });
    const settled = [];
    const write = jest.fn(([item]) =>
      item.items["text/plain"].then(
        () => settled.push("resolved"),
        () => settled.push("rejected"),
      ),
    );
    Object.defineProperty(navigator, "clipboard", { value: { write }, configurable: true });
    expect(await exportDiagram(container, "copy-svg")).toBe(false);
    await Promise.resolve();
    expect(settled).toEqual(["rejected"]);
    expect(toastTexts().some((t) => t.includes("Diagram blocked"))).toBe(true);
  });
});

describe("exportDiagram honours the filename and silent options", () => {
  let container;
  const toastTexts = () =>
    Array.from(document.querySelectorAll("#diagview-toast-container .diagview-toast")).map(
      (t) => t.textContent,
    );

  beforeEach(() => {
    container = document.createElement("div");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", "100");
    svg.setAttribute("height", "100");
    svg.setAttribute("viewBox", "0 0 100 100");
    container.appendChild(svg);
    document.body.appendChild(container);
    updateConfig({ highResScale: 1, maxPixels: 16000000, security: { mode: "strict" } });

    global.URL.createObjectURL = jest.fn().mockReturnValue("blob:mock-url");
    global.URL.revokeObjectURL = jest.fn();
    global.Image = jest.fn(() => {
      const img = document.createElement("img");
      Object.defineProperty(img, "src", {
        set(val) {
          this._src = val;
          setTimeout(() => this.onload && this.onload(), 5);
        },
        get() {
          return this._src;
        },
      });
      return img;
    });
    HTMLCanvasElement.prototype.toBlob = function (cb, type) {
      cb(new Blob(["img"], { type: type || "image/png" }));
    };
  });

  afterEach(() => {
    container.remove();
    hideToast();
    document.getElementById("diagview-toast-container")?.remove();
    updateConfig({ onExport: null });
    jest.clearAllMocks();
  });

  const captureDownloads = () => {
    const names = [];
    const spy = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () {
      names.push(this.download);
    });
    return { names, restore: () => spy.mockRestore() };
  };

  test("a custom filename is used for the download", async () => {
    const dl = captureDownloads();
    await exportDiagram(container, "png", { filename: "arch" });
    dl.restore();
    expect(dl.names).toEqual(["arch.png"]);
  });

  test.each(["svg", "png"])(
    "a %s export of a nested diagram uses the outer title",
    async (mode) => {
      // A .mermaid inside a titled .diagram. The outer one has the toolbar.
      container.className = "diagram";
      container.dataset.title = "Outer title";
      container.dataset.diagviewIndex = "0";
      container.dataset.diagviewInit = "1";
      const inner = document.createElement("div");
      inner.className = "mermaid";
      inner.dataset.diagviewIndex = "1";
      inner.appendChild(container.querySelector("svg"));
      container.appendChild(inner);
      const dl = captureDownloads();
      await exportDiagram(container, mode, { silent: true });
      dl.restore();
      expect(dl.names).toEqual([expect.stringMatching(/^outer_title_\d{4}-\d{2}-\d{2}_\d{6}\./)]);
    },
  );

  test("without a filename the generated name is kept", async () => {
    const dl = captureDownloads();
    await exportDiagram(container, "webp");
    dl.restore();
    expect(dl.names).toHaveLength(1);
    expect(dl.names[0]).toMatch(/\.webp$/);
    expect(dl.names[0]).not.toBe("undefined.webp");
  });

  test("the legacy (element, mode, modalClone) signature still exports", async () => {
    const dl = captureDownloads();
    await exportDiagram(container, "png", container.querySelector("svg").cloneNode(true));
    dl.restore();
    expect(dl.names).toHaveLength(1);
    expect(dl.names[0]).toMatch(/\.png$/);
  });

  test.each([
    ["null", null],
    ["undefined", undefined],
  ])("%s options export a PNG with the generated name", async (_label, value) => {
    const dl = captureDownloads();
    await expect(exportDiagram(container, "png", value)).resolves.not.toThrow();
    dl.restore();
    expect(dl.names).toHaveLength(1);
    expect(dl.names[0]).toMatch(/\.png$/);
    expect(dl.names[0]).not.toBe("undefined.png");
    expect(toastTexts().some((t) => /saved/.test(t))).toBe(true);
  });

  test.each(["png", "webp"])("silent skips the Processing toast for %s", async (mode) => {
    const dl = captureDownloads();
    const shown = recordToasts();
    await exportDiagram(container, mode, { filename: "quiet", silent: true });
    dl.restore();
    const texts = shown();
    expect(texts.some((t) => /Processing/.test(t))).toBe(false);
    expect(texts.some((t) => /saved/.test(t))).toBe(true);
  });

  test.each(["png", "webp"])("without silent the Processing toast shows for %s", async (mode) => {
    const dl = captureDownloads();
    const shown = recordToasts();
    await exportDiagram(container, mode, { filename: "loud" });
    dl.restore();
    expect(shown().some((t) => /Processing/.test(t))).toBe(true);
    // The result replaces the progress notice
    expect(toastTexts()).toEqual([expect.stringMatching(/saved/)]);
  });

  test("onExport receives the filename that was used", async () => {
    const onExport = jest.fn();
    updateConfig({ onExport });
    const dl = captureDownloads();
    await exportDiagram(container, "png", { filename: "arch" });
    await exportDiagram(container, "png");
    dl.restore();
    expect(onExport).toHaveBeenNthCalledWith(1, "png", "arch");
    expect(onExport).toHaveBeenNthCalledWith(2, "png", dl.names[1].replace(/\.png$/, ""));
  });
});

describe("Export over performance.criticalFileLimit", () => {
  let container, errorSpy, clickSpy;
  const toastTexts = () =>
    Array.from(document.querySelectorAll("#diagview-toast-container .diagview-toast")).map(
      (t) => t.textContent,
    );

  beforeEach(() => {
    container = document.createElement("div");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 100 100");
    svg.appendChild(document.createElementNS("http://www.w3.org/2000/svg", "rect"));
    container.appendChild(svg);
    document.body.appendChild(container);
    updateConfig({ performance: { criticalFileLimit: 10 } });
    errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    clickSpy = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    window.jspdf = { jsPDF: jest.fn() };
  });

  afterEach(() => {
    container.remove();
    hideToast();
    document.getElementById("diagview-toast-container")?.remove();
    updateConfig({ performance: { criticalFileLimit: 50000000 } });
    errorSpy.mockRestore();
    clickSpy.mockRestore();
    delete window.jspdf;
  });

  test.each(["svg", "copy-svg", "png", "jpeg", "webp", "copy", "pdf"])(
    "%s shows only the Diagram blocked notice",
    async (mode) => {
      await expect(exportDiagram(container, mode)).resolves.toBe(false);
      const texts = toastTexts();
      expect(texts.filter((t) => t.includes("Diagram blocked"))).toHaveLength(1);
      expect(texts.some((t) => /Failed|intermediate value/.test(t))).toBe(false);
      expect(clickSpy).not.toHaveBeenCalled();
    },
  );

  test("a PDF failure that is not the size limit still shows its notice", async () => {
    // Under the limit the mock jsPDF has no addImage, so the PDF step throws
    updateConfig({ performance: { criticalFileLimit: 50000000 } });
    await exportToPDF(container, {});
    expect(toastTexts().some((t) => /PDF Failed/.test(t))).toBe(true);
  });
});

describe("onExport fires and exportDiagram resolves to true only after a successful export", () => {
  let container, onExport, clickSpy, errorSpy;
  const toastTexts = () =>
    Array.from(document.querySelectorAll("#diagview-toast-container .diagview-toast")).map(
      (t) => t.textContent,
    );
  const mockImage = (fail) => {
    global.Image = jest.fn(() => {
      const img = document.createElement("img");
      Object.defineProperty(img, "src", {
        set(val) {
          this._src = val;
          setTimeout(() => (fail ? this.onerror?.() : this.onload?.()), 5);
        },
        get() {
          return this._src;
        },
      });
      return img;
    });
  };

  beforeEach(() => {
    container = document.createElement("div");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 100 100");
    svg.appendChild(document.createElementNS("http://www.w3.org/2000/svg", "rect"));
    container.appendChild(svg);
    document.body.appendChild(container);
    onExport = jest.fn();
    updateConfig({ highResScale: 1, maxPixels: 16000000, onExport });
    global.URL.createObjectURL = jest.fn().mockReturnValue("blob:mock-url");
    global.URL.revokeObjectURL = jest.fn();
    mockImage(false);
    HTMLCanvasElement.prototype.toBlob = function (cb, type) {
      cb(new Blob(["img"], { type: type || "image/png" }));
    };
    global.ClipboardItem = class {
      constructor(items) {
        this.items = items;
      }
    };
    clickSpy = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    container.remove();
    hideToast();
    document.getElementById("diagview-toast-container")?.remove();
    updateConfig({ onExport: null, performance: { criticalFileLimit: 50000000 } });
    clickSpy.mockRestore();
    errorSpy.mockRestore();
    delete global.ClipboardItem;
    delete navigator.clipboard;
    delete window.jspdf;
    jest.restoreAllMocks();
  });

  test.each(["png", "jpeg", "webp", "svg"])("a %s download fires it once", async (mode) => {
    expect(await exportDiagram(container, mode, { filename: "ok" })).toBe(true);
    expect(onExport).toHaveBeenCalledTimes(1);
    expect(onExport).toHaveBeenCalledWith(mode, "ok");
  });

  test.each([
    ["jpeg", { transparent: true }, "png"],
    ["png-transparent", {}, "png"],
    ["webp-transparent", {}, "webp"],
    ["download", {}, "png"],
    ["gif", {}, "png"],
  ])("%s reports the format of the file it made", async (mode, extra, format) => {
    expect(await exportDiagram(container, mode, { filename: "ok", silent: true, ...extra })).toBe(
      true,
    );
    expect(clickSpy.mock.contexts[0].download).toBe(`ok.${format}`);
    expect(onExport).toHaveBeenCalledWith(format, "ok");
  });

  test.each([
    ["webp", "1.0x PNG"],
    ["webp-transparent", "1.0x Transparent PNG"],
  ])("a %s the browser makes as PNG is saved and reported as png", async (mode, made) => {
    // Safari's canvas cannot make WebP and hands back a PNG
    HTMLCanvasElement.prototype.toBlob = function (cb) {
      cb(new Blob(["img"], { type: "image/png" }));
    };
    expect(await exportDiagram(container, mode, { filename: "ok" })).toBe(true);
    expect(clickSpy.mock.contexts[0].download).toBe("ok.png");
    expect(onExport).toHaveBeenCalledWith("png", "ok");
    const notice = document.querySelector(".diagview-toast");
    expect(notice.textContent).toBe(`This browser cannot make WebP, so it saved a ${made}`);
    expect(notice.classList.contains("diagview-toast-warning")).toBe(true);
  });

  test("exportToWebP names the file .png when the browser makes a PNG", async () => {
    HTMLCanvasElement.prototype.toBlob = function (cb) {
      cb(new Blob(["img"], { type: "image/png" }));
    };
    await exportToWebP(container, { filename: "ok" });
    expect(clickSpy.mock.contexts[0].download).toBe("ok.png");
  });

  test("a second image export of a diagram does nothing while the first draws", async () => {
    const first = exportDiagram(container, "download", { filename: "ok" });
    expect(await exportDiagram(container, "copy", { filename: "ok" })).toBe(false);
    // An SVG export draws nothing, so it still runs
    expect(await exportDiagram(container, "svg", { filename: "ok" })).toBe(true);
    expect(await first).toBe(true);
    expect(global.Image).toHaveBeenCalledTimes(1);
    expect(onExport.mock.calls).toEqual([
      ["svg", "ok"],
      ["png", "ok"],
    ]);

    // Once the first has finished, the next one runs
    expect(await exportDiagram(container, "download", { filename: "ok" })).toBe(true);
    expect(global.Image).toHaveBeenCalledTimes(2);
  });

  test("Copy Image that downloads the PNG instead still fires it", async () => {
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    expect(await exportDiagram(container, "copy", { filename: "ok" })).toBe(true);
    expect(toastTexts().some((t) => t.includes("Clipboard unavailable"))).toBe(true);
    expect(onExport).toHaveBeenCalledWith("copy", "ok");
  });

  test.each(["svg", "copy-svg", "png", "copy", "pdf"])(
    "%s blocked by the size limit does not fire it",
    async (mode) => {
      updateConfig({ performance: { criticalFileLimit: 10 } });
      window.jspdf = { jsPDF: jest.fn() };
      expect(await exportDiagram(container, mode)).toBe(false);
      expect(toastTexts().some((t) => t.includes("Diagram blocked"))).toBe(true);
      expect(onExport).not.toHaveBeenCalled();
    },
  );

  test.each([
    ["svg", "SVG Failed"],
    ["copy-svg", "Copy SVG Failed"],
    ["png", "Export Failed"],
  ])("%s that fails while preparing the SVG does not fire it", async (mode, notice) => {
    const ready = Promise.reject(new Error("fonts broke"));
    ready.catch(() => {});
    Object.defineProperty(document, "fonts", { value: { ready }, configurable: true });
    const result = await exportDiagram(container, mode);
    delete document.fonts;
    expect(result).toBe(false);
    expect(toastTexts().some((t) => t.includes(notice))).toBe(true);
    expect(onExport).not.toHaveBeenCalled();
  });

  test.each([
    ["svg", "SVG Failed"],
    ["copy-svg", "Copy SVG Failed"],
    ["png", "Export Failed"],
  ])("%s fails with a notice when the SVG cannot be serialized", async (mode, notice) => {
    const Original = global.XMLSerializer;
    global.XMLSerializer = class {
      serializeToString() {
        throw new Error("serialize broke");
      }
    };
    try {
      expect(await exportDiagram(container, mode, { silent: true })).toBe(false);
    } finally {
      global.XMLSerializer = Original;
    }
    expect(toastTexts().some((t) => t.includes(notice) && t.includes("serialize broke"))).toBe(
      true,
    );
    expect(onExport).not.toHaveBeenCalled();
  });

  test("an image that fails to load does not fire it", async () => {
    mockImage(true);
    expect(await exportDiagram(container, "png")).toBe(false);
    expect(toastTexts().some((t) => t.includes("Export Failed"))).toBe(true);
    expect(onExport).not.toHaveBeenCalled();
  });

  test("a tainted canvas does not fire it", async () => {
    HTMLCanvasElement.prototype.toBlob = () => {
      throw new DOMException("Tainted canvases may not be exported", "SecurityError");
    };
    expect(await exportDiagram(container, "png")).toBe(false);
    expect(toastTexts().some((t) => t.includes("Export Failed"))).toBe(true);
    expect(onExport).not.toHaveBeenCalled();
  });

  test("a PDF that falls back to PNG because jsPDF did not load does not fire it", async () => {
    // The page's tag for the URL has loaded without jsPDF, so DiagView adds
    // its own, and that one fails too
    const url = "https://example.test/jspdf-missing.js";
    updateConfig({ pdfLibraryUrl: url, pdfLibraryIntegrity: null });
    const original = performance.getEntriesByName;
    performance.getEntriesByName = () => [{ name: url }];
    const script = document.createElement("script");
    script.src = url;
    document.head.appendChild(script);
    const pending = exportDiagram(container, "pdf");
    let own;
    while (!(own = [...document.scripts].find((s) => s.src === url && s !== script))) {
      await new Promise((r) => setTimeout(r, 0));
    }
    own.dispatchEvent(new Event("error"));
    const result = await pending;
    script.remove();
    performance.getEntriesByName = original;
    expect(result).toBe(false);
    expect(toastTexts().some((t) => t.includes("PDF engine unavailable"))).toBe(true);
    expect(onExport).not.toHaveBeenCalled();
  });

  test("a PDF whose jsPDF download stalls falls back to PNG after the time limit", async () => {
    // jsdom never fetches the script, so only the time limit ends the wait
    updateConfig({ pdfLibraryUrl: "https://example.test/jspdf-stalled.js" });
    const realTimeout = window.setTimeout;
    const spy = jest
      .spyOn(window, "setTimeout")
      .mockImplementation((fn, ms, ...args) => realTimeout(fn, ms === 15000 ? 0 : ms, ...args));
    let delays;
    try {
      expect(await exportDiagram(container, "pdf")).toBe(false);
    } finally {
      delays = spy.mock.calls.map((call) => call[1]);
      spy.mockRestore();
      document.querySelector('script[src="https://example.test/jspdf-stalled.js"]')?.remove();
    }
    expect(delays).toContain(15000);
    expect(toastTexts().some((t) => t.includes("PDF engine unavailable"))).toBe(true);
    expect(onExport).not.toHaveBeenCalled();
  });

  test("a clipboard write that fails does not fire it", async () => {
    Object.defineProperty(navigator, "clipboard", {
      value: { write: jest.fn(() => Promise.reject(new DOMException("Bad", "DataError"))) },
      configurable: true,
    });
    expect(await exportDiagram(container, "copy")).toBe(false);
    expect(toastTexts().some((t) => t.includes("Export Failed"))).toBe(true);
    expect(onExport).not.toHaveBeenCalled();
  });

  test("an element with no diagram resolves to false", async () => {
    expect(await exportDiagram(document.createElement("div"), "png")).toBe(false);
    expect(toastTexts().some((t) => t.includes("No diagram found"))).toBe(true);
    expect(onExport).not.toHaveBeenCalled();
  });
});

describe("Copy SVG falls back to a download when the clipboard is unavailable", () => {
  let container, onExport, downloads, clickSpy;
  const toastTexts = () =>
    Array.from(document.querySelectorAll("#diagview-toast-container .diagview-toast")).map(
      (t) => t.textContent,
    );
  const setClipboard = (value, secure = true) => {
    Object.defineProperty(navigator, "clipboard", { value, configurable: true });
    Object.defineProperty(window, "isSecureContext", { value: secure, configurable: true });
  };

  beforeEach(() => {
    container = document.createElement("div");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 100 100");
    container.appendChild(svg);
    document.body.appendChild(container);
    onExport = jest.fn();
    updateConfig({ onExport });
    downloads = [];
    clickSpy = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () {
      downloads.push({ name: this.download, href: this.href });
    });
  });

  afterEach(() => {
    container.remove();
    hideToast();
    document.getElementById("diagview-toast-container")?.remove();
    updateConfig({ onExport: null });
    clickSpy.mockRestore();
    delete navigator.clipboard;
    delete document.execCommand;
  });

  const expectSvgDownload = () => {
    expect(downloads).toHaveLength(1);
    expect(downloads[0].name).toBe("arch.svg");
    expect(decodeURIComponent(downloads[0].href)).toContain("<svg");
    expect(toastTexts().some((t) => t.includes("SVG downloaded (Clipboard unavailable)"))).toBe(
      true,
    );
    expect(toastTexts().some((t) => t.includes("Failed"))).toBe(false);
    expect(onExport).toHaveBeenCalledWith("copy-svg", "arch");
  };

  test("a denied clipboard write downloads the .svg", async () => {
    const writeText = jest.fn(() => Promise.reject(new DOMException("No", "NotAllowedError")));
    setClipboard({ writeText });
    await exportDiagram(container, "copy-svg", { filename: "arch" });
    expect(writeText).toHaveBeenCalledTimes(1);
    expectSvgDownload();
  });

  test("a page without the Clipboard API downloads the .svg when copying is refused", async () => {
    setClipboard(undefined, false);
    document.execCommand = jest.fn(() => false);
    await exportDiagram(container, "copy-svg", { filename: "arch" });
    expect(document.execCommand).toHaveBeenCalledWith("copy");
    expectSvgDownload();
  });

  test("execCommand copy that works does not download", async () => {
    setClipboard(undefined, false);
    document.execCommand = jest.fn(() => true);
    await exportDiagram(container, "copy-svg", { filename: "arch" });
    expect(downloads).toHaveLength(0);
    expect(toastTexts()).toContain("SVG Code copied to clipboard!");
    expect(onExport).toHaveBeenCalledWith("copy-svg", "arch");
  });

  test("copySVGCode names the fallback download from the diagram without a filename", async () => {
    setClipboard(undefined, false);
    await copySVGCode(container);
    expect(downloads).toHaveLength(1);
    expect(downloads[0].name).toMatch(/^diagram_export_.*\.svg$/);
  });

  test("any other clipboard error still shows Copy SVG Failed", async () => {
    setClipboard({ writeText: jest.fn(() => Promise.reject(new TypeError("broken"))) });
    await exportDiagram(container, "copy-svg", { filename: "arch" });
    expect(downloads).toHaveLength(0);
    expect(toastTexts().some((t) => t.includes("Copy SVG Failed"))).toBe(true);
    expect(onExport).not.toHaveBeenCalled();
  });
});

describe("generateFilename", () => {
  const name = (html) => {
    document.body.innerHTML = html;
    return generateFilename(document.querySelector("svg")).replace(/_\d{4}-\d{2}-\d{2}_\d{6}$/, "");
  };
  const NS = 'xmlns="http://www.w3.org/2000/svg"';

  test("data-title wins over the SVG's own title", () => {
    expect(
      name(`<div data-diagview-index="0" data-title="Checkout sequence">
        <svg ${NS}><title>Order pipeline</title></svg></div>`),
    ).toBe("checkout_sequence");
  });

  test("a shape's tooltip title does not name the file", () => {
    // PlantUML and Graphviz put a <title> on every shape
    expect(
      name(`<div data-diagview-index="0"><svg ${NS}><g><title>Bob</title></g></svg></div>`),
    ).toBe("diagram_export");
    expect(
      name(`<div data-diagview-index="0" data-title="Checkout sequence">
        <svg ${NS}><g><title>Bob</title></g></svg></div>`),
    ).toBe("checkout_sequence");
  });

  test("the SVG's own title names the file when there is no data-title", () => {
    expect(
      name(`<div data-diagview-index="0"><svg ${NS}><title>Order pipeline</title></svg></div>`),
    ).toBe("order_pipeline");
  });

  test("a Mermaid chart title names the file", () => {
    expect(
      name(
        `<div data-diagview-index="0"><svg ${NS}><text class="flowchartTitleText">Order flow</text></svg></div>`,
      ),
    ).toBe("order_flow");
  });

  test("a long title keeps its first 50 characters", () => {
    const long = name(
      `<div data-diagview-index="0" data-title="${"word ".repeat(40)}"><svg ${NS}></svg></div>`,
    );
    expect(long).toBe("word_".repeat(10));
    // Characters outside the BMP are not cut in half
    const astral = name(
      `<div data-diagview-index="0" data-title="${"𝔸".repeat(60)}"><svg ${NS}></svg></div>`,
    );
    expect(Array.from(astral)).toEqual(Array(50).fill("𝔸"));
  });

  test("a title wrapped over lines gives one name", () => {
    expect(
      name(`<div data-diagview-index="0"><svg ${NS}><title>
        Order
        pipeline</title></svg></div>`),
    ).toBe("order_pipeline");
  });

  test("an empty drawn title leaves the file as diagram_export", () => {
    expect(
      name(
        `<div data-diagview-index="0"><svg ${NS}><text class="pieTitleText"> </text></svg></div>`,
      ),
    ).toBe("diagram_export");
  });

  test("with no title at all the file is diagram_export", () => {
    expect(name(`<div data-diagview-index="0"><svg ${NS}><rect/></svg></div>`)).toBe(
      "diagram_export",
    );
  });

  // A .mermaid inside a titled .diagram. Both keep an index, only the outer
  // one gets the toolbar and shows its title in the header.
  const NESTED = `<div class="diagram" data-title="Outer title" data-diagview-index="0">
    <div class="mermaid" data-diagview-index="1"><svg ${NS}><rect/></svg></div></div>`;

  test("a nested diagram takes the title of the element with the toolbar", () => {
    expect(name(NESTED.replace('data-diagview-index="0"', '$& data-diagview-init="1"'))).toBe(
      "outer_title",
    );
  });

  test("before init the element passed to the export gives the title", () => {
    document.body.innerHTML = NESTED;
    const outer = document.querySelector(".diagram");
    expect(generateFilename(outer.querySelector("svg"), outer)).toMatch(
      /^outer_title_\d{4}-\d{2}-\d{2}_\d{6}$/,
    );
  });

  test("a wrapper that is not a diagram does not hide the diagram's title", () => {
    const plain = `<div data-diagview-index="0" data-title="Own title"><svg ${NS}></svg></div>`;
    document.body.innerHTML = `<section>${plain}</section>`;
    expect(
      generateFilename(document.querySelector("svg"), document.querySelector("section")),
    ).toMatch(/^own_title_/);
  });
});

describe("Linked images left out of image and PDF files", () => {
  const NS = "http://www.w3.org/2000/svg";
  const PIXEL =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  let container, svg, onExport, clickSpy;

  const image = (attr, url) => {
    const el = document.createElementNS(NS, "image");
    el.setAttribute("width", "10");
    el.setAttribute("height", "10");
    if (attr === "xlink:href") el.setAttributeNS("http://www.w3.org/1999/xlink", attr, url);
    else el.setAttribute(attr, url);
    svg.appendChild(el);
  };
  const htmlLabel = (src) => {
    const fo = document.createElementNS(NS, "foreignObject");
    const div = document.createElementNS("http://www.w3.org/1999/xhtml", "div");
    const img = document.createElementNS("http://www.w3.org/1999/xhtml", "img");
    img.setAttribute("src", src);
    div.appendChild(img);
    fo.appendChild(div);
    svg.appendChild(fo);
  };
  const run = async (mode, options) => {
    const stop = recordToasts();
    const ok = await exportDiagram(container, mode, { filename: "f", ...options });
    return { ok, seen: stop() };
  };

  beforeEach(() => {
    container = document.createElement("div");
    svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 100 100");
    container.appendChild(svg);
    document.body.appendChild(container);
    onExport = jest.fn();
    updateConfig({ highResScale: 1, maxPixels: 16000000, security: { mode: "strict" }, onExport });
    global.URL.createObjectURL = jest.fn().mockReturnValue("blob:mock-url");
    global.URL.revokeObjectURL = jest.fn();
    global.Image = jest.fn(() => {
      const img = document.createElement("img");
      Object.defineProperty(img, "src", {
        set() {
          setTimeout(() => this.onload && this.onload(), 5);
        },
      });
      return img;
    });
    HTMLCanvasElement.prototype.toBlob = function (cb, type) {
      cb(new Blob(["img"], { type: type || "image/png" }));
    };
    global.ClipboardItem = class {
      constructor(items) {
        this.items = items;
      }
    };
    Object.defineProperty(navigator, "clipboard", {
      value: { write: jest.fn(() => Promise.resolve()) },
      configurable: true,
    });
    window.jspdf = { jsPDF: jest.fn(() => ({ addImage: jest.fn(), save: jest.fn() })) };
    clickSpy = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  });

  afterEach(() => {
    container.remove();
    clickSpy.mockRestore();
    hideToast();
    updateConfig({ onExport: null });
    delete global.ClipboardItem;
    delete navigator.clipboard;
    delete window.jspdf;
  });

  test("a PNG with one linked image warns in place of the saved notice", async () => {
    image("href", PIXEL);
    image("href", "logo.png");
    const { ok, seen } = await run("png");
    expect(seen).toContain(
      "1.0x PNG saved, but 1 linked image was left out. Only embedded images can go into image files.",
    );
    expect(seen).not.toContain("1.0x PNG saved");
    expect(ok).toBe(true);
    expect(onExport).toHaveBeenCalledWith("png", "f");
  });

  test("counts xlink:href images and images in HTML labels", async () => {
    image("xlink:href", "https://example.com/a.png");
    htmlLabel("b.png");
    htmlLabel(PIXEL);
    const { seen } = await run("webp");
    expect(seen).toContain(
      "1.0x WebP saved, but 2 linked images were left out. Only embedded images can go into image files.",
    );
  });

  test.each([
    ["copy", "Copied to clipboard, but 1 linked image was left out."],
    [
      "pdf",
      "PDF saved, but 1 linked image was left out. Only embedded images can go into PDF files.",
    ],
  ])("%s warns too", async (mode, text) => {
    image("href", "logo.png");
    const { ok, seen } = await run(mode);
    expect(seen.some((t) => t.startsWith(text))).toBe(true);
    expect(ok).toBe(true);
    expect(onExport).toHaveBeenCalledWith(mode, "f");
  });

  test.each([
    ["an SVG export", "svg", {}, "SVG saved"],
    ["a silent export", "png", { silent: true }, "1.0x PNG saved"],
  ])("%s keeps the plain notice", async (_name, mode, options, notice) => {
    image("href", "logo.png");
    const { ok, seen } = await run(mode, options);
    expect(seen).toContain(notice);
    expect(seen.some((t) => t.includes("linked image"))).toBe(false);
    expect(ok).toBe(true);
  });

  test("embedded images alone keep the plain notice", async () => {
    image("href", PIXEL);
    htmlLabel(PIXEL);
    const { seen } = await run("png");
    expect(seen).toContain("1.0x PNG saved");
  });
});

describe("The notice when the browser will not read the canvas back", () => {
  const NS = "http://www.w3.org/2000/svg";
  let container, svg, errorSpy, clickSpy;

  const add = (tag, attrs, text = "") => {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    el.textContent = text;
    svg.appendChild(el);
  };
  const notice = async () => {
    const stop = recordToasts();
    const ok = await exportDiagram(container, "png");
    return { ok, seen: stop() };
  };

  beforeEach(() => {
    container = document.createElement("div");
    svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 100 100");
    container.appendChild(svg);
    document.body.appendChild(container);
    updateConfig({ highResScale: 1, maxPixels: 16000000, security: { mode: "permissive" } });
    global.URL.createObjectURL = jest.fn().mockReturnValue("blob:mock-url");
    global.URL.revokeObjectURL = jest.fn();
    global.Image = jest.fn(() => {
      const img = document.createElement("img");
      Object.defineProperty(img, "src", {
        set() {
          setTimeout(() => this.onload && this.onload(), 5);
        },
      });
      return img;
    });
    HTMLCanvasElement.prototype.toBlob = () => {
      throw new DOMException("Tainted canvases may not be exported", "SecurityError");
    };
    errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    clickSpy = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  });

  afterEach(() => {
    container.remove();
    errorSpy.mockRestore();
    clickSpy.mockRestore();
    hideToast();
    updateConfig({ security: { mode: "strict" } });
  });

  test.each([
    ["an HTML label", () => add("foreignObject", {}, "label")],
    ["an image on the same site", () => add("image", { href: "logo.png" })],
    ["an embedded image", () => add("image", { href: "data:image/png;base64,AAAA" })],
    ["a link to another site", () => add("a", { href: "https://example.com/" })],
  ])("with %s it is the plain failure notice", async (_name, setup) => {
    setup();
    const { ok, seen } = await notice();
    expect(ok).toBe(false);
    expect(seen).toContain("Export Failed: Tainted canvases may not be exported");
    expect(seen.some((t) => t.includes("cross-origin"))).toBe(false);
  });

  test.each([
    ["an image", () => add("image", { href: "https://example.com/a.png" })],
    ["a protocol-relative image", () => add("image", { href: "//example.com/a.png" })],
    ["a CSS url()", () => add("style", {}, "rect { mask: url(https://example.com/m.png); }")],
    ["an @import", () => add("style", {}, '@import "https://example.com/a.css";')],
  ])("with %s from another site it names the cross-origin cause", async (_name, setup) => {
    setup();
    const { ok, seen } = await notice();
    expect(ok).toBe(false);
    expect(seen.some((t) => t.startsWith("Export blocked by cross-origin image"))).toBe(true);
  });

  test("the SVG file keeps an image from another site as it was", async () => {
    add("image", { href: "https://example.com/a.png" });
    let downloaded = "";
    clickSpy.mockImplementation(function () {
      downloaded = decodeURIComponent(this.href);
    });
    await exportDiagram(container, "svg");
    expect(downloaded).toContain('href="https://example.com/a.png"');
    expect(downloaded).not.toContain("crossorigin");
  });
});

describe("backgroundColor transparent in formats without transparency", () => {
  let container, fills, fillSpy;

  beforeEach(() => {
    container = document.createElement("div");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 100 100");
    svg.innerHTML = '<rect width="50" height="50"/>';
    container.appendChild(svg);
    document.body.appendChild(container);
    document.body.style.backgroundColor = "rgb(243, 234, 215)";
    updateConfig({ highResScale: 1, maxPixels: 16000000, backgroundColor: "transparent" });
    state.themeCache = null;

    global.URL.createObjectURL = jest.fn().mockReturnValue("blob:mock-url");
    global.URL.revokeObjectURL = jest.fn();
    global.Image = jest.fn(() => {
      const img = document.createElement("img");
      Object.defineProperty(img, "src", {
        set() {
          setTimeout(() => this.onload && this.onload(), 5);
        },
      });
      return img;
    });
    HTMLCanvasElement.prototype.toBlob = function (cb, type) {
      cb(new Blob(["img"], { type: type || "image/png" }));
    };
    window.jspdf = {
      jsPDF: class {
        addImage() {}
        save() {}
      },
    };
    fills = [];
    fillSpy = jest
      .spyOn(CanvasRenderingContext2D.prototype, "fillRect")
      .mockImplementation(function () {
        // The 1x1 canvas that reads colours is not the export
        if (this.canvas.width > 1) fills.push(this.fillStyle);
      });
  });

  afterEach(() => {
    container.remove();
    fillSpy.mockRestore();
    delete window.jspdf;
    document.body.style.backgroundColor = "";
    updateConfig({ backgroundColor: null });
    state.themeCache = null;
    hideToast();
  });

  test.each([
    ["JPEG", exportToJPEG],
    ["PDF", exportToPDF],
  ])("a %s gets the page colour instead of black", async (_name, fn) => {
    await fn(container, { filename: "d" });
    expect(fills).toEqual(["#f3ead7"]);
  });

  test("a PNG keeps the see-through background", async () => {
    await exportToPNG(container, { filename: "d" });
    expect(fills).toEqual(["rgba(0, 0, 0, 0)"]);
  });
});

describe("PDF page size", () => {
  let container, pages, images;

  const render = async (w, h) => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    svg.innerHTML = '<rect width="50" height="50"/>';
    container.replaceChildren(svg);
    await exportToPDF(container, { filename: "d" });
  };

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    updateConfig({ highResScale: 1, maxPixels: 16000000 });
    global.URL.createObjectURL = jest.fn().mockReturnValue("blob:mock-url");
    global.URL.revokeObjectURL = jest.fn();
    global.Image = jest.fn(() => {
      const img = document.createElement("img");
      Object.defineProperty(img, "src", {
        set() {
          setTimeout(() => this.onload && this.onload(), 5);
        },
      });
      return img;
    });
    pages = [];
    images = [];
    window.jspdf = {
      jsPDF: class {
        constructor(orientation, unit, format) {
          pages.push({ orientation, unit, format });
        }
        addImage(data, type, x, y, w, h) {
          images.push([x, y, w, h]);
        }
        save() {}
      },
    };
  });

  afterEach(() => {
    container.remove();
    delete window.jspdf;
    hideToast();
  });

  // The export adds a margin of 5% of the long side all round
  const sizes = () => {
    expect(pages).toHaveLength(1);
    expect(images).toHaveLength(1);
    const [w, h] = pages[0].format;
    // The image always fills the page exactly
    expect(images[0]).toEqual([0, 0, w, h]);
    return [w, h];
  };

  test("the canvas is released once the PNG for the page is made", async () => {
    const drawn = [];
    jest.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(function () {
      drawn.push([this, this.width]);
      return "data:image/png;base64,";
    });
    let type;
    window.jspdf.jsPDF.prototype.addImage = function (data, t) {
      type = t;
      images.push([]);
    };

    await render(800, 400);

    expect(drawn).toHaveLength(1);
    const [canvas, width] = drawn[0];
    expect(width).toBeGreaterThan(0);
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
    expect(type).toBe("PNG");
  });

  test("a diagram within the page limit keeps its size", async () => {
    await render(800, 400);
    expect(pages[0].unit).toBe("px");
    expect(pages[0].orientation).toBe("l");
    expect(sizes()).toEqual([880, 480]);
  });

  test("a very wide diagram shrinks page and image together to fit 14400 pt", async () => {
    await render(20000, 1000);
    const [w, h] = sizes();
    // 10800 px is 14400 pt in jsPDF's px unit. Unscaled it is 22000 x 3000.
    expect(w).toBe(10800);
    expect(h).toBeCloseTo((10800 * 3000) / 22000, 6);
    expect(pages[0].orientation).toBe("l");
  });

  test("a very tall diagram shrinks the same way", async () => {
    await render(500, 21600);
    const [w, h] = sizes();
    // Unscaled it is 2660 x 23760
    expect(h).toBe(10800);
    expect(w).toBeCloseTo((10800 * 2660) / 23760, 6);
    expect(pages[0].orientation).toBe("p");
  });
});
