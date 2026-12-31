// Geiru Video Splitter: the Edit screen (Trim, crop & size, Mask, and Depth).
//
// This file is built from Adudeguyman's medialoader.js in his Fantastic H3 Prompt Builder (MIT License,
// https://github.com/Adudeguyman/ComfyUI-Fantastic-MiniMaxH3-PromptBuilder): his trim / crop editor and his mask mode
// (layers that add or cut, Auto Mask with SAM 3.1 and dots, keyed ellipses, rectangles and polygons, brush, grow,
// feather, invert). His shape keyframing follows BISAM20's Animated Mask Editor (MIT).
//
// Geiru changes: it belongs to the Geiru Video Splitter (one video, cut into clips), Undo and Redo are buttons (no
// Ctrl+Z), the mask view shows Roy's expansion (cyan = the mask, green = its own grow, magenta = the latent grow), Auto Mask runs clip by clip
// with max objects and object index, a black-and-white mask video can be a layer (Upload alpha mask), fill holes,
// the mask fill for the modified_video output, Export base video and Export masked video. Crop to mask and the
// reference options are left out: the clip goes into the latent, and the whole frame is always sampled.
import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import { DepthMode, ViewChecks } from "./geiru_video_depth.mjs?v=d11";       // depth maps, made with Rowan3D's H3Depth

const ROUTE = "/geiru_video";
const H3_AREA = 768 * 1344;
const FILLS = ["grey", "black", "white", "green", "blue", "blurred", "custom"];
const FILL_CSS = { grey: "#808080", black: "#000000", white: "#ffffff", green: "#00ff00", blue: "#0000ff", blurred: "#9aa0aa" };
const fillCss = (how, colour) => how === "custom" ? (/^#[0-9a-f]{6}$/i.test(colour || "") ? colour : "#808080") : FILL_CSS[how] || FILL_CSS.green;
/** The saved fills that go to the masked video only, for drawing them in their own colour. */
function savedExtras(item) {
  return +item?.mask_v >= 2 ? (item.mask_video || []).filter((g) => !g.blocks && g.sprite).map((g) => ({ sprite: g.sprite, src: g.file, colour: fillCss(g.fill, g.colour) })) : [];
}
/** The saved mask strength, 0..1 (1 when none is set). */
function savedStrength(item) {
  const v = item?.mask_whole?.strength;
  return Number.isFinite(+v) && v !== null && v !== undefined && v !== "" ? Math.max(0, Math.min(1, +v / 100)) : 1;
}
/** Latent mask settings: how the node fits the finished mask to MiniMax H3 (FIT in geiru_video_splitter.py has the same
 *  defaults). They do what drozbay's Mask Cleanup and Mask To Latent Space nodes do. */
const FIT = { clean: "shrink_grow", shrink: 12, min_pixels: 32, min_frames: 4, edge_grow: 16, grow: 36, grow_frames: 1, grow_direction: "both", spatial: "max", temporal: "max" };
function savedFit(item) { const f = item?.mask_whole?.fit; return { ...FIT, ...(f && typeof f === "object" ? f : {}) }; }
/** The saved mask before any grow, for showing it apart from what grow added. Null on a mask with no grow, or one
 *  saved before this was kept. */
/** The saved masked video: every fill, bottom first, with the mask it goes on. It keeps the mask's own shape: only the latent mask is fitted to H3's blocks. */
function savedFills(item) {
  if (!item?.mask) return [];
  if (+item.mask_v >= 2) return (item.mask_video || []).filter((g) => g.sprite).map((g) => ({ sprite: g.sprite, src: g.file, colour: g.fill === "blurred" ? "blur" : fillCss(g.fill, g.colour)}));
  return item.mask_info?.sprite ? [{ sprite: item.mask_info.sprite, src: item.mask, colour: item.mask_fill === "blurred" ? "blur" : fillCss(item.mask_fill, item.mask_fill_colour)}] : [];
}
/** The masked video's fills are see-through when there is something behind them to see. */
const fillAlpha = (v) => v.video || v.depth ? 0.5 : 1;
const VIEW_KEY = "geiru.video.views";
const VIEW_START = { trim: { video: true, mask: true }, mask: { video: true, mask: true }, depth: { depth: true } };
function savedViews() {
  let v = null; try { v = JSON.parse(localStorage.getItem(VIEW_KEY) || "null"); } catch { }
  return Object.fromEntries(Object.entries(VIEW_START).map(([k, d]) => [k, { ...(v?.[k] || d) }]));
}
function savedCore(item) { const c = item?.mask_core; return +item?.mask_v >= 2 && c?.sprite?.file ? { sprite: c.sprite, src: c.file } : null; }
const HOOKS = {};                       // set by openVideoEditor: what the Geiru Video Splitter node gives the editor

// (timeoutMs: null = ComfyUI's page gives up on any request after 60 seconds otherwise; joining the layers of a long video can take longer)
async function postApi(path, init = {}) {
  return api.fetchApi(path.replace("/minimax_h3", ROUTE), { method: "POST", timeoutMs: null, ...init });
}
const keepSam = (keep) => postApi("/sam", { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ keep }) }).catch(() => { });
async function uploadFile(file) { return { file: await HOOKS.upload(file, "geiru_video") }; }
class SubjectLayer { }                  // the RefMod subject tools are not part of this editor

const MAX = { picture: 9, video: 3, audio: 3, total: 12 };
// H3 policy: 2-15s per reference clip, 15s total per media type.
const TRIM_FPS = 24;   // H3's timeline; used for frame-stepping
const CLIP = { min: 2, max: 15, totalPerType: 15 };

function audioCount(all) {
  return (all || []).filter(isOn).reduce((n, it) => {
    if (it.kind === "audio") return n + 1;
    // nodes.py defaults a missing audio_mode to "paired" — count the same
    if (it.kind === "video" && it.has_audio &&
        (it.audio_mode || "paired") !== "off") return n + 1;
    return n;
  }, 0);
}

/** Duration actually sent: the trimmed span when a trim is set. */

/** A number box with − and + beside it (the Geiru Audio Splitter's way; no drag sliders). */
function pmBox({ value, min, max, step = 1, digits = 0, unit = "", label = "", before = null, onset }) {
  let cur = +value;
  const put = (v, from) => {
    const n = Math.max(min, Math.min(max, Number.isFinite(v) ? v : cur));
    if (from) before?.();
    cur = +n.toFixed(digits); input.value = cur.toFixed(digits);
    if (from) onset(cur);
  };
  const input = el("input", { type: "text", inputmode: "decimal", class: "gve-pmnum", value: cur.toFixed(digits), "aria-label": label,
    onchange: (e) => put(parseFloat(e.target.value), true),
    onkeydown: (e) => {
      e.stopPropagation();
      if (e.key === "Enter") e.target.blur();
      if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); put(cur + (e.key === "ArrowUp" ? step : -step), true); }
    } });
  const pm = (text, d) => el("span", { class: "gve-pm", title: `${step}${unit} ${d < 0 ? "less" : "more"}`,
    onclick: (e) => { e.preventDefault(); e.stopPropagation(); put(cur + d * step, true); } }, text);
  const wrap = el("span", { class: "gve-pmwrap" }, input, unit ? el("span", { class: "gve-mkdim" }, unit) : "", pm("−", -1), pm("+", 1));
  return { el: wrap, input, show: (v) => put(+v, false) };
}

function el(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "style" && typeof v === "object") Object.assign(e.style, v);
    else if (k === "class") e.className = v;
    else if (k === "dataset") Object.assign(e.dataset, v);
    else if (k.startsWith("on") && typeof v === "function")
      e.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k in e) {
      // Some DOM properties are read-only (input.list, input.form, ...);
      // assigning throws in strict mode, so fall back to the attribute.
      try { e[k] = v; } catch (err) { e.setAttribute(k, v); }
    }
    else e.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null) continue;
    e.append(c.nodeType ? c : document.createTextNode(c));
  }
  return e;
}

function viewURL(annotated) {
  let name = String(annotated || ""), type = "input";
  const m = name.match(/^(.*)\s\[(input|output|temp)\]$/);
  if (m) { name = m[1]; type = m[2]; }
  let sub = "";
  const slash = name.lastIndexOf("/");
  if (slash >= 0) { sub = name.slice(0, slash); name = name.slice(slash + 1); }
  return api.apiURL(`/view?filename=${encodeURIComponent(name)}` +
    `&subfolder=${encodeURIComponent(sub)}&type=${type}`);
}


function isOn(item) {
  return item && item.enabled !== false;
}

function fileCount(all) {
  let n = 0;
  (all || []).filter(isOn).forEach((it) => {
    n += 1;
    if (it.kind === "video" && it.has_audio && (it.audio_mode || "paired") !== "off")
      n += 1;
  });
  return n;
}


function allNodes() {
  return [app.graph, ...app.graph.subgraphs.values()].flatMap((g) => g._nodes);
}

const EDITOR_SIZE_KEY = "geiruvs.editorSize";
const EDITOR_SIZE_DEFAULT = { window: 1.3, text: 1.1 };

function loadEditorSize() {
  try {
    const v = JSON.parse(localStorage.getItem(EDITOR_SIZE_KEY) || "null");
    if (v && v.window > 0 && v.text > 0) return { window: +v.window, text: +v.text };
  } catch (e) { /* defaults */ }
  return { ...EDITOR_SIZE_DEFAULT };
}

function saveEditorSize(v) {
  try { localStorage.setItem(EDITOR_SIZE_KEY, JSON.stringify(v)); } catch (e) { /* this session only */ }
}

/** Size the trim/mask editor: its width and picture height follow `window`,
 *  and its own text size overrides the loader's inside it. `wide` makes room
 *  for mask mode's layers column beside the picture. */
function applyEditorSize(modal, wide = false) {
  if (!modal?.style) return;
  const { window: w, text } = loadEditorSize();
  modal.style.width = wide ? `min(${Math.round(640 * w + 440 * text)}px, 98vw)` : `min(${Math.round(640 * w)}px, 96vw)`;
  modal.style.setProperty("--gve-tmw", String(w));
  modal.style.setProperty("--gve-fs", String(text));
}


const CSS = `
.gve-panel{font-family:system-ui,sans-serif;color:#d7dbe2;font-size:calc(12px * var(--gve-fs, 1));
  background:#191c22;border:1px solid #2a2f3a;border-radius:8px;padding:8px;
  display:flex;flex-direction:column;gap:6px;box-sizing:border-box;
  width:100%;height:476px;min-height:476px;overflow:hidden;}
.gve-cols{flex:1;min-height:0;display:grid;grid-template-columns:1fr 1fr;gap:9px;}
.gve-col{display:flex;flex-direction:column;gap:5px;min-width:0;}
.gve-modal .gve-panel{border:0;height:100%;min-height:0;}
.gve-overlay{position:fixed;inset:0;z-index:10040;background:rgba(8,10,14,.62);
  display:flex;align-items:center;justify-content:center;}
.gve-modal{width:min(1140px,96vw);height:min(780px,92vh);background:#191c22;
  border:1px solid #303642;border-radius:10px;display:flex;flex-direction:column;
  overflow:hidden;box-shadow:0 24px 64px rgba(0,0,0,.55);}
.gve-modalhead{display:flex;align-items:center;gap:10px;padding:9px 13px;
  background:#1e222a;border-bottom:1px solid #2a2f3a;font-size:calc(13px * var(--gve-fs, 1));
  font-weight:500;color:#d7dbe2;font-family:system-ui,sans-serif;}
.gve-modalhead button{margin-left:auto;background:none;border:0;color:#8a93a3;
  font-size:calc(17px * var(--gve-fs, 1));cursor:pointer;}
.gve-modalhead button:hover{color:#fff;}
/* Draft-bound media modal: same panel, different target, so it has to look
   different. Teal matches the editor's draft chrome. */
.gve-modal.draft{border-color:#3fb2a8;box-shadow:0 24px 64px rgba(0,0,0,.55),
  0 0 0 1px #3fb2a8;}
.gve-modal.draft .gve-modalhead{background:#15242a;border-bottom-color:#3fb2a8;}
.gve-draftbadge{background:#3fb2a8;color:#06211f;font-weight:700;
  border-radius:5px;padding:1px 7px;letter-spacing:.06em;margin-right:2px;
  font-size:calc(10px * var(--gve-fs, 1));font-family:system-ui,sans-serif;}
.gve-draftnote{background:#15242a;border-bottom:1px solid #24343a;
  color:#bfe0dc;padding:6px 13px;line-height:1.45;
  font-size:calc(11px * var(--gve-fs, 1));font-family:system-ui,sans-serif;}
.gve-modalbody{flex:1;min-height:0;padding:8px;overflow:auto;}
.gve-panel.drop{border-color:#6f86b8;background:#1d2330;}
.gve-top{display:flex;align-items:center;gap:8px;flex:0 0 auto;min-width:0;}
.gve-top .gve-btn,.gve-top .gve-count{flex:0 0 auto;white-space:nowrap;}
.gve-btn{background:#2b3140;border:1px solid #3a4252;color:#d7dbe2;border-radius:6px;
  padding:4px 10px;font-size:calc(11px * var(--gve-fs, 1));cursor:pointer;}
.gve-btn:hover{background:#333b4d;}
.gve-presetrow{flex:0 0 auto;display:flex;align-items:center;gap:5px;
  min-width:0;flex-wrap:nowrap;}
.gve-presetrow .gve-btn{flex:0 0 auto;white-space:nowrap;}
.gve-presetlbl{flex:0 0 auto;white-space:nowrap;
  font-size:calc(10px * var(--gve-fs, 1));text-transform:uppercase;letter-spacing:.07em;
  color:#6b7484;}
.gve-btn.gve-sm{padding:3px 9px;font-size:calc(10px * var(--gve-fs, 1));}
.gve-btn.gve-danger{border-color:#7a3a3a;color:#f0a0a0;}
.gve-btn.gve-danger:hover{background:#3a2020;}
.gve-presetname{flex:1;min-width:0;background:#12151b;color:#dde2ea;
  border:1px solid #4a5568;border-radius:6px;padding:3px 7px;font-size:calc(11px * var(--gve-fs, 1));
  font-family:system-ui,sans-serif;}
.gve-presetname:focus{outline:none;border-color:#6f86b8;}
.gve-presetwarn{flex:1;min-width:0;font-size:calc(10px * var(--gve-fs, 1));color:#e0a94c;overflow:hidden;
  text-overflow:ellipsis;white-space:nowrap;}
.gve-topspace{flex:1;}
.gve-scalewrap,.gve-prefwrap{position:relative;display:inline-block;}
.gve-scalelabel.gve-preflabel{width:auto;}
/* The size popover must never scale with the text setting: at 200% its own
   controls would be unreadable and unclickable, leaving no way back. */
.gve-scalemenu{--gve-fs:1;position:absolute;right:0;top:100%;margin-top:6px;
  z-index:30;display:none;width:268px;background:#1e222a;border:1px solid #3a4252;
  border-radius:9px;padding:8px;box-shadow:0 16px 40px rgba(0,0,0,.55);}
.gve-scalemenu.on{display:block;}
.gve-scalerow{display:flex;align-items:center;gap:8px;padding:5px 4px;}
.gve-scalelabel{font-size:calc(10px * var(--gve-fs, 1));color:#8a93a3;
  width:62px;flex:0 0 auto;white-space:nowrap;}
.gve-scalerange{flex:1;min-width:0;}
.gve-scaleval{font-size:calc(10px * var(--gve-fs, 1));color:#d7dbe2;
  font-family:ui-monospace,monospace;width:58px;text-align:right;flex:0 0 auto;
  background:#12151b;border:1px solid #2e3440;border-radius:5px;padding:2px 4px;}
.gve-scaleval:focus{outline:none;border-color:#4a5568;}
.gve-scalepct{font-size:calc(10px * var(--gve-fs, 1));color:#6b7484;
  flex:0 0 auto;margin-left:-2px;}
.gve-scalefoot{display:flex;align-items:center;gap:6px;
  border-top:1px solid #2a2f3a;margin-top:6px;padding-top:7px;
  font-size:calc(9px * var(--gve-fs, 1));color:#6b7484;}
.gve-scalefoot span{flex:1;min-width:0;line-height:1.25;}
.gve-count{font-size:calc(10px * var(--gve-fs, 1));color:#8a93a3;font-family:ui-monospace,monospace;}
.gve-count.over{color:#f07070;}
.gve-msg{flex:0 0 auto;font-size:calc(10px * var(--gve-fs, 1));min-height:12px;color:#e0a94c;overflow:hidden;
  text-overflow:ellipsis;white-space:nowrap;}
.gve-msg.err{color:#f07070;}
.gve-sec{flex:0 0 auto;display:flex;align-items:center;font-size:calc(10px * var(--gve-fs, 1));
  text-transform:uppercase;letter-spacing:.07em;color:#6b7484;}
.gve-sec span{margin-left:auto;text-transform:none;letter-spacing:0;color:#5c6472;
  font-family:ui-monospace,monospace;}

.gve-pics{flex:1;min-height:0;display:grid;
  grid-template-columns:repeat(3,minmax(0,1fr));
  grid-template-rows:repeat(3,minmax(0,1fr));gap:5px;}
/* flex-grow in the old fixed heights' ratio (46:38) so these sections take
   their share of a taller node instead of the pictures grid eating all of it.
   min-height keeps them at their original size at 100%. */
.gve-vids{flex:46 1 auto;min-height:148px;display:grid;
  grid-template-rows:repeat(3,1fr);gap:5px;
  grid-template-columns:minmax(0,1fr);}
.gve-spacer{flex:1;min-height:0;}
.gve-auds{flex:38 1 auto;min-height:124px;display:grid;
  grid-template-rows:repeat(3,1fr);gap:5px;
  grid-template-columns:minmax(0,1fr);}

.gve-slot{border:1px dashed #2b313d;border-radius:6px;background:#141820;
  display:flex;align-items:center;justify-content:center;gap:5px;color:#4d5563;
  font-size:calc(10px * var(--gve-fs, 1));cursor:pointer;overflow:hidden;min-width:0;min-height:0;}
.gve-slot:hover{border-color:#59637a;color:#8a93a3;}
.gve-slot.hot{border-color:#6f86b8;background:#1b2230;color:#9db4dc;}
.gve-slot.filled{border-style:solid;border-color:#2e3440;background:#12151b;cursor:default;
  display:block;position:relative;min-width:0;min-height:0;overflow:hidden;}
.gve-slot.filled.pic{border-color:#6d5527;}
.gve-slot.filled.vid{border-color:#255c6b;}
.gve-slot.filled.aud{border-color:#4c3d6e;}
.gve-slot.dragging{opacity:.35;}
.gve-slot.over{outline:1px solid #6f86b8;outline-offset:1px;}

/* Crop rects are relative to the DRAWN image, which object-fit:contain
   letterboxes inside its element — so the overlay needs a box of exactly
   those bounds. CSS can't contain-fit an empty div (aspect-ratio only fills
   in a dimension that isn't already set), so an invisible image of the right
   intrinsic size does the sizing, exactly as the real one does. */
.gve-cropfit{position:absolute;inset:0;pointer-events:none;}
/* rotate() doesn't change an element's layout box, so a quarter-turned
   thumbnail would spill past the tile. Give it a square box the size of the
   tile's shorter side: the turned image then fits whichever way it lands. */
.gve-pic.turned{width:auto;height:auto;max-width:none;max-height:none;
  inset:0;margin:auto;}
.gve-cropbox{position:absolute;line-height:0;}
.gve-cropmark{position:absolute;border:1px solid rgba(76,195,224,.9);
  box-shadow:0 0 0 2000px rgba(6,8,12,.55);pointer-events:none;z-index:1;}
.gve-dims.cut{color:#9fe3f5;}
.gve-dims{position:absolute;right:3px;top:3px;padding:1px 4px;border-radius:4px;
  background:rgba(8,10,14,.85);color:#dfe4ec;font-size:calc(8px * var(--gve-fs, 1));line-height:1.2;
  font-family:ui-monospace,monospace;pointer-events:none;letter-spacing:0;
  text-shadow:0 1px 2px rgba(0,0,0,.9);z-index:2;}
.gve-dims:empty{display:none;}
.gve-dims.vid{top:auto;bottom:2px;right:2px;padding:0 3px;}
.gve-lightdims{font-size:calc(10px * var(--gve-fs, 1));color:#8a93a3;font-family:ui-monospace,monospace;}
.gve-pic{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;
  display:block;cursor:zoom-in;background:#0d1015;}
.gve-picbar{position:absolute;left:0;right:0;bottom:0;display:flex;align-items:center;
  gap:3px;padding:1px 4px;background:rgba(10,12,16,.82);min-width:0;overflow:hidden;}
/* The label gives way first: controls must never be pushed out of the bar. */
.gve-picbar .gve-tag{flex:1 1 auto;min-width:0;overflow:hidden;
  text-overflow:ellipsis;}
.gve-picbar .gve-power,
.gve-picbar .gve-trimbtn,
.gve-picbar .gve-drag,
.gve-picbar .gve-x{flex:0 0 auto;}
.gve-picbar .gve-trimbtn{font-size:calc(12px * var(--gve-fs, 1));}
.gve-tag{font-family:ui-monospace,monospace;font-size:calc(9px * var(--gve-fs, 1));white-space:nowrap;}
.gve-tag.pic{color:#e0a94c;} .gve-tag.vid{color:#4cc3e0;} .gve-tag.aud{color:#b48ce8;}
.gve-tag.vid.edit{color:#e86a8a;}
.gve-editbadge{cursor:pointer;color:#e86a8a;font-size:calc(14px * var(--gve-fs, 1));line-height:1;flex-shrink:0;
  user-select:none;text-shadow:0 0 6px rgba(232,106,138,.5);}
.gve-ctxmenu{position:fixed;z-index:10060;min-width:180px;background:#1b1f27;border:1px solid #303642;
  border-radius:7px;box-shadow:0 12px 32px rgba(0,0,0,.5);padding:4px;font-family:system-ui,sans-serif;}
.gve-ctxitem{padding:6px 10px;border-radius:5px;cursor:pointer;color:#dde2ea;font-size:calc(12px * var(--gve-fs, 1));}
.gve-ctxitem:hover{background:#262c37;}
.gve-ctxsep{height:1px;margin:4px 6px;background:#2e3440;}
.gve-ctxitem.gve-ctxdanger{color:#e0848a;}
.gve-ctxitem.armed,.gve-btn.armed{background:#5a2328 !important;color:#ffd5d8 !important;}
.gve-msgact{margin-left:8px;background:none;border:1px solid #4a5568;border-radius:4px;color:#9fe9f2;
  cursor:pointer;padding:0 6px;font-size:calc(10px * var(--gve-fs, 1));}
.gve-maskmissing{position:absolute;right:1px;top:1px;color:#ffcf5a;font-size:calc(11px * var(--gve-fs, 1));
  line-height:1;text-shadow:0 0 3px #000;cursor:help;}
.gve-mkdim.err{color:#e0848a;}
.gve-tmmodal [hidden]{display:none !important;}
.gve-mkui .gve-tmfoot{flex-wrap:wrap;row-gap:6px;}
.gve-mkgo{background:#2b5f8a;border-color:#3b77a8;color:#fff;font-weight:600;padding:5px 14px;
  font-size:calc(12px * var(--gve-fs, 1));}
.gve-mkgo:hover{background:#34709f;}
.gve-mkgo:disabled{opacity:.55;cursor:default;}
.gve-mkdots{position:absolute;inset:0;cursor:crosshair;pointer-events:auto;}
.gve-mktab.on{border-color:#e86a8a;color:#f3b3c4;}
.gve-mkmark{display:inline-flex;align-items:center;gap:1px;padding:1px 5px;border:1px solid #2e3440;border-radius:9px;
  cursor:pointer;color:#c9cfda;font-family:ui-monospace,monospace;font-size:calc(10px * var(--gve-fs, 1));}
.gve-mkmark.here{border-color:#4cc3e0;}
.gve-mkmark.bad{border-color:#7a3a3a;}
.gve-mkmark b{font-weight:400;} .gve-mkmark b.pos{color:#3ec46d;} .gve-mkmark b.neg{color:#e0484f;}
.gve-mkmarkx{margin-left:4px;color:#6b7484;} .gve-mkmarkx:hover{color:#e0848a;}
.gve-mkmode{display:inline-flex;gap:4px;}
.gve-mkhint{font-size:calc(11px * var(--gve-fs, 1));color:#8b93a1;font-family:system-ui,sans-serif;}
.gve-mkmode .gve-btn{font-size:calc(11px * var(--gve-fs, 1));padding:3px 10px;}
.gve-mkmode .gve-btn.on{border-color:#e86a8a;color:#fff;background:#4a2331;}
.gve-mkmode .gve-btn:disabled{opacity:.4;cursor:default;}
.gve-seg button:disabled{opacity:.4;cursor:default;}
.gve-off{opacity:.38;pointer-events:none;}
.gve-btn.gve-done,.gve-btn.primary.gve-done,.gve-btn.primary.gve-done:hover,.gve-btn.gve-done:disabled{background:#1d3a2c;border-color:#2f7d57;color:#9be0bb;opacity:1;cursor:default;}
.gve-btn.gve-busy,.gve-btn.gve-busy:disabled{filter:brightness(.55);opacity:1;cursor:progress;box-shadow:inset 0 2px 5px rgba(0,0,0,.6);}
.gve-lyrset{border-top:1px solid #2e3440;margin-top:6px;padding-top:6px;display:flex;flex-direction:column;gap:5px;}
.gve-mkoverlay{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;}
.gve-mkqual{flex:0 0 auto!important;width:auto!important;padding:1px 3px;}
.gve-mklbl[hidden]{display:none!important;}
.gve-mknote{position:absolute;left:8px;bottom:8px;line-height:1.3;padding:2px 7px;border-radius:4px;
  background:rgba(8,10,14,.72);color:#9fe9f2;font-size:calc(10px * var(--gve-fs, 1));pointer-events:auto;
  cursor:help;font-family:system-ui,sans-serif;}
.gve-vthumbwrap{position:relative;display:inline-block;width:60px;height:34px;min-width:60px;flex-shrink:0;
  line-height:0;border-radius:4px;overflow:hidden;}
.gve-mkdim{font-size:calc(11px * var(--gve-fs, 1));color:#8b93a1;font-family:ui-monospace,monospace;}
.gve-mkhelp{padding:6px 12px 0;font-size:calc(11px * var(--gve-fs, 1));color:#8b93a1;line-height:1.4;}
.gve-mktext{flex:1 1 auto;min-width:0;background:#12151b;color:#dde2ea;border:1px solid #2e3440;border-radius:6px;
  padding:4px 7px;font-size:calc(12px * var(--gve-fs, 1));}
.gve-mkckpt{flex:0 1 200px;min-width:0;background:#12151b;color:#c9cfda;border:1px solid #2e3440;border-radius:6px;
  padding:3px 5px;font-size:calc(11px * var(--gve-fs, 1));}
.gve-mkstatus{padding:6px 12px 0;min-height:1.4em;font-size:calc(11px * var(--gve-fs, 1));color:#9fb4c8;line-height:1.4;}
.gve-mkstatus.err{color:#e0848a;}
.gve-mkstatus a{color:#4cc3e0;}
.gve-mklbl{display:flex;align-items:center;gap:5px;white-space:nowrap;font-size:calc(11px * var(--gve-fs, 1));color:#c9cfda;}
.gve-mklbl input[type=range]{width:90px;}
.gve-tmmodal input[type=range][hidden],.gve-tmzoom[hidden],.gve-scalerange[hidden]{display:none !important;}
.gve-pmnum{width:38px;height:20px;box-sizing:border-box;background:#1c1c1c;color:#eee;border:1px solid #555;border-radius:3px;padding:0 4px;font:calc(11px * var(--gve-fs, 1)) sans-serif;text-align:right;}
.gve-pmnum:focus{outline:none;border-color:#D4537E;}
.gve-pm{display:inline-block;width:18px;height:16px;line-height:15px;text-align:center;background:#333;border:1px solid #666;border-radius:3px;color:#eee;font:bold 12px sans-serif;cursor:pointer;user-select:none;}
.gve-pm:hover{background:#72243E;border-color:#D4537E;}
.gve-pmwrap{display:inline-flex;align-items:center;gap:4px;}
.gve-tbsep{width:1px;height:18px;background:#444;margin:0 3px;}
.gve-mkgo.gve-mkstop{background:#3a1520;border-color:#e24b4a;color:#ffd6d6;}
.gve-mkgo.gve-mkstop:hover{background:#5a1f2c;}
.gve-mkui > .gve-mkhelp:last-child{padding-bottom:12px;}
.gve-mkunsaved{font-size:calc(11px * var(--gve-fs, 1));color:#ffb84d;}
.gve-tmbody{display:flex;align-items:flex-start;gap:12px;}
.gve-tmleft{flex:1 1 0;min-width:0;}
.gve-tmside{flex:0 0 calc(420px * var(--gve-fs, 1));max-width:48%;min-width:0;box-sizing:border-box;padding:10px 12px 12px 0;}
.gve-lyrside{display:flex;flex-direction:column;gap:10px;}
.gve-tmunder{padding:10px 0 12px 12px;display:flex;flex-direction:column;gap:8px;}
.gve-actbox .gve-tmfoot.act{padding:0;border:0;margin:0;flex-wrap:wrap;row-gap:6px;}
.gve-actbox .gve-mkstatus{padding-left:0;}
.gve-helpbox{display:flex;flex-direction:column;gap:5px;}
.gve-helpbox .gve-mkhelp,.gve-helpbox .gve-tmkeys{padding:0;}
.gve-wholebox{display:flex;flex-direction:column;gap:6px;}
.gve-wholebox .gve-tmfoot{flex-wrap:wrap;row-gap:6px;padding:0;border:0;}
.gve-lyrcard{position:relative;border:1px solid #2a2f3a;border-radius:8px;background:#1b1f27;padding:8px;}
.gve-lyrhead{display:flex;align-items:center;gap:6px;margin-bottom:6px;}
.gve-lyrcap{font-size:calc(10px * var(--gve-fs, 1));color:#8a93a3;text-transform:uppercase;letter-spacing:.06em;font-weight:600;}
.gve-lyrlist{display:flex;flex-direction:column;gap:4px;}
.gve-lyrrow{display:flex;align-items:center;gap:6px;padding:4px 6px;border:1px solid #2e3440;border-radius:6px;background:#161a21;}
.gve-lyrrow.hov{border-color:#5a6272;}
.gve-lyrrow.sel{border-color:#ffb84d;background:#241f16;}
.gve-lyrrow.off .gve-lyrname,.gve-lyrrow.off .gve-lyrbadge{opacity:.45;}
.gve-lyrrow.drop{box-shadow:0 -2px 0 #ffb84d;}
.gve-lyrrow.dropafter{box-shadow:0 2px 0 #ffb84d;}
.gve-lyreye,.gve-lyrmore{background:none;border:0;color:#8b93a1;cursor:pointer;padding:0 2px;line-height:1;
  font-size:calc(12px * var(--gve-fs, 1));}
.gve-lyreye:hover,.gve-lyrmore:hover{color:#dde2ea;}
.gve-lyrbadge{flex:0 0 auto;min-width:calc(28px * var(--gve-fs, 1));text-align:center;font-weight:700;padding:1px 3px;
  border:1px solid currentColor;border-radius:4px;font-size:calc(10px * var(--gve-fs, 1));}
.gve-lyrname{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;align-items:flex-start;background:none;border:0;
  padding:0;cursor:pointer;text-align:left;}
.gve-lyrname b,.gve-lyrname i{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.gve-lyrname b{font-weight:500;color:#dde2ea;font-size:calc(12px * var(--gve-fs, 1));}
.gve-lyrname i{font-style:normal;color:#8b93a1;font-size:calc(10px * var(--gve-fs, 1));}
.gve-addcut button.add.on,.gve-shownseg button.shown.on{background:#1d3a2a;color:#9be3b4;}
.gve-addcut button.cut.on{background:#4a2331;color:#f3b3c4;}
.gve-shownseg button.gve-hid.on{background:#4a3417;color:#ffc27a;}
.gve-lyrgrip{cursor:grab;color:#6b7484;line-height:1;touch-action:none;user-select:none;font-size:calc(13px * var(--gve-fs, 1));}
.gve-lyrmenu{position:absolute;right:8px;top:calc(34px * var(--gve-fs, 1));z-index:3;min-width:220px;max-width:calc(100% - 16px);
  background:#20242d;border:1px solid #3a4252;border-radius:7px;box-shadow:0 12px 32px rgba(0,0,0,.5);padding:4px;}
.gve-lyrmenuitem{display:flex;flex-direction:column;align-items:flex-start;gap:1px;width:100%;background:none;border:0;
  border-radius:5px;padding:5px 8px;cursor:pointer;text-align:left;color:#dde2ea;font-size:calc(12px * var(--gve-fs, 1));}
.gve-lyrmenuitem:hover{background:#2b3140;}
.gve-lyrmenuitem i{font-style:normal;color:#8b93a1;line-height:1.3;font-size:calc(10px * var(--gve-fs, 1));}
.gve-lyrhelp{margin-top:6px;color:#8b93a1;line-height:1.4;font-size:calc(10px * var(--gve-fs, 1));}
.gve-lyrpanel{display:flex;flex-direction:column;gap:7px;}
.gve-lyrpanel .gve-lyrhead{margin-bottom:0;}
.gve-lyrhead .gve-mkdim{white-space:nowrap;}
.gve-lyrpanel .gve-lyrhelp{margin-top:0;}
.gve-lyrpanel .gve-seg button{padding:3px 9px;font-size:calc(11px * var(--gve-fs, 1));}
.gve-lyrrowctl{display:flex;flex-wrap:wrap;align-items:center;gap:5px;}
.gve-lyrrowctl > input[type=range]{flex:1 1 90px;min-width:60px;}
.gve-lyrnamein{flex:1 1 auto;}
.gve-lyrstale{color:#ffc27a;line-height:1.4;font-size:calc(10px * var(--gve-fs, 1));}
.gve-kchip{display:inline-flex;align-items:center;gap:2px;padding:1px 6px;border:1px solid #2e3440;border-radius:9px;
  cursor:pointer;color:#c9cfda;font-family:ui-monospace,monospace;font-size:calc(10px * var(--gve-fs, 1));}
.gve-kchip .gve-kglyph,.gve-lyrmark{color:#9fe3f5;}
.gve-kchip.off .gve-kglyph,.gve-lyrmark.off{color:#ff8a3d;}
.gve-kchip.here{border-color:#ffb84d;}
.gve-lyrlane{position:relative;height:calc(14px * var(--gve-fs, 1));margin-top:2px;}
.gve-lyrmark{position:absolute;top:0;transform:translateX(-50%);cursor:pointer;line-height:1;
  font-size:calc(11px * var(--gve-fs, 1));}
.gve-lyrmark.dot{color:#3ec46d;}
.gve-lyrmark.stroke{color:#b48ce8;}
.gve-lyrmark.here{text-shadow:0 0 5px #fff;}
.gve-x{cursor:pointer;color:#7a8393;font-size:calc(11px * var(--gve-fs, 1));line-height:1;}
.gve-x:hover{color:#e05a5a;}

.gve-row{display:flex;align-items:center;gap:6px;padding:0 6px;height:100%;
  box-sizing:border-box;min-width:0;overflow:hidden;}
.gve-vthumb{width:60px;height:34px;min-width:60px;max-width:60px;border-radius:4px;
  object-fit:contain;background:#0d1015;flex-shrink:0;cursor:zoom-in;}
.gve-meta{min-width:0;flex:1;}
.gve-name{font-size:calc(9px * var(--gve-fs, 1));color:#6b7484;overflow:hidden;text-overflow:ellipsis;
  white-space:nowrap;}
.gve-play{width:20px;height:20px;border-radius:50%;border:1px solid #3a4252;background:#20242d;
  color:#c9cfda;font-size:calc(9px * var(--gve-fs, 1));line-height:1;cursor:pointer;flex-shrink:0;
  display:flex;align-items:center;justify-content:center;padding:0;}
.gve-play:hover{border-color:#59637a;}
.gve-bar{flex:1;height:3px;background:#2a2f3a;border-radius:2px;min-width:16px;
  cursor:pointer;position:relative;}
.gve-bar i{position:absolute;left:0;top:0;bottom:0;background:#7d63b8;border-radius:2px;
  display:block;width:0;}
.gve-time{font-size:calc(9px * var(--gve-fs, 1));color:#6b7484;font-family:ui-monospace,monospace;flex-shrink:0;}
.gve-seg{display:inline-flex;border:1px solid #2e3440;border-radius:4px;overflow:hidden;
  flex-shrink:0;}
.gve-seg button{background:none;border:0;color:#6b7484;font-size:calc(9px * var(--gve-fs, 1));padding:1px 5px;
  cursor:pointer;}
.gve-seg button.on{background:#3a2f56;color:#e2d6f8;}
.gve-power{cursor:pointer;color:#4d5563;font-size:calc(11px * var(--gve-fs, 1));line-height:1;flex-shrink:0;
  user-select:none;}
.gve-power.on{color:#7ec87e;}
.gve-power:hover{color:#a8e6a8;}
.gve-slot.filled.off{opacity:.42;border-style:dashed;}
.gve-slot.filled.off .gve-power{opacity:1;color:#6b7484;}
.gve-slot.filled.off:hover{opacity:.7;}
.gve-segstack{display:flex;flex-direction:column;align-items:center;gap:2px;
  flex-shrink:0;}
.gve-segtag{font-size:calc(9px * var(--gve-fs, 1));}
.gve-trimok{border-color:#3e5240;color:#7ec87e;}
.gve-trimbtn{cursor:pointer;color:#e0a94c;opacity:.65;font-size:calc(15px * var(--gve-fs, 1));line-height:1;
  flex-shrink:0;user-select:none;}
.gve-trimbtn:hover{opacity:1;}
.gve-trimbtn.on{opacity:1;text-shadow:0 0 6px rgba(224,169,76,.55);}
.gve-trimlen{margin-left:2px;vertical-align:middle;font-family:ui-monospace,monospace;text-shadow:none;
  font-size:calc(9px * var(--gve-fs, 1));}
.gve-tmover{position:fixed;inset:0;background:rgba(8,10,14,.72);z-index:10050;
  display:flex;align-items:center;justify-content:center;}
.gve-tmmodal{width:min(640px,92vw);background:#191c22;border:1px solid #303642;
  border-radius:10px;box-shadow:0 24px 64px rgba(0,0,0,.55);display:flex;
  flex-direction:column;overflow:hidden;font-family:system-ui,sans-serif;}
.gve-tmhead{display:flex;flex-wrap:wrap;row-gap:6px;align-items:center;gap:8px;padding:8px 12px;
  border-bottom:1px solid #2a2f3a;background:#1b1f27;}
.gve-tmtitle{flex:1;min-width:0;font-size:calc(12px * var(--gve-fs, 1));color:#dde2ea;overflow:hidden;
  text-overflow:ellipsis;white-space:nowrap;}
.gve-tmnav{display:inline-flex;align-items:center;gap:4px;font-size:calc(11px * var(--gve-fs, 1));color:#c9cfda;
  white-space:nowrap;}
.gve-subjbar{display:flex;flex-direction:column;gap:6px;padding:6px 12px;border-bottom:1px solid #2a2f3a;
  font-size:calc(11px * var(--gve-fs, 1));color:#c9cfda;}
.gve-subjbar [hidden]{display:none;}
.gve-subjrow{display:flex;flex-wrap:wrap;align-items:center;gap:8px;}
.gve-subjrow:empty{display:none;}
.gve-subjword{flex:0 1 calc(200px * var(--gve-fs, 1));padding:3px 7px;}
.gve-subjtools{display:inline-flex;align-items:center;gap:8px;}
.gve-subjtools input[type=range]{width:calc(80px * var(--gve-fs, 1));accent-color:#4d6ea6;}
.gve-subjown{color:#e0b45a;}
.gve-subjstatus{min-width:0;color:#9fb4c8;line-height:1.35;}
/* overflow:hidden is the safety net for the rotate bug: a CSS transform does
   not change an element's layout box, so a quarter-turned preview painted
   outside the stage and across the toolbar above it — covering the very
   buttons you needed to turn it back. sizeMedia() computes a box that fits,
   and this clip guarantees a mis-measure can never reach the header again. */
.gve-edges{position:absolute;inset:0;z-index:30;display:flex;gap:4px;background:#000;padding:4px;box-sizing:border-box;}
.gve-edges[hidden]{display:none;}
.gve-edge{position:relative;flex:1 1 0;min-width:0;border:2px solid #3a3a3a;border-radius:4px;overflow:hidden;background:#000;display:flex;align-items:center;justify-content:center;}
.gve-edge.on{border-color:#D4537E;}
.gve-edge video{max-width:100%;max-height:100%;width:100%;height:100%;object-fit:contain;display:block;}
.gve-edgecap{position:absolute;left:6px;top:6px;background:rgba(0,0,0,.7);color:#F4C0D1;font:11px/1.2 sans-serif;padding:3px 6px;border-radius:3px;}
.gve-edge.on .gve-edgecap{color:#fff;background:#D4537E;}
.gve-tmstage{position:relative;background:#000;line-height:0;overflow:hidden;
  display:flex;align-items:center;justify-content:center;}
.gve-tmvideo{width:100%;max-height:min(calc(340px * var(--gve-tmw, 1)), 60vh);object-fit:contain;display:block;}
.gve-tmover .gve-tmmodal{max-height:96vh;overflow-y:auto;position:relative;}

/* Turned: sizeMedia() sets an explicit width, so the percentage rules that
   assume an upright box must stand down. */
.gve-tmvideo.turned{width:auto;max-height:none;}
.gve-tmcropwrap{position:absolute;inset:0;}

.gve-tmcrop{position:absolute;border:1.5px dashed #4cc3e0;cursor:move;
  background:
    linear-gradient(rgba(76,195,224,.25),rgba(76,195,224,.25)) 33.33% 0/1px 100% no-repeat,
    linear-gradient(rgba(76,195,224,.25),rgba(76,195,224,.25)) 66.66% 0/1px 100% no-repeat,
    linear-gradient(rgba(76,195,224,.25),rgba(76,195,224,.25)) 0 33.33%/100% 1px no-repeat,
    linear-gradient(rgba(76,195,224,.25),rgba(76,195,224,.25)) 0 66.66%/100% 1px no-repeat;
  box-shadow:0 0 0 4000px rgba(0,0,0,.45);}
.gve-tmcrop.locked{cursor:default;border-style:solid;
  border-color:rgba(76,195,224,.85);background:none;}
.gve-tmcrop.locked .gve-tmcorner{display:none;}
.gve-tmcorner{position:absolute;width:11px;height:11px;background:#4cc3e0;
  border-radius:2px;}
.gve-tmcorner.nw{left:-6px;top:-6px;cursor:nwse-resize;}
.gve-tmcorner.ne{right:-6px;top:-6px;cursor:nesw-resize;}
.gve-tmcorner.sw{left:-6px;bottom:-6px;cursor:nesw-resize;}
.gve-tmcorner.se{right:-6px;bottom:-6px;cursor:nwse-resize;}
.gve-tmcropbar{display:flex;align-items:center;gap:6px;}
.gve-tmcropinfo{font-size:calc(10px * var(--gve-fs, 1));color:#8a93a3;font-family:ui-monospace,monospace;
  white-space:nowrap;}
.gve-tmcropinfo.changed{color:#4cc3e0;}
.gve-tmlock{font-size:calc(11px * var(--gve-fs, 1));color:#b9cdef;border:1px solid #4d6ea6;border-radius:6px;
  padding:3px 8px;white-space:nowrap;}
.gve-tmaspect{background:#12151b;color:#c9cfda;border:1px solid #2e3440;
  border-radius:6px;padding:2px 5px;font-size:calc(11px * var(--gve-fs, 1));}
.gve-btn.on{background:#173642;border-color:#4cc3e0;color:#9fe3f5;}
.gve-tmtimeline{position:relative;padding:8px 14px 4px;}
.gve-tmclips{position:relative;height:36px;margin:-1px 0 10px;}
.gve-tmclip{position:absolute;height:23px;box-sizing:border-box;border:1.5px solid #D4537E;border-radius:5px;background:#43222f;box-shadow:0 0 0 2.5px #232323;color:#F4C0D1;font:10px/13px sans-serif;padding:0 4px;overflow:hidden;cursor:pointer;white-space:nowrap;}
.gve-tmclip.run{background:#D4537E;color:#fff;}
.gve-tmclip.here{border-color:#fff;}
.gve-tmwave{display:block;width:100%;height:46px;margin-bottom:2px;}
.gve-tmruler{position:relative;height:16px;}
.gve-tmzoomrow{display:flex;align-items:center;gap:5px;margin-bottom:6px;}
.gve-tmzoom{width:90px;}
.gve-tmmini{flex:1;position:relative;height:8px;margin-right:4px;background:#12151b;border-radius:3px;cursor:pointer;}
.gve-tmminisel{position:absolute;top:0;bottom:0;min-width:2px;background:#1f6f96;}
.gve-tmminiview{position:absolute;top:-2px;bottom:-2px;min-width:4px;box-sizing:border-box;border:1px solid #dde2ea;
  border-radius:3px;transform:translateX(-1px);}
.gve-tmminihead{position:absolute;top:-2px;bottom:-2px;width:2px;background:#ffb84d;transform:translateX(-50%);}
.gve-tmtick{position:absolute;transform:translateX(-50%);font-size:calc(9px * var(--gve-fs, 1));
  color:#6b7484;}
.gve-tmtick::before{content:"";position:absolute;left:50%;top:-3px;width:1px;
  height:3px;background:#3a4252;}
.gve-tmbar{position:relative;height:20px;background:#12151b;border-radius:5px;
  margin:2px 0 6px;cursor:pointer;}
.gve-tmsel{position:absolute;top:0;bottom:0;background:#1f6f96;border-radius:5px;}
.gve-tmhandle{position:absolute;top:-3px;bottom:-3px;width:9px;background:#4cc3e0;
  border-radius:3px;transform:translateX(-50%);cursor:ew-resize;z-index:2;}
.gve-tmhandle:hover{background:#7fd8ee;box-shadow:0 0 6px rgba(76,195,224,.7);}
.gve-tmplayhead{position:absolute;top:-5px;bottom:-5px;width:2px;
  background:#ffb84d;transform:translateX(-50%);pointer-events:none;z-index:4;
  box-shadow:0 0 0 1px rgba(0,0,0,.65), 0 0 7px rgba(255,184,77,.85);}
.gve-tmplayhead::before{content:"";position:absolute;left:50%;top:-4px;
  width:0;height:0;transform:translateX(-50%);
  border-left:4px solid transparent;border-right:4px solid transparent;
  border-top:5px solid #ffb84d;}
.gve-tmnow{display:flex;gap:5px;align-items:center;height:14px;
  font-size:calc(9px * var(--gve-fs, 1));color:#8a6a33;text-transform:uppercase;letter-spacing:.06em;}
.gve-tmplaytime{color:#ffb84d;font-family:ui-monospace,monospace;
  text-transform:none;letter-spacing:0;font-size:calc(10px * var(--gve-fs, 1));}
.gve-tmfoot{display:flex;align-items:center;gap:5px;padding:8px 12px 0;
  flex-wrap:wrap;}
.gve-tmfoot.act{padding:8px 12px 4px;border-top:1px solid #23272f;margin-top:8px;}
.gve-tmgap{width:8px;}
.gve-tmspace{flex:1;}
.gve-tmnum{width:52px;background:#12151b;color:#dde2ea;border:1px solid #2e3440;
  border-radius:6px;padding:3px 6px;font-size:calc(11px * var(--gve-fs, 1));text-align:right;
  font-family:ui-monospace,monospace;}
.gve-tmnum:focus{outline:none;border-color:#4cc3e0;}
.gve-tmdash{color:#5c6472;font-size:calc(11px * var(--gve-fs, 1));}
.gve-tmoutside{font-size:calc(10px * var(--gve-fs, 1));color:#f07070;white-space:nowrap;overflow:hidden;
  text-overflow:ellipsis;text-transform:none;letter-spacing:0;}
.gve-tmplayhead.out{background:#f07070;
  box-shadow:0 0 0 1px rgba(0,0,0,.65), 0 0 7px rgba(240,112,112,.85);}
.gve-tmplayhead.out::before{border-top-color:#f07070;}
.gve-tmnote{padding:2px 12px 6px;font-size:calc(10px * var(--gve-fs, 1));color:#8a93a3;line-height:1.4;}
.gve-tmnote.bad{color:#f07070;}
.gve-askover{position:absolute;inset:0;z-index:60;display:flex;align-items:center;justify-content:center;
  background:rgba(6,8,12,.55);}
.gve-ask{width:min(calc(420px * var(--gve-fs, 1)), 92vw);box-sizing:border-box;padding:16px 18px;background:#1b1f27;
  border:1px solid #3a4252;border-radius:8px;box-shadow:0 12px 40px rgba(0,0,0,.6);
  font-size:calc(13px * var(--gve-fs, 1));line-height:1.5;color:#dde2ea;}
.gve-fit{max-height:92%;overflow:auto;}
.gve-fithead{font-weight:700;margin-bottom:4px;}
.gve-fitrows{display:flex;flex-direction:column;gap:6px;margin-top:10px;}
.gve-fitrows .gve-lyrcap{margin-top:8px;}
.gve-fitrow{display:flex;align-items:center;justify-content:space-between;gap:10px;}
.gve-askbtns{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;margin-top:14px;}
.gve-tmnote:empty{display:none;}
.gve-tmkeys{padding:0 12px 10px;font-size:calc(10px * var(--gve-fs, 1));color:#5c6472;}
.gve-tmreadout{font-size:calc(11px * var(--gve-fs, 1));color:#8a93a3;font-family:ui-monospace,monospace;}
.gve-tmreadout.bad{color:#f07070;}
.gve-btn.primary{background:#1f4f7d;border-color:#3d7fbf;color:#dbeafe;}
.gve-trimrow{display:flex;align-items:center;flex-wrap:nowrap;gap:3px;
  padding:0 5px;height:100%;overflow:hidden;}
.gve-trimlbl{font-size:calc(9px * var(--gve-fs, 1));text-transform:uppercase;letter-spacing:.07em;
  color:#6b7484;}
.gve-triminput{width:38px;background:#12151b;color:#dde2ea;
  border:1px solid #2e3440;border-radius:5px;padding:2px 6px;font-size:calc(11px * var(--gve-fs, 1));}
.gve-triminput:focus{outline:none;border-color:#4a5568;}
.gve-trimdash{color:#6b7484;}
.gve-trimof{font-size:calc(10px * var(--gve-fs, 1));color:#6b7484;}
.gve-trimerr{flex-basis:100%;font-size:calc(10px * var(--gve-fs, 1));color:#f07070;}
.gve-trimerr:empty{display:none;}
.gve-drag{cursor:grab;color:#4d5563;font-size:calc(10px * var(--gve-fs, 1));user-select:none;flex-shrink:0;}

.gve-order{flex:0 0 auto;background:#1a2230;border:1px solid #2b3a52;border-radius:6px;
  padding:4px 7px;height:42px;box-sizing:border-box;overflow:hidden;}
.gve-order b{display:block;font-size:calc(9px * var(--gve-fs, 1));text-transform:uppercase;letter-spacing:.07em;
  color:#6f86b8;font-weight:500;margin-bottom:1px;}
.gve-order div{font-family:ui-monospace,monospace;font-size:calc(9px * var(--gve-fs, 1));color:#9db4dc;
  line-height:1.35;overflow:hidden;}

.gve-light{position:fixed;inset:0;z-index:10050;background:rgba(8,10,14,.75);
  display:flex;align-items:center;justify-content:center;}
.gve-lightbox{max-width:80vw;max-height:80vh;background:#1e222a;border:1px solid #3a4252;
  border-radius:10px;overflow:hidden;padding:8px;}
.gve-lightbox img,.gve-lightbox video{max-width:76vw;max-height:68vh;display:block;}
.gve-lightcap{display:flex;align-items:center;gap:8px;padding-top:6px;font-size:calc(11px * var(--gve-fs, 1));
  color:#8a93a3;}
.gve-helpbtn{margin-left:5px;width:13px;height:13px;line-height:1;padding:0;
  border-radius:50%;border:1px solid #3a4252;background:#20242d;color:#8a93a3;
  font-size:calc(9px * var(--gve-fs, 1));cursor:pointer;font-family:system-ui,sans-serif;}
.gve-helpbtn:hover{border-color:#6f86b8;color:#c9cfda;}
.gve-help{position:fixed;z-index:10055;width:370px;max-height:min(560px,88vh);
  background:#1e222a;border:1px solid #3a4252;border-radius:9px;overflow:hidden;
  display:flex;flex-direction:column;box-shadow:0 14px 36px rgba(0,0,0,.55);
  font-family:system-ui,sans-serif;}
.gve-helphead{display:flex;align-items:center;padding:7px 10px;background:#232833;
  border-bottom:1px solid #2a2f3a;font-size:calc(11px * var(--gve-fs, 1));text-transform:uppercase;
  letter-spacing:.07em;color:#8a93a3;}
.gve-helphead button{margin-left:auto;background:none;border:0;color:#6b7484;
  font-size:calc(13px * var(--gve-fs, 1));cursor:pointer;line-height:1;}
.gve-helphead button:hover{color:#fff;}
.gve-helpbody{overflow:auto;padding:9px 10px;}
.gve-helpbody p{margin:0;font-size:calc(11px * var(--gve-fs, 1));line-height:1.55;color:#aab2c0;}
.gve-helprow{display:flex;gap:8px;margin-bottom:9px;}
.gve-helpmode{flex:0 0 auto;font-family:ui-monospace,monospace;font-size:calc(10px * var(--gve-fs, 1));
  border-radius:9px;padding:1px 7px;height:16px;line-height:14px;
  border:1px solid #363d4a;background:#20242d;color:#8a93a3;}
.gve-helpmode.paired{border-color:#7d63b8;background:#3a2f56;color:#e2d6f8;}
.gve-helpmode.alone{border-color:#2c6f81;background:#1d3a44;color:#a5e2f0;}
.gve-helpsub{font-size:calc(10px * var(--gve-fs, 1));text-transform:uppercase;letter-spacing:.07em;
  color:#6b7484;margin:12px 0 6px;padding-top:8px;border-top:1px solid #2a2f3a;}
.gve-wirerow{display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-bottom:6px;}
.gve-wirerow code{font-family:ui-monospace,monospace;font-size:calc(10px * var(--gve-fs, 1));color:#9db4dc;
  background:#181c24;border-radius:4px;padding:1px 5px;}
.gve-arrow{color:#5c6472;font-size:calc(10px * var(--gve-fs, 1));}
.gve-tags{font-family:ui-monospace,monospace;font-size:calc(9px * var(--gve-fs, 1));color:#6b7484;
  flex-basis:100%;padding-left:2px;}
.gve-helpnote{margin-top:10px !important;padding-top:9px;
  border-top:1px solid #2a2f3a;color:#8a93a3 !important;}
.gve-toast{position:fixed;bottom:24px;left:50%;transform:translateX(-50%);z-index:10060;
  background:#2b3140;color:#fff;border:1px solid #4a5568;border-radius:8px;
  padding:8px 16px;font-size:calc(13px * var(--gve-fs, 1));font-family:system-ui,sans-serif;}
/* Owned preset popover — replaces the native <select>, which the frontend's
   per-draw widget management kept collapsing. Last in the sheet on purpose:
   later rules of equal specificity win (see the chip-CSS incident). */
.gve-presetwrap{position:relative;flex:1 1 0;min-width:0;display:flex;}
.gve-presetbtn{flex:1 1 0;min-width:0;text-align:left;background:#12151b;color:#c9cfda;
  border:1px solid #2e3440;border-radius:6px;padding:3px 22px 3px 7px;
  font-size:calc(11px * var(--gve-fs, 1));font-family:system-ui,sans-serif;cursor:pointer;
  position:relative;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.gve-presetbtn:after{content:"\\25be";position:absolute;right:7px;top:50%;
  transform:translateY(-50%);color:#6b7484;}
.gve-presetbtn:hover,.gve-presetbtn.on{border-color:#4a5568;}
.gve-presetbtn:focus{outline:none;border-color:#4a5568;}
.gve-presetmenu{display:none;position:absolute;left:0;right:0;top:100%;margin-top:4px;
  background:#161a21;border:1px solid #2e3440;border-radius:6px;z-index:40;
  overflow:hidden;box-shadow:0 12px 32px rgba(0,0,0,.5);}
.gve-presetmenu.on{display:block;}
.gve-presetitem{padding:4px 8px;font-size:calc(11px * var(--gve-fs, 1));color:#c9cfda;
  font-family:system-ui,sans-serif;cursor:pointer;overflow:hidden;
  text-overflow:ellipsis;white-space:nowrap;}
.gve-presetitem{display:flex;align-items:baseline;gap:6px;}
.gve-presetitemname{flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;}
.gve-presetitemn{flex:0 0 auto;color:#5c6472;
  font-size:calc(9px * var(--gve-fs, 1));}
.gve-presetitem:hover{background:#232a35;}
.gve-presetcatbtn{flex:0 0 auto;background:none;border:0;color:#4a5568;
  cursor:pointer;padding:0 2px;font-size:calc(10px * var(--gve-fs, 1));}
.gve-presetitem:hover .gve-presetcatbtn{color:#8a93a3;}
.gve-presetcatbtn:hover{color:#dde2ea;}
.gve-presetitem.editing{background:#1d2430;gap:5px;flex-wrap:nowrap;
  align-items:center;}
/* The name is flex:1 in a normal row; in edit mode it must yield so the
   controls stay on the line instead of wrapping out of the clipped menu. */
.gve-presetitem.editing .gve-presetitemname{flex:0 1 auto;max-width:38%;}
.gve-presetitem.editing .gve-presetcat{flex:0 1 150px;min-width:0;}
.gve-presetitem.editing .gve-presetcatnew{flex:1 1 90px;min-width:0;}
.gve-presetitem.editing .gve-btn{flex:0 0 auto;}
.gve-presethead{padding:5px 8px 2px;color:#6b7484;letter-spacing:.05em;
  text-transform:uppercase;font-size:calc(9px * var(--gve-fs, 1));
  font-family:system-ui,sans-serif;position:sticky;top:0;background:#161a21;}
.gve-presetlist{max-height:220px;overflow:auto;}
/* The picker's bar mirrors the prompt library's: search, category select,
   rename. Same job, same shape. */
.gve-presetbar{display:flex;gap:5px;align-items:center;padding:6px 7px;
  border-bottom:1px solid #2e3440;background:#12151b;}
.gve-presetfilter{flex:1 1 auto;min-width:0;box-sizing:border-box;
  background:#191c22;color:#dde2ea;border:1px solid #2e3440;border-radius:6px;
  padding:4px 7px;font-size:calc(11px * var(--gve-fs, 1));
  font-family:system-ui,sans-serif;}
.gve-presetfilter:focus{outline:none;border-color:#4a5568;}
.gve-presetcatfilter{flex:0 1 130px;min-width:0;background:#191c22;
  color:#c9cfda;border:1px solid #2e3440;border-radius:6px;padding:4px 5px;
  font-size:calc(11px * var(--gve-fs, 1));font-family:system-ui,sans-serif;}
.gve-presetcatfilter:focus{outline:none;border-color:#4a5568;}
.gve-presetcatedit{flex:0 0 auto;}
.gve-presetcatedit.on{border-color:#4a5568;color:#dde2ea;}
.gve-presetrenamerow{display:flex;gap:5px;align-items:center;}
.gve-presetrenamerow:not(:empty){padding:6px 7px;
  border-bottom:1px solid #2e3440;background:#151920;}
.gve-presetrenamerow .gve-presetcatnew{flex:1 1 auto;min-width:0;display:block;}
.gve-presetcat,.gve-presetcatnew{background:#12151b;color:#c9cfda;
  border:1px solid #2e3440;border-radius:6px;padding:3px 6px;flex:0 0 auto;
  max-width:150px;font-size:calc(11px * var(--gve-fs, 1));
  font-family:system-ui,sans-serif;}
.gve-presetcat:focus,.gve-presetcatnew:focus{outline:none;border-color:#4a5568;}
.gve-presetitem.on{color:#dde2ea;background:#1d2430;}
.gve-presetempty{padding:4px 8px;font-size:calc(10px * var(--gve-fs, 1));color:#6b7484;
  font-family:system-ui,sans-serif;}
`;

