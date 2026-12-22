// Geiru Media Loader: reference pictures, videos and audio for each clip or window.
// The layout and slot scheme follow the Media Loader in Adudeguyman's ComfyUI-Fantastic-MiniMaxH3-PromptBuilder (MIT);
// parts of his pack come from Luisa's ComfyUI-MiniMaxH3Mod (MIT). This panel is a smaller one written for Geiru:
// it follows the clip or window Geiru Prompt is on, keeps links only (files stay in ComfyUI's input folder),
// carries references forward to the next clip, and can send an older clip's reference to the current one.
import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import { isLight, themeNode } from "./geiru_prompt/geiru_theme.mjs?v=g4";
import { openTrim, trimLabel } from "./geiru_media_trim.mjs?v=g1";

const NODE = "GeiruMediaLoader";
const PROMPT = "GeiruPrompt";
const STATE = "media_state";
const FOLDER = "geiru_media";
const LIMITS = { picture: 9, video: 3, audio: 3 };
const EXT = {
  picture: ["png", "jpg", "jpeg", "webp", "bmp", "gif", "avif"],
  video: ["mp4", "mov", "webm", "mkv", "avi", "m4v"],
  audio: ["wav", "mp3", "flac", "ogg", "m4a", "aac", "opus"],
};
const TITLE_PINK = "#c2407a";

