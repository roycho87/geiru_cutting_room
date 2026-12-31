// Geiru Video Splitter: the node's panel. Laid out and styled like the Geiru Audio Splitter (the same
// file row, settings pills, buttons and clip timeline), with a filmstrip where the waveform is, and a charcoal body so
// the video side is told apart from the audio side. The Edit screen is geiru_video_edit.mjs (from Adudeguyman's
// Fantastic H3 Prompt Builder media loader, MIT).
import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import { copyText } from "./geiru_copy.mjs?v=g1";
import { keeps, keptHeight, followHeight } from "./geiru_panel_height.mjs?v=g1";
import { signal, onSignal, watch } from "./geiru_signals.mjs?v=g1";
import { openVideoEditor, viewURL, maskOverlay, savedStrength, savedFit, savedCore, savedFills, fillAlpha, keepSam } from "./geiru_video_edit.mjs?v=d13";
import { DepthView, ViewChecks, depthInfo, adjustedCopy, liveAdjust, H3DEPTH } from "./geiru_video_depth.mjs?v=d11";

const NODE = "GeiruVideoSplitter";
const SIDE_NODES = {};
const COUNTER = "H3ClownShotCounter";
const ROUTE = "/geiru_video";
const FPS = 24;
const TITLE_PINK = "#c2407a";
const CHARCOAL = "#2e2e33";        // the video side: Geiru Video Repair (and the Video Splitter before it went purple)
const PURPLE = "#140828";          // the Video Splitter: dark purple body
const BLACK = "#000000";           // the audio side, like the Audio Splitter
const LIGHT_BODY = "#6e2347";      // ComfyUI light theme: the Geiru Context Suite's body colour
const MIN_W = 500;
const HIDDEN = ["edit_state", "video_vae", "audio_vae", "clip_seconds", "overlap_frames", "number_of_clips", "split_name", "size_limit", "bypass", "modified_output"];
const DEPTH_OUT = "depth map";
const VIDEO_RE = /\.(mp4|mov|mkv|webm|m4v|avi)$/i;

const CSS = `.gvs{display:flex;flex-direction:column;gap:6px;color:#ece4ff;font:11px/1.3 sans-serif;width:100%;box-sizing:border-box;padding:0 0 4px;}
.gvs *{box-sizing:border-box;}
.gvs-credit{color:#b39ae6;font-size:10px;}
.gvs-pn{background:#1c0d36;border:1px solid #a274ff;border-radius:8px;padding:7px;}
.gvs-file{display:flex;align-items:center;gap:6px;background:#0a0416;border-radius:5px;height:24px;padding:0 6px;min-width:0;border:1px solid #7347d6;flex:1;}
.gvs-file.drag{border-color:#D4537E;}
.gvs-sess{background:#1c0d36;border:1px solid #D4537E;border-radius:6px;padding:6px;margin:4px 0 6px;flex-direction:column;gap:5px;flex-shrink:0;}
.gvs-sess input{flex:1;min-width:0;height:22px;background:#0a0416;color:#ece4ff;border:1px solid #7347d6;border-radius:4px;padding:0 6px;font:11px sans-serif;}
.gvs-sess .ls{max-height:170px;overflow-y:auto;}
.gvs-sess .it{display:flex;gap:8px;align-items:baseline;padding:3px 6px;border-radius:3px;cursor:pointer;color:#ece4ff;}
.gvs-sess .it:hover{background:#72243E;}
.gvs-sess .it .n{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.gvs-sess .it .d{color:#b39ae6;font-size:10px;white-space:nowrap;}
.gvs-sess .it .au{color:#FAC775;font-size:9px;}
.gvs-sess .hint{color:#b39ae6;font-size:10px;}
.gvs-dim{color:#b39ae6;}
.gvs-b.pk.stop{background:#A32D2D;border-color:#E24B4A;color:#fff;}
.gvs-pm{display:inline-block;width:18px;height:14px;line-height:12px;text-align:center;margin-left:2px;background:#2a1650;border:1px solid #7347d6;border-radius:7px;color:#ece4ff;font:bold 11px/12px sans-serif;cursor:pointer;user-select:none;vertical-align:middle;}
.gvs-pm:hover{background:#72243E;border-color:#D4537E;}
.gvs-file .nm{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.gvs-file .dim{color:#b39ae6;}
.gvs-ic{cursor:pointer;color:#b39ae6;padding:0 2px;}
.gvs-ic:hover{color:#fff;}
.gvs-lkbox{display:inline-flex;align-items:center;height:20px;box-sizing:border-box;border:1px solid #7347d6;border-radius:4px;background:#0a0416;}
.gvs-lkbox select,.gvs-lkbox input{border:none !important;background:transparent !important;height:18px !important;outline:none;}
.gvs-lkbox select option{background:#1c0d36;color:#ece4ff;}
.gvs-lkbox.on{border-color:#D4537E;}
.gvs-lock{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;width:20px;height:18px;color:#b39ae6;cursor:pointer;}
.gvs-lock:hover{color:#fff;}
.gvs-lock.on{color:#ED93B1;}
.gvs-row{display:flex;gap:5px;align-items:center;min-width:0;}
.gvs > *, .gvs-col > *, .gvs-pn > *{flex-shrink:0;}
.gvs-b.masked{background:#7a2748;border-color:#D4537E;color:#fff;}
.gvs-cropbox{position:absolute;border:1.5px dashed #F4C0D1;box-shadow:0 0 0 2000px rgba(0,0,0,.62);pointer-events:none;box-sizing:border-box;}
.gvs-b.snapoff{opacity:.55;cursor:default;}
.gvs-b.gvs-snap{white-space:pre-line !important;flex:0 0 auto;width:100%;height:auto;min-height:24px;white-space:normal;line-height:1.25;padding:3px 6px;box-sizing:border-box;}
.gvs-checks.gvd-checks{display:flex;flex:1 1 0;min-width:0;flex-wrap:wrap;gap:4px 12px;justify-content:flex-start;align-items:center;}
.gvs-vtag{position:absolute;left:3px;bottom:3px;padding:1px 5px;border-radius:3px;background:#D4537E;color:#fff;font:10px sans-serif;pointer-events:none;}
.gvs-b{cursor:pointer;border:1px solid #7347d6;background:#2a1650;color:#ece4ff;border-radius:4px;height:24px;padding:0 6px;font:11px sans-serif;flex:1;white-space:nowrap;}
.gvs-b:hover{background:#3d2175;border-color:#b794ff;}
.gvs-b:disabled{opacity:.45;cursor:default;}
.gvs-b.pk{background:#72243E;border-color:#993556;color:#fff;}
.gvs-b.pk:hover{background:#8a2c4b;border-color:#D4537E;}
.gvs-b.rec{border-color:#a33;color:#F09595;flex:0 0 auto;}
.gvs-b.rec.on{background:#791F1F;color:#fff;}
.gvs-b.sm{flex:0 0 auto;}
.gvs-b.t{height:20px;flex:0 0 auto;font-size:10px;padding:0 5px;}
.gvs-w{display:flex;justify-content:space-between;align-items:center;background:#0a0416;border:1px solid #7347d6;border-radius:10px;height:20px;padding:0 4px 0 10px;min-width:0;}
.gvs-w>span{color:#b39ae6;white-space:nowrap;}
.gvs-w input,.gvs-w select{background:transparent;color:#ece4ff;border:none;text-align:right;font:11px sans-serif;width:90px;height:18px;outline:none;min-width:0;}
.gvs-w select{text-align-last:right;}
.gvs-w select option{background:#1c0d36;color:#ece4ff;}
.gvs-w input:focus{background:#2c1754;border-radius:4px;}
.gvs-grid{display:grid;grid-template-columns:1fr 1fr;gap:4px 6px;}
.gvs-col{display:flex;flex-direction:column;gap:4px;}
.gvs-gl{color:#b39ae6;font-size:10px;}
.gvs-sepbar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;background:#1c0d36;border:1px solid #7347d6;border-radius:5px;padding:4px 8px;margin:3px 0;font:12px sans-serif;color:#ece4ff;}
.gvs-sepbar select{background:#2a1650;color:#ece4ff;border:1px solid #7347d6;border-radius:3px;}
.gvs-sepbar label{white-space:nowrap;cursor:pointer;}
.gvs-bar{flex:1;height:5px;background:#2c1754;border-radius:3px;overflow:hidden;}
.gvs-bar div{height:5px;width:0;background:#D4537E;}
.gvs-bar.busy div{width:35%;animation:gvsbusy 1.2s ease-in-out infinite;}
@keyframes gvsbusy{0%{margin-left:-35%}100%{margin-left:100%}}
.gvs-mini{position:absolute;top:0;left:0;width:64px;height:36px;transform:translateX(-50%);border:1.5px solid #D4537E;border-radius:4px;overflow:hidden;background:#000;}
.gvs-mini canvas{width:100%;height:100%;display:block;}
.gvs-mini .x{position:absolute;right:1px;top:1px;width:13px;height:13px;border-radius:2px;background:rgba(0,0,0,.65);color:#fff;font-size:10px;line-height:13px;text-align:center;cursor:pointer;}
.gvs-msg{color:#b39ae6;min-height:13px;}
.gvs-out{color:#ece4ff;}
.gvs-pick{flex:0 0 104px;width:104px;background:#0a0416;color:#ece4ff;border:1px solid #7347d6;border-radius:4px;height:24px;font:11px sans-serif;outline:none;}
.gvs-pick option{background:#1c0d36;color:#ece4ff;}
.gvs-by{display:flex;align-items:center;gap:6px;color:#ece4ff;cursor:pointer;user-select:none;}
.gvs-by input{accent-color:#D4537E;margin:0;}
.gvs-body{display:flex;flex-direction:column;gap:6px;}
.gvs-body > *{flex-shrink:0;}
.gvs-body.off{opacity:.3;pointer-events:none;filter:grayscale(1);}
.gvs input[type=number]::-webkit-inner-spin-button,.gvs input[type=number]::-webkit-outer-spin-button{-webkit-appearance:none;margin:0;}
.gvs input[type=number]{-moz-appearance:textfield;}
.gvs-dd{position:relative;flex:0 0 120px;width:120px;}
.gvs-dd.full{flex:0 0 auto;width:100%;}
.gvs-dd.inrow{position:static;flex:0 0 0;width:0;}
.gvs-dd.inrow .gvs-dd-b{display:none;}
.gvs-dd.inrow .gvs-dd-pop{left:0;right:0;width:auto;max-width:none;}
.gvs-dd.trk{position:static;width:100%;flex:none;display:block;}
.gvs-dd.trk .gvs-dd-pop{position:static;width:auto;max-width:none;margin-top:4px;box-shadow:none;}
.gvs-file .nm:hover{color:#ED93B1;}
.gvs-dd-b{width:100%;height:24px;background:#0a0416;color:#ece4ff;border:1px solid #7347d6;border-radius:4px;font:11px sans-serif;text-align:left;padding:0 6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer;}
.gvs-dd-pop{position:absolute;right:0;top:26px;z-index:20;width:300px;max-width:300px;background:#1c0d36;border:1px solid #D4537E;border-radius:6px;padding:5px;flex-direction:column;gap:4px;box-shadow:0 6px 18px #000a;}
.gvs-dd.full .gvs-dd-pop{left:0;right:auto;width:100%;}
.gvs-dd-pop input{background:#0a0416;color:#ece4ff;border:1px solid #7347d6;border-radius:4px;height:24px;font:12px sans-serif;padding:0 6px;outline:none;}
.gvs-dd-list{max-height:220px;overflow-y:auto;}
.gvs-dd-i{display:flex;align-items:center;gap:6px;padding:3px 6px;border-radius:3px;cursor:pointer;color:#ece4ff;}
.gvs-dd-i .n{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.gvs-dd-i .d{flex:0 0 auto;color:#b39ae6;font-size:10px;font-variant-numeric:tabular-nums;}
.gvs-dd-i .l{flex:0 0 auto;height:16px;line-height:16px;padding:0 6px;border-radius:3px;background:#72243E;color:#fff;font-size:10px;}
.gvs-dd-i .l:hover{background:#993556;}
.gvs-dd-i .p{flex:0 0 18px;height:16px;line-height:16px;text-align:center;border-radius:3px;background:#2a1650;color:#ece4ff;font-size:9px;}
.gvs-dd-i .p:hover{background:#b794ff;color:#000;}
.gvs-dd-i:hover{background:#72243E;}
.gvs-dd-i.on{color:#ED93B1;}
.gvs-dd-more{color:#b39ae6;font-size:10px;padding:0 4px;}
.gvs-sep{width:1px;height:18px;background:#7347d6;margin:0 1px;}
.gvs-b.t.on,.gvs-b.tg.on{border-color:#b794ff;color:#dcc9ff;}
.gvs-b.sp{display:inline-flex;align-items:center;gap:3px;}
.gvs-tb .gvs-b.sp input{width:46px;height:16px;background:#0a0416;border:1px solid #7347d6;text-align:right;}
.geiru-light .gvs{color:#2a2427;}
.geiru-light .gvs-credit,.geiru-light .gvs-gl,.geiru-light .gvs-dim,.geiru-light .gvs-msg{color:#6f666a;}
.geiru-light .gvs-pn,.geiru-light .gvs-sepbar,.geiru-light .gvs-side{background:#fbf7f9;border-color:#d9b7c5;color:#2a2427;}
.geiru-light .gvs-file,.geiru-light .gvs-w,.geiru-light .gvs-trfull,.geiru-light .gvs-pick,.geiru-light .gvs-dd-b{background:#fff;color:#2a2427;border-color:#d9b7c5;}
.geiru-light .gvs-file .dim,.geiru-light .gvs-w>span,.geiru-light .gvs-lb,.geiru-light .gvs-hd,.geiru-light .gvs-ic,.geiru-light .gvs-tb .lab,.geiru-light .gvs-dd-more,.geiru-light .gvs-sess .hint,.geiru-light .gvs-sess .it .d,.geiru-light .gvs-dd-i .d{color:#6f666a;}
.geiru-light .gvs-ic:hover{color:#1f1a1c;}
.geiru-light .gvs-w input,.geiru-light .gvs-w select,.geiru-light .gvs-out,.geiru-light .gvs-adv,.geiru-light .gvs-by{color:#2a2427;}
.geiru-light .gvs-w input:focus{background:#f3e9ee;}
.geiru-light .gvs-w select option,.geiru-light .gvs-pick option{background:#fff;color:#2a2427;}
.geiru-light .gvs-b,.geiru-light .gvs-tab,.geiru-light .gvs-pm,.geiru-light .gvs-spin span,.geiru-light .gvs-dd-i .p{background:#fff;border-color:#d9b7c5;color:#2a2427;}
.geiru-light .gvs-b:hover,.geiru-light .gvs-tab:hover{background:#f3e9ee;}
.geiru-light .gvs-b.pk,.geiru-light .gvs-tab.on,.geiru-light .gvs-seg span.on{background:#c2407a;border-color:#a8336a;color:#fff;}
.geiru-light .gvs-b.pk:hover{background:#a8336a;}
.geiru-light .gvs-b.rec{color:#b3261e;border-color:#e08a8a;}
.geiru-light .gvs-b.rec.on,.geiru-light .gvs-b.pk.stop{background:#b3261e;color:#fff;}
.geiru-light .gvs-b.t.on,.geiru-light .gvs-b.tg.on{border-color:#2a9d7d;color:#1f7a61;}
.geiru-light .gvs-sepbar select,.geiru-light .gvs-tb input,.geiru-light .gvs-sess input,.geiru-light .gvs-dd-pop input,.geiru-light .gvs-tb .gvs-b.sp input{background:#fff;color:#2a2427;border-color:#d9b7c5;}
.geiru-light .gvs-bar{background:#ead9e0;}
.geiru-light .gvs-sess,.geiru-light .gvs-dd-pop{background:#fff;box-shadow:0 6px 18px #0003;}
.geiru-light .gvs-sess .it,.geiru-light .gvs-dd-i{color:#2a2427;}
.geiru-light .gvs-sess .it:hover,.geiru-light .gvs-dd-i:hover,.geiru-light .gvs-pm:hover,.geiru-light .gvs-spin span:hover{background:#f3e9ee;color:#1f1a1c;}
.geiru-light .gvs-dd-i.on,.geiru-light .gvs-file .nm:hover{color:#b0346b;}
.geiru-light .gvs-sep{background:#d9b7c5;}
.gvs-strip{display:flex;gap:8px;align-items:stretch;}
.gvs-strip canvas.tl{width:100%;height:120px;display:block;border-radius:4px;background:#0a0416;cursor:pointer;touch-action:none;}
.gvs-vbox>.gvs-snap{width:0;min-width:100%;box-sizing:border-box;white-space:pre-line;overflow-wrap:anywhere;}   /* never wider than the picture */
.gvs-vbox{flex:0 0 auto;display:flex;flex-direction:column;gap:4px;padding:5px;border:1.5px solid #D4537E;border-radius:6px;background:#1c0d36;}
.gvs-view{position:relative;width:213px;height:196px;border-radius:4px;overflow:hidden;background:#000;}
.gvs-tcol{flex:1;min-width:0;display:flex;flex-direction:column;gap:6px;}
.gvs-info{display:grid;grid-template-columns:auto 1fr auto 1fr;gap:2px 8px;font:11px sans-serif;color:#ece4ff;align-content:start;}
.gvs-info .k{color:#b39ae6;white-space:nowrap;}
.gvs-info .v{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;}
.gvs-info .v.pk{color:#F4C0D1;}
.gvs-view video{width:100%;height:100%;object-fit:contain;display:block;}
.gvs-list{max-height:200px;overflow-y:auto;background:#1c0d36;border:1px solid #D4537E;border-radius:6px;padding:5px;flex-direction:column;gap:2px;}
.gvs-list .it{display:flex;gap:8px;padding:3px 6px;border-radius:3px;cursor:pointer;color:#ece4ff;}
.gvs-list .it:hover{background:#72243E;}
.gvs-list .it .n{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.gvs-list .it .d{color:#b39ae6;font-size:10px;white-space:nowrap;}
.gvs-list input{background:#0a0416;color:#ece4ff;border:1px solid #7347d6;border-radius:4px;height:22px;font:11px sans-serif;padding:0 6px;outline:none;flex:1;min-width:0;}
.geiru-light .gvs{color:#2a2427;}
.geiru-light .gvs-credit,.geiru-light .gvs-gl,.geiru-light .gvs-dim,.geiru-light .gvs-msg{color:#6f666a;}
.geiru-light .gvs-pn{background:#fbf7f9;color:#2a2427;}
.geiru-light .gvs-vbox{background:#fff;border-color:#c2407a;}
.geiru-light .gvs-info{color:#2a2427;}
.geiru-light .gvs-info .v.pk{color:#b0346b;}
.geiru-light .gvs-file,.geiru-light .gvs-w{background:#fff;color:#2a2427;}
.geiru-light .gvs-w>span,.geiru-light .gvs-file .dim,.geiru-light .gvs-ic{color:#6f666a;}
.geiru-light .gvs-w input,.geiru-light .gvs-w select,.geiru-light .gvs-out,.geiru-light .gvs-by{color:#2a2427;}
.geiru-light .gvs-b,.geiru-light .gvs-pm{background:#fff;border-color:#d9b7c5;color:#2a2427;}
.geiru-light .gvs-b.pk{background:#c2407a;border-color:#a8336a;color:#fff;}
.geiru-light .gvs-list{background:#fff;}.geiru-light .gvs-list .it{color:#2a2427;}
.gvs input[type=checkbox]{appearance:none;-webkit-appearance:none;flex:0 0 auto;width:14px;height:14px;margin:0;vertical-align:middle;border:1px solid #7347d6;border-radius:4px;background:#0a0416 center/12px no-repeat;cursor:pointer;}
.gvs input[type=checkbox]:hover{border-color:#b794ff;}
.gvs input[type=checkbox]:checked{background-color:#D4537E;border-color:#D4537E;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12' fill='none' stroke='white' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M2.5 6.2l2.4 2.4 4.6-5'/%3E%3C/svg%3E");}
.geiru-light .gvs-w span:not(.gvs-pm),.geiru-light .gvs-info .k{color:#6f666a;}
.geiru-light .gvs input[type=checkbox]:not(:checked){background-color:#fff;border-color:#d9b7c5;}
`;