let cssDone = false;
function injectCSS() {
  if (cssDone) return;
  document.head.append(el("style", { textContent: CSS }));
  cssDone = true;
}


const fmt = (t, d = 1) => `${Math.floor(t / 60)}:${(t % 60).toFixed(d).padStart(d ? d + 3 : 2, "0")}`;

/** Popout editor for a clip's trim range and (for video) a crop rect.
 *  Writes item.trim {start,end} and item.crop {x,y,w,h} on Apply only. */
const SIZE_CAPS = [2048, 1920, 1600, 1280, 1024, 832];     // the size menu's long-edge presets

class TrimModal {
  /** @param opts.aspect - lock the crop to this width/height ratio and open
   *  straight into crop editing (used by the RefMod library to fit a photo
   *  to the first one in a stack). @param opts.aspectLabel - its name in the
   *  ratio menu. @param opts.noAdd - hide the buttons that add new items to
   *  a loader (capture frame, use audio), for callers that have no loader. */
  constructor(panel, item, opts = {}) {
    this.panel = panel;
    this.item = item;
    this.opts = opts;
    this.dur = item.duration || 0;
    this.start = item.trim?.start || 0;
    this.end = item.trim?.end ?? this.dur;
    this.view = [0, this.dur];          // the part of the clip the timeline shows
    this.crop = item.crop ? { ...item.crop } : null;
    this.mirror = !!item.mirror;
    this.rotate = ((parseInt(item.rotate, 10) || 0) % 360 + 360) % 360;
    // RefMods ignore the loader's size cap (Create's resolution decides size).
    this.resize = opts.refmod ? 0 : (parseInt(item.resize, 10) || 0);
    this.customSize = !!this.resize && !SIZE_CAPS.includes(this.resize);
    this.cropMode = false;
    this.aspect = "free";
    if (opts.aspect > 0) {
      this.aspect = String(opts.aspect);
      if (!this.crop) this.crop = coverRect(item.width, item.height, opts.aspect);
    }
    this.drag = null;
    this.canMask = item.kind === "video";
    injectCSS();
    this.build();
    document.body.append(this.overlay);
    // Overlays live on <body>, so they don't inherit the node's size; scale
    // them to match, or a 200% node still opens a 640px editor.
    this.modal = this.overlay.querySelector(".gve-tmmodal");
    applyEditorSize(this.modal, this.maskOn || this.depthOn);
    this.modal.addEventListener("mousedown", (e) => {
      if (!e.target.closest(".gve-scalewrap")) { this.sizeMenuEl?.classList.remove("on"); this.sizeBtnEl?.classList.remove("on"); }
    });
    // Capture phase: the editor sees keys before ComfyUI's shortcuts do. The
    // graph's undo tracker listens ahead of it; the modal's aria-modal is what
    // keeps Ctrl+Z here from also undoing the graph.
    window.addEventListener("keydown", this.onKey = (e) => this.key(e), true);
    if (!this.isStill && this.end - this.start < this.dur / 10) this.zoomToTrim();
    this.saved = this.editState();
    this.histStart();
  }

  /** Undo and Redo for the trim, crop, turn, mirror and size. A step is noted whenever something changed
   *  after a click, a drag or a key. */
  histStart() {
    this.hist = [this.editState()]; this.hpos = 0;
    const note = () => setTimeout(() => {
      if (!this.hist || this.maskOn) return;
      const s = this.editState();
      if (s === this.hist[this.hpos]) return;
      this.hist = this.hist.slice(0, this.hpos + 1); this.hist.push(s);
      if (this.hist.length > 80) this.hist.shift();
      this.hpos = this.hist.length - 1; this.syncHist();
    }, 0);
    for (const ev of ["pointerup", "keyup", "change", "click"]) this.modal.addEventListener(ev, note);
    window.addEventListener("mouseup", this.onHistUp = note);
    this.syncHist();
  }

  syncHist() {
    if (!this.undoBtn) return;
    const mask = this.maskOn && this.masker;
    this.undoBtn.disabled = mask ? !this.masker.undos.length : !(this.hpos > 0);
    this.redoBtn.disabled = mask ? !(this.masker.redos || []).length : !(this.hist && this.hpos < this.hist.length - 1);
  }

  histGo(d) {
    if (this.maskOn && this.masker) { if (d < 0) this.masker.undo(); else this.masker.redo(); this.syncHist(); return; }
    const at = this.hpos + d;
    if (!this.hist || at < 0 || at >= this.hist.length) return;
    this.hpos = at;
    const [start, end, crop, mirror, rotate, resize] = JSON.parse(this.hist[at]);
    if ((rotate % 180 !== 0) !== (this.rotate % 180 !== 0)) {       // a quarter turn swaps the frame
      const t = this.item.width; this.item.width = this.item.height; this.item.height = t;
    }
    Object.assign(this, { start, end, crop, mirror, rotate, resize });
    this.customSize = !!this.resize && !SIZE_CAPS.includes(this.resize);
    this.cropMode = !!this.crop && this.cropMode;
    this.syncSize(); this.syncCrop(); this.syncMirror(); this.syncRotate(); this.layoutTimeline();
    this.syncHist();
  }

  /** The edits Apply writes, to tell whether any are unsaved. */
  editState() {
    return JSON.stringify([+this.start.toFixed(2), +this.end.toFixed(2), this.crop, this.mirror, this.rotate, this.resize]);
  }

  /** The editor's own window and text size — the loader's Size control, for
   *  this editor: sliders and typeable numbers set pending values, and
   *  nothing moves until Apply (resizing while dragging pulls the slider out
   *  from under the cursor). Kept for every clip, apart from the node's scale. */
  sizeControl() {
    const prefs = loadEditorSize();
    const pending = { ...prefs };
    const limits = { window: [60, 260], text: [70, 220] };
    const inputs = {}, outs = {};
    const dirty = () => applyBtn.classList.toggle("primary",
      pending.window !== prefs.window || pending.text !== prefs.text);
    const clamp = (key, v) => Math.min(limits[key][1], Math.max(limits[key][0], Math.round(v / 5) * 5)) / 100;
    const slider = (key, label) => {
      const out = el("input", { type: "number", class: "gve-scaleval", min: String(limits[key][0]),
        max: String(limits[key][1]), step: "5", value: String(Math.round(pending[key] * 100)),
        onchange: (e) => { pending[key] = clamp(key, Number(e.target.value));
          e.target.value = input.value = String(Math.round(pending[key] * 100)); dirty(); },
        onkeydown: (e) => { if (e.key === "Enter") e.target.blur(); } });
      const input = el("input", { type: "range", class: "gve-scalerange", hidden: true, min: String(limits[key][0]),
        max: String(limits[key][1]), step: "5", value: String(Math.round(pending[key] * 100)),
        oninput: (e) => { pending[key] = clamp(key, Number(e.target.value));
          out.value = String(Math.round(pending[key] * 100)); dirty(); } });
      inputs[key] = input; outs[key] = out;
      return el("label", { class: "gve-scalerow" }, el("span", { class: "gve-scalelabel" }, label), input, out,
        el("span", { class: "gve-scalepct" }, "%"));
    };
    const commit = (v) => {
      Object.assign(prefs, v); Object.assign(pending, v);
      for (const key of ["window", "text"]) {
        inputs[key].value = outs[key].value = String(Math.round(v[key] * 100));
      }
      saveEditorSize(prefs);
      applyEditorSize(this.modal, this.maskOn || this.depthOn);
      applyBtn.classList.remove("primary");
    };
    const applyBtn = el("button", { class: "gve-btn gve-sm",
      onclick: (e) => { e.stopPropagation(); commit({ ...pending }); } }, "Apply");
    const menu = el("div", { class: "gve-scalemenu", onmousedown: (e) => e.stopPropagation() },
      slider("window", "Window size"),
      slider("text", "Text size"),
      el("div", { class: "gve-scalefoot" },
        el("span", {}, "Remembered for this editor"),
        el("button", { class: "gve-btn gve-sm",
          onclick: (e) => { e.stopPropagation(); commit({ ...EDITOR_SIZE_DEFAULT }); } }, "Reset"),
        applyBtn));
    const btn = el("button", { class: "gve-btn gve-sm", title: "Editor window and text size",
      onclick: (e) => { e.stopPropagation(); btn.classList.toggle("on", menu.classList.toggle("on")); } },
      "\u2921 Size");
    this.sizeMenuEl = menu; this.sizeBtnEl = btn;
    return el("span", { class: "gve-scalewrap" }, btn, menu);
  }

