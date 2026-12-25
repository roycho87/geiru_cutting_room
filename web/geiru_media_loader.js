// Geiru Media Loader: reference pictures, videos and audio for each clip or window.
// The layout and slot scheme follow the Media Loader in Adudeguyman's ComfyUI-Fantastic-MiniMaxH3-PromptBuilder (MIT);
// parts of his pack come from Luisa's ComfyUI-MiniMaxH3Mod (MIT). This panel is a smaller one written for Geiru:
// it follows the clip or window Geiru Prompt is on, keeps links only (files stay in ComfyUI's input folder),
// carries references forward to the next clip, and can send an older clip's reference to the current one.
import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import { isLight, themeNode } from "./geiru_prompt/geiru_theme.mjs?v=g5";
import { signal, onSignal, watch } from "./geiru_signals.mjs?v=g1";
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
.gml-order{display:flex;align-items:center;gap:10px}
.gml-order>:first-child{flex:1;min-width:0}
.gml-buckets{flex:none;display:flex;gap:6px}
.gml-bucket{height:32px;box-sizing:border-box;border:1px dashed #d4537e;border-radius:6px;background:#0d0a0c;color:#ed93b1;display:flex;align-items:center;gap:7px;
  font-size:11px;padding:0 12px;white-space:nowrap}
