// Lättviktig SVG-diagramritare utan externa beroenden eller inline-stilar.
// Ersätter fulla Plotly (4,4 MB) och låter CSP stänga 'unsafe-inline' helt.
(function (root) {
  "use strict";

  const SVG_NS = "http://www.w3.org/2000/svg";
  const PALETTES = {
    default: {
      grid: "#242d38",
      muted: "#8b95a3",
      text: "#e8ecf1",
      up: "#26a69a",
      down: "#ef5350",
      upVol: "#26a69a88",
      downVol: "#ef535088",
      ma10: "#4a9eff",
      ma20: "#f5b544",
      volMa: "#94a3b8",
      stopActive: "#ef5350",
      panel: "#1a2029",
      bg: "#10141a",
      outcomeTint: "#ffffff07",
      divider: "#3b4757",
      previewStop: "#8b95a399",
      crosshair: "#8b95a3aa",
      hollowUp: false,
    },
    colorblind: {
      grid: "#242d38",
      muted: "#9aa4b2",
      text: "#e8ecf1",
      up: "#3b82f6",
      down: "#f59e0b",
      upVol: "#3b82f688",
      downVol: "#f59e0b88",
      ma10: "#38bdf8",
      ma20: "#e879f9",
      volMa: "#94a3b8",
      stopActive: "#f59e0b",
      panel: "#1a2029",
      bg: "#10141a",
      outcomeTint: "#ffffff07",
      divider: "#3b4757",
      previewStop: "#9aa4b299",
      crosshair: "#9aa4b2aa",
      hollowUp: true,
    },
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
    return value.toFixed(1).replace(".", ",");
  }

  function formatNum(value) {
    return value.toFixed(1).replace(".", ",");
  }

  function formatRCompact(value) {
    const cents = ChartleGame.centsR(value);
    return (cents > 0 ? "+" : "") + (cents / 100).toFixed(cents % 10 ? 2 : 1) + "R";
  }

  function paletteFor(spec) {
    return spec?.colorblind ? PALETTES.colorblind : PALETTES.default;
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
    } = spec;
    const colors = paletteFor(spec);
    const rect = container.getBoundingClientRect();
    const width = Math.max(240, Math.round(rect.width || container.clientWidth || 680));
    const height = Math.max(220, Math.round(rect.height || container.clientHeight || 420));

    // Dedikerad toppremsa för legend/hårkors så att candles aldrig täcks,
    // samt bottenmarginal för diskreta tidsmarkeringar längs X-axeln.
    const padL = 44;
    const padR = 12;
    const padT = 26;
    const padB = 22;
    const plotW = Math.max(120, width - padL - padR);
    const innerH = height - padT - padB;
    const priceTop = padT;
    const priceH = Math.round(innerH * 0.74);
    const gap = Math.round(innerH * 0.05);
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
    const safeMin = Math.max(0.01, bounds.min);
    const useLog = Boolean(logScale) && safeMin > 0 && bounds.max > safeMin;
    const logMax = useLog ? Math.log(bounds.max) : 0;
    const logSpan = useLog ? logMax - Math.log(safeMin) : 1;
    const yPrice = useLog
      ? (price) => priceTop + ((logMax - Math.log(Math.max(price, 0.01))) / logSpan) * priceH
      : (price) => priceTop + ((bounds.max - price) / (bounds.max - bounds.min)) * priceH;
    const clampLabelY = (y) => Math.max(priceTop + 10, Math.min(priceTop + priceH - 3, y));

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
      "data-scale": useLog ? "log" : "linear",
    });

    // Utfallszon + vertikal skiljelinje vid beslutsdagen (dag 60).
    const dividerX = padL + puzzle.visible * slotW;
    if (n > puzzle.visible) {
      svg.appendChild(svgEl("rect", {
        x: dividerX.toFixed(1),
        y: priceTop,
        width: (padL + plotW - dividerX).toFixed(1),
        height: volTop + volH - priceTop,
        fill: colors.outcomeTint,
        "data-outcome-zone": "true",
      }));
    }
    svg.appendChild(svgEl("line", {
      x1: dividerX.toFixed(1),
      x2: dividerX.toFixed(1),
      y1: priceTop,
      y2: volTop + volH,
      stroke: colors.divider,
      "stroke-width": 1,
      "stroke-dasharray": "3 3",
      "data-decision-divider": "true",
    }));

    // Prisrutnät och etiketter på Y-axeln (med pixel-avståndsskydd för log-skala).
    let lastTickY = Infinity;
    for (const tick of niceTicks(safeMin, bounds.max)) {
      if (tick <= 0) continue;
      const y = yPrice(tick);
      if (y < priceTop + 4 || y > priceTop + priceH - 2) continue;
      if (Math.abs(lastTickY - y) < 20) continue;
      lastTickY = y;
      svg.appendChild(svgEl("line", {
        x1: padL,
        x2: padL + plotW,
        y1: y.toFixed(1),
        y2: y.toFixed(1),
        stroke: colors.grid,
        "stroke-width": 1,
      }));
      svg.appendChild(svgEl("text", {
        x: padL - 6,
        y: (y + 3.5).toFixed(1),
        fill: colors.muted,
        "font-size": 11,
        "text-anchor": "end",
      }, formatTick(tick)));
    }

    // Volymrutans bas-, mitt- (50 %) och taklinje.
    const volMid = volTop + volH / 2;
    svg.appendChild(svgEl("line", {
      x1: padL,
      x2: padL + plotW,
      y1: volMid.toFixed(1),
      y2: volMid.toFixed(1),
      stroke: colors.grid,
      "stroke-width": 1,
      "stroke-dasharray": "2 4",
      opacity: 0.7,
    }));
    for (const y of [volTop, volTop + volH]) {
      svg.appendChild(svgEl("line", {
        x1: padL,
        x2: padL + plotW,
        y1: y.toFixed(1),
        y2: y.toFixed(1),
        stroke: colors.grid,
        "stroke-width": 1,
      }));
    }

    // X-axelns tidsmarkeringar (-60d, -40d, -20d, Beslut, +10d).
    const xAxisY = height - 6;
    const xMarkers = [
      { idx: 0, label: `-${puzzle.visible}d`, anchor: "start" },
      { idx: Math.round(puzzle.visible / 3), label: `-${puzzle.visible - Math.round(puzzle.visible / 3)}d`, anchor: "middle" },
      { idx: Math.round((puzzle.visible * 2) / 3), label: `-${puzzle.visible - Math.round((puzzle.visible * 2) / 3)}d`, anchor: "middle" },
      { idx: puzzle.visible - 1, label: "Beslut", anchor: "middle" },
      { idx: totalSlots - 1, label: `+${totalSlots - puzzle.visible}d`, anchor: "end" },
    ];
    for (const marker of xMarkers) {
      const mx = marker.anchor === "start" ? padL
        : marker.anchor === "end" ? padL + plotW
          : xCenter(marker.idx);
      svg.appendChild(svgEl("text", {
        x: mx.toFixed(1),
        y: xAxisY,
        fill: colors.muted,
        "font-size": 10,
        "text-anchor": marker.anchor,
        "data-x-tick": marker.label,
      }, marker.label));
    }

    // Förhandsvisning av vald stoppnivå (±stopPct runt entry 100) före beslut,
    // plus riskzon och +1R/+2R-referenser vid hover/fokus på Long eller Short.
    if (Number.isFinite(activePreview) && activePreview > 0) {
      const startX = xCenter(puzzle.visible - 1);
      const endX = padL + plotW;
      const entryY = yPrice(ChartleGame.ENTRY);

      if (highlightSide === "long" || highlightSide === "short") {
        const sign = highlightSide === "long" ? 1 : -1;
        const stopY = yPrice(ChartleGame.ENTRY - sign * activePreview);
        const zoneTop = Math.min(entryY, stopY);
        const zoneH = Math.abs(stopY - entryY);
        if (zoneH > 0.5) {
          svg.appendChild(svgEl("rect", {
            x: startX.toFixed(1),
            y: zoneTop.toFixed(1),
            width: Math.max(0, endX - startX).toFixed(1),
            height: zoneH.toFixed(1),
            fill: colors.stopActive,
            opacity: 0.12,
            "data-risk-zone": highlightSide,
          }));
        }
        for (const mult of [1, 2]) {
          const targetPrice = ChartleGame.ENTRY + sign * mult * activePreview;
          if (targetPrice <= safeMin || targetPrice >= bounds.max) continue;
          const ty = yPrice(targetPrice);
          if (ty < priceTop + 4 || ty > priceTop + priceH - 4) continue;
          svg.appendChild(svgEl("line", {
            x1: startX.toFixed(1),
            x2: endX.toFixed(1),
            y1: ty.toFixed(1),
            y2: ty.toFixed(1),
            stroke: colors.up,
            "stroke-width": 1,
            "stroke-dasharray": "3 4",
            opacity: 0.65,
            "data-target-preview": `${mult}R`,
          }));
          svg.appendChild(svgEl("text", {
            x: (endX - 3).toFixed(1),
            y: clampLabelY(sign > 0 ? ty - 3 : ty + 10).toFixed(1),
            fill: colors.up,
            "font-size": 9.5,
            opacity: 0.85,
            "text-anchor": "end",
          }, `+${mult}R`));
        }
      }

      svg.appendChild(svgEl("line", {
        x1: startX.toFixed(1),
        x2: endX.toFixed(1),
        y1: entryY.toFixed(1),
        y2: entryY.toFixed(1),
        stroke: colors.muted,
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
        const emphasized = highlightSide === side;
        const dimmed = highlightSide !== null && highlightSide !== side;
        svg.appendChild(svgEl("line", {
          x1: startX.toFixed(1),
          x2: endX.toFixed(1),
          y1: y.toFixed(1),
          y2: y.toFixed(1),
          stroke: emphasized ? colors.stopActive : colors.previewStop,
          "stroke-width": emphasized ? 1.8 : 1,
          "stroke-dasharray": emphasized ? "5 3" : "4 4",
          opacity: dimmed ? 0.35 : 1,
          "data-stop-preview": side,
          "data-stop-level": level,
        }));
        svg.appendChild(svgEl("text", {
          x: (endX - 3).toFixed(1),
          y: clampLabelY(side === "short" ? y - 3 : y + 11).toFixed(1),
          fill: emphasized ? colors.stopActive : colors.muted,
          "font-size": 10,
          "font-weight": emphasized ? "bold" : "normal",
          opacity: dimmed ? 0.35 : 1,
          "text-anchor": "end",
        }, label));
      }
    }

    // Volymstaplar + 20-dagars volym-medelvärde (bara på visade candles).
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
        fill: up ? colors.upVol : colors.downVol,
        "data-volume": i,
      }));
    }
    const volMa = ChartleGame.sma(puzzle.v.slice(0, n), 20);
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
        "stroke-width": 1.1,
        opacity: 0.75,
        "data-vol-ma": "20",
      }));
    }
    svg.appendChild(volGroup);

    // Candlesticks (vekar + kroppar). I färgblindläge ritas upp-candles
    // ihåliga med tydlig kontur för att inte enbart förlita sig på färg.
    const candleGroup = svgEl("g", { "data-layer": "candles" });
    for (let i = 0; i < n; i++) {
      const up = puzzle.c[i] >= puzzle.o[i];
      const color = up ? colors.up : colors.down;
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
      const hollow = up && colors.hollowUp && candleW >= 3;
      candleGroup.appendChild(svgEl("rect", {
        x: (cx - candleW / 2).toFixed(1),
        y: bodyTop.toFixed(1),
        width: candleW,
        height: bodyH.toFixed(1),
        fill: hollow ? colors.panel : color,
        stroke: hollow ? color : null,
        "stroke-width": hollow ? 1.2 : null,
        "data-candle": i,
      }));
    }
    svg.appendChild(candleGroup);

    // Glidande medelvärden räknas ENBART på redan visade closes — aldrig framtiden.
    const closes = puzzle.c.slice(0, n);
    const ma10Values = ChartleGame.sma(closes, 10);
    const ma20Values = ChartleGame.sma(closes, 20);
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

    // Efter beslut: entry-linje, stopplinje och utgångsdiamant.
    let showExitLegend = false;
    if (outcome && choice !== "pass") {
      const stop = choice === "long" ? ChartleGame.ENTRY - stopPct : ChartleGame.ENTRY + stopPct;
      const hasExit = Number.isInteger(outcome.exitIndex) && Number.isFinite(outcome.exitPrice);
      const endIndex = hasExit ? Math.min(n - 1, outcome.exitIndex) : n - 1;
      const x0 = xCenter(puzzle.visible - 1);
      const x1 = xCenter(endIndex);
      svg.appendChild(svgEl("line", {
        x1: x0.toFixed(1),
        x2: x1.toFixed(1),
        y1: yPrice(ChartleGame.ENTRY).toFixed(1),
        y2: yPrice(ChartleGame.ENTRY).toFixed(1),
        stroke: colors.muted,
        "stroke-width": 1.1,
        "stroke-dasharray": "2 3",
        "data-entry-line": "true",
      }));
      svg.appendChild(svgEl("line", {
        x1: x0.toFixed(1),
        x2: x1.toFixed(1),
        y1: yPrice(stop).toFixed(1),
        y2: yPrice(stop).toFixed(1),
        stroke: colors.stopActive,
        "stroke-width": 1.3,
        "stroke-dasharray": "5 4",
        "data-stop-line": "true",
        "data-stop-level": stop,
      }));
      if (hasExit && n > outcome.exitIndex) {
        showExitLegend = true;
        const ex = xCenter(outcome.exitIndex);
        const ey = yPrice(outcome.exitPrice);
        const r = 6;
        svg.appendChild(svgEl("polygon", {
          points: `${ex.toFixed(1)},${(ey - r).toFixed(1)} ${(ex + r).toFixed(1)},${ey.toFixed(1)} ${ex.toFixed(1)},${(ey + r).toFixed(1)} ${(ex - r).toFixed(1)},${ey.toFixed(1)}`,
          fill: "#ffffff",
          stroke: colors.bg,
          "stroke-width": 2,
          "data-exit": "true",
          "data-exit-index": outcome.exitIndex,
          "data-exit-price": outcome.exitPrice,
        }));
      }
    }

    // Teckenförklaring i den dedikerade toppremsan (täcker aldrig candles).
    const legend = svgEl("g", { class: "chart-legend" });
    let lx = padL;
    const ly = 16;
    for (const [label, color] of [["MA10", colors.ma10], ["MA20", colors.ma20]]) {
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
        fill: colors.muted,
        "font-size": 10.5,
        class: "legend-label",
      }, label));
      lx += 56;
    }
    if (width >= 360) {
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
        "font-size": 10.5,
        class: "legend-label",
      }, "Vol20"));
      lx += 54;
    }
    if (showExitLegend) {
      const dx = lx + 4;
      const dy = ly - 3;
      legend.appendChild(svgEl("polygon", {
        points: `${dx},${dy - 4} ${dx + 4},${dy} ${dx},${dy + 4} ${dx - 4},${dy}`,
        fill: "#ffffff",
        stroke: colors.bg,
        "stroke-width": 1.5,
      }));
      legend.appendChild(svgEl("text", {
        x: dx + 9,
        y: ly,
        fill: colors.muted,
        "font-size": 10.5,
        class: "legend-label",
      }, "Utgång"));
    }
    svg.appendChild(legend);

    // Interaktivt hårkors + OHLC-avläsning för redan visade candles (0..n-1).
    const readout = svgEl("text", {
      x: padL,
      y: ly,
      fill: colors.text,
      "font-size": width < 420 ? 9.5 : 10.5,
      class: "chart-readout hidden",
      "data-crosshair-readout": "true",
    });
    svg.appendChild(readout);

    const crosshairGroup = svgEl("g", {
      class: "chart-crosshair hidden",
      "data-crosshair": "true",
    });
    const vLine = svgEl("line", {
      x1: padL,
      x2: padL,
      y1: priceTop,
      y2: volTop + volH,
      stroke: colors.crosshair,
      "stroke-width": 1,
      "stroke-dasharray": "3 3",
    });
    const hLine = svgEl("line", {
      x1: padL,
      x2: padL + plotW,
      y1: priceTop,
      y2: priceTop,
      stroke: colors.crosshair,
      "stroke-width": 1,
      "stroke-dasharray": "3 3",
    });
    const priceTagBg = svgEl("rect", {
      x: 2,
      y: priceTop,
      width: padL - 5,
      height: 16,
      rx: 3,
      fill: colors.bg,
      stroke: colors.divider,
      "stroke-width": 1,
    });
    const priceTagTxt = svgEl("text", {
      x: padL - 6,
      y: priceTop + 11,
      fill: colors.text,
      "font-size": 10,
      "text-anchor": "end",
    });
    const dot = svgEl("circle", {
      cx: padL,
      cy: priceTop,
      r: 3,
      fill: colors.text,
      stroke: colors.bg,
      "stroke-width": 1.5,
    });
    crosshairGroup.append(vLine, hLine, priceTagBg, priceTagTxt, dot);
    svg.appendChild(crosshairGroup);

    if (interactive && n > 0) {
      const showIndex = (idx) => {
        const clamped = Math.max(0, Math.min(n - 1, idx));
        const cx = xCenter(clamped);
        const close = puzzle.c[clamped];
        const cy = yPrice(close);
        vLine.setAttribute("x1", cx.toFixed(1));
        vLine.setAttribute("x2", cx.toFixed(1));
        hLine.setAttribute("y1", cy.toFixed(1));
        hLine.setAttribute("y2", cy.toFixed(1));
        dot.setAttribute("cx", cx.toFixed(1));
        dot.setAttribute("cy", cy.toFixed(1));
        const tagY = Math.max(priceTop, Math.min(priceTop + priceH - 16, cy - 8));
        priceTagBg.setAttribute("y", tagY.toFixed(1));
        priceTagTxt.setAttribute("y", (tagY + 11.5).toFixed(1));
        priceTagTxt.textContent = formatTick(close);

        const relDay = clamped - (puzzle.visible - 1);
        const dayStr = relDay === 0 ? "Beslut" : relDay > 0 ? `+${relDay}d` : `${relDay}d`;
        const diffPct = close - ChartleGame.ENTRY;
        const diffStr = `${diffPct >= 0 ? "+" : ""}${formatNum(diffPct)} %`;
        const vVal = puzzle.v[clamped];
        const vAvg = volMa[clamped];
        const volPart = vAvg && vAvg > 0
          ? ` · V ${(vVal / vAvg).toFixed(1).replace(".", ",")}×`
          : ` · V ${Math.round(vVal)}`;
        if (width < 430) {
          readout.textContent =
            `${dayStr} · C ${formatNum(close)} (${diffStr}) · H ${formatNum(puzzle.h[clamped])} L ${formatNum(puzzle.l[clamped])}${volPart}`;
        } else if (width < 600) {
          readout.textContent =
            `${dayStr} · O ${formatNum(puzzle.o[clamped])} H ${formatNum(puzzle.h[clamped])} L ${formatNum(puzzle.l[clamped])} C ${formatNum(close)} (${diffStr})${volPart}`;
        } else {
          const ma10 = ma10Values[clamped];
          const ma20 = ma20Values[clamped];
          const maPart =
            (ma10 !== null ? ` · MA10 ${formatNum(ma10)}` : "") +
            (ma20 !== null ? ` · MA20 ${formatNum(ma20)}` : "");
          readout.textContent =
            `${dayStr} · O ${formatNum(puzzle.o[clamped])} H ${formatNum(puzzle.h[clamped])} L ${formatNum(puzzle.l[clamped])} C ${formatNum(close)} (${diffStr})${volPart}${maPart}`;
        }
        legend.classList.add("hidden");
        readout.classList.remove("hidden");
        crosshairGroup.classList.remove("hidden");
      };

      const hide = () => {
        crosshairGroup.classList.add("hidden");
        readout.classList.add("hidden");
        legend.classList.remove("hidden");
      };

      const fromEvent = (event) => {
        const box = svg.getBoundingClientRect();
        if (!box.width) return;
        const x = ((event.clientX - box.left) / box.width) * width;
        if (x < padL - slotW * 0.5 || x > padL + plotW + slotW * 0.5) {
          hide();
          return;
        }
        const idx = Math.floor((x - padL) / slotW);
        if (idx < 0 || idx >= n) {
          hide();
          return;
        }
        showIndex(idx);
      };

      const onOutsidePointerDown = (event) => {
        if (!svg.contains(event.target)) hide();
      };

      svg.addEventListener("pointermove", fromEvent);
      svg.addEventListener("pointerdown", fromEvent);
      svg.addEventListener("pointerleave", hide);
      svg.addEventListener("pointercancel", hide);
      document.addEventListener("pointerdown", onOutsidePointerDown);
      if (record) {
        record.cleanup = () => {
          document.removeEventListener("pointerdown", onOutsidePointerDown);
        };
      }
    }

    container.replaceChildren(svg);
  }

  // Kompakt SVG-kurva (ackumulerad R) för de senaste 30 speldagarna i statistikpanelen.
  function renderSparkline(container, points, options = {}) {
    const colors = paletteFor(options);
    if (!Array.isArray(points) || points.length < 2) {
      container.replaceChildren();
      return;
    }
    const width = 360;
    const height = 96;
    const padL = 34;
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
    svg.appendChild(svgEl("line", {
      x1: padL,
      x2: padL + plotW,
      y1: zeroY.toFixed(1),
      y2: zeroY.toFixed(1),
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

    const endDot = svgEl("circle", {
      cx: xAt(points.length - 1).toFixed(1),
      cy: yAt(last.cumR).toFixed(1),
      r: 3.5,
      fill: lineColor,
    });
    svg.appendChild(endDot);

    const summaryLabel = svgEl("text", {
      x: padL + plotW,
      y: 11,
      fill: lineColor,
      "font-size": 10,
      "font-weight": "bold",
      "text-anchor": "end",
      "data-sparkline-readout": "true",
    }, `Perioden: ${formatRCompact(last.cumR)}`);
    svg.appendChild(summaryLabel);

    const hoverDot = svgEl("circle", {
      cx: xAt(points.length - 1).toFixed(1),
      cy: yAt(last.cumR).toFixed(1),
      r: 4,
      fill: colors.text,
      stroke: colors.bg,
      "stroke-width": 1.5,
      class: "hidden",
    });
    svg.appendChild(hoverDot);

    svg.appendChild(svgEl("text", {
      x: padL,
      y: height - 4,
      fill: colors.muted,
      "font-size": 9.5,
      "text-anchor": "start",
    }, `#${points[0].day}`));
    svg.appendChild(svgEl("text", {
      x: padL + plotW,
      y: height - 4,
      fill: colors.muted,
      "font-size": 9.5,
      "text-anchor": "end",
    }, `#${last.day}`));

    const defaultLabel = `Perioden: ${formatRCompact(last.cumR)}`;
    const onMove = (event) => {
      const box = svg.getBoundingClientRect();
      if (!box.width) return;
      const x = ((event.clientX - box.left) / box.width) * width;
      const ratio = Math.max(0, Math.min(1, (x - padL) / plotW));
      const idx = Math.round(ratio * (points.length - 1));
      const p = points[idx];
      hoverDot.setAttribute("cx", xAt(idx).toFixed(1));
      hoverDot.setAttribute("cy", yAt(p.cumR).toFixed(1));
      hoverDot.classList.remove("hidden");
      const dayPart = Number.isFinite(p.dayR) ? ` (${formatRCompact(p.dayR)})` : "";
      summaryLabel.textContent = `#${p.day}${dayPart} · ack. ${formatRCompact(p.cumR)}`;
    };
    const onLeave = () => {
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

  const api = { render, destroy, renderSparkline };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ChartleChart = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