  /** Keyboard control. Typing in a field always wins; every other key stays
   *  in the editor, so the graph behind it never moves or edits. A focused
   *  checkbox, slider or button isn't typing: arrows still step frames. */
  key(e) {
    if (this.asking) { this.asking(e); return; }
    const typing = !!e.target?.closest?.("textarea, select, input:not([type=checkbox]):not([type=range]):not([type=button])");
    if (!typing) e.stopPropagation();
    if (!typing && this.opts.nav && [",", ".", "PageUp", "PageDown"].includes(e.key)) {
      e.preventDefault();
      this.step(e.key === "," || e.key === "PageUp" ? -1 : 1);
      return;
    }
    if (!typing && (e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z" && this.subjectLayer?.undo()) {
      e.preventDefault();
      return;
    }
    if (this.isStill) {
      if (e.key === "Escape" && !typing) this.tryClose();
      return;
    }
    if (!typing && this.maskOn && this.masker.key(e)) { e.preventDefault(); return; }
    if (e.key === "Escape") {
      if (!typing) this.tryClose();
      return;
    }
    if (typing) return;

    const frame = 1 / (this.item.fps || TRIM_FPS);
    const jump = e.shiftKey ? frame * 10 : frame;
    const at = this.media?.currentTime || 0;

    switch (e.key) {
      case "ArrowLeft":
        e.preventDefault(); this.seek(at - jump); break;
      case "ArrowRight":
        e.preventDefault(); this.seek(at + jump); break;
      case "Home":
        e.preventDefault(); this.seek(this.start); break;
      case "End":
        e.preventDefault(); this.seek(Math.max(this.start, this.end - frame));
        break;
      case " ":
        e.preventDefault(); this.playBtn.click(); break;
      case "[":
        e.preventDefault();
        this.start = Math.min(at, this.end - 0.1); this.layoutTimeline(); break;
      case "]":
        e.preventDefault();
        this.end = Math.max(at, this.start + 0.1); this.layoutTimeline(); break;
      case "a": case "A":
        if (!this.opts.noAdd && (this.item.kind === "audio" || this.item.has_audio)) {
          e.preventDefault(); this.useAudio();
        }
        break;
      case "=": case "+":
        e.preventDefault(); this.zoomStep(0.5); break;
      case "-":
        e.preventDefault(); this.zoomStep(2); break;
      case "m": case "M":
        e.preventDefault(); this.toggleMute(); break;
      case "c": case "C":
        if (!this.opts.noAdd && this.item.kind === "video") { e.preventDefault(); this.captureFrame(); }
        break;
      default: break;
    }
  }

  /** Close, unless that would lose unsaved edits: then ask first. */
  tryClose() {
    const what = [this.masker?.needsSave() || this.subjectLayer?.dirty() ? "mask" : "",
      this.depther?.needsSave() ? "depth adjustments" : "",
      this.editState() !== this.saved ? "trim or crop" : ""].filter(Boolean);
    if (!what.length) { this.close(); return; }
    if (!this.asking) this.askClose(what);
  }

  /** The unsaved-changes dialog: Apply and close, close without applying,
   *  or keep editing. The loader's mask and the depth adjustments have Apply these Changes,
   *  which writes the trim and crop too. */
  askClose(what) {
    const done = () => { box.remove(); this.asking = null; };
    const apply = async () => {
      done();
      if (this.depther?.needsSave()) this.depther.use();
      if (!this.masker?.needsSave()) { this.apply(); return; }
      if (this.masker.useBtn.disabled) { this.modalSay("There is nothing in the mask to apply yet. Close without applying, or draw a layer first.", true); return; }
      await this.masker.use();
      if (!this.masker.needsSave()) this.tryClose();
    };
    const applyBtn = el("button", { class: "gve-btn primary", onclick: apply }, "Apply");
    const card = el("div", { class: "gve-ask", role: "alertdialog", "aria-modal": "true" },
      el("div", {}, `The ${what.join(" and the ")} ${what.length > 1 || what[0].endsWith("s") ? "have" : "has"} been changed but not applied.`, el("br"), "Apply before closing?"),
      el("div", { class: "gve-askbtns" }, applyBtn,
        el("button", { class: "gve-btn", onclick: () => { done(); this.close(); } }, "Close without applying"),
        el("button", { class: "gve-btn", onclick: done }, "Keep editing")));
    card.style.setProperty("--gve-fs", getComputedStyle(this.modal).getPropertyValue("--gve-fs"));    // the editor's text size
    const box = el("div", { class: "gve-askover", onmousedown: (e) => { if (e.target === box) done(); } }, card);
    // keys stay in the dialog; Esc is Keep editing, Enter the focused button
    this.asking = (e) => { e.stopPropagation(); if (e.key === "Escape") { e.preventDefault(); done(); } };
    this.overlay.append(box);
    applyBtn.focus();
  }

  close() {
    if (this.canMask) keepSam(false);
    if (this.masker) this.masker.closed = true;
    this.depther?.close();
    this.maskLayer?.detach();
    this.subjectLayer?.detach();
    if (this.stopFit) this.stopFit();
    if (this.raf) cancelAnimationFrame(this.raf);
    window.removeEventListener("keydown", this.onKey, true);
    window.removeEventListener("mouseup", this.onHistUp);
    try { this.media?.pause?.(); } catch (e) {}
    this.overlay.remove();
    // let go of the video, so the browser frees what it had loaded and decoded of it
    this.edgesDrop();
    try { if (this.media) { this.media.removeAttribute("src"); this.media.load?.(); } } catch (e) {}
    this.peaks = null;
    // and of the mask pictures and drawing areas
    for (const k of ["tmp", "tmp2", "acc", "tmpHover", "decor"]) { const c = this.masker?.[k]; if (c?.getContext) c.width = c.height = 0; }
    dropMaskPictures();
    HOOKS.onClose?.();
  }

  /** Write the edits to the item. `keepOpen` stays in the editor (mask
   *  mode's Apply these Changes), following the item through the commit. */
  apply(keepOpen = false) {
    // Resolve to whichever object the panel currently holds: a sync can have
    // replaced it since the modal opened, and writing to the old one would
    // drop the edit on the floor without any error.
    const it = this.panel.live?.(this.item) || this.item;
    this.item = it;
    this.writeEdits(it);
    // The mask was made for one span: say so if the trim now reaches past it.
    const range = it.mask_range;
    const past = range && ((it.trim?.start || 0) < range.start - 0.05 ||
      (it.trim?.end ?? this.dur) > range.end + 0.05);
    if (past) this.panel.say(`${it.name}'s mask covers ${range.start.toFixed(1)}\u2013${range.end.toFixed(1)} s; ` +
      "the trim now goes past that, and frames outside it won't change. Mask it again to cover them.", true);
    this.saved = this.editState();
    if (!keepOpen) this.tryClose();          // unsaved mask layers still hold it open
    this.panel.commit();
    this.item = this.panel.live?.(it) || it;
  }

  /** A copy of the video's settings with the trim, crop, turn, mirror and size as they are set here now. */
  edited() { const it = clone(this.item); this.writeEdits(it); return it; }

  writeEdits(it) {
    const eps = 0.05;
    if (this.isStill) {
      delete it.trim;
    } else if (this.start <= eps && this.end >= this.dur - eps) {
      delete it.trim;
    } else {
      it.trim = { start: +this.start.toFixed(2),
        end: this.end >= this.dur - eps ? null : +this.end.toFixed(2) };
    }
    const visual = it.kind === "video" || it.kind === "picture";
    if (this.crop && visual) it.crop = { ...this.crop };
    else delete it.crop;
    if (this.mirror && visual) it.mirror = true;
    else delete it.mirror;
    if (this.rotate && visual) it.rotate = this.rotate;
    else delete it.rotate;
    if (this.resize && visual) it.resize = this.resize;
    else delete it.resize;
  }

  /* ---- media preview ---------------------------------------------- */

  get isStill() { return this.item.kind === "picture"; }

  buildMedia() {
    const url = viewURL(this.item.file);
    if (this.isStill) {
      this.media = el("img", { class: "gve-tmvideo", src: url,
        onload: () => this.sizeMedia() });   // naturalWidth is 0 until decoded
      this.media.addEventListener("load", () => {
        if (!this.item.width) {
          this.item.width = this.media.naturalWidth;
          this.item.height = this.media.naturalHeight;
        }
        this.syncCrop();
      });
      return;
    }
    if (this.item.kind === "video") {
      this.media = el("video", { class: "gve-tmvideo", src: url,
        muted: false, volume: 0.9,
        playsInline: true, loop: false, preload: "auto" });
    } else {
      this.media = el("audio", { src: url, preload: "auto" });
    }
    // keep playback inside the selected range
    this.media.addEventListener("loadedmetadata", () => {
      this.updatePlayhead();
      this.sizeMedia();               // videoWidth is 0 until metadata lands
    });
    this.media.addEventListener("seeked", () => this.updatePlayhead());
    this.media.addEventListener("timeupdate", () => {
      if (this.media.currentTime >= this.end - 0.02) {
        this.media.currentTime = this.start;
      }
      this.updatePlayhead();
    });
    this.muteBtn = el("button", { class: "gve-btn gve-sm",
      title: "Mute the preview (M)",
      onclick: () => this.toggleMute() }, "\u{1F50A}");
    this.playBtn = el("button", { class: "gve-btn gve-sm",
      onclick: () => {
        if (this.media.paused) {
          if (this.media.currentTime < this.start ||
              this.media.currentTime >= this.end - 0.02)
            this.media.currentTime = this.start;
          this.media.play();
          this.playBtn.textContent = "\u25a0";
          this.startTicking();
        } else { this.media.pause(); this.playBtn.textContent = "\u25b6"; }
      } }, "\u25b6");
  }

  toggleMute() {
    if (!this.media) return;
    this.media.muted = !this.media.muted;
    this.muteBtn.textContent = this.media.muted ? "\u{1F507}" : "\u{1F50A}";
    this.muteBtn.classList.toggle("on", this.media.muted);
  }

  seek(t, pause = true) {
    if (this.isStill || !this.media) return;
    if (pause && !this.media.paused) {
      this.media.pause(); this.playBtn.textContent = "\u25b6";
    }
    try { this.media.currentTime = Math.min(Math.max(t, 0), this.dur); }
    catch (e) {}
    this.follow(Math.min(Math.max(t, 0), this.dur));
    this.updatePlayhead();
  }

  /* ---- audio waveform --------------------------------------------- */

  /** Decode once to peaks, 100 a second, so the waveform can be drawn for
   *  whatever part of the clip the timeline shows. */
  async drawWave() {
    try {
      const resp = await fetch(viewURL(this.item.file));
      const buf = await resp.arrayBuffer();
      const ctx2 = new (window.AudioContext || window.webkitAudioContext)();
      const audio = await ctx2.decodeAudioData(buf);
      const data = audio.getChannelData(0), per = Math.max(1, Math.round(audio.sampleRate / 100));
      const peaks = new Float32Array(Math.ceil(data.length / per));
      for (let i = 0; i < peaks.length; i++) {
        for (let j = i * per; j < Math.min(data.length, (i + 1) * per); j += 16)
          peaks[i] = Math.max(peaks[i], Math.abs(data[j]));
      }
      ctx2.close();
      this.peaks = peaks;
      this.paintWave();
    } catch (e) { /* waveform is decoration; the ruler still works */ }
  }

  paintWave() {
    if (!this.peaks) return;
    const g = this.wave.getContext("2d"), [t0, t1] = this.view;
    const W = this.wave.width, H = this.wave.height, N = 240;
    g.clearRect(0, 0, W, H);
    g.fillStyle = "#7d63b8";
    for (let i = 0; i < N; i++) {
      const a = Math.floor((t0 + (t1 - t0) * i / N) * 100), b = Math.floor((t0 + (t1 - t0) * (i + 1) / N) * 100);
      let peak = 0;
      for (let j = a; j < Math.max(a + 1, b) && j < this.peaks.length; j++) peak = Math.max(peak, this.peaks[j]);
      const h = Math.max(1, peak * H * 0.92);
      g.fillRect(i * (W / N), (H - h) / 2, W / N - 1, h);
    }
  }

  /* ---- timeline ---------------------------------------------------- */

  buildTimeline() {
    this.ruler = el("div", { class: "gve-tmruler" });
    // While zoomed: the whole clip, the kept range and the part shown
    this.mini = el("div", { class: "gve-tmmini",
      title: "The whole video. When zoomed in, drag here to move along it.",
      onmousedown: (e) => this.miniDown(e) },
      this.miniSel = el("div", { class: "gve-tmminisel" }),
      this.miniView = el("div", { class: "gve-tmminiview" }),
      this.miniHead = el("div", { class: "gve-tmminihead" }));
    this.zoomOut = el("button", { class: "gve-btn gve-sm", title: "Zoom out  ( - )",
      onclick: () => this.zoomStep(2) }, "\u2212");
    this.zoomRange = el("input", { type: "range", class: "gve-tmzoom", hidden: true, min: 0, max: 100, step: 1, value: 0,
      title: "Timeline zoom.",
      oninput: (e) => this.zoomStep(this.dur * Math.min(1, 1 / this.dur) ** (e.target.value / 100) /
        (this.view[1] - this.view[0])) });
    this.zoomIn = el("button", { class: "gve-btn gve-sm", title: "Zoom in  ( = )",
      onclick: () => this.zoomStep(0.5) }, "+");
    this.selEl = el("div", { class: "gve-tmsel" });
    this.hStart = el("div", { class: "gve-tmhandle s",
      title: "Drag to move where the kept part starts.",
      onmousedown: (e) => this.handleDown(e, "s") });
    this.hEnd = el("div", { class: "gve-tmhandle e",
      title: "Drag to move where the kept part ends.",
      onmousedown: (e) => this.handleDown(e, "e") });
    this.playhead = el("div", { class: "gve-tmplayhead" });
    this.playTime = el("span", { class: "gve-tmplaytime" });
    this.fromStart = el("span", { class: "gve-tmplaytime",
      title: "How far the playhead is from the start of the kept part, in seconds." });
    this.outside = el("span", { class: "gve-tmoutside" });
    this.note = el("div", { class: "gve-tmnote" });
    this.bar = el("div", { class: "gve-tmbar",
      onmousedown: (e) => this.barDown(e) },
      this.selEl, this.hStart, this.hEnd, this.playhead);
    if (this.item.kind === "audio") {
      this.wave = el("canvas", { class: "gve-tmwave", width: 560, height: 46 });
      this.drawWave();
    }
    const num = (label, get, set) => {
      const input = el("input", { class: "gve-tmnum", type: "text",
        inputmode: "decimal", title: `${label} time in seconds` });
      input.addEventListener("focus", () => { this.typing = input; input.select(); });
      input.addEventListener("blur", () => {
        if (this.typing === input) this.typing = null;
        this.layoutTimeline();               // snap display back to the value
      });
      const commit = () => {
        const v = parseFloat(input.value.replace(",", "."));
        if (Number.isNaN(v)) { this.layoutTimeline(); return; }
        set(Math.min(Math.max(v, 0), this.dur));
        this.seek(get());
        this.layoutTimeline();
      };
      input.addEventListener("change", commit);
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { commit(); input.blur(); }
        if (e.key === "Escape") { this.layoutTimeline(); input.blur();
          e.stopPropagation(); }           // don't close the modal on field-escape
      });
      return input;
    };
    this.numStart = num("Start", () => this.start,
      (v) => { this.start = Math.min(v, this.end - 0.1); });
    this.numEnd = num("End", () => this.end,
      (v) => { this.end = Math.max(v, this.start + 0.1); });
    this.readout = el("span", { class: "gve-tmreadout" });
    this.setView(0, this.dur);          // ruler, layout and zoom controls
    return el("div", { class: "gve-tmtimeline", onwheel: (e) => this.wheel(e) },
      el("div", { class: "gve-tmzoomrow" }, (this.viewBar = el("span", { style: "margin-right:auto;padding-right:10px;" })), this.mini, this.zoomOut, this.zoomRange, this.zoomIn,
        el("button", { class: "gve-btn gve-sm", title: "Zoom to the kept range", onclick: () => this.zoomToTrim() },
          "\u2922 Kept range")),
      this.wave || null, this.ruler, this.bar,
      (this.clipLane = el("div", { class: "gve-tmclips", title: "The clips this video is split into. Click one to jump to its start." })),
      el("div", { class: "gve-tmnow" },
        this.outside,
        el("span", { class: "gve-tmspace" }),
        el("span", {}, "playhead"), this.playTime,
        el("span", { class: "gve-tmgap" }),
        el("span", {}, "from start"), this.fromStart));
  }

  /** Time under the pointer, clamped to the part of the clip shown. */
  timeAt(e) {
    const r = this.bar.getBoundingClientRect(), [t0, t1] = this.view;
    return t0 + Math.min(Math.max((e.clientX - r.left) / r.width, 0), 1) * (t1 - t0);
  }

  /** Where time t sits on the timeline, in % of the part shown. */
  pct(t) {
    const [t0, t1] = this.view;
    return t1 > t0 ? (t - t0) / (t1 - t0) * 100 : 0;
  }

  zoomed() { return this.view[1] - this.view[0] < this.dur - 1e-6; }

  /** Show t0..t1 of the clip: at least a second, at most all of it. */
  setView(t0, t1) {
    const w = Math.min(this.dur, Math.max(1, t1 - t0)), a = Math.min(Math.max(0, t0), this.dur - w);
    this.view = [a, a + w];
    const minW = Math.min(1, this.dur);
    this.zoomRange.value = String(this.dur > minW ? Math.round(100 * Math.log(w / this.dur) / Math.log(minW / this.dur)) : 0);
    this.zoomOut.disabled = !this.zoomed();
    this.zoomIn.disabled = w <= minW + 1e-6;
    this.drawRuler();
    this.paintWave();
    this.layoutTimeline();
    this.updatePlayhead();
    this.masker?.renderLane();
  }

  /** Zoom by `k` around the playhead, or the middle when it's out of view. */
  zoomStep(k) {
    const [t0, t1] = this.view, t = this.media?.currentTime || 0;
    this.zoomAt(t >= t0 && t <= t1 ? t : (t0 + t1) / 2, k);
  }

  /** Zoom by `k` (under 1 zooms in), keeping time t where it is. */
  zoomAt(t, k) {
    const [t0, t1] = this.view, f = (t - t0) / (t1 - t0), w = (t1 - t0) * k;
    this.setView(t - f * w, t - f * w + w);
  }

  /** The kept range, with a margin either side. */
  zoomToTrim() {
    const pad = Math.max(0.5, (this.end - this.start) * 0.15);
    this.setView(this.start - pad, this.end + pad);
  }

  /** Bring t back into view when a jump or playback leaves the part shown. */
  follow(t) {
    const [t0, t1] = this.view, w = t1 - t0;
    if (t < t0 || t > t1) this.setView(t - w / 2, t + w / 2);
  }

  /** Scroll zooms around the pointer; Shift+scroll or a sideways scroll pans. */
  wheel(e) {
    if (!this.dur) return;
    e.preventDefault();
    const [t0, t1] = this.view;
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      const dt = (e.deltaX + (e.shiftKey ? e.deltaY : 0)) / this.bar.getBoundingClientRect().width * (t1 - t0);
      this.setView(t0 + dt, t1 + dt);
    } else this.zoomAt(this.timeAt(e), Math.exp(e.deltaY * 0.002));
  }

  /** Dragging on the whole-clip strip centres the zoomed view there. */
  miniDown(e) {
    e.preventDefault();
    const go = (ev) => {
      const r = this.mini.getBoundingClientRect(), w = this.view[1] - this.view[0];
      const t = Math.min(Math.max((ev.clientX - r.left) / r.width, 0), 1) * this.dur;
      this.setView(t - w / 2, t + w / 2);
    };
    const up = () => { window.removeEventListener("mousemove", go); window.removeEventListener("mouseup", up); };
    go(e);
    window.addEventListener("mousemove", go);
    window.addEventListener("mouseup", up);
  }

  /** Ruler ticks at a round step for the part of the clip shown. */
  drawRuler() {
    const [t0, t1] = this.view;
    const step = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600]
      .find((st) => (t1 - t0) / st <= 8) || 7200;
    const digits = step >= 1 ? 0 : step === 0.25 ? 2 : 1;
    const ticks = [];
    for (let i = Math.ceil(t0 / step - 1e-9); i * step <= t1 + 1e-9; i++) {
      ticks.push(el("span", { class: "gve-tmtick", style: { left: `${this.pct(i * step)}%` } }, fmt(i * step, digits)));
    }
    this.ruler.replaceChildren(...ticks);
  }

  /** The whole-clip strip, shown while zoomed. */
  syncMini() {
    this.mini.style.visibility = this.zoomed() ? "" : "hidden";
    if (!this.zoomed()) return;
    const p = (t) => `${t / this.dur * 100}%`;
    Object.assign(this.miniSel.style, { left: p(this.start), width: p(this.end - this.start) });
    Object.assign(this.miniView.style, { left: p(this.view[0]), width: p(this.view[1] - this.view[0]) });
    this.miniHead.style.left = p(this.media?.currentTime || 0);
  }

  /** Clicking the bar scrubs the playhead only — the range is left alone.
   *  Handles have their own listener, so the two can't be confused. */
  barDown(e) {
    e.preventDefault();
    this.drag = "playhead";
    this.seek(this.timeAt(e));
    this.dragListen();
  }

  handleDown(e, which) {
    e.preventDefault();
    e.stopPropagation();               // don't also scrub
    this.drag = which;
    this.edgesOpen(which);
    this.dragListen();
  }

  /* ---- the two-up trim view: while an end of the kept part is dragged, the picture shows the kept part's
   *      first frame and last frame side by side, like a trim monitor ---- */

  edgesOpen(which) {
    const m = this.media, stage = m?.closest?.(".gve-tmstage");
    if (!stage || m.tagName !== "VIDEO" || !(m.currentSrc || m.src)) return;
    clearTimeout(this.edgesTimer);
    if (!this.edges) {
      const cell = (name) => {
        const v = el("video", { muted: true, playsInline: true, preload: "auto" });
        v.src = m.currentSrc || m.src;
        const cap = el("span", { class: "gve-edgecap" });
        const box = el("div", { class: "gve-edge" }, v, cap);
        const c = { v, cap, box, name, want: null };
        v.addEventListener("seeked", () => { if (c.want !== null) { const t = c.want; c.want = null; v.currentTime = t; } });
        v.addEventListener("loadedmetadata", () => { if (c.want !== null) { const t = c.want; c.want = null; v.currentTime = t; } });
        return c;
      };
      const a = cell("first frame"), b = cell("last frame");
      this.edges = { a, b, el: el("div", { class: "gve-edges" }, a.box, b.box) };
      stage.append(this.edges.el);
    }
    this.edges.el.hidden = false;
    for (const c of [this.edges.a, this.edges.b]) {                       // mirrored or turned like the picture
      const quarter = Math.abs(this.rotate || 0) % 180 === 90, w = c.box.clientWidth || 1, h = c.box.clientHeight || 1;
      c.v.style.transform = `${this.mirror ? "scaleX(-1) " : ""}rotate(${this.rotate || 0}deg)${quarter ? ` scale(${Math.min(w / h, h / w).toFixed(4)})` : ""}`;
    }
    this.edges.a.box.classList.toggle("on", which === "s");
    this.edges.b.box.classList.toggle("on", which === "e");
    this.edgesShow();
  }

  /** Put both pictures on the kept part's current ends. A seek already under way is followed by the newest time. */
  edgesShow() {
    const E = this.edges; if (!E || E.el.hidden) return;
    const frame = 1 / (this.item.fps || TRIM_FPS), last = Math.max(this.start, this.end - frame);
    for (const [c, t] of [[E.a, this.start], [E.b, last]]) {
      c.cap.textContent = `${c.name} \u00b7 ${t.toFixed(2)} s`;
      if (c.shown !== undefined && Math.abs(c.shown - t) < 1e-4) continue;
      c.shown = t;
      if (c.v.readyState < 1 || c.v.seeking) c.want = t; else c.v.currentTime = t;
    }
  }

  edgesClose() {
    const E = this.edges; if (!E) return;
    E.el.hidden = true;
    clearTimeout(this.edgesTimer);
    this.edgesTimer = setTimeout(() => this.edgesDrop(), 20000);          // kept ready for the next drag, then let go
  }

  edgesDrop() {
    const E = this.edges; if (!E) return;
    clearTimeout(this.edgesTimer);
    for (const c of [E.a, E.b]) { try { c.v.removeAttribute("src"); c.v.load(); } catch { /* gone already */ } }
    E.el.remove();
    this.edges = null;
  }

  dragListen() {
    const move = (ev) => this.barMove(ev);
    const up = () => {
      this.edgesClose();
      this.drag = null;
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }

  barMove(e) {
    if (!this.drag) return;
    const t = this.timeAt(e);
    if (this.drag === "playhead") { this.seek(t); return; }
    if (this.drag === "s") this.start = Math.min(t, this.end - 0.1);
    else this.end = Math.max(t, this.start + 0.1);
    this.seek(t);                      // preview follows the handle being moved
    this.edgesShow();
    this.layoutTimeline();
  }

  layoutTimeline() {
    if (this.isStill) return;
    const a = Math.min(Math.max(this.pct(this.start), 0), 100), b = Math.min(Math.max(this.pct(this.end), 0), 100);
    this.selEl.style.left = `${a}%`;
    this.selEl.style.width = `${b - a}%`;
    for (const [handle, t] of [[this.hStart, this.start], [this.hEnd, this.end]]) {
      handle.style.left = `${this.pct(t)}%`;
      handle.hidden = this.pct(t) < 0 || this.pct(t) > 100;     // zoomed away from it
    }
    this.syncMini();
    const span = this.end - this.start;
    if (this.numStart && this.typing !== this.numStart)
      this.numStart.value = this.start.toFixed(2);
    if (this.numEnd && this.typing !== this.numEnd)
      this.numEnd.value = this.end.toFixed(2);
    this.readout.textContent = `${span.toFixed(1)}s kept`;
    this.checkOutside();
    this.paintClips();
    const bad = span < CLIP.min;
    this.readout.classList.toggle("bad", bad);
    this.readout.title = bad
      ? `Kept span is under ${CLIP.min}s. MiniMax H3 was trained on ` +
        `${CLIP.min}\u2013${CLIP.max}s reference clips; shorter ones tend to be ` +
        "weakly followed or ignored. Widen the range, or pad short files " +
        "(like sound effects) with silence before loading." : "";
  }

  /** The clips under the timeline: numbered boxes on two rows, like the node's own timeline. The clip under the
   *  playhead has a white edge; on the Mask tab the clips the next Auto Mask run covers are filled in. */
  paintClips() {
    const lane = this.clipLane; if (!lane) return;
    const spans = HOOKS.clipSpans?.(this.start, this.end) || [];
    const key = JSON.stringify([spans, this.view]);
    if (key !== this.clipKey) {
      this.clipKey = key;
      lane.replaceChildren(...spans.map(([a, b], i) => {
        const l = this.pct(a), r = this.pct(b);
        if (r < 0 || l > 100) return null;
        const box = el("div", { class: "gve-tmclip", onclick: () => this.seek(a) }, String(i + 1));
        box.dataset.i = i;
        Object.assign(box.style, { left: `${Math.max(l, 0)}%`, width: `calc(${Math.min(r, 100) - Math.max(l, 0)}% - 2px)`, top: `${(i % 2) * 12}px`, zIndex: String(i + 1) });
        return box;
      }).filter(Boolean));
      lane.hidden = spans.length < 1;
      this.depther?.badges();
    }
    const t = this.media?.currentTime || 0;
    let here = -1;
    for (let i = 0; i < spans.length; i++) if (t >= spans[i][0] - 1e-6 && t < spans[i][1]) here = i;
    const layer = this.maskOn ? this.masker?.selected?.() : null;
    const run = layer?.kind === "auto" && !layer.alpha ? (this.masker.runClips(layer).idx || spans.map((_, i) => i)) : [];
    const sig = here + "|" + run.join(",");
    if (sig === this.clipSig && key === this.clipKeyDone) return;
    this.clipSig = sig; this.clipKeyDone = key;
    for (const box of lane.children) { const i = +box.dataset.i; box.classList.toggle("here", i === here); box.classList.toggle("run", run.includes(i)); }
  }

  updatePlayhead() {
    this.paintClips();
    if (this.isStill || !this.playhead || !this.dur) return;
    const t = this.media?.currentTime || 0, x = this.pct(t);
    // Clamp a little inside the bar: at exactly 0% or 100% the centred
    // marker is half outside and reads as missing.
    this.playhead.style.left = `${Math.min(Math.max(x, 0.4), 99.6)}%`;
    this.playhead.hidden = x < 0 || x > 100;
    this.playTime.textContent = fmt(t);
    this.checkOutside(t);
    this.syncMini();
  }

  /** The previewed frame against the kept range: how far past its start,
   *  and a warning when it falls outside what will be sent. */
  checkOutside(t) {
    if (this.isStill || !this.outside) return;
    const at = t === undefined ? (this.media?.currentTime || 0) : t;
    const d = at - this.start;
    this.fromStart.textContent = `${(Math.abs(d) < 0.005 ? 0 : d).toFixed(2)} s`;
    const out = at < this.start - 0.001 || at > this.end + 0.001;
    this.outside.textContent = out
      ? `\u26a0 Frame at ${fmt(at)} is outside the kept range`
      : "";
    this.playhead.classList.toggle("out", out);
  }

  /** Keep the marker moving during playback; timeupdate alone is too coarse. */
  tick() {
    if (this.media && !this.media.paused) this.follow(this.media.currentTime);
    this.updatePlayhead();
    if (this.media && !this.media.paused && !this.media.ended) {
      this.raf = requestAnimationFrame(() => this.tick());
    } else this.raf = null;
  }

  startTicking() {
    if (!this.raf) this.tick();
  }

  /* ---- crop -------------------------------------------------------- */

  buildCrop() {
    if (this.item.kind !== "video" && !this.isStill) return null;
    this.cropRect = el("div", { class: "gve-tmcrop",
      onmousedown: (e) => this.cropDown(e, "move") },
      ...["nw", "ne", "sw", "se"].map((c) =>
        el("div", { class: `gve-tmcorner ${c}`,
          onmousedown: (e) => { e.stopPropagation(); this.cropDown(e, c); } })));
    this.cropBox = el("div", { class: "gve-cropbox" }, this.cropRect);
    this.cropWrap = el("div", { class: "gve-tmcropwrap" }, this.cropBox);
    requestAnimationFrame(() => {
      this.stopFit = fitToMedia(this.media, this.cropBox,
                                this.item.width, this.item.height,
                                this.stageEl);
    });
    this.cropInfo = el("span", { class: "gve-tmcropinfo" });
    this.rotBtn = el("button", { class: "gve-btn gve-sm",
      title: "Rotate 90\u00b0 clockwise (shift-click for anticlockwise)",
      onclick: (e) => {
        this.rotate = (this.rotate + (e.shiftKey ? 270 : 90)) % 360;
        // A quarter turn swaps the frame, so a crop rect drawn on the old
        // orientation would point at the wrong region — turn it with the
        // picture rather than leaving it stale.
        if (this.crop) {
          const c = this.crop;
          this.crop = e.shiftKey
            ? { x: c.y, y: 1 - c.x - c.w, w: c.h, h: c.w }
            : { x: 1 - c.y - c.h, y: c.x, w: c.h, h: c.w };
        }
        const t = this.item.width; this.item.width = this.item.height;
        this.item.height = t;
        // A locked shape can't be turned with the picture: re-fit it.
        if (this.opts.aspect > 0)
          this.crop = coverRect(this.item.width, this.item.height, this.opts.aspect);
        this.syncRotate();
        this.syncCrop();
      } }, "\u21bb");
    this.mirrorBtn = el("button", { class: "gve-btn gve-sm",
      title: "Mirror the video left to right.",
      onclick: () => {
        this.mirror = !this.mirror;
        this.syncMirror();
      } }, "\u21c4 Mirror");
    this.cropBtn = el("button", { class: "gve-btn gve-sm",
      title: "Crop the frame",
      onclick: () => {
        this.cropMode = !this.cropMode;
        if (this.cropMode && !this.crop)
          this.crop = { x: 0.125, y: 0.125, w: 0.75, h: 0.75 };
        if (!this.cropMode && this.crop &&
            this.crop.w > 0.995 && this.crop.h > 0.995) this.crop = null;
        if (!this.cropMode) this.seek(this.media?.currentTime || 0, false);
        this.syncCrop();
      } }, "\u25a3 Crop");
    this.aspectEl = el("select", { class: "gve-tmaspect",
      onchange: (e) => { this.aspect = e.target.value; this.forceAspect(); } },
      [...(this.opts?.aspect > 0 ? [[String(this.opts.aspect), this.opts.aspectLabel || "locked"]] : []),
       ["free", "freeform"], ["1", "1:1"],
       [String(16 / 9), "16:9"], [String(9 / 16), "9:16"],
       [String(4 / 3), "4:3"], [String(3 / 4), "3:4"],
       [String(3 / 2), "3:2"], [String(2 / 3), "2:3"],
       [String(21 / 9), "21:9"], [String(9 / 21), "9:21"],
      ].map(([v, l]) => el("option", { value: v }, l)));
    this.aspectEl.value = this.aspect;
    // Pictures get a size cap: a 4K reference is decoded and rescaled on
    // every run, and the model downsizes it to the generation area anyway.
    // Not for RefMods: Create's resolution setting decides their size.
    this.sizeEl = (!this.opts.refmod && (this.isStill || this.item.kind === "video"))
      ? el("select", { class: "gve-tmaspect",
          title: "Limit the clips' longest side to this many pixels. Smaller clips encode faster and need less memory. The video is never made bigger. custom… lets you type a number.",
          onchange: (e) => {
            this.customSize = e.target.value === "custom";
            if (!this.customSize) this.resize = parseInt(e.target.value, 10) || 0;
            else if (!this.resize) {          // start the box at what's sent now
              const f = sentFrame(this.item, this.crop, 0);
              this.resize = Math.round(Math.max(f.W, f.H)) || 1024;
            }
            this.syncSize(); this.syncCrop();
          } },
          [[0, "size: full"], ...SIZE_CAPS.map((v) => [v, `max ${v}px`]), ["custom", "custom\u2026"]]
            .map(([v, label]) => el("option", { value: String(v) }, label)))
      : null;
    this.sizeNum = this.sizeEl ? el("input", { type: "text", inputmode: "numeric", class: "gve-tmnum",
      style: { width: "calc(4ch + 18px)" },          // four digits at any text size
      title: "The longest side in pixels. The shape of the picture is kept, and the video is never made bigger.",
      onchange: (e) => {
        const v = Math.round(+e.target.value);
        if (v >= 64) this.resize = Math.min(8192, v);      // a cleared or tiny box keeps the last size
        this.syncSize(); this.syncCrop();
      },
      onkeydown: (e) => { if (e.key === "Enter") e.target.blur(); } }) : null;
    this.sizeCustom = this.sizeNum ? el("label", { class: "gve-mklbl" }, this.sizeNum, "px") : null;
    this.syncSize();
    // Only for stills: writing a resized copy of a video would mean
    // re-encoding it, which is a different job entirely.
    this.bakeBtn = (this.isStill && !this.opts.refmod)
      ? el("button", { class: "gve-btn gve-sm",
          title: "Write a resized copy into ComfyUI's input folder and use " +
                 "that instead. Your original file is left alone.",
          onclick: () => this.bake() }, "\u2b07 Write copy")
      : null;
    const locked = this.opts.aspect > 0;
    this.lockEl = locked
      ? el("span", { class: "gve-tmlock",
          title: "Every photo in the RefMod takes this shape, so the box can " +
                 "be moved and resized but not reshaped." },
          `\u{1F512} Shape locked to the ${this.opts.aspectLabel || "first photo"}`)
      : null;
    return el("span", { class: "gve-tmcropbar" },
      this.rotBtn, this.mirrorBtn,
      locked ? this.lockEl : this.cropBtn, locked ? null : this.aspectEl,
      this.sizeEl, this.sizeCustom, this.bakeBtn, this.cropInfo);
  }

  /** The size menu on a preset, or on custom… with its long edge beside it. */
  syncSize() {
    if (!this.sizeEl) return;
    this.sizeEl.value = this.customSize ? "custom" : String(this.resize);
    this.sizeCustom.style.display = this.customSize ? "" : "none";
    this.sizeNum.value = this.resize;
  }

  /** Mirror only the picture: the crop overlay stays in screen space, so a
   *  rect drawn here means the same region the backend will cut. */
  /** Write the current size/crop/rotation out as a new file and point the
   *  item at it. The edits then live in the pixels, so they're cleared. */
  async bake() {
    // A copy is worth writing whenever it would differ from the source —
    // a crop, rotation or mirror counts, not just a size cap.
    const changes = !!(this.resize || this.crop || this.mirror || this.rotate);
    if (!changes) {
      this.modalSay("Nothing to write yet \u2014 set a size, crop, rotation " +
        "or mirror first, then this saves a copy with those baked in.", true);
      return;
    }
    this.modalSay("Writing a resized copy\u2026");
    try {
      const resp = await postApi("/minimax_h3/bake", {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          file: this.item.file, resize: this.resize, crop: this.crop,
          rotate: this.rotate, mirror: this.mirror,
        }),
      });
      const info = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(info.error || `failed (${resp.status})`);

      const it = this.item;
      it.file = info.file;
      it.name = info.name;
      it.width = info.width;
      it.height = info.height;
      delete it.crop; delete it.mirror; delete it.rotate; delete it.resize;
      this.crop = null; this.mirror = false; this.rotate = 0; this.resize = 0;

      this.panel.say(`Wrote ${info.width}\u00d7${info.height} copy of ` +
        `${info.was?.[0]}\u00d7${info.was?.[1]} \u2014 this reference now uses ` +
        "the smaller file. The original is untouched.");
      this.close();
      this.panel.commit();
    } catch (e) {
      this.modalSay(`Couldn't write the copy: ${e.message}`, true);
    }
  }

  /** Source size, and what will actually be sent when they differ. */
  showSize() {
    if (!this.cropInfo) return;
    this.maskLayer?.setLook(this.maskLook());      // grow and cells are in pixels of the frame sent
    const sw = this.item.width, sh = this.item.height;
    if (!sw || !sh) { this.cropInfo.textContent = ""; return; }
    const [ow, oh] = outSize({ ...this.item, crop: this.crop, rotate: 0,
                               resize: this.resize });
    this.cropInfo.textContent = (ow === sw && oh === sh)
      ? dimsLabel(sw, sh)
      : `${dimsLabel(sw, sh)} \u2192 ${dimsLabel(ow, oh)}`;
    this.cropInfo.classList.toggle("changed", ow !== sw || oh !== sh);
  }

  /** Say something inside the modal. Panel messages sit behind the overlay,
   *  so a refusal printed there is invisible until the modal closes. */
  modalSay(text, bad = false) {
    if (!this.note) return;
    this.note.textContent = text || "";
    this.note.classList.toggle("bad", !!bad);
  }

  /** Size the preview so its PAINTED box fits the stage.
   *
   *  rotate() leaves the layout box alone: a 736x414 element still occupies
   *  736x414 while painting 414x736, spilling ~161px above and below its
   *  centre. Above the stage is the toolbar, so the image covered the
   *  filename, Mirror, Crop, size and Write-copy buttons and the turn could
   *  not be undone. The thumbnail path already knew this (see .gve-pic.turned)
   *  — the editor never got the same treatment.
   *
   *  For a quarter turn the painted width is the element's HEIGHT and the
   *  painted height is its WIDTH, so the fit is solved with the axes swapped
   *  and the stage is given the resulting painted height explicitly. */
  sizeMedia() {
    const m = this.media;
    if (!m || this.item.kind === "audio") return;
    const stage = m.closest(".gve-tmstage");
    const turned = !!(this.rotate % 180);
    m.classList.toggle("turned", turned);
    if (!turned) {
      m.style.width = "";
      m.style.maxHeight = "";
      if (stage) stage.style.height = "";
      return;
    }
    const cap = 340;                                   // matches the CSS cap
    const availW = (stage && stage.clientWidth) || 600;
    // NOT item.width/height: the rotate handler swaps those before calling
    // us, so they already describe the turned orientation and would apply
    // the swap twice. The element's natural size is always upright.
    let nw = m.naturalWidth || m.videoWidth || 0;
    let nh = m.naturalHeight || m.videoHeight || 0;
    if (!nw || !nh) {                 // not decoded yet: undo the swap by hand
      nw = (turned ? this.item.height : this.item.width) || 1;
      nh = (turned ? this.item.width : this.item.height) || 1;
    }
    // painted height = elW <= cap, painted width = elH = elW*nh/nw <= availW
    const elW = Math.max(1, Math.min(cap, availW * nw / nh));
    m.style.width = `${Math.round(elW)}px`;
    m.style.maxHeight = "none";
    if (stage) stage.style.height = `${Math.round(elW)}px`;
  }

  /** Turn the preview and re-fit the crop overlay to the new bounds. */
  syncRotate() {
    if (this.media) {
      this.media.style.transform =
        `${this.mirror ? "scaleX(-1) " : ""}rotate(${this.rotate}deg)`;
      this.sizeMedia();
      // A quarter turn changes where the pixels land without changing the
      // layout box; re-measure against the painted rect.
      if (this.cropBox) {
        requestAnimationFrame(() => {
          const w = this.item.width, h = this.item.height;
          if (this.stopFit) this.stopFit();
          this.stopFit = fitToMedia(this.media, this.cropBox, w, h,
                                    this.stageEl);
        });
      }
    }
    if (this.rotBtn) this.rotBtn.classList.toggle("on", !!this.rotate);
    this.subjectLayer?.draw();
    this.showSize();
  }

  syncMirror() {
    if (this.media) {
      this.media.style.transform =
        `${this.mirror ? "scaleX(-1) " : ""}rotate(${this.rotate || 0}deg)`;
    }
    this.maskLayer?.mirror(this.mirror);
    this.subjectLayer?.draw();
    if (this.mirrorBtn) this.mirrorBtn.classList.toggle("on", this.mirror);
  }

  forceAspect() {
    if (this.aspect === "free" || !this.crop) return;
    const target = parseFloat(this.aspect);
    if (!target) return;
    const vw = this.item.width || 16, vh = this.item.height || 9;
    const px = vw / vh;                 // pixels per unit of normalised space
    const c = this.crop;

    // Height that gives the requested pixel aspect for the current width.
    let h = (c.w * px) / target;
    if (h > 1 - c.y) {
      // Too tall to fit: keep the ratio by narrowing instead of squashing —
      // otherwise a portrait crop on a landscape source silently comes out
      // the wrong shape.
      h = 1 - c.y;
      c.w = Math.min(1 - c.x, (h * target) / px);
      h = (c.w * px) / target;
    }
    c.h = Math.max(0.02, Math.min(h, 1 - c.y));
    this.syncCrop();
  }

  cropDown(e, mode) {
    if (!this.cropMode) return;
    e.preventDefault();
    const wrap = (this.cropBox || this.cropWrap).getBoundingClientRect();
    const c0 = { ...this.crop, mx: e.clientX, my: e.clientY };
    const move = (ev) => {
      const dx = (ev.clientX - c0.mx) / wrap.width;
      const dy = (ev.clientY - c0.my) / wrap.height;
      const c = this.crop;
      if (mode === "move") {
        c.x = Math.min(Math.max(c0.x + dx, 0), 1 - c.w);
        c.y = Math.min(Math.max(c0.y + dy, 0), 1 - c.h);
      } else {
        if (mode.includes("w")) { c.x = Math.min(Math.max(c0.x + dx, 0), c0.x + c0.w - 0.05);
          c.w = c0.w + (c0.x - c.x); }
        if (mode.includes("e")) c.w = Math.min(Math.max(c0.w + dx, 0.05), 1 - c.x);
        if (mode.includes("n")) { c.y = Math.min(Math.max(c0.y + dy, 0), c0.y + c0.h - 0.05);
          c.h = c0.h + (c0.y - c.y); }
        if (mode.includes("s")) c.h = Math.min(Math.max(c0.h + dy, 0.05), 1 - c.y);
        if (this.aspect !== "free") this.forceAspect();
      }
      this.syncCrop();
    };
    const up = () => { window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up); };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }

  syncCrop() {
    if (!this.cropWrap) return;
    // The rect stays on screen whenever a crop exists — only editing is
    // toggled — so you can always see what the frame will be cut to.
    const show = this.cropMode || !!this.crop || !!this.maskOn || !!this.depthOn || !!(this.maskLayer && this.maskShown) || !!this.opts.subject;
    if (this.cropMode && this.subjectLayer?.tool) this.subjectLayer.setTool(null);
    this.cropWrap.style.display = show ? "" : "none";
    this.cropWrap.style.pointerEvents = this.cropMode ? "" : "none";
    this.cropRect.classList.toggle("locked", !this.cropMode);
    this.cropRect.style.visibility = this.crop || this.cropMode ? "" : "hidden";
    this.cropBtn.classList.toggle("on", !!this.crop);
    this.aspectEl.style.display = this.cropMode && !(this.opts.aspect > 0) ? "" : "none";
    if (this.crop && this.cropRect) {
      const c = this.crop;
      Object.assign(this.cropRect.style, {
        left: `${c.x * 100}%`, top: `${c.y * 100}%`,
        width: `${c.w * 100}%`, height: `${c.h * 100}%`,
      });
    }
    this.showSize();
  }

  /* ---- capture the displayed frame as a picture reference ---------- */

  async captureFrame() {
    const panel = this.panel;
    // Same limits a dropped file would hit, checked before doing any work.
    // Refusals stay in the modal — closing it hides the reason and loses the
    // trim you just set.
    if (panel.count("picture") >= MAX.picture) {
      this.modalSay(`All ${MAX.picture} picture slots are in use \u2014 remove ` +
        "a picture before capturing a frame.", true);
      return;
    }
    // Over the reference budget isn't a reason to lose the frame: there's a
    // slot for it, so capture it and leave it switched off. Off items don't
    // count toward the budget, so nothing is over-sent.
    const overBudget = fileCount(panel.items) >= MAX.total;

    const v = this.media;
    const W = v.videoWidth, H = v.videoHeight;
    if (!W || !H) {
      this.modalSay("The preview hasn't loaded a frame yet \u2014 give it a " +
        "moment, then try again.", true);
      return;
    }

    // Honour an active crop so the still matches what the video would send.
    const c = this.crop;
    const sx = c ? Math.round(c.x * W) : 0;
    const sy = c ? Math.round(c.y * H) : 0;
    const sw = c ? Math.max(16, Math.round(c.w * W)) : W;
    const sh = c ? Math.max(16, Math.round(c.h * H)) : H;

    const canvas = document.createElement("canvas");
    canvas.width = sw; canvas.height = sh;
    const g = canvas.getContext("2d");
    if (this.mirror) { g.translate(sw, 0); g.scale(-1, 1); }
    // With the crop drawn on the mirrored view, take the mirrored source x.
    const rx = this.mirror ? (v.videoWidth - sx - sw) : sx;
    g.drawImage(v, rx, sy, sw, sh, 0, 0, sw, sh);

    const at = this.media.currentTime;
    const blob = await new Promise((res) => canvas.toBlob(res, "image/png"));
    if (!blob) {
      this.modalSay("Couldn't read that frame from the preview.", true);
      return;
    }

    const base = (this.item.name || "video").replace(/\.[^.]+$/, "");
    const stamp = at.toFixed(2).replace(".", "-");
    const file = new File([blob], `${base}_frame_${stamp}s.png`,
      { type: "image/png" });

    this.close();
    panel.busy += 1;
    panel.say(`Capturing frame at ${at.toFixed(2)}s\u2026`);
    panel.render();
    try {
      const info = await uploadFile(file);
      panel.items.push({
        kind: "picture",
        file: info.file,
        name: info.original || info.name,
        duration: null,
        width: sw,
        height: sh,
        has_audio: false,
        audio_mode: "off",
        ...(overBudget ? { enabled: false } : {}),
      });
      const how = (c ? " (cropped)" : "") + (this.mirror ? " (mirrored)" : "");
      panel.say(overBudget
        ? `Added ${sw}\u00d7${sh} frame from ${at.toFixed(2)}s${how} \u2014 ` +
          `switched off, because all ${MAX.total} references were already in ` +
          "use. Free a slot (a video's soundtrack counts as one) and switch " +
          "it on with \u25c9."
        : `Added ${sw}\u00d7${sh} frame from ${at.toFixed(2)}s${how} as a ` +
          "picture reference.", overBudget);
      panel.commit();
    } catch (err) {
      panel.say(`Capture failed: ${err.message}`, true);
      panel.render();
    } finally {
      panel.busy = Math.max(0, panel.busy - 1);
      panel.render();          // otherwise "uploading 1…" sticks forever
    }
  }

  /* ---- pull the trimmed span out as a standalone audio reference ---- */

  async useAudio() {
    const panel = this.panel;
    if (audioCount(panel.items) >= MAX.audio) {
      this.modalSay(`All ${MAX.audio} audio clips are in use \u2014 switch one ` +
        "off or remove it before extracting another.", true);
      return;
    }
    const overBudget = fileCount(panel.items) >= MAX.total;
    const span = this.end - this.start;
    if (span < CLIP.min) {
      this.modalSay(`That range is ${span.toFixed(1)}s. H3 was trained on ` +
        `${CLIP.min}\u2013${CLIP.max}s reference clips \u2014 widen it first.`, true);
      return;
    }

    this.close();
    panel.busy += 1;
    panel.say(`Extracting ${span.toFixed(1)}s of audio\u2026`);
    panel.render();
    try {
      const resp = await postApi("/minimax_h3/extract_audio", {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file: this.item.file,
          start: +this.start.toFixed(3), end: +this.end.toFixed(3) }),
      });
      const info = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(info.error || `failed (${resp.status})`);
      panel.items.push({
        kind: "audio", file: info.file, name: info.name,
        duration: info.duration ?? span, has_audio: true, audio_mode: "off",
        ...(overBudget ? { enabled: false } : {}),
      });
      const secs = (info.duration ?? span).toFixed(1);
      panel.say(overBudget
        ? `Added ${secs}s of audio from ${this.item.name} \u2014 switched off, ` +
          `because all ${MAX.total} references were already in use. Free a ` +
          "slot and switch it on with \u25c9."
        : `Added ${secs}s of audio from ${this.item.name} as a standalone ` +
          "reference.", overBudget);
      panel.commit();
    } catch (err) {
      panel.say(`Couldn't extract that audio: ${err.message}`, true);
      panel.render();
    } finally {
      panel.busy = Math.max(0, panel.busy - 1);
      panel.render();
    }
  }

  /* ---- assembly ---------------------------------------------------- */

  build() {
    this.buildMedia();
    const isVid = this.item.kind === "video";
    const isStill = this.isStill;
    // Pictures need the stage too — it holds the image and the crop overlay.
    const stage = (isVid || isStill)
      ? el("div", { class: "gve-tmstage" }, this.media,
          (this.cropUI = this.buildCrop(), this.cropWrap))
      : null;
    // The crop overlay is a child of the stage, so that is the frame its
    // coordinates are in. buildCrop() defers its first fit to a rAF, which
    // runs after this assignment.
    this.stageEl = stage;

    const chips = [2, 3].map((secs) =>
      this.dur > secs ? el("button", { class: "gve-btn gve-sm",
        title: `Use only the final ${secs} seconds`,
        onclick: () => { this.start = this.dur - secs; this.end = this.dur;
          this.seek(this.start); this.layoutTimeline(); } },
        `last ${secs}s`) : null);

    const still = this.isStill;
    if (still) this.note = el("div", { class: "gve-tmnote" });     // a clip's is made with its timeline
    this.overlay = el("div", { class: "gve-tmover",
      onmousedown: (e) => { if (e.target === this.overlay) this.tryClose(); } },
      el("div", { class: "gve-tmmodal" + (isVid || still ? "" : " audio"), role: "dialog", "aria-modal": "true" },
        el("div", { class: "gve-tmhead" },
          this.opts.nav ? el("span", { class: "gve-tmnav" },
            el("button", { class: "gve-btn gve-sm", title: "Previous source, keeping what's set here  ( , or PgUp )",
              onclick: () => this.step(-1) }, "\u2039"),
            el("span", {}, this.opts.nav.label),
            el("button", { class: "gve-btn gve-sm", title: "Next source, keeping what's set here  ( . or PgDn )",
              onclick: () => this.step(1) }, "\u203a")) : null,
          this.titleEl = el("span", { class: "gve-tmtitle" },
            `${still ? "\u25a3" : "\u2702 Trim, crop & size \u2014"} ${this.item.name}`),
          (isVid || still) && !this.opts.noCrop ? this.cropUI : null,
          this.sizeControl(),
          this.canMask ? (this.maskExpBtn = el("button", { class: "gve-btn gve-sm gve-mktab on",
            title: "Show how far grow widened the mask: your mask in cyan, what your grow added in green, and what the latent grow adds in magenta (Latent mask settings).",
            onclick: () => { this.viewExp = this.viewExp === false; this.maskExpBtn.classList.toggle("on", this.viewExp !== false);
              this.refreshMaskLayer(); } }, "\u25d1 expansion")) : null,
          this.canMask ? (this.tabs = el("span", { class: "gve-tabs" }, ...[
            ["trim", "\u2702 Trim, crop & size", "Trim the front and the end, crop, turn, mirror and size the video."],
            ["mask", "\u25d0 Mask", "Mark the part of the picture MiniMax should re-make; the rest of the picture is kept."],
            ["depth", "\u25e9 Depth", "Build depth maps of the clips, made with Rowan3D's H3Depth."],
          ].map(([t, label, title]) => { const b = el("button", { class: "gve-btn gve-sm gve-mktab", title, onclick: () => this.setTab(t) }, label); b.dataset.tab = t; return b; }))) : null,
          el("button", { class: "gve-x", onclick: () => this.tryClose() }, "\u2715")),
        this.opts.subject ? (this.subjSlot = el("div", {})) : null,
        el("div", { class: "gve-tmbody" },
          el("div", { class: "gve-tmleft" },
            stage,
            still ? null : this.buildTimeline(),
            // the same symbols as the Geiru Audio Splitter's editor: transport, then [ ] for the kept range, then undo / redo
            still ? null : el("div", { class: "gve-tmfoot" },
              el("button", { class: "gve-btn gve-sm", title: "Playhead to the video's first frame",
                onclick: () => this.seek(0) }, "\u23ee"),
              el("button", { class: "gve-btn gve-sm", title: "Previous frame (\u2190)",
                onclick: () => this.seek((this.media?.currentTime || 0) - 1 / (this.item.fps || TRIM_FPS)) }, "\u25c0|"),
              this.playBtn,
              el("button", { class: "gve-btn gve-sm", title: "Next frame (\u2192)",
                onclick: () => this.seek((this.media?.currentTime || 0) + 1 / (this.item.fps || TRIM_FPS)) }, "|\u25b6"),
              el("button", { class: "gve-btn gve-sm", title: "Playhead to the video's last frame",
                onclick: () => this.seek(Math.max(0, this.dur - 1 / (this.item.fps || TRIM_FPS))) }, "\u23ed"),
              this.muteBtn,
              el("span", { class: "gve-tbsep" }),
              el("button", { class: "gve-btn gve-sm", title: "Playhead to the start of the kept part (Home)",
                onclick: () => this.seek(this.start) }, "\u21e4"),
              el("button", { class: "gve-btn gve-sm", title: "Start the kept part at the playhead  ( [ )",
                onclick: () => { this.start = Math.min(this.media?.currentTime || 0, this.end - 0.1);
                  this.layoutTimeline(); } }, "["),
              this.numStart, el("span", { class: "gve-tmdash" }, "\u2013"),
              this.numEnd,
              el("button", { class: "gve-btn gve-sm", title: "End the kept part at the playhead  ( ] )",
                onclick: () => { this.end = Math.max(this.media?.currentTime || 0, this.start + 0.1);
                  this.layoutTimeline(); } }, "]"),
              el("button", { class: "gve-btn gve-sm", title: "Playhead to the end of the kept part (End)",
                onclick: () => this.seek(Math.max(this.start, this.end - 1 / (this.item.fps || TRIM_FPS))) }, "\u21e5"),
              this.readout,
              el("span", { class: "gve-tbsep" }),
              (this.undoBtn = el("button", { class: "gve-btn gve-sm", title: "Undo the last change (on the Mask tab: the last change to the layers)",
                onclick: () => this.histGo(-1) }, "\u21b6")),
              (this.redoBtn = el("button", { class: "gve-btn gve-sm", title: "Redo",
                onclick: () => this.histGo(1) }, "\u21b7"))),
            this.canMask ? (this.maskUnder = el("div", { class: "gve-tmunder", hidden: true })) : null,
            this.canMask ? (this.depthUnder = el("div", { class: "gve-tmunder", hidden: true })) : null),
          this.canMask ? (this.depthSide = el("div", { class: "gve-tmside", hidden: true })) : null,
          this.canMask ? (this.maskSide = el("div", { class: "gve-tmside", hidden: true })) : null),
        this.actRow = el("div", { class: "gve-tmfoot act" },
          ...(still ? [] : chips),
          (isVid && !still && !this.opts.noAdd) ? el("button", { class: "gve-btn gve-sm",
            title: "Add the frame shown above as a picture reference  ( C )",
            onclick: () => this.captureFrame() }, "\u{1F4F7} Use frame") : null,
          (!still && !this.opts.noAdd && (this.item.kind === "audio" || this.item.has_audio))
            ? el("button", { class: "gve-btn gve-sm",
                title: "Save the kept range as its own audio reference  ( A )",
                onclick: () => this.useAudio() }, "\u{1F3B5} Use audio")
            : null,
          el("span", { class: "gve-tmspace" }),
          (this.item.trim || this.item.crop || this.opts.aspect > 0)
            ? el("button", { class: "gve-btn gve-sm",
                title: this.opts.aspect > 0 ? "Back to the automatic centred fit" : "Whole clip, no crop",
                onclick: () => { this.start = 0; this.end = this.dur;
                  if (this.rotate % 180) {          // undo the turn's size swap too
                    const t = this.item.width; this.item.width = this.item.height; this.item.height = t;
                  }
                  this.crop = null; this.cropMode = false; this.mirror = false;
                  this.rotate = 0; this.resize = 0;
                  if (this.opts.aspect > 0) {
                    this.crop = coverRect(this.item.width, this.item.height, this.opts.aspect);
                    this.cropMode = true;
                  }
                  this.customSize = false; this.syncSize();
                  this.syncCrop(); this.syncMirror(); this.syncRotate();
                  this.layoutTimeline(); } },
                "\u21ba Reset")
            : null,
          el("button", { class: "gve-btn gve-sm primary",
            onclick: () => this.apply() }, "Apply"),
          el("button", { class: "gve-btn gve-sm",
            onclick: () => this.tryClose() }, "Cancel")),
        this.maskSlot = el("div", {}),
        this.note,
        still ? el("div", { class: "gve-tmkeys" }, this.opts.aspect > 0
          ? "Drag the box over the part to keep \u00b7 drag a corner to resize \u00b7 esc closes"
          : "Drag a box to crop \u00b7 \u25a3 toggles editing \u00b7 esc closes")
        : (this.keysLine = el("div", { class: "gve-tmkeys" },
          "\u2190 \u2192 step a frame (shift = 10) \u00b7 space play \u00b7 " +
          "[ ] set start/end here \u00b7 home/end jump \u00b7 M mute \u00b7 - / = zoom (or scroll the timeline)"))));
    // Opening straight into crop editing made sense when cropping was the
    // only reason to be here; rotate and size mean it no longer is. Start in
    // whatever state the picture is already in.
    if (still && this.crop) this.cropMode = false;
    if (this.opts.aspect > 0) this.cropMode = true;
    this.showSize();
    this.syncCrop();
    this.syncMirror();
    this.syncRotate();
    if (!still) this.seek(this.start, false);
    if (this.canMask) {
      this.views = savedViews(); this.shown = { video: true };
      this.checks = new ViewChecks((k, on) => {
        const v = this.views[this.tab]; v[k] = on;
        try { localStorage.setItem(VIEW_KEY, JSON.stringify(this.views)); } catch { }
        this.refreshMaskLayer();
      });
      const q = el("select", { class: "gve-mkckpt gve-mkqual", onchange: () => { setFullMask(q.value === "full"); q.blur(); this.refreshMaskLayer(); } },
        el("option", { value: "fast" }, "fast"), el("option", { value: "full" }, "full"));
      q.value = fullMask ? "full" : "fast";
      this.qualityEl = el("label", { class: "gve-mklbl", hidden: true, title: "How saved masks and Auto Mask layers are shown while the video plays. Fast: a small copy, and on a long video not every frame has its own. Full: the real mask, every frame at its own size. Only changes what you see." }, "mask preview", q);
      this.viewBar?.append(this.checks.el, this.qualityEl);
      this.depther = new DepthMode(this, { el, hooks: HOOKS, viewURL });
      this.depthSide.append(this.depther.side); this.depthUnder.append(this.depther.under);
    }
    if (this.canMask) this.setTab(this.opts.tab || "trim");
    if (this.opts.subject) {
      this.subjectLayer = new SubjectLayer(this, this.opts.subject);
      this.subjSlot.append(this.subjectLayer.bar);
      this.syncCrop();
    }
  }

  /** Keep what's set here, as Apply does, and open the Create tab's
   *  next or previous source. */
  step(delta) {
    this.apply();
    this.opts.nav.step(delta);
  }

  /** The mask drawn over the picture, synced to the playhead: in mask mode
   *  the layers as they are being edited, otherwise the saved mask. */
  refreshMaskLayer() {
    if (!this.canMask || !this.checks) return;
    const live = this.maskOn && this.masker, it = this.item;
    const sprite = !live && it.mask && it.mask_info?.sprite;
    const file = live ? "layers" : sprite?.file;
    if (this.maskLayer && this.maskLayer.file !== file) { this.maskLayer.detach(); this.maskLayer = null; }
    if (file && !this.maskLayer) {
      this.maskLayer = maskOverlay(this.media, this.cropBox, sprite ? { ...sprite, src: it.mask } : sprite, "fill",
        live ? { paint: (...a) => this.masker.paint(...a) } : {});
      this.maskLayer.file = file;
    }
    // what there is to look at; the rest is greyed out
    const none = live ? "Nothing is masked yet: add a layer, then draw it or run it." : "There is no mask on this video yet (Mask tab).";
    const has = (to) => live ? this.masker.layers.some((l) => l.visible !== false && l.mode !== "cut" && l.to !== to && layerDraws(l))
      : to === "video" ? !!sprite && it.mask_info?.hit !== 0 : savedFills(it).length > 0;
    this.shown = this.checks.set(this.views[this.tab || "trim"], {
      mask: has("video") ? "" : live && has("latent") ? "No layer goes to the latent mask." : none,
      fill: has("latent") ? "" : live && has("video") ? "No layer goes to the masked video." : none,
      depth: this.depther ? this.depther.missing() : "No depth map yet.",
    });
    const v = this.shown, any = v.mask || v.fill;
    this.maskShown = any;
    this.media.style.opacity = v.video ? "" : "0";
    this.maskExpBtn.hidden = !file || !v.mask || !!this.showRegen;        // (it colours the parts of the mask's own shape)
    if (this.maskLayer) {
      this.maskLayer.setLook(this.maskLook());
      this.maskLayer.show(any);
      this.maskLayer.mirror(this.mirror);
    }
    if (this.depther) {                       // bottom to top: depth, mask, crop frame (moved only when needed: moving a video pauses it)
      const w = this.depther.over.wrap, c = this.maskLayer?.canvas;
      if (this.cropBox.firstChild !== w) this.cropBox.prepend(w);
      if (c && w.nextSibling !== c) w.after(c);
      this.depther.look();
    }
    if (!this.maskNote) {
      this.maskNote = el("div", { class: "gve-mknote" });
      this.stageEl.append(this.maskNote);
    }
    this.maskNote.hidden = this.qualityEl.hidden = !(this.maskLayer && any);
    this.maskNote.textContent = fullMask ? "\u25d0 mask preview \u2014 full" : "\u25d0 mask preview \u2014 fast"; this.maskNote.title = fullMask ? FULL_NOTE : OVERLAY_NOTE;
    this.maskNote.style.pointerEvents = this.maskOn ? "none" : "";     // it sits on the picture being drawn on
    this.syncCrop();
  }

  /** How the edit will shape the mask at the editor's current crop and size:
   *  mask mode's layers, otherwise the clip's saved mask. */
  maskLook() {
    const v = this.shown || {}, look = this.maskOn && this.masker ? this.masker.look()
      : { ...itemLook(this.item, this.crop, this.resize), block: this.showRegen ? 32 : 0, expansion: this.viewExp !== false, extras: [], output: v.fill ? savedFills(this.item) : null };
    return { ...look, tint: !!v.mask, solid: !!v.mask && !v.video && !v.fill && !v.depth, fillAlpha: fillAlpha(v), turned: !!this.rotate };
  }

  /** The three tabs: "trim", "mask" and "depth". */
  setTab(tab) {
    if (this.tab === tab) return;
    this.tab = tab;
    if (tab !== "depth" && this.depthOn) this.setDepthMode(false);
    if (this.maskOn !== (tab === "mask") && (this.masker || tab === "mask")) this.setMaskMode(tab === "mask");
    if (tab === "depth") this.setDepthMode(true);
    this.refreshMaskLayer();
    for (const b of this.tabs.children) b.classList.toggle("on", b.dataset.tab === tab);
    this.titleEl.textContent = `${{ mask: "\u25d0 Mask", depth: "\u25e9 Depth" }[tab] || "\u2702 Trim, crop & size"} \u2014 ${this.item.name}`;
  }

  /** Depth tab: the same clip, trim and crop, with the depth maps' list beside the picture. */
  setDepthMode(on) {
    if (on) {
      this.keysHome = this.keysHome || this.keysLine?.parentNode || null;
    }
    this.depthOn = on;
    if (on) this.cropMode = false;
    this.cropUI.style.display = on ? "none" : "";
    this.actRow.hidden = on;
    this.depthSide.hidden = this.depthUnder.hidden = !on;
    if (this.keysLine && this.keysHome) (on ? this.depther.bottom : this.keysHome).append(this.keysLine);
    applyEditorSize(this.modal, on);
    this.depther.show(on);
    this.refreshMaskLayer();
  }

  /** Mask mode: the same clip, trim and crop, with the mask's layers beside
   *  the picture. Crop editing is set aside while it's on. */
  setMaskMode(on) {
    if (!this.canMask) return;
    if (on && !this.masker) {
      this.masker = new MaskMode(this);
      this.maskSide.append(this.masker.side);
      this.keysHome = this.keysHome || this.keysLine?.parentNode || null;
      this.maskUnder.append(this.masker.wholeBox, this.masker.actBox);
    }
    this.maskOn = on;
    this.masker.syncUndo = () => this.syncHist();
    this.syncHist();
    if (on) this.cropMode = false;
    this.cropUI.style.display = on ? "none" : "";
    this.actRow.hidden = on;
    this.maskSide.hidden = this.maskSlot.hidden = this.maskUnder.hidden = !on;
    // the keyboard line joins the mask's how-to box while the Mask tab is open, and goes back for the Trim tab
    if (this.keysLine && this.keysHome) (on ? this.masker.bottom : this.keysHome).append(this.keysLine);
    applyEditorSize(this.modal, on);
    this.syncCrop();
    this.masker.show(on);
    this.refreshMaskLayer();
  }
}