let cssOnce = false;
function injectCss() {
  if (cssOnce) return;
  cssOnce = true;
  const s = document.createElement("style");
  s.textContent = CSS;
  document.head.appendChild(s);
}
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
const W = (node, name) => node.widgets?.find((w) => w.name === name);
const clipFrames = (s) => { const f = Math.max(5, Math.round(s * FPS)); return 5 + 17 * Math.ceil((f - 5) / 17); };
const snapOv = (o) => (o < 2.5 ? 0 : 5 + 17 * Math.max(0, Math.round((o - 5) / 17)));
const maxOv = (L) => { const n = Math.floor((L / 2 - 5) / 17); return n < 0 ? 0 : 5 + 17 * n; };
const secTxt = (L) => String(+(L / FPS).toFixed(3));
const fmtT = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;
const post = async (path, body) => (await api.fetchApi(ROUTE + path, { method: "POST", timeoutMs: null, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) })).json();

function lightTheme() {
  const v = Number(globalThis.LiteGraph?.nodeLightness);
  const on = Number.isFinite(v) && v > 0;
  document.documentElement.classList.toggle("geiru-light", on);
  return on;
}
function theme(node, dark) {
  const want = lightTheme() ? LIGHT_BODY : dark;
  if ([CHARCOAL, BLACK, PURPLE, LIGHT_BODY].includes(String(node.bgcolor || "").toLowerCase()) && node.bgcolor !== want) {
    node.bgcolor = want; node.setDirtyCanvas?.(true, true);
  }
}
function swallow(elm) {
  for (const t of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick", "contextmenu", "wheel", "keydown", "keyup"]) {
    elm.addEventListener(t, (e) => e.stopPropagation());
  }
}
function hideWidget(w) {
  if (!w) return;
  w.hidden = true;
  w.computeSize = () => [0, -4];
  w.type = "hidden";
  w.options = Object.assign({}, w.options, { socketless: true });
}
function dropHiddenSockets(node) {
  if (!node.inputs) return;
  for (let i = node.inputs.length - 1; i >= 0; i--) {
    const inp = node.inputs[i], nm = inp?.widget?.name;
    if (nm && HIDDEN.includes(nm) && inp.link == null) { if (node.removeInput) node.removeInput(i); else node.inputs.splice(i, 1); }
  }
  node.setDirtyCanvas?.(true, true);
}
async function upload(file, sub = "geiru_video") {
  const fd = new FormData();
  fd.append("image", file, file.name);
  fd.append("subfolder", sub);
  fd.append("type", "input");
  fd.append("overwrite", "true");
  const r = await api.fetchApi("/upload/image", { method: "POST", timeoutMs: null, body: fd });
  if (!r.ok) throw new Error("upload failed");
  const j = await r.json();
  return (j.subfolder ? j.subfolder + "/" : "") + j.name + " [input]";
}
function linkedShot(node) {
  const inp = node.inputs?.find((i) => i.name === "shot_number");
  if (!inp || inp.link == null) return null;
  const link = app.graph.links?.[inp.link] ?? app.graph.links?.get?.(inp.link);
  const src = watch(link && app.graph.getNodeById(link.origin_id));
  const w = src?.widgets?.find((x) => x.name === "shot_number");
  return w ? +w.value : null;
}
async function counterShot() {
  const c = (app.graph?._nodes || []).find((n) => n.type === COUNTER && watch(n).mode !== 2 && n.mode !== 4);
  if (!c) return null;
  if (W(c, "use_classic_counter")?.value !== false) return +W(c, "shot_number")?.value || 1;
  try {
    const r = await (await api.fetchApi("/clown/saved_shot?prefix=" + encodeURIComponent(W(c, "latent_prefix")?.value || ""))).json();
    return r.next || null;
  } catch { return null; }
}

// ------------------------------------------------------------------ state
// ---- Geiru Reference To Video: it decides the clips' size when the av_latent goes into it -------------------------
// either pack's: the experimental splitter also works with the public Geiru Reference To Video, and the other way around
const REF2V = ["GeiruReferenceToVideo", "GeiruReferenceToVideo" + "Experimental"];
const typeOf = (n) => n?.comfyClass ?? n?.type ?? null;
function ref2vOf(node) {
  const g = node.graph || app.graph;
  const look = (links, deep) => {
    for (const id of links ?? []) {
      const t = g?.links?.[id] ? g.getNodeById?.(g.links[id].target_id) : null;
      if (!t) continue;
      if (REF2V.includes(typeOf(t))) { if (watch(t).mode !== 2 && t.mode !== 4) return t; continue; }
      if (/^reroute/i.test(String(typeOf(t))) && deep < 20) { const r = look(watch(t).outputs?.[0]?.links, deep + 1); if (r) return r; }     // through reroute nodes
    }
    return null;
  };
  return look(node.outputs?.find((o) => o.name === "av_latent")?.links, 0);
}
/** One of its numbers: {value, set} where set(v) writes it (on the node, or on the plain number node wired in), or
 *  {value: null} when it comes from something that is only worked out during a run (a math node). */
function refNumber(ref, name) {
  const g = ref.graph || app.graph, inp = ref.inputs?.find((i) => i.name === name);
  const put = (n, w) => (v) => { w.value = v; w.callback?.(v); n.setDirtyCanvas?.(true, true); };
  if (inp?.link == null) { const w = W(ref, name); return w ? { value: +w.value, set: put(ref, w) } : { value: null }; }
  const src = g?.links?.[inp.link] ? watch(g.getNodeById?.(g.links[inp.link].origin_id)) : null;
  const w = src?.widgets?.find((x) => x.name === "value") || (/primitive|^int$|integer/i.test(String(typeOf(src) || "")) ? src?.widgets?.[0] : null);
  if (src && w && Number.isFinite(+w.value) && !(src.inputs ?? []).some((i) => i.link != null)) return { value: +w.value, set: put(src, w), wired: true };
  return { value: null, wired: true };
}
const snap32 = (v) => Math.max(32, Math.round(v / 32) * 32);
/** What the node reads from Geiru Reference To Video: null when the av_latent doesn't go into one. */
function refTarget(node) {
  const ref = ref2vOf(node); if (!ref) return null;
  const w = refNumber(ref, "width"), h = refNumber(ref, "height");
  const known = w.value > 0 && h.value > 0;
  return { ref, w, h, known, size: known ? [snap32(w.value), snap32(h.value)] : null, canSet: !!(w.set && h.set) };
}
/** The video's own shape as the Edit screen frames it (turned and cropped): [width, height] in pixels. */
function videoShape(node) {
  const st = getState(node); if (!st.file) return null;
  const c = st.crop || {};
  return [(+st.width || 0) * (c.w ?? 1), (+st.height || 0) * (c.h ?? 1)];
}
// The aspect ratios, their order and the rounding are hyukudan's Kirei ComfyUI Video Resolution node's (MIT).
const ASPECTS = [["1:1", 1, 1, "Square"], ["16:9", 16, 9, "Widescreen"], ["19:9", 19, 9, "Cinematic Mobile"], ["2.39:1", 239, 100, "CinemaScope"],
  ["9:16", 9, 16, "Vertical"], ["4:3", 4, 3, "Classic"], ["5:4", 5, 4, "Classic Photo"], ["3:4", 3, 4, "Portrait"], ["4:5", 4, 5, "Social Portrait"],
  ["21:9", 21, 9, "Ultrawide"], ["9:21", 9, 21, "Tall"], ["3:2", 3, 2, "Photo"], ["2:3", 2, 3, "Photo Portrait"]];
