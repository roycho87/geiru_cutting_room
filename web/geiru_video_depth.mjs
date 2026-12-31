// Geiru Video Splitter: the Edit screen's Depth tab.
//
// The depth maps are made by H3Depth by Rowan3D (https://github.com/Rowan3D/H3Depth, GPL-3.0), which has to be installed.
// This file only shows them and starts the building; geiru_video_depth.py does the work.
//
// Memory: the page never loads the full depth. It plays one small copy kept on disk, and a paused picture is one full
// frame. close() lets go of both.
import { api } from "../../scripts/api.js";

const ROUTE = "/geiru_video";
const NODE = "GeiruVideoDepth";
const FPS = 24;
const FAST_KEY = "geiru.video.depth.fast", MODELS_KEY = "geiru.video.depth.models";
export const H3DEPTH = "https://github.com/Rowan3D/H3Depth";

const CSS = `
.gvd-picks{display:inline-flex;gap:4px;}
.gvd-rows{display:flex;flex-direction:column;gap:3px;margin:8px 0;max-height:calc(300px * var(--gve-fs, 1));overflow-y:auto;}
.gvd-row{display:flex;align-items:center;gap:9px;padding:4px 8px;border:1px solid #333;border-radius:6px;cursor:pointer;font-size:calc(11px * var(--gve-fs, 1));color:#ccc;flex:0 0 auto;}
.gvd-row:hover{border-color:#555;}
.gvd-row.here{border-color:#D4537E;}
.gvd-row b{min-width:12px;color:#fff;}
.gvd-row .t{font-family:ui-monospace,monospace;color:#ddd;white-space:nowrap;}
.gvd-row .f{color:#888;flex:1;white-space:nowrap;}
.gvd-row input,.gvd-set input,.gvd-models input{margin:0;}
.gvd-chip{font-size:calc(10px * var(--gve-fs, 1));padding:1px 8px;border-radius:9px;border:1px solid #555;color:#aaa;white-space:nowrap;}
.gvd-chip.built{border-color:#2f7d5e;color:#7fe0b8;background:#12291f;}
.gvd-chip.stale{border-color:#a8772c;color:#ffc877;background:#2c2010;}
.gvd-chip.now{border-color:#D4537E;color:#F4C0D1;background:#3a1f2c;}
.gvd-warn{font-size:calc(11px * var(--gve-fs, 1));color:#ffc877;line-height:1.4;margin:0 0 8px;}
.gvd-gorow{display:flex;align-items:center;gap:10px;}
.gvd-bar{height:6px;background:#111;border-radius:3px;margin-top:9px;overflow:hidden;}
.gvd-bar div{height:100%;width:0;background:#D4537E;}
.gvd-side .gve-mkstatus{padding:6px 0 0;}
.gvd-set{display:flex;flex-direction:column;gap:7px;}
.gvd-lv{display:flex;flex-direction:column;gap:3px;padding:3px 8px 4px;font-size:calc(11px * var(--gve-fs, 1));color:#ccc;user-select:none;}
.gvd-lvtop{display:flex;align-items:center;justify-content:space-between;margin:0 -8px 2px;}
.gvd-lv canvas{display:block;width:100%;height:84px;background:#12151b;border:1px solid #4a505c;box-sizing:border-box;}
.gvd-lvbar{height:13px;border:1px solid #4a505c;box-sizing:border-box;background:linear-gradient(90deg,#000,#fff);margin-top:5px;}
.gvd-lvrail{position:relative;height:15px;cursor:pointer;touch-action:none;}
.gvd-lvrail i{position:absolute;top:1px;width:18px;height:14px;margin-left:-9px;cursor:ew-resize;}
.gvd-lvrail i::before,.gvd-lvrail i::after{content:"";position:absolute;clip-path:polygon(50% 0,100% 100%,0 100%);}
.gvd-lvrail i::before{left:2px;top:0;width:14px;height:13px;background:#c9ced8;}
.gvd-lvrail i::after{left:4px;top:3px;width:10px;height:9px;background:var(--c);}
.gvd-lvrail i:hover::before,.gvd-lvrail i.on::before{background:#D4537E;}
.gvd-lvnums{display:flex;justify-content:space-between;margin:0 -8px;}
.gvd-lvnums input{width:calc(52px * var(--gve-fs, 1));background:#12151b;color:#fff;border:1px solid #2e3440;border-radius:5px;padding:2px 4px;font-size:inherit;text-align:center;}
.gvd-line .gvd-color{flex:1 1 0;min-width:0;height:calc(24px * var(--gve-fs, 1));padding:2px;background:#12151b;border:1px solid #2e3440;border-radius:5px;cursor:pointer;}
.gvd-line .gvd-hex{width:calc(78px * var(--gve-fs, 1));background:#12151b;color:#fff;border:1px solid #2e3440;border-radius:5px;padding:2px 5px;font-size:inherit;font-family:monospace;}
.gvd-keys{display:inline-flex;align-items:center;flex:0 0 auto;margin-left:-4px;}
.gvd-keys button{background:none;border:0;color:#8a909c;padding:0 2px;cursor:pointer;font-size:calc(13px * var(--gve-fs, 1));line-height:1;}
.gvd-keys button:hover{color:#fff;} .gvd-keys .has{color:#D4537E;}
.gvd-klane{display:flex;align-items:center;gap:8px;} .gvd-klane[hidden]{display:none;}
.gvd-krail{position:relative;flex:1;height:14px;background:#12151b;border:1px solid #2e3440;border-radius:4px;margin:0 6px;}
.gvd-krail i{position:absolute;top:2px;width:8px;height:8px;margin-left:-4px;background:#8a909c;transform:rotate(45deg);cursor:pointer;} .gvd-krail i.on,.gvd-krail i:hover{background:#D4537E;}
.gvd-krail u{position:absolute;top:0;bottom:0;width:1px;background:#e0a030;pointer-events:none;}
.gvd-adjadd{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:6px;}
.gvd-adjs{display:flex;flex-direction:column;gap:6px;margin-top:2px;}
.gvd-adj{border:1px solid #444;border-radius:6px;padding:7px 8px;display:flex;flex-direction:column;gap:6px;}
.gvd-adj.off .gvd-line,.gvd-adj.off b{opacity:.45;}
.gvd-adjtop{display:flex;align-items:center;gap:7px;color:#ccc;font-size:calc(11px * var(--gve-fs, 1));}
.gvd-adjtop b{color:#fff;flex:1;}
.gvd-adj input{margin:0;accent-color:#D4537E;}
.gvd-line{display:flex;align-items:center;gap:9px;font-size:calc(11px * var(--gve-fs, 1));color:#ccc;}
.gvd-line>span:first-child{width:calc(56px * var(--gve-fs, 1));flex:0 0 auto;}
.gvd-line input[type=range]{flex:1 1 0;min-width:0;}
.gvd-line .gve-mkckpt{flex:1 1 0;}
.gvd-line input[type=number]{width:calc(56px * var(--gve-fs, 1));background:#12151b;color:#fff;border:1px solid #2e3440;border-radius:5px;padding:2px 4px;font-size:inherit;}
.gvd-line .u{width:16px;color:#888;}
.gvd-models summary{cursor:pointer;display:flex;gap:10px;align-items:center;list-style:none;}
.gvd-models summary::-webkit-details-marker{display:none;}
.gvd-models summary::before{content:"\\25b8";color:#888;}
.gvd-models[open] summary::before{content:"\\25be";}
.gvd-ok{color:#7fe0b8;font-size:calc(11px * var(--gve-fs, 1));}
.gvd-ok.bad{color:#ffc877;}
.gvd-mrows{display:flex;flex-direction:column;gap:6px;margin-top:8px;}
.gvd-mrows .gve-mkckpt{flex:1 1 0;}
.gvd-off button:disabled{opacity:.45;cursor:default;}
.gvd-side a{color:#ed93b1;}
.gvd-badge{margin-left:5px;}
.gve-tmclip.gvd-no{filter:saturate(.25) brightness(.75);}
.gvd-checks{display:inline-flex;gap:3px 12px;flex-wrap:wrap;align-items:center;}
.gvd-checks label{display:inline-flex;align-items:center;gap:4px;cursor:pointer;color:#ddd;font-size:calc(11px * var(--gve-fs, 1));white-space:nowrap;line-height:1.3;}
.gvd-checks label.off{opacity:.38;cursor:default;}
.gvd-checks input{margin:0;accent-color:#D4537E;width:13px;height:13px;cursor:inherit;}
.gvd-view{position:absolute;overflow:hidden;pointer-events:none;}
.gvd-view video,.gvd-view img{position:absolute;inset:0;width:100%;height:100%;object-fit:fill;display:block;}
`;