/* ------------------------------------------------------------------ */
/* Mask for editing: the editor's mask mode, with SAM 3.1              */
/* ------------------------------------------------------------------ */

const MASK_NODE = "GeiruVideoObjectMask";
const MASK_KEYS = ["edit", "mask_box", "mask", "mask_info", "mask_layers", "mask_grow", "mask_range", "keep_audio",
  "mask_feather", "mask_invert", "mask_v", "mask_whole", "mask_feathers", "mask_video", "mask_core", "mask_fill_holes", "mask_fill", "mask_fill_colour", "mask_crop", "mask_context", "mask_ref_strength", "mask_hide", "mask_blur"];
const REF_TOKEN_WARN = 30000;   // matches the Text Encode's warning

/** Reference tokens a loader clip costs when cited, as the Text Encode will
 *  size it: its kept span and frame (crop, size cap) on H3's reference
 *  canvas (768 short edge, 768 x 1344 area cap, never enlarged), cut to
 *  17k + 5 frames. `over` overrides the item's trim/crop/resize (the editor's
 *  unapplied values). */
function refTokenEstimate(item, over = {}) {
  const crop = "crop" in over ? over.crop : item.crop;
  const resize = "resize" in over ? over.resize : item.resize;
  const box = "box" in over ? over.box : item.mask_crop && item.mask_box;
  let w = (item.width || 0) * (crop?.w ?? 1), h = (item.height || 0) * (crop?.h ?? 1);
  if (!w || !h) return 0;
  if (resize && Math.max(w, h) > resize) { const k = resize / Math.max(w, h); w *= k; h *= k; }
  // crop to mask cites just its box
  if (box) { w *= box.w / (crop?.w ?? 1); h *= box.h / (crop?.h ?? 1); }
  const r = w / h;
  let nw = r >= 1 ? 768 * r : 768, nh = r >= 1 ? 768 : 768 / r;
  if (nw * nh > 768 * 1344) { const k = Math.sqrt(768 * 1344 / (nw * nh)); nw *= k; nh *= k; }
  let cw = Math.max(32, Math.round(nw / 32) * 32), ch = Math.max(32, Math.round(nh / 32) * 32);
  if (w * h < cw * ch) { cw = Math.max(32, Math.round(w / 32) * 32); ch = Math.max(32, Math.round(h / 32) * 32); }
  const start = "start" in over ? over.start : (item.trim?.start || 0);
  const end = "end" in over ? over.end : (item.trim?.end ?? item.duration ?? 0);
  const frames = Math.floor(Math.max(0, end - start) * TRIM_FPS);
  if (frames < 5) return 0;
  const k = Math.floor((frames - 5) / 17) * 17 + 5;
  return ((k - 5) / 17 * 5 + 2) * (ch / 32) * (cw / 32);
}

/** Take a clip's mask off, with an Undo in the loader's message line. The
 *  mask file stays on disk, so undoing just puts the settings back. */
function clearMaskOn(panel, item, commit = true) {
  const it = panel.live?.(item) || item;
  const saved = {};
  MASK_KEYS.forEach((k) => { if (k in it) saved[k] = it[k]; delete it[k]; });
  panel.say(`${it.name} is no longer being edited \u2014 its mask was cleared, so the next run regenerates ` +
    "the whole clip.", true, { label: "Undo", fn: () => {
      Object.assign(panel.live?.(it) || it, saved);
      panel.say(`${it.name}'s mask is back.`);
      panel.commit();
    } });
  if (commit) panel.commit();
  return it;
}

/** A button that acts on its second click within a few seconds, so a stray
 *  click can't do something hard to notice. */
function armTwice(btn, armedLabel, fn) {
  const label = btn.textContent;
  let timer = null;
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!btn.classList.contains("armed")) {
      btn.classList.add("armed"); btn.textContent = armedLabel;
      timer = setTimeout(() => { btn.classList.remove("armed"); btn.textContent = label; }, 3500);
      return;
    }
    clearTimeout(timer); btn.classList.remove("armed"); btn.textContent = label;
    fn();
  });
  return btn;
}
const setKids = (node, kids) => node.replaceChildren(...[kids].flat(Infinity).filter((k) => k != null));
const SAM_LINK = "https://huggingface.co/Comfy-Org/sam3.1/resolve/main/checkpoints/sam3.1_multiplex_fp16.safetensors";
const SAM_KEY = "geiruvs.samCheckpoint";

const CLEANUP_KEY = "geiruvs.maskCleanupMB";

/** The ⚙ clean-up reminder: MB of unused mask files that prompt a Clean up
 *  (0 = never). */
function cleanupMB() {
  try {
    const v = localStorage.getItem(CLEANUP_KEY);
    return v === null ? 500 : Math.max(0, Math.round(+v || 0));
  } catch (e) { return 500; }
}

const fmtMB = (b) => `${(b / 1048576).toFixed(b < 10485760 ? 1 : 0)} MB`;
// Shared by every loader on the page: one check at a time, and after a
// reminder the next waits until another threshold's worth has piled up.
let nudgeAt = 0, nudgeChecking = false;

const OVERLAY_KEY = "geiruvs.maskOverlay";
const OVERLAY_NOTE = "Fast mask preview: while the video plays, a small copy of the mask is drawn, and on a long video not every frame has its own. " +
  "Set mask preview to full, under the picture, to see the real mask. The mask that is used is always the full one.";
const FULL_NOTE = "Full mask preview: the saved mask itself, every frame at its own size.";
const FULL_KEY = "geiruvs.maskFull";
let fullMask = (() => { try { return localStorage.getItem(FULL_KEY) === "on"; } catch { return false; } })();
function setFullMask(on) {
  fullMask = !!on;
  try { localStorage.setItem(FULL_KEY, on ? "on" : "off"); } catch { /* this session only */ }
  if (!on) dropFull();
}

/** Whether saved masks are drawn over clips, in the editor and on loader cards. */
function overlayOn() {
  try { return localStorage.getItem(OVERLAY_KEY) !== "off"; } catch (e) { return true; }
}

function setOverlay(on) {
  try { localStorage.setItem(OVERLAY_KEY, on ? "on" : "off"); } catch (e) { /* this session only */ }
  for (const n of allNodes()) (n._gvePanels || []).forEach((p) => p.render());
}

const spriteCache = new Map(), spriteUsed = new Map();
/* The sprites keep at most 300 frames, so a long mask keeps only every Nth one. While the video plays, the preview
 * uses the nearest kept frame. When it stops on a frame, the exact frame is fetched from ComfyUI and drawn instead
 * (asked for after the picture has stayed on that frame for a moment, so scrubbing doesn't send a flood). */
const EMPTY = { empty: true };
const exactCache = new Map(), exactTimers = new Map();
function exactFrame(file, frame, redraw, width = 640) {
  if (!file || !Number.isFinite(frame) || frame < 0) return null;
  const key = `${width}|${file}|${frame}`, have = exactCache.get(key);
  if (have) return have.pic || null;                    // a picture, EMPTY (nothing on that frame), or still coming
  clearTimeout(exactTimers.get(file));
  exactTimers.set(file, setTimeout(async () => {
    exactTimers.delete(file);
    if (exactCache.has(key)) return;
    const rec = { pic: null };
    exactCache.set(key, rec);
    while (exactCache.size > 24) {
      const k0 = exactCache.keys().next().value; const old = exactCache.get(k0);
      try { old?.pic?.close?.(); } catch { /* not a bitmap */ }
      exactCache.delete(k0);
    }
    try {
      const r = await fetch(api.apiURL(`${ROUTE}/mask_frame?file=${encodeURIComponent(file)}&frame=${frame}&w=${width}`));
      if (r.status === 204) rec.pic = EMPTY;
      else if (r.ok) rec.pic = await createImageBitmap(await r.blob());
      else exactCache.delete(key);
    } catch { exactCache.delete(key); }
    if (rec.pic) redraw?.();
  }, 120));
  return null;
}
/* Full quality: the mask itself, one bit per pixel, a piece of 48 frames at a time. Four pieces are held per mask (about
 * 14 MB for a 1008 x 568 one) and one frame of it as a picture, so a long mask takes no more than a short one. */
const fullMasks = new Map();
const BITS = new Uint32Array(2048);
for (let b = 0; b < 256; b++) for (let k = 0; k < 8; k++) BITS[b * 8 + k] = b >> (7 - k) & 1 ? 0xffffffff : 0;
function dropFull(file = null) {
  for (const [k, m] of [...fullMasks]) if (!file || k === file) { m.gone = true; m.runs.clear(); if (m.pic) m.pic.width = m.pic.height = 0; m.data = null; fullMasks.delete(k); }
}
/** Frame `frame` (from the start of the video) of a saved mask: a canvas, EMPTY when nothing is masked on it, or null while it is still coming. */
function fullFrame(file, frame, redraw) {
  if (!file || !Number.isFinite(frame) || frame < 0) return null;
  let m = fullMasks.get(file);
  const now = performance.now();
  if (!m) fullMasks.set(file, m = { runs: new Map(), about: null, asked: null, pic: null, data: null, at: -1, any: false, used: now });
  m.used = now;
  for (const [k, o] of [...fullMasks]) if (o !== m && now - o.used > 5000) dropFull(k);          // not on the picture any more
  const get = (at, key) => {                              // at: a frame of the video in the piece that is wanted
    if (m.runs.has(key)) return;
    m.runs.set(key, null);
    (async () => {
      try {
        const r = await fetch(api.apiURL(`${ROUTE}/mask_run?file=${encodeURIComponent(file)}&frame=${at}`));
        if (!r.ok) throw 0;
        const about = JSON.parse(r.headers.get("X-Geiru-Mask")), bits = new Uint8Array(await r.arrayBuffer());
        if (m.gone) return;
        m.about = about;
        if (key === "?") { m.runs.delete("?"); if (bits.length) m.runs.set(Math.floor((at - about.first) / about.run), bits); }
        else if (m.runs.has(key)) m.runs.set(key, bits);
        redraw?.();
      } catch { setTimeout(() => m.runs.delete(key), 3000); }                  // tried again a little later; the fast copy shows meanwhile
    })();
  };
  if (!m.about) { get(frame, "?"); return null; }
  const { w, h, first, count, run } = m.about, f = frame - first;
  if (f < 0 || f >= count) return EMPTY;
  const n = Math.floor(f / run);
  for (const k of [...m.runs.keys()]) if (k !== "?" && (k < n - 1 || k > n + 2)) m.runs.delete(k);
  get(frame, n); if ((n + 1) * run < count) get(first + (n + 1) * run, n + 1);
  const bits = m.runs.get(n);
  if (!bits) return null;
  if (m.at !== f) {
    if (!m.pic) { m.pic = document.createElement("canvas"); m.pic.width = w; m.pic.height = h; m.data = m.pic.getContext("2d").createImageData(w, h); }
    const px = new Uint32Array(m.data.data.buffer), row = Math.ceil(w / 8), from = (f - n * run) * row * h;
    px.fill(0); m.any = false;
    for (let y = 0; y < h; y++) for (let x = 0; x < row; x++) {
      const b = bits[from + y * row + x];
      if (!b) continue;
      m.any = true;
      for (let k = 0, o = y * w + x * 8, z = Math.min(8, w - x * 8); k < z; k++) px[o + k] = BITS[b * 8 + k];
    }
    if (m.any) m.pic.getContext("2d").putImageData(m.data, 0, 0);
    m.at = f;
  }
  return m.any ? m.pic : EMPTY;
}
/** A saved mask's own frame, when there is one to show: always in full quality, otherwise only when the video stands still. */
const ownFrame = (video, file, frame, redraw, small) =>
  (fullMask && !small && fullFrame(file, frame, redraw)) || (video?.paused ? exactFrame(file, frame, redraw, small ? 320 : 640) : null);

/* The time of the picture that is really on screen. While a video plays, currentTime is already a little further, enough
 * to put the mask of the next frame on it. Only looked at in full quality. */
const onScreen = new WeakMap();
function shownTime(video) {
  const now = video.currentTime || 0;
  if (!fullMask || video.paused || !video.requestVideoFrameCallback) return now;
  let s = onScreen.get(video);
  if (!s) onScreen.set(video, s = { t: null, on: false });
  if (!s.on) {
    s.on = true; s.t = null;
    const tick = (_n, m) => { s.t = m.mediaTime; if (fullMask && !video.paused) video.requestVideoFrameCallback(tick); else s.on = false; };
    video.requestVideoFrameCallback(tick);
  }
  return s.t !== null && Math.abs(s.t - now) < 0.25 ? s.t : now;
}
/** The sprite tile nearest to frame f (frames from the sprite's start), or -1 outside it. */
function nearestTile(sprite, f) {
  const step = sprite.step || 1;
  if (f < 0 || Math.floor(f / step) >= sprite.count) return -1;
  return Math.min(sprite.count - 1, Math.round(f / step));
}

