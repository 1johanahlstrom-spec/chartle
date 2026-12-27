// Rena, kausala tekniska indikatorer och trade-excursion-beräkningar.
// Noll DOM-beroenden, noll externa beroenden. Laddas före game.js och chart.js
// och testas direkt i Node av tests/test_indicators.js.
//
// INVARIANT: Alla indikatorfunktioner räknar ENBART kausalt på index 0..i och
// får ALDRIG titta framåt — när charten matar slice(0, n) kan framtida
// utfallsdagar aldrig läcka in före beslut.
(function (root) {
  "use strict";

  const ENTRY = 100;
  const MAX_R = 10;

  function capR(r) {
    return Math.max(-MAX_R, Math.min(MAX_R, r));
  }

  // Enkelt glidande medelvärde (SMA). De första (period-1) punkterna är null.
  function sma(values, period) {
    if (!Array.isArray(values) || !Number.isInteger(period) || period < 1) return [];
    const out = new Array(values.length);
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
      sum += values[i];
      if (i >= period) sum -= values[i - period];
      out[i] = i >= period - 1 ? sum / period : null;
    }
    return out;
  }

  // Exponentiellt glidande medelvärde (EMA), seedat med SMA på första `period` punkterna.
  function ema(values, period) {
    if (!Array.isArray(values) || !Number.isInteger(period) || period < 1) return [];
    const out = new Array(values.length);
    const k = 2 / (period + 1);
    let sum = 0;
    let prev = null;
    for (let i = 0; i < values.length; i++) {
      if (i < period - 1) {
        sum += values[i];
        out[i] = null;
      } else if (i === period - 1) {
        sum += values[i];
        prev = sum / period;
        out[i] = prev;
      } else {
        prev = values[i] * k + prev * (1 - k);
        out[i] = prev;
      }
    }
    return out;
  }

  // Wilder's Average True Range (ATR). Strikt kausal över 0..i.
  function atr(h, l, c, period = 14) {
    if (!Array.isArray(h) || !Array.isArray(l) || !Array.isArray(c) ||
        !Number.isInteger(period) || period < 1) return [];
    const len = Math.min(h.length, l.length, c.length);
    const out = new Array(len);
    let trSum = 0;
    let prevAtr = null;
    for (let i = 0; i < len; i++) {
      const hl = h[i] - l[i];
      const tr = i === 0
        ? hl
        : Math.max(hl, Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
      if (i < period - 1) {
        trSum += tr;
        out[i] = null;
      } else if (i === period - 1) {
        trSum += tr;
        prevAtr = trSum / period;
        out[i] = prevAtr;
      } else {
        prevAtr = (prevAtr * (period - 1) + tr) / period;
        out[i] = prevAtr;
      }
    }
    return out;
  }

  // Average Daily Range i procent: rullande snitt av ((h / l) - 1) * 100.
  function adr(h, l, period = 20) {
    if (!Array.isArray(h) || !Array.isArray(l) ||
        !Number.isInteger(period) || period < 1) return [];
    const len = Math.min(h.length, l.length);
    const ranges = new Array(len);
    for (let i = 0; i < len; i++) {
      ranges[i] = l[i] > 0 ? ((h[i] / l[i]) - 1) * 100 : 0;
    }
    return sma(ranges, period);
  }

  // Bollinger Bands (period, populationsstandardavvikelse * mult). Strikt kausal.
  function bollinger(c, period = 20, mult = 2) {
    if (!Array.isArray(c) || !Number.isInteger(period) || period < 1 ||
        !Number.isFinite(mult) || mult < 0) {
      return { mid: [], upper: [], lower: [] };
    }
    const len = c.length;
    const mid = new Array(len);
    const upper = new Array(len);
    const lower = new Array(len);
    for (let i = 0; i < len; i++) {
      if (i < period - 1) {
        mid[i] = null;
        upper[i] = null;
        lower[i] = null;
        continue;
      }
      let sum = 0;
      for (let j = i - period + 1; j <= i; j++) sum += c[j];
      const mean = sum / period;
      let varSum = 0;
      for (let j = i - period + 1; j <= i; j++) {
        const d = c[j] - mean;
        varSum += d * d;
      }
      const sd = Math.sqrt(varSum / period);
      mid[i] = mean;
      upper[i] = mean + mult * sd;
      lower[i] = mean - mult * sd;
    }
    return { mid, upper, lower };
  }

  // Kausala swing-toppar och swing-bottnar. En pivot vid `i` bekräftas ENBART
  // när alla `right` efterföljande candles redan finns i serien (`i + right < len`).
  // Vid lika topp/botten väljs den högraste candlen så inga dubbletter uppstår.
  function swingPivots(h, l, left = 3, right = 3) {
    if (!Array.isArray(h) || !Array.isArray(l) ||
        !Number.isInteger(left) || left < 1 ||
        !Number.isInteger(right) || right < 1) {
      return { highs: [], lows: [] };
    }
    const len = Math.min(h.length, l.length);
    const highs = [];
    const lows = [];
    for (let i = left; i + right < len; i++) {
      let isHigh = true;
      let isLow = true;
      for (let j = i - left; j < i; j++) {
        if (h[i] < h[j]) isHigh = false;
        if (l[i] > l[j]) isLow = false;
        if (!isHigh && !isLow) break;
      }
      if (isHigh) {
        for (let j = i + 1; j <= i + right; j++) {
          if (h[i] <= h[j]) { isHigh = false; break; }
        }
      }
      if (isLow) {
        for (let j = i + 1; j <= i + right; j++) {
          if (l[i] >= l[j]) { isLow = false; break; }
        }
      }
      if (isHigh) highs.push({ index: i, price: h[i] });
      if (isLow) lows.push({ index: i, price: l[i] });
    }
    return { highs, lows };
  }

  // Wilder's RSI (Relative Strength Index). Strikt kausal.
  // Första värdet produceras vid index `period` (kräver `period` förändringar).
  function rsi(c, period = 14) {
    if (!Array.isArray(c) || !Number.isInteger(period) || period < 1) return [];
    const len = c.length;
    const out = new Array(len).fill(null);
    if (len <= period) return out;

    let gainSum = 0;
    let lossSum = 0;
    for (let i = 1; i <= period; i++) {
      const delta = c[i] - c[i - 1];
      if (delta > 0) gainSum += delta;
      else if (delta < 0) lossSum -= delta;
    }
    let avgGain = gainSum / period;
    let avgLoss = lossSum / period;
    const calcRsi = (g, ls) => {
      if (ls === 0 && g === 0) return 50;
      if (ls === 0) return 100;
      return 100 - 100 / (1 + g / ls);
    };
    out[period] = calcRsi(avgGain, avgLoss);

    for (let i = period + 1; i < len; i++) {
      const delta = c[i] - c[i - 1];
      const gain = delta > 0 ? delta : 0;
      const loss = delta < 0 ? -delta : 0;
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
      out[i] = calcRsi(avgGain, avgLoss);
    }
    return out;
  }

  // Volatilitetskontext före beslut — räknas strikt på 0..puzzle.visible-1.
  function volatilityContext(puzzle, stopPct = 5) {
    if (!puzzle || !Number.isInteger(puzzle.visible) || puzzle.visible < 1) {
      return {
        atr14Pct: null,
        adr20Pct: null,
        stopToAtr: null,
        stopToAdr: null,
        tightWarning: false,
      };
    }
    const vis = Math.min(puzzle.visible, puzzle.h.length, puzzle.l.length, puzzle.c.length);
    const hVis = puzzle.h.slice(0, vis);
    const lVis = puzzle.l.slice(0, vis);
    const cVis = puzzle.c.slice(0, vis);

    const refClose = cVis[vis - 1] > 0 ? cVis[vis - 1] : ENTRY;
    const atrPeriod = Math.min(14, vis);
    const adrPeriod = Math.min(20, vis);
    const atrSeries = atr(hVis, lVis, cVis, atrPeriod);
    const adrSeries = adr(hVis, lVis, adrPeriod);
    const rawAtr = atrSeries[vis - 1];
    const atr14Pct = Number.isFinite(rawAtr) ? (rawAtr / refClose) * 100 : null;
    const adr20Pct = Number.isFinite(adrSeries[vis - 1]) ? adrSeries[vis - 1] : null;
    const validStop = Number.isFinite(stopPct) && stopPct > 0;
    const stopToAtr = validStop && atr14Pct > 0 ? stopPct / atr14Pct : null;
    const stopToAdr = validStop && adr20Pct > 0 ? stopPct / adr20Pct : null;
    // Flagga stopp som ligger tätare än ~0,8× en dags normal rörelse (ATR/ADR).
    const tightWarning = Boolean(
      (stopToAtr !== null && stopToAtr < 0.8) ||
      (stopToAdr !== null && stopToAdr < 0.8)
    );
    return { atr14Pct, adr20Pct, stopToAtr, stopToAdr, tightWarning };
  }

  // Fallback-utfall om anroparen inte skickar in ett förberäknat `outcome`.
  function computeOutcomeFallback(puzzle, choice, stopPct) {
    if (choice === "pass") return { r: 0, stopped: false };
    const sign = choice === "long" ? 1 : -1;
    const stopLevel = ENTRY - sign * stopPct;
    const exit = (index, price, reason) => {
      const rawR = (sign * (price - ENTRY)) / stopPct;
      return {
        r: capR(rawR),
        rawR,
        stopped: reason !== "close",
        exitIndex: index,
        exitPrice: price,
        reason,
      };
    };
    for (let i = puzzle.visible; i < puzzle.o.length; i++) {
      const open = puzzle.o[i];
      if (choice === "long" ? open < stopLevel : open > stopLevel) return exit(i, open, "gap");
      if (choice === "long" ? puzzle.l[i] <= stopLevel : puzzle.h[i] >= stopLevel) {
        return exit(i, stopLevel, "stop");
      }
    }
    const last = puzzle.c.length - 1;
    return exit(last, puzzle.c[last], "close");
  }

  // Exakt in-trade MFE/MAE och dag-för-dag R-serie för utfallsdagarna.
  // `dailyR` har längden (puzzle.o.length - puzzle.visible), dvs. 10 dagar,
  // där index k motsvarar candle `puzzle.visible + k`. Efter exit fryses R
  // på det realiserade utfallet (`outcome.r`).
  function tradeExcursion(puzzle, choice, stopPct, outcome = null) {
    const totalLen = Array.isArray(puzzle?.o) ? puzzle.o.length : 0;
    const vis = Number.isInteger(puzzle?.visible) ? puzzle.visible : 0;
    const outcomeDays = Math.max(0, totalLen - vis);

    if (choice === "pass" || outcomeDays === 0 || !Number.isFinite(stopPct) || stopPct <= 0) {
      return {
        mfeR: 0,
        mfePct: 0,
        mfeIndex: null,
        mfePrice: null,
        maeR: 0,
        maePct: 0,
        maeIndex: null,
        maePrice: null,
        dailyR: new Array(outcomeDays).fill(0),
        exitIndex: null,
      };
    }

    const res = outcome && Number.isInteger(outcome.exitIndex) && Number.isFinite(outcome.exitPrice)
      ? outcome
      : computeOutcomeFallback(puzzle, choice, stopPct);
    const sign = choice === "long" ? 1 : -1;
    const exitIndex = Math.max(vis, Math.min(totalLen - 1, res.exitIndex));

    let bestFavPct = -Infinity;
    let bestFavPrice = null;
    let bestFavIndex = null;
    let worstAdvPct = Infinity;
    let worstAdvPrice = null;
    let worstAdvIndex = null;

    for (let i = vis; i <= exitIndex; i++) {
      let favPrice;
      let advPrice;
      if (i === exitIndex && res.reason === "gap") {
        // Gap förbi stoppen fylls direkt på open — ingen annan prisnivå i positionen.
        favPrice = res.exitPrice;
        advPrice = res.exitPrice;
      } else if (i === exitIndex && res.reason === "stop") {
        // Stoppad intraday: öppningen skedde före stoppen, men intradags-topp kan
        // ha inträffat efter stoppen — håll därför gynnsam topp konservativt vid open.
        const open = puzzle.o[i];
        favPrice = choice === "long" ? Math.max(open, res.exitPrice) : Math.min(open, res.exitPrice);
        advPrice = res.exitPrice;
      } else {
        favPrice = choice === "long" ? puzzle.h[i] : puzzle.l[i];
        advPrice = choice === "long" ? puzzle.l[i] : puzzle.h[i];
      }

      const favPct = sign * (favPrice - ENTRY);
      if (favPct > bestFavPct) {
        bestFavPct = favPct;
        bestFavPrice = favPrice;
        bestFavIndex = i;
      }
      const advPct = sign * (advPrice - ENTRY);
      if (advPct < worstAdvPct) {
        worstAdvPct = advPct;
        worstAdvPrice = advPrice;
        worstAdvIndex = i;
      }
    }

    const hasMfe = bestFavPct > 0;
    const hasMae = worstAdvPct < 0;

    const dailyR = new Array(outcomeDays);
    for (let k = 0; k < outcomeDays; k++) {
      const idx = vis + k;
      if (idx >= exitIndex) {
        dailyR[k] = res.r;
      } else {
        dailyR[k] = capR((sign * (puzzle.c[idx] - ENTRY)) / stopPct);
      }
    }

    return {
      mfeR: hasMfe ? capR(bestFavPct / stopPct) : 0,
      mfePct: hasMfe ? bestFavPct : 0,
      mfeIndex: hasMfe ? bestFavIndex : null,
      mfePrice: hasMfe ? bestFavPrice : ENTRY,
      maeR: hasMae ? capR(worstAdvPct / stopPct) : 0,
      maePct: hasMae ? worstAdvPct : 0,
      maeIndex: hasMae ? worstAdvIndex : null,
      maePrice: hasMae ? worstAdvPrice : ENTRY,
      dailyR,
      exitIndex,
    };
  }

  const api = {
    sma,
    ema,
    atr,
    adr,
    bollinger,
    swingPivots,
    rsi,
    volatilityContext,
    tradeExcursion,
  };

  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ChartleIndicators = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