const post = async (path, body) => (await api.fetchApi(ROUTE + path, { method: "POST", timeoutMs: null, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) })).json();
const get = async (path) => (await api.fetchApi(ROUTE + path)).json();
const remember = (k, v) => { try { localStorage.setItem(k, v); } catch { } };
const recall = (k) => { try { return localStorage.getItem(k) || ""; } catch { return ""; } };
function styles() {
  if (document.getElementById("geiru-video-depth-css")) return;
  const s = document.createElement("style"); s.id = "geiru-video-depth-css"; s.textContent = CSS; document.head.append(s);
}
export const depthInfo = (body) => post("/depth_info", body);
/** The small copy with the adjustments on. It takes a few seconds to make; null when it couldn't be made or isn't wanted any more. */
export async function adjustedCopy(body, wanted = () => true) {
  for (let i = 0; i < 4 && wanted(); i++) {
    const r = await post("/depth_look_copy", body);
    if (!r.ok) throw new Error(r.error);
    if (r.view) return r.view;                            // (null: another change was asked for in between)
    await new Promise((f) => setTimeout(f, 700));
  }
  return null;
}
/** The adjustments that are on and do something. */
const LEVELS = { black: 0, mid: 1, white: 100, out_black: 0, out_white: 100 };              // these change nothing
const LEVEL_KEYS = Object.keys(LEVELS);
const REST = { blur: { amount: 0 }, threshold: { near: 100, far: 0 }, levels: LEVELS };                                       // where each kind does nothing
const START = { grow: 0, feather: 0, opacity: 100, amount: 0, near: 100, far: 0, level: 50, color: "#00ff00", ...LEVELS };       // the values when there are none
const keysOf = (a, k) => a.keys?.[k] || [];
const nowKey = (q, t) => Math.abs(q[0] - t) < 0.5 / FPS;
/** A setting at t seconds in the file: straight from one keyframe to the next, held before the first and after the last (as _at in geiru_video_depth.py). */
export function adjustAt(a, k, t) {
  const q = keysOf(a, k);
  if (!q.length) return a[k] ?? START[k];
  if (t <= q[0][0]) return q[0][1];
  if (t >= q[q.length - 1][0]) return q[q.length - 1][1];
  const n = q.findIndex((x) => x[0] > t), [t0, v0] = q[n - 1], [t1, v1] = q[n], f = (t - t0) / (t1 - t0);
  if (k !== "color") return v0 + (v1 - v0) * f;
  return "#" + [1, 3, 5].map((j) => Math.round(parseInt(v0.slice(j, j + 2), 16) * (1 - f) + parseInt(v1.slice(j, j + 2), 16) * f).toString(16).padStart(2, "0")).join("");
}
export const liveAdjust = (depth) => (Array.isArray(depth?.adjust) ? depth.adjust : []).filter((a) => {
  if (!a || a.on === false) return false;
  const all = (k, v) => (keysOf(a, k).length ? keysOf(a, k).every((q) => +q[1] === v) : +(a[k] ?? START[k]) === v), rest = REST[a.kind];
  return !all("opacity", 0) && (rest ? !Object.keys(rest).every((k) => all(k, rest[k])) : a.kind === "fill" || a.kind === "color");
});

const fmt = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
const spell = (s) => s < 90 ? `${Math.max(5, Math.round(s / 5) * 5)} seconds` : s < 5400 ? `${Math.round(s / 60)} minutes` : `${(s / 3600).toFixed(1)} hours`;

/** A small video of depth laid over `box`, which follows the main video, plus one full frame when it is paused.
 *  Used by the Edit screen and by the node's own viewer (there without the full frame). */