function spriteImage(file) {
  let img = spriteCache.get(file);
  if (!img) { img = new Image(); img.src = viewURL(file); }
  // each is a big picture once the browser opens it, so only the last two are kept, plus any others drawn in the
  // last few seconds (three layers on one frame need all three, or they would be made again on every draw)
  const now = performance.now();
  spriteCache.delete(file); spriteCache.set(file, img); spriteUsed.set(file, now);
  if (spriteCache.size > 2) for (const k of [...spriteCache.keys()].slice(0, -2)) {
    if (now - (spriteUsed.get(k) || 0) > 5000) { spriteCache.delete(k); spriteUsed.delete(k); }
  }
  return img;
}

/** The editor closed: let go of its mask pictures. The node's own viewer has its own, smaller ones. */
function dropMaskPictures() {
  dropFull();
  spriteCache.clear(); spriteUsed.clear();
  for (const t of exactTimers.values()) clearTimeout(t);
  exactTimers.clear();
  for (const [k, rec] of [...exactCache]) if (k.startsWith("640|")) { try { rec.pic?.close?.(); } catch { /* not a bitmap */ } exactCache.delete(k); }
}

/** A sprite at half size, for the node's small viewer: a quarter of the memory. {im, k} once it is in, else null. */
function halfSprite(held, file, redraw) {
  let rec = held.get(file);
  if (!rec) {
    held.set(file, rec = { im: null, k: 0.5 });
    (async () => {
      for (let i = 0; i < 4 && held.get(file) === rec; i++) {
        try {
          const r = await fetch(viewURL(file)); if (r.status === 404) return; if (!r.ok) throw 0;
          let bmp = await createImageBitmap(await r.blob());
          const w = Math.max(1, Math.round(bmp.width / 2)), h = Math.max(1, Math.round(bmp.height / 2));
          const c = document.createElement("canvas"); c.width = w; c.height = h;
          const x = c.getContext("2d", { willReadFrequently: false }); x.imageSmoothingQuality = "medium"; x.drawImage(bmp, 0, 0, w, h);
          bmp.close(); bmp = null;
          if (held.get(file) !== rec) { c.width = c.height = 0; return; }     // taken down meanwhile
          rec.im = c; redraw(); return;
        } catch { await new Promise((res) => setTimeout(res, 1500 * (i + 1))); }      // the page is still busy starting up
      }
    })();
  }
  return rec.im ? rec : null;
}

/** Draw a clip's saved mask over `video` for the frame on screen, from the
 *  masking run's sprite (one small tile per frame). `fit` is "fill" when `box`
 *  is exactly the drawn frame (the editor's crop box) or "contain" when it's
 *  the whole element (the loader card). Frames outside the masked span draw
 *  nothing, so the overlay also shows where it stops.
 *
 *  `look` shapes it the way the edit will: `grow` (pixels of the frame the
 *  edit is built from; `frameW` is the uncropped frame's width in those
 *  pixels) widens it, `invert` shows everything else,
 *  `block` (frame pixels) rounds it out to H3's 32-pixel blocks at
 *  the sampling size — the area really regenerated — and `cropBox` ({x, y, w, h}
 *  on the source frame) outlines what crop to mask samples.
 *
 *  `paint(ctx, t, dx, dy, dw, dh)` draws the mask for time t in white instead
 *  of a sprite (mask mode's layers, which cover the whole clip). */
function maskOverlay(video, box, sprite, fit, { append = false, onMissing = null, look = {}, paint = null, small = false } = {}) {
  const canvas = el("canvas", { class: "gve-mkoverlay" });
  if (append) box.append(canvas); else box.prepend(canvas);
  const img = paint || small ? null : spriteImage(sprite.file);
  const held = new Map();                                 // small: this overlay's own half-size sprites
  const picture = (file, im = null) => {
    if (small) return halfSprite(held, file, () => draw());
    im = im || spriteImage(file);
    return im.complete && im.naturalWidth ? { im, k: 1 } : null;
  };
  const work = document.createElement("canvas"), base = document.createElement("canvas"), tint = document.createElement("canvas"), own = document.createElement("canvas"), cells = document.createElement("canvas"), face = document.createElement("canvas");
  // a cleared drawing area of w x h: the same canvas each time (a new one per frame filled the browser's memory)
  const fresh = (c, w, h) => {
    const x = c.getContext("2d");
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    x.globalCompositeOperation = "source-over"; x.globalAlpha = 1; x.imageSmoothingEnabled = true;
    x.clearRect(0, 0, w, h);
    return x;
  };
  let raf = null, on = true;
  const draw = () => {
    const r = box.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    const W = Math.max(1, Math.round(r.width * dpr)), H = Math.max(1, Math.round(r.height * dpr));
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, W, H);
    const main = paint ? null : picture(sprite.file, img);
    if (!on || (!paint && !main)) return;
    const now = small ? video.currentTime || 0 : shownTime(video);
    const f = paint ? 0 : Math.round(now * TRIM_FPS) - (sprite.start || 0);
    const i = paint ? 0 : nearestTile(sprite, f);
    let dx = 0, dy = 0, dw = W, dh = H;
    if (fit === "contain") {
      const vw = video.videoWidth || sprite.tw, vh = video.videoHeight || sprite.th;
      const k = Math.min(W / vw, H / vh);
      dw = vw * k; dh = vh * k; dx = (W - dw) / 2; dy = (H - dh) / 2;
    }
    // stopped on a frame: the exact frame, once it has come in
    const exact = !paint && sprite.src ? ownFrame(video, sprite.src, f + (sprite.start || 0), draw, small) : null;
    const covered = look.tint !== false && (paint || (i >= 0 && exact !== EMPTY));
    // the masked video: the fills, solid, under the tint
    const lend = {
      colour(c, how) {
        const x = c.getContext("2d"); x.globalCompositeOperation = "source-in";
        if (how === "blur" && !look.turned && video.readyState >= 2) { x.filter = `blur(${Math.max(1, dw / 40)}px)`; x.drawImage(video, dx, dy, dw, dh); x.filter = "none"; }
        else { x.fillStyle = how === "blur" ? FILL_CSS.blurred : how; x.fillRect(0, 0, W, H); }
        x.globalCompositeOperation = "source-over";
      },
    };
    const fx = fresh(face, W, H);
    look.paintOutput?.(fx, now, dx, dy, dw, dh, lend);
    for (const g of look.output || []) {
      const pic = picture(g.sprite.file);
      if (!pic) { if (!small) spriteImage(g.sprite.file).addEventListener("load", draw, { once: true }); continue; }
      const gf = Math.round(now * TRIM_FPS) - (g.sprite.start || 0), gi = nearestTile(g.sprite, gf);
      const ge = g.src ? ownFrame(video, g.src, gf + (g.sprite.start || 0), draw, small) : null;
      if (gi < 0 || ge === EMPTY) continue;
      const w = fresh(work, W, H);
      if (ge) w.drawImage(ge, dx, dy, dw, dh);
      else w.drawImage(pic.im, (gi % g.sprite.cols) * g.sprite.tw * pic.k, Math.floor(gi / g.sprite.cols) * g.sprite.th * pic.k, g.sprite.tw * pic.k, g.sprite.th * pic.k, dx, dy, dw, dh);
      lend.colour(work, g.colour);
      fx.drawImage(work, 0, 0);
    }
    if (look.paintOutput || look.output?.length) { ctx.globalAlpha = look.fillAlpha ?? 1; ctx.drawImage(face, 0, 0); ctx.globalAlpha = 1; }
    const tx = fresh(face, W, H);
    if (covered) {
      const w = fresh(work, W, H);
      fresh(base, W, H);
      if (paint) paint(base.getContext("2d"), now, dx, dy, dw, dh, { grown: false });
      else if (exact) base.getContext("2d").drawImage(exact, dx, dy, dw, dh);
      else base.getContext("2d").drawImage(main.im, (i % sprite.cols) * sprite.tw * main.k, Math.floor(i / sprite.cols) * sprite.th * main.k,
        sprite.tw * main.k, sprite.th * main.k, dx, dy, dw, dh);
      // grow: the mask stamped around a ring of offsets is its dilation
      const g = look.grow && look.frameW ? look.grow * dw / look.frameW : 0;
      const rings = g >= 1 ? [g, g / 2] : [];
      if (paint) paint(w, now, dx, dy, dw, dh, { grown: true });   // each layer with its own grow
      else w.drawImage(base, 0, 0);
      for (const rad of rings) {
        for (let a = 0; a < 16; a++) w.drawImage(base, rad * Math.cos(a * Math.PI / 8), rad * Math.sin(a * Math.PI / 8));
      }
      if (look.invert) {
        w.globalCompositeOperation = "xor";
        w.fillStyle = "#fff";
        w.fillRect(dx, dy, dw, dh);
        w.globalCompositeOperation = "source-over";
      }
      // three parts, three colours: the mask itself, what its own grow added, and what the latent grow adds below
      const parts = look.expansion && !(look.block && look.frameW);
      if (parts) {
        fresh(own, W, H).drawImage(work, 0, 0);
        const cs = !paint && look.core?.sprite, cp = cs ? picture(cs.file) : null;
        if (cs && !cp && !small) spriteImage(cs.file).addEventListener("load", draw, { once: true });
        if (cp) {                                         // a saved mask has its grow in it: the mask before it comes on its own
          const cf = f + (sprite.start || 0) - (cs.start || 0), ci = nearestTile(cs, cf);
          const ce = look.core.src ? ownFrame(video, look.core.src, cf + (cs.start || 0), draw, small) : null;
          const b = fresh(base, W, H);
          if (ce && ce !== EMPTY) b.drawImage(ce, dx, dy, dw, dh);
          else if (ci >= 0 && !ce) b.drawImage(cp.im, (ci % cs.cols) * cs.tw * cp.k, Math.floor(ci / cs.cols) * cs.th * cp.k, cs.tw * cp.k, cs.th * cp.k, dx, dy, dw, dh);
          b.globalCompositeOperation = "destination-in"; b.drawImage(own, 0, 0); b.globalCompositeOperation = "source-over";
        }
      }
      // the room the node itself always adds when it fits the mask to H3 (grow in Latent mask settings)
      const fit = look.frameW ? (Number.isFinite(look.fit) ? look.fit : FIT.grow) * dw / look.frameW : 0;
      if (fit >= 1) {
        for (let r = 0; r < fit;) {                       // stamped up, down, left and right in doubling steps, like the node grows it
          const s = Math.min(r + 1, fit - r), tc = fresh(tint, W, H);
          tc.drawImage(work, 0, 0);
          for (const [x, y] of [[s, 0], [-s, 0], [0, s], [0, -s]]) w.drawImage(tint, x, y);
          r += s;
        }
      }
      const cell = look.block && look.frameW ? look.block * dw / look.frameW : 0;
      if (cell >= 2) {
        // the area H3 regenerates: any patch the mask touches, whole
        const cw = Math.max(1, Math.ceil(dw / cell - 0.01)), ch = Math.max(1, Math.ceil(dh / cell - 0.01)), s2 = fresh(cells, cw, ch);
        s2.drawImage(work, dx, dy, dw, dh, 0, 0, dw / cell, dh / cell);
        const px = s2.getImageData(0, 0, cw, ch);
        for (let p = 3; p < px.data.length; p += 4) px.data[p] = px.data[p] > 0 ? 255 : 0;
        s2.putImageData(px, 0, 0);
        w.clearRect(0, 0, W, H);
        w.imageSmoothingEnabled = false;
        w.save(); w.beginPath(); w.rect(dx, dy, dw, dh); w.clip();
        w.drawImage(cells, 0, 0, cw, ch, dx, dy, cw * cell, ch * cell); w.restore();
      }
      const two = parts && cell < 2;                // Roy's Preview Mask Expansion: the mask cyan, its own grow green, the latent grow magenta
      tx.drawImage(work, 0, 0);
      tx.globalCompositeOperation = "source-in";
      tx.fillStyle = cell >= 2 ? "rgba(255, 160, 40, 0.45)" : two ? "rgba(255, 0, 200, 0.45)" : "rgba(26, 242, 255, 0.5)";
      tx.fillRect(0, 0, W, H);
      tx.globalCompositeOperation = "source-over";
      if (two) {
        // each colour only where the next one in doesn't cover, so they don't mix
        tx.globalCompositeOperation = "destination-out"; tx.drawImage(own, 0, 0); tx.globalCompositeOperation = "source-over";
        for (const [area, less, colour] of [[own, base, "rgba(0, 220, 70, 0.5)"], [base, null, "rgba(0, 225, 255, 0.5)"]]) {
          const tc = fresh(tint, W, H);
          tc.drawImage(area, 0, 0);
          if (less) { tc.globalCompositeOperation = "destination-out"; tc.drawImage(less, 0, 0); }
          tc.globalCompositeOperation = "source-in";
          tc.fillStyle = colour;
          tc.fillRect(0, 0, W, H);
          tx.drawImage(tint, 0, 0);
        }
      }
    }
    // mask strength below 100%: the latent mask is drawn fainter, and says so
    const strength = Number.isFinite(look.strength) ? Math.max(0, Math.min(1, look.strength)) : 1;
    if (strength < 1 && look.tint !== false) {
      tx.globalCompositeOperation = "destination-in";
      tx.fillStyle = `rgba(0,0,0,${0.2 + 0.8 * strength})`;
      tx.fillRect(0, 0, W, H);
      tx.globalCompositeOperation = "source-over";
      const text = `mask strength ${Math.round(strength * 100)}%`, fs = Math.max(10, Math.round(Math.min(W, H) / 28));
      tx.font = `600 ${fs}px sans-serif`;
      const tw = tx.measureText(text).width;
      tx.fillStyle = "rgba(0,0,0,.65)"; tx.fillRect(dx + 6, dy + 6, tw + 10, fs + 8);
      tx.fillStyle = "#ffd27a"; tx.textBaseline = "top"; tx.fillText(text, dx + 11, dy + 10);
    }
    for (let k = look.solid ? 4 : 1; k > 0; k--) ctx.drawImage(face, 0, 0);       // alone on black: at full strength
    // what only the masked video gets, in its own fill colour
    look.fills?.(ctx, now, dx, dy, dw, dh);
    for (const x of look.extras || []) {
      const pic = picture(x.sprite.file);
      if (!pic) { if (!small) spriteImage(x.sprite.file).addEventListener("load", draw, { once: true }); continue; }
      const xf = Math.round(now * TRIM_FPS) - (x.sprite.start || 0), xi = nearestTile(x.sprite, xf);
      const xe = x.src ? ownFrame(video, x.src, xf + (x.sprite.start || 0), draw, small) : null;
      if (xi < 0 || xe === EMPTY) continue;
      const tc = fresh(tint, W, H);
      if (xe) tc.drawImage(xe, dx, dy, dw, dh);
      else tc.drawImage(pic.im, (xi % x.sprite.cols) * x.sprite.tw * pic.k, Math.floor(xi / x.sprite.cols) * x.sprite.th * pic.k, x.sprite.tw * pic.k, x.sprite.th * pic.k, dx, dy, dw, dh);
      tc.globalCompositeOperation = "source-in";
      tc.fillStyle = x.colour;
      tc.fillRect(0, 0, W, H);
      ctx.globalAlpha = 0.85; ctx.drawImage(tint, 0, 0); ctx.globalAlpha = 1;
    }
    if (look.cropBox) {
      const c = look.cropBox;
      ctx.setLineDash([6 * dpr, 4 * dpr]);
      ctx.lineWidth = 1.5 * dpr;
      ctx.strokeStyle = "rgba(255, 220, 90, 0.95)";
      ctx.strokeRect(dx + c.x * dw, dy + c.y * dh, c.w * dw, c.h * dh);
      ctx.setLineDash([]);
    }
  };
  const loop = () => { draw(); raf = video.paused || video.ended ? null : requestAnimationFrame(loop); };
  const kick = () => { if (!raf) loop(); };
  const events = ["play", "seeked", "timeupdate", "loadedmetadata"];
  events.forEach((e) => video.addEventListener(e, kick));
  img?.addEventListener("load", draw);
  if (onMissing && img) {
    if (img.complete && !img.naturalWidth && img.src) onMissing();
    else img.addEventListener("error", onMissing, { once: true });
  }
  const ro = new ResizeObserver(draw);
  ro.observe(box);
  draw();
  return {
    canvas,
    show(v) { on = v; canvas.hidden = !v; draw(); },
    mirror(m) { canvas.style.transform = m ? "scaleX(-1)" : ""; },
    setLook(next) {
      look = next || {};
      const want = new Set([sprite?.file, look.core?.sprite.file, ...(look.extras || []).map((x) => x.sprite.file), ...(look.output || []).map((x) => x.sprite.file)]);
      for (const [k, rec] of [...held]) if (!want.has(k)) { held.delete(k); if (rec.im) rec.im.width = rec.im.height = 0; }
      draw();
    },
    redraw: draw,
    detach() {
      events.forEach((e) => video.removeEventListener(e, kick));
      img?.removeEventListener("load", draw);
      ro.disconnect();
      if (raf) cancelAnimationFrame(raf);
      canvas.remove();
      for (const rec of held.values()) if (rec.im) rec.im.width = rec.im.height = 0;     // freed now, not whenever the browser gets to it
      held.clear();
      for (const c of [canvas, work, base, tint, own, cells, face]) c.width = c.height = 0;
    },
  };
}

/** The union of a mask sprite's tiles over frames [from, to) as {x, y, w, h}
 *  on the source frame, or null — for placing the crop-to-mask box. */