const ROUNDING = ["floor", "nearest", "ceil"];
const evenRound = (v) => (v % 1 === 0.5 ? 2 * Math.round(v / 2) : Math.round(v));     // an exact half goes to the even step, as in Python
/** The size for a ratio at `mp` megapixels: the width and the height are each rounded to a step of 32, the way asked for. */
function mpSize([rw, rh], mp, how) {
  const h = Math.sqrt(mp * 1000000 * rh / rw), w = h * rw / rh, f = how === "floor" ? Math.floor : how === "nearest" ? evenRound : Math.ceil;
  return [Math.max(32, f(w / 32) * 32), Math.max(32, f(h / 32) * 32)];
}
const nearRatio = (w, h, off = 0.012) => ASPECTS.map((a) => [Math.abs(Math.log((w / h) / (a[1] / a[2]))), a]).filter(([d]) => d < off).sort((x, y) => x[0] - y[0])[0]?.[1];
function ratioText(w, h) {
  const a = w / h, hit = nearRatio(w, h);
  return hit ? hit[0] : a >= 1 ? `${a.toFixed(2)}:1` : `1:${(1 / a).toFixed(2)}`;
}
/** The listed ratio a size belongs to: the closest one that is within one step of 32 on both sides (a size is always
 *  rounded to 32, so it is never exactly on its ratio). None = "custom". */
function ratioOf(w, h) {
  const hit = nearRatio(w, h, 0.2); if (!hit) return null;
  const h0 = Math.sqrt(w * h * hit[2] / hit[1]), w0 = h0 * hit[1] / hit[2];
  return Math.abs(w - w0) < 32 && Math.abs(h - h0) < 32 ? hit : null;
}
/** The shape the size row works with, as [w, h]: the ratio picked, or on "custom" the shape that was typed in. */
function rowShape(node) {
  const p = node.properties || {}, hit = ASPECTS.find(([k]) => k === p.gvs_ratio);
  return hit ? [hit[1], hit[2]] : Array.isArray(p.gvs_shape) && p.gvs_shape[0] > 0 && p.gvs_shape[1] > 0 ? p.gvs_shape : null;
}
const roundingOf = (node) => ROUNDING.includes(node.properties?.gvs_round) ? node.properties.gvs_round : "ceil";
/** The size the size row asks for. */
function rowSize(node) {
  const shape = rowShape(node), mp = +node.properties?.gvs_mp;
  return shape && mp > 0 ? mpSize(shape, mp, roundingOf(node)) : null;
}
/** Take over a size that was set on Geiru Reference To Video itself: which ratio it is, and the megapixels that give it. */
function adoptSize(node, w, h, keep) {                // keep = {ratio, shape}: a locked aspect ratio, which stays as it is
  const p = node.properties = node.properties || {}, hit = ratioOf(w, h), area = Math.round(w * h / 1e4);
  delete p.gvs_mode;
  p.gvs_ratio = keep ? keep.ratio : hit ? hit[0] : "custom"; p.gvs_shape = keep ? keep.shape : hit ? undefined : [w, h]; p.gvs_mp = area / 100; p.gvs_set = `${w}x${h}`; p.gvs_area = w * h;
  for (let d = 0; d <= Math.max(3, area * 0.08); d++) for (const v of [area - d, area + d]) {
    if (v < 1) continue;
    const q = mpSize(rowShape(node), v / 100, roundingOf(node));
    if (q[0] === w && q[1] === h) { p.gvs_mp = v / 100; return; }
  }
}
/** A new width or height typed here. What isn't locked follows: with the aspect ratio locked the other side follows the
 *  ratio, with the megapixels locked it makes up for the change, with neither it stays. Both locked: nothing changes. */
function setSide(node, t, side, v) {
  const p = node.properties = node.properties || {}, to32 = (x) => Math.max(32, Math.min(4096, Math.round(x / 32) * 32));
  if (!t?.known || !t.canSet || !Number.isFinite(v) || (p.gvs_lock_ratio && p.gvs_lock_mp)) return;
  let w = side === "width" ? to32(v) : t.w.value, h = side === "height" ? to32(v) : t.h.value;
  const ratio = p.gvs_ratio, shape = p.gvs_shape, mp = p.gvs_mp, area = +p.gvs_area || t.w.value * t.h.value;
  if (p.gvs_lock_ratio) { const [rw, rh] = rowShape(node) || [t.w.value, t.h.value]; if (side === "width") h = to32(w * rh / rw); else w = to32(h * rw / rh); }
  else if (p.gvs_lock_mp) { if (side === "width") h = to32(area / w); else w = to32(area / h); }
  adoptSize(node, w, h, p.gvs_lock_ratio ? { ratio, shape } : null);
  if (p.gvs_lock_mp) { p.gvs_mp = mp; p.gvs_area = area; }
  t.w.set(w); t.h.set(h);
}
/** The size Snap would set: the video's own shape at the megapixels set here. A video close to a listed ratio takes that one. */
function snapWant(node, shape) {
  const hit = nearRatio(shape[0], shape[1], 0.025);
  return { hit, size: mpSize(hit ? [hit[1], hit[2]] : shape, +node.properties?.gvs_mp || 1, roundingOf(node)) };
}
/** The state as it is sent to ComfyUI: with Geiru Reference To Video's size in it when that node decides. */
function sendState(node) {
  const st = getState(node), t = refTarget(node);
  if (t?.size) st.target = t.size; else delete st.target;
  return st;
}

const LOAD_MS = 4000;
const mpText = (v) => (+v).toFixed(2) == v ? (+v).toFixed(2) : String(v);
function getState(node) {
  try { const s = JSON.parse(W(node, "edit_state")?.value || "{}"); return s && typeof s === "object" ? s : {}; } catch { return {}; }
}
function setState(node, s) {
  const w = W(node, "edit_state");
  if (w) w.value = JSON.stringify(s || {});
  node.setDirtyCanvas?.(true, true);
}
function settings(node) {
  return { clip_seconds: +W(node, "clip_seconds")?.value || 10.125, overlap_frames: +W(node, "overlap_frames")?.value || 0,
    number_of_clips: +W(node, "number_of_clips")?.value || 0, split_name: W(node, "split_name")?.value || "clips",
    size_limit: W(node, "size_limit")?.value || "H3 standard" };
}
/** The kept part of the video and its clips, worked out the way the node does: [{s, e, pad}] in seconds of the kept video. */
function plan(node) {
  const st = getState(node), s = settings(node);
  if (!st.file) return null;
  const dur = +st.duration || 0, t0 = Math.max(0, +st.trim?.start || 0), t1 = Math.min(dur, st.trim?.end ? +st.trim.end : dur);
  const L = clipFrames(s.clip_seconds), step = L - s.overlap_frames, kept = Math.max(0, t1 - t0);
  if (step <= 0) return { t0, t1, L, clips: [], kept };
  const total = Math.round(kept * FPS);
  const n = s.number_of_clips > 0 ? s.number_of_clips : Math.max(1, Math.ceil(Math.max(0, total - L) / step) + 1);
  const clips = [];
  for (let i = 0; i < n; i++) { const a = i * step / FPS, b = a + L / FPS; clips.push({ s: a, e: b, pad: Math.max(0, b - kept) }); }
  return { t0, t1, L, clips, kept };
}
/** The clips' size, as the node works it out (turn, crop, size cap, H3's area, snapped to 32). */
function outSize(node) {
  const st = getState(node);
  if (!st.file) return null;
  const t = refTarget(node); if (t?.size) return t.size;
  let w = +st.width || 0, h = +st.height || 0;         // the Edit screen keeps these as shown (already swapped by a quarter turn)
  if (st.crop) { w *= st.crop.w ?? 1; h *= st.crop.h ?? 1; }
  if (st.resize && Math.max(w, h) > st.resize) { const k = st.resize / Math.max(w, h); w *= k; h *= k; }
  if (settings(node).size_limit !== "as set in Edit" && w * h > 768 * 1344) { const k = Math.sqrt(768 * 1344 / (w * h)); w *= k; h *= k; }
  return [Math.max(32, Math.round(w / 32) * 32), Math.max(32, Math.round(h / 32) * 32)];
}

