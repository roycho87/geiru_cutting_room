// Geiru Reference To Video: the pink of the other Geiru nodes, and a small box that says
// what the node is getting from Geiru Prompt.
import { app } from "../../scripts/app.js";
import { themeNode } from "./geiru_prompt/geiru_theme.mjs?v=g5";
import { onSignal, watch } from "./geiru_signals.mjs?v=g1";

const TITLE_PINK = "#c2407a";
const BODY_PINK = "#6e2347";
const PROMPT = "GeiruPrompt";

function typeOf(n) { return n?.comfyClass ?? n?.type ?? null; }
function promptNodeFor(node) {
  const g = node.graph || app.graph;
  const inp = node.inputs?.find((i) => i.name === "prompt");
  const link = inp?.link != null ? g?.links?.[inp.link] : null;
  const src = link ? g.getNodeById?.(link.origin_id) : null;
  if (src && typeOf(src) === PROMPT) return watch(src);
  const all = (g?._nodes || g?.nodes || []).filter((n) => typeOf(n) === PROMPT);
  return all.length === 1 ? watch(all[0]) : null;
}

function infoBox(node, describe) {
  const box = document.createElement("div");
  box.style.cssText = "width:100%;box-sizing:border-box;overflow-wrap:anywhere;background:#000;border:1px solid #c2407a;border-radius:7px;padding:6px 9px;font:11.5px/1.45 system-ui,sans-serif;color:#ddd";
  const title = document.createElement("div");
  title.style.cssText = "color:#ed93b1;font-size:10px;letter-spacing:.06em";
  const line = document.createElement("div");
  const last = document.createElement("div");
  last.style.color = "#999";
  box.append(title, line, last);
  // fixed size: title, two lines of text, one "last run" line. Nothing is measured, so the node never grows by itself.
  box.style.height = "92px";
  box.style.overflow = "hidden";
  line.style.cssText = "display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden";
  last.style.cssText += ";white-space:nowrap;overflow:hidden;text-overflow:ellipsis";
  const w = node.addDOMWidget("geiru_info", "geiru-info", box, { serialize: false, hideOnZoom: false, getMinHeight: () => 92, getMaxHeight: () => 92 });
  w.serialize = false;
  // The box is added just after the node is made, when the node already has its size: give the node room for it,
  // once. It only ever grows to the smallest size that fits (the box is a fixed 92 px), so nothing can run away.
  const makeRoom = () => {
    if (!node.graph || !node.size) return;
    const need = node.computeSize?.();
    if (need && node.size[1] < need[1]) { node.setSize([Math.max(node.size[0], need[0]), need[1]]); node.setDirtyCanvas?.(true, true); }
  };
  makeRoom();
  requestAnimationFrame(makeRoom);
  let seen = "";
  let lightNow = null;
  const tick = () => {
    if (!node.graph) return;
    // light theme: light body and box, dark text; the title bar stays pink
    // same colours as the Geiru Context Suite nodes: in light theme ComfyUI shows them white title, pink body
    const light = themeNode(node, BODY_PINK, null, false);
    if (light !== lightNow) {
      lightNow = light;
      box.style.background = light ? "#fbf7f9" : "#000";
      box.style.color = light ? "#2a2427" : "#ddd";
      title.style.color = light ? "#b0346b" : "#ed93b1";
      last.style.color = light ? "#6f666a" : "#999";
    }
    const [t, l] = describe(node);
    if (t + l !== seen) { seen = t + l; title.textContent = t; line.textContent = l; line.title = l; }
  };
  watch(node);
  const stopListening = onSignal(tick);
  const removed = node.onRemoved;
  node.onRemoved = function () { stopListening(); return removed?.apply(this, arguments); };
  const executed = node.onExecuted;
  node.onExecuted = function (message) {
    const r = executed?.apply(this, arguments);
    const text = message?.geiru_info?.[0];
    if (text) { last.textContent = `Last run: ${text}`; last.title = text; }
    // the real numbers of the run, for Geiru Prompt (a wired length can come from a math node)
    if (message?.geiru_run?.[0]) node._geiruRun = message.geiru_run[0];
    return r;
  };
  tick();
}