async function spriteBounds(sprite, from = 0, to = Infinity) {
  const img = spriteImage(sprite.file);
  if (!img.complete) await new Promise((res) => { img.addEventListener("load", res, { once: true });
    img.addEventListener("error", res, { once: true }); });
  if (!img.naturalWidth) return null;
  const c = document.createElement("canvas");
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  const g = c.getContext("2d");
  g.drawImage(img, 0, 0);
  const data = g.getImageData(0, 0, c.width, c.height).data;
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  const first = Math.max(0, Math.floor((from - (sprite.start || 0)) / (sprite.step || 1)));
  const last = Math.min(sprite.count, Math.ceil((to - (sprite.start || 0)) / (sprite.step || 1)));
  for (let i = first; i < last; i++) {
    const ox = (i % sprite.cols) * sprite.tw, oy = Math.floor(i / sprite.cols) * sprite.th;
    for (let y = 0; y < sprite.th; y++) {
      for (let x = 0; x < sprite.tw; x++) {
        if (data[((oy + y) * c.width + ox + x) * 4 + 3] > 0) {
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      }
    }
  }
  return x1 < 0 ? null : { x: x0 / sprite.tw, y: y0 / sprite.th, w: (x1 - x0 + 1) / sprite.tw, h: (y1 - y0 + 1) / sprite.th };
}

/** A clip's frame as the loader sends it, in pixels (its crop and size cap). */
function sentFrame(item, crop = item.crop, resize = item.resize) {
  let w = (item.width || 0) * (crop?.w ?? 1), h = (item.height || 0) * (crop?.h ?? 1);
  if (resize && Math.max(w, h) > resize) { const k = resize / Math.max(w, h); w *= k; h *= k; }
  if (HOOKS.h3limit && w * h > H3_AREA) { const k = Math.sqrt(H3_AREA / (w * h)); w *= k; h *= k; }
  return { W: w, H: h };
}

/** How a saved mask is shaped for the edit, for drawing it (no crop box: that
 *  needs the mask itself, and mask mode draws it). */
function itemLook(item, crop = item.crop, resize = item.resize) {
  if (+item.mask_v >= 2) {            // layers carry their own settings, and they are already in the saved mask
    return { grow: 0, frameW: sentFrame(item, crop, resize).W / (crop?.w ?? 1), invert: false, extras: savedExtras(item), strength: savedStrength(item), fit: +savedFit(item).grow, core: savedCore(item) };
  }
  return { grow: Number.isFinite(+item.mask_grow) ? +item.mask_grow : 25,
    frameW: sentFrame(item, crop, resize).W / (crop?.w ?? 1), invert: !!item.mask_invert };
}

/** A latent cell in frame pixels at the sampling size, without crop to mask:
 *  the sampler holds or regenerates whole 32-pixel blocks. */
function regenBlock(item, crop, resize) {
  const { W, H } = sentFrame(item, crop, resize);
  return 16 / Math.min(1, Math.sqrt(sampleBudget() / Math.max(1, W * H)));
}

/** The Text Encode's width x height in this workflow, for sizing previews of
 *  what an edit samples; 1344 x 768 when there isn't one to read. */
function sampleBudget() {
  for (const n of allNodes()) {
    if (!/RefModTextEncode/.test(n.type || "")) continue;
    const w = +n.widgets?.find((x) => x.name === "width")?.value, h = +n.widgets?.find((x) => x.name === "height")?.value;
    if (w > 0 && h > 0) return w * h;
  }
  return 1344 * 768;
}

/** Checkpoints ComfyUI can see, SAM 3 ones first. */
async function samCheckpoints() {
  try {
    const info = await (await api.fetchApi("/object_info/CheckpointLoaderSimple")).json();
    const spec = info?.CheckpointLoaderSimple?.input?.required?.ckpt_name || [];
    const list = Array.isArray(spec[0]) ? spec[0] : (spec[1]?.options || []);
    return [...list].sort((a, b) => (/sam3/i.test(b) ? 1 : 0) - (/sam3/i.test(a) ? 1 : 0));
  } catch (e) { return []; }
}

/* The mask editor builds a clip's mask from a stack of layers, like an image
   editor's: new ones go on top, and each adds to or cuts from the layers
   below it. `layers` is in stack order, bottom first; the list shows it top
   first. The kinds: Auto Mask (SAM 3.1, run
   through the queue), keyframed ellipses, rectangles and polygons, and brush
   strokes. The layers are kept on the clip (mask_layers) and drawn here live;
   Apply these Changes has object_mask.compose_layers draw them into the one mask the
   edit uses. Everything is stored against the source frame (no crop, no
   mirror) in source seconds, like the dots always were. The shape keyframing
   follows BISAM20's Animated Mask Editor,
   https://github.com/BISAM20/ComfyUI-AnimatedMaskEditor
   (MIT License, Copyright (c) 2026 Bishoy Samaan). */

const LAYER_KIND = {
  auto: { badge: "Auto", color: "#3ec46d", label: "Auto Mask", name: "auto mask" },
  ellipse: { badge: "◯", color: "#9fe3f5", label: "Ellipse", name: "ellipse" },
  rect: { badge: "▭", color: "#9fe3f5", label: "Rectangle", name: "rectangle" },
  poly: { badge: "⬠", color: "#9fe3f5", label: "Polygon", name: "polygon" },
  brush: { badge: "✎", color: "#b48ce8", label: "Brush", name: "brush" },
  alpha: { badge: "▣", color: "#ED93B1", label: "Alpha mask", name: "alpha mask" },
};
const MOTION_HINT = {
  smooth: "Curves through each key without stopping. Best for following motion.",
  linear: "Constant speed, with a sharp turn at each key.",
  ease: "Slows into and out of every key. For things that start and stop.",
};
/** Whether a layer has anything to draw yet. */
const kindOf = (l) => l?.alpha ? LAYER_KIND.alpha : LAYER_KIND[l.kind];
const layerDraws = (l) => l.kind === "auto" ? !!l.result
  : l.kind === "brush" ? (l.strokes || []).some((s) => !s.erase) : sortedKeys(l).length > 0;
const ANIMATE_HINT = "To animate it, go to another frame and move, resize or turn it there.";
const isShape = (layer) => layer.kind === "ellipse" || layer.kind === "rect" || layer.kind === "poly";
const frameTime = (t) => Math.round(t * TRIM_FPS) / TRIM_FPS;
const sameFrame = (a, b) => Math.abs(a - b) < 0.5 / TRIM_FPS;
const clone = (v) => JSON.parse(JSON.stringify(v));
const layerId = () => `L${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

/** A shape layer's keys by time, one per time: object_mask._keys. */
function sortedKeys(layer) {
  const out = [];
  for (const k of [...(layer.keys || [])].sort((a, b) => a.t - b.t)) {
    if (out.length && Math.abs(k.t - out[out.length - 1].t) < 1e-6) out[out.length - 1] = k;
    else out.push(k);
  }
  return out;
}

/** get(key) at time t between keys, held before the first and after the
 *  last: the twin of object_mask._curve, so the preview is the saved mask. */
function keyCurve(keys, t, get, motion) {
  if (t <= keys[0].t) return get(keys[0]);
  if (t >= keys[keys.length - 1].t) return get(keys[keys.length - 1]);
  let i = 0;
  while (keys[i + 1].t <= t) i++;
  const a = keys[i], b = keys[i + 1], span = b.t - a.t, u = (t - a.t) / span;
  const va = get(a), vb = get(b);
  if (motion === "linear") return va + (vb - va) * u;
  if (motion === "ease") return va + (vb - va) * u * u * (3 - 2 * u);
  const p0 = keys[i - 1] || a, p3 = keys[i + 2] || b;
  const m1 = (vb - get(p0)) / (b.t - p0.t) * span, m2 = (get(p3) - va) / (p3.t - a.t) * span;
  const u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * va + (u3 - 2 * u2 + u) * m1 + (3 * u2 - 2 * u3) * vb + (u3 - u2) * m2;
}

/** A shape layer at time t, {x, y, w, h, rot} or {pts, rot} with `off`; null
 *  with no keys, and while hidden unless `hidden` asks for it anyway. */
function shapeAt(layer, t, hidden = false) {
  const keys = sortedKeys(layer);
  if (!keys.length) return null;
  let cur = keys[0];
  for (const k of keys) if (k.t <= t + 1e-6) cur = k;
  if (cur.off && !hidden) return null;
  const motion = MOTION_HINT[layer.motion] ? layer.motion : "smooth";
  const val = (get) => keyCurve(keys, t, get, motion);
  const rot = val((k) => k.rot || 0);
  if (layer.kind === "poly") {
    return { pts: keys[0].pts.map((_, i) => [val((k) => k.pts[i][0]), val((k) => k.pts[i][1])]), rot, off: !!cur.off };
  }
  return { x: val((k) => k.x), y: val((k) => k.y), w: val((k) => k.w), h: val((k) => k.h), rot, off: !!cur.off };
}

/** The stored part of a shape state, rounded. */
function shapeGeo(kind, s) {
  const r = (v) => +(+v).toFixed(5);
  return kind === "poly" ? { pts: s.pts.map((q) => [r(q[0]), r(q[1])]), rot: +(s.rot || 0).toFixed(3) }
    : { x: r(s.x), y: r(s.y), w: r(s.w), h: r(s.h), rot: +(s.rot || 0).toFixed(3) };
}

/** A shape's centre, half-size and angle in pixels of a W x H frame. A
 *  polygon turns about its bounding box's centre, as object_mask._outline. */
function shapeFrame(kind, s, W, H) {
  if (kind === "poly") {
    const xs = s.pts.map((q) => q[0] * W), ys = s.pts.map((q) => q[1] * H);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, rx: (x1 - x0) / 2, ry: (y1 - y0) / 2, a: s.rot * Math.PI / 180 };
  }
  return { cx: s.x * W, cy: s.y * H, rx: Math.abs(s.w) * W / 2, ry: Math.abs(s.h) * H / 2, a: s.rot * Math.PI / 180 };
}
const toPx = (f, lx, ly) => [f.cx + lx * Math.cos(f.a) - ly * Math.sin(f.a), f.cy + lx * Math.sin(f.a) + ly * Math.cos(f.a)];
function toLocal(f, px, py) {
  const dx = px - f.cx, dy = py - f.cy;
  return [dx * Math.cos(f.a) + dy * Math.sin(f.a), -dx * Math.sin(f.a) + dy * Math.cos(f.a)];
}

/** A shape's outline in pixels of a W x H frame: object_mask._outline. */
function shapeOutline(kind, s, W, H) {
  const f = shapeFrame(kind, s, W, H);
  const local = kind === "poly" ? s.pts.map((q) => [q[0] * W - f.cx, q[1] * H - f.cy])
    : kind === "ellipse" ? Array.from({ length: 96 }, (_, i) => [f.rx * Math.cos(2 * Math.PI * i / 96), f.ry * Math.sin(2 * Math.PI * i / 96)])
    : [[-f.rx, -f.ry], [f.rx, -f.ry], [f.rx, f.ry], [-f.rx, f.ry]];
  return local.map((q) => toPx(f, q[0], q[1]));
}

function pointInPoly(pts, x, y) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Distance from (x, y) to segment a-b, and how far along it the nearest point is. */
function toSegment(a, b, x, y) {
  const dx = b[0] - a[0], dy = b[1] - a[1], len = dx * dx + dy * dy;
  const u = len ? Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy) / len)) : 0;
  return { d: Math.hypot(x - (a[0] + u * dx), y - (a[1] + u * dy)), u };
}

/** Whether a brush stroke paints frame f: its own frame, from there on, or all. */
function strokeReaches(s, f) {
  const k = Math.round((s.time || 0) * TRIM_FPS);
  return s.reach === "all" || (s.reach === "forward" ? f >= k : f === k);
}

function strokePath(c, s, dx, dy, dw, dh) {
  const r = (s.r || 0.02) * dh;
  const pts = s.points || [];
  if (pts.length === 1) {
    c.beginPath(); c.arc(dx + pts[0].x * dw, dy + pts[0].y * dh, r, 0, 2 * Math.PI); c.fill();
    return;
  }
  c.lineWidth = 2 * r; c.lineCap = "round"; c.lineJoin = "round";
  c.beginPath();
  pts.forEach((q, i) => (i ? c.lineTo : c.moveTo).call(c, dx + q.x * dw, dy + q.y * dh));
  c.stroke();
}

class MaskMode {
  constructor(host) {
    this.host = host;
    const item = host.item;
    this.layers = clone(item.mask_layers || []);
    if (!this.layers.length) this.layers.push(this.newLayer("auto"));
    this.sel = this.layers[0].id;
    this.hover = null;
    this.dirty = false;
    this.undos = [];
    this.autokey = true;
    this.brush = { erase: false, size: 4, reach: "frame" };
    this.drawing = null;             // a polygon being clicked out: { layer, pts, t }
    this.drag = null;
    this.pointer = null;
    this.running = null;             // the Auto Mask layer whose SAM job is queued
    this.lastFrame = -1;
    this.composed = item.mask && item.mask_info?.sprite ? { file: item.mask, ...item.mask_info } : null;
    this.grow = Number.isFinite(+item.mask_grow) ? +item.mask_grow : 25;
    this.feather = Number.isFinite(+item.mask_feather) ? +item.mask_feather : 10;
    this.invert = !!item.mask_invert;
    this.cropOn = !!item.mask_crop;
    this.context = Number.isFinite(+item.mask_context) && +item.mask_context > 0 ? +item.mask_context : 1.75;
    this.keepAudio = item.keep_audio !== false;
    this.refStrength = Number.isFinite(+item.mask_ref_strength) && +item.mask_ref_strength > 0 ? +item.mask_ref_strength : 1;
    this.hide = ["blur", "invert", "blur_invert"].includes(item.mask_hide) ? item.mask_hide : "off";
    this.blur = Number.isFinite(+item.mask_blur) && +item.mask_blur > 0 ? +item.mask_blur : 24;
    this.cropOn = false;                                        // no crop to mask here: the whole frame is always sampled
    this.fillHoles = item.mask_fill_holes !== false;
    this.fill = FILLS.includes(item.mask_fill) ? item.mask_fill : "green";
    this.fillColour = /^#[0-9a-f]{6}$/i.test(item.mask_fill_colour || "") ? item.mask_fill_colour : "#808080";
    // Every layer has its own grow, feather, fill holes, invert and fill. A mask saved before that had one set for
    // the whole mask: hand it to each layer, so it looks the same until it is changed.
    if (item.mask && !(+item.mask_v >= 2)) {
      for (const l of this.layers) {
        if (l.grow !== undefined || l.to !== undefined) continue;
        Object.assign(l, { grow: this.grow, feather: this.feather, fill_holes: this.fillHoles, fill: this.fill, fill_colour: this.fillColour,
          invert: this.invert && this.layers.length === 1 });
      }
    }
    // The combined mask's own settings go on top of the layers'. They start at no effect.
    const wh = +item.mask_v >= 2 && item.mask_whole && typeof item.mask_whole === "object" ? item.mask_whole : {};
    this.grow = Math.max(0, +wh.grow || 0); this.feather = Math.max(0, +wh.feather || 0);
    this.invert = !!wh.invert; this.fillHoles = !!wh.fill_holes;
    this.strength = Math.round(savedStrength({ mask_whole: wh }) * 100);
    this.fit = savedFit({ mask_whole: wh });
    this.fill = FILLS.includes(wh.fill) ? wh.fill : "layers";
    this.fillColour = /^#[0-9a-f]{6}$/i.test(wh.fill_colour || "") ? wh.fill_colour : "#808080";
    this.redos = [];
    this.build();
    this.syncHide();
    const onTime = () => this.onTime();
    host.media.addEventListener("timeupdate", onTime);
    host.media.addEventListener("seeked", onTime);
    host.media.addEventListener("play", () => this.playLoop());
    this.loadCheckpoints();
  }

  build() {
    const h = this.host;
    // Outlines, handles, dots and strokes are drawn in the source frame's
    // coordinates and mirrored with the picture; the pointer lands on the
    // surface, which isn't mirrored (pos() turns it back).
    this.decor = el("canvas", { class: "gve-mkoverlay gve-mkdecor" });
    this.surface = el("div", { class: "gve-mkdots",
      onpointerdown: (e) => this.down(e), onpointermove: (e) => this.move(e),
      onpointerup: (e) => this.up(e),
      onpointerleave: () => { this.pointer = null; this.drawDecor(); },
      oncontextmenu: (e) => { e.preventDefault(); this.rightClick(e); } });
    h.cropBox.append(this.decor, this.surface);
    new ResizeObserver(() => this.drawDecor()).observe(h.cropBox);
    this.lane = el("div", { class: "gve-lyrlane" });
    h.bar.after(this.lane);
    h.overlay.addEventListener("mousedown", (e) => {
      if (!e.target.closest(".gve-lyrmenu, .gve-lyraddbtn, .gve-lyrmore")) this.hideMenus();
    });

    this.ckpt = el("select", { class: "gve-mkckpt", title: "The SAM 3.1 checkpoint in models/checkpoints",
      onchange: (e) => { try { localStorage.setItem(SAM_KEY, e.target.value); } catch (err) {} } });
    const addItem = (kind, title, help) => el("button", { class: "gve-lyrmenuitem",
      onclick: (e) => { e.stopPropagation(); this.addLayer(kind); } },
      el("span", {}, el("span", { style: { color: LAYER_KIND[kind].color } }, kind === "auto" ? "◉" : LAYER_KIND[kind].badge),
        ` ${title}`),
      el("i", {}, help));
    this.addMenu = el("div", { class: "gve-lyrmenu", hidden: true },
      addItem("auto", "Auto Mask with SAM", "Click on what you want masked and type what it is; SAM outlines it and follows it through the clip"),
      addItem("ellipse", "Ellipse", "Drag to draw; move or resize it on other frames to animate"),
      addItem("rect", "Rectangle", "Drag to draw; rotates and keys like the ellipse"),
      addItem("poly", "Polygon", "Click points; click the first point to close it"),
      addItem("brush", "Brush", "Paint by hand on a frame, a span or the whole clip"),
      el("button", { class: "gve-lyrmenuitem", onclick: (e) => { e.stopPropagation(); this.addAlpha(); } },
        el("span", {}, el("span", { style: { color: LAYER_KIND.alpha.color } }, "▣"), " Upload alpha mask"),
        el("i", {}, "A black-and-white mask video made somewhere else: white is what gets redone")));
    this.rowMenu = el("div", { class: "gve-lyrmenu gve-lyrrowmenu", hidden: true });
    this.layerList = el("div", { class: "gve-lyrlist" });
    this.panel = el("div", { class: "gve-lyrcard gve-lyrpanel" });
    this.side = el("div", { class: "gve-lyrside" },
      el("div", { class: "gve-lyrcard" },
        el("div", { class: "gve-lyrhead" },
          el("span", { class: "gve-lyrcap" }, "Layers"),
          el("span", { class: "gve-mkhint" }, "new ones on top"),
          el("span", { class: "gve-tmspace" }),
          el("button", { class: "gve-btn gve-sm on gve-lyraddbtn",
            onclick: (e) => { e.stopPropagation(); this.rowMenu.hidden = true; this.addMenu.hidden = !this.addMenu.hidden; } },
            "+ Add layer ▾")),
        this.layerList, this.addMenu, this.rowMenu,
        el("div", { class: "gve-lyrhelp" }, "Add puts a layer's area into the mask. Cut takes its area out of the layers below it. The eye switches a layer off without deleting it. Drag ⠇ to change the order. Hover a row to see its outline on the video.")),
      this.panel);

    // a number box with − and + beside it, like the Geiru Audio Splitter's clip length (no drag slider)
    const slider = (label, title, min, max, step, get, set, unit = "px", digits = 0) => {
      const val = el("span", { class: "gve-mkdim" }, unit);
      const put = (v) => {
        const n = Math.max(min, Math.min(max, Number.isFinite(v) ? v : get()));
        set(+n.toFixed(digits)); input.value = get().toFixed(digits);
        this.dirty = true; this.syncFoot();
      };
      const input = el("input", { type: "text", inputmode: "decimal", class: "gve-pmnum", value: get().toFixed(digits),
        onchange: (e) => put(parseFloat(e.target.value)),
        onkeydown: (e) => {
          e.stopPropagation();
          if (e.key === "Enter") e.target.blur();
          if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); put(get() + (e.key === "ArrowUp" ? step : -step)); }
        } });
      const pm = (text, d) => el("span", { class: "gve-pm", title: `${step}${unit} ${d < 0 ? "less" : "more"}`,
        onclick: (e) => { e.preventDefault(); e.stopPropagation(); put(get() + d * step); } }, text);
      return { el: el("span", { class: "gve-mklbl", title }, label, input, val, pm("−", -1), pm("+", 1)), input, val, unit, digits };
    };
    this.growS = slider("grow", "Widen the combined mask by this many pixels of the clip, on top of each layer's own grow. 0 = no extra. The node adds 36 pixels itself when it fits the mask to MiniMax (shown in magenta): see Latent mask settings.", 0, 300, 4,
      () => this.grow, (v) => { this.grow = v; this.refresh(); });
    this.featherS = slider("feather", "Soft edge on the modified_video output: the fills fade out over this width. For using the masked video as a reference. " +
      "It doesn't touch what MiniMax re-makes: that mask is always fully on or fully off. The preview doesn't show it.", 0, 150, 4,
      () => this.feather, (v) => { this.feather = v; });
    this.strengthS = slider("strength", "How strongly MiniMax re-makes the masked area. 100% = fully re-made (the normal mask). " +
      "Lower keeps part of the original picture there. 0% = the mask does nothing. The preview draws the mask fainter and shows the number when it's under 100%.",
      0, 100, 5, () => this.strength, (v) => { this.strength = v; this.refresh(); }, "%");
    this.contextS = slider("context", "How much of the surroundings the crop keeps around the mask. More matches the " +
      "lighting and colour better; less gives the masked area more detail.", 1.25, 3, 0.25,
      () => this.context, (v) => { this.context = v; this.refresh(); }, "×", 2);
    this.refS = slider("reference strength", "How strongly the cited clip is shown to the model. 1 is the clip as it " +
      "is. Lower mixes it toward a blurred copy: its colours and placement stay, its detail goes, so the model has to " +
      "generate the masked area instead of copying the clip back. Try 0.5 when an edit comes back unchanged.",
      0.2, 1, 0.05, () => this.refStrength, (v) => { this.refStrength = v; }, "", 2);
    this.hideSel = el("select", { class: "gve-mkckpt",
      onchange: (e) => { this.hide = e.target.value; this.dirty = true; this.syncHide(); this.syncFoot(); } },
      [["off", "unchanged"], ["blur", "blurred"], ["invert", "inverted"], ["blur_invert", "blurred and inverted"]].map(([v, t]) =>
        el("option", { value: v, selected: v === this.hide }, t)));
    // the slider covers 1-64; typing goes further, for big clips
    const setBlur = (v) => {
      const n = Math.round(v);
      this.blur = n >= 1 ? Math.min(256, n) : this.blur;      // a cleared or zero box keeps the last value
      blurRange.value = blurNum.value = this.blur;
      this.dirty = true; this.syncFoot();
    };
    const blurRange = el("input", { type: "range", hidden: true, min: 1, max: 64, step: 1, value: this.blur,
      oninput: (e) => setBlur(+e.target.value) });
    const blurNum = el("input", { type: "number", class: "gve-tmnum", min: 1, max: 256, step: 1, value: this.blur,
      onchange: (e) => setBlur(+e.target.value), onkeydown: (e) => { if (e.key === "Enter") e.target.blur(); } });
    this.blurS = { range: blurRange, num: blurNum, el: el("label", { class: "gve-mklbl", title: "How much the masked " +
      "area is blurred: the Gaussian radius, in pixels of the clip at the size it's sent, so a smaller size " +
      "setting makes the same number blur more. A few pixels soften what makes someone " +
      "recognisable while eyes, mouth and expression still read; 20 or more leaves only the silhouette and movement." },
      "blur", blurRange, blurNum, "px") };
    this.invertIn = el("input", { type: "checkbox", checked: this.invert,
      onchange: (e) => { this.invert = e.target.checked; this.dirty = true; this.syncCrop(); this.refresh(); } });
    this.cropIn = el("input", { type: "checkbox", checked: this.cropOn,
      onchange: (e) => { this.cropOn = e.target.checked; this.dirty = true; this.syncCrop(); this.refresh(); } });
    this.cropNote = el("span", { class: "gve-mkdim" });
    this.costEl = el("span", { class: "gve-mkdim", title: "The clip is also sent as a <Video N> reference for " +
      "the prompt to cite (“The target video is an edited version of <Video 1>”); this is what that costs. " +
      "With crop to mask, only the cropped area is sent." });
    this.status = el("div", { class: "gve-mkstatus" });
    this.unsaved = el("span", { class: "gve-mkunsaved" }, "● unsaved changes");
    this.useBtn = el("button", { class: "gve-btn gve-sm primary",
      title: "Save this mask onto the video. All the layers are joined into one mask, and the node uses it from the next run. The trim and crop you set on the other tab are saved too. The editor stays open.", onclick: () => this.use() }, "Apply these Changes");
    this.clearBtn = armTwice(el("button", { class: "gve-btn gve-sm gve-danger",
      title: "Take the saved mask off the video, so the node runs with no mask (click twice). Your layers stay here: Apply these Changes puts the mask back." }, "Remove mask from video"),
      "Click again to remove", () => this.clear());
    this.overBtn = armTwice(el("button", { class: "gve-btn gve-sm",
      title: "Delete every layer and put the mask settings back to their defaults (click twice). The mask already saved on the video stays until you press Apply these Changes. Undo brings the layers back." }, "Delete all layers"),
      "Click again to delete", () => this.startOver());
this.fillIn = el("input", { type: "checkbox", checked: this.fillHoles,
      onchange: (e) => { this.fillHoles = e.target.checked; this.dirty = true; this.syncFoot(); } });
    this.fillSel = el("select", { class: "gve-mkckpt",
      onchange: (e) => { this.fill = e.target.value; this.dirty = true; this.syncFill(); this.syncFoot(); this.redraw(); } },
      ["layers", ...FILLS].map((v) => el("option", { value: v, selected: v === this.fill }, v === "custom" ? "custom colour" : v === "layers" ? "each layer's own" : v)));
    this.fillPick = el("input", { type: "color", value: this.fillColour, title: "The custom colour",
      oninput: (e) => { this.fillColour = e.target.value; this.dirty = true; this.syncFill(); this.syncFoot(); this.redraw(); } });
    this.fillSwatch = el("span", { class: "gve-fillsw" });
    const job = (label, title, kind) => el("button", { class: "gve-btn gve-sm", title,
      onclick: async (e) => {
        if (kind !== "base" && this.needsSave()) { this.say("Press Apply these Changes first, so the file shows this mask.", true); return; }
        const b = e.currentTarget; b.disabled = true;
        try { this.say(await (kind === "clips" ? HOOKS.exportClips : HOOKS.exportVideo)(kind, (t) => this.say(t))); }
        catch (err) { this.say(err.message, true); }
        finally { b.disabled = false; }
      } }, label);
    // the combined mask's settings: their own box, which sits under the transport buttons beside the layers
    this.wholeBox = el("div", { class: "gve-lyrcard gve-wholebox" },
      el("div", { class: "gve-tmfoot" },
        el("span", { class: "gve-lyrcap" }, "Mask settings"),
        el("span", { class: "gve-mkhint" }, "for the combined mask, on top of each layer's own settings")),
      el("div", { class: "gve-tmfoot" }, this.growS.el, this.featherS.el, this.strengthS.el,
        el("label", { class: "gve-mklbl", title: "Fill any holes inside the combined mask, on every frame. Done when you press Apply these Changes, so the preview doesn't show it." }, this.fillIn, "fill holes"),
        el("label", { class: "gve-mklbl", title: "Flip the combined mask: what the layers cover is kept and everything else is re-made." }, this.invertIn, "invert"),
        el("label", { class: "gve-mklbl", title: "One fill for everything in the modified_video output, in place of each layer's own fill. Leave it on each layer's own to use the layers' fills." },
          "mask fill", this.fillSel), this.fillPick, this.fillSwatch,
        el("button", { class: "gve-btn", title: "How the node cleans the finished mask, grows it and fits it to MiniMax H3's latent. The defaults are right for most masks.",
          onclick: () => this.openFit() }, "Latent mask settings"),
        el("label", { class: "gve-mklbl", title: "Off: the mask in its own shape. On: the blocked mask that is sent to the sampler. MiniMax reads its mask in 32-pixel blocks, so the grown mask is rounded out to whole blocks. Close to what is sent: specks are also cleaned off, and it reaches a few frames earlier and later. Only changes what you see." },
          this.pixelIn = el("input", { type: "checkbox", onchange: () => {
            const h = this.host; h.showRegen = this.pixelIn.checked;
            if (h.showRegen && !h.shown?.mask) h.views[h.tab] = { ...h.views[h.tab], mask: true };       // there has to be something to see
            h.refreshMaskLayer();
          } }), "Show Latent Pixel Mask")));
    this.pixelIn.checked = !!this.host.showRegen;
    // the buttons (and what they report) sit under the mask settings box, not along the bottom
    this.actBox = el("div", { class: "gve-mkui gve-actbox" },
      el("div", { class: "gve-tmfoot act" },
        job("Export masked video", "Save the kept video with the masked areas filled in, the same as the node's modified_video output. " +
          "Goes to output/geiru_video_exports/.", "masked"),
        job("Export masked clips", "Cut every clip, like Split and save on the node, but with the masked areas filled in. " +
          "Uses the node's clip length, overlap and split name. Goes to output/prepped_video/<split_name>_masked/.", "clips"),
        this.overBtn, this.clearBtn,
        el("span", { class: "gve-tmspace" }),
        this.useBtn,
        el("button", { class: "gve-btn gve-sm", title: "Close the editor", onclick: () => h.tryClose() }, "Close")),
      this.status);
    // the how-to lines: their own box under the buttons
    this.bottom = el("div", { class: "gve-lyrcard gve-helpbox" },
      el("div", { class: "gve-mkhelp" },
        "Only the masked area is re-made. In your prompt, describe the finished clip, including what the masked area becomes. Don't name what you removed."),
      el("div", { class: "gve-mkhelp" }, "Click and drag on the video to edit the selected layer \u00b7 Del removes the key at the playhead \u00b7 " +
        "Enter closes a polygon \u00b7 Esc cancels"));
    this.side.append(this.bottom);                    // on the right, under the layer's own panel
    this.syncFill();
    this.syncCrop();
    this.renderAll();
  }

  /* ---- the layers ---------------------------------------------------- */

  selected() { return this.layers.find((l) => l.id === this.sel) || null; }

  now() { return this.host.media?.currentTime || 0; }

  pushUndo() {
    this.undos.push(JSON.stringify({ layers: this.layers, sel: this.sel }));
    if (this.undos.length > 60) this.undos.shift();
    this.redos = [];
    this.syncUndo?.();
  }

  redo() {
    const next = (this.redos || []).pop();
    if (!next) { this.say("Nothing to redo."); return; }
    this.undos.push(JSON.stringify({ layers: this.layers, sel: this.sel }));
    const s = JSON.parse(next);
    this.layers = s.layers; this.sel = s.sel; this.drawing = null;
    this.dirty = true;
    this.renderAll(); this.redraw(); this.syncUndo?.();
    this.say("Redone.");
  }

  undo() {
    const last = this.undos.pop();
    if (!last) { this.say("Nothing to undo."); return; }
    (this.redos = this.redos || []).push(JSON.stringify({ layers: this.layers, sel: this.sel }));
    this.syncUndo?.();
    const s = JSON.parse(last);
    this.layers = s.layers; this.sel = s.sel; this.drawing = null;
    this.dirty = true;
    this.renderAll(); this.redraw();
    this.say("Undone.");
  }

  /** A change to the layers: undoable, unsaved until Apply these Changes. */
  change(fn) {
    this.pushUndo();
    fn();
    this.dirty = true;
    this.renderAll();
    this.redraw();
  }

  select(id) {
    this.sel = id; this.drawing = null;
    this.renderAll(); this.drawDecor();
  }

  /** An empty layer of `kind`, numbered after the others of its kind. */
  newLayer(kind) {
    const n = this.layers.filter((l) => l.kind === kind).length;
    const layer = { id: layerId(), kind, name: LAYER_KIND[kind].name + (n ? ` ${n + 1}` : ""), mode: "add", visible: true,
      to: "both", grow: 0, feather: 0, fill_holes: false, invert: false, fill: "green", fill_colour: "#808080" };
    if (kind === "auto") Object.assign(layer, { text: "", marks: [], runMode: "replace", everyFrame: false });
    else if (kind === "brush") layer.strokes = [];
    else Object.assign(layer, { keys: [], motion: "smooth" });
    return layer;
  }

  addLayer(kind) {
    const layer = this.newLayer(kind);
    this.hideMenus();
    this.change(() => { this.layers.push(layer); this.sel = layer.id; this.drawing = null; });
    this.say({
      auto: "Left-click what you want masked, type what it is, then Run Auto.",
      ellipse: "Drag on the video to draw the ellipse.", rect: "Drag on the video to draw the rectangle.",
      poly: "Click points on the video; click the first point (or press Enter) to close the polygon.",
      brush: "Paint on the video.",
    }[kind]);
  }

  hideMenus() { this.addMenu.hidden = true; this.rowMenu.hidden = true; }

  openRowMenu(layer, btn) {
    this.addMenu.hidden = true;
    const item = (label, fn) => el("button", { class: "gve-lyrmenuitem",
      onclick: (e) => { e.stopPropagation(); this.hideMenus(); fn(); } }, el("span", {}, label));
    setKids(this.rowMenu, [
      item("Rename", () => { this.select(layer.id); this.nameInput?.focus(); this.nameInput?.select(); }),
      item("Duplicate", () => this.change(() => {
        const copy = { ...clone(layer), id: layerId(), name: `${layer.name} copy` };
        this.layers.splice(this.layers.indexOf(layer) + 1, 0, copy);
        this.sel = copy.id;
      })),
      item("Delete", () => this.change(() => {
        const i = this.layers.indexOf(layer);
        this.layers.splice(i, 1);
        if (!this.layers.length) this.layers.push(this.newLayer("auto"));
        this.sel = (this.layers[i] || this.layers[i - 1]).id;
      })),
    ]);
    const card = this.layerList.parentElement.getBoundingClientRect(), r = btn.getBoundingClientRect();
    this.rowMenu.style.top = `${r.bottom - card.top + 2}px`;
    this.rowMenu.hidden = false;
  }

  /** Drag a row by its grip to reorder. */
  reorderStart(e, layer) {
    e.preventDefault(); e.stopPropagation();
    const shown = [...this.layers].reverse();       // the list's order, top first
    const from = shown.indexOf(layer);
    let to = from;
    const rows = [...this.layerList.children];
    const move = (ev) => {
      to = rows.findIndex((r) => ev.clientY < r.getBoundingClientRect().top + r.getBoundingClientRect().height / 2);
      if (to < 0) to = rows.length;
      rows.forEach((r, i) => { r.classList.toggle("drop", i === to); r.classList.toggle("dropafter", to === rows.length && i === rows.length - 1); });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      rows.forEach((r) => r.classList.remove("drop", "dropafter"));
      const at = to > from ? to - 1 : to;
      if (at !== from) this.change(() => { shown.splice(from, 1); shown.splice(at, 0, layer); this.layers = shown.reverse(); });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
  }

  subText(layer) {
    const k = kindOf(layer).label;
    if (layer.alpha) return `${k} · ${layer.alphaName || "mask video"}` + (layer.result_info ? ` · on ${layer.result_info.hit} of ${layer.result_info.frames}` : "");
    if (layer.kind === "auto") {
      const dots = (layer.marks || []).filter((m) => m.positive.length).length;
      if (layer.result_info) return `${k} · found on ${layer.result_info.hit} of ${layer.result_info.frames}` +
        (layer.stale ? " · run again" : "");
      return `${k} · ` + (dots ? `dots on ${dots} frame${dots === 1 ? "" : "s"} · not run yet` : "no dots yet");
    }
    if (layer.kind === "brush") {
      const s = layer.strokes || [];
      const frames = new Set(s.map((q) => Math.round(q.time * TRIM_FPS))).size;
      return s.length ? `${k} · ${s.length} stroke${s.length === 1 ? "" : "s"} on ${frames} frame${frames === 1 ? "" : "s"}`
        : `${k} · no strokes yet`;
    }
    const keys = sortedKeys(layer);
    if (!keys.length) return `${k} · draw it on the video`;
    const hidden = keys.filter((q) => q.off).length;
    return `${k} · ` + (layer.kind === "poly" ? `${keys[0].pts.length} points · ` : "") +
      `${keys.length} key${keys.length === 1 ? "" : "s"}` + (hidden ? ` · ${hidden} hidden` : "") +
      ` · ${layer.motion || "smooth"}`;
  }

  renderAll() {
    this.renderLayers();
    this.renderPanel();
    this.renderLane();
    this.syncFoot();
  }

  renderLayers() {
    setKids(this.layerList, [...this.layers].reverse().map((layer) => {
      const k = kindOf(layer), on = layer.id === this.sel, shown = layer.visible !== false;
      const more = el("button", { class: "gve-lyrmore", title: "Rename, duplicate or delete",
        onclick: (e) => { e.stopPropagation(); this.openRowMenu(layer, more); } }, "⋯");
      const row = el("div", { class: "gve-lyrrow" + (on ? " sel" : "") + (shown ? "" : " off"),
        onmouseenter: () => { this.hover = layer.id; row.classList.add("hov"); this.drawDecor(); },
        onmouseleave: () => { if (this.hover === layer.id) this.hover = null; row.classList.remove("hov"); this.drawDecor(); } },
        el("button", { class: "gve-lyreye", title: shown ? "Leave this layer out of the mask" : "Put this layer back in the mask",
          onclick: (e) => { e.stopPropagation(); this.change(() => { layer.visible = !shown; }); } },
          shown ? "◉" : "○"),
        el("span", { class: "gve-lyrbadge", style: { color: k.color } }, k.badge),
        el("button", { class: "gve-lyrname", onclick: () => this.select(layer.id),
          ondblclick: () => { this.nameInput?.focus(); this.nameInput?.select(); } },
          el("b", {}, layer.name), el("i", {}, this.subText(layer) + (layer.to === "latent" ? " · latent mask only" : layer.to === "video" ? " · masked video only" : ""))),
        el("span", { class: "gve-seg gve-addcut" },
          el("button", { class: "add" + (layer.mode !== "cut" ? " on" : ""), title: "Add: this layer's area is part of the mask.",
            onclick: (e) => { e.stopPropagation(); if (layer.mode === "cut") this.change(() => { layer.mode = "add"; }); } }, "Add"),
          el("button", { class: "cut" + (layer.mode === "cut" ? " on" : ""), title: "Cut: this layer's area is removed from the layers below it.",
            onclick: (e) => { e.stopPropagation(); if (layer.mode !== "cut") this.change(() => { layer.mode = "cut"; }); } }, "Cut")),
        el("span", { class: "gve-lyrgrip", title: "Drag to reorder", onpointerdown: (e) => this.reorderStart(e, layer) }, "⠇"),
        more);
      if (this.hover === layer.id) row.classList.add("hov");
      return row;
    }));
  }

  renderPanel() {
    this.host.paintClips?.();
    const layer = this.selected();
    this.keyChips = []; this.hereSeg = null; this.rotInput = null; this.rotBox = null; this.goBtn = null; this.scopeNote = null;
    const k = kindOf(layer);
    this.nameInput = el("input", { type: "text", class: "gve-mktext gve-lyrnamein", value: layer.name, "aria-label": "Layer name",
      onchange: (e) => { const v = e.target.value.trim(); if (v && v !== layer.name) this.change(() => { layer.name = v; }); } });
    const head = el("div", { class: "gve-lyrhead" },
      el("span", { class: "gve-lyrbadge", style: { color: k.color } }, k.badge),
      this.nameInput,
      el("span", { class: "gve-mkdim" }, `${k.label} layer`),
      el("span", { class: "gve-tmspace" }),
      el("span", { class: "gve-seg gve-addcut" },
        el("button", { class: "add" + (layer.mode !== "cut" ? " on" : ""),
          onclick: () => { if (layer.mode === "cut") this.change(() => { layer.mode = "add"; }); } }, "Add"),
        el("button", { class: "cut" + (layer.mode === "cut" ? " on" : ""),
          onclick: () => { if (layer.mode !== "cut") this.change(() => { layer.mode = "cut"; }); } }, "Cut")));
    const body = layer.kind === "auto" ? this.autoPanel(layer) : layer.kind === "brush" ? this.brushPanel(layer)
      : this.shapePanel(layer);
    setKids(this.panel, [head, ...body, this.dressPanel(layer)]);
    this.syncHere();
  }

  /** The layer's own settings: where it goes, and its grow, feather, fill holes, invert and mask fill. */
  dressPanel(layer) {
    const to = layer.to === "latent" || layer.to === "video" ? layer.to : "both", cut = layer.mode === "cut";
    const fill = FILLS.includes(layer.fill) ? layer.fill : "green";
    const colour = /^#[0-9a-f]{6}$/i.test(layer.fill_colour || "") ? layer.fill_colour : "#808080";
    const seg = el("span", { class: "gve-seg gve-toseg" }, [
      ["both", "both", "This layer goes into the latent mask (what MiniMax re-makes) and into the modified_video output."],
      ["latent", "latent mask only", "This layer only goes into the latent mask: MiniMax re-makes this area, and the modified_video output is left clean here."],
      ["video", "masked video only", "This layer only covers the modified_video output. MiniMax keeps this area as filmed."],
    ].map(([v, text, title]) => el("button", { class: v === to ? "on" : "", title,
      onclick: () => { if (v !== to) this.change(() => { layer.to = v; }); } }, text)));
    const num = (label, key, max, title, off) => {
      const box = pmBox({ value: Math.max(0, +layer[key] || 0), min: 0, max, step: 4, unit: "px", label,
        before: () => this.pushUndo(),
        onset: (v) => { layer[key] = v; this.dirty = true; this.redraw(); this.syncFoot(); } });
      box.input.disabled = !!off;
      return el("label", { class: "gve-mklbl" + (off ? " gve-off" : ""), title }, label, box.el);
    };
    const check = (label, key, title) => el("label", { class: "gve-mklbl", title },
      el("input", { type: "checkbox", checked: !!layer[key], onchange: (e) => this.change(() => { layer[key] = e.target.checked; }) }), label);
    const noFill = cut || to === "latent";
    const sel = el("select", { class: "gve-mkckpt", disabled: noFill,
      onchange: (e) => this.change(() => { layer.fill = e.target.value; }) },
      FILLS.map((v) => el("option", { value: v, selected: v === fill }, v === "custom" ? "custom colour" : v)));
    const pick = el("input", { type: "color", value: colour, title: "The custom colour", disabled: noFill,
      style: { display: fill === "custom" ? "" : "none" },
      onchange: (e) => this.change(() => { layer.fill_colour = e.target.value; }) });
    const sw = el("span", { class: "gve-fillsw", title: fill === "blurred" ? "blurred" : fillCss(fill, colour) });
    sw.style.background = fill === "blurred" ? "repeating-linear-gradient(45deg,#666 0 3px,#999 3px 6px)" : fillCss(fill, colour);
    return el("div", { class: "gve-lyrset" },
      el("div", { class: "gve-lyrrowctl" }, el("span", { class: "gve-lyrcap" }, "Layer settings"),
        el("span", { class: "gve-mkhint" }, "goes to"), seg),
      el("div", { class: "gve-lyrrowctl" },
        num("grow", "grow", 300, "Widen this layer by this many pixels of the clip, so edges and shadows are covered too. 0 = as drawn."),
        num("feather", "feather", 150, "Soft edge on the modified_video output: this layer's fill fades out over this width. 0 = a hard edge. " +
          "It doesn't touch what MiniMax re-makes: that mask is always fully on or fully off. The preview doesn't show it.",
          cut || to === "latent"),
        check("fill holes", "fill_holes", "Fill any holes inside this layer, on every frame. Done when you press Apply these Changes, so the preview doesn't show it."),
        check("invert", "invert", "Flip this layer: everything except its shape. Use it to keep a person and change the background.")),
      el("div", { class: "gve-lyrrowctl" + (noFill ? " gve-off" : "") },
        el("label", { class: "gve-mklbl", title: "What covers this layer's area in the modified_video output. Where layers overlap, the top one wins." },
          "mask fill", sel), pick, sw,
        el("span", { class: "gve-mkhint" }, "for the modified_video output")));
  }

  /** Upload alpha mask: pick a black-and-white mask video; it becomes a layer like an Auto Mask's result. */
  addAlpha() {
    this.hideMenus();
    const pick = el("input", { type: "file", accept: "video/*,.mp4,.mov,.mkv,.webm,.avi" });
    pick.onchange = async () => {
      const file = pick.files?.[0];
      if (!file) return;
      const n = this.layers.filter((l) => l.alpha).length;
      const layer = { id: layerId(), kind: "auto", alpha: true, name: "Alpha mask" + (n ? ` ${n + 1}` : ""), mode: "add", visible: true,
        to: "both", grow: 0, feather: 0, fill_holes: false, invert: false, fill: "green", fill_colour: "#808080",
        text: "", marks: [], alphaName: file.name, alphaInvert: false, alphaThreshold: 0.5, alphaGrow: 0 };
      this.say(`Uploading ${file.name}…`);
      try {
        layer.alphaFile = await HOOKS.upload(file, "geiru_video/mask_videos");
        this.change(() => { this.layers.push(layer); this.sel = layer.id; this.drawing = null; });
        await this.readAlpha(layer);
      } catch (err) { this.say(`Couldn't load the mask video: ${err.message}`, true); }
    };
    pick.click();
  }

  /** Read (or re-read) an alpha mask layer's video into its mask. */
  async readAlpha(layer) {
    const h = this.host;
    if (this.running) return;
    this.running = layer.id; this.renderPanel();
    this.say("Reading the mask video…");
    try {
      const r = await postApi("/minimax_h3/alpha", { headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clip: h.item.file, alpha: layer.alphaFile, start: +h.start.toFixed(3),
          end: h.end >= h.dur - 0.05 ? 0 : +h.end.toFixed(3), rotate: h.rotate || 0, mirror: !!h.mirror, crop: h.crop || null,
          invert: !!layer.alphaInvert, threshold: +layer.alphaThreshold || 0.5, grow: +layer.alphaGrow || 0 }) });
      const d = await r.json();
      if (!r.ok || d.ok === false) throw new Error(d.error || `HTTP ${r.status}`);
      const target = this.layers.find((l) => l.id === layer.id);
      if (!target) return;
      const info = d.mask;
      Object.assign(target, { result: info.file, stale: false,
        result_info: { hit: info.hit, frames: info.frames, how: info.how, sprite: info.sprite } });
      this.dirty = true;
      this.say(`${target.name}: white on ${info.hit} of ${info.frames} frames. Scrub to check it, then Apply these Changes.`);
    } catch (err) {
      this.say(`Couldn't read the mask video: ${err.message}`, true);
    } finally {
      this.running = null; this.renderAll(); this.redraw();
    }
  }

  alphaPanel(layer) {
    const stale = () => { layer.stale = true; this.dirty = true; this.syncFoot(); this.renderPanel(); };
    const num = (label, title, key, min, max, step) => el("label", { class: "gve-mklbl", title }, label,
      el("input", { type: "number", class: "gve-tmnum", min, max, step, value: layer[key],
        onchange: (e) => { layer[key] = Math.min(max, Math.max(min, +e.target.value || 0)); stale(); },
        onkeydown: (e) => { if (e.key === "Enter") e.target.blur(); } }));
    const info = layer.result_info;
    return [
      el("div", { class: "gve-lyrhelp" }, "Load a mask you made in another program, like After Effects: a black-and-white video where white is the part to re-make. To make one that lines up, press Export base video, draw your mask on that file, then load the result here."),
      el("div", { class: "gve-lyrrowctl" }, el("span", { class: "gve-mkdim" }, layer.alphaName || "mask video")),
      el("div", { class: "gve-lyrrowctl" },
        el("label", { class: "gve-mklbl", title: "Swap black and white. Use it when your mask video is black on the part to re-make." },
          el("input", { type: "checkbox", checked: !!layer.alphaInvert, onchange: (e) => { layer.alphaInvert = e.target.checked; stale(); } }), "invert"),
        num("threshold", "How bright a pixel must be to count as white, from 0.05 to 0.95", "alphaThreshold", 0.05, 0.95, 0.05),
        num("grow", "Widen the white area by this many pixels of the mask video", "alphaGrow", 0, 256, 1)),
      el("div", { class: "gve-lyrrowctl" },
        el("button", { class: "gve-btn gve-mkgo", disabled: !!this.running, title: "Read the mask video again. Do this after changing these settings, or the trim or crop.", onclick: () => this.readAlpha(layer) },
          this.running === layer.id ? "Reading…" : "↻ Read mask video")),
      el("div", { class: "gve-mkdim" }, info ? `White on ${info.hit} of ${info.frames} frames (${info.how}).` : "Not read yet."),
      layer.stale && layer.result ? el("div", { class: "gve-lyrstale" }, "Settings changed since it was read: press Read mask video to update this layer.") : null,
    ];
  }

  autoPanel(layer) {
    if (layer.alpha) return this.alphaPanel(layer);
    const h = this.host;
    const text = el("input", { type: "text", class: "gve-mktext", value: layer.text || "",
      placeholder: "what it is, e.g. phone, the man, his jacket", "aria-label": "What it is",
      oninput: (e) => { layer.text = e.target.value; if (layer.result) layer.stale = true; this.dirty = true; this.syncFoot(); },
      onchange: () => { this.renderLayers(); },
      onkeydown: (e) => { if (e.key === "Enter") this.run(layer); } });
    const mode = layer.result ? (layer.runMode || "replace") : "replace";
    const modes = el("span", { class: "gve-mkmode" },
      [["replace", "Replace", "What SAM finds becomes this layer's mask"],
        ["add", "Add", "What SAM finds is added to this layer's mask — e.g. dot the shirt under the jacket"],
        ["subtract", "Cut", "What SAM finds is cut out of this layer's mask — e.g. dot a strap it shouldn't include"]]
        .map(([m, t, title]) => el("button", { class: "gve-btn gve-sm" + (mode === m ? " on" : ""),
          disabled: m !== "replace" && !layer.result,
          title: m !== "replace" && !layer.result ? "Needs a result first: run it once, then add to it or cut from it" : title,
          onclick: () => { layer.runMode = m; this.renderPanel(); } }, t)));
    const marks = [...(layer.marks || [])].sort((a, b) => a.time - b.time);
    const chips = this.keyChips = marks.map((m) => el("span", { class: "gve-mkmark" + (m.positive.length ? "" : " bad"),
      title: m.positive.length ? "Go to this frame" : "No green dot here: this frame is skipped until it has one",
      dataset: { t: String(m.time) }, onclick: () => h.seek(m.time) },
      `${m.time.toFixed(2)}s`, el("b", { class: "pos" }, ` ●${m.positive.length}`),
      m.negative.length ? el("b", { class: "neg" }, ` ●${m.negative.length}`) : null,
      el("span", { class: "gve-mkmarkx", title: "Remove this frame's dots",
        onclick: (e) => { e.stopPropagation(); this.change(() => { layer.marks = layer.marks.filter((q) => q !== m); if (layer.result) layer.stale = true; }); } },
        "✕")));
    const info = layer.result_info;
    return [
      el("div", { class: "gve-lyrhelp" }, "Left-click what you want masked (a green dot) on a frame where it's clearly " +
        "visible, and right-click anything that shouldn't be included (a red dot). Click a dot to remove it. You can " +
        "dot several frames: if the mask drifts later in the video, add a dot there and run again. Only the kept range is masked. " +
        "SAM runs on one clip at a time (with its overlap frames); where two clips overlap, both masks are laid on top of each other."),
      el("div", { class: "gve-lyrrowctl" }, text,
        this.running === layer.id
          ? el("button", { class: "gve-btn gve-mkgo gve-mkstop", disabled: !!this.stopping,
              title: "Stop this Auto Mask run: it is taken out of ComfyUI's queue, or stopped if it has started. Nothing else in the queue is touched.",
              onclick: () => this.stopRun() }, this.stopping ? "Stopping…" : "■ Stop")
          : (this.goBtn = el("button", { class: "gve-btn gve-mkgo", disabled: !!this.running, onclick: () => this.run(layer) }, this.runLabel(layer)))),
      el("div", { class: "gve-lyrrowctl" }, el("span", { class: "gve-mklbl" }, "Run on:"),
        el("span", { class: "gve-seg gve-motionseg" },
          ...[["all", "Whole video", "Every clip. The whole mask is made again."],
              ["one", "This clip", "Only the clip under the playhead. The other clips keep their mask. With a dot in this clip SAM starts from the dot; without one it carries on from the mask next to it."],
              ["rest", "From here to the end", "The clip under the playhead and every clip after it. Use it when the mask drifted from here on."]]
            .map(([v, label, title]) => el("button", { class: (layer.runScope || "all") === v ? "on" : "", title,
              onclick: () => { layer.runScope = v; this.renderPanel(); this.host.paintClips?.(); } }, label))),
        (this.scopeNote = el("span", { class: "gve-mkhint" }, this.scopeText(layer)))),
      el("div", { class: "gve-lyrrowctl" }, el("span", { class: "gve-mklbl" }, "When I run Auto:"), modes,
        (layer.runScope || "all") !== "all" ? el("span", { class: "gve-mkhint" }, "(inside the clips that run)") : null),
      el("div", { class: "gve-lyrrowctl" }, marks.length ? el("span", { class: "gve-mkdim" }, "dots on") : null, ...chips,
        el("span", { class: "gve-tmspace" }),
        el("button", { class: "gve-btn gve-sm", title: "Remove the dots on the frame shown",
          onclick: () => this.change(() => { layer.marks = (layer.marks || []).filter((q) => !sameFrame(q.time, frameTime(this.now()))); if (layer.result) layer.stale = true; }) }, "Clear this frame"),
        el("button", { class: "gve-btn gve-sm", title: "Remove the dots on every frame",
          onclick: () => this.change(() => { layer.marks = []; if (layer.result) layer.stale = true; }) }, "Clear all dots")),
      el("div", { class: "gve-lyrrowctl" },
        el("label", { class: "gve-mklbl", title: "The most things SAM follows at once when it searches by word. 0 = no limit (up to 64). Type a number to cap it." }, "max objects",
          el("input", { type: "number", class: "gve-tmnum", min: 0, max: 64, step: 1, value: layer.maxObjects ?? 0,
            onchange: (e) => { layer.maxObjects = Math.min(64, Math.max(0, Math.round(+e.target.value || 0))); e.target.value = layer.maxObjects;
              if (layer.result) layer.stale = true; this.dirty = true; this.syncFoot(); },
            onkeydown: (e) => { if (e.key === "Enter") e.target.blur(); } })),
        el("label", { class: "gve-mklbl", title: "Which of the things found by word to keep, like 0,2,3. Empty = all of them. 0 is the first one. Use it when several people are in the shot and you want one." },
          "object index",
          el("input", { type: "text", class: "gve-mktext", style: { width: "7em", flex: "0 0 auto" }, value: layer.objectIndex || "", placeholder: "all",
            oninput: (e) => { layer.objectIndex = e.target.value.replace(/[^0-9,\s]/g, ""); if (layer.result) layer.stale = true; this.dirty = true; this.syncFoot(); },
            onkeydown: (e) => { if (e.key === "Enter") e.target.blur(); } }))),
      el("div", { class: "gve-lyrrowctl" },
        el("label", { class: "gve-mklbl", title: "Shrink the video before SAM looks at it, so its longest side is this many pixels. " +
            "A smaller picture loads faster and needs less memory. The mask comes out a little blockier, which rarely matters: " +
            "H3 works in 32-pixel blocks anyway, and grow covers the edge." }, "resize longest to",
          el("select", { class: "gve-mkckpt", style: { width: "auto", flex: "0 0 auto" },
            onchange: (e) => { layer.samSize = +e.target.value || 0; if (layer.result) layer.stale = true; this.dirty = true; this.syncFoot(); } },
            [[0, "full size (1008 px)"], [768, "768 px"], [640, "640 px"], [512, "512 px"], [384, "384 px"], [256, "256 px"]]
              .map(([v, t]) => el("option", { value: v, selected: (+layer.samSize || 0) === v }, t))),
          el("span", { class: "gve-mkhint" }, "before running Auto Mask"))),
      el("label", { class: "gve-mklbl", title: "With dots and a word: also search for the word on every frame, and use that wherever the tracking lost the thing, such as after a cut. It can grab look-alikes, and it is slower." },
        el("input", { type: "checkbox", checked: !!layer.everyFrame,
          onchange: (e) => { layer.everyFrame = e.target.checked; if (layer.result) layer.stale = true; this.dirty = true; this.renderAll(); } }),
        "Look for it by name on every frame"),
      el("label", { class: "gve-mklbl", title: "The SAM 3.1 checkpoint Auto Mask runs with (from models/checkpoints)" },
        "Auto model", this.ckpt),
      el("div", { class: "gve-mkdim" }, info ? `Found on ${info.hit} of ${info.frames} frames (${info.how}).` : "Not run yet."),
      layer.stale && layer.result ? el("div", { class: "gve-lyrstale" }, "Dots or name changed since the last run: Run " +
        "Auto to update this layer. Until then it keeps its last result.") : null,
    ];
  }

  shapePanel(layer) {
    const keys = sortedKeys(layer);
    if (!keys.length) {
      return [el("div", { class: "gve-lyrhelp" }, layer.kind === "poly"
        ? "Click points on the video; click the first point, or press Enter, to close the polygon. Esc cancels."
        : `Drag on the video to draw the ${LAYER_KIND[layer.kind].name}; a click makes a round one.`)];
    }
    this.keyChips = keys.map((q) => {
      const chip = el("span", { class: "gve-kchip" + (q.off ? " off" : ""), title: "Go to this key",
        onclick: () => this.host.seek(q.t) },
        el("span", { class: "gve-kglyph" }, q.off ? "◇" : "◆"), ` ${q.t.toFixed(2)} s${q.off ? " hidden" : ""}`,
        el("span", { class: "gve-mkmarkx", title: "Delete this key",
          onclick: (e) => { e.stopPropagation(); this.deleteKey(layer, q.t); } }, "✕"));
      chip.dataset.t = String(q.t);
      return chip;
    });
    this.hereSeg = el("span", { class: "gve-seg gve-shownseg" },
      el("button", { class: "shown", onclick: () => this.setShown(layer, true) }, "Shown"),
      el("button", { class: "gve-hid", onclick: () => this.setShown(layer, false) }, "Hidden"));
    const motion = MOTION_HINT[layer.motion] ? layer.motion : "smooth";
    this.rotBox = pmBox({ value: 0, min: -180, max: 180, step: 1, unit: "°", label: "Rotation",
      before: () => this.pushUndo(),
      onset: (v) => {
        this.editShape(layer, frameTime(this.now()), (s) => ({ ...s, rot: v }));
        this.dirty = true; this.redraw(); this.renderLane(); this.syncFoot();
      } });
    this.rotInput = this.rotBox.input;
    return [
      el("div", { class: "gve-lyrrowctl" }, el("span", { class: "gve-lyrcap" }, "Keyframes"), ...this.keyChips),
      el("div", { class: "gve-lyrrowctl" },
        el("button", { class: "gve-btn gve-sm", title: "Add a keyframe here: the shape will be exactly like this on this frame.", onclick: () => this.addKey(layer) },
          "◆ Key this frame"),
        el("button", { class: "gve-btn gve-sm", title: "Delete the keyframe on this frame  (Del)",
          onclick: () => this.deleteKey(layer, frameTime(this.now())) }, "Delete this key"),
        el("span", { class: "gve-mkhint" }, "At this frame:"), this.hereSeg),
      el("label", { class: "gve-mklbl", title: "Off: moving, resizing or turning the shape changes it on every keyframe at once." },
        el("input", { type: "checkbox", checked: this.autokey, onchange: (e) => { this.autokey = e.target.checked; } }),
        "Auto-key: moving, resizing or hiding it on a frame keys it"),
      el("div", { class: "gve-lyrhelp" }, "A Hidden keyframe takes the shape out of the mask from that frame until the next Shown keyframe. Use it for things that leave the picture and come back, like across a cut. Hidden keyframes are orange on the timeline."),
      el("div", { class: "gve-lyrrowctl" }, el("span", { class: "gve-lyrcap" }, "Motion"),
        el("span", { class: "gve-seg gve-motionseg" }, ["smooth", "linear", "ease"].map((m) =>
          el("button", { class: m === motion ? "on" : "", onclick: () => { if (m !== motion) this.change(() => { layer.motion = m; }); } },
            m[0].toUpperCase() + m.slice(1)))),
        el("span", { class: "gve-mkhint" }, MOTION_HINT[motion])),
      el("div", { class: "gve-lyrrowctl" }, el("span", { class: "gve-lyrcap" }, "Rotation"), this.rotBox.el,
        el("span", { class: "gve-mkhint" }, "or drag the round handle on the video")),
      layer.kind === "poly" ? el("div", { class: "gve-lyrhelp" }, `${keys[0].pts.length} points. Drag one to move it; ` +
        "click an edge to add one; right-click one to remove it.") : null,
    ];
  }

  brushPanel(layer) {
    const strokes = layer.strokes || [];
    const frames = new Set(strokes.map((q) => Math.round(q.time * TRIM_FPS))).size;
    return [
      el("div", { class: "gve-lyrrowctl" },
        el("span", { class: "gve-seg gve-motionseg" },
          el("button", { class: this.brush.erase ? "" : "on", onclick: () => { this.brush.erase = false; this.renderPanel(); } }, "Paint"),
          el("button", { class: this.brush.erase ? "on" : "", onclick: () => { this.brush.erase = true; this.renderPanel(); } }, "Erase")),
        el("span", { class: "gve-mklbl", title: "Brush size, as a percent of the picture's height." }, "size",
          pmBox({ value: this.brush.size, min: 1, max: 20, step: 1, unit: "%", label: "Brush size",
            onset: (v) => { this.brush.size = v; this.drawDecor(); } }).el)),
      el("div", { class: "gve-lyrrowctl" },
        el("label", { class: "gve-mklbl", title: "Which frames a new brush stroke is painted on." }, "strokes reach",
          el("select", { class: "gve-mkckpt", onchange: (e) => { this.brush.reach = e.target.value; } },
            [["frame", "this frame"], ["forward", "from here to the end"], ["all", "the whole clip"]]
              .map(([v, t]) => el("option", { value: v, selected: this.brush.reach === v }, t))))),
      el("div", { class: "gve-lyrrowctl" },
        el("span", { class: "gve-mkdim" }, strokes.length ? `${strokes.length} stroke${strokes.length === 1 ? "" : "s"} on ` +
          `${frames} frame${frames === 1 ? "" : "s"}` : "no strokes yet"),
        el("span", { class: "gve-tmspace" }),
        el("button", { class: "gve-btn gve-sm", title: "Delete the brush strokes on the frame shown.",
          onclick: () => {
            const f = Math.round(this.now() * TRIM_FPS), here = (q) => Math.round(q.time * TRIM_FPS) === f;
            if (layer.strokes.some(here)) this.change(() => { layer.strokes = layer.strokes.filter((q) => !here(q)); });
          } }, "Discard strokes on this frame")),
      el("div", { class: "gve-lyrhelp" }, "Paint and Erase only change this layer. The layer's Add or Cut setting decides whether the painted area goes into the mask or is taken out of it."),
    ];
  }

  /** The bits of the panel that follow the playhead, without rebuilding it
   *  (a rebuild would take the focus out of a field being typed in). */
  /** Which clips an Auto Mask run covers: {idx: [clip numbers from 0], n: how many clips there are}. */
  runClips(layer) {
    const h = this.host, spans = HOOKS.clipSpans?.(h.start, h.end) || [], scope = layer?.runScope || "all";
    if (scope === "all" || spans.length < 2) return { idx: null, n: spans.length };
    const t = this.now();
    let k = 0;
    for (let i = 0; i < spans.length; i++) if (t >= spans[i][0] - 1e-6) k = i;       // in an overlap: the later clip
    return { idx: scope === "one" ? [k] : spans.map((_, i) => i).filter((i) => i >= k), n: spans.length };
  }
  runLabel(layer) {
    const { idx } = this.runClips(layer);
    return !idx ? "▶ Run Auto" : idx.length === 1 ? `▶ Run Auto on clip ${idx[0] + 1}` : `▶ Run Auto on clips ${idx[0] + 1} to ${idx[idx.length - 1] + 1}`;
  }
  scopeText(layer) {
    const { idx, n } = this.runClips(layer);
    return !idx ? "" : idx.length === 1 ? `only clip ${idx[0] + 1}; the other clips keep their mask` : `clip ${idx[0] + 1} and every clip after it (${idx.length} of ${n})`;
  }

  syncHere() {
    const layer = this.selected(), t = frameTime(this.now());
    if (layer?.kind === "auto" && !layer.alpha && this.goBtn?.isConnected && !this.running) {     // the clip under the playhead
      const lab = this.runLabel(layer); if (this.goBtn.textContent !== lab) this.goBtn.textContent = lab;
      const note = this.scopeText(layer); if (this.scopeNote && this.scopeNote.textContent !== note) this.scopeNote.textContent = note;
    }
    for (const chip of this.keyChips || []) chip.classList.toggle("here", sameFrame(+chip.dataset.t, t));
    if (!isShape(layer)) return;
    const s = shapeAt(layer, t, true);
    if (this.hereSeg && s) {
      this.hereSeg.querySelector(".shown").classList.toggle("on", !s.off);
      this.hereSeg.querySelector(".gve-hid").classList.toggle("on", !!s.off);
    }
    if (this.rotInput && s && document.activeElement !== this.rotInput) {
      this.rotBox.show(Math.round(s.rot));
    }
  }

  /** Marks for the selected layer under the timeline: keys, dot frames or
   *  stroke frames. Click one to go there. */
  renderLane() {
    const h = this.host, layer = this.selected();
    const t = frameTime(this.now());
    let marks = [];
    if (isShape(layer)) {
      marks = sortedKeys(layer).map((q) => ({ t: q.t, glyph: q.off ? "◇" : "◆",
        cls: q.off ? "off" : "", title: `${q.t.toFixed(2)} s${q.off ? " — hidden from here" : ""}` }));
    } else if (layer.kind === "auto") {
      marks = (layer.marks || []).map((m) => ({ t: m.time, glyph: "●", cls: "dot", title: `dots at ${m.time.toFixed(2)} s` }));
    } else if (layer.kind === "brush") {
      const seen = new Set();
      for (const q of layer.strokes || []) {
        const f = Math.round(q.time * TRIM_FPS);
        if (!seen.has(f)) { seen.add(f); marks.push({ t: f / TRIM_FPS, glyph: "▮", cls: "stroke", title: `strokes at ${(f / TRIM_FPS).toFixed(2)} s` }); }
      }
    }
    setKids(this.lane, marks.filter((m) => h.pct(m.t) >= 0 && h.pct(m.t) <= 100).map((m) =>
      el("span", { class: `gve-lyrmark ${m.cls}` + (sameFrame(m.t, t) ? " here" : ""),
        style: { left: `${h.pct(m.t)}%` }, title: m.title, onclick: () => h.seek(m.t) }, m.glyph)));
  }

  onTime() {
    const f = Math.round(this.now() * TRIM_FPS);
    if (f === this.lastFrame) return;
    this.lastFrame = f;
    this.syncHere();
    this.renderLane();
    this.drawDecor();
  }

  playLoop() {
    const step = () => {
      if (this.closed || this.host.media.paused) return;
      this.onTime();
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /* ---- keys ---------------------------------------------------------- */

  /** Change a shape at time t with `edit(state) -> state`. With auto-key on,
   *  the key on that frame takes the result (added if there's none); off,
   *  every key takes the same change. */
  editShape(layer, t, edit) {
    if (this.autokey || !layer.keys.length) {
      const s = shapeAt(layer, t, true);
      let k = layer.keys.find((q) => sameFrame(q.t, t));
      if (!k) {
        k = { t: frameTime(t), off: !!s.off };
        layer.keys.push(k);
        layer.keys.sort((a, b) => a.t - b.t);
      }
      Object.assign(k, shapeGeo(layer.kind, edit(s)));
    } else {
      for (const k of layer.keys) Object.assign(k, shapeGeo(layer.kind, edit(k)));
    }
  }

  addKey(layer) {
    const t = frameTime(this.now());
    if (layer.keys.some((q) => sameFrame(q.t, t))) { this.say("This frame already has a key."); return; }
    this.change(() => {
      const s = shapeAt(layer, t, true);
      layer.keys.push({ t, off: !!s.off, ...shapeGeo(layer.kind, s) });
      layer.keys.sort((a, b) => a.t - b.t);
    });
  }

  deleteKey(layer, t) {
    const hit = layer.keys.filter((q) => sameFrame(q.t, t));
    if (!hit.length) { this.say("There's no key on this frame."); return; }
    if (layer.keys.length <= hit.length) { this.say("A shape needs at least one key; delete the layer instead.", true); return; }
    this.change(() => { layer.keys = layer.keys.filter((q) => !sameFrame(q.t, t)); });
  }

  /** Shown or Hidden from this frame: sets the key here, or adds one. */
  setShown(layer, shown) {
    const t = frameTime(this.now());
    this.change(() => {
      let k = layer.keys.find((q) => sameFrame(q.t, t));
      if (!k) {
        k = { t, ...shapeGeo(layer.kind, shapeAt(layer, t, true)) };
        layer.keys.push(k);
        layer.keys.sort((a, b) => a.t - b.t);
      }
      k.off = !shown;
    });
  }

  /* ---- pointer on the video ------------------------------------------ */

  /** The pointer as fractions of the source frame (mirror undone), with the
   *  frame's drawn size in CSS pixels; null outside the picture unless `free`
   *  (a drag can carry a shape past the edge). */
  pos(e, free = false) {
    const r = this.surface.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    if (!free && !(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return null;     // NaN too: an unsized surface
    return { x: this.host.mirror ? 1 - x : x, y, W: r.width, H: r.height };
  }

  /** What's under the pointer on a keyed shape: its rotate knob, a resize
   *  handle, a polygon point or edge, or its inside. */
  hitShape(layer, p, t) {
    const s = shapeAt(layer, t, true);
    if (!s) return null;
    const px = p.x * p.W, py = p.y * p.H, f = shapeFrame(layer.kind, s, p.W, p.H), tol = 8;
    const near = (q) => Math.hypot(px - q[0], py - q[1]) <= tol;
    if (near(toPx(f, 0, -f.ry - 22))) return { kind: "rotate" };
    if (layer.kind === "poly") {
      const pts = shapeOutline("poly", s, p.W, p.H);
      const i = pts.findIndex(near);
      if (i >= 0) return { kind: "point", index: i };
      for (let j = 0; j < pts.length; j++) {
        const q = toSegment(pts[j], pts[(j + 1) % pts.length], px, py);
        if (q.d <= tol) return { kind: "edge", index: j, u: q.u };
      }
      return pointInPoly(pts, px, py) ? { kind: "move" } : null;
    }
    const handles = layer.kind === "rect"
      ? [[-f.rx, -f.ry, "xy"], [f.rx, -f.ry, "xy"], [f.rx, f.ry, "xy"], [-f.rx, f.ry, "xy"]]
      : [[0, -f.ry, "y"], [f.rx, 0, "x"], [0, f.ry, "y"], [-f.rx, 0, "x"]];
    for (const [lx, ly, axis] of handles) if (near(toPx(f, lx, ly))) return { kind: "resize", axis };
    const [lx, ly] = toLocal(f, px, py);
    const inside = layer.kind === "rect" ? Math.abs(lx) <= f.rx && Math.abs(ly) <= f.ry
      : f.rx > 0 && f.ry > 0 && (lx / f.rx) ** 2 + (ly / f.ry) ** 2 <= 1;
    return inside ? { kind: "move" } : null;
  }

  down(e) {
    if (e.button !== 0) return;
    this.hideMenus();
    const layer = this.selected(), p = this.pos(e), h = this.host;
    if (!p) return;
    if (!h.media.paused) { h.media.pause(); h.playBtn.textContent = "▶"; }
    const t = frameTime(this.now());
    const grab = () => { try { this.surface.setPointerCapture(e.pointerId); } catch (err) { /* not capturable */ } };
    if (layer.kind === "auto") { this.dot(layer, p, t, "positive"); return; }
    if (layer.kind === "brush") {
      this.pushUndo();
      this.drag = { mode: "stroke", layer, stroke: { time: t, erase: this.brush.erase, r: this.brush.size / 100,
        reach: this.brush.reach, points: [{ x: +p.x.toFixed(4), y: +p.y.toFixed(4) }] } };
      grab(); this.drawDecor();
      return;
    }
    if (!sortedKeys(layer).length) {
      if (layer.kind === "poly") this.polyClick(layer, p, t);
      else { this.drag = { mode: "create", layer, p0: p, p1: p, t }; grab(); }
      return;
    }
    const hit = this.hitShape(layer, p, t);
    if (!hit) return;
    // on a polygon's edge, a click adds a point and a drag moves the shape
    const edge = hit.kind === "edge" ? hit : null;
    this.pushUndo();
    this.drag = { mode: "shape", layer, hit: edge ? { kind: "move" } : hit, edge, p0: p, t,
      keys0: clone(layer.keys), s0: shapeAt(layer, t, true) };
    grab();
  }

  move(e) {
    const d = this.drag, p = this.pos(e, !!d);
    this.pointer = p;
    if (!d) { this.cursor(p); if (this.selected().kind === "brush" || this.drawing) this.drawDecor(); return; }
    if (d.mode === "stroke") d.stroke.points.push({ x: +p.x.toFixed(4), y: +p.y.toFixed(4) });
    else if (d.mode === "create") d.p1 = p;
    else { d.moved = true; this.dragShape(d, p); }
    this.drawDecor();
  }

  up() {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (d.mode === "shape" && !d.moved) {         // a click, not a drag
      this.undos.pop();
      if (d.edge) this.addPoint(d.layer, d.edge);
      return;
    }
    if (d.mode === "stroke") d.layer.strokes = [...(d.layer.strokes || []), d.stroke];
    else if (d.mode === "create") {
      const { p0, p1 } = d;
      let w = Math.abs(p1.x - p0.x), hh = Math.abs(p1.y - p0.y), x = (p0.x + p1.x) / 2, y = (p0.y + p1.y) / 2;
      if (w * p0.W < 6 && hh * p0.H < 6) { w = 0.15; hh = 0.15 * p0.W / p0.H; x = p0.x; y = p0.y; }   // a click: a round one
      this.pushUndo();
      d.layer.keys = [{ t: d.t, off: false, ...shapeGeo(d.layer.kind, { x, y, w, h: hh, rot: 0 }) }];
      this.say(ANIMATE_HINT);
    }
    this.dirty = true;
    this.renderAll(); this.redraw();
  }

  /** Move, resize, turn or reshape from where the drag began, so repeated
   *  moves don't pile up. */
  dragShape(d, p) {
    const layer = d.layer, W = p.W, H = p.H;
    layer.keys = clone(d.keys0);
    const f0 = shapeFrame(layer.kind, d.s0, W, H);
    const dx = p.x - d.p0.x, dy = p.y - d.p0.y;
    let edit;
    if (d.hit.kind === "move") {
      edit = (s) => layer.kind === "poly" ? { ...s, pts: s.pts.map((q) => [q[0] + dx, q[1] + dy]) } : { ...s, x: s.x + dx, y: s.y + dy };
    } else if (d.hit.kind === "rotate") {
      const a0 = Math.atan2(d.p0.y * H - f0.cy, d.p0.x * W - f0.cx), a1 = Math.atan2(p.y * H - f0.cy, p.x * W - f0.cx);
      const da = (a1 - a0) * 180 / Math.PI;
      edit = (s) => ({ ...s, rot: (s.rot || 0) + da });
    } else if (d.hit.kind === "resize") {
      const [lx, ly] = toLocal(f0, p.x * W, p.y * H);
      const sx = d.hit.axis !== "y" && f0.rx > 0 ? Math.max(Math.abs(lx), 2) / f0.rx : 1;
      const sy = d.hit.axis !== "x" && f0.ry > 0 ? Math.max(Math.abs(ly), 2) / f0.ry : 1;
      edit = (s) => ({ ...s, w: s.w * sx, h: s.h * sy });
    } else {
      const [lx, ly] = toLocal(f0, p.x * W, p.y * H), [lx0, ly0] = toLocal(f0, d.p0.x * W, d.p0.y * H);
      const ddx = (lx - lx0) / W, ddy = (ly - ly0) / H;      // in the key's own, unturned frame
      edit = (s) => ({ ...s, pts: s.pts.map((q, i) => (i === d.hit.index ? [q[0] + ddx, q[1] + ddy] : q)) });
    }
    this.editShape(layer, d.t, edit);
    this.redraw();
  }

  /** A point on edge `index` of every key, `u` of the way along it. */
  addPoint(layer, { index, u }) {
    this.change(() => layer.keys.forEach((k) => {
      const a = k.pts[index], b = k.pts[(index + 1) % k.pts.length];
      k.pts.splice(index + 1, 0, [+(a[0] + (b[0] - a[0]) * u).toFixed(5), +(a[1] + (b[1] - a[1]) * u).toFixed(5)]);
    }));
  }

  polyClick(layer, p, t) {
    if (!this.drawing || this.drawing.layer !== layer) this.drawing = { layer, pts: [], t };
    const d = this.drawing;
    if (d.pts.length >= 3 && Math.hypot((p.x - d.pts[0][0]) * p.W, (p.y - d.pts[0][1]) * p.H) < 10) { this.finishPoly(); return; }
    d.pts.push([p.x, p.y]);
    this.drawDecor();
  }

  finishPoly() {
    const d = this.drawing;
    this.drawing = null;
    if (!d) return;
    if (d.pts.length < 3) { this.say("A polygon needs at least 3 points.", true); this.drawDecor(); return; }
    this.change(() => { d.layer.keys = [{ t: d.t, off: false, ...shapeGeo("poly", { pts: d.pts, rot: 0 }) }]; });
    this.say(ANIMATE_HINT);
  }

  rightClick(e) {
    const layer = this.selected(), p = this.pos(e);
    if (!p) return;
    const t = frameTime(this.now());
    if (layer.kind === "auto") { this.dot(layer, p, t, "negative"); return; }
    if (layer.kind === "poly" && sortedKeys(layer).length) {
      const hit = this.hitShape(layer, p, t);
      if (hit?.kind !== "point") return;
      if (sortedKeys(layer)[0].pts.length <= 3) { this.say("A polygon needs at least 3 points.", true); return; }
      this.change(() => layer.keys.forEach((k) => k.pts.splice(hit.index, 1)));
    }
  }

  /** A dot for an Auto Mask layer, or remove the one clicked. */
  dot(layer, p, t, kind) {
    if (layer.alpha) { this.say("An alpha mask layer comes from its mask video, so there is nothing to click. Pick another layer to draw."); return; }
    const h = this.host, f = Math.round(t * TRIM_FPS);
    // whole frames, as a masking run counts them: t is snapped to one, the trim isn't
    if (f < Math.round(h.start * TRIM_FPS) || f > Math.round(h.end * TRIM_FPS)) {
      this.say("That frame is outside the kept range; move into it first.", true);
      return;
    }
    const m = (layer.marks || []).find((q) => sameFrame(q.time, t));
    for (const list of ["positive", "negative"]) {
      const i = (m?.[list] || []).findIndex((q) => Math.hypot((q.x - p.x) * p.W, (q.y - p.y) * p.H) < 8);
      if (i >= 0) {
        this.change(() => {
          m[list].splice(i, 1);
          if (!m.positive.length && !m.negative.length) layer.marks = layer.marks.filter((q) => q !== m);
          if (layer.result) layer.stale = true;
        });
        return;
      }
    }
    const c = h.crop, sx = h.mirror ? 1 - p.x : p.x;      // the crop is drawn on the picture as shown
    if (c && (sx < c.x || sx > c.x + c.w || p.y < c.y || p.y > c.y + c.h)) {
      this.say("That's outside the crop — only the cropped area is sent.", true);
      return;
    }
    this.change(() => {
      let mark = (layer.marks || []).find((q) => sameFrame(q.time, t));
      if (!mark) { mark = { time: t, positive: [], negative: [] }; layer.marks = [...(layer.marks || []), mark]; }
      mark[kind].push({ x: +p.x.toFixed(4), y: +p.y.toFixed(4) });
      if (layer.result) layer.stale = true;
    });
  }

  cursor(p) {
    const layer = this.selected();
    let c = "crosshair";
    if (layer.kind === "brush") c = "none";
    else if (isShape(layer) && p && sortedKeys(layer).length) {
      const hit = this.hitShape(layer, p, frameTime(this.now()));
      c = !hit ? "default" : { move: "move", rotate: "grab", resize: "nwse-resize", point: "pointer", edge: "copy" }[hit.kind];
    }
    this.surface.style.cursor = c;
  }

  /* ---- drawing ------------------------------------------------------- */

  /** The latent mask's layers at time t, white on transparent, for the mask overlay: shown layers from the bottom
   *  of the stack up, Add painting and Cut erasing, each with its own grow (when `grown`) and invert. Layers that
   *  only go to the masked video are drawn by paintFills. */
  paint(b, t, dx, dy, dw, dh, { grown = true } = {}) {
    const tmp = this.scratch(b.canvas);
    const c = tmp.getContext("2d"), fw = this.look().frameW;
    for (const layer of this.layers) {
      if (layer.visible === false || layer.to === "video") continue;
      c.clearRect(0, 0, tmp.width, tmp.height);
      if (!this.paintLayer(c, layer, frameTime(t), dx, dy, dw, dh)) continue;
      // (an inverted layer is always drawn grown: one colour inside another only reads right the normal way round)
      this.dress(tmp, layer, (grown || layer.invert || this.invert) && fw ? (+layer.grow || 0) * dw / fw : 0, dx, dy, dw, dh);
      b.globalCompositeOperation = layer.mode === "cut" ? "destination-out" : "source-over";
      b.drawImage(tmp, 0, 0);
    }
    b.globalCompositeOperation = "source-over";
    // the combined mask's own grow and invert, on top
    if (this.invert || (grown && this.grow > 0)) this.dress(b.canvas, { invert: this.invert }, (grown || this.invert) && fw ? this.grow * dw / fw : 0, dx, dy, dw, dh);
  }

  scratch(like, key = "tmp") {
    const t = this[key] || (this[key] = document.createElement("canvas"));
    if (t.width !== like.width || t.height !== like.height) { t.width = like.width; t.height = like.height; }
    return t;
  }

  /** A painted layer with its own settings: grown by g screen pixels (stamped around a ring), then inverted. */
  dress(tmp, layer, g, dx, dy, dw, dh) {
    const c = tmp.getContext("2d");
    c.globalCompositeOperation = "source-over";
    if (g >= 1) {
      const src = this.scratch(tmp, "tmp2"), sc = src.getContext("2d");
      sc.clearRect(0, 0, src.width, src.height);
      sc.drawImage(tmp, 0, 0);
      for (const rad of [g, g / 2]) {
        for (let a = 0; a < 16; a++) c.drawImage(src, rad * Math.cos(a * Math.PI / 8), rad * Math.sin(a * Math.PI / 8));
      }
    }
    if (layer.invert) {
      c.globalCompositeOperation = "xor";
      c.fillStyle = "#fff";
      c.fillRect(dx, dy, dw, dh);
      c.globalCompositeOperation = "source-over";
    }
  }

  /** The layers that only go to the masked video, in their own fill colour, straight onto the overlay. A layer
   *  above them that also covers the video (or cuts) takes their place, as it will in the modified_video output. */
  paintFills(ctx, t, dx, dy, dw, dh) {
    if (!this.layers.some((l) => l.visible !== false && l.to === "video" && l.mode !== "cut")) return;
    const acc = this.scratch(ctx.canvas, "acc"), a = acc.getContext("2d");
    a.globalCompositeOperation = "source-over";
    a.clearRect(0, 0, acc.width, acc.height);
    const tmp = this.scratch(ctx.canvas), c = tmp.getContext("2d"), fw = this.look().frameW;
    for (const layer of this.layers) {
      if (layer.visible === false || layer.to === "latent") continue;
      c.clearRect(0, 0, tmp.width, tmp.height);
      if (!this.paintLayer(c, layer, frameTime(t), dx, dy, dw, dh)) continue;
      this.dress(tmp, layer, fw ? (+layer.grow || 0) * dw / fw : 0, dx, dy, dw, dh);
      a.globalCompositeOperation = "destination-out";
      a.drawImage(tmp, 0, 0);
      if (layer.mode !== "cut" && layer.to === "video") {
        c.globalCompositeOperation = "source-in";
        c.fillStyle = this.fill === "layers" ? fillCss(layer.fill, layer.fill_colour) : fillCss(this.fill, this.fillColour);
        c.fillRect(0, 0, tmp.width, tmp.height);
        c.globalCompositeOperation = "source-over";
        a.globalCompositeOperation = "source-over";
        a.drawImage(tmp, 0, 0);
      }
    }
    a.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 0.85; ctx.drawImage(acc, 0, 0); ctx.globalAlpha = 1;
  }

  /** The masked video as it is being edited: every layer that goes to it, bottom first, in its fill and its own shape.
   *  h: what maskOverlay lends for the colours. */
  paintOutput(ctx, t, dx, dy, dw, dh, h) {
    const acc = this.scratch(ctx.canvas, "acc"), a = acc.getContext("2d");
    a.globalCompositeOperation = "source-over"; a.clearRect(0, 0, acc.width, acc.height);
    const tmp = this.scratch(ctx.canvas), c = tmp.getContext("2d"), fw = this.look().frameW;
    for (const layer of this.layers) {
      if (layer.visible === false || layer.to === "latent") continue;
      c.globalCompositeOperation = "source-over"; c.clearRect(0, 0, tmp.width, tmp.height);
      if (!this.paintLayer(c, layer, frameTime(t), dx, dy, dw, dh)) continue;
      this.dress(tmp, layer, fw ? (+layer.grow || 0) * dw / fw : 0, dx, dy, dw, dh);
      a.globalCompositeOperation = "destination-out"; a.drawImage(tmp, 0, 0); a.globalCompositeOperation = "source-over";
      if (layer.mode === "cut") continue;
      const how = this.fill === "layers" ? layer.fill : this.fill;
      h.colour(tmp, how === "blurred" ? "blur" : this.fill === "layers" ? fillCss(layer.fill, layer.fill_colour) : fillCss(this.fill, this.fillColour));
      a.drawImage(tmp, 0, 0);
    }
    ctx.drawImage(acc, 0, 0);
  }

  paintLayer(c, layer, t, dx, dy, dw, dh) {
    c.fillStyle = c.strokeStyle = "#fff";
    c.globalCompositeOperation = "source-over";
    if (layer.kind === "auto") {
      const sp = layer.result_info?.sprite;
      if (!sp) return false;
      const img = spriteImage(sp.file);
      if (!img.complete || !img.naturalWidth) {
        img.addEventListener("load", () => this.redraw(), { once: true });
        return false;
      }
      const f = Math.round(t * TRIM_FPS) - (sp.start || 0), i = nearestTile(sp, f);
      const ex = layer.result ? ownFrame(this.host.media, layer.result, f + (sp.start || 0), () => this.redraw()) : null;
      if (i < 0 || ex === EMPTY) return false;
      if (ex) c.drawImage(ex, dx, dy, dw, dh);
      else c.drawImage(img, (i % sp.cols) * sp.tw, Math.floor(i / sp.cols) * sp.th, sp.tw, sp.th, dx, dy, dw, dh);
      return true;
    }
    if (layer.kind === "brush") {
      const f = Math.round(t * TRIM_FPS);
      let drew = false;
      for (const s of layer.strokes || []) {
        if (!strokeReaches(s, f)) continue;
        c.globalCompositeOperation = s.erase ? "destination-out" : "source-over";
        strokePath(c, s, dx, dy, dw, dh);
        drew = drew || !s.erase;
      }
      c.globalCompositeOperation = "source-over";
      return drew;
    }
    const s = shapeAt(layer, t);
    if (!s) return false;
    c.beginPath();
    shapeOutline(layer.kind, s, dw, dh).forEach((q, i) => (i ? c.lineTo : c.moveTo).call(c, dx + q[0], dy + q[1]));
    c.closePath();
    c.fill();
    return true;
  }

  redraw() {
    this.host.maskLayer?.redraw();
    this.drawDecor();
  }

  /** The selected layer's handles, dots or strokes, a hovered layer's
   *  outline, and whatever is being drawn, over the picture. */
  drawDecor() {
    const h = this.host, c = this.decor;
    if (c.hidden) return;
    const r = h.cropBox.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    const W = Math.max(1, Math.round(r.width * dpr)), H = Math.max(1, Math.round(r.height * dpr));
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    c.style.transform = h.mirror ? "scaleX(-1)" : "";
    const g = c.getContext("2d");
    g.clearRect(0, 0, W, H);
    const t = frameTime(this.now()), f = Math.round(t * TRIM_FPS);
    const path = (pts) => { g.beginPath(); pts.forEach((q, i) => (i ? g.lineTo : g.moveTo).call(g, q[0], q[1])); g.closePath(); };
    const handle = (q, size = 4) => { g.fillRect(q[0] - size * dpr, q[1] - size * dpr, 2 * size * dpr, 2 * size * dpr);
      g.strokeRect(q[0] - size * dpr, q[1] - size * dpr, 2 * size * dpr, 2 * size * dpr); };

    const hov = this.layers.find((l) => l.id === this.hover && l.id !== this.sel);
    if (hov) {
      if (isShape(hov)) {
        const s = shapeAt(hov, t, true);
        if (s) {
          g.setLineDash([5 * dpr, 4 * dpr]); g.lineWidth = 2 * dpr; g.strokeStyle = "rgba(255, 255, 255, 0.9)";
          path(shapeOutline(hov.kind, s, W, H)); g.stroke(); g.setLineDash([]);
        }
      } else {
        const tmp = this.tmpHover || (this.tmpHover = document.createElement("canvas"));
        if (tmp.width !== W || tmp.height !== H) { tmp.width = W; tmp.height = H; } else tmp.getContext("2d").clearRect(0, 0, W, H);
        if (this.paintLayer(tmp.getContext("2d"), hov, t, 0, 0, W, H)) {
          g.globalAlpha = 0.45; g.drawImage(tmp, 0, 0); g.globalAlpha = 1;
        }
      }
    }

    const layer = this.selected();
    if (layer.kind === "auto") {
      const m = (layer.marks || []).find((q) => sameFrame(q.time, t));
      for (const [list, color] of [["positive", "#3ec46d"], ["negative", "#e0484f"]]) {
        for (const q of m?.[list] || []) {
          g.beginPath(); g.arc(q.x * W, q.y * H, 6 * dpr, 0, 2 * Math.PI);
          g.fillStyle = color; g.fill(); g.lineWidth = 2 * dpr; g.strokeStyle = "#0d0f13"; g.stroke();
        }
      }
    } else if (isShape(layer)) {
      const s = shapeAt(layer, t, true);
      if (s) {
        const fr = shapeFrame(layer.kind, s, W, H);
        g.lineWidth = 2 * dpr; g.strokeStyle = s.off ? "#8b93a1" : "#ffb84d";
        g.setLineDash([6 * dpr, 5 * dpr]); path(shapeOutline(layer.kind, s, W, H)); g.stroke(); g.setLineDash([]);
        g.fillStyle = s.off ? "#8b93a1" : "#ffb84d"; g.strokeStyle = "#0d0f13"; g.lineWidth = 1 * dpr;
        const knob = toPx(fr, 0, -fr.ry - 22 * dpr);
        g.beginPath(); g.moveTo(...toPx(fr, 0, -fr.ry)); g.lineTo(...knob); g.strokeStyle = g.fillStyle; g.stroke();
        g.beginPath(); g.arc(knob[0], knob[1], 5 * dpr, 0, 2 * Math.PI); g.fillStyle = "#191c22"; g.fill();
        g.lineWidth = 2 * dpr; g.strokeStyle = s.off ? "#8b93a1" : "#ffb84d"; g.stroke();
        g.fillStyle = s.off ? "#8b93a1" : "#ffb84d"; g.strokeStyle = "#0d0f13"; g.lineWidth = 1 * dpr;
        const local = layer.kind === "poly" ? null : layer.kind === "rect"
          ? [[-fr.rx, -fr.ry], [fr.rx, -fr.ry], [fr.rx, fr.ry], [-fr.rx, fr.ry]]
          : [[0, -fr.ry], [fr.rx, 0], [0, fr.ry], [-fr.rx, 0]];
        (local ? local.map((q) => toPx(fr, q[0], q[1])) : shapeOutline("poly", s, W, H)).forEach((q) => handle(q));
      }
    } else if (layer.kind === "brush") {
      for (const s of layer.strokes || []) {
        if (!strokeReaches(s, f)) continue;
        g.fillStyle = g.strokeStyle = s.erase ? "rgba(255, 90, 90, 0.55)" : "rgba(90, 255, 160, 0.55)";
        strokePath(g, s, 0, 0, W, H);
      }
    }

    const d = this.drag;
    if (d?.mode === "stroke") {
      g.fillStyle = g.strokeStyle = d.stroke.erase ? "rgba(255, 90, 90, 0.7)" : "rgba(90, 255, 160, 0.7)";
      strokePath(g, d.stroke, 0, 0, W, H);
    } else if (d?.mode === "create") {
      const x0 = Math.min(d.p0.x, d.p1.x) * W, y0 = Math.min(d.p0.y, d.p1.y) * H;
      const w = Math.abs(d.p1.x - d.p0.x) * W, hh = Math.abs(d.p1.y - d.p0.y) * H;
      g.setLineDash([6 * dpr, 5 * dpr]); g.lineWidth = 2 * dpr; g.strokeStyle = "#ffb84d";
      g.beginPath();
      if (d.layer.kind === "ellipse") g.ellipse(x0 + w / 2, y0 + hh / 2, w / 2, hh / 2, 0, 0, 2 * Math.PI);
      else g.rect(x0, y0, w, hh);
      g.stroke(); g.setLineDash([]);
    }
    if (this.drawing) {
      const pts = this.drawing.pts.map((q) => [q[0] * W, q[1] * H]);
      if (this.pointer) pts.push([this.pointer.x * W, this.pointer.y * H]);
      g.lineWidth = 2 * dpr; g.strokeStyle = "#ffaa00";
      g.beginPath(); pts.forEach((q, i) => (i ? g.lineTo : g.moveTo).call(g, q[0], q[1])); g.stroke();
      g.fillStyle = "#ffaa00"; g.strokeStyle = "#0d0f13";
      this.drawing.pts.forEach((q, i) => handle([q[0] * W, q[1] * H], i === 0 && this.drawing.pts.length >= 3 ? 6 : 4));
    }
    if (layer.kind === "brush" && this.pointer && !d) {
      g.lineWidth = 1.5 * dpr; g.strokeStyle = this.brush.erase ? "#ff9a9a" : "#9affc8";
      g.beginPath(); g.arc(this.pointer.x * W, this.pointer.y * H, this.brush.size / 100 * H, 0, 2 * Math.PI); g.stroke();
    }
  }

  /* ---- the mask overlay's look and crop to mask ---------------------- */

  /** The frame the edit is built from, in pixels: the loader's crop and size cap. */
  frameSize() {
    const h = this.host, it = h.item;
    let w = (it.width || 0) * (h.crop?.w ?? 1), hh = (it.height || 0) * (h.crop?.h ?? 1);
    if (h.resize && Math.max(w, hh) > h.resize) { const k = h.resize / Math.max(w, hh); w *= k; hh *= k; }
    if (HOOKS.h3limit && w * hh > H3_AREA) { const k = Math.sqrt(H3_AREA / (w * hh)); w *= k; hh *= k; }
    return { W: w, H: hh };
  }

  look() {
    const { W, H } = this.frameSize();
    const c = this.host.crop || { w: 1, h: 1 };        // the box and the overlay are on the uncropped frame
    const budget = sampleBudget();
    const box = this.cropOn && !this.invert ? this.cropBox : null;
    let scale = Math.min(1, Math.sqrt(budget / Math.max(1, W * H)));
    if (box) scale = Math.min(4, Math.sqrt(budget / Math.max(1, box.w / c.w * W * box.h / c.h * H)));
    return { grow: 0, frameW: W / c.w, invert: false, cropBox: box, fills: this.host.shown?.mask && !this.host.shown?.fill ? (...a) => this.paintFills(...a) : null,
      paintOutput: this.host.shown?.fill ? (...a) => this.paintOutput(...a) : null, strength: this.strength / 100, fit: +this.fit.grow,
      block: this.host.showRegen ? 32 : 0, expansion: this.host.viewExp !== false };
  }

  refresh() {
    this.updateCropBox();
    this.host.refreshMaskLayer();
  }

  /** Where crop to mask will sample, from the saved (combined) mask: the mask
   *  over the kept range, grown, padded by `context`, no longer than 2.5:1,
   *  inside the frame. The Text Encode works it out the same way. */
  async updateCropBox() {
    const sprite = this.composed?.sprite;
    const h = this.host;
    if (!this.cropOn || this.invert || !sprite) {
      this.cropBox = null;
      this.cropNote.textContent = this.cropOn && !this.invert && !sprite ? "the box shows once the mask is saved" : "";
      this.showCost();
      return;
    }
    const b = await spriteBounds(sprite, Math.round(h.start * TRIM_FPS), Math.round(h.end * TRIM_FPS) + 1);
    const { W, H } = this.frameSize();
    if (!b || !W) { this.cropBox = null; this.showCost(); return; }
    // the loader's crop, on the source frame (its rect is drawn on the mirrored view)
    const c = h.crop ? { x: h.mirror ? 1 - h.crop.x - h.crop.w : h.crop.x, y: h.crop.y, w: h.crop.w, h: h.crop.h }
      : { x: 0, y: 0, w: 1, h: 1 };
    const gx = this.grow / W * c.w, gy = this.grow / H * c.h;
    const x0 = Math.max(c.x, b.x - gx), y0 = Math.max(c.y, b.y - gy);
    const x1 = Math.min(c.x + c.w, b.x + b.w + gx), y1 = Math.min(c.y + c.h, b.y + b.h + gy);
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    let bw = (x1 - x0) * this.context * W / c.w, bh = (y1 - y0) * this.context * H / c.h;   // frame pixels
    if (bw / bh > 2.5) bh = bw / 2.5; else if (bh / bw > 2.5) bw = bh / 2.5;
    bw = Math.min(W, Math.max(64, bw)); bh = Math.min(H, Math.max(64, bh));
    const nw = bw / W * c.w, nh = bh / H * c.h;
    const nx = Math.min(c.x + c.w - nw, Math.max(c.x, cx - nw / 2)), ny = Math.min(c.y + c.h - nh, Math.max(c.y, cy - nh / 2));
    if (bw * bh > 0.6 * W * H) {
      this.cropBox = null;
      const span = Math.round((x1 - x0) * (y1 - y0) / (c.w * c.h) * 100);
      this.cropNote.textContent = `no crop: over the clip the mask moves through ${span}% of the frame, ` +
        `${Math.round(bw * bh / (W * H) * 100)}% with context`;
    } else {
      this.cropBox = { x: nx, y: ny, w: nw, h: nh };
      const k = Math.min(4, Math.sqrt(sampleBudget() / (bw * bh)));
      this.cropNote.textContent = `≈${k.toFixed(1)}× detail` + (this.dirty ? " (from the saved mask)" : "");
    }
    this.showCost();
    this.host.refreshMaskLayer();
  }

  syncCrop() {
    this.cropIn.disabled = this.invert;
    this.contextS.el.hidden = !this.cropOn || this.invert;
    if (this.invert) this.cropNote.textContent = this.cropOn ? "off while inverted" : "";
    this.updateCropBox();
  }

  /** What citing the clip costs at the editor's current trim and frame. */
  showCost() {
    const h = this.host;
    const n = Math.round(refTokenEstimate(h.item, { start: h.start, end: h.end, crop: h.crop, resize: h.resize,
      box: this.cropOn && !this.invert ? this.cropBox : null }));
    this.costEl.textContent = n ? `cited as a reference: ≈${n.toLocaleString()} tokens` : "";
    this.costEl.classList.toggle("err", n > REF_TOKEN_WARN);
  }

  syncFill() {
    this.fillPick.style.display = this.fill === "custom" ? "" : "none";
    const c = { grey: "#808080", black: "#000", white: "#fff", green: "#00ff00", blue: "#0000ff", custom: this.fillColour }[this.fill];
    this.fillSwatch.style.background = c || "repeating-linear-gradient(45deg,#777 0 3px,#aaa 3px 6px)";
    this.fillSwatch.title = this.fill === "blurred" ? "blurred" : c;
    this.fillSwatch.style.display = this.fill === "layers" ? "none" : "";
  }

  /** The blur slider only means something while the masked area is blurred. */
  syncHide() {
    this.blurS.el.style.display = this.hide === "blur" || this.hide === "blur_invert" ? "" : "none";
  }

  syncFoot() {
    const content = this.layers.some((l) => l.visible !== false && layerDraws(l));
    // the button itself says where things stand: nothing new to save, something to save, or saving
    const applied = !this.saving && !this.dirty && !!this.host.item.mask;
    this.useBtn.disabled = this.saving || applied || !content;
    this.useBtn.textContent = this.saving ? "Applying Changes…" : applied ? "Changes Applied" : "Apply these Changes";
    this.useBtn.classList.toggle("gve-busy", !!this.saving);
    this.useBtn.classList.toggle("gve-done", applied);
    this.useBtn.title = applied ? "Everything here is saved on the video. Change something and this turns back into Apply these Changes." : content ? "Save this mask onto the video. All the layers are joined into one mask, and the node uses it from the next " +
      "run. The trim and crop you set on the other tab are saved too. The editor stays open." : "Nothing to save yet: add a layer, then draw it or run it";
    this.clearBtn.hidden = !this.host.item.mask;
    // the picture's checkboxes: what there is to look at may have changed
    const sig = this.layers.filter((l) => l.visible !== false && l.mode !== "cut" && layerDraws(l)).map((l) => l.to || "both").sort().join();
    if (sig !== this.viewSig) { this.viewSig = sig; if (this.host.maskOn) this.host.refreshMaskLayer(); }
    this.showCost();
  }

  show(on) {
    this.decor.hidden = this.surface.hidden = this.lane.hidden = !on;
    if (on) { this.updateCropBox(); this.renderAll(); this.drawDecor(); }
  }

  say(msg, err = false) {
    setKids(this.status, msg || "");
    this.status.className = "gve-mkstatus" + (err ? " err" : "");
  }

  /** What closing now would lose, for the editor's close guard, or "". A
   *  save under way finishes on its own. */
  /** The Latent mask settings window. */
  openFit() {
    const h = this.host; if (h.asking) return;
    const done = () => { box.remove(); h.asking = null; };
    const body = el("div", { class: "gve-fitrows" });
    const set = (k, v) => { this.fit[k] = v; this.dirty = true; this.redraw(); this.syncFoot(); };
    const draw = () => {
      const num = (k, label, min, max, unit, title) => el("label", { class: "gve-fitrow", title }, el("span", {}, label),
        pmBox({ value: +this.fit[k], min, max, step: 1, unit, label, onset: (v) => set(k, v) }).el);
      const pick = (k, label, opts, title) => el("label", { class: "gve-fitrow", title }, el("span", {}, label),
        el("select", { class: "gve-mkckpt", onchange: (e) => { set(k, e.target.value); draw(); } }, opts.map(([v, t]) => el("option", { value: v, selected: v === this.fit[k] }, t))));
      const c = this.fit.clean;
      body.replaceChildren(...[
        el("div", { class: "gve-lyrcap" }, "1. Clean up"),
        pick("clean", "method", [["shrink_grow", "shrink and grow back"], ["components", "small, short-lived spots"], ["off", "off"]],
          "How specks are found. Shrink and grow back: spots too thin to survive shrinking are removed, the rest keep their exact shape. Small, short-lived spots: removes spots that are both small and brief."),
        c === "shrink_grow" ? num("shrink", "shrink", 1, 256, "px", "Spots thinner than about twice this are removed.") : "",
        c === "components" ? num("min_pixels", "smallest spot", 1, 1000000, "px", "Spots that never get this many pixels big are removed.") : "",
        c !== "off" ? num("min_frames", "shortest spot", 1, 1000, "f", "Spots that last fewer frames than this are removed.") : "",
        c !== "off" ? num("edge_grow", "edge", 0, 256, "px", "Mask this close to a spot that stays is kept too.") : "",
        el("div", { class: "gve-lyrcap" }, "2. Grow"),
        num("grow", "grow", -256, 256, "px", "Widen the mask by this many pixels of the clip. Below 0 shrinks it."),
        num("grow_frames", "grow frames", -64, 64, "f", "Make every masked spot reach this many frames further. Below 0 makes it shorter."),
        pick("grow_direction", "direction", [["both", "earlier and later"], ["forward", "later only"], ["backward", "earlier only"], ["chunks", "whole VAE chunks"]],
          "Which way grow frames goes. Whole VAE chunks: grow frames counts chunks of 17 frames, and the mask only changes between chunks."),
        el("div", { class: "gve-lyrcap" }, "3. Fit to MiniMax's 32-pixel blocks"),
        pick("spatial", "blocks", [["max", "any pixel masked (max)"], ["min", "every pixel masked (min)"], ["mean", "how much is masked (mean)"], ["nearest", "the middle pixel (nearest)"]],
          "When a block counts as masked. Mean gives in-between values, so blocks are partly re-made. The others are fully on or fully off."),
        pick("temporal", "frames", [["max", "any frame masked (max)"], ["min", "every frame masked (min)"], ["mean", "how many are masked (mean)"], ["first", "the first frame"], ["last", "the last frame"]],
          "MiniMax packs up to 4 frames into one latent frame. When that latent frame counts as masked. Mean gives in-between values."),
      ].filter(Boolean));
    };
    draw();
    const close = el("button", { class: "gve-btn primary", onclick: done }, "Done");
    const card = el("div", { class: "gve-ask gve-fit", role: "dialog", "aria-modal": "true", "aria-label": "Latent mask settings" },
      el("div", { class: "gve-fithead" }, "Latent mask settings"),
      el("div", { class: "gve-mkhint" }, "What the node does to the finished mask before MiniMax gets it, after your layers. From drozbay's Mask Cleanup and Mask To Latent Space."),
      body,
      el("div", { class: "gve-askbtns" },
        el("button", { class: "gve-btn", onclick: () => { this.fit = { ...FIT }; this.dirty = true; draw(); this.redraw(); this.syncFoot(); } }, "Back to defaults"), close));
    card.style.setProperty("--gve-fs", getComputedStyle(h.modal).getPropertyValue("--gve-fs"));
    const box = el("div", { class: "gve-askover", onmousedown: (e) => { if (e.target === box) done(); } }, card);
    // the editor's own keys rest while this is open; typing in the boxes works as usual, Esc closes
    h.asking = (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(); return; }
      if (!e.target?.closest?.(".gve-fit")) e.stopPropagation();
    };
    h.overlay.append(box); close.focus();
  }

  /** The combined mask's own settings, as they are saved and sent. */
  whole() {
    return { fit: { ...this.fit }, grow: this.grow, feather: this.feather, strength: this.strength, fill_holes: !!this.fillHoles, invert: !!this.invert, fill: this.fill, fill_colour: this.fillColour };
  }

  /** Layers or settings changed since Apply these Changes. */
  needsSave() {
    return this.dirty && !this.saving;
  }

  key(e) {
    if (e.key === "Enter" && this.drawing) { this.finishPoly(); return true; }
    if (e.key === "Escape" && (this.drawing || !this.addMenu.hidden || !this.rowMenu.hidden)) {
      this.drawing = null; this.hideMenus(); this.drawDecor();
      return true;
    }
    const layer = this.selected();
    if ((e.key === "Delete" || e.key === "Backspace") && isShape(layer)) {
      const t = frameTime(this.now());
      if (layer.keys.some((q) => sameFrame(q.t, t))) { this.deleteKey(layer, t); return true; }
    }
    return false;
  }

  /* ---- saving -------------------------------------------------------- */

  async use() {
    const h = this.host;
    this.saving = true; this.syncFoot();
    this.say("Combining the layers…");
    // Only the kept range is combined, as a masking run only covers it.
    const start = +h.start.toFixed(3), end = h.end >= h.dur - 0.05 ? 0 : +h.end.toFixed(3);
    try {
      const r = await postApi("/minimax_h3/mask_compose", { headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clip: h.item.file, layers: this.layers, start, end, fill: false, rotate: h.rotate || 0, frame_w: this.look().frameW, whole: this.whole() }) });
      const d = await r.json();
      if (!r.ok || d.ok === false) throw new Error(d.error || `HTTP ${r.status}`);
      const info = d.mask;
      this.composed = { file: info.file, ...info };
      this.dirty = false;
      await this.updateCropBox();
      const it = h.panel.live?.(h.item) || h.item;
      Object.assign(it, { mask: info.file, mask_layers: clone(this.layers),
        mask_info: { hit: info.hit, frames: info.frames, how: info.how, sprite: info.sprite },
        mask_range: { start: +start.toFixed(2), end: +(end || h.dur).toFixed(2) },
        mask_v: 2, mask_feathers: [], mask_video: info.video || [], mask_core: info.core || null,
        mask_whole: this.whole(), mask_grow: 0, mask_feather: 0, mask_invert: false, mask_fill_holes: false, mask_rotate: h.rotate || 0 });
      h.apply(true);
      h.refreshMaskLayer();
      this.say(`Saved on the video: latent mask on ${info.hit} of ${info.frames} frames` +
        ((info.video || []).length ? `, ${info.video.length} fill${info.video.length === 1 ? "" : "s"} on the masked video` : ", nothing on the masked video") +
        ". Keep adjusting, or close the editor.");
    } catch (err) {
      this.say(`Couldn't save the mask: ${err.message}`, true);
    } finally {
      this.saving = false;
      this.syncFoot();
    }
  }

  clear() {
    const h = this.host;
    clearMaskOn(h.panel, h.item, false);
    h.apply(true);
    this.composed = null; this.cropBox = null;
    this.dirty = this.layers.length > 0;
    this.renderAll(); this.redraw();
    h.refreshMaskLayer();
    this.say("Mask removed from the video. Your layers are still here: Apply these Changes puts the mask back.");
  }

  startOver() {
    this.pushUndo();
    this.layers = [];
    this.layers.push(this.newLayer("auto"));
    this.sel = this.layers[0].id; this.drawing = null;
    this.fit = { ...FIT };
    this.grow = 0; this.feather = 0; this.invert = false; this.cropOn = false; this.context = 1.75;
    this.keepAudio = true; this.refStrength = 1; this.hide = "off"; this.hideSel.value = "off";
    this.blur = this.blurS.range.value = this.blurS.num.value = 24;
    this.syncHide();
    this.strength = 100;
    for (const [s, v] of [[this.growS, 0], [this.featherS, 0], [this.strengthS, 100], [this.contextS, 1.75], [this.refS, 1]]) {
      s.input.value = v.toFixed(s.digits);
    }
    this.invertIn.checked = false; this.cropIn.checked = false;
    if (this.audioIn) this.audioIn.checked = true;
    this.dirty = true;
    this.syncCrop(); this.renderAll(); this.redraw();
    this.fillHoles = false; this.fillIn.checked = false; this.fill = "layers"; this.fillSel.value = "layers"; this.syncFill();
    this.say("All layers deleted. The mask already saved on the video is still there until you press Apply these Changes. Undo brings the layers back.");
  }

  /* ---- Auto Mask ----------------------------------------------------- */

  async loadCheckpoints() {
    const list = await samCheckpoints();
    let saved = "";
    try { saved = localStorage.getItem(SAM_KEY) || ""; } catch (e) {}
    const sam = list.filter((c) => /sam3/i.test(c));
    setKids(this.ckpt, list.map((c) => el("option", { value: c }, c)));
    this.ckpt.value = list.includes(saved) ? saved : (sam[0] || "");
    if (!sam.length) {
      setKids(this.status, el("span", {}, "No SAM 3.1 checkpoint found for Auto Mask. Put ",
        el("a", { href: SAM_LINK, target: "_blank", rel: "noopener" }, "sam3.1_multiplex_fp16.safetensors"),
        " in models/checkpoints, then reopen the editor. Nothing is downloaded for you."));
      this.status.className = "gve-mkstatus err";
    }
  }

  async run(layer) {
    if (this.running) return;
    const h = this.host;
    const text = (layer.text || "").trim();
    const frames = (layer.marks || []).filter((m) => m.positive.length);
    if (!frames.length && !text) { this.say("Click on what you want masked, or type what it is, first.", true); return; }
    if (!this.ckpt.value) { this.say("Choose the Auto model first.", true); return; }
    const points = frames.length ? JSON.stringify({ frames: frames.map((m) => ({ time: m.time,
      positive: m.positive, negative: m.negative })) }) : "";
    const end = h.end >= h.dur - 0.05 ? 0 : +h.end.toFixed(3);
    const mode = layer.result ? (layer.runMode || "replace") : "replace";
    const part = this.runClips(layer).idx;         // null = the whole video
    const prompt = {
      2: { class_type: MASK_NODE, inputs: { ckpt: this.ckpt.value, video: h.item.file, text, points,
        start: +h.start.toFixed(3), end, threshold: 0.5, max_objects: Math.min(64, Math.max(0, Math.round(+layer.maxObjects || 0))), mode,
        base: (mode === "replace" && !part) ? "" : (layer.result || ""), every_frame: !!layer.everyFrame,
        run_clips: part ? JSON.stringify(part) : "",
        clips: JSON.stringify(HOOKS.clipSpans?.(h.start, h.end) || []), object_indices: String(layer.objectIndex || ""),
        rotate: h.rotate || 0, sam_size: +layer.samSize || 0 } },
    };
    this.running = layer.id;
    this.renderPanel();
    keepSam(true);                                 // it stays loaded for the next run, until the editor closes
    const skipped = (layer.marks || []).length - frames.length;
    this.say("Masking… (in the queue; a running generation finishes first)" +
      (skipped ? ` — ${skipped} frame(s) with only red dots are skipped` : ""));
    try {
      const r = await api.fetchApi("/prompt", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, client_id: api.clientId }) });
      const d = await r.json();
      this.runPid = d.prompt_id || null;
      if (this.stopping && this.runPid) { await this.cancelJob(this.runPid); throw new Error("stopped"); }
      if (!r.ok || d.error) {
        const errs = Object.values(d.node_errors || {}).flatMap((n) => (n.errors || []).map((x) => x.details || x.message || ""));
        throw new Error((d.error?.message || d.error || `HTTP ${r.status}`) + (errs.length ? `: ${errs.join("; ")}` : ""));
      }
      const info = await this.wait(d.prompt_id);
      if (!info) return;                  // the editor was closed meanwhile
      // Undo swaps in copies of the layers, and the layer may be gone.
      const target = this.layers.find((l) => l.id === layer.id);
      if (!target) { this.say(`${layer.name} was deleted while Auto Mask ran; its result was dropped.`); return; }
      this.pushUndo();
      Object.assign(target, { result: info.file, stale: false,
        result_info: { hit: info.hit, frames: info.frames, how: info.how, sprite: info.sprite } });
      this.dirty = true;
      this.say(`${layer.name}: found on ${info.hit} of ${info.frames} frames (${info.how}). ` +
        (this.host.maskShown ? "Scrub or play to check it, then Apply these Changes."
          : "The overlay is off — turn on ◐ show mask at the top to see it, then Apply these Changes."));
    } catch (err) {
      if (this.stopping || err.message === "stopped") this.say("Auto Mask stopped. The layer is as it was before.");
      else this.say(`Auto Mask failed: ${err.message}`, true);
    } finally {
      this.running = null; this.runPid = null; this.stopping = false; this.endWait = null;
      this.renderAll();
      this.redraw();
    }
  }

  /** Stop the Auto Mask run: out of the queue if it is waiting, interrupted if it is the job running now.
   *  Only this job is touched; a generation that is running is left alone. */
  async stopRun() {
    if (!this.running || this.stopping) return;
    this.stopping = true;
    this.renderPanel();
    this.say("Stopping Auto Mask…");
    if (!this.runPid) return;               // still being sent: run() stops it as soon as it has its id
    await this.cancelJob(this.runPid);
    this.endWait?.(new Error("stopped"));
  }

  async cancelJob(pid) {
    const post = (path, body) => api.fetchApi(path, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body) });
    try {
      const q = await (await api.fetchApi("/queue")).json();
      const has = (list) => (list || []).some((e) => Array.isArray(e) && e[1] === pid);
      if (has(q.queue_pending)) await post("/queue", { delete: [pid] });
      else if (has(q.queue_running)) await post("/interrupt", { prompt_id: pid });
    } catch (e) { /* the wait below ends the run either way */ }
  }

  /** The job's mask info, or null if the editor closes first. The websocket's
   *  executed event carries it the moment the job ends; /history is asked
   *  every few seconds too, in case that message was missed. A history
   *  request that hangs or fails is retried, and only a long run of
   *  failures gives up, with the reason. */
  wait(pid) {
    return new Promise((resolve, reject) => {
      let done = false, asking = false, failures = 0;
      const finish = (err, info = null) => {
        if (done) return;
        done = true;
        clearInterval(timer);
        for (const [k, f] of Object.entries(on)) api.removeEventListener(k, f);
        if (err) reject(err); else resolve(info);
      };
      const on = {
        executed: (e) => {
          const info = e.detail?.prompt_id === pid && e.detail.output?.geiru_mask?.[0];
          if (info) finish(null, info);
        },
        execution_error: (e) => {
          if (e.detail?.prompt_id === pid)
            finish(new Error(e.detail.exception_message || "the job failed — the ComfyUI console has the details"));
        },
        execution_interrupted: (e) => { if (e.detail?.prompt_id === pid) finish(new Error("the job was cancelled")); },
      };
      for (const [k, f] of Object.entries(on)) api.addEventListener(k, f);
      this.endWait = (err) => finish(err);       // the Stop button ends the wait at once
      const started = Date.now();
      const timer = setInterval(async () => {
        if (this.closed) return finish(null);
        if (Date.now() - started > 30 * 60 * 1000) return finish(new Error("no result after 30 minutes"));
        if (asking) return;
        asking = true;
        const ctl = new AbortController();
        const cut = setTimeout(() => ctl.abort(), 10000);
        try {
          const r = await api.fetchApi(`/history/${pid}`, { signal: ctl.signal });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const entry = (await r.json())?.[pid];
          failures = 0;
          if (!entry?.status || entry.status.completed === undefined) return;
          if (entry.status.status_str !== "success") {
            const msg = (entry.status.messages || []).map((m) => m[0] === "execution_error" ? m[1]?.exception_message : "")
              .find(Boolean);
            return finish(new Error(msg || "the job failed — the ComfyUI console has the details"));
          }
          const info = ((entry.outputs?.["2"] || {}).geiru_mask || [])[0];
          finish(info ? null : new Error("the job finished without a mask"), info || null);
        } catch (err) {
          failures += 1;
          if (failures >= 20) finish(new Error(`couldn't read the job's result from ComfyUI (${err.name === "AbortError" ? "no answer" : err.message})`));
        } finally {
          clearTimeout(cut);
          asking = false;
        }
      }, 3000);
    });
  }
}