// ------------------------------------------------------------------ the panel
function build(node) {
  injectCss();
  const g = node._gvs = { shot: 1, shotHow: "", thumbs: [], thumbKey: "", playing: null, ph: 0, born: Date.now(), rowMatched: false };
  const root = el("div", "gvs");
  const credit = el("div", "gvs-credit");
  credit.append("Credits: ");
  const a = el("a", null, "Adudeguyman"); a.href = "https://github.com/Adudeguyman/ComfyUI-Fantastic-MiniMaxH3-PromptBuilder"; a.target = "_blank"; a.rel = "noopener noreferrer";
  a.title = "The Edit screen's trim, crop and masking come from his Fantastic H3 Prompt Builder (MIT)"; a.style.color = "#ED93B1";
  const dz = el("a", null, "drozbay"); dz.href = "https://github.com/drozbay/MaskVidExperiments"; dz.target = "_blank"; dz.rel = "noopener noreferrer";
  dz.title = "How the mask is fitted to MiniMax H3 follows his MaskVidExperiments (Mask To Latent Space)"; dz.style.color = "#ED93B1";
  const kr = el("a", null, "hyukudan"); kr.href = "https://github.com/hyukudan/comfyui-video-resolution"; kr.target = "_blank"; kr.rel = "noopener noreferrer";
  kr.title = "The size row works like his Kirei ComfyUI Video Resolution node (MIT)"; kr.style.color = "#ED93B1";
  const rw = el("a", null, "Rowan3D"); rw.href = H3DEPTH; rw.target = "_blank"; rw.rel = "noopener noreferrer";
  rw.title = "The depth maps are made with his H3Depth (GPL-3.0), which has to be installed"; rw.style.color = "#ED93B1";
  credit.append(a, " (the trim, crop and mask editor), ", dz, " (how the mask is fitted to H3), ", kr, " (Kirei sizes), ", rw, " (H3Depth depth maps)");
  const say = (t) => { msg.textContent = t || ""; };
  g.say = say;
  const changed = () => { node.setDirtyCanvas?.(true, true); sync(node); };

  // --- file row
  const fileBox = el("div", "gvs-file");
  const ic = el("span", null, "▣"); ic.style.color = "#ED93B1";
  const nm = el("span", "nm dim", "no video loaded: click here, press Load file, or drop a video");
  nm.style.cursor = "pointer"; nm.title = "Click to pick a video from ComfyUI's input folder (type to search), or drop a file here";
  const meta = el("span", "dim", "");
  const x = el("span", "gvs-ic", "×"); x.title = "Remove the video from the node (the file stays where it is)";
  fileBox.append(ic, nm, meta, x);
  const fileLine = el("div", "gvs-row"); fileLine.append(fileBox);
  const list = el("div", "gvs-list"); list.style.display = "none";

  // --- settings
  const wRow = (label, input, tip) => { const r = el("div", "gvs-w"); const l = el("span", null, label); l.title = tip || ""; r.title = tip || ""; r.append(l, input); return r; };
  const pmPair = (onStep, tipM, tipP) => {
    const w = el("span"); w.style.cssText = "display:inline-flex;gap:2px;flex:0 0 auto;";
    const m = el("span", "gvs-pm", "−"), p = el("span", "gvs-pm", "+"); m.title = tipM; p.title = tipP;
    for (const [b, d] of [[m, -1], [p, 1]]) {
      b.addEventListener("pointerdown", (e) => { e.preventDefault(); e.stopPropagation(); onStep(d); });
      b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); });
    }
    w.append(m, p); return w;
  };
  const inSec = el("input"), inOv = el("input"), inName = el("input");
  inSec.type = "text"; inSec.inputMode = "decimal"; inSec.style.width = "50px"; inOv.type = "text"; inOv.inputMode = "numeric"; inOv.style.width = "50px";
  const fixOv = (want) => {
    const L = clipFrames(+W(node, "clip_seconds")?.value || 10), o = Math.min(snapOv(want), maxOv(L)), w = W(node, "overlap_frames");
    if (w) w.value = o; inOv.value = o;
    return o;
  };
  const setSec = (frames) => {          // the clip length in frames (always 5 + 17n)
    const L = Math.max(5, Math.min(721, frames)), w = W(node, "clip_seconds"); if (w) w.value = +(L / FPS).toFixed(4); inSec.value = secTxt(L);
    if (g.ovWant == null) g.ovWant = snapOv(+W(node, "overlap_frames")?.value || 0); fixOv(g.ovWant); changed();
  };
  inSec.addEventListener("keydown", (e) => { if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); setSec(clipFrames(+W(node, "clip_seconds").value) + (e.key === "ArrowUp" ? 17 : -17)); } });
  inSec.onchange = () => { const typed = Math.max(0.01, parseFloat(inSec.value) || 10), f = Math.ceil(typed * FPS - 0.05); setSec(Math.max(5, 5 + 17 * Math.ceil((f - 5) / 17))); };
  const secPm = pmPair((d) => setSec(clipFrames(+W(node, "clip_seconds").value) + 17 * d), "17 frames shorter", "17 frames longer");
  const setOv = (want) => { g.ovWant = snapOv(want); const o = fixOv(g.ovWant); if (o < g.ovWant) say(`Overlap ${g.ovWant} is more than half a ${clipFrames(+W(node, "clip_seconds").value)}-frame clip, so it's ${o} for now.`); changed(); };
  inOv.onchange = () => setOv(+inOv.value || 0);
  const ovPm = pmPair((d) => { const cur = +W(node, "overlap_frames")?.value || 0; setOv(d > 0 ? (cur < 5 ? 5 : cur + 17) : (cur <= 5 ? 0 : cur - 17)); }, "Less overlap (17 frames)", "More overlap (17 frames)");
  inName.onchange = () => { const w = W(node, "split_name"); if (w) w.value = inName.value; changed(); g.checkClips(); };
  const secLabel = el("span", null, ""); secLabel.className = "gvs-dim";
  const wrap = (...kids) => { const w = el("span"); w.style.cssText = "display:flex;align-items:center;gap:4px;"; w.append(...kids); return w; };
  const nLabel = el("span"); nLabel.style.cssText = "color:inherit;padding-right:46px;";
  const grid = el("div", "gvs-grid");
  grid.append(
    wRow("clip_seconds", wrap(inSec, secLabel, secPm), "Clip length, snapped to an H3 length (5 + 17k frames at 24 fps). It turns green when the frame count is a multiple of 3."),
    wRow("overlap", wrap(inOv, ovPm), "overlap_frames: frames each clip shares with the clip before it (5, 22, 39...)."),
    wRow("split_name", inName, "Folder name for the clips: output/prepped_video/<split_name>/."),
    wRow("clips", nLabel, "How many clips the kept video makes at this clip length and overlap."));
  const sel = (wname, tip, width = "230px") => {
    const s = el("select"); s.style.width = width;
    for (const o of W(node, wname)?.options?.values || ["none"]) { const op = el("option", null, o); op.value = o; s.append(op); }
    s.onchange = () => { const w = W(node, wname); if (w) w.value = s.value; changed(); };
    return s;
  };
  const inVVae = sel("video_vae"), inAVae = sel("audio_vae"), inLimit = sel("size_limit", "", "150px");
  const vvRow = wRow("video_vae", inVVae, "The H3 video VAE, loaded inside the node for the av_latent output. none = the av_latent output is off.");
  const avRow = wRow("audio_vae", inAVae, "The H3 audio VAE, loaded inside the node so the av_latent keeps the video's own sound. none = the sound is made fresh.");
  const sizeLabel = el("span", null, ""); sizeLabel.style.color = "inherit";
  const limRow = wRow("clip size", wrap(sizeLabel, inLimit), "The size of the clips. H3 standard: kept inside MiniMax H3's standard picture area (768 x 1344, about one megapixel). as set in Edit: only the Edit screen's size setting applies (bigger clips need much more VRAM). Always 24 fps.");

  const inMod = sel("modified_output", "", "150px"), modNote = el("span", null, ""); modNote.style.color = "inherit";
  const modChanged = inMod.onchange;              // the viewer goes along with what is sent out
  inMod.onchange = () => { if (node.properties) delete node.properties.gvs_view; modChanged(); };
  const modRow = wRow("modified_video output", wrap(modNote, inMod), "What the modified_video output sends out. masked video: the clip with the masked areas filled in. depth map: the clip's depth map. The depth map has to be built first, on the Depth tab.");

  // --- buttons
  const btn = (t, tip, cls) => { const b = el("button", "gvs-b" + (cls ? " " + cls : ""), t); b.title = tip; return b; };
  const bLoad = btn("Load file", "Pick a video from your computer. You can also drag one onto the file row.");
  const bEdit = btn("✂ Edit", "Open the Edit screen: trim the front and the end, crop, turn, mirror and size the video.");
  const bMask = btn("◐ Mask", "Open the Edit screen on its Mask tab: mark the part of the video MiniMax re-makes (Auto Mask with SAM, shapes, brush, or an uploaded mask video).");
  const bDepth = btn("\u25e9 Depth", "Open the Edit screen on its Depth tab: build depth maps of the clips before you run, and check them. Made with Rowan3D's H3Depth.");
  const bSplit = btn("Split and save", "Cut every clip and save them to output/prepped_video/<split_name>/ as mp4 files with their sound. (Run doesn't need this: it cuts the clip for the current shot by itself.)", "pk");
  const bExport = btn("Export base video", "Save the whole kept video as ONE clean file (no mask), not split, trimmed, cropped and sized as it is now. Goes to output/geiru_video_exports/.");
  const bSessLoad = btn("Load edit", "Bring back an edit you saved earlier: the video, its trim, crop and size, the mask and its layers, and the clip settings.");
  const bSessSave = btn("Save edit", "Save the edit as it is now, under a name, so you can come back to it later (Load edit). Saved in input/geiru_video/sessions/.");
  const bOpen = btn("Copy folder path", "Copy the path of the folder Split and save wrote this split's clips to. Paste it in your file manager's address bar. Greyed out until the clips have been split and saved."); bOpen.disabled = true;
  const bClear = btn("Clear cache", "Delete the small preview copies this node made of your videos (input/geiru_video/previews/). The video loaded now keeps its copy. Your videos, masks, saved edits and clips aren't touched, and a copy is made again when you next load that video.");
  const mainBtns = el("div", "gvs-row"); mainBtns.append(bLoad, bEdit, bMask, bDepth, bSplit, bOpen);
  const sessRow = el("div", "gvs-row"); sessRow.append(bSessLoad, bSessSave, bExport, bClear);
  const bSnap = btn("⤢ Snap to video", "", "");
  bSnap.onclick = () => {
    const t = refTarget(node), shape = videoShape(node);
    if (!t || !shape || !t.canSet) return;
    const { hit, size: [w, h] } = snapWant(node, shape), p = node.properties = node.properties || {};
    p.gvs_ratio = hit ? hit[0] : "custom"; p.gvs_shape = hit ? undefined : shape; p.gvs_set = `${w}x${h}`; p.gvs_area = w * h;
    t.w.set(w); t.h.set(h);
    say(`Geiru Reference To Video is now ${w}×${h} (${ratioText(shape[0], shape[1])})` + (t.w.wired || t.h.wired ? ", set on the number nodes wired into it." : "."));
    sync(node);
  };
  // --- Geiru Reference To Video's size, like Kirei's Video Resolution node: an aspect ratio, the megapixels and the
  // rounding give the width and height. "custom" is any other shape, typed on Geiru Reference To Video itself.
  const boxCss = "height:20px;box-sizing:border-box;background:#0a0416;color:#ece4ff;border:1px solid #7347d6;border-radius:3px;font:11px sans-serif;";
  const dialLab = el("span", "gvs-gl", "R2V size"); dialLab.title = "Geiru Reference To Video's size";
  const dialRow = el("div", "gvs-row"); dialRow.style.cssText = "align-items:center;gap:4px 8px;flex-wrap:wrap;white-space:nowrap;";
  const applySize = () => {
    const t = refTarget(node), want = rowSize(node);
    if (want && t?.canSet) { t.w.set(want[0]); t.h.set(want[1]); node.properties.gvs_set = want.join("x"); node.properties.gvs_area = want[0] * want[1]; }
    sync(node);
  };
  const arSel = el("select"); arSel.style.cssText = boxCss;
  for (const [v, label] of [["custom", "custom"], ...ASPECTS.map(([k, , , name]) => [k, `${k} (${name})`])]) { const o = el("option", null, label); o.value = v; arSel.append(o); }
  arSel.title = "The aspect ratio of the clips. Pick one and it sets Geiru Reference To Video's width and height from the ratio, the megapixels and the rounding. " +
    "custom: another shape, typed on Geiru Reference To Video. It is picked by itself when that size isn't close to any ratio here. A shape that isn't the video's own crops the clips (shown on the preview).";
  arSel.onchange = () => {
    const p = node.properties = node.properties || {}, t = refTarget(node);
    if (arSel.value === "custom") { p.gvs_shape = rowShape(node) || (t?.known ? [t.w.value, t.h.value] : [16, 9]); p.gvs_ratio = "custom"; sync(node); return; }   // the shape it has now, free to change
    p.gvs_ratio = arSel.value; p.gvs_shape = undefined;
    if (!(+p.gvs_mp > 0)) p.gvs_mp = 1;
    applySize();
  };
  const mpIn = el("input"); mpIn.type = "text"; mpIn.inputMode = "decimal"; mpIn.style.cssText = boxCss + "width:44px;text-align:right;padding:0 4px;";
  const putMP = (mp) => {
    if (!Number.isFinite(mp)) { sync(node); return; }
    node.properties = node.properties || {}; node.properties.gvs_mp = Math.max(0.01, Math.min(16, +mp.toFixed(4)));   // saved with the workflow
    applySize();
  };
  mpIn.onchange = () => putMP(parseFloat(mpIn.value.replace(",", ".")));
  const stepMP = (d) => putMP(+((+node.properties?.gvs_mp || 1) + 0.01 * d).toFixed(4));
  mpIn.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter") mpIn.blur(); if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); stepMP(e.key === "ArrowUp" ? 1 : -1); mpIn.value = mpText(node.properties.gvs_mp); } });
  const mpWrap = wrap(mpIn, el("span", "gvs-gl", "MP"), pmPair(stepMP, "0.01 megapixels less", "0.01 megapixels more"));
  // the width and height, in steps of 32
  const dial = (side) => {
    const i = el("input"); i.type = "text"; i.inputMode = "numeric"; i.style.cssText = boxCss + "width:44px;text-align:right;padding:0 4px;";
    const put = (v) => { setSide(node, refTarget(node), side, v); sync(node); };
    const step = (d) => { const t = refTarget(node), n = side === "width" ? t?.w.value : t?.h.value; if (n > 0) put(n + 32 * d); };
    i.onchange = () => put(parseFloat(i.value));
    i.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter") i.blur(); if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); step(e.key === "ArrowUp" ? 1 : -1); const t = refTarget(node); i.value = String((side === "width" ? t?.w : t?.h)?.value ?? "?"); } });
    return { i, wrap: wrap(i, pmPair(step, "32 pixels less", "32 pixels more")) };
  };
  const dW = dial("width"), dH = dial("height");
  const whWrap = wrap(el("span", "gvs-gl", "width"), dW.wrap, el("span", "gvs-gl", "× height"), dH.wrap); whWrap.style.gap = "6px";
  // the two locks: what they hold when the width or the height is changed here
  const lock = (key, tip) => {
    const x = el("span", "gvs-lock"); x.innerHTML = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="7" width="10" height="7" rx="1.6"/><path class="sh"/></svg>';
    x.title = tip;
    x.onclick = () => { node.properties = node.properties || {}; node.properties[key] = !node.properties[key]; sync(node); };
    x.show = () => { const on = !!node.properties?.[key]; x.classList.toggle("on", on); x.parentNode?.classList.toggle("on", on); x.querySelector(".sh").setAttribute("d", on ? "M5 7V5a3 3 0 0 1 6 0v2" : "M5 7V4.2a3 3 0 0 1 5.8-1"); };
    x.show(); return x;
  };
  const lockAr = lock("gvs_lock_ratio", "Lock the aspect ratio: changing the width or height changes the other one with it, and the megapixels follow. With both locks on, the width and height can't be changed.");
  const lockMp = lock("gvs_lock_mp", "Lock the megapixels: making the width or height bigger makes the other one smaller, and the aspect ratio follows. With both locks on, the width and height can't be changed.");
  const rdSel = el("select"); rdSel.style.cssText = boxCss;
  for (const v of ROUNDING) { const o = el("option", null, v); o.value = v; rdSel.append(o); }
  rdSel.onchange = () => { node.properties = node.properties || {}; node.properties.gvs_round = rdSel.value; applySize(); };
  for (const x of [arSel, rdSel]) x.addEventListener("pointerdown", (e) => e.stopPropagation());
  const rdWrap = wrap(el("span", "gvs-gl", "rounding"), rdSel);
  // each lock sits inside the box it locks
  const lkBox = (lk, field) => { const x = el("span", "gvs-lkbox"); x.append(lk, field); return x; };
  const arWrap = wrap(dialLab, lkBox(lockAr, arSel)); mpWrap.prepend(lkBox(lockMp, mpIn));
  dialRow.append(arWrap, mpWrap, whWrap, rdWrap);
  bSnap.classList.add("gvs-snap");
  { const ew = W(node, "edit_state"); if (ew) ew.serializeValue = () => JSON.stringify(sendState(node)); }   // the run gets that node's size as it is at that moment
  const cropBox = el("div", "gvs-cropbox"); cropBox.style.display = "none";
  const sess = el("div", "gvs-sess"); sess.style.display = "none";
  const bar = el("div", "gvs-bar"); bar.append(el("div")); bar.style.display = "none";

  // --- the clip timeline: a filmstrip, the clip boxes, and a small viewer that rides the playhead
  const tlPn = el("div", "gvs-pn");
  const strip = el("div", "gvs-strip");
  const cv = el("canvas", "tl"); cv.width = 960; cv.height = 240;
  // drawn again whenever its width on screen changes, so it never shows stretched after a workflow loads
  if (typeof ResizeObserver !== "undefined") {
    let rq = 0;
    new ResizeObserver(() => { cancelAnimationFrame(rq); rq = requestAnimationFrame(() => { if (node._gvs) paint(node); }); }).observe(cv);
  }
  const view = el("div", "gvs-view"); const vid = el("video"); vid.muted = false; vid.playsInline = true; vid.preload = "metadata"; const vtag = el("span", "gvs-vtag", "◐ mask"); vtag.style.display = "none"; view.append(vid, vtag); view.style.display = "none";
  const tlRow = el("div", "gvs-row"); tlRow.style.cssText = "margin-top:4px;align-items:center;";
  const bPlay = btn("▶ Play all", "Play the kept video from the playhead (from the start when the playhead is at an end). Drag on the pictures to scrub. Click a numbered box to play one clip.", "sm");
  const bStop = btn("■", "Stop", "sm");
  const now = el("span", "gvs-msg", ""); now.style.cssText = "display:none;";
  tlRow.append(bPlay, bStop, now);
  // the preview sits in its own small window at the left; the facts about the split and the timeline fill the rest
  const vbox = el("div", "gvs-vbox"); const checks = new ViewChecks((k, on) => { node.properties = node.properties || {}; node.properties.gvs_view = { ...viewOf(node), [k]: on }; showView(node); });
  checks.el.classList.add("gvs-checks"); tlRow.prepend(checks.el); vbox.append(view, bSnap); vbox.style.display = "none";   // the snap button sits under the preview
  const info = el("div", "gvs-info"), cells = {};
  for (const [key, label] of [["clips", "clips"], ["overlap", "overlap"], ["run", "this run"], ["size", "clip size"],
                              ["head", "playhead"], ["mask", "mask"], ["kept", "kept"], ["last", "last clip"], ["depth", "depth"]]) {
    const v = el("span", "v", "–"); cells[key] = v; info.append(el("span", "k", label), v);
  }
  cells.run.classList.add("pk");
  const tcol = el("div", "gvs-tcol"); tcol.append(info, cv, tlRow);
  strip.append(vbox, tcol);
  const out = el("div", "gvs-out", "");
  tlPn.append(strip, out);
  const msg = el("div", "gvs-msg", "");

  // --- bypass
  const byRow = el("label", "gvs-by"); const byBox = el("input"); byBox.type = "checkbox";
  byRow.title = "On: the node does nothing and sends out nothing, so Geiru Reference To Video passes its own latent straight through.";
  const byNote = el("span", "gvs-gl", "");
  byRow.append(byBox, el("span", null, "Bypass"), byNote);
  const body = el("div", "gvs-body");
  const mainView = el("div", "gvs-col"); mainView.style.gap = "6px";
  mainView.append(grid, vvRow, avRow, limRow, modRow, mainBtns, sessRow, dialRow, sess, bar, fileLine, list);   // the file row sits right above the timeline, like the Audio Splitter's
  body.append(mainView, tlPn);
  g.syncBypass = () => { const on = !!W(node, "bypass")?.value; byBox.checked = on; body.classList.toggle("off", on); byNote.textContent = on ? "bypassed: nothing is sent out" : ""; if (on) stop(); };
  byBox.onchange = () => { const w = W(node, "bypass"); if (w) w.value = byBox.checked; g.syncBypass(); node.setDirtyCanvas?.(true, true); };
  root.append(credit, byRow, body, msg);
  swallow(root);
  Object.assign(g, { checks, inMod, modNote, arSel, mpIn, mpWrap, dW, dH, whWrap, lockAr, lockMp, rdSel, rdWrap, dialRow, bSnap, cropBox, strip, vtag, vbox, cells, bMask, root, inSec, inOv, inName, inVVae, inAVae, inLimit, secLabel, nLabel, sizeLabel, nm, meta, cv, vid, view, now, out, bar, body });

  // --- loading a video
  const loadFile = async (annotated) => {
    say("Reading the video…");
    try {
      const r = await post("/describe", { file: annotated });
      if (!r.ok) { say(r.error); return; }
      const old = getState(node);
      setState(node, old.file === r.item.file ? { ...old, ...r.item, width: old.width || r.item.width, height: old.height || r.item.height } : r.item);
      g.thumbKey = ""; say(`Loaded ${r.item.name}.`); sync(node);
    } catch (e) { say("Couldn't read the video: " + e.message); }
  };
  const takeFile = async (f) => {
    if (!f) return;
    if (!/^video\//.test(f.type || "") && !VIDEO_RE.test(f.name || "")) { say("That isn't a video file."); return; }
    say("Uploading " + f.name + "…");
    try { await loadFile(await upload(f)); } catch (e) { say("Couldn't load the video: " + e.message); }
  };
  bLoad.onclick = () => { const f = el("input"); f.type = "file"; f.accept = "video/*,.mp4,.mov,.mkv,.webm,.m4v,.avi"; f.onchange = () => takeFile(f.files[0]); f.click(); };
  for (const t of ["dragenter", "dragover"]) fileBox.addEventListener(t, (e) => { e.preventDefault(); e.stopPropagation(); fileBox.classList.add("drag"); });
  fileBox.addEventListener("dragleave", () => fileBox.classList.remove("drag"));
  fileBox.addEventListener("drop", (e) => { e.preventDefault(); e.stopPropagation(); fileBox.classList.remove("drag"); takeFile(e.dataTransfer?.files?.[0]); });
  x.onclick = () => { stop(); setState(node, {}); g.thumbKey = ""; say("Video removed from the node."); sync(node); };
  nm.onclick = async () => {
    if (list.style.display !== "none") { list.style.display = "none"; fit(node); return; }
    list.replaceChildren(); list.style.display = "flex";
    const q = el("input"); q.placeholder = "type to search the videos in ComfyUI's input folder…";
    const rows = el("div"); list.append(q, rows);
    let files = [];
    try { files = (await (await api.fetchApi(ROUTE + "/videos")).json()).files || []; } catch { }
    const draw = () => {
      rows.replaceChildren();
      const want = q.value.trim().toLowerCase();
      const hits = files.filter((f) => f.toLowerCase().includes(want)).slice(0, 60);
      if (!hits.length) rows.append(el("div", "gvs-dim", files.length ? "No video matches that." : "No videos in ComfyUI's input folder yet. Press Load file."));
      for (const f of hits) {
        const it = el("div", "it"); it.append(el("span", "n", f.replace(/ \[input\]$/, ""))); it.title = "Load this video";
        it.onclick = () => { list.style.display = "none"; loadFile(f); };
        rows.append(it);
      }
      fit(node);
    };
    q.oninput = draw; draw(); q.focus();
  };

  // --- the Edit screen
  const openEdit = (tab) => {
    const st = getState(node);
    if (!st.file) { say("Load a video first."); return; }
    stop();
    const item = JSON.parse(JSON.stringify(st));
    openVideoEditor(item, {
      onCommit: (it) => { setState(node, JSON.parse(JSON.stringify(it))); g.thumbKey = ""; sync(node); },
      say: (t) => say(t),
      h3limit: settings(node).size_limit !== "as set in Edit",
      clipSpans: (start, end) => {                 // SAM runs clip by clip: the clips of the kept range, in seconds of the file
        const s = settings(node), L = clipFrames(s.clip_seconds), step = L - s.overlap_frames, total = Math.round((end - start) * FPS);
        if (step <= 0) return [];
        const n = s.number_of_clips > 0 ? s.number_of_clips : Math.max(1, Math.ceil(Math.max(0, total - L) / step) + 1);
        return Array.from({ length: n }, (_, i) => [+(start + i * step / FPS).toFixed(4), +Math.min(end, start + (i * step + L) / FPS).toFixed(4)])
          .filter(([a2, b2]) => b2 > a2);
      },
      upload: (file, sub) => upload(file, sub),
      exportVideo: (kind, tell) => runJob("/export", { state: { ...item, target: sendState(node).target }, kind, ...settings(node) }, tell,
        (r) => `Saved ${r.file} (${r.width}×${r.height}, ${r.seconds} s).`),
      exportClips: (kind, tell) => runJob("/split", { state: { ...item, target: sendState(node).target }, ...settings(node), [kind === "depth" ? "depth" : "masked"]: true }, tell,
        (r) => `Saved ${r.count} ${kind === "depth" ? "depth" : "masked"} clips of ${r.frames} frames to ${r.folder}.`),
      onClose: () => sync(node),
      depthBody: (it) => ({ state: { ...it, target: sendState(node).target }, ...settings(node) }),
      onDepth: (depth) => { setState(node, { ...getState(node), depth: { ...depth } }); sync(node); },
      depthChanged: () => { g.depthSig = ""; sync(node); },
      sendsDepth: () => W(node, "modified_output")?.value === DEPTH_OUT,
    }, { tab });
  };
  bEdit.onclick = () => openEdit("trim");
  bMask.onclick = () => openEdit("mask");
  bDepth.onclick = () => openEdit("depth");

  // --- jobs: Split and save, Export
  async function runJob(path, bodyObj, tell, done) {
    const r = await post(path, bodyObj);
    if (!r.ok) throw new Error(r.error || "couldn't start");
    for (;;) {
      await new Promise((res) => setTimeout(res, 700));
      let j; try { j = await (await api.fetchApi(ROUTE + "/job")).json(); } catch { continue; }
      if (j.running) { tell(`${j.label}… ${j.total ? `${j.done} of ${j.total}` : ""}`); continue; }
      if (j.error) throw new Error(j.error);
      return done(j.result || {});
    }
  }
  const busy = (on) => { bar.style.display = on ? "" : "none"; bar.classList.toggle("busy", on); for (const b of [bSplit, bExport]) b.disabled = on; fit(node); };
  bSplit.onclick = async () => {
    const st = getState(node); if (!st.file) { say("Load a video first."); return; }
    busy(true);
    try { say(await runJob("/split", { state: sendState(node), ...settings(node) }, say, (r) => `Saved ${r.count} clips of ${r.frames} frames to ${r.folder}.`)); g.checkClips(); }
    catch (e) { say("Split and save failed: " + e.message); }
    busy(false);
  };
  bExport.onclick = async () => {
    const st = getState(node); if (!st.file) { say("Load a video first."); return; }
    busy(true);
    try { say(await runJob("/export", { state: sendState(node), kind: "base", size_limit: settings(node).size_limit }, say, (r) => `Saved ${r.file} (${r.width}×${r.height}, ${r.seconds} s).`)); }
    catch (e) { say("Export failed: " + e.message); }
    busy(false);
  };
  g.checkClips = async () => {
    const nmv = settings(node).split_name;
    try { const r = await post("/clips_saved", { split_name: nmv }); if (settings(node).split_name === nmv) bOpen.disabled = !(r.ok && r.exists); } catch { bOpen.disabled = true; }
  };
  bClear.onclick = async () => {
    bClear.disabled = true;
    try {
      const keep = [...new Set((app.graph?._nodes || []).filter((n) => n._gvs).map((n) => getState(n).file).filter(Boolean))];
      const r = await post("/clear_previews", { keep }); if (!r.ok) throw new Error(r.error);
      say(r.removed ? `Deleted ${r.removed} preview ${r.removed === 1 ? "copy" : "copies"} (${r.mb} MB).` + (r.kept ? " The one in use was kept." : "") : r.kept ? "Nothing to clear: the only preview copy is the one in use." : "Nothing to clear.");
    } catch (e) { say("Couldn't clear the cache: " + e.message); }
    bClear.disabled = false;
  };
  bOpen.onclick = async () => { try { const r = await post("/clips_path", { split_name: settings(node).split_name }); say(!r.ok ? r.error : (await copyText(r.path)) ? `Copied: ${r.path}` : r.path); } catch (e) { say("Couldn't get the folder path: " + e.message); } };

  // --- saved edits
  const closeSess = () => { sess.style.display = "none"; sess.replaceChildren(); fit(node); };
  bSessSave.onclick = () => {
    if (!getState(node).file) { say("Load a video first."); return; }
    sess.replaceChildren(); sess.style.display = "flex";
    const row = el("div", "gvs-row"), name = el("input"), ok = btn("Save", "Save under this name.", "pk"), no = btn("Cancel", "Close without saving."), note = el("div", "hint", "");
    name.placeholder = "a name for this edit"; name.value = (getState(node).name || "").replace(/\.[^.]+$/, "");
    const go = async (overwrite) => {
      const nmv = name.value.trim(); if (!nmv) { note.textContent = "Give it a name first."; return; }
      const r = await post("/session_save", { name: nmv, overwrite, data: { state: getState(node), settings: settings(node) } });
      if (r.ok) { closeSess(); say(`Saved the edit as ${r.name}.`); }
      else if (r.exists) { note.textContent = r.error + " Press Overwrite to replace it, or change the name."; ok.textContent = "Overwrite"; ok.onclick = () => go(true); }
      else note.textContent = r.error || "Couldn't save.";
    };
    ok.onclick = () => go(false); no.onclick = closeSess;
    row.append(name, ok, no); sess.append(row, note); fit(node); name.focus();
  };
  bSessLoad.onclick = async () => {
    sess.replaceChildren(); sess.style.display = "flex";
    const row = el("div", "gvs-row"), no = btn("Cancel", "Close."), ls = el("div", "ls");
    row.append(el("span", "gvs-gl", "Saved edits"), no); no.style.flex = "0 0 auto"; no.onclick = closeSess;
    sess.append(row, ls);
    let all = [];
    try { const r = await (await api.fetchApi(ROUTE + "/sessions")).json(); all = r.ok ? r.sessions : []; } catch { }
    if (!all.length) ls.append(el("div", "hint", "No saved edits yet. Press Save edit to keep one."));
    for (const s of all) {
      const it = el("div", "it"); it.append(el("span", "n", s.name), el("span", "d", s.file + (s.masked ? " · masked" : "")));
      it.onclick = async () => {
        const r = await post("/session_load", { name: s.name });
        if (!r.ok) { say(r.error); return; }
        const d = r.data || {};
        setState(node, d.state || {});
        for (const [k, v] of Object.entries(d.settings || {})) { const w = W(node, k); if (w) w.value = v; }
        closeSess(); g.thumbKey = ""; say(`Loaded the edit ${s.name}.`); sync(node); g.checkClips();
      };
      ls.append(it);
    }
    fit(node);
  };

  // --- playing
  function stop() { g.playing = null; try { vid.pause(); } catch { } now.textContent = ""; paint(node); if (g.pv && g.vidFile && g.vidFile !== g.pv) sync(node); }      // (the small copy came in while it played)
  g.stop = stop;
  const play = (a, b, label) => {
    const st = getState(node); if (!st.file) return;
    g.playing = { a, b, label };
    const go = () => { vid.currentTime = a; vid.play().catch(() => { }); };
    if (vid.readyState >= 1) go(); else vid.addEventListener("loadedmetadata", go, { once: true });
  };
  bPlay.onclick = () => { const p = plan(node); if (!p) return; const from = g.ph > 0.05 && g.ph < p.kept - 0.2 ? g.ph : 0; play(p.t0 + from, p.t1, "all"); };   // from the playhead, or the start
  bStop.onclick = stop;
  // while it plays, the playhead and the viewer are moved on every screen frame, so they glide instead of stepping
  // (the browser's own "timeupdate" only arrives about four times a second)
  let raf = 0;
  const tick = () => {
    raf = 0;
    if (g.dead || vid.paused) { paint(node); return; }
    const p = g.playing;
    if (p && vid.currentTime >= p.b - 0.02) { stop(); return; }
    if (p) { const pl = plan(node); now.textContent = `${p.label === "all" ? "playing" : "clip " + p.label} · ${fmtT(vid.currentTime - (pl?.t0 || 0))}`; }
    paint(node);
    raf = requestAnimationFrame(tick);
  };
  vid.addEventListener("playing", () => { if (!raf) raf = requestAnimationFrame(tick); });
  vid.addEventListener("error", () => {                    // the small copy won't play (deleted, say): the full video
    const st = getState(node); if (g.vidFile && g.vidFile !== st.file && g.pv === g.vidFile) { g.pv = st.file; sync(node); }
  });
  vid.addEventListener("ended", () => { if (g.playing) stop(); });
  // the pictures (and the time row) scrub: press and drag to look through the video; a clip box plays that clip
  const at = (e) => {
    const r = cv.getBoundingClientRect(), p = plan(node);
    return { p, t: p ? Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * spanOf(p) : 0, y: (e.clientY - r.top) / r.height * cv.height };
  };
  const seek = (p, t) => {
    g.ph = Math.max(0, Math.min(p.kept - 0.02, t));
    try { vid.currentTime = p.t0 + g.ph; } catch { }
    now.textContent = fmtT(g.ph); paint(node);
  };
  let scrub = false;
  cv.addEventListener("pointerdown", (e) => {
    const { p, t, y } = at(e); if (!p || !getState(node).file) return;
    if (y >= BOX_Y && y < BOX_Y + BOX_STEP + BOX_H) {  // a clip box: play it (the boxes overlap, and the later one is on top)
      for (let i = p.clips.length - 1; i >= 0; i--) {
        const k = p.clips[i], by = BOX_Y + (i % 2) * BOX_STEP;
        if (y >= by && y < by + BOX_H && t >= k.s && t < k.e) { play(p.t0 + k.s, Math.min(p.t1, p.t0 + k.e), String(i + 1)); return; }
      }
      return;
    }
    if (g.playing || !vid.paused) { g.playing = null; try { vid.pause(); } catch { } }
    scrub = true; try { cv.setPointerCapture(e.pointerId); } catch { }
    seek(p, t);
  });
  cv.addEventListener("pointermove", (e) => { if (!scrub) return; const { p, t } = at(e); if (p) seek(p, t); });
  const endScrub = (e) => { if (!scrub) return; scrub = false; try { cv.releasePointerCapture(e.pointerId); } catch { } };
  cv.addEventListener("pointerup", endScrub); cv.addEventListener("pointercancel", endScrub);
  vid.addEventListener("seeked", () => { if (!g.playing) paint(node); });

  const dom = node.addDOMWidget("video_splitter", "GEIRU_VIDEO_SPLITTER", root, { serialize: false, getMinHeight: () => keptHeight(root, contentHeight) ?? 420 });
  dom.computeSize = (width) => [Math.max(width, MIN_W), keptHeight(root, contentHeight) ?? 420];
  followHeight(node, root, [root, body], contentHeight);
  return g;
}