function describeRef2v(node) {
  const p = promptNodeFor(node)?._geiruPrompt;
  if (!p) return ["PROMPT", "No Geiru Prompt node wired in: the prompt text is used as it is, like the stock node."];
  if (p.mode() === "motion") {
    const c = p.chain();
    return ["FROM GEIRU PROMPT", `Motion Context · one prompt${c != null ? `, clip ${c}` : ""}, encoded like the stock node`];
  }
  const n = p.windowCount();
  return ["FROM GEIRU PROMPT", n > 1
    ? `Context Windows · ${n} prompts → ${n} conditionings, one per window`
    : "Context Windows · one window, one prompt"];
}

app.registerExtension({
  name: "geiru.ref2v",
  async beforeRegisterNodeDef(nodeType, nodeData) {
    if (nodeData.name !== "GeiruReferenceToVideo") return;
    const which = describeRef2v;
    const created = nodeType.prototype.onNodeCreated;
    nodeType.prototype.onNodeCreated = function () {
      const r = created?.apply(this, arguments);
      this.color = TITLE_PINK;
      this.bgcolor = BODY_PINK;
      // the two optional inputs the splitters plug into say which splitter they are for
      const SPLIT = { av_latent: "video splitter (optional)", audio_latent: "audio splitter (optional)" };
      const relabel = () => { for (const i of this.inputs ?? []) if (SPLIT[i.name] && i.label !== SPLIT[i.name]) i.label = SPLIT[i.name]; };
      relabel();
      // sound source: a splitter can only be picked while it is connected; "sampled sound" is always there
      const GEN = "sampled sound", SRC = { audio_latent: "audio splitter", av_latent: "video splitter" };
      // wired in AND sending something: a splitter that is bypassed (its own Bypass switch, or ComfyUI's bypass / mute)
      // sends nothing, so it can't be picked
      const wired = (name) => {
        const inp = (this.inputs ?? []).find((i) => i.name === name); if (!inp || inp.link == null) return false;
        const g = this.graph || app.graph, link = g?.links?.[inp.link], src = watch(link ? g.getNodeById?.(link.origin_id) : null);
        if (!src) return true;
        if (src.mode === 2 || src.mode === 4) return false;
        return !src.widgets?.find((w) => w.name === "bypass")?.value;
      };
      const syncSound = (justWired) => {
        const w = this.widgets?.find((x) => x.name === "sound_source"); if (!w) return;
        const values = [GEN, ...Object.keys(SRC).filter(wired).map((k) => SRC[k])];
        w.options = w.options || {}; w.options.values = values;
        let v = w.value;
        if (justWired === "audio_latent" && wired("audio_latent")) v = SRC.audio_latent;   // wiring the audio splitter in picks it
        w.title = "";
        if (!values.includes(v)) v = GEN;                                                   // unplugged (or an old "new sound")
        // no splitter wired: there is nothing to choose, so the dropdown is greyed out and can't be opened
        const off = values.length < 2;
        if (!!w.disabled !== off) { w.disabled = off; w.computedDisabled = off; this.setDirtyCanvas?.(true, true); }
        if (v !== w.value) { w.value = v; w.callback?.(v); this.setDirtyCanvas?.(true, true); }
      };
      const configured = this.onConfigure;
      this.onConfigure = function () { const out = configured?.apply(this, arguments); relabel(); setTimeout(() => syncSound(), 0); return out; };
      const changed = this.onConnectionsChange;
      this.onConnectionsChange = function (type, index, isConnected) {
        const out = changed?.apply(this, arguments);
        const name = type === 1 ? this.inputs?.[index]?.name : null;        // 1 = an input
        if (name && SRC[name]) setTimeout(() => syncSound(isConnected ? name : null), 0);
        return out;
      };
      setTimeout(() => syncSound(), 0);
      // a splitter's Bypass switch being flipped sends a signal
      const node = this, stopSound = onSignal(() => { if (node.graph) syncSound(); });
      const gone = this.onRemoved;
      this.onRemoved = function () { stopSound(); return gone?.apply(this, arguments); };
      setTimeout(() => { if (!this._geiruInfo) { this._geiruInfo = true; infoBox(this, which); } }, 0);
      return r;
    };
  },
});