function coverRect(w, h, aspect) {
  const px = (w || 1) / (h || 1);
  if (px > aspect) { const cw = aspect / px; return { x: (1 - cw) / 2, y: 0, w: cw, h: 1 }; }
  const ch = px / aspect;
  return { x: 0, y: (1 - ch) / 2, w: 1, h: ch };
}

/** The trim/crop editor for an item that doesn't live in a Media Loader.
 *  Edits are written to `item` on Apply, then `onApply(item)` runs. */

const ASPECTS = [
  [1, 1, "Square"], [2, 3, "Portrait Photo"], [3, 2, "Photo"],
  [3, 4, "Portrait Standard"], [4, 3, "Standard"],
  [9, 16, "Portrait Widescreen"], [16, 9, "Widescreen"],
  [9, 21, "Portrait Ultrawide"], [21, 9, "Ultrawide"],
];

/** Where object-fit:contain actually draws inside an element, in element
 *  coordinates. CSS can't express this (percentage max-heights need a
 *  definite parent, and aspect-ratio won't override a set dimension), so the
 *  overlay boxes are measured and positioned in script. */
function drawnBox(mediaEl, natW, natH) {
  const bw = mediaEl.clientWidth, bh = mediaEl.clientHeight;
  const nw = natW || mediaEl.naturalWidth || mediaEl.videoWidth;
  const nh = natH || mediaEl.naturalHeight || mediaEl.videoHeight;
  if (!bw || !bh || !nw || !nh) return null;
  const nat = nw / nh, box = bw / bh;
  const w = nat > box ? bw : bh * nat;
  const h = nat > box ? bw / nat : bh;
  return { x: (bw - w) / 2, y: (bh - h) / 2, w, h };
}