const spanOf = (p) => Math.max(p.kept, p.clips.length ? p.clips[p.clips.length - 1].e : 0) || 1;

const contentHeight = keeps((root0) => {
  const root = root0.querySelector(":scope > .gvs-body") || root0;
  const extra = root === root0 ? 0 : [...root0.children].filter((k) => k !== root && k.style.display !== "none").reduce((a, k) => a + k.offsetHeight + 6, 0);
  const kids = [...root.children].filter((k) => k.style.display !== "none");
  if (!root.isConnected || !root.offsetWidth || !kids.length) return null;
  const h = kids.reduce((a, k) => a + k.offsetHeight, 0);
  return h ? h + 6 * (kids.length - 1) + 10 + extra : null;
});
function fit(node) {
  requestAnimationFrame(() => {
    if (!node._gvs || contentHeight(node._gvs.root) == null) return;       // measured first: computeSize uses the kept height
    const min = node.computeSize?.();
    if (!min) return;
    if (Math.abs(node.size[1] - min[1]) > 2 || node.size[0] < MIN_W) {
      node.setSize([Math.max(node.size[0], MIN_W), min[1]]);
      node.setDirtyCanvas?.(true, true);
    }
  });
}

/** The file this node's own viewer and filmstrip use: a small copy ComfyUI makes of the video (once per video), so
 *  the page doesn't hold the full one. Null for a moment, until ComfyUI has said whether there is a copy. While the
 *  copy is being made the full video is used, and the viewer changes over when it is ready (not while it plays). */
