// Lättviktig SVG-diagramritare utan externa beroenden eller inline-stilar.
// Ersätter fulla Plotly (4,4 MB) och låter CSP stänga 'unsafe-inline' helt.
// Alla visuella attribut sätts via SVG-presentationsattribut och CSS-klasser.
(function (root) {
  "use strict";

  const SVG_NS = "http://www.w3.org/2000/svg";
  const MONO_FONT = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  let uidSeq = 0;

  const PALETTES = {
    dark: {
      default: {
        bg: "#0e1218",
        panel: "#151b23",
        grid: "#222b37",
        gridMinor: "#1b232e",
        axisLine: "#2b3646",
        muted: "#8b95a3",
        text: "#e8ecf1",
        textStrong: "#ffffff",
        up: "#26a69a",
        down: "#ef5350",
        upVol: "#26a69a66",
        upVolHigh: "#26a69ad9",
        downVol: "#ef535066",
        downVolHigh: "#ef5350d9",
        ma10: "#4a9eff",
        ma20: "#f5b544",
        volMa: "#94a3b8",
        bbLine: "#7c8ea6",
        bbFill: "#4a9eff18",
        srHigh: "#26a69ab3",
        srLow: "#ef5350b3",
        srLine: "#64748b80",
        rsiLine: "#a78bfa",
        rsiBand: "#a78bfa18",
        rsiLevel: "#475569",
        stopActive: "#ef5350",
        targetActive: "#26a69a",
        gapAccent: "#f59e0b",
        entryPillBg: "#2a3545",
        entryPillText: "#f1f5f9",
        decisionBand: "#4a9eff12",
        outcomeTint: "#ffffff06",
        divider: "#3b4757",
        previewStop: "#8b95a399",
        crosshair: "#94a3b8aa",
        crosshairBand: "#94a3b814",
        hudBg: "#0e1218e6",
        hudBorder: "#334155",
        ribbonPos: "#26a69a28",
        ribbonNeg: "#ef535028",
        rulerFill: "#4a9eff22",
        rulerStroke: "#4a9eff",
        rulerNegFill: "#ef535022",
        rulerNegStroke: "#ef5350",
        exitStroke: "#ffffff",
        hollowUp: false,
      },
      colorblind: {
        bg: "#0e1218",
        panel: "#151b23",
        grid: "#222b37",
        gridMinor: "#1b232e",
        axisLine: "#2b3646",
        muted: "#9aa4b2",
        text: "#e8ecf1",
        textStrong: "#ffffff",
        up: "#3b82f6",
        down: "#f59e0b",
        upVol: "#3b82f666",
        upVolHigh: "#3b82f6d9",
        downVol: "#f59e0b66",
        downVolHigh: "#f59e0bd9",
        ma10: "#38bdf8",
        ma20: "#e879f9",
        volMa: "#94a3b8",
        bbLine: "#7c8ea6",
        bbFill: "#38bdf818",
        srHigh: "#3b82f6b3",
        srLow: "#f59e0bb3",
        srLine: "#64748b80",
        rsiLine: "#c084fc",
        rsiBand: "#c084fc18",
        rsiLevel: "#475569",
        stopActive: "#f59e0b",
        targetActive: "#3b82f6",
        gapAccent: "#ec4899",
        entryPillBg: "#2a3545",
        entryPillText: "#f1f5f9",
        decisionBand: "#38bdf812",
        outcomeTint: "#ffffff06",
        divider: "#3b4757",
        previewStop: "#9aa4b299",
        crosshair: "#9aa4b2aa",
        crosshairBand: "#9aa4b214",
        hudBg: "#0e1218e6",
        hudBorder: "#334155",
        ribbonPos: "#3b82f628",
        ribbonNeg: "#f59e0b28",
        rulerFill: "#3b82f622",
        rulerStroke: "#3b82f6",
        rulerNegFill: "#f59e0b22",
        rulerNegStroke: "#f59e0b",
        exitStroke: "#ffffff",
        hollowUp: true,
      },
    },
    light: {
      default: {
        bg: "#f8fafc",
        panel: "#ffffff",
        grid: "#e2e8f0",
        gridMinor: "#edf2f7",
        axisLine: "#cbd5e1",
        muted: "#64748b",
        text: "#0f172a",
        textStrong: "#020617",
        up: "#0d9488",
        down: "#dc2626",
        upVol: "#0d948855",
        upVolHigh: "#0d9488cc",
        downVol: "#dc262655",
        downVolHigh: "#dc2626cc",
        ma10: "#2563eb",
        ma20: "#d97706",
        volMa: "#64748b",
        bbLine: "#64748b",
        bbFill: "#2563eb14",
        srHigh: "#0d9488aa",
        srLow: "#dc2626aa",
        srLine: "#94a3b888",
        rsiLine: "#7c3aed",
        rsiBand: "#7c3aed14",
        rsiLevel: "#cbd5e1",
        stopActive: "#dc2626",
        targetActive: "#0d9488",
        gapAccent: "#d97706",
        entryPillBg: "#0f172a",
        entryPillText: "#ffffff",
        decisionBand: "#2563eb10",
        outcomeTint: "#0f172a08",
        divider: "#94a3b8",
        previewStop: "#64748b99",
        crosshair: "#475569aa",
        crosshairBand: "#47556910",
        hudBg: "#fffffff0",
        hudBorder: "#cbd5e1",
        ribbonPos: "#0d948824",
        ribbonNeg: "#dc262624",
        rulerFill: "#2563eb1c",
        rulerStroke: "#2563eb",
        rulerNegFill: "#dc26261c",
        rulerNegStroke: "#dc2626",
        exitStroke: "#0f172a",
        hollowUp: false,
      },
      colorblind: {
        bg: "#f8fafc",
        panel: "#ffffff",
        grid: "#e2e8f0",
        gridMinor: "#edf2f7",
        axisLine: "#cbd5e1",
        muted: "#64748b",
        text: "#0f172a",
        textStrong: "#020617",
        up: "#2563eb",
        down: "#d97706",
        upVol: "#2563eb55",
        upVolHigh: "#2563ebcc",
        downVol: "#d9770655",
        downVolHigh: "#d97706cc",
        ma10: "#0284c7",
        ma20: "#c026d3",
        volMa: "#64748b",
        bbLine: "#64748b",
        bbFill: "#0284c714",
        srHigh: "#2563ebaa",
        srLow: "#d97706aa",
        srLine: "#94a3b888",
        rsiLine: "#9333ea",
        rsiBand: "#9333ea14",
        rsiLevel: "#cbd5e1",
        stopActive: "#d97706",
        targetActive: "#2563eb",
        gapAccent: "#db2777",
        entryPillBg: "#0f172a",
        entryPillText: "#ffffff",
        decisionBand: "#0284c710",
        outcomeTint: "#0f172a08",
        divider: "#94a3b8",
        previewStop: "#64748b99",
        crosshair: "#475569aa",
        crosshairBand: "#47556910",
        hudBg: "#fffffff0",
        hudBorder: "#cbd5e1",
        ribbonPos: "#2563eb24",
        ribbonNeg: "#d9770624",
        rulerFill: "#2563eb1c",
        rulerStroke: "#2563eb",
        rulerNegFill: "#d977061c",
        rulerNegStroke: "#d97706",
        exitStroke: "#0f172a",
        hollowUp: true,
      },
    },
  };

  const instances = new WeakMap();

  function nextUid(prefix) {
    uidSeq += 1;
    return `${prefix}-${uidSeq}`;
  }

  function svgEl(tag, attrs = {}, text = null) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== null && v !== undefined) el.setAttribute(k, String(v));
    }
    if (text !== null) el.textContent = text;
    return el;
  }

  function snapHalf(v) {
    return Math.round(v) + 0.5;
  }

  function niceTicks(min, max, targetCount = 5) {
    const span = Math.max(max - min, 1e-6);
    const rough = span / targetCount;
    const pow = Math.pow(10, Math.floor(Math.log10(rough)));
    const norm = rough / pow;
    const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * pow;
    const start = Math.ceil(min / step) * step;
    const ticks = [];
    for (let v = start; v <= max + step * 1e-6; v += step) {
      ticks.push(Math.round(v * 1000) / 1000);
    }
    return ticks;
  }

  function formatTick(value) {
    if (!Number.isFinite(value)) return "";
    if (Math.abs(value) >= 100 || Math.abs(value - Math.round(value)) < 1e-6) {
      return String(Math.round(value));
    }
    return value.toFixed(1);
  }

  function formatNum(value) {
    if (!Number.isFinite(value)) return "";
    return value.toFixed(1);
  }

  function centsR(value) {
    if (root.ChartleGame && typeof root.ChartleGame.centsR === "function") {
      return root.ChartleGame.centsR(value);
    }
    return Math.round(value * 100);
  }

  // Punktdecimaler matchar fmtR() i app.js och E2E-testerna (+10.0R, 0.0R, -1.0R).
  function formatRCompact(value) {
    const cents = centsR(value);
    return (cents > 0 ? "+" : "") + (cents / 100).toFixed(cents % 10 ? 2 : 1) + "R";
  }

  function entryPrice() {
    return root.ChartleGame && Number.isFinite(root.ChartleGame.ENTRY)
      ? root.ChartleGame.ENTRY : 100;
  }

  function computeSma(values, period) {
    if (root.ChartleIndicators && typeof root.ChartleIndicators.sma === "function") {
      return root.ChartleIndicators.sma(values, period);
    }
    if (root.ChartleGame && typeof root.ChartleGame.sma === "function") {
      return root.ChartleGame.sma(values, period);
    }
    const out = [];
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
      sum += values[i];
      if (i >= period) sum -= values[i - period];
      out.push(i >= period - 1 ? sum / period : null);
    }
    return out;
  }

  function resolveTheme(spec) {
    if (spec && (spec.theme === "light" || spec.theme === "dark")) return spec.theme;
    if (typeof document !== "undefined" && document.body?.classList?.contains("theme-light")) {
      return "light";
    }
    return "dark";
  }

  function paletteFor(spec) {
    const theme = resolveTheme(spec);
    const variant = spec?.colorblind ? "colorblind" : "default";
    return PALETTES[theme][variant];
  }

  // Enkel vertikal de-overlapping så etiketter (t.ex. -2% och +2% på GME #1246)
  // aldrig ritas ovanpå varandra.
  function placeLabels(items, minY, maxY, minGap = 13) {
    if (!items.length) return items;
    const sorted = items.map((item) => ({ ...item, y: Math.max(minY, Math.min(maxY, item.y)) }))
      .sort((a, b) => a.y - b.y);
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i].y < sorted[i - 1].y + minGap) {
        sorted[i].y = sorted[i - 1].y + minGap;
      }
    }
    if (sorted[sorted.length - 1].y > maxY) {
      sorted[sorted.length - 1].y = maxY;
      for (let i = sorted.length - 2; i >= 0; i--) {
        if (sorted[i].y > sorted[i + 1].y - minGap) {
          sorted[i].y = sorted[i + 1].y - minGap;
        }
      }
    }
    for (const item of sorted) {
      item.y = Math.max(minY, Math.min(maxY, item.y));
    }
    return sorted;
  }

  function cleanupListeners(record) {
    if (record?.cleanup) {
      record.cleanup();
      record.cleanup = null;
    }
  }

  function draw(container, spec, record = null) {
    cleanupListeners(record);
    const {
      puzzle,
      n,
      choice = null,
      stopPct = 5,
      outcome = null,
      previewStop = null,
      highlightSide = null,
      logScale = false,
      interactive = true,
      indicators = null,
      animateLastCandle = false,
      onHoverChoice = null,
    } = spec;

    const ENTRY = entryPrice();
    const colors = paletteFor(spec);
    const ind = {
      bb: Boolean(indicators?.bb),
      sr: Boolean(indicators?.sr),
      rsi: Boolean(indicators?.rsi),
    };
    const IND = root.ChartleIndicators || null;

    const rect = container.getBoundingClientRect();
    const width = Math.max(240, Math.round(rect.width || container.clientWidth || 680));
    const height = Math.max(220, Math.round(rect.height || container.clientHeight || 420));

    // Kausala serier beräknas ENBART på redan visade candles (0..n-1).
    const visCloses = puzzle.c.slice(0, n);
    const visHighs = puzzle.h.slice(0, n);
    const visLows = puzzle.l.slice(0, n);
    const visVols = puzzle.v.slice(0, n);

    const bbData = ind.bb && IND ? IND.bollinger(visCloses, 20, 2) : null;
    const srPivots = ind.sr && IND ? IND.swingPivots(visHighs, visLows, 3, 3) : null;
    const rsiValues = ind.rsi && IND ? IND.rsi(visCloses, 14) : null;

    const activePreview = outcome === null && choice === null ? previewStop : null;
    const baseBounds = root.ChartleGame && typeof root.ChartleGame.priceBounds === "function"
      ? root.ChartleGame.priceBounds(puzzle, n, {
        choice: outcome ? choice : null,
        stopPct: outcome ? stopPct : null,
        previewStop: activePreview,
      })
      : { min: Math.min(...visLows) * 0.96, max: Math.max(...visHighs) * 1.04 };

    let boundMin = baseBounds.min;
    let boundMax = baseBounds.max;
    if (bbData) {
      for (let i = 0; i < n; i++) {
        if (bbData.lower[i] !== null && bbData.lower[i] < boundMin) boundMin = bbData.lower[i] * 0.99;
        if (bbData.upper[i] !== null && bbData.upper[i] > boundMax) boundMax = bbData.upper[i] * 1.01;
      }
    }
    const safeMin = Math.max(0.01, boundMin);
    const useLog = Boolean(logScale) && safeMin > 0 && boundMax > safeMin;
    const logMax = useLog ? Math.log(boundMax) : 0;
    const logSpan = useLog ? logMax - Math.log(safeMin) : 1;

    const ticks = niceTicks(safeMin, boundMax, ind.rsi ? 4 : 5);
    let maxTickChars = 4;
    for (const t of ticks) {
      const len = formatTick(t).length;
      if (len > maxTickChars) maxTickChars = len;
    }
    if (outcome && Number.isFinite(outcome.exitPrice)) {
      maxTickChars = Math.max(maxTickChars, formatTick(outcome.exitPrice).length);
    }

    // Högerställd prisaxel med dynamisk bredd så 4-siffriga kurser (GME #1246)
    // aldrig klipps, plus dedikerad toppremsa för legend/hårkors.
    const padL = 10;
    const padR = Math.max(46, Math.min(56, Math.round(maxTickChars * 6.8 + 16)));
    const padT = 26;
    const padB = 22;
    const plotW = Math.max(120, width - padL - padR);
    const axisX = padL + plotW;
    const innerRightPad = Math.max(5, Math.min(9, Math.round(plotW * 0.014)));
    const innerH = height - padT - padB;
    const priceTop = padT;

    let priceH;
    let volTop;
    let volH;
    let rsiTop = 0;
    let rsiH = 0;
    if (ind.rsi && rsiValues) {
      priceH = Math.round(innerH * 0.59);
      const gap1 = Math.max(8, Math.round(innerH * 0.035));
      volTop = priceTop + priceH + gap1;
      volH = Math.max(22, Math.round(innerH * 0.14));
      const gap2 = Math.max(8, Math.round(innerH * 0.035));
      rsiTop = volTop + volH + gap2;
      rsiH = Math.max(36, height - padB - rsiTop);
    } else {
      priceH = Math.round(innerH * 0.75);
      const gap = Math.round(innerH * 0.045);
      volTop = priceTop + priceH + gap;
      volH = Math.max(24, height - padB - volTop);
    }
    const bottomPaneEnd = ind.rsi && rsiValues ? rsiTop + rsiH : volTop + volH;

    const totalSlots = puzzle.o.length;
    const slotW = (plotW - innerRightPad) / totalSlots;
    const candleW = Math.max(2, Math.min(9, Math.floor(slotW * 0.64)));
    const xCenter = (i) => padL + (i + 0.5) * slotW;

    const yPrice = useLog
      ? (price) => priceTop + ((logMax - Math.log(Math.max(price, 0.01))) / logSpan) * priceH
      : (price) => priceTop + ((boundMax - price) / Math.max(boundMax - boundMin, 1e-6)) * priceH;
    const priceAtY = useLog
      ? (y) => Math.exp(logMax - ((y - priceTop) / priceH) * logSpan)
      : (y) => boundMax - ((y - priceTop) / priceH) * (boundMax - boundMin);

    let maxVol = 0;
    for (let i = 0; i < n; i++) {
      if (puzzle.v[i] > maxVol) maxVol = puzzle.v[i];
    }
    maxVol = maxVol > 0 ? maxVol : 1;
    const yVol = (v) => volTop + volH - (v / maxVol) * volH;
    const yRsi = (val) => rsiTop + ((100 - Math.max(0, Math.min(100, val))) / 100) * rsiH;

    const svg = svgEl("svg", {
      class: "chart-svg",
      width,
      height,
      viewBox: `0 0 ${width} ${height}`,
      role: "presentation",
      "aria-hidden": "true",
      "data-scale": useLog ? "log" : "linear",
      "data-theme": resolveTheme(spec),
    });

    const defs = svgEl("defs");
    const headerClipId = nextUid("chart-hdr");
    const headerClip = svgEl("clipPath", { id: headerClipId });
    headerClip.appendChild(svgEl("rect", {
      x: padL,
      y: 0,
      width: Math.max(40, width - padL - 6),
      height: padT,
    }));
    defs.appendChild(headerClip);

    const plotClipId = nextUid("chart-plot");
    const plotClip = svgEl("clipPath", { id: plotClipId });
    plotClip.appendChild(svgEl("rect", {
      x: padL,
      y: priceTop,
      width: plotW,
      height: priceH,
    }));
    defs.appendChild(plotClip);

    const entryY = yPrice(ENTRY);
    const aboveClipId = nextUid("chart-above");
    const aboveClip = svgEl("clipPath", { id: aboveClipId });
    aboveClip.appendChild(svgEl("rect", {
      x: padL,
      y: priceTop,
      width: plotW,
      height: Math.max(0, entryY - priceTop),
    }));
    defs.appendChild(aboveClip);

    const belowClipId = nextUid("chart-below");
    const belowClip = svgEl("clipPath", { id: belowClipId });
    belowClip.appendChild(svgEl("rect", {
      x: padL,
      y: Math.max(priceTop, entryY),
      width: plotW,
      height: Math.max(0, priceTop + priceH - Math.max(priceTop, entryY)),
    }));
    defs.appendChild(belowClip);
    svg.appendChild(defs);

    // Utfallszon + diskret markering bakom beslutsdagens candle + vertikal skiljelinje.
    const dividerX = padL + puzzle.visible * slotW;
    if (puzzle.visible - 1 < n) {
      svg.appendChild(svgEl("rect", {
        x: (xCenter(puzzle.visible - 1) - slotW / 2).toFixed(1),
        y: priceTop,
        width: slotW.toFixed(1),
        height: bottomPaneEnd - priceTop,
        fill: colors.decisionBand,
        "data-decision-candle-band": "true",
      }));
    }
    if (n > puzzle.visible) {
      svg.appendChild(svgEl("rect", {
        x: dividerX.toFixed(1),
        y: priceTop,
        width: Math.max(0, axisX - dividerX).toFixed(1),
        height: bottomPaneEnd - priceTop,
        fill: colors.outcomeTint,
        "data-outcome-zone": "true",
      }));
    }

    // Vertikala tidsrutnät (-40d, -20d) och beslutsdagslinje.
    const xMarkers = [
      { idx: 0, label: `-${puzzle.visible}d`, anchor: "start", grid: false },
      { idx: Math.round(puzzle.visible / 3), label: `-${puzzle.visible - Math.round(puzzle.visible / 3)}d`, anchor: "middle", grid: true },
      { idx: Math.round((puzzle.visible * 2) / 3), label: `-${puzzle.visible - Math.round((puzzle.visible * 2) / 3)}d`, anchor: "middle", grid: true },
      { idx: puzzle.visible - 1, label: "Beslut", anchor: "middle", grid: false },
      { idx: totalSlots - 1, label: `+${totalSlots - puzzle.visible}d`, anchor: "end", grid: false },
    ];
    for (const marker of xMarkers) {
      if (!marker.grid) continue;
      const gx = snapHalf(xCenter(marker.idx));
      svg.appendChild(svgEl("line", {
        x1: gx,
        x2: gx,
        y1: priceTop,
        y2: bottomPaneEnd,
        stroke: colors.gridMinor,
        "stroke-width": 1,
      }));
    }
    const divXSnap = snapHalf(dividerX);
    svg.appendChild(svgEl("line", {
      x1: divXSnap,
      x2: divXSnap,
      y1: priceTop,
      y2: bottomPaneEnd,
      stroke: colors.divider,
      "stroke-width": 1,
      "stroke-dasharray": "3 3",
      "data-decision-divider": "true",
    }));

    // Höger Y-axelns skiljelinje.
    const axisXSnap = snapHalf(axisX);
    svg.appendChild(svgEl("line", {
      x1: axisXSnap,
      x2: axisXSnap,
      y1: priceTop,
      y2: bottomPaneEnd,
      stroke: colors.axisLine,
      "stroke-width": 1,
    }));

    // Prisrutnät och högerställda prisetiketter (hoppar över etiketter som krockar med 100- eller exit-piller).
    const entryPillCenterY = (entryY >= priceTop && entryY <= priceTop + priceH)
      ? Math.max(priceTop + 8, Math.min(priceTop + priceH - 8, entryY))
      : null;
    const hasVisibleExitPill = Boolean(
      outcome && choice !== "pass" &&
      Number.isInteger(outcome.exitIndex) && Number.isFinite(outcome.exitPrice) &&
      n > outcome.exitIndex
    );
    const exitPillCenterY = hasVisibleExitPill
      ? Math.max(priceTop + 8, Math.min(priceTop + priceH - 8, yPrice(outcome.exitPrice)))
      : null;

    let lastTickY = Infinity;
    for (const tick of ticks) {
      if (tick <= 0) continue;
      const y = yPrice(tick);
      if (y < priceTop + 4 || y > priceTop + priceH - 2) continue;
      if (Math.abs(lastTickY - y) < 20) continue;
      lastTickY = y;
      const ySnap = snapHalf(y);
      svg.appendChild(svgEl("line", {
        x1: padL,
        x2: axisX,
        y1: ySnap,
        y2: ySnap,
        stroke: colors.grid,
        "stroke-width": 1,
      }));
      const clearOfEntry = entryPillCenterY === null || Math.abs(y - entryPillCenterY) >= 15;
      const clearOfExit = exitPillCenterY === null || Math.abs(y - exitPillCenterY) >= 15;
      if (clearOfEntry && clearOfExit) {
        svg.appendChild(svgEl("text", {
          x: (axisX + 6).toFixed(1),
          y: (y + 3.5).toFixed(1),
          fill: colors.muted,
          "font-family": MONO_FONT,
          "font-size": 10.5,
          "text-anchor": "start",
        }, formatTick(tick)));
      }
    }

    // Markerad Entry 100-referens och piller på höger prisaxel.
    if (entryY >= priceTop && entryY <= priceTop + priceH) {
      const entryYSnap = snapHalf(entryY);
      svg.appendChild(svgEl("line", {
        x1: padL,
        x2: axisX,
        y1: entryYSnap,
        y2: entryYSnap,
        stroke: colors.divider,
        "stroke-width": 1,
        "stroke-dasharray": "2 4",
        opacity: 0.55,
      }));
      const pillY = Math.max(priceTop, Math.min(priceTop + priceH - 16, entryY - 8));
      svg.appendChild(svgEl("rect", {
        x: (axisX + 2).toFixed(1),
        y: pillY.toFixed(1),
        width: (padR - 4).toFixed(1),
        height: 16,
        rx: 3,
        fill: colors.entryPillBg,
        "data-entry-pill": "true",
      }));
      svg.appendChild(svgEl("text", {
        x: (axisX + 6).toFixed(1),
        y: (pillY + 11.5).toFixed(1),
        fill: colors.entryPillText,
        "font-family": MONO_FONT,
        "font-size": 10.5,
        "font-weight": "bold",
        "text-anchor": "start",
      }, String(ENTRY)));
    }

    // Volymrutans bas-, mitt- och taklinje + diskret etikett.
    const volMid = snapHalf(volTop + volH / 2);
    svg.appendChild(svgEl("line", {
      x1: padL,
      x2: axisX,
      y1: volMid,
      y2: volMid,
      stroke: colors.grid,
      "stroke-width": 1,
      "stroke-dasharray": "2 4",
      opacity: 0.7,
    }));
    for (const y of [volTop, volTop + volH]) {
      const ys = snapHalf(y);
      svg.appendChild(svgEl("line", {
        x1: padL,
        x2: axisX,
        y1: ys,
        y2: ys,
        stroke: colors.grid,
        "stroke-width": 1,
      }));
    }
    svg.appendChild(svgEl("text", {
      x: padL + 3,
      y: volTop + 10,
      fill: colors.muted,
      "font-size": 9,
      opacity: 0.75,
    }, "Vol"));

    // X-axelns tidsmarkeringar (-60d, -40d, -20d, Beslut, +10d).
    const xAxisY = height - 6;
    for (const marker of xMarkers) {
      const mx = marker.anchor === "start" ? padL
        : marker.anchor === "end" ? axisX - innerRightPad / 2
          : xCenter(marker.idx);
      svg.appendChild(svgEl("text", {
        x: mx.toFixed(1),
        y: xAxisY,
        fill: marker.label === "Beslut" ? colors.text : colors.muted,
        "font-size": 10,
        "font-weight": marker.label === "Beslut" ? "600" : "normal",
        "text-anchor": marker.anchor,
        "data-x-tick": marker.label,
      }, marker.label));
    }

    // Bollinger Bands (valfri indikator, strikt kausal på 0..n-1).
    if (bbData) {
      const bbGroup = svgEl("g", {
        "data-indicator": "bb",
        "clip-path": `url(#${plotClipId})`,
      });
      const upperPts = [];
      const lowerPts = [];
      const upperPath = [];
      const lowerPath = [];
      for (let i = 0; i < n; i++) {
        if (bbData.upper[i] === null || bbData.lower[i] === null) continue;
        const cx = xCenter(i).toFixed(1);
        const yu = yPrice(bbData.upper[i]).toFixed(1);
        const yl = yPrice(bbData.lower[i]).toFixed(1);
        upperPts.push(`${cx} ${yu}`);
        lowerPts.push(`${cx} ${yl}`);
        upperPath.push(`${upperPath.length ? "L" : "M"}${cx} ${yu}`);
        lowerPath.push(`${lowerPath.length ? "L" : "M"}${cx} ${yl}`);
      }
      if (upperPts.length >= 2) {
        const areaD = `M${upperPts.join(" L")} L${lowerPts.reverse().join(" L")} Z`;
        bbGroup.appendChild(svgEl("path", { d: areaD, fill: colors.bbFill }));
        bbGroup.appendChild(svgEl("path", {
          d: upperPath.join(" "),
          fill: "none",
          stroke: colors.bbLine,
          "stroke-width": 1,
          "stroke-dasharray": "3 3",
          opacity: 0.7,
        }));
        bbGroup.appendChild(svgEl("path", {
          d: lowerPath.join(" "),
          fill: "none",
          stroke: colors.bbLine,
          "stroke-width": 1,
          "stroke-dasharray": "3 3",
          opacity: 0.7,
        }));
      }
      svg.appendChild(bbGroup);
    }

    // Stöd/Motstånd & kausala swing-pivots (valfri indikator, strikt 0..n-1).
    if (ind.sr && srPivots) {
      const srGroup = svgEl("g", { "data-indicator": "sr" });
      const visEnd = Math.min(n, puzzle.visible);
      let visHigh = -Infinity;
      let visLow = Infinity;
      for (let i = 0; i < visEnd; i++) {
        if (puzzle.h[i] > visHigh) visHigh = puzzle.h[i];
        if (puzzle.l[i] < visLow) visLow = puzzle.l[i];
      }
      const srEndX = Math.min(axisX, dividerX);
      if (Number.isFinite(visHigh) && Number.isFinite(visLow)) {
        const yH = snapHalf(yPrice(visHigh));
        const yL = snapHalf(yPrice(visLow));
        srGroup.appendChild(svgEl("line", {
          x1: padL,
          x2: srEndX.toFixed(1),
          y1: yH,
          y2: yH,
          stroke: colors.srHigh,
          "stroke-width": 1,
          "stroke-dasharray": "2 4",
          opacity: 0.65,
        }));
        srGroup.appendChild(svgEl("text", {
          x: padL + 3,
          y: Math.max(priceTop + 10, yH - 3).toFixed(1),
          fill: colors.srHigh,
          "font-family": MONO_FONT,
          "font-size": 9,
        }, `H ${formatTick(visHigh)}`));
        srGroup.appendChild(svgEl("line", {
          x1: padL,
          x2: srEndX.toFixed(1),
          y1: yL,
          y2: yL,
          stroke: colors.srLow,
          "stroke-width": 1,
          "stroke-dasharray": "2 4",
          opacity: 0.65,
        }));
        srGroup.appendChild(svgEl("text", {
          x: padL + 3,
          y: Math.min(priceTop + priceH - 3, yL + 10).toFixed(1),
          fill: colors.srLow,
          "font-family": MONO_FONT,
          "font-size": 9,
        }, `L ${formatTick(visLow)}`));
      }

      // Bekräftade swing-toppar och swing-bottnar (senaste strålar mot beslutsdagen).
      for (const p of srPivots.highs) {
        const px = xCenter(p.index);
        const py = Math.max(priceTop + 5, yPrice(p.price) - 5);
        srGroup.appendChild(svgEl("polygon", {
          points: `${px.toFixed(1)},${(py + 3.5).toFixed(1)} ${(px - 3).toFixed(1)},${(py - 2).toFixed(1)} ${(px + 3).toFixed(1)},${(py - 2).toFixed(1)}`,
          fill: colors.srHigh,
          "data-pivot": "high",
        }));
      }
      for (const p of srPivots.lows) {
        const px = xCenter(p.index);
        const py = Math.min(priceTop + priceH - 5, yPrice(p.price) + 5);
        srGroup.appendChild(svgEl("polygon", {
          points: `${px.toFixed(1)},${(py - 3.5).toFixed(1)} ${(px - 3).toFixed(1)},${(py + 2).toFixed(1)} ${(px + 3).toFixed(1)},${(py + 2).toFixed(1)}`,
          fill: colors.srLow,
          "data-pivot": "low",
        }));
      }
      const lastHigh = srPivots.highs[srPivots.highs.length - 1];
      const lastLow = srPivots.lows[srPivots.lows.length - 1];
      if (lastHigh) {
        const y = snapHalf(yPrice(lastHigh.price));
        srGroup.appendChild(svgEl("line", {
          x1: xCenter(lastHigh.index).toFixed(1),
          x2: srEndX.toFixed(1),
          y1: y,
          y2: y,
          stroke: colors.srHigh,
          "stroke-width": 1,
          "stroke-dasharray": "4 3",
          opacity: 0.7,
        }));
      }
      if (lastLow) {
        const y = snapHalf(yPrice(lastLow.price));
        srGroup.appendChild(svgEl("line", {
          x1: xCenter(lastLow.index).toFixed(1),
          x2: srEndX.toFixed(1),
          y1: y,
          y2: y,
          stroke: colors.srLow,
          "stroke-width": 1,
          "stroke-dasharray": "4 3",
          opacity: 0.7,
        }));
      }
      svg.appendChild(srGroup);
    }

    // Förhandsvisning av stoppnivå + risk/reward-zon (före beslut).
    // Renderas via hjälpfunktion så hover i utfallszonen uppdaterar utan full DOM-ombyggnad.
    const previewGroup = svgEl("g", { "data-layer": "preview" });
    const renderPreviewLayer = (side) => {
      previewGroup.replaceChildren();
      if (!Number.isFinite(activePreview) || activePreview <= 0) return;
      const startX = xCenter(puzzle.visible - 1);
      const endX = axisX;
      const labelItems = [];

      if (side === "long" || side === "short") {
        const sign = side === "long" ? 1 : -1;
        const stopY = yPrice(ENTRY - sign * activePreview);
        const zoneTop = Math.max(priceTop, Math.min(entryY, stopY));
        const zoneBottom = Math.min(priceTop + priceH, Math.max(entryY, stopY));
        const zoneH = Math.max(0, zoneBottom - zoneTop);
        if (zoneH > 0.5) {
          previewGroup.appendChild(svgEl("rect", {
            x: startX.toFixed(1),
            y: zoneTop.toFixed(1),
            width: Math.max(0, endX - startX).toFixed(1),
            height: zoneH.toFixed(1),
            fill: colors.stopActive,
            opacity: 0.14,
            "data-risk-zone": side,
          }));
        }

        // Grön belöningszon från entry upp till +2R (eller synlig maxgräns).
        const maxRewardTarget = ENTRY + sign * 2 * activePreview;
        const clampedTargetY = Math.max(priceTop, Math.min(priceTop + priceH, yPrice(maxRewardTarget)));
        const rewTop = Math.min(entryY, clampedTargetY);
        const rewH = Math.abs(clampedTargetY - entryY);
        if (rewH > 0.5) {
          previewGroup.appendChild(svgEl("rect", {
            x: startX.toFixed(1),
            y: rewTop.toFixed(1),
            width: Math.max(0, endX - startX).toFixed(1),
            height: rewH.toFixed(1),
            fill: colors.targetActive,
            opacity: 0.08,
            "data-reward-zone": side,
          }));
        }

        for (const mult of [1, 2, 3]) {
          const targetPrice = ENTRY + sign * mult * activePreview;
          if (targetPrice <= safeMin || targetPrice >= boundMax) continue;
          const ty = yPrice(targetPrice);
          if (ty < priceTop + 4 || ty > priceTop + priceH - 4) continue;
          previewGroup.appendChild(svgEl("line", {
            x1: startX.toFixed(1),
            x2: endX.toFixed(1),
            y1: snapHalf(ty),
            y2: snapHalf(ty),
            stroke: colors.targetActive,
            "stroke-width": 1,
            "stroke-dasharray": "3 4",
            opacity: mult === 3 ? 0.45 : 0.72,
            "data-target-preview": `${mult}R`,
          }));
          labelItems.push({
            y: sign > 0 ? ty - 3 : ty + 10,
            text: `+${mult}R`,
            fill: colors.targetActive,
            bold: false,
            opacity: mult === 3 ? 0.7 : 0.9,
            size: 9.5,
          });
        }
      }

      previewGroup.appendChild(svgEl("line", {
        x1: startX.toFixed(1),
        x2: endX.toFixed(1),
        y1: snapHalf(entryY),
        y2: snapHalf(entryY),
        stroke: colors.muted,
        "stroke-width": 1,
        "stroke-dasharray": "2 3",
        opacity: 0.7,
        "data-entry-preview": "true",
      }));

      // Behåll ordningen long först, short sedan (matchar E2E-kontraktet).
      for (const [s, level, label] of [
        ["long", ENTRY - activePreview, `-${activePreview}%`],
        ["short", ENTRY + activePreview, `+${activePreview}%`],
      ]) {
        const y = yPrice(level);
        const emphasized = side === s;
        const dimmed = side !== null && side !== s;
        previewGroup.appendChild(svgEl("line", {
          x1: startX.toFixed(1),
          x2: endX.toFixed(1),
          y1: snapHalf(y),
          y2: snapHalf(y),
          stroke: emphasized ? colors.stopActive : colors.previewStop,
          "stroke-width": emphasized ? 1.8 : 1,
          "stroke-dasharray": emphasized ? "5 3" : "4 4",
          opacity: dimmed ? 0.3 : 1,
          "data-stop-preview": s,
          "data-stop-level": level,
        }));
        labelItems.push({
          y: s === "short" ? y - 3 : y + 10.5,
          text: label,
          fill: emphasized ? colors.stopActive : colors.muted,
          bold: emphasized,
          opacity: dimmed ? 0.35 : 1,
          size: 10,
        });
      }

      // Smart vertikal separering så -2%/+2%/+1R aldrig överlappar på volatila charts.
      const placed = placeLabels(labelItems, priceTop + 11, priceTop + priceH - 4, 13);
      for (const lbl of placed) {
        previewGroup.appendChild(svgEl("text", {
          x: (endX - 4).toFixed(1),
          y: lbl.y.toFixed(1),
          fill: lbl.fill,
          "font-family": MONO_FONT,
          "font-size": lbl.size,
          "font-weight": lbl.bold ? "bold" : "normal",
          opacity: lbl.opacity,
          "text-anchor": "end",
        }, lbl.text));
      }
    };
    renderPreviewLayer(highlightSide);
    svg.appendChild(previewGroup);

    // Exkursion + in-trade P&L-ribbon (vid utspelning och facit).
    const excursion = outcome && n > puzzle.visible && IND
      ? IND.tradeExcursion(puzzle, choice, stopPct, outcome)
      : null;

    if (outcome && choice !== "pass" && n > puzzle.visible) {
      const hasExit = Number.isInteger(outcome.exitIndex) && Number.isFinite(outcome.exitPrice);
      const activeEnd = hasExit ? Math.min(n - 1, outcome.exitIndex) : n - 1;
      if (activeEnd >= puzzle.visible) {
        const pts = [];
        const startX = xCenter(puzzle.visible - 1);
        pts.push(`${startX.toFixed(1)} ${entryY.toFixed(1)}`);
        for (let i = puzzle.visible; i <= activeEnd; i++) {
          const price = hasExit && i === outcome.exitIndex ? outcome.exitPrice : puzzle.c[i];
          pts.push(`${xCenter(i).toFixed(1)} ${yPrice(price).toFixed(1)}`);
        }
        const endX = xCenter(activeEnd);
        const ribbonD = `M${pts.join(" L")} L${endX.toFixed(1)} ${entryY.toFixed(1)} Z`;
        const ribbonGroup = svgEl("g", { "data-pnl-ribbon": "true" });
        const aboveFill = choice === "long" ? colors.ribbonPos : colors.ribbonNeg;
        const belowFill = choice === "long" ? colors.ribbonNeg : colors.ribbonPos;
        ribbonGroup.appendChild(svgEl("path", {
          d: ribbonD,
          fill: aboveFill,
          "clip-path": `url(#${aboveClipId})`,
        }));
        ribbonGroup.appendChild(svgEl("path", {
          d: ribbonD,
          fill: belowFill,
          "clip-path": `url(#${belowClipId})`,
        }));
        svg.appendChild(ribbonGroup);
      }
    }

    // Volymstaplar + Vol20 + climax-volymmarkering (>= 1,8× Vol20).
    const volMa = computeSma(visVols, 20);
    const volGroup = svgEl("g", { "data-layer": "volume" });
    const stoppedPostExit = (i) => Boolean(
      outcome && choice !== "pass" && outcome.stopped &&
      Number.isInteger(outcome.exitIndex) && i > outcome.exitIndex
    );

    for (let i = 0; i < n; i++) {
      const up = puzzle.c[i] >= puzzle.o[i];
      const top = yVol(puzzle.v[i]);
      const h = Math.max(0.5, volTop + volH - top);
      const climax = Boolean(volMa[i] && volMa[i] > 0 && puzzle.v[i] >= volMa[i] * 1.8);
      const fill = up
        ? (climax ? colors.upVolHigh : colors.upVol)
        : (climax ? colors.downVolHigh : colors.downVol);
      volGroup.appendChild(svgEl("rect", {
        x: (xCenter(i) - candleW / 2).toFixed(1),
        y: top.toFixed(1),
        width: candleW,
        height: h.toFixed(1),
        fill,
        opacity: stoppedPostExit(i) ? 0.35 : null,
        "data-volume": i,
        "data-vol-climax": climax ? "true" : null,
      }));
    }
    const volPoints = [];
    for (let i = 0; i < volMa.length; i++) {
      if (volMa[i] === null) continue;
      volPoints.push(`${volPoints.length ? "L" : "M"}${xCenter(i).toFixed(1)} ${yVol(volMa[i]).toFixed(1)}`);
    }
    if (volPoints.length) {
      volGroup.appendChild(svgEl("path", {
        d: volPoints.join(" "),
        fill: "none",
        stroke: colors.volMa,
        "stroke-width": 1.15,
        opacity: 0.78,
        "data-vol-ma": "20",
      }));
    }
    svg.appendChild(volGroup);

    // RSI(14)-underpanel (valfri indikator, strikt kausal på 0..n-1).
    if (ind.rsi && rsiValues) {
      const rsiGroup = svgEl("g", { "data-indicator": "rsi" });
      const y70 = yRsi(70);
      const y50 = yRsi(50);
      const y30 = yRsi(30);
      rsiGroup.appendChild(svgEl("rect", {
        x: padL,
        y: y70.toFixed(1),
        width: plotW,
        height: Math.max(0, y30 - y70).toFixed(1),
        fill: colors.rsiBand,
      }));
      for (const [val, y, dash] of [
        [70, y70, "2 3"],
        [50, y50, "2 5"],
        [30, y30, "2 3"],
      ]) {
        const ys = snapHalf(y);
        rsiGroup.appendChild(svgEl("line", {
          x1: padL,
          x2: axisX,
          y1: ys,
          y2: ys,
          stroke: colors.rsiLevel,
          "stroke-width": 1,
          "stroke-dasharray": dash,
          opacity: val === 50 ? 0.45 : 0.75,
        }));
      }
      for (const y of [rsiTop, rsiTop + rsiH]) {
        const ys = snapHalf(y);
        rsiGroup.appendChild(svgEl("line", {
          x1: padL,
          x2: axisX,
          y1: ys,
          y2: ys,
          stroke: colors.grid,
          "stroke-width": 1,
        }));
      }
      rsiGroup.appendChild(svgEl("text", {
        x: (axisX + 6).toFixed(1),
        y: (y70 + 3).toFixed(1),
        fill: colors.muted,
        "font-family": MONO_FONT,
        "font-size": 9,
      }, "70"));
      rsiGroup.appendChild(svgEl("text", {
        x: (axisX + 6).toFixed(1),
        y: (y30 + 3).toFixed(1),
        fill: colors.muted,
        "font-family": MONO_FONT,
        "font-size": 9,
      }, "30"));

      const rsiPts = [];
      let lastRsi = null;
      let lastRsiIdx = -1;
      for (let i = 0; i < rsiValues.length; i++) {
        if (rsiValues[i] === null) continue;
        lastRsi = rsiValues[i];
        lastRsiIdx = i;
        rsiPts.push(`${rsiPts.length ? "L" : "M"}${xCenter(i).toFixed(1)} ${yRsi(rsiValues[i]).toFixed(1)}`);
      }
      if (rsiPts.length) {
        rsiGroup.appendChild(svgEl("path", {
          d: rsiPts.join(" "),
          fill: "none",
          stroke: colors.rsiLine,
          "stroke-width": 1.35,
          "stroke-linejoin": "round",
          "stroke-linecap": "round",
        }));
        const dotColor = lastRsi >= 70 ? colors.down : lastRsi <= 30 ? colors.up : colors.rsiLine;
        rsiGroup.appendChild(svgEl("circle", {
          cx: xCenter(lastRsiIdx).toFixed(1),
          cy: yRsi(lastRsi).toFixed(1),
          r: 2.5,
          fill: dotColor,
        }));
      }
      const rsiLabel = lastRsi !== null ? `RSI14 ${Math.round(lastRsi)}` : "RSI14";
      rsiGroup.appendChild(svgEl("text", {
        x: padL + 3,
        y: rsiTop + 10,
        fill: colors.rsiLine,
        "font-family": MONO_FONT,
        "font-size": 9,
        opacity: 0.9,
      }, rsiLabel));
      svg.appendChild(rsiGroup);
    }

    // Candlesticks (vekar + kroppar) med nedtoning efter stop-out och reveal-klass vid utspelning.
    const candleGroup = svgEl("g", { "data-layer": "candles" });
    for (let i = 0; i < n; i++) {
      const up = puzzle.c[i] >= puzzle.o[i];
      const color = up ? colors.up : colors.down;
      const cx = xCenter(i);
      const yH = yPrice(puzzle.h[i]);
      const yL = yPrice(puzzle.l[i]);
      const yO = yPrice(puzzle.o[i]);
      const yC = yPrice(puzzle.c[i]);
      const postExit = stoppedPostExit(i);
      const isNewReveal = Boolean(animateLastCandle && i === n - 1 && i >= puzzle.visible);

      const target = postExit || isNewReveal
        ? svgEl("g", {
          class: isNewReveal ? "chart-candle-reveal" : null,
          opacity: postExit ? 0.38 : null,
          "data-post-exit": postExit ? "true" : null,
        })
        : candleGroup;

      target.appendChild(svgEl("line", {
        x1: cx.toFixed(1),
        x2: cx.toFixed(1),
        y1: yH.toFixed(1),
        y2: yL.toFixed(1),
        stroke: color,
        "stroke-width": 1.2,
      }));
      const bodyTop = Math.min(yO, yC);
      const bodyH = Math.max(1.5, Math.abs(yO - yC));
      const hollow = up && colors.hollowUp && candleW >= 3;
      target.appendChild(svgEl("rect", {
        x: (cx - candleW / 2).toFixed(1),
        y: bodyTop.toFixed(1),
        width: candleW,
        height: bodyH.toFixed(1),
        fill: hollow ? colors.panel : color,
        stroke: hollow ? color : null,
        "stroke-width": hollow ? 1.2 : null,
        "data-candle": i,
      }));
      if (target !== candleGroup) candleGroup.appendChild(target);
    }
    svg.appendChild(candleGroup);

    // Glidande medelvärden (EXAKT två [data-ma]-linjer: MA10 & MA20, strikt på 0..n-1).
    const ma10Values = computeSma(visCloses, 10);
    const ma20Values = computeSma(visCloses, 20);
    for (const [period, values, color] of [
      [10, ma10Values, colors.ma10],
      [20, ma20Values, colors.ma20],
    ]) {
      const points = [];
      for (let i = 0; i < values.length; i++) {
        if (values[i] === null) continue;
        points.push(`${points.length ? "L" : "M"}${xCenter(i).toFixed(1)} ${yPrice(values[i]).toFixed(1)}`);
      }
      if (points.length) {
        svg.appendChild(svgEl("path", {
          d: points.join(" "),
          fill: "none",
          stroke: color,
          "stroke-width": 1.5,
          "stroke-linejoin": "round",
          "stroke-linecap": "round",
          "data-ma": period,
        }));
      }
    }

    // Efter beslut: entry-markör, stopplinje, gap-koppling, utgångsdiamant, MFE/MAE och live R-HUD.
    let showExitLegend = false;
    if (outcome && choice !== "pass") {
      const stop = choice === "long" ? ENTRY - stopPct : ENTRY + stopPct;
      const hasExit = Number.isInteger(outcome.exitIndex) && Number.isFinite(outcome.exitPrice);
      const endIndex = hasExit ? Math.min(n - 1, outcome.exitIndex) : n - 1;
      const x0 = xCenter(puzzle.visible - 1);
      const x1 = xCenter(endIndex);
      const stopY = yPrice(stop);

      svg.appendChild(svgEl("line", {
        x1: x0.toFixed(1),
        x2: x1.toFixed(1),
        y1: snapHalf(entryY),
        y2: snapHalf(entryY),
        stroke: colors.muted,
        "stroke-width": 1.1,
        "stroke-dasharray": "2 3",
        "data-entry-line": "true",
      }));
      svg.appendChild(svgEl("line", {
        x1: x0.toFixed(1),
        x2: x1.toFixed(1),
        y1: snapHalf(stopY),
        y2: snapHalf(stopY),
        stroke: colors.stopActive,
        "stroke-width": 1.4,
        "stroke-dasharray": "5 4",
        "data-stop-line": "true",
        "data-stop-level": stop,
      }));

      // Entry-riktningspil vid beslutsdagens close (100).
      const dirSign = choice === "long" ? 1 : -1;
      const tipY = entryY - dirSign * 1.5;
      const baseY = entryY + dirSign * 6.5;
      svg.appendChild(svgEl("polygon", {
        points: `${x0.toFixed(1)},${tipY.toFixed(1)} ${(x0 - 4.5).toFixed(1)},${baseY.toFixed(1)} ${(x0 + 4.5).toFixed(1)},${baseY.toFixed(1)}`,
        fill: choice === "long" ? colors.up : colors.down,
        stroke: colors.bg,
        "stroke-width": 1,
        "data-entry-marker": choice,
      }));

      // Utgångsmarkering när exit-candlen är avslöjad.
      if (hasExit && n > outcome.exitIndex) {
        showExitLegend = true;
        const ex = xCenter(outcome.exitIndex);
        const ey = yPrice(outcome.exitPrice);
        const exitFill = outcome.r > 0 ? colors.up : outcome.r < 0 ? colors.down : colors.muted;

        // Gap-slippage-koppling från stoppnivån till faktiska öppningskursen.
        if (outcome.reason === "gap") {
          svg.appendChild(svgEl("line", {
            x1: ex.toFixed(1),
            x2: ex.toFixed(1),
            y1: stopY.toFixed(1),
            y2: ey.toFixed(1),
            stroke: colors.gapAccent,
            "stroke-width": 1.8,
            "stroke-dasharray": "2 2",
            "data-gap-connector": "true",
          }));
          svg.appendChild(svgEl("circle", {
            cx: ex.toFixed(1),
            cy: stopY.toFixed(1),
            r: 2.5,
            fill: colors.bg,
            stroke: colors.gapAccent,
            "stroke-width": 1.5,
          }));
        }

        // Stopp-träff-ring kring utgångsdiamanten.
        if (outcome.stopped) {
          svg.appendChild(svgEl("circle", {
            cx: ex.toFixed(1),
            cy: ey.toFixed(1),
            r: 10,
            fill: "none",
            stroke: outcome.reason === "gap" ? colors.gapAccent : colors.stopActive,
            "stroke-width": 1.5,
            opacity: 0.78,
            class: "chart-exit-ring",
          }));
        }

        const r = 6;
        svg.appendChild(svgEl("polygon", {
          points: `${ex.toFixed(1)},${(ey - r).toFixed(1)} ${(ex + r).toFixed(1)},${ey.toFixed(1)} ${ex.toFixed(1)},${(ey + r).toFixed(1)} ${(ex - r).toFixed(1)},${ey.toFixed(1)}`,
          fill: exitFill,
          stroke: colors.exitStroke,
          "stroke-width": 1.8,
          "data-exit": "true",
          "data-exit-index": outcome.exitIndex,
          "data-exit-price": outcome.exitPrice,
        }));

        // Höger-axelns utgångsprispiller.
        const exitPillY = Math.max(priceTop, Math.min(priceTop + priceH - 16, ey - 8));
        svg.appendChild(svgEl("rect", {
          x: (axisX + 2).toFixed(1),
          y: exitPillY.toFixed(1),
          width: (padR - 4).toFixed(1),
          height: 16,
          rx: 3,
          fill: exitFill,
          stroke: colors.bg,
          "stroke-width": 1,
          "data-exit-pill": "true",
        }));
        svg.appendChild(svgEl("text", {
          x: (axisX + 6).toFixed(1),
          y: (exitPillY + 11.5).toFixed(1),
          fill: "#ffffff",
          "font-family": MONO_FONT,
          "font-size": 10,
          "font-weight": "bold",
          "text-anchor": "start",
        }, formatTick(outcome.exitPrice)));
      }

      // MFE / MAE-markörer efter avslutad utspelning.
      if (n >= puzzle.o.length && excursion) {
        if (excursion.mfeIndex !== null) {
          const mx = xCenter(excursion.mfeIndex);
          const isLong = choice === "long";
          const my = isLong
            ? Math.max(priceTop + 6, yPrice(excursion.mfePrice) - 6)
            : Math.min(priceTop + priceH - 6, yPrice(excursion.mfePrice) + 6);
          svg.appendChild(svgEl("polygon", {
            points: isLong
              ? `${mx.toFixed(1)},${(my + 3).toFixed(1)} ${(mx - 3.5).toFixed(1)},${(my - 2.5).toFixed(1)} ${(mx + 3.5).toFixed(1)},${(my - 2.5).toFixed(1)}`
              : `${mx.toFixed(1)},${(my - 3).toFixed(1)} ${(mx - 3.5).toFixed(1)},${(my + 2.5).toFixed(1)} ${(mx + 3.5).toFixed(1)},${(my + 2.5).toFixed(1)}`,
            fill: colors.up,
            "data-mfe-marker": "true",
            "data-mfe-index": excursion.mfeIndex,
          }));
        }
        if (excursion.maeIndex !== null && (!outcome.stopped || excursion.maeIndex !== outcome.exitIndex)) {
          const ax = xCenter(excursion.maeIndex);
          const isLong = choice === "long";
          const ay = isLong
            ? Math.min(priceTop + priceH - 6, yPrice(excursion.maePrice) + 6)
            : Math.max(priceTop + 6, yPrice(excursion.maePrice) - 6);
          svg.appendChild(svgEl("polygon", {
            points: isLong
              ? `${ax.toFixed(1)},${(ay - 3).toFixed(1)} ${(ax - 3.5).toFixed(1)},${(ay + 2.5).toFixed(1)} ${(ax + 3.5).toFixed(1)},${(ay + 2.5).toFixed(1)}`
              : `${ax.toFixed(1)},${(ay + 3).toFixed(1)} ${(ax - 3.5).toFixed(1)},${(ay - 2.5).toFixed(1)} ${(ax + 3.5).toFixed(1)},${(ay - 2.5).toFixed(1)}`,
            fill: colors.down,
            "data-mae-marker": "true",
            "data-mae-index": excursion.maeIndex,
          }));
        }
      }
    }

    // Flytande Live R-HUD i utfallszonen (under utspelning och efter facit).
    if (outcome && n > puzzle.visible) {
      const stepIdx = n - 1;
      const outcomeDay = stepIdx - puzzle.visible + 1;
      const hasExitedNow = choice !== "pass" && Number.isInteger(outcome.exitIndex) && stepIdx >= outcome.exitIndex;
      const liveR = excursion
        ? excursion.dailyR[Math.max(0, Math.min(excursion.dailyR.length - 1, stepIdx - puzzle.visible))]
        : (choice === "pass" ? 0 : outcome.r);

      let hudText;
      let hudColor;
      if (choice === "pass") {
        hudText = `Dag ${outcomeDay}/10 · Avstå 0.0R`;
        hudColor = colors.muted;
      } else if (hasExitedNow) {
        if (outcome.reason === "gap") {
          hudText = `GAP ${formatRCompact(outcome.r)}`;
          hudColor = colors.gapAccent;
        } else if (outcome.reason === "stop") {
          hudText = `STOPPAD ${formatRCompact(outcome.r)}`;
          hudColor = colors.stopActive;
        } else {
          hudText = `STÄNGNING ${formatRCompact(outcome.r)}`;
          hudColor = outcome.r > 0 ? colors.up : outcome.r < 0 ? colors.down : colors.muted;
        }
      } else {
        hudText = `Dag ${outcomeDay} · ${formatRCompact(liveR)}`;
        hudColor = liveR > 0 ? colors.up : liveR < 0 ? colors.down : colors.muted;
      }

      // Placera HUD-pillret smart så det inte krockar med utfallscandles i övre högra hörnet.
      let topOccupied = false;
      for (let i = puzzle.visible; i < n; i++) {
        if (yPrice(puzzle.h[i]) < priceTop + 34) {
          topOccupied = true;
          break;
        }
      }
      const hudH = 22;
      const hudW = Math.min(plotW - 12, Math.max(96, Math.round(hudText.length * 6.8 + 18)));
      const hudX = Math.max(padL + 6, axisX - hudW - 6);
      const hudY = topOccupied ? priceTop + priceH - hudH - 6 : priceTop + 6;
      const hudGroup = svgEl("g", { "data-live-hud": "true" });
      hudGroup.appendChild(svgEl("rect", {
        x: hudX.toFixed(1),
        y: hudY.toFixed(1),
        width: hudW,
        height: hudH,
        rx: 5,
        fill: colors.hudBg,
        stroke: hudColor,
        "stroke-width": 1.2,
      }));
      hudGroup.appendChild(svgEl("text", {
        x: (hudX + hudW / 2).toFixed(1),
        y: (hudY + 14.5).toFixed(1),
        fill: hudColor,
        "font-family": MONO_FONT,
        "font-size": 10.5,
        "font-weight": "bold",
        "text-anchor": "middle",
      }, hudText));
      svg.appendChild(hudGroup);
    }

    // Teckenförklaring i toppremsan — MA10, MA20 och Vol20 syns även på 358px mobil.
    const legend = svgEl("g", {
      class: "chart-legend",
      "clip-path": `url(#${headerClipId})`,
    });
    const compactLegend = width < 430;
    let lx = padL;
    const ly = 16;
    const stepMa = compactLegend ? 48 : 56;
    for (const [label, color] of [["MA10", colors.ma10], ["MA20", colors.ma20]]) {
      legend.appendChild(svgEl("line", {
        x1: lx,
        x2: lx + 10,
        y1: ly - 3,
        y2: ly - 3,
        stroke: color,
        "stroke-width": 2,
      }));
      legend.appendChild(svgEl("text", {
        x: lx + 14,
        y: ly,
        fill: colors.muted,
        "font-size": compactLegend ? 9.5 : 10.5,
        class: "legend-label",
      }, label));
      lx += stepMa;
    }
    legend.appendChild(svgEl("line", {
      x1: lx,
      x2: lx + 10,
      y1: ly - 3,
      y2: ly - 3,
      stroke: colors.volMa,
      "stroke-width": 1.3,
    }));
    legend.appendChild(svgEl("text", {
      x: lx + 14,
      y: ly,
      fill: colors.muted,
      "font-size": compactLegend ? 9.5 : 10.5,
      class: "legend-label",
    }, "Vol20"));
    lx += compactLegend ? 46 : 54;

    if (ind.bb && lx + 34 < width - 10) {
      legend.appendChild(svgEl("line", {
        x1: lx,
        x2: lx + 10,
        y1: ly - 3,
        y2: ly - 3,
        stroke: colors.bbLine,
        "stroke-width": 1.3,
        "stroke-dasharray": "3 2",
      }));
      legend.appendChild(svgEl("text", {
        x: lx + 14,
        y: ly,
        fill: colors.muted,
        "font-size": compactLegend ? 9.5 : 10.5,
        class: "legend-label",
      }, "BB"));
      lx += compactLegend ? 32 : 38;
    }
    if (showExitLegend && lx + 56 < width - 6) {
      const dx = lx + 4;
      const dy = ly - 3;
      const exitFill = outcome && outcome.r > 0 ? colors.up : outcome && outcome.r < 0 ? colors.down : colors.muted;
      legend.appendChild(svgEl("polygon", {
        points: `${dx},${dy - 4} ${dx + 4},${dy} ${dx},${dy + 4} ${dx - 4},${dy}`,
        fill: exitFill,
        stroke: colors.exitStroke,
        "stroke-width": 1.3,
      }));
      legend.appendChild(svgEl("text", {
        x: dx + 9,
        y: ly,
        fill: colors.muted,
        "font-size": compactLegend ? 9.5 : 10.5,
        class: "legend-label",
      }, "Utgång"));
    }
    svg.appendChild(legend);

    // OHLCV-avläsning i toppremsan (klippt mot högerkanten för att aldrig flöda över 390px).
    const readoutWrap = svgEl("g", { "clip-path": `url(#${headerClipId})` });
    const readout = svgEl("text", {
      x: padL,
      y: ly,
      fill: colors.text,
      "font-family": MONO_FONT,
      "font-size": width < 400 ? 9 : width < 520 ? 9.5 : 10.5,
      class: "chart-readout hidden",
      "data-crosshair-readout": "true",
    });
    readoutWrap.appendChild(readout);
    svg.appendChild(readoutWrap);

    // Mätlinjal (click-drag pris/R-mätare, strikt klampad till visade candles 0..n-1).
    const rulerGroup = svgEl("g", {
      class: "chart-ruler hidden",
      "data-ruler": "true",
    });
    const rulerRect = svgEl("rect", {
      x: padL,
      y: priceTop,
      width: 0,
      height: 0,
      fill: colors.rulerFill,
      stroke: colors.rulerStroke,
      "stroke-width": 1,
      "stroke-dasharray": "3 2",
    });
    const rulerDiag = svgEl("line", {
      x1: padL,
      y1: priceTop,
      x2: padL,
      y2: priceTop,
      stroke: colors.rulerStroke,
      "stroke-width": 1.2,
    });
    const rulerStartDot = svgEl("circle", { cx: padL, cy: priceTop, r: 2.8, fill: colors.rulerStroke });
    const rulerEndDot = svgEl("circle", { cx: padL, cy: priceTop, r: 2.8, fill: colors.rulerStroke });
    const rulerPillBg = svgEl("rect", {
      x: padL,
      y: priceTop,
      width: 110,
      height: 18,
      rx: 4,
      fill: colors.hudBg,
      stroke: colors.rulerStroke,
      "stroke-width": 1,
    });
    const rulerPillTxt = svgEl("text", {
      x: padL + 55,
      y: priceTop + 12.5,
      fill: colors.textStrong,
      "font-family": MONO_FONT,
      "font-size": 10,
      "font-weight": "bold",
      "text-anchor": "middle",
    });
    rulerGroup.append(rulerRect, rulerDiag, rulerStartDot, rulerEndDot, rulerPillBg, rulerPillTxt);
    svg.appendChild(rulerGroup);

    // Interaktivt fri-Y-hårkors + candle-snap för redan visade candles (0..n-1).
    const crosshairGroup = svgEl("g", {
      class: "chart-crosshair hidden",
      "data-crosshair": "true",
    });
    const candleHighlight = svgEl("rect", {
      x: padL,
      y: priceTop,
      width: slotW.toFixed(1),
      height: bottomPaneEnd - priceTop,
      fill: colors.crosshairBand,
    });
    const vLine = svgEl("line", {
      x1: padL,
      x2: padL,
      y1: priceTop,
      y2: bottomPaneEnd,
      stroke: colors.crosshair,
      "stroke-width": 1,
      "stroke-dasharray": "3 3",
    });
    const hLine = svgEl("line", {
      x1: padL,
      x2: axisX,
      y1: priceTop,
      y2: priceTop,
      stroke: colors.crosshair,
      "stroke-width": 1,
      "stroke-dasharray": "3 3",
    });
    const priceTagBg = svgEl("rect", {
      x: (axisX + 2).toFixed(1),
      y: priceTop,
      width: (padR - 4).toFixed(1),
      height: 16,
      rx: 3,
      fill: colors.bg,
      stroke: colors.divider,
      "stroke-width": 1,
    });
    const priceTagTxt = svgEl("text", {
      x: (axisX + 6).toFixed(1),
      y: priceTop + 11.5,
      fill: colors.text,
      "font-family": MONO_FONT,
      "font-size": 10,
      "text-anchor": "start",
    });
    const dayTagBg = svgEl("rect", {
      x: padL,
      y: height - 18,
      width: 42,
      height: 15,
      rx: 3,
      fill: colors.bg,
      stroke: colors.divider,
      "stroke-width": 1,
    });
    const dayTagTxt = svgEl("text", {
      x: padL + 21,
      y: height - 7,
      fill: colors.text,
      "font-family": MONO_FONT,
      "font-size": 9.5,
      "text-anchor": "middle",
    });
    const dot = svgEl("circle", {
      cx: padL,
      cy: priceTop,
      r: 3,
      fill: colors.textStrong,
      stroke: colors.bg,
      "stroke-width": 1.5,
    });
    crosshairGroup.append(candleHighlight, vLine, hLine, priceTagBg, priceTagTxt, dayTagBg, dayTagTxt, dot);
    svg.appendChild(crosshairGroup);

    if (interactive && n > 0) {
      let chartHoverSide = null;
      const rulerState = {
        dragging: false,
        moved: false,
        pinned: false,
        wasPinned: false,
        startX: 0,
        startY: 0,
        startIdx: 0,
        startPrice: ENTRY,
      };

      const hideRuler = () => {
        rulerState.dragging = false;
        rulerState.moved = false;
        rulerState.pinned = false;
        rulerGroup.classList.add("hidden");
      };

      const updateRuler = (endIdx, endPrice) => {
        const clampedEnd = Math.max(0, Math.min(n - 1, endIdx));
        const x1 = xCenter(rulerState.startIdx);
        const y1 = Math.max(priceTop, Math.min(priceTop + priceH, yPrice(rulerState.startPrice)));
        const x2 = xCenter(clampedEnd);
        const y2 = Math.max(priceTop, Math.min(priceTop + priceH, yPrice(endPrice)));
        const positive = endPrice >= rulerState.startPrice;
        const fill = positive ? colors.rulerFill : colors.rulerNegFill;
        const stroke = positive ? colors.rulerStroke : colors.rulerNegStroke;

        rulerRect.setAttribute("x", Math.min(x1, x2).toFixed(1));
        rulerRect.setAttribute("y", Math.min(y1, y2).toFixed(1));
        rulerRect.setAttribute("width", Math.max(2, Math.abs(x2 - x1)).toFixed(1));
        rulerRect.setAttribute("height", Math.max(2, Math.abs(y2 - y1)).toFixed(1));
        rulerRect.setAttribute("fill", fill);
        rulerRect.setAttribute("stroke", stroke);

        rulerDiag.setAttribute("x1", x1.toFixed(1));
        rulerDiag.setAttribute("y1", y1.toFixed(1));
        rulerDiag.setAttribute("x2", x2.toFixed(1));
        rulerDiag.setAttribute("y2", y2.toFixed(1));
        rulerDiag.setAttribute("stroke", stroke);

        rulerStartDot.setAttribute("cx", x1.toFixed(1));
        rulerStartDot.setAttribute("cy", y1.toFixed(1));
        rulerStartDot.setAttribute("fill", stroke);
        rulerEndDot.setAttribute("cx", x2.toFixed(1));
        rulerEndDot.setAttribute("cy", y2.toFixed(1));
        rulerEndDot.setAttribute("fill", stroke);

        const pctDiff = rulerState.startPrice > 0
          ? ((endPrice - rulerState.startPrice) / rulerState.startPrice) * 100 : 0;
        const activeStop = Number.isFinite(stopPct) && stopPct > 0 ? stopPct : 5;
        const rDiff = (endPrice - rulerState.startPrice) / activeStop;
        const bars = Math.abs(clampedEnd - rulerState.startIdx);
        const text = `${pctDiff >= 0 ? "+" : ""}${pctDiff.toFixed(1)}% · ${formatRCompact(rDiff)} · ${bars}d`;
        const pillW = Math.max(96, Math.round(text.length * 6.4 + 14));
        const midX = (x1 + x2) / 2;
        const pillX = Math.max(padL + 4, Math.min(axisX - pillW - 4, midX - pillW / 2));
        const topY = Math.min(y1, y2);
        const pillY = topY - 22 >= priceTop + 2 ? topY - 22 : Math.min(priceTop + priceH - 20, Math.max(y1, y2) + 4);

        rulerPillBg.setAttribute("x", pillX.toFixed(1));
        rulerPillBg.setAttribute("y", pillY.toFixed(1));
        rulerPillBg.setAttribute("width", pillW);
        rulerPillBg.setAttribute("stroke", stroke);
        rulerPillTxt.setAttribute("x", (pillX + pillW / 2).toFixed(1));
        rulerPillTxt.setAttribute("y", (pillY + 12.5).toFixed(1));
        rulerPillTxt.textContent = text;
        rulerGroup.classList.remove("hidden");
      };

      const setOutcomeHover = (nextSide) => {
        if (nextSide === chartHoverSide) return;
        chartHoverSide = nextSide;
        renderPreviewLayer(chartHoverSide || highlightSide);
        if (typeof onHoverChoice === "function") {
          onHoverChoice(chartHoverSide);
        }
      };

      const showIndex = (idx, pointerY) => {
        const clamped = Math.max(0, Math.min(n - 1, idx));
        const cx = xCenter(clamped);
        const close = puzzle.c[clamped];
        const cy = yPrice(close);
        const inPricePane = Number.isFinite(pointerY) && pointerY >= priceTop && pointerY <= priceTop + priceH;
        const hy = inPricePane ? pointerY : cy;
        const hoverPrice = inPricePane ? priceAtY(pointerY) : close;

        candleHighlight.setAttribute("x", (cx - slotW / 2).toFixed(1));
        vLine.setAttribute("x1", cx.toFixed(1));
        vLine.setAttribute("x2", cx.toFixed(1));
        hLine.setAttribute("y1", hy.toFixed(1));
        hLine.setAttribute("y2", hy.toFixed(1));
        dot.setAttribute("cx", cx.toFixed(1));
        dot.setAttribute("cy", cy.toFixed(1));

        const tagY = Math.max(priceTop, Math.min(priceTop + priceH - 16, hy - 8));
        priceTagBg.setAttribute("y", tagY.toFixed(1));
        priceTagTxt.setAttribute("y", (tagY + 11.5).toFixed(1));
        priceTagTxt.textContent = formatTick(hoverPrice);

        const relDay = clamped - (puzzle.visible - 1);
        const dayStr = relDay === 0 ? "Beslut" : relDay > 0 ? `+${relDay}d` : `${relDay}d`;
        const dayW = dayStr.length > 4 ? 46 : 36;
        const dayX = Math.max(padL, Math.min(axisX - dayW, cx - dayW / 2));
        dayTagBg.setAttribute("x", dayX.toFixed(1));
        dayTagBg.setAttribute("width", dayW);
        dayTagTxt.setAttribute("x", (dayX + dayW / 2).toFixed(1));
        dayTagTxt.textContent = dayStr;

        const diffPct = close - ENTRY;
        const diffStr = `${diffPct >= 0 ? "+" : ""}${formatNum(diffPct)}%`;
        const vVal = puzzle.v[clamped];
        const vAvg = volMa[clamped];
        const volPart = vAvg && vAvg > 0
          ? ` V ${(vVal / vAvg).toFixed(1)}×`
          : ` V ${Math.round(vVal)}`;
        const liveTradePart = excursion && clamped >= puzzle.visible && choice !== "pass"
          ? ` · ${formatRCompact(excursion.dailyR[clamped - puzzle.visible])}`
          : "";

        if (width < 410) {
          readout.textContent =
            `${dayStr} C ${formatNum(close)} (${diffStr}) H ${formatNum(puzzle.h[clamped])} L ${formatNum(puzzle.l[clamped])}${volPart}${liveTradePart}`;
        } else if (width < 600) {
          readout.textContent =
            `${dayStr} · O ${formatNum(puzzle.o[clamped])} H ${formatNum(puzzle.h[clamped])} L ${formatNum(puzzle.l[clamped])} C ${formatNum(close)} (${diffStr}) ·${volPart}${liveTradePart}`;
        } else {
          const ma10 = ma10Values[clamped];
          const ma20 = ma20Values[clamped];
          const maPart =
            (ma10 !== null ? ` · MA10 ${formatNum(ma10)}` : "") +
            (ma20 !== null ? ` · MA20 ${formatNum(ma20)}` : "");
          const rsiPart = rsiValues && rsiValues[clamped] !== null
            ? ` · RSI ${Math.round(rsiValues[clamped])}` : "";
          readout.textContent =
            `${dayStr} · O ${formatNum(puzzle.o[clamped])} H ${formatNum(puzzle.h[clamped])} L ${formatNum(puzzle.l[clamped])} C ${formatNum(close)} (${diffStr}) ·${volPart}${maPart}${rsiPart}${liveTradePart}`;
        }
        legend.classList.add("hidden");
        readout.classList.remove("hidden");
        crosshairGroup.classList.remove("hidden");
      };

      const hideCrosshair = () => {
        crosshairGroup.classList.add("hidden");
        readout.classList.add("hidden");
        legend.classList.remove("hidden");
      };

      const coordsFromEvent = (event) => {
        const box = svg.getBoundingClientRect();
        if (!box.width || !box.height) return null;
        return {
          x: ((event.clientX - box.left) / box.width) * width,
          y: ((event.clientY - box.top) / box.height) * height,
        };
      };

      const onPointerMove = (event) => {
        const pt = coordsFromEvent(event);
        if (!pt) return;

        if (rulerState.dragging) {
          if (!rulerState.moved && Math.hypot(pt.x - rulerState.startX, pt.y - rulerState.startY) >= 8) {
            rulerState.moved = true;
            rulerState.pinned = true;
          }
          if (rulerState.moved) {
            const clampedY = Math.max(priceTop, Math.min(priceTop + priceH, pt.y));
            const rawIdx = Math.floor((pt.x - padL) / slotW);
            updateRuler(Math.max(0, Math.min(n - 1, rawIdx)), priceAtY(clampedY));
          }
        }

        // Hover i utfallszonen före beslut visar live Long/Short risk-reward direkt i charten.
        if (activePreview !== null && pt.x >= dividerX && pt.x <= axisX &&
            pt.y >= priceTop && pt.y <= priceTop + priceH) {
          hideCrosshair();
          setOutcomeHover(pt.y <= entryY ? "long" : "short");
          return;
        }
        if (chartHoverSide !== null) {
          setOutcomeHover(null);
        }

        if (pt.x < padL - slotW * 0.5 || pt.x > axisX) {
          hideCrosshair();
          return;
        }
        const idx = Math.floor((pt.x - padL) / slotW);
        if (idx < 0 || idx >= n) {
          hideCrosshair();
          return;
        }
        showIndex(idx, pt.y);
      };

      const onPointerDown = (event) => {
        const pt = coordsFromEvent(event);
        if (!pt) return;
        const idx = Math.floor((pt.x - padL) / slotW);

        if (event.pointerType === "mouse" && event.button === 0 &&
            pt.y >= priceTop && pt.y <= priceTop + priceH && idx >= 0 && idx < n) {
          const wasPinned = rulerState.pinned;
          rulerState.dragging = true;
          rulerState.moved = false;
          rulerState.startX = pt.x;
          rulerState.startY = pt.y;
          rulerState.startIdx = idx;
          rulerState.startPrice = priceAtY(pt.y);
          if (wasPinned) rulerState.wasPinned = true;
          else rulerState.wasPinned = false;
        } else if (rulerState.pinned) {
          hideRuler();
        }

        if (idx >= 0 && idx < n) {
          showIndex(idx, pt.y);
        }
      };

      const onPointerUp = () => {
        if (!rulerState.dragging) return;
        const hadDrag = rulerState.moved;
        const wasPinned = rulerState.wasPinned;
        rulerState.dragging = false;
        rulerState.moved = false;
        rulerState.wasPinned = false;
        if (!hadDrag && wasPinned) hideRuler();
      };

      const onPointerLeave = () => {
        hideCrosshair();
        if (chartHoverSide !== null) setOutcomeHover(null);
      };

      const onOutsidePointerDown = (event) => {
        if (!svg.contains(event.target)) {
          hideCrosshair();
          if (rulerState.pinned) hideRuler();
          if (chartHoverSide !== null) setOutcomeHover(null);
        }
      };

      const onKeyDown = (event) => {
        if (event.key === "Escape" && rulerState.pinned) hideRuler();
      };

      svg.addEventListener("pointermove", onPointerMove);
      svg.addEventListener("pointerdown", onPointerDown);
      svg.addEventListener("pointerleave", onPointerLeave);
      svg.addEventListener("pointercancel", onPointerLeave);
      window.addEventListener("pointerup", onPointerUp);
      document.addEventListener("pointerdown", onOutsidePointerDown);
      document.addEventListener("keydown", onKeyDown);
      if (record) {
        record.cleanup = () => {
          window.removeEventListener("pointerup", onPointerUp);
          document.removeEventListener("pointerdown", onOutsidePointerDown);
          document.removeEventListener("keydown", onKeyDown);
        };
      }
    }

    container.replaceChildren(svg);
  }

  // Stegvis utspelning med variabel rytm (~165 ms/candle, ~320 ms dramapaus vid stopp/gap).
  function playOutcome({
    container,
    puzzle,
    choice,
    stopPct = 5,
    outcome,
    renderOpts = {},
    onStep = null,
    onComplete = null,
  }) {
    const IND = root.ChartleIndicators || null;
    const excursion = IND ? IND.tradeExcursion(puzzle, choice, stopPct, outcome) : null;
    const totalLen = puzzle.o.length;
    const vis = puzzle.visible;
    const totalSteps = Math.max(0, totalLen - vis);

    let timer = null;
    let finished = false;
    let cancelled = false;
    let currentN = vis;
    let prevR = 0;

    const reducedMotion = typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const complete = (skipped) => {
      if (finished || cancelled) return;
      finished = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      render(container, {
        ...renderOpts,
        puzzle,
        n: totalLen,
        choice,
        stopPct,
        outcome,
        previewStop: null,
        highlightSide: null,
        interactive: true,
        animateLastCandle: false,
      });
      if (typeof onComplete === "function") {
        onComplete({ outcome, excursion, skipped });
      }
    };

    const tick = () => {
      if (finished || cancelled) return;
      currentN += 1;
      if (currentN >= totalLen) {
        // Sista candlen triggar också onStep innan slutförande så HUD/ljud följer med.
        const step = totalSteps;
        const candleIndex = totalLen - 1;
        const liveR = excursion ? excursion.dailyR[totalSteps - 1] : (choice === "pass" ? 0 : outcome.r);
        const stoppedHere = Boolean(choice !== "pass" && outcome?.stopped && outcome.exitIndex === candleIndex);
        if (typeof onStep === "function") {
          onStep({
            step,
            totalSteps,
            candleIndex,
            liveR,
            prevR,
            rDelta: liveR - prevR,
            stoppedHere,
            isGap: stoppedHere && outcome.reason === "gap",
            exited: choice !== "pass" && Number.isInteger(outcome?.exitIndex) && candleIndex >= outcome.exitIndex,
          });
        }
        complete(false);
        return;
      }

      const step = currentN - vis;
      const candleIndex = currentN - 1;
      const liveR = excursion
        ? excursion.dailyR[Math.max(0, Math.min(excursion.dailyR.length - 1, step - 1))]
        : (choice === "pass" ? 0 : outcome.r);
      const stoppedHere = Boolean(choice !== "pass" && outcome?.stopped && outcome.exitIndex === candleIndex);
      const afterStop = Boolean(choice !== "pass" && outcome?.stopped && Number.isInteger(outcome.exitIndex) && candleIndex > outcome.exitIndex);

      render(container, {
        ...renderOpts,
        puzzle,
        n: currentN,
        choice,
        stopPct,
        outcome,
        previewStop: null,
        highlightSide: null,
        interactive: false,
        animateLastCandle: true,
      });

      if (typeof onStep === "function") {
        onStep({
          step,
          totalSteps,
          candleIndex,
          liveR,
          prevR,
          rDelta: liveR - prevR,
          stoppedHere,
          isGap: stoppedHere && outcome.reason === "gap",
          exited: choice !== "pass" && Number.isInteger(outcome?.exitIndex) && candleIndex >= outcome.exitIndex,
        });
      }
      prevR = liveR;

      const delay = stoppedHere ? 320 : afterStop ? 125 : 165;
      timer = setTimeout(tick, delay);
    };

    if (reducedMotion || totalSteps === 0) {
      complete(true);
    } else {
      timer = setTimeout(tick, 140);
    }

    return {
      skip() { complete(true); },
      cancel() {
        cancelled = true;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
      },
    };
  }

  // Kompakt SVG-kurva (ackumulerad R) för de senaste 30 speldagarna i statistikpanelen.
  // Stödjer både options-objekt ({ colorblind, theme }) och boolean (colorblind).
  function renderSparkline(container, points, options = {}) {
    const opts = typeof options === "boolean" ? { colorblind: options } : (options || {});
    const colors = paletteFor(opts);
    if (!Array.isArray(points) || points.length < 2) {
      container.replaceChildren();
      return;
    }
    const width = 360;
    const height = 104;
    const padL = 36;
    const padR = 10;
    const padT = 18;
    const padB = 18;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;

    const ys = points.map((p) => p.cumR);
    const min = Math.min(0, ...ys);
    const max = Math.max(0, ...ys);
    const span = Math.max(max - min, 1);
    const yAt = (v) => padT + ((max - v) / span) * plotH;
    const xAt = (i) => padL + (i / (points.length - 1)) * plotW;

    const svg = svgEl("svg", {
      class: "sparkline-svg",
      viewBox: `0 0 ${width} ${height}`,
      role: "img",
      "aria-label": `Utveckling över senaste ${points.length} speldagarna`,
    });

    const zeroY = yAt(0);
    const defs = svgEl("defs");
    const posClipId = nextUid("spark-pos");
    const negClipId = nextUid("spark-neg");
    const posClip = svgEl("clipPath", { id: posClipId });
    posClip.appendChild(svgEl("rect", {
      x: padL,
      y: padT,
      width: plotW,
      height: Math.max(0, zeroY - padT),
    }));
    const negClip = svgEl("clipPath", { id: negClipId });
    negClip.appendChild(svgEl("rect", {
      x: padL,
      y: zeroY,
      width: plotW,
      height: Math.max(0, padT + plotH - zeroY),
    }));
    defs.append(posClip, negClip);
    svg.appendChild(defs);

    // Delad grön/röd ytfyllnad mot nollnivån.
    const linePts = points.map((p, i) => `${xAt(i).toFixed(1)} ${yAt(p.cumR).toFixed(1)}`);
    const areaD = `M${padL.toFixed(1)} ${zeroY.toFixed(1)} L${linePts.join(" L")} L${(padL + plotW).toFixed(1)} ${zeroY.toFixed(1)} Z`;
    svg.appendChild(svgEl("path", {
      d: areaD,
      fill: colors.ribbonPos,
      "clip-path": `url(#${posClipId})`,
    }));
    svg.appendChild(svgEl("path", {
      d: areaD,
      fill: colors.ribbonNeg,
      "clip-path": `url(#${negClipId})`,
    }));

    // Nollinje och Y-etiketter.
    svg.appendChild(svgEl("line", {
      x1: padL,
      x2: padL + plotW,
      y1: snapHalf(zeroY),
      y2: snapHalf(zeroY),
      stroke: colors.divider,
      "stroke-width": 1,
      "stroke-dasharray": "3 3",
    }));
    const yLabels = [[max, padT + 4]];
    if (min < 0 && max > 0) yLabels.push([0, zeroY + 3]);
    if (min !== max) yLabels.push([min, padT + plotH]);
    for (const [val, y] of yLabels) {
      svg.appendChild(svgEl("text", {
        x: padL - 5,
        y: Math.max(padT + 3, Math.min(height - padB, y)).toFixed(1),
        fill: colors.muted,
        "font-family": MONO_FONT,
        "font-size": 9.5,
        "text-anchor": "end",
      }, `${val > 0 ? "+" : ""}${Math.round(val)}R`));
    }

    const last = points[points.length - 1];
    const lineColor = last.cumR >= 0 ? colors.up : colors.down;
    const d = points
      .map((p, i) => `${i ? "L" : "M"}${xAt(i).toFixed(1)} ${yAt(p.cumR).toFixed(1)}`)
      .join(" ");
    svg.appendChild(svgEl("path", {
      d,
      fill: "none",
      stroke: lineColor,
      "stroke-width": 2,
      "stroke-linejoin": "round",
      "stroke-linecap": "round",
    }));

    // Topp- och bottenmarkeringar (peak / trough).
    let peakIdx = 0;
    let troughIdx = 0;
    for (let i = 1; i < points.length; i++) {
      if (points[i].cumR > points[peakIdx].cumR) peakIdx = i;
      if (points[i].cumR < points[troughIdx].cumR) troughIdx = i;
    }
    if (peakIdx > 0 && peakIdx < points.length - 1 && points[peakIdx].cumR > 0) {
      svg.appendChild(svgEl("circle", {
        cx: xAt(peakIdx).toFixed(1),
        cy: yAt(points[peakIdx].cumR).toFixed(1),
        r: 2.8,
        fill: colors.up,
        stroke: colors.bg,
        "stroke-width": 1,
        "data-sparkline-peak": "true",
      }));
    }
    if (troughIdx > 0 && troughIdx < points.length - 1 && points[troughIdx].cumR < points[peakIdx].cumR) {
      svg.appendChild(svgEl("circle", {
        cx: xAt(troughIdx).toFixed(1),
        cy: yAt(points[troughIdx].cumR).toFixed(1),
        r: 2.8,
        fill: colors.down,
        stroke: colors.bg,
        "stroke-width": 1,
        "data-sparkline-trough": "true",
      }));
    }

    svg.appendChild(svgEl("circle", {
      cx: xAt(points.length - 1).toFixed(1),
      cy: yAt(last.cumR).toFixed(1),
      r: 3.5,
      fill: lineColor,
    }));

    const defaultLabel = `Perioden: ${formatRCompact(last.cumR)}`;
    const summaryLabel = svgEl("text", {
      x: padL + plotW,
      y: 11,
      fill: lineColor,
      "font-family": MONO_FONT,
      "font-size": 10,
      "font-weight": "bold",
      "text-anchor": "end",
      "data-sparkline-readout": "true",
    }, defaultLabel);
    svg.appendChild(summaryLabel);

    const hoverLine = svgEl("line", {
      x1: padL,
      x2: padL,
      y1: padT,
      y2: padT + plotH,
      stroke: colors.crosshair,
      "stroke-width": 1,
      "stroke-dasharray": "2 2",
      class: "hidden",
    });
    const hoverDot = svgEl("circle", {
      cx: xAt(points.length - 1).toFixed(1),
      cy: yAt(last.cumR).toFixed(1),
      r: 4,
      fill: colors.textStrong,
      stroke: colors.bg,
      "stroke-width": 1.5,
      class: "hidden",
    });
    svg.append(hoverLine, hoverDot);

    svg.appendChild(svgEl("text", {
      x: padL,
      y: height - 4,
      fill: colors.muted,
      "font-family": MONO_FONT,
      "font-size": 9.5,
      "text-anchor": "start",
    }, `#${points[0].day}`));
    svg.appendChild(svgEl("text", {
      x: padL + plotW,
      y: height - 4,
      fill: colors.muted,
      "font-family": MONO_FONT,
      "font-size": 9.5,
      "text-anchor": "end",
    }, `#${last.day}`));

    const onMove = (event) => {
      const box = svg.getBoundingClientRect();
      if (!box.width) return;
      const x = ((event.clientX - box.left) / box.width) * width;
      const ratio = Math.max(0, Math.min(1, (x - padL) / plotW));
      const idx = Math.round(ratio * (points.length - 1));
      const p = points[idx];
      const hx = xAt(idx).toFixed(1);
      hoverLine.setAttribute("x1", hx);
      hoverLine.setAttribute("x2", hx);
      hoverLine.classList.remove("hidden");
      hoverDot.setAttribute("cx", hx);
      hoverDot.setAttribute("cy", yAt(p.cumR).toFixed(1));
      hoverDot.classList.remove("hidden");
      const dayPart = Number.isFinite(p.dayR) ? ` (${formatRCompact(p.dayR)})` : "";
      summaryLabel.textContent = `#${p.day}${dayPart} · ack. ${formatRCompact(p.cumR)}`;
    };
    const onLeave = () => {
      hoverLine.classList.add("hidden");
      hoverDot.classList.add("hidden");
      summaryLabel.textContent = defaultLabel;
    };
    svg.addEventListener("pointermove", onMove);
    svg.addEventListener("pointerdown", onMove);
    svg.addEventListener("pointerleave", onLeave);
    svg.addEventListener("pointercancel", onLeave);

    container.replaceChildren(svg);
  }

  function render(container, spec) {
    let record = instances.get(container);
    if (!record) {
      let lastW = Math.round(container.clientWidth);
      let lastH = Math.round(container.clientHeight);
      record = { spec, observer: null, cleanup: null };
      if (typeof ResizeObserver === "function") {
        record.observer = new ResizeObserver(() => {
          const w = Math.round(container.clientWidth);
          const h = Math.round(container.clientHeight);
          if ((w !== lastW || h !== lastH) && w > 0 && h > 0) {
            lastW = w;
            lastH = h;
            if (record.spec) draw(container, record.spec, record);
          }
        });
        record.observer.observe(container);
      }
      instances.set(container, record);
    }
    record.spec = spec;
    draw(container, spec, record);
  }

  function destroy(container) {
    const record = instances.get(container);
    if (record) {
      cleanupListeners(record);
      if (record.observer) record.observer.disconnect();
      instances.delete(container);
    }
  }

  const api = { render, destroy, renderSparkline, playOutcome };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ChartleChart = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
