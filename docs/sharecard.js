// Spoilerfri bildkortsgenerator (800x440 PNG) via Canvas 2D utan externa
// beroenden eller inline-stilar. Visar aldrig tickers eller datum.
(function (root) {
  "use strict";

  const WIDTH = 800;
  const HEIGHT = 440;
  const FONT_SANS = '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, Roboto, sans-serif';
  const FONT_MONO = 'ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, monospace';

  function getPalette(theme, colorblind) {
    const light = theme === "light";
    if (light) {
      return {
        bgTop: "#f5f7fb",
        bgBottom: "#e9eff7",
        card: "#ffffff",
        cardElevated: "#f1f5fa",
        border: "#d4dde8",
        grid: "rgba(15, 23, 42, 0.05)",
        text: "#0f172a",
        muted: "#556478",
        accent: "#1a66cc",
        up: colorblind ? "#1d4ed8" : "#0d8a6f",
        down: colorblind ? "#c2510a" : "#cc2936",
        upSoft: colorblind ? "rgba(29, 78, 216, 0.12)" : "rgba(13, 138, 111, 0.12)",
        downSoft: colorblind ? "rgba(194, 81, 10, 0.12)" : "rgba(204, 41, 54, 0.12)",
        pass: "#8a98ab",
        passSoft: "rgba(100, 116, 139, 0.12)",
        pillBg: "#eef3f9",
        pillBorder: "#d1dce8",
      };
    }
    return {
      bgTop: "#0c1118",
      bgBottom: "#121a25",
      card: "#141c27",
      cardElevated: "#1b2534",
      border: "#263345",
      grid: "rgba(255, 255, 255, 0.035)",
      text: "#edf2f7",
      muted: "#8a97a8",
      accent: "#4fa3ff",
      up: colorblind ? "#3b82f6" : "#22c59b",
      down: colorblind ? "#f59e0b" : "#f05252",
      upSoft: colorblind ? "rgba(59, 130, 246, 0.16)" : "rgba(34, 197, 155, 0.15)",
      downSoft: colorblind ? "rgba(245, 158, 11, 0.16)" : "rgba(240, 82, 82, 0.15)",
      pass: "#64748b",
      passSoft: "rgba(148, 163, 184, 0.14)",
      pillBg: "#1b2534",
      pillBorder: "#2d3c50",
    };
  }

  function fmtR(r) {
    const val = Number.isFinite(r) ? r : 0;
    const cents = Math.round(val * 100);
    return (cents > 0 ? "+" : "") + (cents / 100).toFixed(cents % 10 ? 2 : 1) + "R";
  }

  function roundRect(ctx, x, y, w, h, r) {
    const rad = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function drawPill(ctx, x, y, text, colors, opts = {}) {
    ctx.font = `600 13px ${FONT_SANS}`;
    const textW = ctx.measureText(text).width;
    const padX = 12;
    const h = 28;
    const w = Math.ceil(textW + padX * 2);
    roundRect(ctx, x, y, w, h, 999);
    ctx.fillStyle = opts.bg || colors.pillBg;
    ctx.fill();
    ctx.strokeStyle = opts.border || colors.pillBorder;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = opts.color || colors.text;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x + padX, y + h / 2 + 0.5);
    return w;
  }

  function drawBrandMark(ctx, x, y, colors) {
    // Två stilrena candlesticks som brandikon.
    ctx.strokeStyle = colors.up;
    ctx.fillStyle = colors.up;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x + 7, y + 2);
    ctx.lineTo(x + 7, y + 28);
    ctx.stroke();
    roundRect(ctx, x + 2.5, y + 8, 9, 13, 2);
    ctx.fill();

    ctx.strokeStyle = colors.down;
    ctx.fillStyle = colors.down;
    ctx.beginPath();
    ctx.moveTo(x + 21, y + 6);
    ctx.lineTo(x + 21, y + 30);
    ctx.stroke();
    roundRect(ctx, x + 16.5, y + 12, 9, 11, 2);
    ctx.fill();
  }

  function drawDirectionGlyph(ctx, cx, cy, choice, color) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (choice === "long") {
      ctx.beginPath();
      ctx.moveTo(cx - 5, cy + 3);
      ctx.lineTo(cx, cy - 3);
      ctx.lineTo(cx + 5, cy + 3);
      ctx.stroke();
    } else if (choice === "short") {
      ctx.beginPath();
      ctx.moveTo(cx - 5, cy - 3);
      ctx.lineTo(cx, cy + 3);
      ctx.lineTo(cx + 5, cy - 3);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(cx - 5, cy);
      ctx.lineTo(cx + 5, cy);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawRoundsChart(ctx, x, y, w, h, rounds, colors) {
    roundRect(ctx, x, y, w, h, 14);
    ctx.fillStyle = colors.cardElevated;
    ctx.fill();
    ctx.strokeStyle = colors.border;
    ctx.lineWidth = 1;
    ctx.stroke();

    const list = Array.isArray(rounds) && rounds.length ? rounds : [];
    if (!list.length) return;

    const innerPadX = 24;
    const innerPadTop = 36;
    const innerPadBot = 46;
    const plotX = x + innerPadX;
    const plotW = w - innerPadX * 2;
    const plotTop = y + innerPadTop;
    const plotH = h - innerPadTop - innerPadBot;

    // Om fler än 7 rundor (t.ex. Överlevnadsläge): rita en kompakt R-kurva.
    if (list.length > 7) {
      let cum = 0;
      const curve = [0];
      for (const r of list) {
        cum = Math.round((cum + (Number(r.r) || 0)) * 100) / 100;
        curve.push(cum);
      }
      const minV = Math.min(0, ...curve);
      const maxV = Math.max(0, ...curve);
      const span = Math.max(1, maxV - minV);
      const yAt = (v) => plotTop + ((maxV - v) / span) * plotH;
      const xAt = (i) => plotX + (i / (curve.length - 1)) * plotW;

      const zeroY = yAt(0);
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = colors.border;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(plotX, zeroY);
      ctx.lineTo(plotX + plotW, zeroY);
      ctx.stroke();
      ctx.restore();

      const lastVal = curve[curve.length - 1];
      const strokeColor = lastVal >= 0 ? colors.up : colors.down;
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 3;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.beginPath();
      curve.forEach((v, i) => {
        const px = xAt(i);
        const py = yAt(v);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();

      ctx.fillStyle = strokeColor;
      ctx.beginPath();
      ctx.arc(xAt(curve.length - 1), yAt(lastVal), 5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = colors.muted;
      ctx.font = `600 12px ${FONT_SANS}`;
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      ctx.fillText(`R-kurva · ${list.length} rundor`, plotX, y + h - 16);
      return;
    }

    // Standard: 5 (eller upp till 7) divergerande R-staplar runt nollinjen.
    const maxAbs = Math.max(
      2,
      ...list.map((r) => Math.abs(Number(r.r) || 0)),
    );
    const zeroY = plotTop + plotH * 0.56;
    const maxUpH = zeroY - plotTop;
    const maxDownH = plotTop + plotH - zeroY;

    // Diskret nollinje
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = colors.border;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(plotX, zeroY);
    ctx.lineTo(plotX + plotW, zeroY);
    ctx.stroke();
    ctx.restore();

    const slotW = plotW / list.length;
    const barW = Math.min(44, Math.max(22, slotW * 0.54));

    list.forEach((round, i) => {
      const rVal = Number(round?.r) || 0;
      const choice = round?.choice || "pass";
      const cx = plotX + (i + 0.5) * slotW;
      const isPass = choice === "pass" || rVal === 0;
      const color = isPass ? colors.pass : rVal > 0 ? colors.up : colors.down;

      if (isPass) {
        roundRect(ctx, cx - barW / 2, zeroY - 4, barW, 8, 4);
        ctx.fillStyle = colors.pass;
        ctx.fill();
      } else if (rVal > 0) {
        const barH = Math.max(10, (rVal / maxAbs) * maxUpH);
        roundRect(ctx, cx - barW / 2, zeroY - barH, barW, barH, 7);
        ctx.fillStyle = color;
        ctx.fill();
      } else {
        const barH = Math.max(10, (Math.abs(rVal) / maxAbs) * maxDownH);
        roundRect(ctx, cx - barW / 2, zeroY, barW, barH, 7);
        ctx.fillStyle = color;
        ctx.fill();
      }

      // R-etikett ovanför/under stapeln
      ctx.font = `700 12.5px ${FONT_MONO}`;
      ctx.fillStyle = isPass ? colors.muted : color;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const labelY = rVal >= 0
        ? Math.max(y + 18, zeroY - (isPass ? 16 : Math.max(10, (rVal / maxAbs) * maxUpH) + 14))
        : Math.min(y + h - 42, zeroY + Math.max(10, (Math.abs(rVal) / maxAbs) * maxDownH) + 14);
      ctx.fillText(fmtR(rVal), cx, labelY);

      // Runda-nummer + riktningsikon längst ned i kortet
      drawDirectionGlyph(ctx, cx, y + h - 28, choice, isPass ? colors.muted : color);
      ctx.font = `600 11px ${FONT_MONO}`;
      ctx.fillStyle = colors.muted;
      ctx.fillText(`#${i + 1}`, cx, y + h - 11);
    });
  }

  function renderToCanvas(opts = {}) {
    const {
      title = "Chartle",
      subtitle = "Dagens 5 anonymiserade charts",
      rounds = [],
      totalR = 0,
      streak = 0,
      benchmarkDelta = null,
      percentile = null,
      colorblind = false,
      theme = "dark",
    } = opts;

    const colors = getPalette(theme, Boolean(colorblind));
    const canvas = document.createElement("canvas");
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const ctx = canvas.getContext("2d");
    if (!ctx) return canvas;

    // Bakgrundsgradient
    const bgGrad = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT);
    bgGrad.addColorStop(0, colors.bgTop);
    bgGrad.addColorStop(1, colors.bgBottom);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    // Subtilt rutnät i bakgrunden
    ctx.strokeStyle = colors.grid;
    ctx.lineWidth = 1;
    for (let gx = 40; gx < WIDTH; gx += 40) {
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, HEIGHT);
      ctx.stroke();
    }
    for (let gy = 40; gy < HEIGHT; gy += 40) {
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(WIDTH, gy);
      ctx.stroke();
    }

    // Yttre kortram
    const pad = 20;
    roundRect(ctx, pad, pad, WIDTH - pad * 2, HEIGHT - pad * 2, 18);
    ctx.fillStyle = colors.card;
    ctx.fill();
    ctx.strokeStyle = colors.border;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Tunn topp-accentlinje efter dagsresultat
    const heroColor = totalR > 0 ? colors.up : totalR < 0 ? colors.down : colors.muted;
    ctx.save();
    roundRect(ctx, pad, pad, WIDTH - pad * 2, HEIGHT - pad * 2, 18);
    ctx.clip();
    ctx.fillStyle = heroColor;
    ctx.fillRect(pad, pad, WIDTH - pad * 2, 4);
    ctx.restore();

    // Header: Logotyp + titel
    drawBrandMark(ctx, 44, 42, colors);
    ctx.fillStyle = colors.text;
    ctx.font = `700 24px ${FONT_SANS}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(String(title), 82, 42);

    ctx.fillStyle = colors.muted;
    ctx.font = `500 13px ${FONT_SANS}`;
    ctx.fillText(String(subtitle), 82, 70);

    // Höger header-piller (streak / percentil)
    let pillRightX = WIDTH - 44;
    if (Number.isFinite(percentile) && percentile > 0) {
      const pTxt = `Topp ${Math.max(1, Math.round(percentile))}%`;
      ctx.font = `600 13px ${FONT_SANS}`;
      const pw = Math.ceil(ctx.measureText(pTxt).width + 24);
      pillRightX -= pw;
      drawPill(ctx, pillRightX, 46, pTxt, colors, {
        bg: colors.upSoft,
        border: colors.up,
        color: colors.up,
      });
      pillRightX -= 8;
    }
    if (Number.isInteger(streak) && streak > 0) {
      const sTxt = `Streak ${streak}d`;
      ctx.font = `600 13px ${FONT_SANS}`;
      const sw = Math.ceil(ctx.measureText(sTxt).width + 24);
      pillRightX -= sw;
      drawPill(ctx, pillRightX, 46, sTxt, colors);
    }

    // Vänster kolumn: Hero R-poäng + sammanfattningspiller
    ctx.fillStyle = colors.muted;
    ctx.font = `600 12px ${FONT_SANS}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText("TOTALT RESULTAT", 44, 128);

    ctx.fillStyle = heroColor;
    ctx.font = `800 58px ${FONT_MONO}`;
    ctx.fillText(fmtR(totalR), 42, 148);

    // Mini-rutor för de 5 rundorna (spoilerfria färgblock)
    const blockRounds = Array.isArray(rounds) ? rounds.slice(0, 10) : [];
    let bx = 44;
    const by = 228;
    const bSize = blockRounds.length > 6 ? 18 : 24;
    const bGap = blockRounds.length > 6 ? 6 : 8;
    blockRounds.forEach((r) => {
      const val = Number(r?.r) || 0;
      const isPass = r?.choice === "pass" || val === 0;
      roundRect(ctx, bx, by, bSize, bSize, 6);
      ctx.fillStyle = isPass ? colors.passSoft : val > 0 ? colors.up : colors.down;
      ctx.fill();
      if (isPass) {
        ctx.strokeStyle = colors.pass;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      bx += bSize + bGap;
    });

    // Benchmark-delta-piller
    let metaY = 274;
    if (Number.isFinite(benchmarkDelta)) {
      const deltaTxt = benchmarkDelta === 0
        ? "Lika med Long 5%"
        : `${fmtR(benchmarkDelta)} vs Long 5%`;
      drawPill(ctx, 44, metaY, deltaTxt, colors, {
        bg: benchmarkDelta > 0 ? colors.upSoft : benchmarkDelta < 0 ? colors.downSoft : colors.pillBg,
        border: benchmarkDelta > 0 ? colors.up : benchmarkDelta < 0 ? colors.down : colors.pillBorder,
        color: benchmarkDelta > 0 ? colors.up : benchmarkDelta < 0 ? colors.down : colors.text,
      });
      metaY += 36;
    }

    const tradesTaken = Array.isArray(rounds)
      ? rounds.filter((r) => r && r.choice !== "pass").length
      : 0;
    const wins = Array.isArray(rounds)
      ? rounds.filter((r) => r && r.choice !== "pass" && Number(r.r) > 0).length
      : 0;
    if (Array.isArray(rounds) && rounds.length) {
      ctx.fillStyle = colors.muted;
      ctx.font = `500 13px ${FONT_SANS}`;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(
        tradesTaken > 0
          ? `${wins}/${tradesTaken} vinstaffärer · ${rounds.length - tradesTaken} avstå`
          : `${rounds.length} rundor · Avstod alla`,
        44,
        metaY + 4,
      );
    }

    // Höger kolumn: 5 R-staplar (eller R-kurva för Överlevnad)
    drawRoundsChart(ctx, 326, 114, 430, 248, rounds, colors);

    // Sidfot
    ctx.strokeStyle = colors.border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(44, 384);
    ctx.lineTo(WIDTH - 44, 384);
    ctx.stroke();

    ctx.fillStyle = colors.muted;
    ctx.font = `500 12px ${FONT_SANS}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText("Historiska börscharts 1962–2024 · Spoilerfritt resultatkort", 44, 403);

    let hostLabel = "chartle";
    try {
      const rawUrl = (root.CHARTLE_CONFIG && root.CHARTLE_CONFIG.SHARE_URL) || (root.location && root.location.href);
      if (rawUrl) hostLabel = new URL(rawUrl).host || hostLabel;
    } catch {
      // Behåll fallback.
    }
    ctx.font = `600 12px ${FONT_MONO}`;
    ctx.fillStyle = colors.accent;
    ctx.textAlign = "right";
    ctx.fillText(hostLabel, WIDTH - 44, 403);

    return canvas;
  }

  function canvasToBlob(canvas) {
    return new Promise((resolve, reject) => {
      if (typeof canvas.toBlob !== "function") {
        reject(new Error("Canvas toBlob saknas"));
        return;
      }
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Kunde inte skapa PNG-bild"));
      }, "image/png");
    });
  }

  function slugFilename(title) {
    const clean = String(title || "chartle")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    return `${clean || "chartle"}-kort.png`;
  }

  async function shareOrDownload(opts = {}) {
    const canvas = renderToCanvas(opts);
    const blob = await canvasToBlob(canvas);
    const filename = slugFilename(opts.title);

    // 1. Web Share API med filstöd (mobil / moderna skrivbordsläsare)
    if (typeof File !== "undefined" && root.navigator && typeof root.navigator.share === "function") {
      try {
        const file = new File([blob], filename, { type: "image/png" });
        if (typeof root.navigator.canShare === "function" && root.navigator.canShare({ files: [file] })) {
          await root.navigator.share({
            files: [file],
            title: String(opts.title || "Chartle"),
          });
          return { method: "share" };
        }
      } catch (err) {
        if (err && err.name === "AbortError") return { method: "cancelled" };
        // Fortsätt till urklipp eller nedladdning om delning nekades.
      }
    }

    // 2. Urklipp (PNG ClipboardItem)
    if (typeof ClipboardItem !== "undefined" && root.navigator && root.navigator.clipboard &&
        typeof root.navigator.clipboard.write === "function") {
      try {
        await root.navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        return { method: "clipboard" };
      } catch {
        // Fortsätt till filnedladdning.
      }
    }

    // 3. Direkt filnedladdning
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return { method: "download" };
  }

  const api = {
    WIDTH,
    HEIGHT,
    renderToCanvas,
    shareOrDownload,
  };

  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ChartleShareCard = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