export class DepthView {
  constructor(master, box, url, { sharp = false } = {}) {
    styles();
    this.master = master; this.box = box; this.url = url; this.sharp = sharp; this.file = ""; this.segs = []; this.base = 0;
    this.wrap = document.createElement("div"); this.wrap.className = "gvd-view"; this.wrap.style.display = "none";
    this.vid = document.createElement("video"); this.vid.muted = true; this.vid.playsInline = true; this.vid.preload = "auto";
    this.wrap.append(this.vid);
    if (sharp) { this.img = document.createElement("img"); this.img.alt = ""; this.img.style.display = "none"; this.wrap.append(this.img); }
    box.append(this.wrap);
    this.follow = () => this.sync();
    for (const e of ["play", "pause", "seeked", "timeupdate"]) master.addEventListener(e, this.follow);
  }
  /** The saved depth to show: what /depth_info gave. */
  set(d) {
    const key = d?.key || "";
    this.segs = d?.segs || []; this.base = d?.base || 0;
    if (key !== this.key || !this.segs.length) { this.frame = ""; if (this.img) this.img.style.display = "none"; }
    this.key = key;
    const file = this.segs.length ? d.view || "" : "";
    if (file !== this.file) {
      this.file = file;
      if (file) this.vid.src = this.url(file); else { this.vid.removeAttribute("src"); this.vid.load?.(); }
    }
    this.sync();
  }
  /** in the node's viewer: the crop's part of the picture as it lies in the box, un-mirrored. null = the whole box. */
  placeIn(crop, mirror) { this.inBox = { crop, mirror }; this.sync(); }
  lay() {
    const { crop, mirror } = this.inBox, W = this.box.clientWidth, H = this.box.clientHeight, vw = this.master.videoWidth, vh = this.master.videoHeight;
    for (const e of [this.vid]) { e.style.objectFit = crop ? "fill" : "contain"; e.style.transform = crop && mirror ? "scaleX(-1)" : ""; }
    if (!crop || !W || !vw) { Object.assign(this.wrap.style, { left: "0", top: "0", width: "100%", height: "100%" }); return; }
    const k = Math.min(W / vw, H / vh), dw = vw * k, dh = vh * k, x = mirror ? 1 - crop.x - crop.w : crop.x;
    Object.assign(this.wrap.style, { left: `${(W - dw) / 2 + x * dw}px`, top: `${(H - dh) / 2 + crop.y * dh}px`, width: `${crop.w * dw}px`, height: `${crop.h * dh}px` });
  }
  place(crop) {
    if (crop) Object.assign(this.wrap.style, { left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.w * 100}%`, height: `${crop.h * 100}%` });
    else Object.assign(this.wrap.style, { left: "0", top: "0", width: "100%", height: "100%" });
  }
  look({ on, invert = false, opacity = 1 }) {
    this.on = on; this.wrap.style.opacity = String(opacity); this.wrap.style.filter = invert ? "invert(1)" : ""; this.sync();
  }
  /** The piece that has the frame at `t` seconds of the video, or null. */
  at(t) {
    const p = t * FPS;
    for (const s of this.segs) if (p > s[3] - 0.75 && p < s[3] + s[2] - s[1] + 0.25) return s;
    return null;
  }
  sync() {
    const m = this.master, t = m.currentTime || 0, seg = this.at(t), show = !!(this.on && seg && this.file);
    this.wrap.style.display = show ? "" : "none";
    this.shown = !!seg;
    if (show && this.inBox) this.lay();
    this.onSync?.();
    if (!show) { if (!this.vid.paused) this.vid.pause(); return; }
    const want = Math.max(0, t - this.base / FPS + 0.5 / FPS), v = this.vid;
    if (m.paused) {
      if (!v.paused) v.pause();
      if (Math.abs(v.currentTime - want) > 0.02) { try { v.currentTime = want; } catch { } }
      if (this.sharp) this.still(seg, t);
    } else {
      if (this.img) this.img.style.display = "none";
      if (Math.abs(v.currentTime - want) > 0.12) { try { v.currentTime = want; } catch { } }
      v.playbackRate = m.playbackRate;
      if (v.paused) v.play().catch(() => { });
    }
  }
  /** The time in the file, in seconds, of the depth frame shown at t: what ComfyUI counts with. */
  timeOf(t) {
    const seg = this.at?.(t); if (!seg) return Math.round(t * FPS) / FPS;
    return (seg[3] + Math.max(0, Math.min(seg[2] - seg[1] - 1, Math.round(t * FPS - seg[3])))) / FPS;
  }
  /** The full-size frame, once the picture has stood still for a moment. With adjustments on (this.adjusted() gives
   *  {sig, body}) ComfyUI puts them on that frame; while a slider moves, the last picture stays until the next one is in. */
  still(seg, t) {
    const i = Math.max(seg[1], Math.min(seg[2] - 1, seg[1] + Math.round(t * FPS - seg[3]))), adj = this.adjusted?.() || null;
    const at = `${ROUTE}/depth_frame?key=${this.key}&file=${encodeURIComponent(seg[0])}&i=${i}`, want = `${at}|${adj?.sig || ""}`;
    if (want === this.frame) { if (this.loaded === want) this.img.style.display = ""; return; }
    const same = !!this.loaded && this.loaded.startsWith(at + "|") && this.img.style.display !== "none";
    this.spot = { key: this.key, file: seg[0], i, place: seg[3] + i - seg[1] }; this.onSpot?.();
    this.frame = want; this.job = { at, body: adj && { ...adj.body, key: this.key, file: seg[0], i, place: seg[3] + i - seg[1] } };
    if (!same) this.img.style.display = "none";
    if (this.busy) return;                                // the loop below takes the newest one when it is done
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.fetchStill(), same ? 20 : 150);
  }
  async fetchStill() {
    this.busy = true;
    while (this.frame && this.loaded !== this.frame && !this.gone && this.master.paused) {
      const want = this.frame, job = this.job;
      let src = "", blob = "", bad = "";
      try {
        if (job.body) {
          const r = await api.fetchApi(ROUTE + "/depth_look", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(job.body) });
          if ((r.headers.get("content-type") || "").includes("json")) bad = (await r.json()).error || "";
          else if (r.status === 200) src = blob = URL.createObjectURL(await r.blob());
        } else src = api.apiURL(job.at);
        if (src && !this.gone) await new Promise((ok, no) => { this.img.onload = ok; this.img.onerror = no; this.img.src = src; });
      } catch { src = ""; }
      if (blob) { if (this.blob) URL.revokeObjectURL(this.blob); this.blob = blob; }
      if (this.gone) break;
      if (want === this.frame) this.onNote?.(bad);
      if (!src) { if (want === this.frame) { this.img.style.display = "none"; break; } continue; }
      this.loaded = want;
      if (this.master.paused && want.split("|")[0] === this.frame.split("|")[0]) this.img.style.display = "";
    }
    this.busy = false;
    if (this.gone && this.blob) { URL.revokeObjectURL(this.blob); this.blob = ""; }
  }
  drop() {
    clearTimeout(this.timer); this.gone = true;
    if (this.blob && !this.busy) { URL.revokeObjectURL(this.blob); this.blob = ""; }
    for (const e of ["play", "pause", "seeked", "timeupdate"]) this.master.removeEventListener(e, this.follow);
    try { this.vid.pause(); this.vid.removeAttribute("src"); this.vid.load(); } catch { }
    if (this.img) { this.img.onload = null; this.img.removeAttribute("src"); }
    this.wrap.remove(); this.segs = [];
  }
}

/** The checkboxes by a picture: what to look at. Any of them can be on together. What isn't made yet is greyed out.
 *  state: { video, mask, fill, depth } (true/false). */
export const VIEWS = [
  ["video", "video", "The video itself. Off: the others are shown on black."],
  ["mask", "latent mask", "The latent mask: the part MiniMax re-makes, as a tint."],
  ["fill", "masked video", "The masked areas filled in, close to what modified_video sends out on masked video. See-through here so you can see what is behind; the output itself is solid."],
  ["depth", "depth map", "The depth map. Together with the video it is see-through."],
];
export class ViewChecks {
  constructor(onChange) {
    styles();
    this.el = document.createElement("span"); this.el.className = "gvd-checks"; this.in = {};
    for (const [k, label, tip] of VIEWS) {
      const l = document.createElement("label"), i = document.createElement("input"); i.type = "checkbox"; i.dataset.view = k;
      i.onchange = () => onChange(k, i.checked);
      l.append(i, label); l.dataset.tip = tip; this.el.append(l); this.in[k] = i;
    }
  }
  /** missing: { mask: "why it can't be shown", ... }. Returns what is really shown. */
  set(state, missing) {
    const show = {};
    for (const [k] of VIEWS) show[k] = !!state[k] && !missing[k];
    if (!Object.values(show).some(Boolean)) show.video = true;           // never an empty picture
    for (const [k, , tip] of VIEWS) {
      const i = this.in[k], l = i.parentNode;
      i.checked = show[k]; i.disabled = !!missing[k]; l.classList.toggle("off", !!missing[k]); l.title = missing[k] || tip;
    }
    return show;
  }
}

/** The Depth tab. host: the Edit screen. kit: { el, hooks, viewURL } from geiru_video_edit.mjs. */
export class DepthMode {
  constructor(host, { el, hooks, viewURL }) {
    this.host = host; this.el = el; this.hooks = hooks;
    styles();
    this.depth = { size: "same", detail: "auto", invert: false, ...(host.item.depth || {}) };
    this.pick = null; this.d = null; this.run = null;
    this.over = new DepthView(host.media, host.cropBox, viewURL, { sharp: true });
    this.over.adjusted = () => liveAdjust(this.depth).length ? { sig: this.adjSig(), body: this.body() } : null;
    this.over.onSpot = () => this.hists?.length && this.histSoon();
    this.over.onNote = (t) => { this.adjErr = t; this.adjNote(); };
    if (Array.isArray(this.depth.adjust)) this.depth.adjust = JSON.parse(JSON.stringify(this.depth.adjust));
    this.applied = JSON.stringify(this.depth.adjust || []);                          // the adjustments as last applied
    this.build(); this.adjList(); this.syncUse();
    this.moved = () => { this.head(); if (this.active) this.keyShow(); };
    for (const e of ["seeked", "timeupdate"]) host.media.addEventListener(e, this.moved);
    this.load();                               // the picture's depth checkbox needs it on every tab
    this.resume();                             // a build may already be running (the editor was closed, or the page refreshed)
  }

  build() {
    const el = this.el, B = (t, title, onclick, c = "") => el("button", { class: "gve-btn gve-sm " + c, title, onclick }, t);
    this.note = el("div", { class: "gve-mknote" }); this.note.style.cssText = "pointer-events:none;left:auto;right:8px;";
    this.host.stageEl.append(this.note);
    this.rows = el("div", { class: "gvd-rows" });
    this.pickBtns = el("span", { class: "gvd-picks" },
      B("All", "Pick every clip", () => this.picks((s) => s !== "past")),
      B("Not built", "Pick the clips that aren't built or need a rebuild", () => this.picks((s) => s === "none" || s === "stale")),
      B("None", "Pick nothing", () => this.picks(() => false)));
    this.warn = el("div", { class: "gvd-warn" });
    this.go = el("button", { class: "gve-btn gve-mkgo", onclick: () => this.run ? this.stop() : this.start() }, "\u25b6 Build depth");
    this.est = el("span", { class: "gve-mkhint" });
    this.bar = el("div", { class: "gvd-bar", hidden: true }, el("div", {}));
    this.stat = el("div", { class: "gve-mkstatus" });
    const lbl = (title, ...k) => el("label", { class: "gve-mklbl", title }, ...k);
    this.sizeSel = el("select", { class: "gve-mkckpt", onchange: (e) => this.change({ size: e.target.value }) });
    this.detailSel = el("select", { class: "gve-mkckpt", onchange: (e) => this.change({ detail: e.target.value }) },
      ...[["auto", "auto"], ["4", "4 \u00b7 normal"], ["2", "2 \u00b7 sharper, 1.9\u00d7 the time"], ["1", "1 \u00b7 sharpest, 3.4\u00d7 the time"]].map(([v, t]) => el("option", { value: v }, t)));
    this.invertIn = el("input", { type: "checkbox", onchange: (e) => this.change({ invert: e.target.checked }) });
    this.modelSel = {};
    const model = (k, label, title) => lbl(title, label, this.modelSel[k] = el("select", { class: "gve-mkckpt", onchange: (e) => this.model(k, e.target.value) }));
    this.fastIn = el("input", { type: "checkbox", onchange: (e) => remember(FAST_KEY, e.target.checked ? "1" : "") });
    this.fastIn.checked = recall(FAST_KEY) === "1";
    this.modelNote = el("span", { class: "gvd-ok" });
    this.models = el("details", { class: "gvd-models" }, el("summary", {}, el("span", { class: "gve-lyrcap" }, "Models"), this.modelNote),
      el("div", { class: "gvd-mrows" },
        model("unet", "H3 model", "The MiniMax H3 Ref2VA model, from models/diffusion_models."),
        model("lora", "depth LoRA", "Rowan3D's depth LoRA, from models/loras."),
        model("head", "depth head", "Rowan3D's depth head, from models/depth_heads."),
        model("vae", "video VAE", "The fp16 H3 video VAE, from models/vae. The int8 one gives errors in the depth."),
        this.fastLbl = lbl("H3Depth's fast decoder: about twice as fast at decoding, says Rowan3D. Compare the picture before you rely on it.", this.fastIn, "fast decoder")));
    const link = () => el("a", { href: H3DEPTH, target: "_blank", rel: "noopener noreferrer" }, "Rowan3D's H3Depth");
    this.side = el("div", { class: "gve-lyrside gvd-side gvd-off" },
      el("div", { class: "gve-lyrcard" },
        el("div", { class: "gve-lyrhead" }, el("span", { class: "gve-lyrcap" }, "Depth maps"), el("span", { class: "gve-mkhint" }, "near is bright, far is dark"),
          el("span", { class: "gve-tmspace" }), this.pickBtns),
        this.rows, this.warn, el("div", { class: "gvd-gorow" }, this.go, this.est), this.bar, this.stat),
      el("div", { class: "gve-lyrcard" },
        el("div", { class: "gve-lyrhead" }, el("span", { class: "gve-lyrcap" }, "Depth adjustments"), el("span", { class: "gve-mkhint" }, "no rebuild needed")),
        el("div", { class: "gvd-adjadd" },
          B("+ Blur", "Add a blur: smooths out straps, folds and lumps in the depth map.", () => this.addAdj({ kind: "blur", on: true, mask: "", amount: 12 })),
          B("+ Threshold", "Add a threshold: everything nearer than the near limit, or farther than the far limit, is flattened to that limit.", () => this.addAdj({ kind: "threshold", on: true, mask: "", near: 100, far: 0 })),
          B("+ Fill", "Add a fill: paints the picked mask one flat depth (a grey).", () => this.addAdj({ kind: "fill", on: true, mask: this.host.item.mask ? "all" : "", level: 50 })),
          B("+ Color Fill", "Add a color fill: paints the picked mask one flat color, on top of the grey depth map.", () => this.addAdj({ kind: "color", on: true, mask: this.host.item.mask ? "all" : "", color: "#00ff00" })),
          B("+ Levels", "Add levels: black, mids and white, and output black and white, like in a photo or video editor.", () => this.addAdj({ kind: "levels", on: true, mask: "", ...LEVELS }))),
        this.adjRows = el("div", { class: "gvd-adjs" }), this.adjWarn = el("div", { class: "gvd-warn", style: "margin:6px 0 0" })),
      el("div", { class: "gve-lyrcard gvd-set" }, el("div", {}, el("span", { class: "gve-lyrcap" }, "Depth settings")),
        lbl("The size of the depth map. Same as the clips is sharpest; smaller is much faster. It is always sent out at the clip's size.", "size", this.sizeSel),
        lbl("How finely small, fast things are followed (H3Depth's frames per latent). auto picks by how much is moving.", "motion detail", this.detailSel),
        lbl("Near is dark instead of bright. No rebuild needed.", this.invertIn, "invert")),
      el("div", { class: "gve-lyrcard" }, this.models),
      this.bottom = el("div", { class: "gve-lyrcard gve-helpbox" },
        el("div", { class: "gve-mkhelp" }, "Build the depth before you run. Clips next to each other are built in one pass, then cut. Each clip is saved as it finishes, so Stop only loses the one in progress."),
        el("div", { class: "gve-mkhelp" }, "Depth maps are made with ", link(), ".")));
    const job = (label, title, kind) => B(label, title, async (e) => {
      if (this.needsSave()) { this.say("Press Apply these Changes first, so the file has these depth adjustments.", true); return; }
      const b = e.currentTarget; b.disabled = true;
      try { this.say(await this.hooks[kind === "clips" ? "exportClips" : "exportVideo"]("depth", (t) => this.say(t))); }
      catch (err) { this.say(err.message, true); }
      finally { b.disabled = false; this.draw(); }
    });
    this.exVideo = job("Export depth video", "Save the depth map of the whole kept video as one file, in output/geiru_video_exports/. All the clips have to be built.", "video");
    this.exClips = job("Export depth clips", "Save every clip's depth map as its own file, in output/prepped_video/<split_name>_depth/. All the clips have to be built.", "clips");
    this.disk = el("span", { class: "gve-mkhint" });
    this.del = B("Delete depth files", "Delete this video's saved depth maps from the disk (click twice).", () => this.remove(), "gve-danger");
    this.useBtn = B("Apply these Changes", "", () => this.use(), "primary");
    this.under = el("div", { class: "gve-mkui gve-actbox gvd-off" }, el("div", { class: "gve-tmfoot act" }, this.exVideo, this.exClips, this.del, this.disk,
      el("span", { class: "gve-tmspace" }), this.useBtn, B("Close", "Close the editor", () => this.host.tryClose())));
  }

  say(t, bad = false) { this.stat.textContent = t || ""; this.stat.classList.toggle("err", !!bad); }

  /** The video as the editor shows it now (also a trim or crop that isn't applied yet), and the clip settings. */
  body(extra) {
    const it = this.host.edited();
    it.depth = { ...this.depth };
    return { ...this.hooks.depthBody(it), ...extra };
  }

  async load(extra = {}) {
    const n = this.asked = (this.asked || 0) + 1;
    let d;
    try { d = await depthInfo(this.body({ view: true, disk: true, models: this.active && !this.lists, ...extra })); }
    catch (e) { d = { ok: false, error: "ComfyUI didn't answer: " + e.message }; }
    if (this.closed || n !== this.asked) return;
    if (!d.ok) { this.say(d.error, true); return; }
    if (d.look && this.d?.key === d.key && this.d.view) d.view = this.d.view;        // plays on until the adjusted one is made
    this.d = d;
    if (d.models) this.fill(d.models);
    this.over.place(d.crop); this.over.set(d);
    if (d.look) this.copyAdj();
    if (!this.pick || this.pick.length !== d.status.length) this.pick = d.status.map((s) => s === "none" || s === "stale");
    this.list(); this.draw();
    this.host.refreshMaskLayer();              // the depth checkbox
  }

  fill(m) {
    this.lists = m;
    let kept = {}; try { kept = JSON.parse(recall(MODELS_KEY) || "{}") || {}; } catch { }
    const own = this.depth.models || {};
    let missing = 0;
    for (const [k, s] of Object.entries(this.modelSel)) {
      const names = m.lists[k] || [], want = [own[k], kept[k], m.picked[k]].find((v) => v && names.includes(v)) || "";
      s.replaceChildren(...(want ? [] : [this.el("option", { value: "" }, "not found: pick one")]), ...names.map((v) => this.el("option", { value: v }, v)));
      s.value = want; if (!want) missing += 1;
    }
    this.fastLbl.style.display = m.fast ? "" : "none";
    this.modelNote.textContent = m.error ? "H3Depth isn't ready" : missing ? `${missing} not found` : "\u2713 all found";
    this.modelNote.classList.toggle("bad", !!(m.error || missing));
    if (missing || m.error) this.models.open = true;
    if (m.error) {
      this.stat.classList.add("err");
      this.stat.replaceChildren(m.error.replace(H3DEPTH, "").replace("Put  in", "Put it in") + " ", this.el("a", { href: H3DEPTH, target: "_blank", rel: "noopener noreferrer" }, "Open H3Depth's page"));
    }
  }

  model(k, v) {
    let kept = {}; try { kept = JSON.parse(recall(MODELS_KEY) || "{}") || {}; } catch { }
    remember(MODELS_KEY, JSON.stringify({ ...kept, [k]: v }));
    this.change({ models: { ...(this.depth.models || {}), [k]: v } });
  }

  /** The settings that are saved with the edit: the adjustments only as they were last applied. */
  kept() { return { ...this.depth, adjust: JSON.parse(this.applied) }; }

  /** Adjustments changed since Apply these Changes. */
  needsSave() { return JSON.stringify(this.depth.adjust || []) !== this.applied; }

  /** Apply these Changes: the node uses the adjustments as they are now. Like the mask's, it saves the trim and crop too. */
  use() {
    this.applied = JSON.stringify(this.depth.adjust || []); this.used = true;
    this.host.item.depth = this.kept(); this.hooks.onDepth?.(this.kept());
    if (this.host.editState() !== this.host.saved) this.host.apply(true);
    this.syncUse();
  }

  /** The button says where things stand, like the one on the Mask tab. */
  syncUse() {
    const b = this.useBtn, dirty = this.needsSave(), done = !dirty && (this.used || this.applied !== "[]");
    b.disabled = !dirty; b.textContent = done ? "Changes Applied" : "Apply these Changes"; b.classList.toggle("gve-done", done);
    b.title = done ? "The depth adjustments are saved on the video. Change something and this turns back into Apply these Changes."
      : dirty ? "Save these depth adjustments onto the video. The node uses them from the next run. The trim and crop you set on the other tab are saved too. The editor stays open." : "Nothing to save yet: add a depth adjustment first";
  }

  /** A setting (not an adjustment) was changed: it is saved with the edit right away, and the list shows what needs a rebuild. */
  change(what) {
    const looks = Object.keys(what).join() === "invert";
    this.depth = { ...this.depth, ...what };
    this.host.item.depth = this.kept();
    this.hooks.onDepth?.(this.kept());
    if (looks) { this.draw(); if (liveAdjust(this.depth).some((a) => a.kind === "color")) this.showAdj(); } else { this.pick = null; this.load(); }
  }

  /* ---- adjustments ---------------------------------------------------- */

  /** What the adjusted picture depends on, besides the frame. */
  adjSig() {
    const it = this.host.item;
    const live = liveAdjust(this.depth);
    return JSON.stringify([live, live.some((a) => a.kind === "color") && !!this.depth.invert, it.mask, it.mask_layers, it.mask_rotate, this.host.rotate, this.host.mirror]);
  }

  addAdj(a) { this.setAdj([...(this.depth.adjust || []), a]); }

  /** The list was changed: draw it again and show it. */
  setAdj(list) { this.depth = { ...this.depth, adjust: list }; this.adjList(); this.showAdj(); }

  /** Shown right away, saved with Apply these Changes; the small copy for playing is made once the changes stop for a moment. */
  showAdj() {
    this.syncUse(); this.over.sync(); this.head(); this.adjNote(); this.histSoon();
    clearTimeout(this.adjTimer);
    this.adjTimer = setTimeout(() => this.copyAdj(), 700);
  }

  /** The small copy with the adjustments on, for playing. Until it is there, the one from before plays. */
  async copyAdj() {
    if (this.closed || !this.d?.segs?.length) return;
    const n = this.copyNo = (this.copyNo || 0) + 1, wanted = () => !this.closed && n === this.copyNo;
    this.copying = true; this.head();
    try {
      const view = await adjustedCopy(this.body(), wanted);
      if (!wanted()) return;
      if (view) { this.d.view = view; delete this.d.look; this.over.set(this.d); }
      this.adjErr = "";
    } catch (e) { if (wanted()) this.adjErr = e.message; }
    if (!wanted()) return;
    this.copying = false; this.head(); this.adjNote();
  }

  /** The Mask tab's layers as they were last applied. */
  layers() { return (this.host.item.mask_layers || []).map((l) => ({ id: String(l.id), name: l.name || l.kind, empty: l.kind === "auto" && !l.result })); }

  adjNote() {
    const lay = this.layers(), list = liveAdjust(this.depth), gone = list.some((a) => a.mask && a.mask !== "all" && !lay.some((l) => l.id === a.mask)) || (list.some((a) => a.mask === "all") && !this.host.item.mask);
    const t = gone ? "An adjustment is set to a mask that isn't there. Pick another one, or press Apply these Changes on the Mask tab." : this.adjErr || "";
    this.adjWarn.textContent = t; this.adjWarn.hidden = !t;
  }

  /* Keyframes, the way Premiere does them: a setting without any has one value. The diamond adds one at the playhead; from
   * then on, changing the setting sets the keyframe on that frame. Kept as a.keys = {setting: [[seconds in the file, value]]}. */

  /** The playhead as the time of the depth frame it is on. */
  keyTime() { return this.over.timeOf(this.host.media.currentTime || 0); }
  val(a, k) { return adjustAt(a, k, this.keyTime()); }

  /** Set one setting at the playhead. ks: the settings that share a diamond (all of Levels). */
  setVal(a, ks, k, v) {
    if (!ks.some((q) => keysOf(a, q).length)) { a[k] = v; return; }
    const t = this.keyTime(), now = Object.fromEntries(ks.map((q) => [q, adjustAt(a, q, t)]));
    for (const q of ks) this.setKey(a, q, t, q === k ? v : now[q]);
    this.keyShow();
  }
  setKey(a, k, t, v) {
    const q = keysOf(a, k).filter((x) => !nowKey(x, t));
    q.push([Math.round(t * 1e5) / 1e5, v]); q.sort((x, y) => x[0] - y[0]);
    (a.keys ||= {})[k] = q;
  }

  /** The diamond of a setting (or of a group of them) with a step to the keyframe before and after it. */
  keyBtns(a, ks) {
    const el = this.el, times = () => [...new Set(ks.flatMap((k) => keysOf(a, k).map((q) => q[0])))].sort((x, y) => x - y);
    const go = (by) => { const t = this.keyTime(), l = times(), to = by < 0 ? l.filter((x) => x < t - 0.5 / FPS).pop() : l.find((x) => x > t + 0.5 / FPS); if (to !== undefined) this.goKey(to); };
    const b = (t, title, f) => el("button", { type: "button", title, onclick: (e) => { e.preventDefault(); e.stopPropagation(); f(); } }, t);
    const prev = b("\u2039", "To the keyframe before", () => go(-1)), next = b("\u203a", "To the next keyframe", () => go(1));
    const dia = b("\u25c7", "", () => {
      const t = this.keyTime();
      if (times().some((x) => nowKey([x], t))) {
        for (const k of ks) {
          const v = adjustAt(a, k, t), q = keysOf(a, k).filter((x) => !nowKey(x, t));
          if (q.length) a.keys[k] = q; else if (a.keys) { delete a.keys[k]; a[k] = v; }                // the last one gone: it stays at that value
        }
        if (a.keys && !Object.keys(a.keys).length) delete a.keys;
      } else { const now = ks.map((k) => adjustAt(a, k, t)); ks.forEach((k, i) => this.setKey(a, k, t, now[i])); }
      this.keyShow(); this.showAdj();
    });
    this.keyUps.push(() => {
      const l = times(), on = l.some((x) => nowKey([x], this.keyTime()));
      prev.style.visibility = next.style.visibility = l.length ? "" : "hidden";
      dia.textContent = on ? "\u25c6" : "\u25c7"; dia.classList.toggle("has", !!l.length);
      dia.title = on ? "Remove the keyframe on this frame." : l.length ? "Add a keyframe on this frame. Changing the setting adds one too." : "Keyframes: add the first one on this frame. After that, move the playhead and change the setting to add more.";
    });
    return el("span", { class: "gvd-keys" }, prev, dia, next);
  }

  /** All the keyframes of an adjustment over the kept part of the video. */
  keyLane(a, ks) {
    const el = this.el, rail = el("div", { class: "gvd-krail" }), head = el("u", {}), lane = el("div", { class: "gvd-klane" }, rail,
      el("button", { type: "button", class: "gve-btn gve-sm", title: "Remove all the keyframes of this adjustment. Its settings stay as they are on this frame.", onclick: () => {
        for (const k of ks) if (keysOf(a, k).length) a[k] = this.val(a, k);
        delete a.keys; this.keyShow(); this.showAdj();
      } }, "Clear"));
    this.keyUps.push(() => {
      const times = [...new Set(ks.flatMap((k) => keysOf(a, k).map((q) => q[0])))].sort((x, y) => x - y), h = this.host, len = Math.max(0.01, h.end - h.start), at = (t) => Math.min(100, Math.max(0, (t - h.start) / len * 100)) + "%";
      lane.hidden = !times.length; if (!times.length) return;
      head.style.left = at(this.keyTime());
      const sig = JSON.stringify([times, h.start, h.end]);
      if (sig !== rail.sig) { rail.sig = sig; rail.replaceChildren(head, ...times.map((t) => { const i = el("i", { title: `Keyframe at ${(t - h.start).toFixed(2)} s from the start. Click to go there.`, onclick: () => this.goKey(t) }); i.style.left = at(t); return i; })); }
      [...rail.querySelectorAll("i")].forEach((x, n) => x.classList.toggle("on", nowKey([times[n]], this.keyTime())));
    });
    return lane;
  }

  /** To a keyframe: the middle of its frame, so the picture is surely that one. */
  goKey(t) { this.host.seek(t + 0.02 / FPS); }

  /** The settings, diamonds and lanes follow the playhead. */
  keyShow() { for (const f of this.keyUps || []) f(); }

  /** Levels the way Adobe's look: the histogram with black, mid and white handles under it, and the output bar with two.
   *  Shown as 0 to 255; kept as 0 to 100 like the other adjustments. */
  levelsBox(a, i) {
    const el = this.el, get = (k) => +this.val(a, k), set = (k, v) => this.setVal(a, LEVEL_KEYS, k, v), n255 = (v) => Math.round(v * 2.55), clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    const cv = el("canvas", { width: 512, height: 168, title: "How much of the picture is at each depth: far (black) on the left, near (white) on the right. With a mask picked, only what is inside it. Shows the paused frame." });
    const hands = {}, nums = {};
    const show = () => {
      const b = get("black"), w = get("white"), at = { black: b, white: w, mid: b + (w - b) * 0.5 ** get("mid"), out_black: get("out_black"), out_white: get("out_white") };
      for (const k in hands) hands[k].style.left = at[k] + "%";
      for (const k in nums) if (document.activeElement !== nums[k]) nums[k].value = k === "mid" ? get("mid").toFixed(2) : n255(get(k));
    };
    const put = (k, v) => {                                  // v: 0 to 255, or the mids themselves
      if (!Number.isFinite(v)) return show();
      if (k === "mid") set(k, clamp(Math.round(v * 100) / 100, 0.1, 9.99));
      else {
        v = clamp(Math.round(v), 0, 255);
        if (k === "black") v = Math.min(v, n255(get("white")) - 2); if (k === "white") v = Math.max(v, n255(get("black")) + 2);
        set(k, v / 255 * 100);
      }
      show(); this.over.sync();
    };
    const drag = (k, x) => {                                 // x: 0 to 1 along the rail
      if (k !== "mid") return put(k, x * 255);
      const b = get("black") / 100, w = get("white") / 100, t = clamp((x - b) / (w - b), 0.001, 0.999);
      put("mid", Math.log(t) / Math.log(0.5));
    };
    const rail = (keys) => {
      const r = el("div", { class: "gvd-lvrail" });
      for (const [k, c, title] of keys) { hands[k] = el("i", { title }); hands[k].style.setProperty("--c", c); r.append(hands[k]); }
      const x = (e) => { const q = r.getBoundingClientRect(); return clamp((e.clientX - q.left) / q.width, 0, 1); };
      let k = null, off = 0;
      r.onpointerdown = (e) => {
        if (e.button) return; e.preventDefault(); document.activeElement?.blur?.();
        const p = x(e), far = (q) => Math.abs(p - parseFloat(hands[q[0]].style.left) / 100);
        k = keys.find((q) => hands[q[0]] === e.target)?.[0]; off = k ? p - parseFloat(hands[k].style.left) / 100 : 0;
        if (!k) { k = [...keys].sort((m, n) => far(m) - far(n))[0][0]; drag(k, p); }          // next to a handle: the nearest one comes
        hands[k].classList.add("on"); r.setPointerCapture(e.pointerId);
      };
      r.onpointermove = (e) => { if (k) drag(k, clamp(x(e) - off, 0, 1)); };
      r.onpointerup = r.onpointercancel = () => { if (!k) return; hands[k].classList.remove("on"); k = null; this.showAdj(); };
      return r;
    };
    const num = (k, title) => {
      const n = nums[k] = el("input", { type: "number", title, min: k === "mid" ? 0.1 : 0, max: k === "mid" ? 9.99 : 255, step: k === "mid" ? 0.01 : 1 });
      n.onchange = () => { const v = n.value === "" ? NaN : +n.value; n.blur(); put(k, v); this.showAdj(); };
      return n;
    };
    const T = { black: "Black: everything at or below this becomes black (farthest).", mid: "Mids: to the left makes the middle brighter (nearer), to the right darker (farther). 1.00 = leave it.", white: "White: everything at or above this becomes white (nearest).",
      out_black: "What black is sent out as: nothing gets darker than this.", out_white: "What white is sent out as: nothing gets brighter than this." };
    const box = el("div", { class: "gvd-lv" },
      el("div", { class: "gvd-lvtop" }, el("span", {}, "input levels"), el("button", { class: "gve-btn gve-sm", title: "Put these levels back to where they change nothing.", onclick: () => { Object.assign(a, LEVELS); if (a.keys) { for (const k of LEVEL_KEYS) delete a.keys[k]; if (!Object.keys(a.keys).length) delete a.keys; } this.keyShow(); this.showAdj(); } }, "Reset"), this.keyBtns(a, LEVEL_KEYS)),
      cv, rail([["black", "#000", T.black], ["white", "#fff", T.white], ["mid", "#808080", T.mid]]), el("div", { class: "gvd-lvnums" }, num("black", T.black), num("mid", T.mid), num("white", T.white)),
      el("div", { class: "gvd-lvtop", style: "margin-top:5px" }, el("span", {}, "output levels")), el("div", { class: "gvd-lvbar" }), rail([["out_black", "#000", T.out_black], ["out_white", "#fff", T.out_white]]),
      el("div", { class: "gvd-lvnums" }, num("out_black", T.out_black), num("out_white", T.out_white)));
    show(); this.keyUps.push(show);
    this.hists.push({ cv, a, sig: "" }); this.histSoon();
    return box;
  }

  histSoon() { clearTimeout(this.histTimer); this.histTimer = setTimeout(() => this.drawHists(), 120); }

  /** Fill in the histograms that aren't up to date: another frame, or a change above them or to their mask. */
  async drawHists() {
    if (this.histBusy) { this.histAgain = true; return; }
    this.histBusy = true;
    for (const h of this.hists) {
      const s = this.over.spot, list = this.depth.adjust || [], no = list.indexOf(h.a) + 1;
      if (this.closed || !s || !no) continue;
      const it = this.host.item, held = [h.a, ...list.slice(0, no - 1)].some((x) => x.mask);
      const sig = JSON.stringify([s, no, list.slice(0, no - 1), h.a.mask, h.a.grow, h.a.feather, h.a.keys?.grow, h.a.keys?.feather, held ? [it.mask, it.mask_layers, it.mask_rotate] : 0, this.host.rotate, this.host.mirror]);
      if (sig === h.sig) continue;
      let bins = [];
      try { const r = await post("/depth_hist", { ...this.body(), ...s, no }); if (r.ok) bins = r.bins; } catch { }
      h.sig = sig;
      const c = h.cv.getContext("2d"), W = h.cv.width, H = h.cv.height, top = [...bins].sort((x, y) => y - x)[3] || Math.max(1, ...bins);
      c.clearRect(0, 0, W, H); c.fillStyle = "#c9ced8";
      bins.forEach((v, k) => { const y = v ? Math.max(2, Math.min(1, v / top) * (H - 6)) : 0; c.fillRect(k * W / 256, H - y, W / 256, y); });
      if (!bins.some((v) => v)) { c.fillStyle = "#8a909c"; c.font = "22px sans-serif"; c.textAlign = "center"; c.fillText(h.a.mask ? "the mask isn't on this frame" : "no depth on this frame", W / 2, H / 2 + 8); }
    }
    this.histBusy = false;
    if (this.histAgain) { this.histAgain = false; this.histSoon(); }
  }

  adjList() {
    this.hists = []; this.keyUps = [];
    const el = this.el, list = this.depth.adjust || [], lay = this.layers();
    this.adjListSig = JSON.stringify([lay, !!this.host.item.mask]);
    const move = (i, by) => { const l = [...list], [x] = l.splice(i, 1); l.splice(i + by, 0, x); this.setAdj(l); };
    const line = (a, k, label, title, max, unit, other = 0) => {
      const lo = { grow: -300, amount: 1 }[k] || 0;
      const num = el("input", { type: "number", min: lo, max, step: 1, value: a[k] ?? other }), bar = el("input", { type: "range", min: lo, max, step: 1, value: a[k] ?? other });
      const put = (v) => {
        v = Math.round(+v); if (!Number.isFinite(v)) v = Math.round(this.val(a, k));
        v = Math.min(max, Math.max(lo, v));
        if (k === "near") v = Math.max(v, Math.round(this.val(a, "far"))); if (k === "far") v = Math.min(v, Math.round(this.val(a, "near")));
        this.setVal(a, [k], k, v); num.value = bar.value = v; this.over.sync();
      };
      this.keyUps.push(() => { const v = Math.round(this.val(a, k)); if (document.activeElement !== num) num.value = v; if (+bar.value !== v) bar.value = v; });
      bar.oninput = () => put(bar.value); num.onchange = () => { const v = num.value; num.blur(); put(v === "" ? NaN : v); this.showAdj(); }; num.onkeydown = (e) => { if (e.key === "Enter") num.blur(); }; bar.onchange = () => { put(bar.value); this.showAdj(); };
      return el("div", { class: "gvd-line", title }, el("span", {}, label), bar, num, el("span", { class: "u" }, unit), this.keyBtns(a, [k]));
    };
    const colorRow = (a) => {
      const pick = el("input", { type: "color", class: "gvd-color", value: a.color || "#00ff00" }), hex = el("input", { type: "text", class: "gvd-hex", value: a.color || "#00ff00", maxlength: 7, spellcheck: "false" });
      const put = (v) => { v = v.toLowerCase(); this.setVal(a, ["color"], "color", v); pick.value = hex.value = v; this.over.sync(); };
      this.keyUps.push(() => { const v = this.val(a, "color"); if (document.activeElement !== hex) hex.value = v; if (pick.value !== v) pick.value = v; });
      pick.oninput = () => put(pick.value); pick.onchange = () => { put(pick.value); this.showAdj(); };
      hex.onchange = () => { const m = /^#?([0-9a-f]{6})$/i.exec(hex.value.trim()); hex.blur(); put(m ? "#" + m[1] : this.val(a, "color")); this.showAdj(); };
      hex.onkeydown = (e) => { if (e.key === "Enter") hex.blur(); };
      return el("div", { class: "gvd-line", title: "The color it is painted. It stays this color with invert on too." }, el("span", {}, "color"), pick, hex, this.keyBtns(a, ["color"]));
    };
    this.adjRows.replaceChildren(...(list.length ? list.map((a, i) => {
      const on = el("input", { type: "checkbox", title: "On or off, to compare", onchange: () => { a.on = on.checked; box.classList.toggle("off", !a.on); this.showAdj(); } });
      on.checked = a.on !== false;
      const opt = (v, t, off = false) => { const o = el("option", { value: v }, t); o.disabled = off; return o; };
      const lost = a.mask && a.mask !== "all" && !lay.some((l) => l.id === a.mask);
      const sel = el("select", { class: "gve-mkckpt", onchange: () => { a.mask = sel.value; this.adjList(); this.showAdj(); } },
        opt("", "none (whole picture)"), opt("all", this.host.item.mask ? "whole mask" : "whole mask (nothing masked yet)", !this.host.item.mask),
        ...lay.map((l) => opt(l.id, `layer: ${l.name}${l.empty ? " (no mask yet)" : ""}`, l.empty)), ...(lost ? [opt(a.mask, "a layer that isn't there any more")] : []));
      sel.value = a.mask || "";
      const b = (t, title, f, off = false) => { const x = el("button", { class: "gve-btn gve-sm", title, onclick: f }, t); x.disabled = off; return x; };
      const box = el("div", { class: "gvd-adj" + (on.checked ? "" : " off") },
        el("div", { class: "gvd-adjtop" }, on, el("b", {}, { blur: "Blur", fill: "Fill", color: "Color Fill", levels: "Levels" }[a.kind] || "Threshold"),
          b("\u25b2", "Do this one earlier", () => move(i, -1), i === 0), b("\u25bc", "Do this one later", () => move(i, 1), i === list.length - 1),
          b("\u2715", "Remove this adjustment", () => this.setAdj(list.filter((x) => x !== a)))),
        el("label", { class: "gvd-line", title: "Where this adjustment works. It follows the mask frame by frame. The Mask tab's layers show up here after Apply these Changes." }, el("span", {}, "mask"), sel),
        ...(a.mask ? [line(a, "grow", "grow", "Widen the picked mask by this many pixels of the clip, or shrink it below 0, for this adjustment only. The mask itself doesn't change.", 300, "px"),
          line(a, "feather", "feather", "Soft edge around the mask: solid inside, fading out over this width outside it. 0 = only a thin soft edge.", 300, "px")] : []),
        ...(a.kind === "blur" ? [line(a, "amount", "amount", "How soft, in pixels of the clip.", 300, "px")] : a.kind === "fill" ? [line(a, "level", "depth", "The depth it is painted: 100 = nearest (white), 0 = farthest (black).", 100, "", 50)] : a.kind === "color" ? [colorRow(a)] : a.kind === "levels" ? [
          this.levelsBox(a, i)] : [
          line(a, "near", "near limit", "Anything nearer (brighter) than this is flattened to it. 100 = leave it.", 100, ""),
          line(a, "far", "far limit", "Anything farther (darker) than this is flattened to it. 0 = leave it.", 100, "")]),
        line(a, "opacity", "opacity", "How strong this adjustment is. 100 = all of it, 50 = half of it mixed with the depth below, 0 = nothing.", 100, "%", 100),
        this.keyLane(a, [...(a.mask ? ["grow", "feather"] : []), ...({ blur: ["amount"], fill: ["level"], color: ["color"], levels: LEVEL_KEYS }[a.kind] || ["near", "far"]), "opacity"]));
      return box;
    }) : [el("div", { class: "gve-mkhint" }, "None: the depth map goes out as it was built.")]));
    this.keyShow(); this.adjNote();
  }

  picks(f) { if (!this.d || this.run) return; this.pick = this.d.status.map(f); this.draw(); }

  list() {
    const el = this.el, d = this.d;
    const sig = JSON.stringify(d.spans);
    if (sig !== this.listSig) {
      this.listSig = sig;
      this.rowEls = d.spans.map(([a, n], i) => {
        const cb = el("input", { type: "checkbox", onchange: (e) => { this.pick[i] = e.target.checked; this.draw(); } }), chip = el("span", { class: "gvd-chip" });
        const t0 = this.host.start;
        const r = el("div", { class: "gvd-row", title: "Click to jump to this clip", onclick: (e) => { if (e.target !== cb) this.host.seek(a / FPS); } },
          cb, el("b", {}, String(i + 1)), el("span", { class: "t" }, `${fmt(Math.max(0, a / FPS - t0))} \u2013 ${fmt(Math.max(0, a / FPS - t0) + n / FPS)}`), el("span", { class: "f" }, `${n} frames`), chip);
        r.cb = cb; r.chip = chip; return r;
      });
      this.rows.replaceChildren(...this.rowEls);
    }
    this.sizeSel.replaceChildren(...[["same", "same as the clips"], ["smaller", "smaller, faster"]].map(([v, t]) => el("option", { value: v }, `${t} (${d.sizes[v].join("\u00d7")})`)));
  }

  groups() {
    const g = [];
    (this.pick || []).forEach((p, i) => { if (!p) return; const l = g.at(-1); if (l && l.at(-1) === i - 1) l.push(i); else g.push([i]); });
    return g;
  }

  draw() {
    const d = this.d; if (!d || this.closed) return;
    const st = d.status, run = this.run, g = this.groups();
    const words = { built: "\u2713 built", none: "not built", stale: "needs a rebuild", past: "past the end", now: "building\u2026", wait: "waiting" };
    this.shownState = st.map((s, i) => run ? (run.done?.includes(i) ? "built" : run.now === i ? "now" : run.clips?.includes(i) ? "wait" : s) : s);
    this.rowEls.forEach((r, i) => {
      const s = this.shownState[i];
      r.cb.checked = !!this.pick[i]; r.cb.disabled = !!run || s === "past"; r.chip.className = "gvd-chip " + s; r.chip.textContent = words[s];
    });
    for (const b of this.pickBtns.children) b.disabled = !!run;
    this.sizeSel.value = this.depth.size; this.detailSel.value = this.depth.detail; this.invertIn.checked = !!this.depth.invert;
    for (const s of [this.sizeSel, this.detailSel, this.fastIn, ...Object.values(this.modelSel)]) s.disabled = !!run;
    const frames = g.reduce((a, x) => a + Math.round(d.spans[x.at(-1)][0] - d.spans[x[0]][0]) + d.spans[x.at(-1)][1], 0), n = (this.pick || []).filter(Boolean).length;
    this.go.textContent = run ? "\u25a0 Stop" : "\u25b6 Build depth";
    this.go.title = run ? "Stop building. The clips that are finished stay saved." : "Build the depth maps of the picked clips and save them.";
    this.go.disabled = !run && (!n || !!this.lists?.error || Object.values(this.modelSel).some((s) => !s.value));
    this.est.textContent = run ? "" : n ? `${n} clip${n > 1 ? "s" : ""} \u00b7 ${frames} frames \u00b7 about ${spell(frames * d.per_frame)}` : "pick the clips to build";
    this.est.title = d.measured ? "Worked out from your last builds." : "A guess, from an RTX 5090. It gets better after your first build.";
    const w = [];
    if (!run && n) {
      if (g.length > 1) w.push(`These clips aren't all next to each other, so they take ${g.length} passes.`);
      if (g.some((x) => st[x[0] - 1] === "built" || st[x.at(-1) + 1] === "built")) w.push("The brightness can step a little where a new pass meets clips built before. Pick All to avoid it.");
      else if (g.length > 1) w.push("The brightness can differ between passes.");
    }
    this.warn.textContent = w.join(" "); this.warn.hidden = !w.length;
    this.bar.hidden = !run;
    const all = st.every((s) => s === "built" || s === "past") && st.includes("built");
    this.exVideo.disabled = this.exClips.disabled = !all || !!run;
    this.disk.textContent = d.mb ? `${d.mb < 10 ? d.mb.toFixed(1) : Math.round(d.mb)} MB on disk` : "nothing on disk";
    this.del.disabled = !d.mb || !!run;
    this.look();
    this.badges(); this.head();
  }