/** A quarter-turned image keeps its pre-rotation layout box, so constrain it
 *  to the tile's shorter side — after the turn it then fits either way. */
function fitTurned(img) {
  const place = () => {
    const p = img.parentElement;
    if (!p) return;
    const side = Math.min(p.clientWidth, p.clientHeight);
    if (!side) return;
    img.style.maxWidth = `${side}px`;
    img.style.maxHeight = `${side}px`;
  };
  place();
  img.addEventListener("load", place);
  if (typeof ResizeObserver === "function") {
    if (img._mmlTurnRO) img._mmlTurnRO.disconnect();
    const ro = new ResizeObserver(place);
    img._mmlTurnRO = ro;
    ro.observe(img.parentElement || img);
  }
}

/** Keep an overlay box glued to the drawn media, now and on every resize. */
/** Where the picture is actually PAINTED, in hostEl's coordinate space.
 *
 *  drawnBox() above reads the LAYOUT box, which a CSS transform does not
 *  touch. That is right for the thumbnail path, where `.gve-cropfit` carries
 *  the same transform as the image and the two share one frame. The editor
 *  rotates only the image, so its overlay has to be placed where the pixels
 *  land: getBoundingClientRect() does account for transforms.
 *
 *  It also positions against hostEl rather than the media element. drawnBox
 *  returns offsets measured inside the media box but the overlay is a child
 *  of the stage; those two agreed only while the media filled the stage.
 *  sizeMedia() gives a turned preview an explicit width and centres it, so
 *  they no longer do — the marquee landed in the letterbox beside the image.
 *
 *  natW/natH describe the DISPLAYED orientation. The rotate handler swaps
 *  item.width/height on every quarter turn, so passing those is already
 *  correct; naturalWidth/naturalHeight are upright and only stand in before
 *  the media has decoded. */
function paintedBox(mediaEl, natW, natH, hostEl) {
  const host = hostEl && hostEl.getBoundingClientRect();
  if (!host || !host.width) return null;
  const r = mediaEl.getBoundingClientRect();
  const bw = r.width, bh = r.height;
  const nw = natW || mediaEl.naturalWidth || mediaEl.videoWidth;
  const nh = natH || mediaEl.naturalHeight || mediaEl.videoHeight;
  if (!bw || !bh || !nw || !nh) return null;
  // object-fit:contain letterboxes inside the element when the element's
  // aspect and the media's disagree — the cap on the long edge can do that.
  const nat = nw / nh, box = bw / bh;
  const w = nat > box ? bw : bh * nat;
  const h = nat > box ? bw / nat : bh;
  return { x: r.left - host.left + (bw - w) / 2,
           y: r.top - host.top + (bh - h) / 2, w, h };
}

function fitToMedia(mediaEl, boxEl, natW, natH, hostEl) {
  const place = () => {
    const d = hostEl ? paintedBox(mediaEl, natW, natH, hostEl)
                     : drawnBox(mediaEl, natW, natH);
    if (!d) return;
    Object.assign(boxEl.style, {
      left: `${d.x}px`, top: `${d.y}px`,
      width: `${d.w}px`, height: `${d.h}px`,
    });
  };
  place();
  mediaEl.addEventListener("load", place);
  mediaEl.addEventListener("loadedmetadata", place);
  if (typeof ResizeObserver === "function") {
    // One observer per element, ever: render() runs often and an observer
    // left behind on each pass piles up until the browser stalls.
    if (mediaEl._mmlFitRO) mediaEl._mmlFitRO.disconnect();
    const ro = new ResizeObserver(place);
    mediaEl._mmlFitRO = ro;
    ro.observe(mediaEl);
    return () => { ro.disconnect(); if (mediaEl._mmlFitRO === ro) mediaEl._mmlFitRO = null; };
  }
  return () => {};
}

/** Size actually sent after a crop, for badges and tooltips. */
function outSize(item) {
  let w = item.width, h = item.height;
  if (!w || !h) return [w, h];
  const turn = ((parseInt(item.rotate, 10) || 0) % 360 + 360) % 360;
  if (turn === 90 || turn === 270) { const t = w; w = h; h = t; }
  const c = item.crop;
  if (c) {
    w = Math.max(16, Math.round(w * (c.w ?? 1)));
    h = Math.max(16, Math.round(h * (c.h ?? 1)));
  }
  const cap = parseInt(item.resize, 10) || 0;
  if (cap > 0 && Math.max(w, h) > cap) {
    const k = cap / Math.max(w, h);
    w = Math.max(16, Math.round(w * k));
    h = Math.max(16, Math.round(h * k));
  }
  return [w, h];
}

/** Nearest standard ratio to w:h, with how far off it is. */
function nearestAspect(w, h) {
  const target = w / h;
  let best = ASPECTS[0], bestErr = Infinity;
  for (const a of ASPECTS) {
    const err = Math.abs(a[0] / a[1] - target) / target;
    if (err < bestErr) { bestErr = err; best = a; }
  }
  return { a: best[0], b: best[1], name: best[2], err: bestErr };
}

/** Ratio as a decimal, normalised to 1 on the short side: "2.35:1", "1:1.85". */
function decimalRatio(w, h) {
  return w >= h ? `${(w / h).toFixed(2)}:1` : `1:${(h / w).toFixed(2)}`;
}

/** "16:9", "\u224816:9" when close, or a plain decimal when no standard
 *  ratio is near enough to name honestly. */
function ratioLabel(w, h) {
  if (!w || !h) return "";
  const n = nearestAspect(w, h);
  if (n.err > 0.10) return decimalRatio(w, h);
  return `${n.err <= 0.005 ? "" : "\u2248"}${n.a}:${n.b}`;
}

/** "1290\u00d7720 \u00b7 16:9". */
function dimsLabel(w, h) {
  return w && h ? `${w}\u00d7${h} \u00b7 ${ratioLabel(w, h)}` : "";
}

/** Longer form for tooltips: names the preset and the exact ratio. */
function dimsTitle(name, w, h) {
  if (!w || !h) return name;
  const n = nearestAspect(w, h);
  if (n.err <= 0.005)
    return `${name}\n${w}\u00d7${h} \u2014 ${n.a}:${n.b} (${n.name})`;
  return `${name}\n${w}\u00d7${h} \u2014 ${decimalRatio(w, h)}, ` +
    `closest preset ${n.a}:${n.b} (${n.name}, ${(n.err * 100).toFixed(1)}% off)`;
}


/* ---- the Geiru look: the Audio Splitter's greys and pinks instead of blue -------------------------------------- */
const GEIRU_CSS = `
.gve-tmover{font-family:sans-serif;}
.gve-tmmodal{background:#232323;border:1px solid #D4537E;color:#ddd;}
.gve-btn{background:#353535;border:1px solid #4a4a4a;color:#ddd;border-radius:4px;}
.gve-btn:hover{background:#404040;}
.gve-btn.primary{background:#72243E;border-color:#993556;color:#fff;}
.gve-btn.primary:hover{background:#8a2c4b;}
.gve-btn.on,.gve-mktab.on{background:#3a1f2c;border-color:#D4537E;color:#F4C0D1;}
.gve-mkmode .gve-btn.on{border-color:#D4537E;color:#fff;background:#72243E;}
.gve-seg{border-color:#4a4a4a;}
.gve-seg button.on{background:#72243E;color:#fff;}
.gve-tabs{display:inline-flex;gap:4px;margin-left:6px;}
.gve-tabs .gve-mktab:not(.on){background:#2b2b2b;border-color:#555;color:#ccc;}
.gve-lyrcard{background:#1a1a1a;border-color:#333;}
.gve-lyrrow.sel{border-color:#D4537E;background:#2a1820;}
.gve-tmcrop{border-color:#ED93B1;}
.gve-tmcorner{background:#ED93B1;}
.gve-tmsel{background:#72243E;}
.gve-tmhandle{background:#D4537E;}
.gve-tmhandle:hover{background:#ED93B1;box-shadow:0 0 6px rgba(212,83,126,.7);}
.gve-tmtitle{color:#eee;}
.gve-mkgo{background:#72243E;border-color:#993556;color:#fff;}
.gve-fillsw{display:inline-block;width:18px;height:18px;border-radius:4px;border:1px solid #666;flex:0 0 auto;}
.gve-tmmodal input[type=range]{accent-color:#D4537E;}
.gve-tmmodal input[type=checkbox]{accent-color:#D4537E;}
.gve-tmmodal input[type=color]{width:28px;height:20px;padding:0;border:1px solid #666;background:none;}
`;
let geiruCssDone = false;

/** Open the Edit screen for a Geiru Video Splitter's video.
 *  item: the video ({kind: "video", file, name, width, height, duration, fps, has_audio, trim?, crop?, mask...}); the
 *        editor writes its edits onto it. hooks: { onCommit(item), say(text, bad), h3limit, clipSpans(start, end),
 *        upload(file, subfolder) -> annotated file, exportVideo(kind, say) -> message, onClose() }.
 *  For the Depth tab: depthBody(item) -> what /depth_info asks for, onDepth(settings), depthChanged(), sendsDepth().
 *  opts.tab: the tab it opens on ("trim", "mask" or "depth"). */
export function openVideoEditor(item, hooks = {}, opts = {}) {
  for (const k of Object.keys(HOOKS)) delete HOOKS[k];
  Object.assign(HOOKS, hooks);
  injectCSS();
  if (!geiruCssDone) { document.head.append(el("style", { textContent: GEIRU_CSS })); geiruCssDone = true; }
  const panel = {
    items: [item],
    live: () => item,
    commit: () => hooks.onCommit?.(item),
    say: (text, bad) => hooks.say?.(text, bad),
    render() { }, count() { }, maskCheck() { },
  };
  return new TrimModal(panel, item, { noAdd: true, tab: opts.tab || "trim" });
}

export { viewURL, maskOverlay, fillAlpha, savedFills, keepSam, TRIM_FPS, savedExtras, savedStrength, savedFit, savedCore };