const CSS = `
.gml-root{width:100%;box-sizing:border-box;color:#ddd;font:12px/1.3 system-ui,sans-serif}
.gml-in{border:1px solid #5a2a3c;border-radius:9px;padding:10px;background:#000;display:flex;flex-direction:column;gap:8px}
.gml-hd{display:flex;justify-content:space-between;align-items:center;color:#999}
.gml-hd b{color:#ed93b1;font-size:14px}
.gml-follow{background:#1a1216;border:1px solid #5a2a3c;border-radius:6px;padding:6px 9px;display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.gml-pk{display:inline-block;width:12px;height:12px;border-radius:3px;background:#d4537e;vertical-align:-2px;margin-right:4px}
.gml-wb{display:inline-block;width:10px;height:10px;border-radius:3px;border:2px solid #fff;vertical-align:-2px;margin-right:4px}
.gml-dim{color:#888}
.gml-btn{border:1px solid #5a2a3c;background:#151214;border-radius:6px;padding:4px 9px;color:#ddd;cursor:pointer;font:inherit}
.gml-btn:hover{border-color:#e06a9c}
.gml-row{display:flex;gap:8px;align-items:center;color:#888}
.gml-cols{display:flex;gap:10px}
.gml-col{flex:1;min-width:0}
.gml-lab{font-size:10px;letter-spacing:.06em;color:#999;display:flex;justify-content:space-between;margin:2px 0 4px}
.gml-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:5px}
.gml-slot{height:84px;border:1px dashed #3a2530;border-radius:5px;background:#0d0a0c;display:flex;align-items:center;justify-content:center;
  font-size:10px;color:#555;position:relative;overflow:hidden;cursor:pointer}
.gml-slot img,.gml-slot video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.gml-slot.on{border:1px solid #d4537e;cursor:default}
.gml-slot.missing,.gml-wide.missing{border:1px solid #e24b4a;color:#f09595}
.gml-tag{position:absolute;left:0;right:0;bottom:0;background:#000c;font-size:10px;padding:2px 4px;color:#f4c0d1;display:flex;justify-content:space-between;gap:4px}
.gml-x{cursor:pointer;color:#ddd;padding:0 3px}
.gml-x:hover{color:#fff}
.gml-src{font-size:9px;padding:1px 5px;border-radius:8px;white-space:nowrap}
.gml-slot .gml-src{position:absolute;top:3px;left:3px}
.gml-src.carry{background:#333c;color:#ccc}
.gml-src.new{background:#c2407a;color:#fff}
.gml-src.bad{background:#a32d2d;color:#fff}
.gml-wide{min-height:38px;box-sizing:border-box;border:1px dashed #3a2530;border-radius:5px;background:#0d0a0c;margin-bottom:5px;display:flex;
  align-items:center;padding:4px 8px;font-size:11px;color:#555;gap:8px;cursor:pointer;overflow:hidden}
.gml-wide.on{border:1px solid #d4537e;color:#ddd;cursor:default}
.gml-wide .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gml-wide video{width:54px;height:30px;object-fit:cover;border-radius:3px;flex:0 0 auto}
.gml-wide audio{height:24px;max-width:120px;flex:0 1 auto}
.gml-box{border:1px solid #5a2a3c;border-radius:6px;background:#1a1216;padding:6px 9px;font-size:11px}
.gml-box .t{font-size:9px;letter-spacing:.06em;color:#ed93b1;margin-bottom:3px}
.gml-strip{display:flex;gap:5px;align-items:center;flex-wrap:wrap}
.gml-th{width:44px;height:44px;border-radius:4px;overflow:hidden;border:1px solid #444;position:relative;cursor:pointer;background:#1a1216;
  display:flex;align-items:center;justify-content:center;font-size:9px;color:#f4c0d1;text-align:center}
.gml-th:hover{border-color:#fff}
.gml-th img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.gml-th span{position:absolute;bottom:0;left:0;right:0;font-size:8px;background:#000b;text-align:center;color:#ddd}
.gml-msg{color:#f0b35a;min-height:14px}
.gml-trim{cursor:pointer;color:#ddd;padding:0 4px;flex:0 0 auto}
.gml-trim:hover{color:#fff}
.gml-cut{flex:0 0 auto;font-size:9px;padding:1px 5px;border-radius:8px;background:#c2407a;color:#fff;white-space:nowrap}
.geiru-light .gml-trim{color:#4a4246}
.geiru-light .gml-trim:hover{color:#1f1a1c}
.geiru-light .gml-root{color:#2a2427}
.geiru-light .gml-in{background:#fbf7f9;border-color:#d9b7c5}
.geiru-light .gml-hd,.geiru-light .gml-lab{color:#6f666a}
.geiru-light .gml-hd b,.geiru-light .gml-box .t{color:#b0346b}
.geiru-light .gml-follow,.geiru-light .gml-box{background:#f3e9ee;border-color:#d9b7c5}
.geiru-light .gml-wb{border-color:#1f1a1c}
.geiru-light .gml-dim,.geiru-light .gml-row{color:#6f666a}
.geiru-light .gml-btn{background:#fff;border-color:#d9b7c5;color:#2a2427}
.geiru-light .gml-btn:hover{border-color:#b0346b}
.geiru-light .gml-slot,.geiru-light .gml-wide{background:#fff;border-color:#d9b7c5;color:#8d8388}
.geiru-light .gml-slot.on,.geiru-light .gml-wide.on{border-color:#d4537e}
.geiru-light .gml-wide.on{color:#2a2427}
.geiru-light .gml-slot.missing,.geiru-light .gml-wide.missing{border-color:#e24b4a;color:#b3261e}
.geiru-light .gml-th{background:#fff;border-color:#d9b7c5;color:#b0346b}
.geiru-light .gml-th:hover{border-color:#1f1a1c}
.geiru-light .gml-msg{color:#8a5a00}
`;
let cssDone = false;
function injectCss() {
  if (cssDone) return;
  cssDone = true;
  const s = document.createElement("style");
  s.textContent = CSS;
  document.head.appendChild(s);
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function graphNodes(g) { return g?._nodes || g?.nodes || []; }
function typeOf(n) { return n?.comfyClass ?? n?.type ?? null; }
function kindOf(name) {
  const ext = String(name).toLowerCase().split(".").pop();
  for (const k of Object.keys(EXT)) if (EXT[k].includes(ext)) return k;
  return null;
}
function viewUrl(file) {
  const clean = String(file).replace(/\\/g, "/");
  const slash = clean.lastIndexOf("/");
  const q = new URLSearchParams({
    filename: slash >= 0 ? clean.slice(slash + 1) : clean,
    subfolder: slash >= 0 ? clean.slice(0, slash) : "",
    type: "input",
  });
  return api.apiURL(`/view?${q.toString()}`);
}
function swallow(root) {
  for (const t of ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "contextmenu", "wheel", "keydown", "keyup"]) {
    root.addEventListener(t, (e) => e.stopPropagation());
  }
}
function hideWidget(w) {
  if (!w) return;
  w.hidden = true;
  w.options = w.options || {};
  w.options.socketless = true;
  w.computeSize = () => [0, -4];
}