  /** The depth over the picture, as the checkboxes say. */
  look() {
    const v = this.host.shown || {};
    this.over.look({ on: !!v.depth, invert: !!this.depth.invert, opacity: v.video ? 0.55 : 1 });
    this.head();
  }
  /** Why there is no depth to look at, or "". */
  missing() { return this.d?.segs?.length ? "" : "No depth map has been built for this video yet (Depth tab)."; }

  /** Marks on the timeline's clip boxes: a tick when built, dimmed when there is nothing yet. */
  badges() {
    for (const box of this.host.clipLane?.children || []) {
      const s = this.active ? this.shownState?.[+box.dataset.i] : "";
      let b = box.querySelector(".gvd-badge"); if (!b) { b = this.el("span", { class: "gvd-badge" }); box.append(b); }
      const t = s === "built" ? "\u2713" : s === "stale" ? "!" : s === "now" ? "\u2026" : "";
      if (b.textContent !== t) b.textContent = t;
      box.classList.toggle("gvd-no", s === "none" || s === "wait");
    }
  }

  head() {
    if (!this.d || !this.active) { this.note.hidden = true; return; }
    const p = (this.host.media.currentTime || 0) * FPS;
    let k = -1;
    this.d.spans.forEach(([a, n], i) => { if (p >= a - 0.5 && p < a + Math.max(n, 1) + 0.5) k = i; });
    this.rowEls?.forEach((r, i) => r.classList.toggle("here", i === k));
    this.note.hidden = false;
    const live = liveAdjust(this.depth).length;
    this.note.textContent = this.over.shown ? `\u25e9 clip ${k + 1}: depth built` + (live ? ` \u00b7 ${live} adjustment${live > 1 ? "s" : ""}${this.copying ? " (updating what plays\u2026)" : ""}` : "") : k < 0 ? "\u25e9 outside the clips" : `\u25e9 clip ${k + 1}: no depth built yet`;
  }

