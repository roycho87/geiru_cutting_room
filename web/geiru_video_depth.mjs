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

const post = async (path, body) => (await api.fetchApi(ROUTE + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) })).json();
const get = async (path) => (await api.fetchApi(ROUTE + path)).json();
const remember = (k, v) => { try { localStorage.setItem(k, v); } catch { } };
const recall = (k) => { try { return localStorage.getItem(k) || ""; } catch { return ""; } };
function styles() {
  if (document.getElementById("geiru-video-depth-css")) return;
  const s = document.createElement("style"); s.id = "geiru-video-depth-css"; s.textContent = CSS; document.head.append(s);
}
export const depthInfo = (body) => post("/depth_info", body);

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
    this.segs = d?.segs || []; this.base = d?.base || 0; this.key = d?.key || "";
    const file = this.segs.length ? d.view || "" : "";
    if (file !== this.file) {
      this.file = file; this.frame = "";
      if (this.img) this.img.style.display = "none";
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
  /** The full-size frame, once the picture has stood still for a moment. */
  still(seg, t) {
    const i = Math.max(seg[1], Math.min(seg[2] - 1, seg[1] + Math.round(t * FPS - seg[3])));
    const src = `${ROUTE}/depth_frame?key=${this.key}&file=${encodeURIComponent(seg[0])}&i=${i}`;
    if (src === this.frame) { if (this.img.complete && this.img.naturalWidth) this.img.style.display = ""; return; }
    this.frame = src; this.img.style.display = "none";
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.frame !== src || !this.master.paused) return;
      this.img.onload = () => { if (this.frame === src && this.master.paused) this.img.style.display = ""; };
      this.img.src = api.apiURL(src);
    }, 150);
  }
  drop() {
    clearTimeout(this.timer);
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
    this.build();
    this.moved = () => this.head();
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
      el("div", { class: "gve-lyrcard gvd-set" }, el("div", {}, el("span", { class: "gve-lyrcap" }, "Depth settings")),
        lbl("The size of the depth map. Same as the clips is sharpest; smaller is much faster. It is always sent out at the clip's size.", "size", this.sizeSel),
        lbl("How finely small, fast things are followed (H3Depth's frames per latent). auto picks by how much is moving.", "motion detail", this.detailSel),
        lbl("Near is dark instead of bright. No rebuild needed.", this.invertIn, "invert")),
      el("div", { class: "gve-lyrcard" }, this.models),
      this.bottom = el("div", { class: "gve-lyrcard gve-helpbox" },
        el("div", { class: "gve-mkhelp" }, "Build the depth before you run. Clips next to each other are built in one pass, then cut. Each clip is saved as it finishes, so Stop only loses the one in progress."),
        el("div", { class: "gve-mkhelp" }, "Depth maps are made with ", link(), ".")));
    const job = (label, title, kind) => B(label, title, async (e) => {
      const b = e.currentTarget; b.disabled = true;
      try { this.say(await this.hooks[kind === "clips" ? "exportClips" : "exportVideo"]("depth", (t) => this.say(t))); }
      catch (err) { this.say(err.message, true); }
      finally { b.disabled = false; this.draw(); }
    });
    this.exVideo = job("Export depth video", "Save the depth map of the whole kept video as one file, in output/geiru_video_exports/. All the clips have to be built.", "video");
    this.exClips = job("Export depth clips", "Save every clip's depth map as its own file, in output/prepped_video/<split_name>_depth/. All the clips have to be built.", "clips");
    this.disk = el("span", { class: "gve-mkhint" });
    this.del = B("Delete depth files", "Delete this video's saved depth maps from the disk (click twice).", () => this.remove(), "gve-danger");
    this.under = el("div", { class: "gve-mkui gve-actbox gvd-off" }, el("div", { class: "gve-tmfoot act" }, this.exVideo, this.exClips, this.del, this.disk,
      el("span", { class: "gve-tmspace" }), B("Close", "Close the editor", () => this.host.tryClose())));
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
    this.d = d;
    if (d.models) this.fill(d.models);
    this.over.place(d.crop); this.over.set(d);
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

  /** A setting was changed: it is saved with the edit right away, and the list shows what needs a rebuild. */
  change(what) {
    const looks = Object.keys(what).join() === "invert";
    this.depth = { ...this.depth, ...what };
    this.host.item.depth = { ...this.depth };
    this.hooks.onDepth?.(this.depth);
    if (looks) this.draw(); else { this.pick = null; this.load(); }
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
    this.note.textContent = this.over.shown ? `\u25e9 clip ${k + 1}: depth built` : k < 0 ? "\u25e9 outside the clips" : `\u25e9 clip ${k + 1}: no depth built yet`;
  }

  show(on) {
    this.active = on;
    if (on) this.load();
    else { this.note.hidden = true; this.badges(); }
  }

  /* ---- building ------------------------------------------------------ */

  async start() {
    const clips = this.pick.flatMap((p, i) => p ? [i] : []);
    if (!clips.length || this.run) return;
    if (!this.host.media.paused) this.host.playBtn.click();
    // the trim and crop the depth is made for are saved too, like the mask's Apply does
    if (this.host.editState() !== this.host.saved) this.host.apply(true);
    this.hooks.onDepth?.(this.depth);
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
    this.closed = true; clearTimeout(this.armed);
    for (const e of ["seeked", "timeupdate"]) this.host.media.removeEventListener(e, this.moved);
    this.over.drop(); this.d = null;
  }
}