function playFile(node) {
  const g = node._gvs, st = getState(node); if (!st.file) return null;
  if (g.pvFor !== st.file) {
    g.pvFor = st.file; g.pv = null;
    const file = st.file, mine = () => !g.dead && g.pvFor === file;
    (async () => {
      let tries = 0;
      while (mine()) {
        let r = null;
        try { r = await post("/preview", { file }); } catch { /* ComfyUI is busy or restarting */ }
        if (!mine()) return;
        if (r?.ok && r.ready) {
          const was = g.pv; g.pv = r.file;
          if (was !== r.file) sync(node);
          return;
        }
        if (r && !r.ok || !r && ++tries > 5) { g.pv = file; sync(node); return; }        // no copy: the full video
        if (r?.ok && !g.pv) { g.pv = file; sync(node); }
        await new Promise((res) => setTimeout(res, 1500));
      }
    })();
  }
  return g.pv;
}
/** The filmstrip's pictures: a few frames across the kept video, grabbed from a hidden video element.
 *  Right after a page refresh the browser can be busy loading every node's media at once, and this video's requests
 *  can stall or fail. So every step has a time limit, and a strip that didn't finish is tried again (up to 6 times,
 *  waiting longer each time), carrying on from the pictures it already has. */
async function makeThumbs(node, attempt = 0) {
  const g = node._gvs, st = getState(node), p = plan(node);
  if (!st.file || !p) { g.thumbs = []; return; }
  const from = playFile(node); if (!from) return;                  // called again as soon as it is known
  const key = [st.file, p.t0, p.t1, st.mirror, st.rotate, JSON.stringify(st.crop || 0)].join("|");
  if (key === g.thumbKey && !attempt) return;
  if (!attempt) g.thumbs = [];
  g.thumbKey = key;
  const run = g.thumbRun = (g.thumbRun || 0) + 1;                  // a newer call takes over from this one
  const live = () => g.thumbKey === key && g.thumbRun === run && !g.dead;
  const within = (ms, start) => new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error("slow")), ms);
    start(() => { clearTimeout(timer); res(); }, () => { clearTimeout(timer); rej(new Error("video")); });
  });
  const v = document.createElement("video"); v.muted = true; v.preload = "metadata"; v.crossOrigin = "anonymous"; v.src = viewURL(from);
  let done = false;
  try {
    await within(20000, (ok, bad) => { v.addEventListener("loadedmetadata", ok, { once: true }); v.addEventListener("error", bad, { once: true }); });
    const cr0 = st.crop || { w: 1, h: 1 }, asp0 = (v.videoWidth * (cr0.w ?? 1)) / Math.max(1, v.videoHeight * (cr0.h ?? 1));
    const N = g.thumbN = Math.max(10, Math.min(THUMBS, Math.round(THUMBS / Math.max(1, asp0 * 0.9)))), span = spanOf(p);   // wide pictures get fewer, wider cells
    for (let i = 0; i < N; i++) {
      if (!live()) return;
      if (g.thumbs[i]) continue;                                   // kept from an earlier try
      const t = Math.min(p.t1 - 0.05, p.t0 + (i + 0.5) / N * span);
      await within(12000, (ok, bad) => { v.addEventListener("seeked", ok, { once: true }); v.addEventListener("error", bad, { once: true }); v.currentTime = Math.max(0, t); });
      if (!live()) return;
      const cr = st.crop || { x: 0, y: 0, w: 1, h: 1 }, sw = v.videoWidth * cr.w, sh = v.videoHeight * cr.h;
      const c = document.createElement("canvas"); c.height = 96; c.width = Math.max(24, Math.round(96 * sw / Math.max(1, sh)));
      const x = c.getContext("2d"), k = Math.max(c.width / sw, c.height / sh);
      x.save();
      if (st.mirror) { x.translate(c.width, 0); x.scale(-1, 1); }
      x.drawImage(v, v.videoWidth * cr.x, v.videoHeight * cr.y, sw, sh, (c.width - sw * k) / 2, (c.height - sh * k) / 2, sw * k, sh * k);
      x.restore();
      g.thumbs[i] = c; paint(node);
    }
    done = true;
  } catch { /* stalled or failed: tried again below */ }
  finally { try { v.removeAttribute("src"); v.load(); } catch { } }     // let go of the hidden video the pictures were taken from
  if (!done && live() && attempt < 6) {
    setTimeout(() => { if (live()) makeThumbs(node, attempt + 1); }, 1500 * (attempt + 1));
  }
}

/** Which clips have a depth map, asked again only when something it depends on changed: for the "modified_video output"
 *  row and the depth fact, and for showing the depth in the viewer when the node sends it out. */
async function syncDepth(node) {
  const g = node._gvs, st = getState(node), p = plan(node), on = W(node, "modified_output")?.value === DEPTH_OUT;
  if (!st.file || !p?.clips.length) { g.depthSig = ""; g.depthInfo = null; showDepth(node); return; }
  const state = sendState(node), s = settings(node);
  const sig = JSON.stringify([st.file, st.trim, st.crop, st.mirror, st.rotate, st.resize, state.target, st.depth, s, on, liveAdjust(st.depth).some((a) => a.mask) ? [st.mask, st.mask_layers, st.mask_rotate] : 0]);
  if (sig === g.depthSig) { showDepth(node); return; }
  g.depthSig = sig;
  let d = null; try { d = await depthInfo({ state, ...s, view: true }); } catch { }
  if (g.dead || g.depthSig !== sig) return;
  if (!d?.ok) { g.depthSig = ""; g.depthInfo = null; } else g.depthInfo = d;       // (asked again at the next change)
  showDepth(node);
  if (d?.look && on) {                                // the depth adjustments are on it a few seconds later
    let view = null; try { view = await adjustedCopy({ state, ...s }, () => !g.dead && g.depthSig === sig); } catch { }
    if (view && !g.dead && g.depthSig === sig) { d.view = view; showDepth(node); }
  }
}
function showDepth(node) {
  const g = node._gvs, d = g.depthInfo, on = W(node, "modified_output")?.value === DEPTH_OUT;
  const real = (d?.status || []).filter((s) => s !== "past"), built = real.filter((s) => s === "built").length, stale = real.filter((s) => s === "stale").length;
  const all = real.length > 0 && built === real.length;
  const txt = !real.length ? "" : all ? "all built" : stale ? `${stale} need${stale === 1 ? "s" : ""} a rebuild` : built ? `${built} of ${real.length} built` : "none";
  const C = g.cells.depth; C.textContent = txt || "\u2013"; C.title = all || !real.length ? txt : `Depth maps: ${txt}. Press \u25e9 Depth to build them.`;
  g.modNote.textContent = !on || !real.length ? "" : all ? "depth built" : built || stale ? `depth: ${txt}` : "no depth built yet: press \u25e9 Depth";
  g.modNote.style.color = on && real.length && !all ? "#ffb45e" : "inherit";
  showView(node);
}

/** What the viewer shows: picked with the checkboxes under it and saved with the workflow. Until then it follows the
 *  modified_video output. */
function viewOf(node) {
  return node.properties?.gvs_view || (W(node, "modified_output")?.value === DEPTH_OUT ? { depth: true } : { video: true, mask: true });
}
function showView(node) {
  const g = node._gvs, st = getState(node), d = g.depthInfo, turned = ((+st.rotate || 0) % 360) !== 0;
  const no = "There is no mask on this video yet (\u25d0 Mask).", side = "Not shown here while the video is turned. The Edit screen shows it.";
  const v = g.checks.set(viewOf(node), {
    mask: !st.mask || st.mask_info?.hit === 0 ? no : turned ? side : "",
    fill: !savedFills(st).length ? no : turned ? side : "",
    depth: d?.segs?.length ? "" : "No depth map has been built for this video yet (\u25e9 Depth).",
  });
  g.shown = v;
  if (turned && v.depth) v.video = false;            // the viewer's video isn't turned, the depth map is
  g.vid.style.opacity = v.video ? "" : "0";
  if (v.depth && !g.depthView) {
    g.depthView = new DepthView(g.vid, g.view, viewURL);
    g.depthView.onSync = () => { const t = g.shown?.depth && !g.depthView?.shown ? "no depth here yet" : ""; if (g.vtag.textContent !== t) g.vtag.textContent = t; g.vtag.style.display = t ? "" : "none"; };
  }
  if (!v.depth && g.depthView) { g.depthView.drop(); g.depthView = null; }
  if (!v.depth) g.vtag.style.display = "none";
  if (g.depthView) {
    if (g.view.children[1] !== g.depthView.wrap) g.vid.after(g.depthView.wrap);       // under the mask and the crop frame
    g.depthView.placeIn(turned ? null : d.crop, !!st.mirror);
    g.depthView.set(d); g.depthView.look({ on: true, invert: !!st.depth?.invert, opacity: v.video ? 0.55 : 1 });
  }
  if (g.maskLayer) {
    const solid = v.mask && !v.video && !v.fill && !v.depth, sig = [v.mask, v.fill, solid, fillAlpha(v), g.maskLayer.lookSig].join();
    if (g.maskLayer.viewSig !== sig) {
      g.maskLayer.viewSig = sig;
      g.maskLayer.setLook?.({ ...g.maskLayer.base, extras: [], output: v.fill ? savedFills(st) : null, tint: v.mask, solid, fillAlpha: fillAlpha(v) });
      g.maskLayer.show(v.mask || v.fill);
    }
  }
}

