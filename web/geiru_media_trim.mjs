// Geiru Media Loader: the trim popup for a video or audio reference.
// A cut-down copy of the trim editor in Adudeguyman's Fantastic MiniMax H3 PromptBuilder media loader (MIT):
// the same timeline (kept range with two handles, playhead, zoom, whole-clip strip, waveform for audio), the same
// keys, and the same warning for spans outside the lengths MiniMax H3 was trained on. His crop, rotate, resize and
// mask tools are left out.

const CLIP = { min: 2, max: 15 };     // seconds: the reference clip lengths MiniMax H3 was trained on
const fmt = (t, d = 1) => `${Math.floor(t / 60)}:${(t % 60).toFixed(d).padStart(d ? d + 3 : 2, "0")}`;

const CSS = `
.gmt-over{position:fixed;inset:0;z-index:10000;background:#000a;display:flex;align-items:center;justify-content:center;font:12px/1.35 system-ui,sans-serif}
.gmt{width:min(680px,94vw);max-height:92vh;overflow:auto;background:#0d0a0c;color:#ddd;border:1px solid #c2407a;border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:9px;box-shadow:0 12px 40px #000c}
.gmt-hd{display:flex;justify-content:space-between;gap:10px;align-items:baseline}
.gmt-hd b{color:#ed93b1;font-size:14px}
.gmt-hd span{color:#999;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gmt video{width:100%;max-height:300px;background:#000;border-radius:6px;display:block}
.gmt-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.gmt-sp{flex:1}
.gmt-btn{border:1px solid #5a2a3c;background:#151214;color:#ddd;border-radius:6px;padding:4px 9px;cursor:pointer;font:inherit;white-space:nowrap}
.gmt-btn:hover{border-color:#e06a9c}
.gmt-btn:disabled{opacity:.4;cursor:default}
.gmt-btn.on{border-color:#e06a9c;color:#f4c0d1}
.gmt-btn.pk{background:#c2407a;border-color:#e06a9c;color:#fff}
.gmt-num{width:64px;border:1px solid #5a2a3c;background:#151214;color:#fff;border-radius:6px;padding:4px 6px;font:inherit;text-align:right}
.gmt-dim{color:#999}
.gmt-read{font-weight:600;color:#fff}
.gmt-read.bad{color:#f0b35a}
.gmt-tl{display:flex;flex-direction:column;gap:4px;user-select:none}
.gmt-mini{position:relative;flex:1;height:10px;background:#1a1216;border-radius:5px;cursor:pointer;overflow:hidden;min-width:80px}
.gmt-minisel{position:absolute;top:0;bottom:0;background:#c2407a77}
.gmt-miniview{position:absolute;top:0;bottom:0;border:1px solid #fff;border-radius:4px;box-sizing:border-box}
.gmt-minihead{position:absolute;top:0;bottom:0;width:2px;margin-left:-1px;background:#fff}
.gmt-zoom{width:110px;accent-color:#c2407a}
.gmt-wave{width:100%;height:46px;display:block;background:#151214;border-radius:5px}
.gmt-ruler{position:relative;height:14px;color:#888;font-size:10px}
.gmt-tick{position:absolute;transform:translateX(-50%);white-space:nowrap}
.gmt-bar{position:relative;height:30px;background:#151214;border:1px solid #5a2a3c;border-radius:6px;cursor:pointer}
.gmt-sel{position:absolute;top:0;bottom:0;background:#c2407a55;border-top:2px solid #e06a9c;border-bottom:2px solid #e06a9c;box-sizing:border-box}
.gmt-handle{position:absolute;top:-3px;bottom:-3px;width:12px;margin-left:-6px;background:#e06a9c;border-radius:4px;cursor:ew-resize;z-index:2}
.gmt-handle::after{content:"";position:absolute;left:5px;top:8px;bottom:8px;width:2px;background:#fff8}
.gmt-head{position:absolute;top:-5px;bottom:-5px;width:2px;margin-left:-1px;background:#fff;z-index:3;pointer-events:none}
.gmt-head.out{background:#f0b35a}
.gmt-out{color:#f0b35a}
.gmt-keys{color:#777;font-size:11px}
.geiru-light .gmt{background:#fbf7f9;color:#2a2427}
.geiru-light .gmt-hd b{color:#b0346b}
.geiru-light .gmt-hd span,.geiru-light .gmt-dim,.geiru-light .gmt-ruler,.geiru-light .gmt-keys{color:#6f666a}
.geiru-light .gmt-btn,.geiru-light .gmt-num{background:#fff;border-color:#d9b7c5;color:#2a2427}
.geiru-light .gmt-btn:hover{border-color:#b0346b}
.geiru-light .gmt-btn.on{border-color:#b0346b;color:#b0346b}
.geiru-light .gmt-btn.pk{background:#c2407a;border-color:#a8336a;color:#fff}
.geiru-light .gmt-read{color:#1f1a1c}
.geiru-light .gmt-read.bad,.geiru-light .gmt-out{color:#8a5a00}
.geiru-light .gmt-mini{background:#ead9e0}
.geiru-light .gmt-miniview{border-color:#1f1a1c}
.geiru-light .gmt-minihead,.geiru-light .gmt-head{background:#1f1a1c}
.geiru-light .gmt-wave,.geiru-light .gmt-bar{background:#fff;border-color:#d9b7c5}
`;
let cssDone = false;
function injectCss() {
  if (cssDone) return;
  cssDone = true;
  const s = document.createElement("style");
  s.textContent = CSS;
  document.head.append(s);
}
function el(tag, cls = "", text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function button(text, title, onclick, cls = "") {
  const b = el("button", `gmt-btn ${cls}`.trim(), text);
  b.type = "button";
  if (title) b.title = title;
  b.addEventListener("click", onclick);
  return b;
}

/** The trim an item carries, as [start, end] with end null for "to the end"; null for none. */
export function trimOf(item) {
  const t = item?.trim;
  if (!t || typeof t !== "object") return null;
  const start = Math.max(0, Number(t.start) || 0), end = Number(t.end) > 0 ? Number(t.end) : null;
  if (!start && end == null) return null;
  return [start, end];
}
/** "0:04.0–0:11.0 (7.0s)" for a trimmed item, "" for an untrimmed one. */
export function trimLabel(item) {
  const t = trimOf(item);
  if (!t) return "";
  const end = t[1] ?? (Number(item.duration) || null);
  return end ? `${fmt(t[0])}–${fmt(end)} (${(end - t[0]).toFixed(1)}s)` : `from ${fmt(t[0])}`;
}

/**
 * Open the trim popup for a video or audio item.
 * @param opts.item   the loader item ({kind, file, name, trim?, duration?})
 * @param opts.url    where the browser can play the file
 * @param opts.onApply(trim|null, duration)  called on Apply; null = the whole file
 */
export function openTrim({ item, url, onApply }) {
  injectCss();
  const video = item.kind === "video";
  const S = { dur: 0, start: 0, end: 0, view: [0, 0], drag: null, raf: null, peaks: null, typing: null };

  const over = el("div", "gmt-over");
  const box = el("div", "gmt");
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  over.append(box);

  const hd = el("div", "gmt-hd");
  hd.append(el("b", "", `Trim ${video ? "video" : "audio"}`), el("span", "", item.name || item.file));
  const media = el(video ? "video" : "audio");
  media.src = url;
  media.preload = "auto";
  media.volume = 0.9;
  if (video) media.playsInline = true;

  // ---- timeline pieces ----
  const mini = el("div", "gmt-mini"), miniSel = el("div", "gmt-minisel"), miniView = el("div", "gmt-miniview"), miniHead = el("div", "gmt-minihead");
  mini.title = "The whole clip. Drag to move the zoomed timeline along it.";
  mini.append(miniSel, miniView, miniHead);
  const zoomRange = el("input", "gmt-zoom");
  Object.assign(zoomRange, { type: "range", min: 0, max: 100, step: 1, value: 0 });
  zoomRange.title = "Timeline zoom. Scroll on the timeline to zoom there; Shift+scroll moves along it.";
  const wave = video ? null : el("canvas", "gmt-wave");
  if (wave) { wave.width = 640; wave.height = 46; }
  const ruler = el("div", "gmt-ruler");
  const bar = el("div", "gmt-bar"), selEl = el("div", "gmt-sel"), hStart = el("div", "gmt-handle"), hEnd = el("div", "gmt-handle"), head = el("div", "gmt-head");
  hStart.title = "Drag to move the start of the kept range";
  hEnd.title = "Drag to move the end of the kept range";
  bar.append(selEl, hStart, hEnd, head);
  const playTime = el("span", "gmt-dim"), outside = el("span", "gmt-out"), readout = el("span", "gmt-read");
  const numStart = el("input", "gmt-num"), numEnd = el("input", "gmt-num");
  for (const n of [numStart, numEnd]) { n.type = "text"; n.inputMode = "decimal"; }
  numStart.title = "Start time in seconds";
  numEnd.title = "End time in seconds";

  const pct = (t) => (S.view[1] > S.view[0] ? ((t - S.view[0]) / (S.view[1] - S.view[0])) * 100 : 0);
  const zoomed = () => S.view[1] - S.view[0] < S.dur - 1e-6;
  const timeAt = (e) => {
    const r = bar.getBoundingClientRect();
    return S.view[0] + Math.min(Math.max((e.clientX - r.left) / r.width, 0), 1) * (S.view[1] - S.view[0]);
  };
  function seek(t) { try { media.currentTime = Math.min(Math.max(t, 0), S.dur); } catch { /* not ready */ } updateHead(); }

  function drawRuler() {
    const [t0, t1] = S.view;
    const step = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600].find((st) => (t1 - t0) / st <= 8) || 7200;
    const digits = step >= 1 ? 0 : step === 0.25 ? 2 : 1;
    const ticks = [];
    for (let i = Math.ceil(t0 / step - 1e-9); i * step <= t1 + 1e-9; i++) {
      const t = el("span", "gmt-tick", fmt(i * step, digits));
      t.style.left = `${pct(i * step)}%`;
      ticks.push(t);
    }
    ruler.replaceChildren(...ticks);
  }
  function paintWave() {
    if (!wave || !S.peaks) return;
    const g = wave.getContext("2d"), [t0, t1] = S.view, W = wave.width, H = wave.height, N = 240;
    g.clearRect(0, 0, W, H);
    g.fillStyle = "#d4537e";
    for (let i = 0; i < N; i++) {
      const a = Math.floor((t0 + ((t1 - t0) * i) / N) * 100), b = Math.floor((t0 + ((t1 - t0) * (i + 1)) / N) * 100);
      let peak = 0;
      for (let j = a; j < Math.max(a + 1, b) && j < S.peaks.length; j++) peak = Math.max(peak, S.peaks[j]);
      const h = Math.max(1, peak * H * 0.92);
      g.fillRect(i * (W / N), (H - h) / 2, W / N - 1, h);
    }
  }
  async function loadWave() {
    if (!wave) return;
    try {
      const buf = await (await fetch(url)).arrayBuffer();
      const ac = new (window.AudioContext || window.webkitAudioContext)();
      const audio = await ac.decodeAudioData(buf);
      const data = audio.getChannelData(0), per = Math.max(1, Math.round(audio.sampleRate / 100));
      const peaks = new Float32Array(Math.ceil(data.length / per));
      for (let i = 0; i < peaks.length; i++) {
        for (let j = i * per; j < Math.min(data.length, (i + 1) * per); j += 16) peaks[i] = Math.max(peaks[i], Math.abs(data[j]));
      }
      ac.close();
      S.peaks = peaks;
      paintWave();
    } catch { /* the waveform is decoration; the timeline still works */ }
  }
  function syncMini() {
    mini.style.visibility = zoomed() ? "" : "hidden";
    if (!zoomed()) return;
    const p = (t) => `${(t / S.dur) * 100}%`;
    Object.assign(miniSel.style, { left: p(S.start), width: p(S.end - S.start) });
    Object.assign(miniView.style, { left: p(S.view[0]), width: p(S.view[1] - S.view[0]) });
    miniHead.style.left = p(media.currentTime || 0);
  }
  function layout() {
    if (!S.dur) return;
    const a = Math.min(Math.max(pct(S.start), 0), 100), b = Math.min(Math.max(pct(S.end), 0), 100);
    selEl.style.left = `${a}%`;
    selEl.style.width = `${b - a}%`;
    for (const [h, t] of [[hStart, S.start], [hEnd, S.end]]) {
      h.style.left = `${pct(t)}%`;
      h.hidden = pct(t) < 0 || pct(t) > 100;
    }
    syncMini();
    if (S.typing !== numStart) numStart.value = S.start.toFixed(2);
    if (S.typing !== numEnd) numEnd.value = S.end.toFixed(2);
    const span = S.end - S.start;
    readout.textContent = `${span.toFixed(1)}s kept`;
    const short = span < CLIP.min, long = span > CLIP.max + 0.05;
    readout.classList.toggle("bad", short || long);
    readout.title = short
      ? `Kept span is under ${CLIP.min}s. MiniMax H3 was trained on ${CLIP.min}–${CLIP.max}s reference clips; shorter ones tend to be weakly followed or ignored.`
      : long ? `Kept span is over ${CLIP.max}s. MiniMax H3 was trained on ${CLIP.min}–${CLIP.max}s reference clips.` : "";
    if (short || long) readout.textContent += short ? ` · under ${CLIP.min}s` : ` · over ${CLIP.max}s`;
    checkOutside();
  }
  function checkOutside() {
    const at = media.currentTime || 0;
    const out = at < S.start - 0.001 || at > S.end + 0.001;
    outside.textContent = out ? `⚠ playhead at ${fmt(at)} is outside the kept range` : "";
    head.classList.toggle("out", out);
  }
  function updateHead() {
    if (!S.dur) return;
    const t = media.currentTime || 0, x = pct(t);
    head.style.left = `${Math.min(Math.max(x, 0.4), 99.6)}%`;
    head.hidden = x < 0 || x > 100;
    playTime.textContent = `playhead ${fmt(t)}`;
    checkOutside();
    syncMini();
  }
  function setView(t0, t1) {
    const w = Math.min(S.dur, Math.max(Math.min(1, S.dur), t1 - t0)), a = Math.min(Math.max(0, t0), S.dur - w);
    S.view = [a, a + w];
    const minW = Math.min(1, S.dur);
    zoomRange.value = String(S.dur > minW ? Math.round((100 * Math.log(w / S.dur)) / Math.log(minW / S.dur)) : 0);
    zoomOut.disabled = !zoomed();
    zoomIn.disabled = w <= minW + 1e-6;
    drawRuler();
    paintWave();
    layout();
    updateHead();
  }
  function zoomAt(t, k) {
    const [t0, t1] = S.view, f = (t - t0) / (t1 - t0), w = (t1 - t0) * k;
    setView(t - f * w, t - f * w + w);
  }
  function zoomStep(k) {
    const [t0, t1] = S.view, t = media.currentTime || 0;
    zoomAt(t >= t0 && t <= t1 ? t : (t0 + t1) / 2, k);
  }
  function zoomToTrim() {
    const pad = Math.max(0.5, (S.end - S.start) * 0.15);
    setView(S.start - pad, S.end + pad);
  }
  function followHead(t) {
    const [t0, t1] = S.view, w = t1 - t0;
    if (t < t0 || t > t1) setView(t - w / 2, t + w / 2);
  }
  function tick() {
    if (!media.paused) followHead(media.currentTime);
    updateHead();
    S.raf = !media.paused && !media.ended ? requestAnimationFrame(tick) : null;
  }
  function play() {
    if (media.paused) {
      if (media.currentTime < S.start || media.currentTime >= S.end - 0.02) media.currentTime = S.start;
      media.play();
      playBtn.textContent = "⏸";
      if (!S.raf) tick();
    } else { media.pause(); playBtn.textContent = "▶"; }
  }
  function toggleMute() {
    media.muted = !media.muted;
    muteBtn.textContent = media.muted ? "🔇" : "🔊";
    muteBtn.classList.toggle("on", media.muted);
  }
  function setStart(t) { S.start = Math.min(Math.max(0, t), S.end - 0.1); layout(); }
  function setEnd(t) { S.end = Math.max(Math.min(S.dur, t), S.start + 0.1); layout(); }

  // ---- controls ----
  const zoomOut = button("−", "Zoom out  ( - )", () => zoomStep(2));
  const zoomIn = button("+", "Zoom in  ( = )", () => zoomStep(0.5));
  const playBtn = button("▶", "Play the kept range  ( Space )", play);
  const muteBtn = button("🔊", "Mute the preview  ( M )", toggleMute);
  zoomRange.addEventListener("input", (e) => zoomStep((S.dur * Math.min(1, 1 / S.dur) ** (e.target.value / 100)) / (S.view[1] - S.view[0])));

  media.addEventListener("timeupdate", () => {
    if (!media.paused && media.currentTime >= S.end - 0.02) media.currentTime = S.start;   // loop inside the range
    updateHead();
  });
  media.addEventListener("seeked", updateHead);
  media.addEventListener("pause", () => { playBtn.textContent = "▶"; });

  function dragListen() {
    const move = (ev) => {
      if (!S.drag) return;
      const t = timeAt(ev);
      if (S.drag === "s") setStart(t);
      else if (S.drag === "e") setEnd(t);
      seek(S.drag === "s" ? S.start : S.drag === "e" ? S.end : t);
    };
    const up = () => { S.drag = null; window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }
  bar.addEventListener("mousedown", (e) => { e.preventDefault(); S.drag = "head"; seek(timeAt(e)); dragListen(); });
  hStart.addEventListener("mousedown", (e) => { e.preventDefault(); e.stopPropagation(); S.drag = "s"; dragListen(); });
  hEnd.addEventListener("mousedown", (e) => { e.preventDefault(); e.stopPropagation(); S.drag = "e"; dragListen(); });
  mini.addEventListener("mousedown", (e) => {
    e.preventDefault();
    const go = (ev) => {
      const r = mini.getBoundingClientRect(), w = S.view[1] - S.view[0];
      const t = Math.min(Math.max((ev.clientX - r.left) / r.width, 0), 1) * S.dur;
      setView(t - w / 2, t + w / 2);
    };
    const up = () => { window.removeEventListener("mousemove", go); window.removeEventListener("mouseup", up); };
    go(e);
    window.addEventListener("mousemove", go);
    window.addEventListener("mouseup", up);
  });
  for (const [input, get, set] of [[numStart, () => S.start, setStart], [numEnd, () => S.end, setEnd]]) {
    input.addEventListener("focus", () => { S.typing = input; input.select(); });
    input.addEventListener("blur", () => { if (S.typing === input) S.typing = null; layout(); });
    const commit = () => {
      const v = parseFloat(input.value.replace(",", "."));
      if (!Number.isNaN(v)) { set(v); seek(get()); }
      layout();
    };
    input.addEventListener("change", commit);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { commit(); input.blur(); e.stopPropagation(); }
      if (e.key === "Escape") { layout(); input.blur(); e.stopPropagation(); }
    });
  }

  const tl = el("div", "gmt-tl");
  const zoomRow = el("div", "gmt-row");
  zoomRow.append(mini, zoomOut, zoomRange, zoomIn, button("⤢ Kept range", "Zoom to the kept range", zoomToTrim));
  tl.append(zoomRow);
  if (wave) tl.append(wave);
  tl.append(ruler, bar);
  tl.addEventListener("wheel", (e) => {
    if (!S.dur) return;
    e.preventDefault();
    const [t0, t1] = S.view;
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      const dt = ((e.deltaX + (e.shiftKey ? e.deltaY : 0)) / bar.getBoundingClientRect().width) * (t1 - t0);
      setView(t0 + dt, t1 + dt);
    } else zoomAt(timeAt(e), Math.exp(e.deltaY * 0.002));
  }, { passive: false });

  const now = el("div", "gmt-row");
  now.append(outside, el("span", "gmt-sp"), playTime);

  const row = el("div", "gmt-row");
  row.append(playBtn, muteBtn,
    button("[ Set start", "Set start to the playhead  ( [ )", () => setStart(media.currentTime || 0)),
    button("Set end ]", "Set end to the playhead  ( ] )", () => setEnd(media.currentTime || 0)),
    el("span", "gmt-dim", "start"), numStart, el("span", "gmt-dim", "end"), numEnd, el("span", "gmt-sp"), readout);

  const foot = el("div", "gmt-row");
  const apply = button("Apply", "Keep this range  ( Enter )", () => done(true), "pk");
  const keys = el("div", "gmt-keys", "Space play · [ ] set start / end · ← → step · Home / End jump · - = zoom · M mute · Esc cancel");
  foot.append(el("span", "gmt-sp"),
    button("Whole file", "Clear the trim: use the whole file", () => { S.start = 0; S.end = S.dur; setView(0, S.dur); }),
    button("Cancel", "Close without changing anything  ( Esc )", () => done(false)), apply);

  box.append(hd);
  if (video) box.append(media);
  box.append(tl, now, row, keys, foot);

  function done(keep) {
    window.removeEventListener("keydown", onKey, true);
    if (S.raf) cancelAnimationFrame(S.raf);
    try { media.pause(); media.removeAttribute("src"); media.load(); } catch { /* closing anyway */ }
    over.remove();
    if (!keep || !S.dur) return;
    const whole = S.start <= 0.005 && S.end >= S.dur - 0.011;
    onApply?.(whole ? null : { start: +S.start.toFixed(2), end: +S.end.toFixed(2) }, +S.dur.toFixed(2));
  }
  function onKey(e) {
    // the popup takes the keys before ComfyUI's shortcuts do
    const typing = e.target === numStart || e.target === numEnd;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (!typing) done(false); return; }
    if (typing) { e.stopPropagation(); return; }
    const step = e.shiftKey ? 1 : 1 / 24;
    const act = {
      " ": play, "m": toggleMute, "M": toggleMute,
      "[": () => setStart(media.currentTime || 0), "]": () => setEnd(media.currentTime || 0),
      "ArrowLeft": () => seek((media.currentTime || 0) - step), "ArrowRight": () => seek((media.currentTime || 0) + step),
      "Home": () => { seek(S.start); followHead(S.start); }, "End": () => { seek(S.end); followHead(S.end); },
      "-": () => zoomStep(2), "=": () => zoomStep(0.5), "+": () => zoomStep(0.5), "Enter": () => done(true),
    }[e.key];
    e.stopPropagation();
    if (act) { e.preventDefault(); act(); }
  }
  window.addEventListener("keydown", onKey, true);
  for (const type of ["pointerdown", "mousedown", "click", "dblclick", "wheel", "contextmenu"]) over.addEventListener(type, (e) => e.stopPropagation());
  over.addEventListener("mousedown", (e) => { if (e.target === over) done(false); });

  function ready() {
    const d = Number(media.duration);
    if (!Number.isFinite(d) || d <= 0 || S.dur) return;
    S.dur = d;
    const t = trimOf(item);
    S.start = t ? Math.min(t[0], d - 0.1) : 0;
    S.end = t && t[1] ? Math.min(Math.max(t[1], S.start + 0.1), d) : d;
    setView(0, d);
    if (S.end - S.start < d / 10) zoomToTrim();
    seek(S.start);
  }
  media.addEventListener("loadedmetadata", ready);
  media.addEventListener("durationchange", ready);
  media.addEventListener("error", () => { readout.textContent = "This file could not be opened in the browser."; readout.classList.add("bad"); apply.disabled = true; });
  apply.disabled = false;
  document.body.append(over);
  loadWave();
  return { close: () => done(false), state: S, media };
}