  show(on) {
    this.active = on;
    if (on) { if (this.adjListSig !== JSON.stringify([this.layers(), !!this.host.item.mask])) this.adjList(); this.load(); }
    else { this.note.hidden = true; this.badges(); }
  }

  /* ---- building ------------------------------------------------------ */

  async start() {
    const clips = this.pick.flatMap((p, i) => p ? [i] : []);
    if (!clips.length || this.run) return;
    if (!this.host.media.paused) this.host.playBtn.click();
    // the trim and crop the depth is made for are saved too, like the mask's Apply does
    if (this.host.editState() !== this.host.saved) this.host.apply(true);
    this.hooks.onDepth?.(this.kept());
    const models = Object.fromEntries(Object.entries(this.modelSel).map(([k, s]) => [k, s.value]));
    const job = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    this.run = { job, clips, done: [], now: -1 };
    this.say("Building depth\u2026 (in the queue; a running generation finishes first)"); this.draw();
    try {
      const data = JSON.stringify(this.body({ clips, models, fast: this.fastIn.checked, job }));
      const r = await api.fetchApi("/prompt", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: { 1: { class_type: NODE, inputs: { data } } }, client_id: api.clientId }) });
      const d = await r.json();
      if (!r.ok || d.error) throw new Error(d.error?.message || d.error || `HTTP ${r.status}`);
      this.run.pid = d.prompt_id;
      if (this.stopping) await this.cancel();
      this.watch();
    } catch (e) { this.end(`Couldn't start: ${e.message}`, true); }
  }

  async resume() {
    let s; try { s = await get("/depth_status"); } catch { return; }
    if (this.closed || this.run || s.state !== "running" || !s.job) return;
    this.run = { job: s.job, clips: s.clips || [], done: s.done || [], now: s.now };
    this.watch(); this.draw();
  }

  /** Asks how far it is, once a second, only while something is being built. */
  async watch() {
    const run = this.run; let gone = 0, bad = 0, saved = -1;
    while (this.run === run && !this.closed) {
      let s = null; try { s = await get("/depth_status"); bad = 0; } catch { if (++bad > 60) return this.end("ComfyUI stopped answering.", true); }
      if (this.run !== run || this.closed) return;
      if (s && s.job === run.job) {
        Object.assign(run, { clips: s.clips, done: s.done || [], now: s.now });
        if (s.state === "running") {
          const at = s.made ? `Clip ${s.now + 1}: frame ${s.frame} of ${s.frames}` : `Clip ${s.now + 1}`;
          this.say(this.stopping ? "Stopping\u2026" : [at, s.what, s.left > 0 ? `about ${spell(s.left)} left` : ""].filter(Boolean).join(" \u00b7 "));
          this.bar.firstChild.style.width = `${Math.min(100, s.made / Math.max(1, s.total) * 100)}%`;
          if (run.done.length !== saved) { if (saved >= 0) { this.load(); this.hooks.depthChanged?.(); } saved = run.done.length; }
          this.draw();
        } else {
          const k = run.done.length, c = `${k} clip${k === 1 ? "" : "s"}`;
          if (s.state === "done") return this.end(`Done: ${c} built and saved.` + (this.hooks.sendsDepth?.() ? "" : " To use them, set modified_video output on the node to depth map."));
          if (s.state === "stopped") return this.end(`Stopped. ${c} finished and saved.`);
          return this.end(`Building failed: ${s.error || "the ComfyUI console has the details"}` + (k ? ` (${c} finished and saved.)` : ""), true);
        }
      } else if (s) {                          // not started yet: is it still in the queue?
        try {
          const q = await (await api.fetchApi("/queue")).json();
          const there = [...(q.queue_pending || []), ...(q.queue_running || [])].some((e) => Array.isArray(e) && e[1] === run.pid);
          gone = there ? 0 : gone + 1;
          if (gone > 2) return this.end("Stopped before it started: the job was taken out of the queue.");
        } catch { /* asked again */ }
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  end(text, bad = false) {
    this.run = null; this.stopping = false; this.pick = null;
    this.say(text, bad); this.load(); this.hooks.depthChanged?.();
  }

  async stop() {
    if (!this.run || this.stopping) return;
    this.stopping = true; this.say("Stopping\u2026");
    if (this.run.pid || !this.run.now || this.run.now >= 0) await this.cancel();
  }

  /** Only this job is touched: out of the queue if it waits, stopped if it is the one running. */
  async cancel() {
    const send = (path, body) => api.fetchApi(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    try {
      const q = await (await api.fetchApi("/queue")).json(), mine = (e) => Array.isArray(e) && (this.run?.pid ? e[1] === this.run.pid : JSON.stringify(e[2] || "").includes(this.run?.job));
      const wait = (q.queue_pending || []).find(mine), on = (q.queue_running || []).find(mine);
      if (wait) await send("/queue", { delete: [wait[1]] });
      else if (on) await send("/interrupt", { prompt_id: on[1] });
    } catch (e) { this.stopping = false; this.say("Couldn't stop it: " + e.message, true); }
  }

  async remove() {
    if (!this.armed) {
      this.armed = setTimeout(() => { this.armed = 0; this.del.textContent = "Delete depth files"; }, 3000);
      this.del.textContent = "Click again to delete"; return;
    }
    clearTimeout(this.armed); this.armed = 0; this.del.textContent = "Delete depth files";
    this.over.set(null);                       // let go of the file first
    try {
      const r = await post("/depth_delete", this.body()); if (!r.ok) throw new Error(r.error);
      this.say(`Deleted ${r.mb} MB of depth files.` + (r.left ? " Some were in use; they go with the next delete." : ""));
    } catch (e) { this.say("Couldn't delete them: " + e.message, true); }
    this.pick = null; this.load(); this.hooks.depthChanged?.();
  }

  close() {
    this.closed = true; clearTimeout(this.armed); clearTimeout(this.adjTimer); clearTimeout(this.histTimer);
    for (const e of ["seeked", "timeupdate"]) this.host.media.removeEventListener(e, this.moved);
    this.over.drop(); this.d = null;
    if (this.needsSave()) this.hooks.depthChanged?.();       // the node's viewer goes back to the applied ones
  }
}