/** The masked stretch on the kept timeline, in seconds: [from, to], or null with no mask. */
function maskSpan(node, p) {
  const st = getState(node); if (!st.mask || !p) return null;
  const r = st.mask_range || {}, a = Math.max(0, (+r.start || 0) - p.t0), b = Math.min(p.kept, (r.end ? +r.end : p.t1) - p.t0);
  return b > a ? [a, b] : null;
}
const THUMBS = 24, FILM_H = 96, BOX_Y = 104, BOX_H = 50, BOX_STEP = 26;     // the timeline, in canvas pixels (twice the screen's)
function paint(node) {
  const g = node._gvs; if (!g) return;
  const cv = g.cv, w = Math.round((cv.clientWidth || 480) * 2);
  if (w > 100 && cv.width !== w) cv.width = w;
  const c = cv.getContext("2d"), Wd = cv.width, H = cv.height, p = plan(node);
  c.clearRect(0, 0, Wd, H);
  c.fillStyle = "#0a0416"; c.fillRect(0, 0, Wd, H);
  if (!p) { c.fillStyle = "#b39ae6"; c.font = "22px sans-serif"; c.fillText("Load a video to see its clips here.", 20, H / 2 + 8); g.vbox.style.display = "none"; return; }
  const span = spanOf(p), X = (t) => t / span * Wd, N = g.thumbN || THUMBS;
  // the filmstrip: small frames across the kept video, each one cut to fill its cell
  for (let i = 0; i < N; i++) {
    const t = g.thumbs[i], x0 = Math.round(i / N * Wd), x1 = Math.round((i + 1) / N * Wd), cw = x1 - x0;
    if (t && (i + 0.5) / N * span <= p.kept + 0.01) {
      const k = Math.max(cw / t.width, FILM_H / t.height), sw = cw / k, sh = FILM_H / k;
      c.drawImage(t, (t.width - sw) / 2, (t.height - sh) / 2, sw, sh, x0, 0, cw, FILM_H);
    } else { c.fillStyle = i % 2 ? "#150a28" : "#1c0f36"; c.fillRect(x0, 0, cw, FILM_H); }
  }
  if (p.kept < span) { c.fillStyle = "rgba(0,0,0,.6)"; c.fillRect(X(p.kept), 0, Wd - X(p.kept), FILM_H); }
  const mk = maskSpan(node, p);                     // the stretch that has a mask: a pink band along the bottom of the pictures
  if (mk) {
    const x0 = X(mk[0]), bw = Math.max(4, X(mk[1]) - x0);
    c.fillStyle = "#D4537E"; c.fillRect(x0, FILM_H - 8, bw, 8);
    c.font = "bold 15px sans-serif"; const tx = "◐ masked", tw = c.measureText(tx).width;
    if (bw > tw + 16) { c.fillStyle = "rgba(0,0,0,.6)"; c.fillRect(x0 + 4, FILM_H - 32, tw + 10, 22); c.fillStyle = "#F4C0D1"; c.fillText(tx, x0 + 9, FILM_H - 16); }
  }
  // the clips: numbered boxes on two rows under the filmstrip. The rows overlap, each box sitting on the one before
  // it with a gap cut around it, so the boxes are big without the timeline getting taller.
  const playing = g.playing && g.playing.label !== "all" ? +g.playing.label - 1 : -1;
  p.clips.forEach((k, i) => {
    const y = BOX_Y + (i % 2) * BOX_STEP, x0 = X(k.s) + 2, bw = Math.max(6, X(k.e) - X(k.s) - 4), on = i === playing, cur = i === g.shot - 1;
    c.beginPath(); c.roundRect ? c.roundRect(x0, y, bw, BOX_H, 8) : c.rect(x0, y, bw, BOX_H);
    c.strokeStyle = "#0a0416"; c.lineWidth = 10; c.stroke();              // the gap around it, cut out of the box underneath
    c.fillStyle = on ? "#D4537E" : "#43222f"; c.strokeStyle = cur ? "#fff" : "#D4537E"; c.lineWidth = cur ? 4 : 2.5;
    c.fill(); c.stroke();
    c.fillStyle = "#D4537E"; c.fillRect(X(k.s), 0, 2, FILM_H);          // where the clip starts, on the pictures
    c.fillStyle = on ? "#fff" : "#F4C0D1"; c.font = "22px sans-serif";
    const num = String(i + 1), long = `${num}${k.pad > 0.01 ? " · pad" : ""}${cur ? " · shot" : ""}`;
    const fits = c.measureText(long).width <= bw - 12, label = fits ? long : num, lw = c.measureText(label).width;
    c.fillText(label, lw <= bw - 12 ? x0 + 8 : x0 + Math.max(1, (bw - lw) / 2), y + 25);
  });
  c.fillStyle = "#b39ae6"; c.font = "18px sans-serif";
  const stp = span > 120 ? 30 : span > 40 ? 10 : span > 12 ? 5 : 1;
  for (let t = 0; t <= span; t += stp) c.fillText(t + "s", Math.min(X(t) + 2, Wd - 40), H - 8);
  // the playhead and the viewer that rides it (it shows the frame under the playhead, playing or scrubbing)
  if (g.playing || !g.vid.paused) g.ph = Math.max(0, g.vid.currentTime - p.t0);
  const ph = Math.max(0, Math.min(p.kept, g.ph || 0)), x = X(ph);
  c.fillStyle = "#fff"; c.fillRect(x - 1.5, 0, 3, H - 28);
  const st = getState(node), cr = st.crop || { w: 1, h: 1 };
  const asp = Math.max(0.4, Math.min(2.4, ((+st.width || 16) * (cr.w ?? 1)) / Math.max(1, (+st.height || 9) * (cr.h ?? 1))));
  const full = g.strip?.clientWidth || 0, vw = Math.round(Math.max(90, Math.min(196 * asp, full ? full * 0.4 : 196 * asp)));
  g.vbox.style.display = ""; g.view.style.display = ""; g.view.style.width = vw + "px";
  if (g.cropRect && +st.width && +st.height) {      // the video is shown whole, letterboxed in the window
    const VW = vw, VH = g.view.clientHeight || 196, k = Math.min(VW / st.width, VH / st.height);
    const dw = st.width * k, dh = st.height * k, dx = (VW - dw) / 2, dy = (VH - dh) / 2, r = g.cropRect;
    Object.assign(g.cropBox.style, { display: "", left: dx + r.x * dw + "px", top: dy + r.y * dh + "px", width: r.w * dw + "px", height: r.h * dh + "px" });
  } else g.cropBox.style.display = "none";
  // the facts that follow the playhead: its time and frame, and the clip (or two, in an overlap) it is in
  const fr = Math.round(ph * FPS), inClips = [];
  p.clips.forEach((k, i) => { if (ph >= k.s - 1e-6 && ph < k.e) inClips.push(i + 1); });
  const headTxt = `${fmtT(ph)} · f${fr}` + (inClips.length ? ` · clip ${inClips.join("+")}` : "");
  if (g.cells.head.textContent !== headTxt) g.cells.head.textContent = headTxt;
}

