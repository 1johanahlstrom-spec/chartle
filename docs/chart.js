// Lättviktig SVG-diagramritare utan externa beroenden eller inline-stilar.
// Ersätter fulla Plotly (4,4 MB) och låter CSP stänga 'unsafe-inline' helt.
(function (root) {
  "use strict";

  const SVG_NS = "http://www.w3.org/2000/svg";
  const COLORS = {
    grid: "#242d38",
    muted: "#8b95a3",
    up: "#26a69a",
    down: "#ef5350",
    upVol: "#26a69a88",
    downVol: "#ef535088",
    ma10: "#4a9eff",
    ma20: "#f5b544",
    panel: "#1a2029",
    bg: "#10141a",
    outcomeTint: "#ffffff07",
    divider: "#3b4757",
    previewStop: "#8b95a399",
  };

  const instances = new WeakMap();

  function svgEl(tag, attrs = {}, text = null) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== null && v !== undefined) el.setAttribute(k, String(v));
    }
    if (text !== null) el.textContent = text;
    return el;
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
    if (Math.abs(value - Math.round(value)) < 1e-6) return String(Math.round(value));
    return value.toFixed(1);
  }

  function draw(container, spec) {
    const { puzzle, n, choice = null, stopPct = 5, outcome = null, previewStop = null } = spec;
    const rect = container.getBoundingClientRect();
    const width = Math.max(240, Math.round(rect.width || container.clientWidth || 680));
    const height = Math.max(220, Math.round(rect.height || container.clientHeight || 420));

    const padL = 44;
    const padR = 12;
    const padT = 12;
    const padB = 14;
    const plotW = Math.max(120, width - padL - padR);
    const innerH = height - padT - padB;
    const priceTop = padT;
    const priceH = Math.round(innerH * 0.74);
    const gap = Math.round(innerH * 0.06);
    const volTop = priceTop + priceH + gap;
    const volH = Math.max(24, height - padB - volTop);

    const totalSlots = puzzle.o.length;
    const slotW = plotW / totalSlots;
    const candleW = Math.max(2, Math.min(9, Math.floor(slotW * 0.64)));
    const xCenter = (i) => padL + (i + 0.5) * slotW;

    const activePreview = outcome === null && choice === null ? previewStop : null;
    const bounds = ChartleGame.priceBounds(puzzle, n, {
      choice: outcome ? choice : null,
      stopPct: outcome ? stopPct : null,
      previewStop: activePreview,
    });
    const yPrice = (price) =>
      priceTop + ((bounds.max - price) / (bounds.max - bounds.min)) * priceH;

    let maxVol = 0;
    for (let i = 0; i < n; i++) {
      if (puzzle.v[i] > maxVol) maxVol = puzzle.v[i];
    }
    maxVol = maxVol > 0 ? maxVol : 1;
    const yVol = (v) => volTop + volH - (v / maxVol) * volH;

    const svg = svgEl("svg", {
      class: "chart-svg",
      width,
      height,
      viewBox: `0 0 ${width} ${height}`,
      role: "presentation",
      "aria-hidden": "true",
    });

    // Utfallszon + vertikal skiljelinje vid beslutsdagen (dag 60).
    const dividerX = padL + puzzle.visible * slotW;
    if (n > puzzle.visible) {
      svg.appendChild(svgEl("rect", {
        x: dividerX.toFixed(1),
        y: priceTop,
        width: (padL + plotW - dividerX).toFixed(1),
        height: volTop + volH - priceTop,
        fill: COLORS.outcomeTint,
        "data-outcome-zone": "true",
      }));
    }
    svg.appendChild(svgEl("line", {
      x1: dividerX.toFixed(1),
      x2: dividerX.toFixed(1),
      y1: priceTop,
      y2: volTop + volH,
      stroke: COLORS.divider,
      "stroke-width": 1,
      "stroke-dasharray": "3 3",
      "data-decision-divider": "true",
    }));

    // Prisrutnät och etiketter på Y-axeln.
    for (const tick of niceTicks(bounds.min, bounds.max)) {
      const y = yPrice(tick);
      if (y < priceTop + 4 || y > priceTop + priceH - 2) continue;
      svg.appendChild(svgEl("line", {
        x1: padL,
        x2: padL + plotW,
        y1: y.toFixed(1),
        y2: y.toFixed(1),
        stroke: COLORS.grid,
        "stroke-width": 1,
      }));
      svg.appendChild(svgEl("text", {
        x: padL - 6,
        y: (y + 3.5).toFixed(1),
        fill: COLORS.muted,
        "font-size": 11,
        "text-anchor": "end",
      }, formatTick(tick)));
    }

    // Volymrutans baslinje och taklinje.
    for (const y of [volTop, volTop + volH]) {
      svg.appendChild(svgEl("line", {
        x1: padL,
        x2: padL + plotW,
        y1: y.toFixed(1),
        y2: y.toFixed(1),
        stroke: COLORS.grid,
        "stroke-width": 1,
      }));
    }

    // Förhandsvisning av vald stoppnivå (±stopPct runt entry 100) före beslut.
    if (Number.isFinite(activePreview) && activePreview > 0) {
      const startX = xCenter(puzzle.visible - 1);
      const endX = padL + plotW;
      const entryY = yPrice(ChartleGame.ENTRY);
      svg.appendChild(svgEl("line", {
        x1: startX.toFixed(1),
        x2: endX.toFixed(1),
        y1: entryY.toFixed(1),
        y2: entryY.toFixed(1),
        stroke: COLORS.muted,
        "stroke-width": 1,
        "stroke-dasharray": "2 3",
        opacity: 0.65,
        "data-entry-preview": "true",
      }));
      for (const [side, level, label] of [
        ["long", ChartleGame.ENTRY - activePreview, `-${activePreview}%`],
        ["short", ChartleGame.ENTRY + activePreview, `+${activePreview}%`],
      ]) {
        const y = yPrice(level);
        svg.appendChild(svgEl("line", {
          x1: startX.toFixed(1),
          x2: endX.toFixed(1),
          y1: y.toFixed(1),
          y2: y.toFixed(1),
          stroke: COLORS.previewStop,
          "stroke-width": 1,
          "stroke-dasharray": "4 4",
          "data-stop-preview": side,
          "data-stop-level": level,
        }));
        svg.appendChild(svgEl("text", {
          x: (endX - 3).toFixed(1),
          y: (side === "short" ? y - 3 : y + 11).toFixed(1),
          fill: COLORS.muted,
          "font-size": 10,
          "text-anchor": "end",
        }, label));
      }
    }

    // Volymstaplar.
    const volGroup = svgEl("g", { "data-layer": "volume" });
    for (let i = 0; i < n; i++) {
      const up = puzzle.c[i] >= puzzle.o[i];
      const top = yVol(puzzle.v[i]);
      const h = Math.max(0.5, volTop + volH - top);
      volGroup.appendChild(svgEl("rect", {
        x: (xCenter(i) - candleW / 2).toFixed(1),
        y: top.toFixed(1),
        width: candleW,
        height: h.toFixed(1),
        fill: up ? COLORS.upVol : COLORS.downVol,
        "data-volume": i,
      }));
    }
    svg.appendChild(volGroup);

    // Candlesticks (vekar + kroppar).
    const candleGroup = svgEl("g", { "data-layer": "candles" });
    for (let i = 0; i < n; i++) {
      const up = puzzle.c[i] >= puzzle.o[i];
      const color = up ? COLORS.up : COLORS.down;
      const cx = xCenter(i);
      const yH = yPrice(puzzle.h[i]);
      const yL = yPrice(puzzle.l[i]);
      const yO = yPrice(puzzle.o[i]);
      const yC = yPrice(puzzle.c[i]);
      candleGroup.appendChild(svgEl("line", {
        x1: cx.toFixed(1),
        x2: cx.toFixed(1),
        y1: yH.toFixed(1),
        y2: yL.toFixed(1),
        stroke: color,
        "stroke-width": 1.2,
      }));
      const bodyTop = Math.min(yO, yC);
      const bodyH = Math.max(1.5, Math.abs(yO - yC));
      candleGroup.appendChild(svgEl("rect", {
        x: (cx - candleW / 2).toFixed(1),
        y: bodyTop.toFixed(1),
        width: candleW,
        height: bodyH.toFixed(1),
        fill: color,
        "data-candle": i,
      }));
    }
    svg.appendChild(candleGroup);

    // Glidande medelvärden räknas ENBART på redan visade closes — aldrig framtiden.
    const closes = puzzle.c.slice(0, n);
    for (const [period, color] of [[10, COLORS.ma10], [20, COLORS.ma20]]) {
      const values = ChartleGame.sma(closes, period);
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

    // Efter beslut: entry-linje, stopplinje och utgångsdiamant.
    let showExitLegend = false;
    if (outcome && choice !== "pass") {
      const stop = choice === "long" ? ChartleGame.ENTRY - stopPct : ChartleGame.ENTRY + stopPct;
      const x0 = xCenter(puzzle.visible - 1);
      const x1 = xCenter(Math.min(n - 1, outcome.exitIndex));
      svg.appendChild(svgEl("line", {
        x1: x0.toFixed(1),
        x2: x1.toFixed(1),
        y1: yPrice(ChartleGame.ENTRY).toFixed(1),
        y2: yPrice(ChartleGame.ENTRY).toFixed(1),
        stroke: COLORS.muted,
        "stroke-width": 1.1,
        "stroke-dasharray": "2 3",
        "data-entry-line": "true",
      }));
      svg.appendChild(svgEl("line", {
        x1: x0.toFixed(1),
        x2: x1.toFixed(1),
        y1: yPrice(stop).toFixed(1),
        y2: yPrice(stop).toFixed(1),
        stroke: COLORS.down,
        "stroke-width": 1.3,
        "stroke-dasharray": "5 4",
        "data-stop-line": "true",
        "data-stop-level": stop,
      }));
      if (n > outcome.exitIndex) {
        showExitLegend = true;
        const ex = xCenter(outcome.exitIndex);
        const ey = yPrice(outcome.exitPrice);
        const r = 6;
        svg.appendChild(svgEl("polygon", {
          points: `${ex.toFixed(1)},${(ey - r).toFixed(1)} ${(ex + r).toFixed(1)},${ey.toFixed(1)} ${ex.toFixed(1)},${(ey + r).toFixed(1)} ${(ex - r).toFixed(1)},${ey.toFixed(1)}`,
          fill: "#ffffff",
          stroke: COLORS.bg,
          "stroke-width": 2,
          "data-exit": "true",
          "data-exit-index": outcome.exitIndex,
          "data-exit-price": outcome.exitPrice,
        }));
      }
    }

    // Teckenförklaring uppe till vänster.
    const legend = svgEl("g", { class: "chart-legend" });
    const legendW = showExitLegend ? 182 : 124;
    legend.appendChild(svgEl("rect", {
      x: padL + 4,
      y: priceTop + 2,
      width: legendW,
      height: 18,
      rx: 4,
      fill: "#1a2029cc",
    }));
    let lx = padL + 10;
    const ly = priceTop + 14;
    for (const [label, color] of [["MA10", COLORS.ma10], ["MA20", COLORS.ma20]]) {
      legend.appendChild(svgEl("line", {
        x1: lx,
        x2: lx + 12,
        y1: ly - 3,
        y2: ly - 3,
        stroke: color,
        "stroke-width": 2,
      }));
      legend.appendChild(svgEl("text", {
        x: lx + 16,
        y: ly,
        fill: COLORS.muted,
        "font-size": 10,
        class: "legend-label",
      }, label));
      lx += 56;
    }
    if (showExitLegend) {
      const dx = lx + 4;
      const dy = ly - 3;
      legend.appendChild(svgEl("polygon", {
        points: `${dx},${dy - 4} ${dx + 4},${dy} ${dx},${dy + 4} ${dx - 4},${dy}`,
        fill: "#ffffff",
        stroke: COLORS.bg,
        "stroke-width": 1.5,
      }));
      legend.appendChild(svgEl("text", {
        x: dx + 9,
        y: ly,
        fill: COLORS.muted,
        "font-size": 10,
        class: "legend-label",
      }, "Utgång"));
    }
    svg.appendChild(legend);

    container.replaceChildren(svg);
  }

  function render(container, spec) {
    let record = instances.get(container);
    if (!record) {
      record = { spec, observer: null };
      if (typeof ResizeObserver === "function") {
        let lastW = 0;
        let lastH = 0;
        record.observer = new ResizeObserver(() => {
          const w = Math.round(container.clientWidth);
          const h = Math.round(container.clientHeight);
          if ((w !== lastW || h !== lastH) && w > 0 && h > 0) {
            lastW = w;
            lastH = h;
            if (record.spec) draw(container, record.spec);
          }
        });
        record.observer.observe(container);
      }
      instances.set(container, record);
    }
    record.spec = spec;
    draw(container, spec);
  }

  function destroy(container) {
    const record = instances.get(container);
    if (record) {
      if (record.observer) record.observer.disconnect();
      instances.delete(container);
    }
  }

  const api = { render, destroy };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ChartleChart = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