function mount(node) {
  if (node._geiruMedia) return;
  injectCss();
  const stateWidget = node.widgets?.find((w) => w.name === STATE);
  hideWidget(stateWidget);
  function dropHiddenSockets() {
    for (let i = (node.inputs?.length ?? 0) - 1; i >= 0; i--) {
      const inp = node.inputs[i];
      if ((inp?.widget?.name ?? inp?.name) === STATE && inp.widget && inp.link == null) node.removeInput(i);
    }
    // the audio input takes the clip audio from Geiru Audio Splitter, so it says so
    for (const inp of node.inputs ?? []) if (inp.name === "audio" && inp.label !== "audio splitter (optional)") inp.label = "audio splitter (optional)";
    for (const inp of node.inputs ?? []) if (inp.name === "video" && inp.label !== "video splitter (optional)") inp.label = "video splitter (optional)";
  }
  dropHiddenSockets();

  let M = { v: 1, motion: { sets: {} }, windows: { sets: {} } };
  let info = {};          // file -> {exists, has_audio}
  let message = "";

  function readState() {
    let p = null;
    try { p = JSON.parse(String(stateWidget?.value || "{}")); } catch (e) { p = null; }
    M = { v: 1, motion: { sets: {} }, windows: { sets: {} } };
    for (const mode of ["motion", "windows"]) {
      const sets = p?.[mode]?.sets;
      if (sets && typeof sets === "object") {
        for (const [k, v] of Object.entries(sets)) if (Array.isArray(v)) M[mode].sets[k] = v.filter((i) => i && i.file && i.kind);
      }
    }
    if (p?.vmute) M.vmute = true;       // the video splitter's clip is muted
  }
  function writeState() {
    if (stateWidget) stateWidget.value = JSON.stringify(M);
    node.graph?.setDirtyCanvas?.(true, true);
  }

  // ---- the Geiru Prompt node this loader follows ----
  function promptNode() {
    const g = node.graph || app.graph;
    for (const out of node.outputs ?? []) {
      for (const id of out.links ?? []) {
        const link = g?.links?.[id];
        const target = link ? g.getNodeById?.(link.target_id) : null;
        if (target && typeOf(target) === PROMPT) return target;
      }
    }
    return graphNodes(g).find((n) => typeOf(n) === PROMPT) ?? null;
  }
  function follow() {
    const p = promptNode()?._geiruPrompt;
    if (!p) return { linked: false, mode: "windows", view: 1, chain: null, count: 1 };
    const mode = p.mode();
    return { linked: true, mode, view: Math.max(1, p.view() | 0), chain: mode === "motion" ? p.chain() : null,
             count: mode === "motion" ? p.clipCount() : p.windowCount() };
  }
  const word = (mode) => (mode === "motion" ? "clip" : "window");

  // ---- sets: a clip or window with no list of its own uses the nearest earlier one ----
  function ownerOf(mode, index) {
    for (let i = index; i >= 1; i--) if (Array.isArray(M[mode].sets[String(i)])) return i;
    return 0;
  }
  function setFor(mode, index) {
    const o = ownerOf(mode, index);
    return o ? M[mode].sets[String(o)] : [];
  }
  function ownSet(mode, index) {
    const key = String(index);
    if (!Array.isArray(M[mode].sets[key])) M[mode].sets[key] = setFor(mode, index).map((i) => ({ ...i }));
    return M[mode].sets[key];
  }
  // the node wired into the audio splitter input, or null
  function splitterSource() {
    const g = node.graph || app.graph;
    const inp = node.inputs?.find((i) => i.name === "audio");
    const link = inp?.link != null ? g?.links?.[inp.link] ?? g?.links?.get?.(inp.link) : null;
    return link ? g.getNodeById?.(link.origin_id) ?? null : null;
  }
  // wired and on: an Audio Splitter with its bypass switch ticked, or a bypassed or muted node, adds nothing
  function splitterLinked() {
    const inp = node.inputs?.find((i) => i.name === "audio");
    if (inp?.link == null) return false;
    const src = splitterSource();
    if (!src) return true;
    if (src.mode === 2 || src.mode === 4) return false;
    if (src.widgets?.find((w) => w.name === "bypass")?.value === true) return false;
    return true;
  }
  // the same for the video splitter input: this shot's clip from Geiru Video Splitter is <Video 1>
  function vSource() {
    const g = node.graph || app.graph;
    const inp = node.inputs?.find((i) => i.name === "video");
    const link = inp?.link != null ? g?.links?.[inp.link] ?? g?.links?.get?.(inp.link) : null;
    return link ? g.getNodeById?.(link.origin_id) ?? null : null;
  }
  function vLinked() {
    const inp = node.inputs?.find((i) => i.name === "video");
    if (inp?.link == null) return false;
    const src = vSource();
    if (!src) return true;
    if (src.mode === 2 || src.mode === 4) return false;
    if (src.widgets?.find((w) => w.name === "bypass")?.value === true) return false;
    return true;
  }
  function vSound() {                 // does the wired clip bring sound? (a Geiru Video Splitter says so; anything else: assume yes)
    if (M.vmute) return false;
    try { const s = JSON.parse(vSource()?.widgets?.find((w) => w.name === "edit_state")?.value || "null"); if (s && s.file) return !!s.has_audio; } catch { }
    return true;
  }
  const vTitle = () => { const src = vSource(); return src?.title || typeOf(src) || "wired video"; };
  function splitterTitle() {
    const src = splitterSource();
    return src?.title || typeOf(src) || "wired audio";
  }

  // tags in the order MiniMax H3 numbers them: pictures, then each video (its soundtrack's <Audio> first), then audio
  function tagged(mode, index) {
    const items = setFor(mode, index);
    const out = [];
    let pic = 0, vid = 0, aud = 0;
    for (const it of items.filter((i) => i.kind === "picture").slice(0, LIMITS.picture)) out.push({ item: it, kind: "picture", ordinal: ++pic });
    const vs = vLinked();
    if (vs) {
      if (vSound()) out.push({ item: null, kind: "audio", ordinal: ++aud, soundtrack: true, vsplitter: true });
      out.push({ item: null, kind: "video", ordinal: ++vid, vsplitter: true });
    }
    for (const it of items.filter((i) => i.kind === "video").slice(0, LIMITS.video - (vs ? 1 : 0))) {
      if (it.has_audio && !it.muted) out.push({ item: it, kind: "audio", ordinal: ++aud, soundtrack: true });
      out.push({ item: it, kind: "video", ordinal: ++vid });
    }
    if (splitterLinked()) out.push({ item: null, kind: "audio", ordinal: ++aud, splitter: true });
    const room = LIMITS.audio - (splitterLinked() ? 1 : 0);
    for (const it of items.filter((i) => i.kind === "audio").slice(0, room)) out.push({ item: it, kind: "audio", ordinal: ++aud });
    return out;
  }
  const tokenOf = (t) => `<${t.kind[0].toUpperCase()}${t.kind.slice(1)} ${t.ordinal}>`;

  function recordsFor(mode, index) {
    return tagged(mode, index).map((t) => ({
      kind: t.kind, ordinal: t.ordinal, token: tokenOf(t),
      preview: t.kind === "picture" ? viewUrl(t.item.file) : null,
      source: { title: t.vsplitter ? (t.soundtrack ? `${vTitle()} (soundtrack)` : vTitle()) : t.splitter ? splitterTitle() : t.soundtrack ? `${t.item.name} (soundtrack)` : t.item.name },
    }));
  }

  // ---- adding and removing ----
  async function upload(file) {
    const body = new FormData();
    body.append("image", file);
    body.append("subfolder", FOLDER);
    body.append("type", "input");
    const r = await api.fetchApi("/upload/image", { method: "POST", body });
    if (!r.ok) throw new Error(`upload failed (${r.status})`);
    const j = await r.json();
    return (j.subfolder ? `${j.subfolder}/` : "") + j.name;
  }
  async function check(files) {
    const need = files.filter((f) => f);
    if (!need.length) return;
    try {
      const r = await api.fetchApi("/geiru_media/check", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ files: need }),
      });
      if (!r.ok) return;
      const j = await r.json();
      Object.assign(info, j.files || {});
    } catch (e) { /* the panel still works without the check */ }
  }
  function target() {
    const f = follow();
    return { mode: f.mode, index: f.view };
  }
  async function addFiles(fileList, onlyKind = null) {
    const { mode, index } = target();
    message = "";
    for (const file of Array.from(fileList || [])) {
      const kind = kindOf(file.name);
      if (!kind || (onlyKind && kind !== onlyKind)) { message = `${file.name}: not a ${onlyKind || "picture, video or audio"} file.`; continue; }
      const have = setFor(mode, index).filter((i) => i.kind === kind).length;
      const limit = LIMITS[kind] - (kind === "audio" && splitterLinked() ? 1 : 0) - (kind === "video" && vLinked() ? 1 : 0);
      if (have >= limit) { message = `MiniMax H3 takes ${limit} ${kind}${limit === 1 ? "" : "s"} here; ${file.name} was not added.`; continue; }
      try {
        const path = await upload(file);
        await check([path]);
        ownSet(mode, index).push({ kind, file: path, name: file.name, from: index, has_audio: kind === "video" ? !!info[path]?.has_audio : undefined });
      } catch (e) { message = `${file.name}: ${e.message}`; }
    }
    writeState();
    render(true);
  }
  // Trim a video or audio reference. The trim belongs to the clip or window being viewed: its own copy of the
  // item gets it, so earlier clips keep theirs, and a later clip that carries the file forward keeps this one.
  function trimItem(item) {
    const { mode, index } = target();
    const shown = setFor(mode, index).filter((x) => x.kind === item.kind);
    const at = shown.indexOf(item);
    openTrim({
      item, url: viewUrl(item.file),
      onApply: (trim, duration) => {
        const own = ownSet(mode, index).filter((x) => x.kind === item.kind)[at];
        if (!own || own.file !== item.file) return;
        if (trim) own.trim = trim; else delete own.trim;
        own.duration = duration;
        writeState();
        render(true);
      },
    });
  }
  // Mute a video reference: it goes in without its sound, so it gets no <Audio> tag. Like the trim, it belongs to the
  // clip or window being viewed and carries forward.
  function muteItem(item) {
    const { mode, index } = target();
    const shown = setFor(mode, index).filter((x) => x.kind === item.kind);
    const at = shown.indexOf(item);
    const own = ownSet(mode, index).filter((x) => x.kind === item.kind)[at];
    if (!own || own.file !== item.file) return;
    if (own.muted) delete own.muted; else own.muted = true;
    writeState();
    render(true);
  }
  function removeItem(item) {
    const { mode, index } = target();
    const set = ownSet(mode, index);
    const i = set.findIndex((x) => x.file === item.file && x.kind === item.kind);
    if (i >= 0) set.splice(i, 1);
    writeState();
    render(true);
  }
  function pick(kind) {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = (kind ? EXT[kind] : [...EXT.picture, ...EXT.video, ...EXT.audio]).map((e) => `.${e}`).join(",");
    input.addEventListener("change", () => addFiles(input.files, kind));
    input.click();
  }

  // ---- panel ----
  const root = el("div", "gml-root");
  const inner = el("div", "gml-in");
  root.append(inner);
  swallow(root);
  root.addEventListener("dragover", (e) => { e.preventDefault(); e.stopPropagation(); });
  root.addEventListener("drop", (e) => {
    e.preventDefault(); e.stopPropagation();
    if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files);
  });

  function badge(item, f) {
    const st = info[item.file];
    if (st && st.exists === false) return el("span", "gml-src bad", "file missing");
    const from = Math.max(1, item.from | 0);
    if (from < f.view) return el("span", "gml-src carry", `from ${word(f.mode)} ${from}`);
    return el("span", "gml-src new", `new in ${f.view}`);
  }

  let sig = "";
  function signature() {
    const f = follow();
    return JSON.stringify([f, splitterLinked(), vLinked(), vSound(), stateWidget?.value?.length, message, Object.keys(info).length]);
  }
  function render(recheck = false) {
    const f = follow();
    const items = setFor(f.mode, f.view);
    const tags = tagged(f.mode, f.view);
    const tagOf = (it, kind) => tags.find((t) => t.item === it && t.kind === kind && !t.soundtrack);
    inner.replaceChildren();

    const hd = el("div", "gml-hd");
    hd.append(el("b", "", `${word(f.mode)[0].toUpperCase()}${word(f.mode).slice(1)} ${f.view}`),
      el("span", "", `${items.length} file${items.length === 1 ? "" : "s"} · ${f.linked ? "follows Geiru Prompt" : "no Geiru Prompt node found"}`));
    inner.append(hd);

    const fl = el("div", "gml-follow");
    const a = el("span"); a.append(el("span", "gml-wb"), `viewing ${word(f.mode)} ${f.view}`);
    fl.append(a);
    if (f.mode === "motion" && f.chain != null) { const b = el("span"); b.append(el("span", "gml-pk"), `chain on clip ${f.chain}`); fl.append(b); }
    const note = el("span", "gml-dim", "files stay in input, links only"); note.style.marginLeft = "auto";
    fl.append(note);
    inner.append(fl);

    const row = el("div", "gml-row");
    const load = el("button", "gml-btn", "Load files…");
    load.addEventListener("click", () => pick(null));
    row.append(load, "or drop files on any slot");
    inner.append(row);

    const cols = el("div", "gml-cols");
    const left = el("div", "gml-col"); left.style.flex = "1.25";
    const pics = items.filter((i) => i.kind === "picture");
    const lab = el("div", "gml-lab"); lab.append(el("span", "", "PICTURES"), el("span", "", `${pics.length}/${LIMITS.picture}`));
    const grid = el("div", "gml-grid");
    const shown = Math.min(LIMITS.picture, Math.max(6, Math.ceil((pics.length + 1) / 3) * 3));
    for (let i = 0; i < shown; i++) {
      const it = pics[i];
      const slot = el("div", "gml-slot");
      if (it) {
        slot.classList.add("on");
        const missing = info[it.file]?.exists === false;
        if (missing) slot.classList.add("missing");
        else { const img = el("img"); img.src = viewUrl(it.file); img.loading = "lazy"; slot.append(img); }
        slot.append(badge(it, f));
        const tag = el("span", "gml-tag");
        const x = el("span", "gml-x", "✕"); x.title = `Remove from ${word(f.mode)} ${f.view}`;
        x.addEventListener("click", () => removeItem(it));
        tag.append(el("span", "", `Picture ${tagOf(it, "picture")?.ordinal ?? i + 1}`), x);
        slot.append(tag);
        slot.title = it.name;
      } else {
        slot.textContent = `picture ${i + 1}`;
        slot.addEventListener("click", () => pick("picture"));
      }
      grid.append(slot);
    }
    left.append(lab, grid);

    const right = el("div", "gml-col");
    const wide = (kind, it, index, extra) => {
      const w = el("div", "gml-wide");
      if (!it && !extra) {
        w.textContent = `${kind} ${index}`;
        w.addEventListener("click", () => pick(kind));
        return w;
      }
      w.classList.add("on");
      if (extra && extra.vsplitter) {
        const snd = vSound();
        w.append(el("span", "nm", `Video ${extra.ordinal}${snd ? " + its sound" : M.vmute ? " · muted" : ""} · this shot's clip`), el("span", "gml-src carry", `from ${vTitle()}`));
        const mu = el("span", "gml-trim", M.vmute ? "🔇" : "🔊"); mu.title = M.vmute ? "Muted: the clip goes in without its sound. Click to bring the sound back." : "Mute: send the clip without its sound (it then gets no Audio tag)";
        mu.addEventListener("click", () => { if (M.vmute) delete M.vmute; else M.vmute = true; writeState(); render(true); });
        w.append(mu);
        return w;
      }
      if (extra) { w.append(el("span", "nm", `Audio ${extra.ordinal} · this clip's audio`), el("span", "gml-src carry", `from ${splitterTitle()}`)); return w; }
      const missing = info[it.file]?.exists === false;
      if (missing) w.classList.add("missing");
      if (!missing && kind === "video") { const v = el("video"); v.src = viewUrl(it.file); v.muted = true; v.preload = "metadata"; w.append(v); }
      const t = tagOf(it, kind);
      const label = kind === "video"
        ? `Video ${t?.ordinal ?? index}${it.has_audio ? (it.muted ? " · muted" : " + its sound") : ""} · ${it.name}`
        : `Audio ${t?.ordinal ?? index} · ${it.name}`;
      const nm = el("span", "nm", label); nm.title = it.name;
      w.append(nm);
      const cut = trimLabel(it);
      if (cut) { const c = el("span", "gml-cut", `✂ ${cut}`); c.title = "Only this part of the file is sent"; w.append(c); }
      w.append(badge(it, f));
      if (!missing) {
        const tr = el("span", "gml-trim", "✂"); tr.title = `Trim this ${kind} for ${word(f.mode)} ${f.view}`;
        tr.addEventListener("click", () => trimItem(it));
        w.append(tr);
        if (kind === "video" && it.has_audio) {
          const mu = el("span", "gml-trim", it.muted ? "🔇" : "🔊");
          mu.title = it.muted ? `Muted for ${word(f.mode)} ${f.view}: the video goes in without its sound. Click to bring the sound back.`
            : `Mute this video for ${word(f.mode)} ${f.view}: send it without its sound (it then gets no Audio tag)`;
          mu.addEventListener("click", () => muteItem(it));
          w.append(mu);
        }
      }
      const x = el("span", "gml-x", "✕"); x.addEventListener("click", () => removeItem(it));
      w.append(x);
      return w;
    };
    const vids = items.filter((i) => i.kind === "video");
    const vsOn = vLinked();
    const vl = el("div", "gml-lab"); vl.append(el("span", "", "VIDEOS"), el("span", "", `${vids.length + (vsOn ? 1 : 0)}/${LIMITS.video}`));
    right.append(vl);
    let vn = 0;
    if (vsOn) right.append(wide("video", null, ++vn, tags.find((t) => t.vsplitter && t.kind === "video")));
    const vidRows = Math.min(LIMITS.video - (vsOn ? 1 : 0), Math.max(vsOn ? 1 : 2, vids.length + 1));
    for (let i = 0; i < vidRows; i++) right.append(wide("video", vids[i], ++vn));
    const auds = items.filter((i) => i.kind === "audio");
    const split = splitterLinked();
    const al = el("div", "gml-lab"); al.append(el("span", "", "AUDIO"), el("span", "", `${auds.length + (split ? 1 : 0)}/${LIMITS.audio}`));
    right.append(al);
    let n = 0;
    if (split) { right.append(wide("audio", null, ++n, tags.find((t) => t.splitter))); }
    const audRows = Math.min(LIMITS.audio - (split ? 1 : 0), Math.max(split ? 1 : 2, auds.length + 1));
    for (let i = 0; i < audRows; i++) right.append(wide("audio", auds[i], ++n));
    cols.append(left, right);
    inner.append(cols);

    const order = el("div", "gml-box");
    order.append(el("div", "t", "TAG ORDER SENT TO THE MODEL"),
      el("div", "", tags.length ? tags.map((t) => `${t.kind[0].toUpperCase()}${t.kind.slice(1)} ${t.ordinal}`).join(" · ") : "nothing loaded"));
    inner.append(order);

    // references earlier clips used that the target no longer has
    const tIndex = f.mode === "motion" && f.chain != null ? f.chain : f.view;
    const have = new Set(setFor(f.mode, tIndex).map((i) => `${i.kind}|${i.file}`));
    const seen = new Set(), earlier = [];
    const keys = Object.keys(M[f.mode].sets).map((k) => parseInt(k, 10)).filter((k) => k > 0).sort((x, y) => x - y);
    for (const k of keys) {
      for (const it of M[f.mode].sets[String(k)]) {
        const id = `${it.kind}|${it.file}`;
        if (have.has(id) || seen.has(id)) continue;
        seen.add(id); earlier.push({ it, at: Math.max(1, it.from | 0) || k });
      }
    }
    if (earlier.length) {
      const box = el("div", "gml-box");
      box.append(el("div", "t", `OTHER REFERENCES IN THIS ${f.mode === "motion" ? "CHAIN" : "RENDER"} · click one to send it to ${word(f.mode)} ${tIndex}`));
      const strip = el("div", "gml-strip");
      for (const { it, at } of earlier.slice(0, 24)) {
        const th = el("div", "gml-th");
        if (it.kind === "picture" && info[it.file]?.exists !== false) { const img = el("img"); img.src = viewUrl(it.file); img.loading = "lazy"; th.append(img); }
        else th.textContent = it.kind;
        th.append(el("span", "", `${word(f.mode)} ${at}`));
        th.title = `${it.name}: send to ${word(f.mode)} ${tIndex}`;
        th.addEventListener("click", () => {
          const set = ownSet(f.mode, tIndex);
          const limit = LIMITS[it.kind] - (it.kind === "audio" && splitterLinked() ? 1 : 0) - (it.kind === "video" && vLinked() ? 1 : 0);
          if (set.filter((x) => x.kind === it.kind).length >= limit) { message = `No free ${it.kind} slot in ${word(f.mode)} ${tIndex}.`; render(); return; }
          set.push({ ...it, from: tIndex });
          message = "";
          writeState();
          render(true);
        });
        strip.append(th);
      }
      box.append(strip);
      inner.append(box);
    }
    if (message) inner.append(el("div", "gml-msg", message));

    sig = signature();
    fit();
    if (recheck) check(items.map((i) => i.file)).then(() => { if (signature() !== sig) render(); });
  }

  function fit() {
    requestAnimationFrame(() => {
      const need = (inner.offsetHeight || 0) + 70;
      if (node.size && node.size[1] < need) node.setSize([Math.max(node.size[0], 520), need]);
      node.graph?.setDirtyCanvas?.(true, true);
    });
  }

  const domWidget = node.addDOMWidget("geiru_media_panel", "geiru-media", root, {
    serialize: false, hideOnZoom: false, getMinHeight: () => Math.max(300, (inner.offsetHeight || 300) + 6),
  });
  domWidget.serialize = false;
  node.setSize([Math.max(node.size?.[0] || 0, 600), Math.max(node.size?.[1] || 0, 520)]);

  if (stateWidget) {
    stateWidget.serializeValue = () => {
      const f = follow();
      const run = { mode: f.mode, splitter: splitterLinked(), vsplitter: vLinked(), vmute: !!M.vmute };
      if (f.mode === "motion") run.chain = f.chain ?? f.view; else run.count = f.count;
      return JSON.stringify({ ...M, run });
    };
  }

  function removeSet(mode, index) {
    if (!M[mode]?.sets || !(String(index) in M[mode].sets)) return;
    delete M[mode].sets[String(index)];
    writeState();
    render();
  }
  // Geiru Prompt's Save / Load / Reset: all links of a mode, put back from a file, or cut back to the first clip
  function setsOf(mode) { return JSON.parse(JSON.stringify(M[mode]?.sets ?? {})); }
  function replaceSets(all) {
    for (const mode of ["motion", "windows"]) {
      const next = {};
      for (const [k, v] of Object.entries(all?.[mode] ?? {})) if (Array.isArray(v)) next[k] = v.filter((i) => i && i.file && i.kind);
      M[mode].sets = next;
    }
    writeState(); render();
  }
  function keepFirst(mode) {
    const first = setFor(mode, 1);                  // what clip 1 shows now stays with clip 1
    M[mode].sets = first.length ? { "1": JSON.parse(JSON.stringify(first)) } : {};
    writeState(); render();
  }
  node._geiruMedia = { recordsFor, removeSet, setsOf, replaceSets, keepFirst, state: () => M };

  const configured = node.onConfigure;
  node.onConfigure = function () {
    const r = configured?.apply(this, arguments);
    setTimeout(() => { readState(); dropHiddenSockets(); render(true); }, 0);
    return r;
  };
  const timer = window.setInterval(() => {
    if (!node.graph) return;
    dropHiddenSockets();
    themeNode(node, "#000000", "#6e2347", false);   // light theme: same as the Geiru Context Suite nodes
    if (signature() !== sig) render(true);
  }, 500);
  const removed = node.onRemoved;
  node.onRemoved = function () {
    window.clearInterval(timer);
    return removed?.apply(this, arguments);
  };

  readState();
  render(true);
}

app.registerExtension({
  name: "geiru.media_loader",
  async beforeRegisterNodeDef(nodeType, nodeData) {
    if (nodeData.name !== NODE) return;
    const created = nodeType.prototype.onNodeCreated;
    nodeType.prototype.onNodeCreated = function () {
      const r = created?.apply(this, arguments);
      this.color = TITLE_PINK;
      this.bgcolor = "#000000";
      isLight();
      setTimeout(() => mount(this), 0);
      return r;
    };
  },
});