function sync(node) {
  const g = node._gvs; if (!g) return;
  const st = getState(node), s = settings(node), p = plan(node);
  const set = (i, v) => { if (document.activeElement !== i) i.value = v; };
  const L = clipFrames(s.clip_seconds), m3 = L % 3 === 0;
  set(g.inSec, secTxt(L)); set(g.inOv, s.overlap_frames); set(g.inName, s.split_name);
  set(g.inVVae, W(node, "video_vae")?.value ?? "none"); set(g.inAVae, W(node, "audio_vae")?.value ?? "none"); set(g.inLimit, s.size_limit); set(g.inMod, W(node, "modified_output")?.value ?? "masked video");
  const linked = (nm) => node.inputs?.some((i) => i.name === nm && i.link != null);
  const fIn = linked("clip_frames"), oIn = linked("context_overlap");      // wired numbers take over, like on the Audio Splitter
  g.inSec.disabled = fIn; g.inSec.style.opacity = fIn ? ".55" : ""; g.inOv.disabled = oIn; g.inOv.style.opacity = oIn ? ".55" : "";
  g.inSec.title = fIn ? "Set by the clip_frames input. The wired number arrives when you press Run, so this shows the last run's value." : "";
  g.inOv.title = oIn ? "Set by the context_overlap input. The wired number arrives when you press Run, so this shows the last run's value." : "";
  g.secLabel.textContent = L + "f" + (fIn ? " · from input" : "");
  g.secLabel.style.color = m3 ? "#5DCAA5" : ""; g.inSec.style.color = m3 ? "#5DCAA5" : "";
  g.secLabel.title = m3 ? L + " frames: a multiple of 3, a good length." : "";
  g.nLabel.textContent = p && p.clips.length ? String(p.clips.length) : "–";
  // --- Geiru Reference To Video's size: what it means for this video, and the snap button
  const T = refTarget(node), shape = videoShape(node), crop = { text: "", tip: "" };
  let box = null;
  g.inLimit.style.display = T?.size ? "none" : "";
  g.dialRow.style.display = T ? "" : "none";
  if (T) {
    // Another width or height was set on Geiru Reference To Video itself: the row follows it. While a workflow is still
    // loading, that node may not have its saved size yet, so a row that has its size saved waits a few seconds.
    if (T.known) {
      const cur = `${T.w.value}x${T.h.value}`, p = node.properties || {};
      if (p.gvs_set === cur) g.rowMatched = true;
      else if (g.rowMatched || Date.now() - g.born > LOAD_MS || !(p.gvs_set || p.gvs_mode || p.gvs_ratio)) { adoptSize(node, T.w.value, T.h.value); g.rowMatched = true; }
    }
    const mp = +node.properties?.gvs_mp, on = T.canSet;
    g.arSel.value = ASPECTS.some(([k]) => k === node.properties?.gvs_ratio) ? node.properties.gvs_ratio : "custom"; g.rdSel.value = roundingOf(node);
    set(g.mpIn, mp > 0 ? mpText(mp) : "?");
    g.arSel.disabled = !T.canSet; g.arSel.style.opacity = T.canSet ? "" : ".45";
    for (const x of [g.mpWrap, g.rdWrap]) { x.style.opacity = on ? "" : ".45"; x.style.pointerEvents = on ? "" : "none"; }
    g.mpIn.disabled = g.rdSel.disabled = !on;
    g.lockAr.show(); g.lockMp.show();
    const held = !!(node.properties?.gvs_lock_ratio && node.properties?.gvs_lock_mp), side = T.canSet && T.known && !held;
    for (const [d, n] of [[g.dW, T.w], [g.dH, T.h]]) { set(d.i, n.value > 0 ? String(n.value) : "?"); d.i.disabled = !side; }
    g.whWrap.style.opacity = side ? "" : ".45"; for (const d of [g.dW, g.dH]) d.wrap.style.pointerEvents = side ? "" : "none";
    g.whWrap.title = (held ? "The aspect ratio and the megapixels are both locked, so the width and height can't change. " : "") + "Geiru Reference To Video's width × height, in steps of 32" + (T.known ? `: ${(T.w.value * T.h.value / 1e6).toFixed(3)} MP` : "") + ".";
    const why = !T.canSet ? "Geiru Reference To Video's width or height comes from a node that can't be set from here (a math node, for example)." : "";
    g.dialRow.title = why;
    g.mpWrap.title = "The megapixels to aim for (1 MP = 1,000,000 pixels: width × height). H3's standard is about 1.03. The aspect ratio stays the same, on custom too.";
    g.rdWrap.title = "The width and height have to be multiples of 32. floor rounds each one down, nearest to the closest, ceil up (never under the megapixels asked for).";
  }
  if (!T) {
    g.bSnap.disabled = true; g.bSnap.classList.add("snapoff");
    g.bSnap.textContent = shape ? `aspect ratio ${ratioText(shape[0], shape[1])}` : "⤢ Snap to video";
    g.bSnap.title = "Wire this node's av_latent into Geiru Reference To Video's video splitter input. That node's width and height then set the clips' size, and this button can snap them to the video's aspect ratio.";
  } else if (shape) {
    const want = snapWant(node, shape).size, is = T.size;
    const same = is && is[0] === want[0] && is[1] === want[1];
    if (is) {                                         // how much of the picture the crop takes off, and where
      const a = shape[0] / shape[1], ta = is[0] / is[1];
      const cutW = a > ta ? 1 - ta / a : 0, cutH = a > ta ? 0 : 1 - a / ta;
      const pct = Math.round(Math.max(cutW, cutH) * 100);
      crop.text = pct < 1 ? "no crop" : `crops ${pct}% off the ${cutW > 0 ? "sides" : "top and bottom"}`;
      crop.tip = `Geiru Reference To Video is ${is[0]}×${is[1]} (${ratioText(is[0], is[1])}); this video is ${ratioText(shape[0], shape[1])}. ` +
        (pct < 1 ? "The shapes match, so nothing is cropped." : `When the workflow runs, ${pct}% is cropped off the ${cutW > 0 ? "left and right" : "top and bottom"} (the dark part of the preview), then the picture is resized. Nothing is stretched.`);
      box = { cutW, cutH };
    }
    if (!T.canSet) {
      g.bSnap.disabled = true; g.bSnap.classList.add("snapoff");
      g.bSnap.textContent = `aspect ratio ${ratioText(shape[0], shape[1])}\nset ${want[0]}×${want[1]} by hand`;
      g.bSnap.title = "Geiru Reference To Video's width or height comes from a node this button can't set (a math node, for example). Set the size shown here yourself.";
    } else {
      g.bSnap.disabled = !!same; g.bSnap.classList.toggle("snapoff", !!same);
      g.bSnap.textContent = same ? `✓ matches video\n${ratioText(shape[0], shape[1])} · ${want[0]}×${want[1]}` : `⤢ Snap to video\n${ratioText(shape[0], shape[1])} → ${want[0]}×${want[1]}`;
      g.bSnap.title = same ? "Geiru Reference To Video already has the size nearest this video's shape." :
        `Sets Geiru Reference To Video's width and height to ${want[0]}×${want[1]}: the size nearest this video's aspect ratio at the megapixels set here` + (T.w.wired || T.h.wired ? " (on the number nodes wired into it)." : ".");
    }
  } else { g.bSnap.disabled = true; g.bSnap.classList.add("snapoff"); g.bSnap.textContent = "⤢ Snap to video"; }
  // the part of the picture that is kept, outlined on the preview; what gets cropped off is darkened
  const turned = ((+st.rotate || 0) % 360) !== 0, uc = st.crop || { x: 0, y: 0, w: 1, h: 1 };
  if (box && !turned && (box.cutW > 0.004 || box.cutH > 0.004 || st.crop)) {
    const kx = (uc.x ?? 0) + (uc.w ?? 1) * box.cutW / 2, ky = (uc.y ?? 0) + (uc.h ?? 1) * box.cutH / 2;
    const kw = (uc.w ?? 1) * (1 - box.cutW), kh = (uc.h ?? 1) * (1 - box.cutH);
    g.cropRect = st.mirror ? { x: 1 - kx - kw, y: ky, w: kw, h: kh } : { x: kx, y: ky, w: kw, h: kh };
  } else g.cropRect = null;
  if (g.cropBox.parentNode !== g.view) g.view.append(g.cropBox);
  g.bMask.classList.toggle("masked", !!st.mask); g.bMask.textContent = st.mask ? "◐ Mask ✓" : "◐ Mask";
  const size = outSize(node);
  g.sizeLabel.textContent = size ? `width ${size[0]} × height ${size[1]} · ${(size[0] * size[1] / 1e6).toFixed(2)} MP · 24 fps` : "";
  if (st.file) {
    g.nm.textContent = st.name || st.file; g.nm.classList.remove("dim");
    const trimmed = p && (p.t0 > 0.02 || p.t1 < (+st.duration || 0) - 0.02);
    g.meta.textContent = `${st.width}×${st.height} · ${(+st.duration || 0).toFixed(1)} s` + (trimmed ? ` · kept ${p.kept.toFixed(1)} s` : "") +
      (st.has_audio ? " · sound" : " · no sound") + (st.mask ? " · masked" : "");
    if (g.phFor !== st.file) { g.phFor = st.file; g.ph = 0; if (g.vidFile) { g.vidFile = ""; g.playing = null; g.vid.pause(); g.vid.removeAttribute("src"); g.vid.load?.(); } }
    const show = playFile(node);
    if (show && g.vidFile !== show && !(g.vidFile && (g.playing || !g.vid.paused))) { g.vidFile = show; g.vid.src = viewURL(show); }
    // the mask on the viewer, tinted over the frame like the Edit screen's "show mask"
    const sprite = st.mask && st.mask_info?.sprite, turned = ((+st.rotate || 0) % 360) !== 0;
    const want = sprite && !turned ? sprite.file : "";
    if (g.maskLayer && g.maskLayer.file !== want) { try { g.maskLayer.detach(); } catch { } g.maskLayer = null; }
    if (want && !g.maskLayer) {
      g.maskLayer = maskOverlay(g.vid, g.view, { file: st.mask, ...st.mask_info, ...sprite, src: st.mask }, "contain", { append: true, small: true });
      g.maskLayer.file = want;
      const cvs = g.view.querySelector("canvas"); if (cvs) cvs.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;background:transparent;border-radius:0;cursor:default;";
      g.view.append(g.vtag);
    }
    // like the Edit screen's expansion view: your mask in red, and how far grow widens it in green.
    // Grow is in pixels of the clip, so it is scaled to the part of the picture the clip keeps.
    const keptW = g.cropRect?.w ?? st.crop?.w ?? 1, growPx = Number.isFinite(+st.mask_grow) ? +st.mask_grow : 25;
    const layered = +st.mask_v >= 2;       // layers carry their own grow and invert, already in the saved mask
    const lookSig = [growPx, size?.[0], keptW, !!st.mask_invert, layered, st.mask, (st.mask_video || []).map((v) => v.file + v.fill + v.colour).join(), savedStrength(st), savedFit(st).grow, st.mask_core?.file].join("|");
    if (g.maskLayer && g.maskLayer.lookSig !== lookSig) {
      g.maskLayer.lookSig = lookSig;
      g.maskLayer.base = (layered ? { invert: false, expansion: true, grow: 0, frameW: size ? size[0] / keptW : 0, strength: savedStrength(st), fit: +savedFit(st).grow, core: savedCore(st) }
        : { invert: !!st.mask_invert, expansion: !st.mask_invert, grow: st.mask_invert ? 0 : growPx, frameW: size ? size[0] / keptW : 0 });
    }
    if (!g.playing && g.vid.paused && p) {            // the viewer shows the frame under the playhead (also after a new trim)
      const want = p.t0 + Math.max(0, Math.min(p.kept, g.ph || 0));
      // (with nothing loaded ahead, a seek is what makes the browser fetch and show the frame)
      const go = () => { if (!g.playing && g.vid.paused && (Math.abs(g.vid.currentTime - want) > 0.04 || g.vid.readyState < 2)) { try { g.vid.currentTime = want || 0.001; } catch { } } };
      if (g.vid.readyState >= 1) go(); else g.vid.addEventListener("loadedmetadata", go, { once: true });
    }
  } else {
    g.nm.textContent = "no video loaded: click here, press Load file, or drop a video"; g.nm.classList.add("dim"); g.meta.textContent = "";
    g.pvFor = g.phFor = "";
    if (g.vidFile) { g.vidFile = ""; g.vid.removeAttribute("src"); g.vid.load?.(); }
    if (g.maskLayer) { try { g.maskLayer.detach(); } catch { } g.maskLayer = null; }
  }
  const C = g.cells, setC = (k, t) => { C[k].textContent = t; C[k].title = t; };
  if (p && p.clips.length) {
    const n = p.clips.length, k = Math.min(Math.max(1, g.shot), n), cl = p.clips[k - 1], last = p.clips[n - 1], mk = maskSpan(node, p);
    setC("clips", `${n} × ${p.L} frames`);
    setC("overlap", `${s.overlap_frames} frames`);
    setC("run", g.shot > n ? `clip ${g.shot}${g.shotHow || ""}: past the last clip!` : `clip ${g.shot} · ${fmtT(cl.s)}–${fmtT(Math.min(cl.e, p.kept))}${g.shotHow || ""}`);
    setC("size", size ? `${size[0]}×${size[1]}${crop.text ? " · " + crop.text : ""}` : "–");
    C.size.title = crop.tip;
    setC("mask", mk ? `${fmtT(mk[0])}–${fmtT(mk[1])}` + (savedStrength(st) < 1 ? ` · strength ${Math.round(savedStrength(st) * 100)}%` : "") : "none");
    C.mask.title = mk ? C.mask.title : "No mask: the whole picture is kept, nothing is re-made.";
    setC("kept", `${p.kept.toFixed(1)} of ${(+st.duration || 0).toFixed(1)} s`);
    setC("last", last.pad > 0.02 ? `${last.pad.toFixed(1)} s held frame` : "full length");
    C.last.title = last.pad > 0.02 ? `The video ends before the last clip does, so the last clip holds its last frame for ${last.pad.toFixed(1)} s.` : "The last clip is full length.";
    g.out.textContent = g.shot > n ? `Shot ${g.shot} is past the last clip (${n}). Run will stop with an error.` : "";
  } else {
    for (const k of Object.keys(C)) setC(k, "–");
    g.out.textContent = st.file ? "The overlap must be smaller than the clip." : "";
  }
  makeThumbs(node);
  syncDepth(node);
  paint(node);
  fit(node);
}

// ------------------------------------------------------------------ register
app.registerExtension({
  name: "geiru.video_splitter",
  setup() { keepSam(false); },                       // a page refresh closes the Edit screen without saying so
  async beforeRegisterNodeDef(nodeType, nodeData) {
    if (SIDE_NODES[nodeData.name]) {                 // Geiru Video Repair (charcoal): pink title, plain widgets
      const dark = SIDE_NODES[nodeData.name] === "charcoal" ? CHARCOAL : BLACK;
      const onCreated = nodeType.prototype.onNodeCreated;
      nodeType.prototype.onNodeCreated = function () {
        const r = onCreated?.apply(this, arguments);
        this.color = TITLE_PINK; this.bgcolor = dark;
        theme(this, dark);
        const node = this, stopTheme = onSignal(() => { if (node.graph) theme(node, dark); });
        const removed = this.onRemoved;
        this.onRemoved = function () { stopTheme(); return removed?.apply(this, arguments); };
        const labels = { GeiruVideoRepair: { video: "video (video splitter)", mask: "mask (video splitter)" } }[nodeData.name] || {};
        for (const inp of this.inputs || []) if (labels[inp.name]) inp.label = labels[inp.name];
        return r;
      };
      return;
    }
    if (nodeData.name !== NODE) return;
    const prep = (n) => {
      for (const k of HIDDEN) hideWidget(W(n, k));
      dropHiddenSockets(n);
      for (const k of ["shot_number", "clip_frames", "context_overlap"]) { const i = n.inputs?.find((q) => q.name === k); if (i) i.label = k + " (optional)"; }
    };
    const onCreated = nodeType.prototype.onNodeCreated;
    nodeType.prototype.onNodeCreated = function () {
      const r = onCreated?.apply(this, arguments);
      this.color = TITLE_PINK; this.bgcolor = PURPLE;
      theme(this, PURPLE);
      const node = this, stopTheme = onSignal(() => { if (node.graph) theme(node, PURPLE); });
      setTimeout(signal, LOAD_MS + 100);            // the size settles once the load is over
      const removed = this.onRemoved;
      this.onRemoved = function () { stopTheme(); return removed?.apply(this, arguments); };
      watch(this);                                   // its own wires too: av_latent plugged into, or out of, Geiru Reference To Video
      prep(this);
      build(this); this._gvs.syncBypass();
      this.setSize?.([MIN_W + 60, 460]);
      sync(this); this._gvs.checkClips();
      return r;
    };
    const onConfigure = nodeType.prototype.onConfigure;
    nodeType.prototype.onConfigure = function () {
      const r = onConfigure?.apply(this, arguments);
      // the first output was called "video"; a saved workflow still has that name on it
      const o0 = this.outputs?.[0]; if (o0 && o0.name === "video") { o0.name = "base_video"; if (o0.label === "video") delete o0.label; if (o0.localized_name === "video") o0.localized_name = "base_video"; }
      // and the second one "masked_video"
      const o1 = this.outputs?.[1]; if (o1 && o1.name === "masked_video") { o1.name = "modified_video"; if (o1.label === "masked_video") delete o1.label; if (o1.localized_name === "masked_video") o1.localized_name = "modified_video"; }
      // a workflow saved before modified_output existed has the panel's empty value in that place
      const mo = W(this, "modified_output"); if (mo && !["masked video", DEPTH_OUT].includes(mo.value)) mo.value = "masked video";
      prep(this);
      if (this._gvs) { this._gvs.born = Date.now(); setTimeout(signal, LOAD_MS + 100); this._gvs.rowMatched = false; this._gvs.syncBypass(); this._gvs.thumbKey = ""; sync(this); this._gvs.checkClips(); }
      return r;
    };
    const onResize = nodeType.prototype.onResize;
    nodeType.prototype.onResize = function (size) {
      if (size && this._gvs) { size[0] = Math.max(size[0], MIN_W); const wide = size[0] !== this._gvs.wide; this._gvs.wide = size[0]; requestAnimationFrame(() => { paint(this); if (wide) fit(this); }); }
      return onResize?.apply(this, arguments);
    };
    const onRemoved = nodeType.prototype.onRemoved;
    nodeType.prototype.onRemoved = function () {
      const g = this._gvs;
      if (g) { g.dead = true; try { g.vid.pause(); g.vid.removeAttribute("src"); g.vid.load(); } catch { } try { g.maskLayer?.detach(); } catch { } g.maskLayer = null; g.thumbs = []; g.depthView?.drop(); g.depthView = null; }
      return onRemoved?.apply(this, arguments);
    };
    const onExecuted = nodeType.prototype.onExecuted;
    nodeType.prototype.onExecuted = function (message) {
      const r = onExecuted?.apply(this, arguments);
      const s = message?.geiru_shot?.[0], wd = message?.geiru_wired?.[0];
      if (wd && this._gvs) {                        // a wired clip length / overlap: the panel takes it over, so the timeline matches the run
        const cs = W(this, "clip_seconds"), ov = W(this, "overlap_frames");
        if (wd.frames && cs && clipFrames(+cs.value) !== wd.frames) cs.value = +(wd.frames / FPS).toFixed(4);
        if (wd.overlap != null && ov && +ov.value !== wd.overlap) ov.value = wd.overlap;
      }
      if (this._gvs) { if (s) this._gvs.shot = +s; sync(this); }
      return r;
    };
  },
});

// follow the shot: a wired number first, else the Geiru Shot Counter in the workflow. Looks when a signal comes in.
onSignal(async () => {
  for (const n of app.graph?._nodes || []) {
    if (n.type !== NODE || !n._gvs) continue;
    const g = n._gvs;
    let s = linkedShot(n), how = "";
    if (s == null) { const inp = n.inputs?.find((i) => i.name === "shot_number"); if (!inp || inp.link == null) { s = await counterShot(); how = s != null ? " (Shot Counter)" : " (no counter)"; } }
    if (s == null) s = how ? 1 : g.shot;
    // Geiru Reference To Video being wired in, unplugged or resized changes the clips' size and the crop shown here
    const t = refTarget(n), sig = t ? [t.ref.id, t.w.value, t.h.value, !!t.w.set, !!t.h.set, Date.now() - g.born > LOAD_MS].join("|") : "";
    if (s !== g.shot || how !== g.shotHow || sig !== g.refSig) { g.shot = s; g.shotHow = how; g.refSig = sig; sync(n); }
  }
}, 500);
