// Lättviktig Web Audio-synthesizer för taktil ljudåterkoppling utan ljudfiler
// eller externa beroenden. Helt tyst-säker om Web Audio saknas eller blockeras.
(function (root) {
  "use strict";

  let enabled = true;
  let ctx = null;

  function getAudioContext() {
    if (!enabled) return null;
    const AudioCtx = root.AudioContext || root.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!ctx) {
      try {
        ctx = new AudioCtx();
      } catch {
        return null;
      }
    }
    if (ctx.state === "suspended") {
      try {
        ctx.resume().catch(() => {});
      } catch {
        // Ignorera autoplay-spärr tills nästa användargest.
      }
    }
    return ctx;
  }

  function playTone({
    freq = 440,
    endFreq = null,
    type = "sine",
    duration = 0.08,
    delay = 0,
    gain = 0.06,
  }) {
    const audio = getAudioContext();
    if (!audio || audio.state === "closed") return;
    try {
      const start = audio.currentTime + delay;
      const stop = start + Math.max(0.015, duration);
      const osc = audio.createOscillator();
      const amp = audio.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(40, freq), start);
      if (Number.isFinite(endFreq) && endFreq > 0) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), stop);
      }

      // Mjuk attack och exponentiell release för att undvika knäppar.
      amp.gain.setValueAtTime(0.0001, start);
      amp.gain.linearRampToValueAtTime(Math.min(0.14, Math.max(0.001, gain)), start + 0.008);
      amp.gain.exponentialRampToValueAtTime(0.0001, stop);

      osc.connect(amp);
      amp.connect(audio.destination);
      osc.start(start);
      osc.stop(stop + 0.01);
    } catch {
      // Ljud får aldrig störa spelet.
    }
  }

  function setEnabled(next) {
    enabled = Boolean(next);
    return enabled;
  }

  function isEnabled() {
    return enabled;
  }

  function unlock() {
    const AudioCtx = root.AudioContext || root.webkitAudioContext;
    if (!AudioCtx) return;
    try {
      if (!ctx) ctx = new AudioCtx();
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
    } catch {
      // Ignorera om webbläsaren blockerar ljudkontext.
    }
  }

  function playClick() {
    playTone({ freq: 620, endFreq: 440, type: "sine", duration: 0.028, gain: 0.04 });
  }

  function playStopSelect() {
    playTone({ freq: 520, endFreq: 760, type: "triangle", duration: 0.036, gain: 0.05 });
  }

  // Subtil candle-puls under utspelningen där tonhöjden följer orealiserad R.
  function playCandleTick(rDelta) {
    const clamped = Number.isFinite(rDelta) ? Math.max(-3, Math.min(5, rDelta)) : 0;
    const freq = 420 * Math.pow(2, (clamped * 1.4) / 12);
    const positive = clamped > 0.05;
    playTone({
      freq,
      endFreq: freq * (positive ? 1.03 : 0.98),
      type: positive ? "triangle" : "sine",
      duration: 0.042,
      gain: 0.038,
    });
  }

  function playStopHit(isGap) {
    if (isGap) {
      playTone({ freq: 230, endFreq: 95, type: "triangle", duration: 0.11, gain: 0.085 });
      playTone({ freq: 155, endFreq: 68, type: "sine", duration: 0.16, delay: 0.06, gain: 0.095 });
      return;
    }
    playTone({ freq: 185, endFreq: 84, type: "triangle", duration: 0.13, gain: 0.08 });
  }

  function playRoundResult(r, choice) {
    if (choice === "pass") {
      playTone({ freq: 440, type: "sine", duration: 0.045, gain: 0.04 });
      playTone({ freq: 523.25, type: "sine", duration: 0.06, delay: 0.05, gain: 0.035 });
      return;
    }
    const score = Number.isFinite(r) ? r : 0;
    if (score >= 5) {
      // Storvinst / poängtak: klar 4-tons arpeggio.
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((f, idx) => {
        playTone({ freq: f, type: "triangle", duration: 0.16, delay: idx * 0.055, gain: 0.07 });
      });
    } else if (score >= 2) {
      const notes = [523.25, 659.25, 783.99];
      notes.forEach((f, idx) => {
        playTone({ freq: f, type: "triangle", duration: 0.14, delay: idx * 0.055, gain: 0.065 });
      });
    } else if (score > 0) {
      playTone({ freq: 587.33, type: "sine", duration: 0.1, gain: 0.055 });
      playTone({ freq: 880, type: "triangle", duration: 0.14, delay: 0.06, gain: 0.06 });
    } else if (score === 0) {
      playTone({ freq: 440, type: "sine", duration: 0.09, gain: 0.045 });
    } else {
      // Mjuk fallande liten ters vid förlust.
      playTone({ freq: 349.23, type: "sine", duration: 0.11, gain: 0.055 });
      playTone({ freq: 293.66, type: "sine", duration: 0.15, delay: 0.075, gain: 0.05 });
    }
  }

  function playDayComplete(totalR) {
    const score = Number.isFinite(totalR) ? totalR : 0;
    if (score >= 2) {
      const notes = [523.25, 659.25, 783.99, 987.77, 1046.5];
      notes.forEach((f, idx) => {
        playTone({ freq: f, type: "triangle", duration: 0.22, delay: idx * 0.06, gain: 0.065 });
      });
    } else if (score >= 0) {
      const notes = [523.25, 659.25, 783.99];
      notes.forEach((f, idx) => {
        playTone({ freq: f, type: "sine", duration: 0.2, delay: idx * 0.07, gain: 0.06 });
      });
    } else {
      const notes = [440, 392, 329.63];
      notes.forEach((f, idx) => {
        playTone({ freq: f, type: "sine", duration: 0.18, delay: idx * 0.08, gain: 0.045 });
      });
    }
  }

  const api = {
    setEnabled,
    isEnabled,
    unlock,
    playStopSelect,
    playCandleTick,
    playStopHit,
    playRoundResult,
    playDayComplete,
    playClick,
  };

  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ChartleSound = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