.gml-bucket.over{background:#c2407a;border-color:#fff;color:#fff}
.gml-help{display:flex;flex-wrap:wrap;gap:3px 14px;font-size:10px;color:#888}
.gml-help b{color:#ed93b1;font-weight:600}
.gml-box.over{outline:2px solid #fff;outline-offset:-2px}
.gml-drop{min-height:44px;display:flex;align-items:center}
.geiru-light .gml-box.over{outline-color:#1f1a1c}
.geiru-light .gml-bucket{background:#fff;color:#b0346b}
.geiru-light .gml-bucket.over{background:#c2407a;color:#fff}
.geiru-light .gml-help{color:#6f666a}
.geiru-light .gml-help b{color:#b0346b}
.gml-tag{align-items:center}
.gml-th{cursor:grab;touch-action:none}
.gml-slot.on,.gml-th.used:not(.missing){cursor:grab}
.gml-slot[data-spot],.gml-wide[data-spot]{cursor:grab;touch-action:none}
.gml-root.dragging,.gml-root.dragging *{cursor:grabbing!important}
.gml-slot.lift,.gml-wide.lift{opacity:.4}

.gml-slot.over,.gml-wide.over{outline:2px solid #fff;outline-offset:-2px}
.geiru-light .gml-slot.over,.geiru-light .gml-wide.over{outline-color:#1f1a1c}
.gml-box.over{outline:2px solid #fff;outline-offset:-2px}
.gml-drop{min-height:44px;display:flex;align-items:center}
.geiru-light .gml-box.over{outline-color:#1f1a1c}
.gml-tag{align-items:center}
.gml-src{font-size:9px;padding:1px 5px;border-radius:8px;white-space:nowrap}
.gml-slot .gml-src{position:absolute;top:3px;left:3px}
.gml-src.carry{background:#333c;color:#ccc}
.gml-src.new{background:#c2407a;color:#fff}
.gml-src.bad{background:#a32d2d;color:#fff}
.gml-wide{min-height:38px;box-sizing:border-box;border:1px dashed #3a2530;border-radius:5px;background:#0d0a0c;margin-bottom:5px;display:flex;
  align-items:center;padding:4px 8px;font-size:11px;color:#555;gap:8px;cursor:pointer;overflow:hidden}
.gml-wide.on{border:1px solid #d4537e;color:#ddd;cursor:default}
.gml-wide .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gml-wide video,.gml-wide>img{width:54px;height:30px;object-fit:cover;border-radius:3px;flex:0 0 auto}
.gml-wide audio{height:24px;max-width:120px;flex:0 1 auto}
.gml-box{border:1px solid #5a2a3c;border-radius:6px;background:#1a1216;padding:6px 9px;font-size:11px}
.gml-box .t{font-size:9px;letter-spacing:.06em;color:#ed93b1;margin-bottom:3px}
.gml-strip{display:flex;gap:5px;align-items:center;flex-wrap:wrap}
.gml-th{width:44px;height:44px;border-radius:4px;overflow:hidden;border:1px solid #444;position:relative;cursor:pointer;background:#1a1216;
  display:flex;align-items:center;justify-content:center;font-size:9px;color:#f4c0d1;text-align:center}
.gml-th:hover{border-color:#fff}
.gml-th img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.gml-th span{position:absolute;bottom:0;left:0;right:0;font-size:8px;background:#000b;text-align:center;color:#ddd}
.gml-th.used{cursor:default;border-color:#333}
.gml-th.used:hover{border-color:#333}
.gml-th.used img,.gml-th.used .k{opacity:.3}
.gml-th.used .k{color:#ccc}
.gml-th.missing{border-color:#e24b4a;color:#f09595;cursor:default}
.gml-th .k{position:static;background:none;font-size:9px;line-height:1.15;color:inherit;padding:0 2px;max-height:100%;overflow:hidden;word-break:break-all}
.gml-th .ck{position:absolute;inset:0;background:none;display:flex;align-items:center;justify-content:center;font-size:20px;color:#fff;text-shadow:0 0 4px #000}
.gml-th .del{position:absolute;top:0;right:0;left:auto;bottom:auto;width:14px;height:14px;line-height:14px;font-size:10px;background:#000c;color:#ddd;border-radius:0 0 0 4px}
.gml-th .del:hover{color:#fff;background:#a32d2d}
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
.geiru-light .gml-th.used,.geiru-light .gml-th.used:hover{border-color:#ddd0d6}
.geiru-light .gml-th.used .k{color:#666}
.geiru-light .gml-th .ck{color:#1f1a1c;text-shadow:0 0 4px #fff}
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
// a small copy for the panels (a video's first frame): the files themselves can be 4K and 25 MB each
function thumbUrl(file, grey) {
  return api.apiURL(`/geiru_media/thumb?${new URLSearchParams({ file, ...(grey ? { grey: 1 } : {}) })}`);
}
function thumbImg(file, grey) {
  const img = document.createElement("img");
  img.src = thumbUrl(file, grey); img.loading = "lazy"; img.decoding = "async"; img.draggable = false;
  return img;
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
    if (Array.isArray(p?.lib)) M.lib = p.lib.filter((i) => i && i.file && i.kind);
    syncLib();
    if (p?.vmute) M.vmute = true;       // the video splitter's clip is muted
  }
  // ---- every file used so far, for the list at the bottom. It keeps files that no clip uses any more. ----
  const idOf = (it) => `${it.kind}|${it.file}`;
  function syncLib() {
    const lib = (M.lib ??= []), have = new Set(lib.map(idOf));
    for (const mode of ["motion", "windows"]) {
      for (const k of Object.keys(M[mode].sets).map(Number).filter((n) => n > 0).sort((a, b) => a - b)) {
        for (const it of M[mode].sets[String(k)]) if (!have.has(idOf(it))) { have.add(idOf(it)); lib.push({ ...it }); }
      }
    }
  }
  // the list hands a file out as it was last set up (its trim and mute)
  function remember(item) {
    const i = M.lib.findIndex((x) => idOf(x) === idOf(item));
    if (i >= 0) M.lib[i] = { ...item };
  }
  function usedAnywhere(item) {
    return ["motion", "windows"].some((mode) => Object.values(M[mode].sets).some((set) => set.some((x) => idOf(x) === idOf(item))));
  }
  function writeState() {
    syncLib();
    if (stateWidget) stateWidget.value = JSON.stringify(M);
    signal();                         // Geiru Prompt shows these files as tags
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
    const p = watch(promptNode())?._geiruPrompt;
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
    // a change stays in this clip or window: the later ones that borrow from it get their own list first, as it is
    // now. (One added after that still starts as a copy of the last one.)
    const f = follow(), last = f.mode === mode ? f.count : index;
    for (let i = last; i > index; i--) if (!Array.isArray(M[mode].sets[String(i)])) M[mode].sets[String(i)] = setFor(mode, i).map((x) => ({ ...x }));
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
    const src = watch(splitterSource());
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
    const src = watch(vSource());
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
      preview: t.kind === "picture" ? thumbUrl(t.item.file) : null,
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
  // Files dropped on the media list or a bucket: uploaded and put on the list. The list alone puts them in no clip.
  async function addToList(fileList, start = 0) {
    const notes = [], got = [];
    for (const file of Array.from(fileList || [])) {
      const kind = kindOf(file.name);
      if (!kind) { notes.push(`${file.name}: not a picture, video or audio file.`); continue; }
      try {
        const path = await upload(file);
        await check([path]);
        const it = { kind, file: path, name: file.name, from: 0, has_audio: kind === "video" ? !!info[path]?.has_audio : undefined };
        if (!M.lib.some((x) => idOf(x) === idOf(it))) M.lib.push(it);
        got.push(it);
      } catch (e) { notes.push(`${file.name}: ${e.message}`); }
    }
    if (start) for (const it of got) notes.push(sendFrom(it, start));
    message = notes.join(" ");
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
        remember(own);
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
    remember(own);
    writeState();
    render(true);
  }
  const lastOf = (f) => Math.max(f.count, ...Object.keys(M[f.mode].sets).map(Number).filter((n) => n > 0));
  const roomFor = (kind) => LIMITS[kind] - (kind === "audio" && splitterLinked() ? 1 : 0) - (kind === "video" && vLinked() ? 1 : 0);
  // every clip or window gets its own list, so a change to one of them is only a change to that one
  function ownAll(f) { const last = lastOf(f); for (let i = last; i >= 1; i--) ownSet(f.mode, i); return last; }
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  // The buckets: put one file in every clip or window from `start` on, in the next free slot; what is there stays where
  // it is. Those that have it already are left alone, and those with no free slot are named. Returns what it did.
  function sendFrom(item, start) {
    const f = follow(), last = ownAll(f), w = word(f.mode), full = [];
    let sent = 0;
    for (let i = start; i <= last; i++) {
      const set = ownSet(f.mode, i);
      if (set.some((x) => idOf(x) === idOf(item))) continue;
      if (set.filter((x) => x.kind === item.kind).length >= roomFor(item.kind)) { full.push(i); continue; }
      set.push({ ...item, from: i }); sent++;
    }
    return (sent ? `Added ${item.name} to ${plural(sent, w)}.` : full.length ? "" : `${item.name} is already in ${start > 1 ? `every ${w} from ${start} on` : `every ${w}`}.`) +
      (full.length ? ` No free ${item.kind} slot in ${w}${full.length === 1 ? "" : "s"} ${full.join(", ")}.` : "");
  }
  function send(item, start) { message = sendFrom(item, start).trim(); writeState(); render(true); }
  // A file from the list dropped on a filled slot takes that slot, in this clip or window only.
  function replaceHere(at, item) {
    const { mode, index } = target(), set = ownSet(mode, index);
    const spot = set.map((x, i) => (x.kind === item.kind ? i : -1)).filter((i) => i >= 0)[at];
    if (spot == null || idOf(set[spot]) === idOf(item)) return;
    if (set.some((x) => idOf(x) === idOf(item))) { message = `${item.name} is already in ${word(mode)} ${index}. Drag its slot onto the other one to swap them.`; render(); return; }
    set[spot] = { ...item, from: index };
    message = ""; writeState(); render(true);
  }
  // With Shift: wherever the old file is used, the new one takes its slot.
  function replaceAll(old, item) {
    if (idOf(old) === idOf(item)) return;
    const f = follow(), last = ownAll(f), w = word(f.mode), both = [];
    let n = 0;
    for (let i = 1; i <= last; i++) {
      const set = ownSet(f.mode, i), at = set.findIndex((x) => idOf(x) === idOf(old));
      if (at < 0) continue;
      if (set.some((x) => idOf(x) === idOf(item))) { set.splice(at, 1); both.push(i); } else set[at] = { ...item, from: i };
      n++;
    }
    message = `Replaced ${old.name} with ${item.name} in ${plural(n, w)}.` +
      (both.length ? ` ${w[0].toUpperCase()}${w.slice(1)}${both.length === 1 ? "" : "s"} ${both.join(", ")} already had ${item.name}, so ${old.name} was just taken out there.` : "");
    writeState(); render(true);
  }
  function removeEverywhere(item) {
    const f = follow(), last = ownAll(f), w = word(f.mode);
    let n = 0;
    for (let i = 1; i <= last; i++) {
      const set = ownSet(f.mode, i), kept = set.filter((x) => idOf(x) !== idOf(item));
      if (kept.length !== set.length) { M[f.mode].sets[String(i)] = kept; n++; }
    }
    message = `Removed ${item.name} from ${plural(n, w)}. It is still on the media list.`;
    writeState(); render(true);
  }
  function xButton(item, f) {
    const x = el("span", "gml-x", "✕"), w = word(f.mode);
    x.title = `Remove from ${w} ${f.view}. Hold Shift to remove it from every ${w}.`;
    x.addEventListener("click", (e) => { if (e.shiftKey) removeEverywhere(item); else removeItem(item); });
    return x;
  }
  function addHere(item) {
    const { mode, index } = target(), where = `${word(mode)} ${index}`, set = setFor(mode, index);
    if (set.some((x) => idOf(x) === idOf(item))) return;
    if (set.filter((x) => x.kind === item.kind).length >= roomFor(item.kind)) { message = `No free ${item.kind} slot in ${where}.`; render(); return; }
    ownSet(mode, index).push({ ...item, from: index });
    message = ""; writeState(); render(true);
  }
  // Drag one file onto another of the same kind: the two swap places (and so their numbers) in this clip or window.
  let dragging = null;                       // { kind, at } while a file already in the loader is being dragged
  function swapItems(kind, a, b) {
    const { mode, index } = target();
    const set = ownSet(mode, index), spots = set.map((x, i) => (x.kind === kind ? i : -1)).filter((i) => i >= 0);
    const i = spots[a], j = spots[b];
    if (i == null || j == null || i === j) return;
    [set[i], set[j]] = [set[j], set[i]];
    writeState();
    render(true);
  }
  // What is under the mouse: a bucket, a slot with a file of this kind, or (for a file from the list) an empty slot.
  // Letting go near a slot counts as on it. `at` is the slot it came from, null for a file from the list.
  function dropAt(x, y, kind, at) {
    const inside = (r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    for (const b of inner.querySelectorAll("[data-bucket]")) if (inside(b.getBoundingClientRect())) return b;
    if (at != null) { const own = inner.querySelector(`[data-spot="${kind}|${at}"]`); if (own && inside(own.getBoundingClientRect())) return null; }
    let best = null, near = 26;
    for (const b of inner.querySelectorAll(at == null ? "[data-spot],[data-free]" : "[data-spot]")) {
      const [k, n] = (b.dataset.spot ?? b.dataset.free).split("|");
      if (k !== kind || (b.dataset.spot && at != null && +n === at)) continue;
      const r = b.getBoundingClientRect();
      const d = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
      if (d < near) { near = d; best = b; }
    }
    return best;
  }
  const shownAt = (kind, at) => { const t = target(); return setFor(t.mode, t.index).filter((x) => x.kind === kind)[at]; };
  function says(to, at, shift) {               // the label on the file being dragged: what letting go here does
    const f = follow(), w = word(f.mode);
    if (!to) return "";
    if (to.dataset.bucket) return +to.dataset.bucket === 1 ? `add to all ${w}s` : `add to ${w} ${to.dataset.bucket} onward`;
    if (to.dataset.free) return `add to ${w} ${f.view}`;
    return at != null ? "swap" : shift ? `replace in every ${w}` : `replace in ${w} ${f.view}`;
  }
  // Follows the mouse itself instead of using the browser's own drag and drop, which gets cancelled when the panel
  // redraws and loses drops that land between two slots. `at`: the slot number, or null for a file on the list.
  function draggable(box, item, at) {
    const kind = item.kind;
    if (at != null) box.dataset.spot = `${kind}|${at}`;
    box.addEventListener("dragstart", (e) => e.preventDefault());        // no browser drag of the picture inside
    box.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || e.target.closest(".gml-x,.gml-trim,.del,audio")) return;
      e.preventDefault();                                                 // no text selection while dragging
      const x0 = e.clientX, y0 = e.clientY;
      let ghost = null, cap = null, over = null;
      const mark = (b) => { if (b === over) return; over?.classList.remove("over"); over = b; over?.classList.add("over"); };
      const show = (shift) => { if (cap) { cap.textContent = says(over, at, shift); cap.style.display = cap.textContent ? "" : "none"; } };
      const key = (ev) => { if (ev.key === "Shift") show(ev.type === "keydown"); };
      const move = (ev) => {
        if (!ghost) {
          if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
          dragging = { kind, at };
          box.classList.add("lift"); root.classList.add("dragging");
          const r = box.getBoundingClientRect(), pic = kind === "picture" ? box.querySelector("img") : null;
          ghost = el("div");
          ghost.style.cssText = `position:fixed;z-index:99999;pointer-events:none;width:${r.width}px;height:${r.height}px;font:11px system-ui,sans-serif`;
          const body = el("div");
          body.style.cssText = "width:100%;height:100%;box-sizing:border-box;opacity:.8;border:1px solid #fff;border-radius:5px;overflow:hidden;background:#2a121c;color:#f4c0d1;" +
            "display:flex;align-items:center;justify-content:center;white-space:nowrap";
          if (pic) { const c = pic.cloneNode(); c.style.cssText = "width:100%;height:100%;object-fit:cover"; body.append(c); }
          else body.textContent = item.name;
          cap = el("div");
          cap.style.cssText = "position:absolute;left:0;top:100%;margin-top:4px;background:#c2407a;color:#fff;padding:3px 7px;border-radius:5px;white-space:nowrap";
          ghost.append(body, cap);
          document.body.append(ghost);
          ghost._dx = x0 - r.left; ghost._dy = y0 - r.top;
          window.addEventListener("keydown", key, true); window.addEventListener("keyup", key, true);
        }
        ghost.style.left = `${ev.clientX - ghost._dx}px`; ghost.style.top = `${ev.clientY - ghost._dy}px`;
        mark(dropAt(ev.clientX, ev.clientY, kind, at));
        show(ev.shiftKey);
      };
      const end = (ev) => {
        window.removeEventListener("pointermove", move, true);
        window.removeEventListener("pointerup", end, true);
        window.removeEventListener("pointercancel", end, true);
        window.removeEventListener("keydown", key, true); window.removeEventListener("keyup", key, true);
        if (!ghost) return;
        ghost.remove(); box.classList.remove("lift"); root.classList.remove("dragging");
        const to = ev.type === "pointerup" ? dropAt(ev.clientX, ev.clientY, kind, at) : null;
        mark(null);
        dragging = null;
        if (!to) { render(); return; }
        if (to.dataset.bucket) send(item, +to.dataset.bucket);
        else if (to.dataset.free) addHere(item);
        else {
          const n = +to.dataset.spot.split("|")[1];
          if (at != null) swapItems(kind, at, n);
          else if (ev.shiftKey) replaceAll(shownAt(kind, n), item);
          else replaceHere(n, item);
        }
        if (sig !== signature()) render();
      };
      window.addEventListener("pointermove", move, true);
      window.addEventListener("pointerup", end, true);
      window.addEventListener("pointercancel", end, true);
    });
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

  let sig = "", msgAt = "";
  function signature() {
    const f = follow();
    return JSON.stringify([f, splitterLinked(), vLinked(), vSound(), stateWidget?.value?.length, message, Object.keys(info).length]);
  }
  function render(recheck = false) {
    if (dragging) return;                   // not while a file is held; it is drawn again when it's let go
    const f = follow();
    if (msgAt !== `${f.mode}${f.view}`) { msgAt = `${f.mode}${f.view}`; message = ""; }     // a message is about the clip it came up on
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
        else slot.append(thumbImg(it.file));
        slot.append(badge(it, f));
        const tag = el("span", "gml-tag");
        tag.append(el("span", "", `Picture ${tagOf(it, "picture")?.ordinal ?? i + 1}`), xButton(it, f));
        slot.append(tag);
        slot.title = `${it.name} · drag onto another picture to swap them`;
        draggable(slot, it, i);
      } else {
        slot.textContent = `picture ${i + 1}`;
        slot.dataset.free = "picture";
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
        w.dataset.free = kind;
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
      if (!missing && kind === "video") {
        const pic = thumbImg(it.file);
        pic.onerror = () => { const v = el("video"); v.src = viewUrl(it.file); v.muted = true; v.preload = "metadata"; pic.replaceWith(v); };
        w.append(pic);
      }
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
      draggable(w, it, items.filter((q) => q.kind === kind).indexOf(it));
      w.append(xButton(it, f));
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

    const order = el("div", "gml-box gml-order"), tagText = el("div");
    tagText.append(el("div", "t", "TAG ORDER SENT TO THE MODEL"),
      el("div", "", tags.length ? tags.map((t) => `${t.kind[0].toUpperCase()}${t.kind.slice(1)} ${t.ordinal}`).join(" · ") : "nothing loaded"));
    order.append(tagText);
    // the drop boxes, at the right of the tag order: drag a file here to put it in many clips or windows at once
    if (lastOf(f) > 1) {
      const side = el("div", "gml-buckets"), w = word(f.mode);
      const bucket = (start, text, tip) => {
        const b = el("div", "gml-bucket");
        b.dataset.bucket = String(start); b.title = tip;
        // clips in a row, like the clip numbers on Geiru Prompt: all of them lit, or the ones from here on with an arrow
        const clip = (x, on) => `<rect x="${x}" y="5" width="11" height="14" rx="2.5" ${on ? 'fill="currentColor"' : 'fill="none" opacity=".45"'}/>`;
        b.innerHTML = `<svg viewBox="0 0 54 24" width="23" height="10" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">` +
          (start === 1 ? clip(6, 1) + clip(21.5, 1) + clip(37, 1) : clip(2, 0) + clip(16, 1) + '<path d="M32 12h18M44 6l6 6-6 6" stroke-width="3"/>') + "</svg>";
        b.append(el("span", "", text));
        const files = (e) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
        b.addEventListener("dragover", (e) => { if (files(e)) b.classList.add("over"); });
        b.addEventListener("dragleave", (e) => { if (!b.contains(e.relatedTarget)) b.classList.remove("over"); });
        b.addEventListener("drop", (e) => { b.classList.remove("over"); if (!files(e)) return; e.preventDefault(); e.stopPropagation(); addToList(e.dataTransfer.files, start); });
        return b;
      };
      side.append(bucket(1, `All ${w}s`, `Drag media here to add it to every ${w}, in the next free slot`));
      if (f.view > 1) side.append(bucket(f.view, `From ${w} ${f.view}`, `Drag media here to add it to ${w} ${f.view} and every ${w} after it, in the next free slot`));
      order.append(side);
    }
    inner.append(order);

    // every file used so far: click one to add it to the clip or window being viewed; the ones it has are greyed out
    {
      const where = `${word(f.mode)} ${f.view}`, have = new Set(items.map(idOf));
      const box = el("div", "gml-box");
      box.append(el("div", "t", M.lib.length ? `MEDIA · click one to add it to ${where} · drop files here to keep them for later` : "MEDIA"));
      const files = (e) => !dragging && Array.from(e.dataTransfer?.types ?? []).includes("Files");
      box.addEventListener("dragover", (e) => { if (files(e)) box.classList.add("over"); });
      box.addEventListener("dragleave", (e) => { if (!box.contains(e.relatedTarget)) box.classList.remove("over"); });
      box.addEventListener("drop", (e) => {
        box.classList.remove("over");
        if (!files(e)) return;
        e.preventDefault(); e.stopPropagation();
        addToList(e.dataTransfer.files);
      });
      const strip = el("div", "gml-strip");
      if (!M.lib.length) strip.append(el("div", "gml-dim gml-drop", "Drop files here to keep them for later. Media you use in a clip shows up here too."));
      for (const it of M.lib) {
        const th = el("div", "gml-th"), used = have.has(idOf(it)), missing = info[it.file]?.exists === false;
        if (it.kind === "picture" && !missing) th.append(thumbImg(it.file, used));     // already used: a grey one
        else th.append(el("span", "k", `${it.kind === "video" ? "🎬" : it.kind === "audio" ? "🎵" : "🖼"} ${it.name || it.file}`));
        if (used) {
          th.classList.add("used");
          th.append(el("span", "ck", "✓"));
          th.title = `${it.name}: already in ${where}. Take it out with the ✕ on its slot.`;
        } else if (missing) {
          th.classList.add("missing");
          th.title = `${it.name}: the file is missing from the input folder.`;
        } else {
          th.title = `${it.name}: add to ${where}`;
          th.addEventListener("click", () => addHere(it));
        }
        if (!missing) draggable(th, it, null);
        if (!usedAnywhere(it)) {
          const del = el("span", "del", "✕"); del.title = "Take this file off the list. The file itself stays in the input folder.";
          del.addEventListener("click", (e) => { e.stopPropagation(); M.lib = M.lib.filter((x) => x !== it); writeState(); render(); });
          th.append(del);
        }
        strip.append(th);
      }
      box.append(strip);
      inner.append(box);
    }
    if (message) inner.append(el("div", "gml-msg", message));
    const w = word(f.mode), help = el("div", "gml-help");
    for (const [k, t] of [["Drag slot → slot", "swap"], ["Drag list → slot", `replace in this ${w}`], ["Shift + drag list → slot", `replace in every ${w}`],
      ["Drag → All / From box", `add to many ${w}s`], ["✕", `remove from this ${w}`], ["Shift + ✕", `remove from every ${w}`]]) {
      const c = el("span"); c.append(el("b", "", k), ` ${t}`); help.append(c);
    }
    inner.append(help);

    sig = signature();
    fit();
    if (recheck) check([...new Set([...items, ...M.lib].map((i) => i.file))]).then(() => { if (signature() !== sig) render(); });
  }

  // The node's height follows the panel. The panel is only measured once it has its real width: right after a page
  // refresh it can be laid out very narrow for a moment, its text then wraps into a tall column, and a node that grew
  // to fit that never came back. On loading, the node is set to the height the panel needs, which also shrinks a node
  // that was saved too tall; after that it only grows when the panel does.
  let tall = 300, snug = true, wide = 0;
  function measure() {
    const w = root.clientWidth || 0;
    if (w < 400 && w < (node.size?.[0] || 0) * 0.75) return false;
    if (inner.offsetHeight) tall = inner.offsetHeight;
    return !!inner.offsetHeight;
  }
  function fit() {
    requestAnimationFrame(() => {
      if (!node.graph || !measure()) return;
      const need = tall + 70;
      if (node.size && (node.size[1] < need || (snug && node.size[1] > need))) node.setSize([Math.max(node.size[0], 520), need]);
      snug = false;
      node.graph?.setDirtyCanvas?.(true, true);
    });
  }
  const sizer = new ResizeObserver(() => { if (root.clientWidth !== wide) { wide = root.clientWidth; fit(); } });     // width only: height is what fit() sets
  sizer.observe(root);
  // the panel got taller or shorter: measured then, not on every redraw of the canvas
  const heights = new ResizeObserver(() => { const was = tall; if (measure() && tall !== was) node.setDirtyCanvas?.(true, true); });
  heights.observe(inner);

  const domWidget = node.addDOMWidget("geiru_media_panel", "geiru-media", root, {
    serialize: false, hideOnZoom: false, getMinHeight: () => Math.max(300, tall + 6),
  });
  domWidget.serialize = false;
  node.setSize([Math.max(node.size?.[0] || 0, 600), Math.max(node.size?.[1] || 0, 520)]);

  if (stateWidget) {
    stateWidget.serializeValue = () => {
      const f = follow();
      const run = { mode: f.mode, splitter: splitterLinked(), vsplitter: vLinked(), vmute: !!M.vmute };
      if (f.mode === "motion") run.chain = f.chain ?? f.view; else run.count = f.count;
      const { lib, ...sent } = M;     // the list is only for the panel: changing it must not make ComfyUI run the node again
      return JSON.stringify({ ...sent, run });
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
    snug = true;
    setTimeout(() => { readState(); dropHiddenSockets(); render(true); }, 0);
    return r;
  };
  watch(node);
  const stopListening = onSignal(() => {
    if (!node.graph) return;
    dropHiddenSockets();
    themeNode(node, "#000000", "#6e2347", false);   // light theme: same as the Geiru Context Suite nodes
    if (signature() !== sig) render(true);
  });
  const removed = node.onRemoved;
  node.onRemoved = function () {
    stopListening();
    sizer.disconnect(); heights.disconnect();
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
