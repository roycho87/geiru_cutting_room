// Geiru Prompt layer: what Geiru adds on top of the copied H3 Prompt IDE editor.
//   - Context Windows mode: one prompt per window, with a window display in the style of Kijai's
//     Context Windows Visualizer (KJNodes). Settings are read live from the Hybrid Windows / context windows node
//     and the Reference To Video node in the workflow.
//   - Motion Context mode: one prompt per clip of a chain, a clip strip to look through them, and a button that
//     sets Load / Save Latent to a clip (the Shot Counter follows when it is on "follow motion context").
// The editor only ever shows one prompt: the one for the clip or window being viewed.

const LOADS = ["MiniMaxH3MotionContextLoadLatent", "GeiruLoadLatent"];
const SAVES = ["MiniMaxH3MotionContextSaveLatent", "GeiruSaveLatent"];
const COUNTER = "H3ClownShotCounter";
import {isLight, themeNode, ink} from "./geiru_theme.mjs?v=g4";

const LOADER = "GeiruMediaLoader";
const REF2V = ["GeiruReferenceToVideo", "MiniMaxH3ReferenceToVideo"];
const STATE_WIDGET = "chain_state";
const MAX_CLIP = 9999;

const CSS = `
.gpx-panel{display:flex;flex-direction:column;gap:6px;color:var(--gpide-text,#eee);font:13px/1.3 system-ui,sans-serif}
.gpx-row{display:flex;gap:6px;align-items:center;min-width:0}
.gpx-panel select,.gpx-panel button{border:1px solid var(--gpide-border,#5a2a3c);background:#151214;color:inherit;border-radius:7px;
  padding:5px 9px;font:inherit;cursor:pointer}
.gpx-panel button:hover{border-color:#e06a9c}
.gpx-panel button:disabled{opacity:.4;cursor:default}
.gpx-status{color:var(--gpide-muted,#999);font-size:12px;min-height:15px}
.gpx-status b{color:#fff;font-weight:600}
.gpx-warn{color:#f0b35a;font-size:12px;display:flex;gap:8px;align-items:center}
.gpx-nav{display:flex;gap:6px;align-items:center;min-width:0;flex:0 1 auto}
.gpx-strip{display:flex;gap:5px;align-items:center;overflow-x:auto;flex:1 1 auto;min-width:0;padding-bottom:5px;
  scrollbar-width:thin;scrollbar-color:#c2407a #1a1216}
.gpx-strip::-webkit-scrollbar{height:6px}
.gpx-strip::-webkit-scrollbar-track{background:#1a1216;border-radius:3px}
.gpx-strip::-webkit-scrollbar-thumb{background:#c2407a;border-radius:3px}
.gpx-chip{flex:0 0 auto;min-width:32px;height:30px;box-sizing:border-box;border-radius:6px;border:1px solid var(--gpide-border,#5a2a3c);
  background:#151214;display:flex;align-items:center;justify-content:center;font-weight:600;color:#ddd;cursor:pointer;padding:0 6px}
.gpx-chip.chain{background:#d4537e;border-color:#ed93b1;color:#fff}
.gpx-chip.view{border:2px solid #fff;color:#fff}
.gpx-chip.add{border-style:dashed;color:#888}
.gpx-chip{position:relative}
.gpx-chip .gpx-x{position:absolute;top:-6px;right:-6px;width:15px;height:15px;border-radius:8px;background:#151214;border:1px solid #e06a9c;
  color:#f4c0d1;font-size:10px;line-height:13px;text-align:center;font-weight:700}
.gpx-chip .gpx-x:hover{background:#c2407a;color:#fff}
.gpx-strip{padding-top:7px}
.gpx-spacer{flex:1 1 auto}
.gpx-num{display:flex;gap:5px;align-items:center;color:var(--gpide-muted,#999);font-size:12px}
.gpx-num input{width:64px;border:1px solid var(--gpide-border,#5a2a3c);background:#151214;color:#fff;border-radius:7px;padding:4px 6px;font:inherit}
.gpx-math{display:flex;gap:14px;flex-wrap:wrap;color:var(--gpide-muted,#999);font-size:12px;font-variant-numeric:tabular-nums}
.gpx-math b{color:#fff}
.gpx-vis{position:relative;background:#151214;border:1px solid var(--gpide-border,#5a2a3c);border-radius:7px;overflow:hidden}
.gpx-vis svg{display:block}
.gpx-vis .bar{cursor:pointer}
.geiru-light .gpx-panel select,.geiru-light .gpx-panel button,.geiru-light .gpx-num input,.geiru-light .gpx-vis{background:#fff}
.geiru-light .gpx-panel button:hover{border-color:#b0346b}
.geiru-light .gpx-status b,.geiru-light .gpx-math b,.geiru-light .gpx-num input{color:#1f1a1c}
.geiru-light .gpx-warn{color:#8a5a00}
.geiru-light .gpx-strip{scrollbar-color:#c2407a #ead9e0}
.geiru-light .gpx-strip::-webkit-scrollbar-track{background:#ead9e0}
.geiru-light .gpx-chip{background:#fff;color:#4a4246}
.geiru-light .gpx-chip.view{border-color:#1f1a1c;color:#1f1a1c}
.geiru-light .gpx-chip.chain{background:#d4537e;border-color:#c2407a;color:#fff}
.geiru-light .gpx-chip.chain.view{border-color:#1f1a1c;color:#fff}
.geiru-light .gpx-chip.add{color:#8d8388}
.geiru-light .gpx-chip .gpx-x{background:#fff;border-color:#c2407a;color:#b0346b}
.geiru-light .gpx-chip .gpx-x:hover{background:#c2407a;color:#fff}
`;

let cssDone = false;
function injectCss() {
    if (cssDone) return;
    cssDone = true;
    const s = document.createElement("style");
    s.id = "geiru-prompt-layer-style";
    s.textContent = CSS;
    document.head.appendChild(s);
}

function graphNodes(graph) { return graph?._nodes || graph?.nodes || []; }
function typeOf(n) { return n?.comfyClass ?? n?.type ?? null; }
function widget(n, name) { return n?.widgets?.find((w) => w.name === name) ?? null; }
function widgetValue(n, name) { return widget(n, name)?.value; }
function inputOf(n, name) { return n?.inputs?.find((i) => i.name === name || i.widget?.name === name) ?? null; }
function isWired(n, name) { const i = inputOf(n, name); return !!i && i.link != null; }
function linkOf(g, id) { return g?.links?.[id] ?? g?.links?.get?.(id) ?? null; }

// A setting's number as the run will get it. Unwired: the box on the node. Wired: the box is never read (it keeps
// whatever it held when the wire went in); the wire is followed to a plain number node instead. A number that is
// worked out by another node (a math node) only exists while the workflow runs, so it comes back as not known.
function readNumber(n, name) {
    const inp = inputOf(n, name);
    if (!inp || inp.link == null) return {value:widgetValue(n, name), wired:false, known:!!widget(n, name)};
    const g = n.graph;
    let link = linkOf(g, inp.link);
    let src = link ? g.getNodeById?.(link.origin_id) : null;
    for (let hop = 0; src && hop < 8 && /^reroute/i.test(String(typeOf(src) || "")); hop++) {
        const up = src.inputs?.find((i) => i.link != null);
        link = up ? linkOf(g, up.link) : null;
        src = link ? g.getNodeById?.(link.origin_id) : null;
    }
    if (src && src.mode !== 4 && src.mode !== 2 && !(src.inputs ?? []).some((i) => i.link != null)) {
        const plain = (src.widgets ?? []).filter((w) => w.name !== "control_after_generate" && w.type !== "button");
        const w = plain.find((x) => x.name === "value") ?? (plain.length === 1 ? plain[0] : null);
        if (w && (typeof w.value === "number" || typeof w.value === "boolean")) return {value:w.value, wired:true, known:true};
    }
    return {value:undefined, wired:true, known:false};
}
// the number to use, and where it came from: "box", "wire", "last" (the last run's real number) or "unknown"
function chosen(read, last) {
    if (read.known) return {value:read.value, from:read.wired ? "wire" : "box"};
    if (last != null) return {value:last, from:"last"};
    return {value:undefined, from:"unknown"};
}

function groupHas(g, node) {
    const b = g._bounding || g.bounding;
    if (!b || b.length < 4 || !node?.pos) return false;
    const x = node.pos[0] + (node.size?.[0] || 0) / 2, y = node.pos[1] + (node.size?.[1] || 0) / 2;
    return x >= b[0] && x <= b[0] + b[2] && y >= b[1] && y <= b[1] + b[3];
}

// the one of `list` that shares a canvas group with `node`, else the first
function nearest(node, list) {
    if (list.length <= 1) return list[0] ?? null;
    const graph = node.graph;
    for (const g of graph?._groups || graph?.groups || []) {
        if (!groupHas(g, node)) continue;
        const hit = list.find((n) => groupHas(g, n));
        if (hit) return hit;
    }
    return list[0];
}

// H3 pixel frames (17n + 5) -> video latents (5n + 2), the same maths the context window nodes use
export function videoLatentT(frames) {
    return Math.floor((Math.trunc(frames) - 5) / 17) * 5 + 2;
}

// ComfyUI's static standard schedule: the same windows every step
export function staticWindows(total, length, overlap) {
    if (!(total > 0) || !(length > 0)) return [];
    if (total <= length) return [[0, total]];
    const delta = Math.max(1, length - overlap);
    const out = [];
    for (let start = 0; start < total; start += delta) {
        const end = start + length;
        if (end >= total) { out.push([total - length, total]); break; }
        out.push([start, end]);
    }
    return out;
}

// per-latent blend weight of one window, by ComfyUI's fuse method
function fuseWeights(method, length, overlap, first, last) {
    const w = new Array(length).fill(1);
    const m = String(method || "pyramid").toLowerCase();
    if (m.includes("pyramid") || m.includes("relative")) {
        const top = Math.ceil(length / 2);
        for (let i = 0; i < length; i++) w[i] = Math.min(i + 1, length - i, top);
    } else if (m.includes("linear")) {
        const o = Math.max(0, Math.min(overlap, length));
        for (let i = 0; i < o; i++) {
            const t = o > 1 ? i / (o - 1) : 1;
            if (!first) w[i] = Math.max(1e-6, t);
            if (!last) w[length - 1 - i] = Math.max(1e-6, t);
        }
    }
    return w;
}

export function installGeiruLayer(ctx) {
    const {app, node, root, head, toolbar, promptWidget, redoButton, hidePromptWidget} = ctx;
    injectCss();

    const stateWidget = widget(node, STATE_WIDGET);
    if (stateWidget) hidePromptWidget(stateWidget);
    function dropHiddenSockets() {
        // hidden widgets must not leave an input dot behind
        for (let i = (node.inputs?.length ?? 0) - 1; i >= 0; i--) {
            const inp = node.inputs[i];
            const name = inp?.widget?.name ?? inp?.name;
            if ((name === STATE_WIDGET || name === "prompt") && inp.link == null && inp.widget) node.removeInput(i);
        }
    }
    dropHiddenSockets();

    const blank = () => ({v:1, mode:"windows", motion:{clips:{}, view:1}, windows:{prompts:{}, view:1, source:"hybrid", manual:{context:124, overlap:39}}});
    let S = blank();
    let lastChain = null;
    let lastSig = "";
    // the real numbers wired into this node on its last run (a wire from a math node cannot be read before a run)
    let lastOwn = {};
    const OWN_LABELS = {context_length:"context length (optional)", clip_index:"clip index (optional)"};
    function labelInputs() {
        for (const i of node.inputs ?? []) if (OWN_LABELS[i.name] && i.label !== OWN_LABELS[i.name]) i.label = OWN_LABELS[i.name];
    }

    function readState() {
        let parsed = null;
        try { parsed = JSON.parse(String(stateWidget?.value || "{}")); } catch (e) { parsed = null; }
        const next = blank();
        if (parsed && typeof parsed === "object") {
            if (parsed.mode === "motion" || parsed.mode === "windows") next.mode = parsed.mode;
            if (parsed.motion?.clips && typeof parsed.motion.clips === "object") next.motion.clips = {...parsed.motion.clips};
            if (parsed.windows?.prompts && typeof parsed.windows.prompts === "object") next.windows.prompts = {...parsed.windows.prompts};
            next.motion.view = Math.max(1, parseInt(parsed.motion?.view, 10) || 1);
            next.windows.view = Math.max(1, parseInt(parsed.windows?.view, 10) || 1);
            if (parsed.windows?.source === "manual") next.windows.source = "manual";
            const mc = parseInt(parsed.windows?.manual?.context, 10), mo = parseInt(parsed.windows?.manual?.overlap, 10);
            if (mc > 0) next.windows.manual.context = mc;
            if (mo >= 0) next.windows.manual.overlap = mo;
        }
        S = next;
        // a prompt typed before this node kept any state belongs to what is being viewed
        const text = String(promptWidget.value ?? "");
        const slot = slots();
        if (text && slot[viewKey()] == null) slot[viewKey()] = text;
        else if (slot[viewKey()] != null && slot[viewKey()] !== text) showText(slot[viewKey()], false);
    }

    function inheritedFor(index) {
        const all = slots();
        for (let i = index - 1; i >= 1; i--) {
            const t = all[String(i)];
            if (typeof t === "string" && t.trim()) return t;
        }
        return "";
    }
    // on load: the chain's clip gets the most recent prompt when it has none, and the editor shows it
    function settle() {
        if (S.mode !== "motion") return;
        const chain = chainClip();
        if (chain == null) return;
        if (materialize(chain) && S.motion.view === chain) showText(S.motion.clips[String(chain)], true);
    }

    function slots() { return S.mode === "motion" ? S.motion.clips : S.windows.prompts; }
    function view() { return S.mode === "motion" ? S.motion.view : S.windows.view; }
    function viewKey() { return String(view()); }

    function writeState() {
        if (!stateWidget) return;
        stateWidget.value = JSON.stringify(S);
        ctx.dirty();
    }

    function showText(text, resetHistory = true) {
        const value = String(text ?? "");
        promptWidget.value = value;
        if (resetHistory) ctx.resetHistory(value);
        ctx.refresh();
    }

    // ---- chain (Load / Save Latent) ----
    function chainPair() {
        const nodes = graphNodes(node.graph || app.graph);
        const save = nearest(node, nodes.filter((n) => SAVES.includes(typeOf(n))));
        const load = nearest(node, nodes.filter((n) => LOADS.includes(typeOf(n))));
        return {save, load};
    }
    // where the chain is: a clip index wired into this node wins, else Save Latent's clip_index
    function chainRead() {
        if (isWired(node, "clip_index")) return chosen(readNumber(node, "clip_index"), lastOwn.clip_index);
        const {save} = chainPair();
        if (!save || (!widget(save, "clip_index") && !inputOf(save, "clip_index"))) return null;
        return chosen(readNumber(save, "clip_index"), null);
    }
    function chainClip() {
        const r = chainRead();
        if (!r || r.value == null) return null;
        return Math.max(1, Number(r.value) | 0);
    }
    function chainWired() {
        const {save, load} = chainPair();
        return isWired(save, "clip_index") || isWired(load, "clip_index");
    }
    function setChain(clip) {
        const {save, load} = chainPair();
        if (chainWired()) return false;       // the wire decides the number; typing into the box would do nothing
        const sw = widget(save, "clip_index"), lw = widget(load, "clip_index");
        if (!sw) return false;
        const target = Math.max(1, Math.min(MAX_CLIP, clip | 0));
        sw.value = target;
        sw.callback?.(target);
        if (lw) { lw.value = target - 1; lw.callback?.(target - 1); }
        save.setDirtyCanvas?.(true, true);
        load?.setDirtyCanvas?.(true, true);
        return true;
    }
    function chainNote() {
        const read = chainRead();
        if (read && read.from === "unknown" && !isWired(node, "clip_index")) {
            return "Save Latent's clip_index comes from a wire that is only worked out during the run (a math node). Wire the same number into this node's clip index (optional) input so the right clip's prompt is sent.";
        }
        return "";
    }
    function counterWarning() {
        const counters = graphNodes(node.graph || app.graph).filter((n) => typeOf(n) === COUNTER);
        if (!counters.length) return "";
        const off = counters.some((c) => {
            const v = widgetValue(c, "shot_counter");
            return v != null && v !== "follow motion context";
        });
        return off ? "Shot Counter is not on \"follow motion context\", so it will not follow when you set the chain to a clip." : "";
    }

    // the clip's own prompt, or the most recent earlier one
    function motionPromptFor(clip) {
        const clips = S.motion.clips;
        for (let i = clip; i >= 1; i--) {
            const t = clips[String(i)];
            if (typeof t === "string" && t.trim()) return t;
        }
        return "";
    }
    function materialize(clip) {
        const key = String(clip);
        const own = S.motion.clips[key];
        if (typeof own === "string" && own.trim()) return false;
        const inherited = motionPromptFor(clip - 1);
        if (!inherited) return false;
        S.motion.clips[key] = inherited;
        return true;
    }
    function clipCount() {
        const keys = Object.keys(S.motion.clips).map((k) => parseInt(k, 10)).filter((n) => n > 0);
        return Math.max(1, S.motion.view, chainClip() ?? 1, ...keys);
    }

    // ---- windows (Hybrid Windows + Reference To Video) ----
    function windowsNode() {
        const nodes = graphNodes(node.graph || app.graph);
        // "Geiru Hybrid" reads the Geiru Hybrid Windows node only; other window nodes use Manual input
        const all = nodes.filter((n) => /hybrid/i.test(String(typeOf(n) || "")) && widget(n, "context_length")
            && widget(n, "context_overlap") && n.mode !== 4 && n.mode !== 2);
        return nearest(node, all);
    }
    function lengthNode() {
        const nodes = graphNodes(node.graph || app.graph);
        // the node this prompt is wired into, when it has a length
        for (const out of node.outputs ?? []) {
            for (const id of out.links ?? []) {
                const link = (node.graph || app.graph)?.links?.[id];
                const target = link ? (node.graph || app.graph).getNodeById?.(link.target_id) : null;
                if (target && widget(target, "length")) return target;
            }
        }
        for (const t of REF2V) {
            const hit = nearest(node, nodes.filter((n) => typeOf(n) === t && n.mode !== 4 && n.mode !== 2));
            if (hit) return hit;
        }
        return null;
    }
    function windowsInfo() {
        const manual = S.windows.source === "manual";
        const wn = manual ? null : windowsNode(), ln = lengthNode();
        const box = (v) => ({value:v, from:"box"});
        const lenR = ln ? chosen(readNumber(ln, "length"), ln._geiruRun?.length) : box(0);
        // a context length wired into this node wins over the windows node and over Manual input
        const ownContext = isWired(node, "context_length");
        const ctxR = ownContext ? chosen(readNumber(node, "context_length"), lastOwn.context_length)
            : manual ? box(S.windows.manual.context) : wn ? chosen(readNumber(wn, "context_length"), null) : box(0);
        const ovR = manual ? box(S.windows.manual.overlap) : wn ? chosen(readNumber(wn, "context_overlap"), null) : box(0);
        const spR = manual || !wn ? null : readNumber(wn, "split_conds_to_windows");
        const named = [["length", lenR], ["context length", ctxR], ["overlap", ovR]];
        const length = Number(lenR.value) || 0, context = Number(ctxR.value) || 0, overlapFrames = Number(ovR.value) || 0;
        const info = {ok:false, manual, length, context, overlap:overlapFrames, windows:[],
                      method:manual ? "pyramid" : widgetValue(wn, "fuse_method"),
                      split:spR ? (spR.known ? spR.value : undefined) : undefined, splitWired:!!spR?.wired,
                      ownContext, unknown:named.filter(([, r]) => r.from === "unknown").map(([n]) => n),
                      last:named.filter(([, r]) => r.from === "last").map(([n]) => n),
                      contextUnknown:ctxR.from === "unknown", windowsNode:wn, lengthNode:ln, total:0};
        if ((!manual && !wn) || !ln || info.unknown.length || !(length > 0) || !(context > 0)) return info;
        const total = videoLatentT(length), len = videoLatentT(context);
        const ov = Math.min(videoLatentT(overlapFrames), len - 5);
        info.total = total; info.len = len; info.ov = Math.max(0, ov);
        info.windows = staticWindows(total, len, Math.max(0, ov));
        info.ok = info.windows.length > 0;
        return info;
    }
    function windowCount() { return Math.max(1, windowsInfo().windows.length); }

    // ---- media loader: reference previews for what is being viewed ----
    function loaderNode() {
        const g = node.graph || app.graph;
        const input = node.inputs?.find((i) => i.name === "references");
        const link = input?.link != null ? g?.links?.[input.link] : null;
        const src = link ? g.getNodeById?.(link.origin_id) : null;
        if (src && typeOf(src) === LOADER) return src;
        return nearest(node, graphNodes(g).filter((n) => typeOf(n) === LOADER));
    }
    function refreshReferences() {
        const loader = loaderNode();
        const records = loader?._geiruMedia?.recordsFor?.(S.mode, view()) ?? [];
        const sig = JSON.stringify(records);
        if (sig === lastSig && node._geiruPromptIdeExternalReferences) return;
        lastSig = sig;
        node._geiruPromptIdeExternalReferences = records;
        ctx.refresh();
    }

    // ---- view changes ----
    function keepCurrentText() {
        slots()[viewKey()] = String(promptWidget.value ?? "");
    }
    function setView(index) {
        const target = Math.max(1, index | 0);
        if (target === view()) return;
        keepCurrentText();
        if (S.mode === "motion") S.motion.view = target; else S.windows.view = target;
        // a clip or window with no prompt of its own starts from the one before it
        let text = slots()[String(target)];
        if (text == null) {
            text = inheritedFor(target);
            if (text) slots()[String(target)] = text;
        }
        writeState();
        showText(text);
        render();
        refreshReferences();
    }
    function setMode(mode) {
        if (mode === S.mode) return;
        keepCurrentText();
        S.mode = mode;
        if (S.mode === "windows") S.windows.view = Math.min(S.windows.view, windowCount());
        writeState();
        showText(slots()[viewKey()] ?? "");
        render();
        refreshReferences();
    }

    // ---- panel ----
    const el = ctx.element;
    const panel = el("div", "gpx-panel");
    const modeRow = el("div", "gpx-row");
    const modeSelect = el("select");
    for (const [value, label] of [["windows", "Context Windows"], ["motion", "Motion Context"]]) {
        const o = el("option", "", label); o.value = value; modeSelect.append(o);
    }
    modeSelect.title = "Context Windows: one prompt per window of one long render. Motion Context: one prompt per clip of a chain.";
    modeSelect.addEventListener("change", () => setMode(modeSelect.value));
    const status = el("span", "gpx-status");
    const setHost = el("span", "gpx-row");
    setHost.style.marginLeft = "auto";
    modeRow.append(modeSelect, status, setHost);
    const body = el("div", "gpx-panel");
    const warn = el("div", "gpx-warn");
    panel.append(modeRow, body, warn);
    head.after(panel);

    let strip = null, nav = null;
    function fitNav() {
        // the clip row ends in line with the redo button under it
        if (!nav || !redoButton || !nav.isConnected) return;
        const right = redoButton.offsetLeft + redoButton.offsetWidth;
        const width = right - nav.offsetLeft;
        if (width > 120) { nav.style.width = `${width}px`; nav.style.flex = "0 0 auto"; }
    }

    function removeClip(i) {
        keepCurrentText();
        delete S.motion.clips[String(i)];
        loaderNode()?._geiruMedia?.removeSet?.("motion", i);
        if (S.motion.view >= i) S.motion.view = i - 1;
        writeState();
        const own = S.motion.clips[String(S.motion.view)];
        showText(own ?? inheritedFor(S.motion.view));
        render();
        refreshReferences();
    }

    function renderMotion() {
        const chain = chainClip();
        const v = S.motion.view, count = clipCount();
        body.replaceChildren();
        const row = el("div", "gpx-row");
        nav = el("div", "gpx-nav");
        const prev = ctx.button("◀", "Look at the clip before", () => setView(Math.max(1, v - 1)));
        const next = ctx.button("▶", "Look at the next clip", () => setView(Math.min(count, v + 1)));
        prev.disabled = v <= 1; next.disabled = v >= count;
        const keep = strip?.scrollLeft ?? null;
        strip = el("div", "gpx-strip");
        let viewChip = null;
        for (let i = 1; i <= count; i++) {
            const chip = el("div", "gpx-chip", String(i));
            if (i === chain) chip.classList.add("chain");
            if (i === v) { chip.classList.add("view"); viewChip = chip; }
            const has = typeof S.motion.clips[String(i)] === "string" && S.motion.clips[String(i)].trim();
            chip.title = `Clip ${i}${i === chain ? " (the chain is here)" : ""}${has ? "" : " (uses the prompt of the clip before it)"}`;
            chip.addEventListener("click", () => setView(i));
            // only the last clip, and only when the chain hasn't made it yet, can be removed
            if (i === count && i > 1 && (chain == null || i > chain)) {
                const x = el("span", "gpx-x", "✕");
                x.title = `Remove clip ${i} (its prompt and media links)`;
                x.addEventListener("click", (e) => { e.stopPropagation(); removeClip(i); });
                chip.append(x);
            }
            strip.append(chip);
        }
        const add = el("div", "gpx-chip add", "+");
        add.title = "Add the next clip, starting from a copy of the last clip's prompt, so you can edit it before pressing Approve.";
        add.addEventListener("click", () => {
            const n = count + 1;
            keepCurrentText();
            const copy = motionPromptFor(count);
            S.motion.clips[String(n)] = copy;
            S.motion.view = n;
            writeState();
            showText(copy);
            render();
            refreshReferences();
        });
        strip.append(add);
        nav.append(prev, strip, next);
        const set = ctx.button(`⤺ Set chain to clip ${v}`, "Sets Save Latent to this clip and Load Latent to the one before it, so the next run makes this clip again. Looking through clips never moves the chain; only this button does.", () => {
            if (!setChain(v)) return;
            lastChain = v;
            render();
        });
        set.disabled = chain == null || chain === v;
        if (chainWired()) {
            set.disabled = true;
            set.title = "clip_index is wired on Save or Load Latent, so it is set on the node the wire comes from, not here.";
        }
        row.append(nav);
        body.append(row);
        setHost.replaceChildren(set);
        status.innerHTML = "";
        const read = chainRead();
        if (chain == null) {
            status.textContent = "viewing clip " + v + (read ? " · clip index is wired, known after the first run" : " · no Save Latent found in this workflow");
        } else {
            status.append("viewing ", Object.assign(document.createElement("b"), {textContent:`clip ${v}`}),
                " · chain on ", Object.assign(document.createElement("b"), {textContent:`clip ${chain}`}),
                ` (Load ${chain - 1} / Save ${chain})`, read?.from === "last" ? " · from last run" : "");
        }
        warn.textContent = [counterWarning(), chainNote()].filter(Boolean).join(" ");
        requestAnimationFrame(() => {
            fitNav();
            if (keep != null) strip.scrollLeft = keep;
            if (viewChip) {
                const left = viewChip.offsetLeft - strip.offsetLeft, rightEdge = left + viewChip.offsetWidth;
                if (left < strip.scrollLeft || rightEdge > strip.scrollLeft + strip.clientWidth) {
                    strip.scrollLeft = left - strip.clientWidth / 2 + viewChip.offsetWidth / 2;
                }
            }
        });
    }

    function renderWindows() {
        const info = windowsInfo();
        body.replaceChildren();
        setHost.replaceChildren();
        nav = null; strip = null;
        warn.replaceChildren();

        // where the window settings come from
        const srcRow = el("div", "gpx-row");
        const srcSelect = el("select");
        for (const [value, label] of [["hybrid", "Geiru Hybrid"], ["manual", "Manual input"]]) {
            const o = el("option", "", label); o.value = value; srcSelect.append(o);
        }
        srcSelect.value = S.windows.source;
        srcSelect.title = "Geiru Hybrid: reads context length and overlap from the Geiru Hybrid Windows node. Manual input: type them here, for any other context windows node.";
        srcSelect.addEventListener("change", () => {
            if (srcSelect.value === "manual" && S.windows.source !== "manual") {
                // start from what the Hybrid node says, when there is one
                const wn = windowsNode();
                const c = Number(widgetValue(wn, "context_length")), o = Number(widgetValue(wn, "context_overlap"));
                if (c > 0) S.windows.manual.context = c;
                if (wn && o >= 0) S.windows.manual.overlap = o;
            }
            S.windows.source = srcSelect.value;
            writeState();
            render();
        });
        srcRow.append(el("span", "gpx-status", "window settings from"), srcSelect);
        if (info.manual) {
            const box = (label, key, min, tip) => {
                const wrap = el("label", "gpx-num");
                const input = el("input");
                input.type = "number"; input.min = String(min); input.step = "17"; input.value = String(S.windows.manual[key]);
                input.title = tip;
                const commit = () => {
                    const v = Math.max(min, parseInt(input.value, 10) || min);
                    if (v === S.windows.manual[key]) { input.value = String(v); return; }
                    S.windows.manual[key] = v;
                    writeState();
                    render();
                };
                input.addEventListener("change", commit);
                input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); input.blur(); } });
                wrap.append(label, input);
                return wrap;
            };
            srcRow.append(box("context length", "context", 5, "Frames in one window. Use the context_length of your windows node."),
                box("overlap", "overlap", 0, "Frames two windows share. Use the context_overlap of your windows node."));
        }
        body.append(srcRow);

        if (!info.ok) {
            status.textContent = "";
            const missing = [];
            if (!info.manual && !info.windowsNode) missing.push("a Geiru Hybrid Windows node (or pick Manual input for another windows node)");
            if (!info.lengthNode) missing.push("a Reference To Video node");
            let text = missing.length
                ? `Add ${missing.join(" and ")} to this workflow to see the windows. Until then this is one prompt.`
                : "Waiting for the window settings.";
            if (!missing.length && info.unknown.length) {
                text = `${info.unknown.join(" and ")}: wired, known after the first run (the number comes from a node that works it out during the run).`;
                if (info.contextUnknown && !info.ownContext) text += " Wire the same context length into this node's context length (optional) input, or pick Manual input.";
                else if (info.unknown.includes("overlap")) text += " For a wired overlap, pick Manual input and type it in.";
            }
            body.append(el("div", "gpx-status", text));
            return;
        }
        const n = info.windows.length;
        if (S.windows.view > n) {
            keepCurrentText();
            S.windows.view = n;
            writeState();
            showText(S.windows.prompts[String(n)] ?? "");
        }
        const v = S.windows.view;
        const fps = 24, secs = (f) => (f / fps).toFixed(1);
        const math = el("div", "gpx-math");
        const item = (label, value, extra = "") => {
            const s = el("span"); s.append(`${label} `, Object.assign(document.createElement("b"), {textContent:value}), extra); return s;
        };
        math.append(item("length", `${info.length} f`, ` (${secs(info.length)} s)`), item("context", `${info.context} f`),
            item("overlap", `${info.overlap} f`), item("windows", String(n)));
        body.append(math);
        if (info.last.length) body.append(el("div", "gpx-status", `${info.last.join(" and ")} from last run (wired through a node that works it out during the run)`));

        // window bars and the blend lane, in the style of Kijai's Context Windows Visualizer
        const W = Math.max(320, (panel.clientWidth || 700) - 2), pad = 10, barH = 22, rows = n > 1 ? 2 : 1, laneTop = 14 + rows * (barH + 6) + 14, laneH = 34;
        const H = laneTop + laneH + 20;
        const X = (lat) => pad + (lat / info.total) * (W - 2 * pad);
        const frameOf = (lat) => Math.round((lat / info.total) * info.length);
        const NS = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(NS, "svg");
        svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
        svg.setAttribute("width", W);
        svg.setAttribute("height", H);
        svg.style.height = `${H}px`;
        const make = (tag, attrs, text) => {
            const e = document.createElementNS(NS, tag);
            for (const [k, val] of Object.entries(attrs)) e.setAttribute(k, val);
            if (text != null) e.textContent = text;
            return e;
        };
        // overlaps, striped
        const defs = make("defs", {});
        const pat = make("pattern", {id:`gpx-stripe-${node.id}`, width:8, height:8, patternUnits:"userSpaceOnUse", patternTransform:"rotate(45)"});
        pat.append(make("rect", {x:0, y:0, width:4, height:8, fill:"#d4537e", "fill-opacity":0.3}));
        defs.append(pat); svg.append(defs);
        for (let i = 1; i < n; i++) {
            const a = info.windows[i][0], b = info.windows[i - 1][1];
            if (b > a) svg.append(make("rect", {x:X(a), y:6, width:X(b) - X(a), height:laneTop - 12, fill:`url(#gpx-stripe-${node.id})`}));
        }
        info.windows.forEach(([a, b], i) => {
            const y = 10 + (i % rows) * (barH + 6), cur = i + 1 === v;
            const has = typeof S.windows.prompts[String(i + 1)] === "string" && S.windows.prompts[String(i + 1)].trim();
            const g = make("g", {class:"bar"});
            g.append(make("rect", {x:X(a), y, width:Math.max(4, X(b) - X(a)), height:barH, rx:4,
                fill:i % 2 ? "#b0456a" : "#993556", "fill-opacity":has || cur ? 1 : (isLight() ? 0.8 : 0.55),
                stroke:cur ? ink() : "none", "stroke-width":cur ? 3 : 0}));
            g.append(make("text", {x:X(a) + 8, y:y + 16, fill:"#fff", "font-size":13, "font-family":"system-ui,sans-serif"}, `W${i + 1}`));
            g.append(make("title", {}, `Window ${i + 1}: frames ${frameOf(a)}–${Math.max(frameOf(a), frameOf(b) - 1)}${has ? "" : " (no prompt yet: uses the window before it)"}`));
            g.addEventListener("click", () => setView(i + 1));
            svg.append(g);
        });
        // blend lane: each window's share of every frame
        const weights = info.windows.map(([a, b], i) => fuseWeights(info.method, b - a, info.ov, i === 0, i === n - 1));
        const sum = new Array(info.total).fill(0);
        info.windows.forEach(([a], i) => weights[i].forEach((w, k) => { sum[a + k] += w; }));
        svg.append(make("text", {x:pad, y:laneTop - 4, fill:"#888", "font-size":11, "font-family":"system-ui,sans-serif"}, "blend weight"));
        svg.append(make("line", {x1:pad, x2:W - pad, y1:laneTop + laneH, y2:laneTop + laneH, stroke:isLight() ? "#d9b7c5" : "#3a2530"}));
        info.windows.forEach(([a, b], i) => {
            const cur = i + 1 === v;
            const pts = [];
            for (let k = 0; k < b - a; k++) {
                const share = sum[a + k] > 0 ? weights[i][k] / sum[a + k] : 0;
                pts.push(`${X(a + k + 0.5).toFixed(1)},${(laneTop + laneH - share * laneH).toFixed(1)}`);
            }
            if (cur) {
                svg.append(make("polygon", {points:`${X(a + 0.5).toFixed(1)},${laneTop + laneH} ${pts.join(" ")} ${X(b - 0.5).toFixed(1)},${laneTop + laneH}`,
                    fill:ink(), "fill-opacity":0.12}));
            }
            svg.append(make("polyline", {points:pts.join(" "), fill:"none", stroke:cur ? ink() : (i % 2 ? "#e07aa3" : "#c2407a"),
                "stroke-width":cur ? 2.4 : 1.6}));
        });
        const total = info.length / fps;
        for (let k = 0; k <= 4; k++) {
            const t = (total * k) / 4;
            svg.append(make("text", {x:pad + ((W - 2 * pad) * k) / 4, y:H - 5, fill:"#888", "font-size":11,
                "text-anchor":k === 0 ? "start" : k === 4 ? "end" : "middle", "font-family":"system-ui,sans-serif"},
                `${t.toFixed(k === 0 ? 0 : 1)} s`));
        }
        const vis = el("div", "gpx-vis");
        vis.append(svg);
        body.append(vis);
        const [a, b] = info.windows[v - 1];
        body.append(el("div", "gpx-status",
            `Click a bar to edit its prompt · W${v} · about frames ${frameOf(a)}–${Math.max(frameOf(a), frameOf(b) - 1)} · ${secs(frameOf(a))}–${secs(frameOf(b))} s`));
        status.textContent = `window ${v} of ${n}`;
        if (n > 1 && info.manual) {
            const hint = el("span", "gpx-status", "Manual input: turn on split_conds_to_windows on your windows node, or every window gets every prompt.");
            warn.append(hint);
        }
        if (n > 1 && info.split === false && !info.splitWired) {
            warn.append("split_conds_to_windows is off on the windows node, so every window would get every prompt.");
            const fix = ctx.button("Turn it on", "Turns on split_conds_to_windows on the windows node", () => {
                const w = widget(info.windowsNode, "split_conds_to_windows");
                if (w) { w.value = true; w.callback?.(true); info.windowsNode.setDirtyCanvas?.(true, true); }
                render();
            });
            warn.append(fix);
        }
    }

    let renderSig = "";
    function signature() {
        if (S.mode === "motion") {
            return JSON.stringify(["m", isLight(), S.motion.view, chainClip(), chainRead()?.from, chainWired(), chainNote(), clipCount(), counterWarning(),
                Object.keys(S.motion.clips).filter((k) => String(S.motion.clips[k] ?? "").trim()).join(",")]);
        }
        const i = windowsInfo();
        return JSON.stringify(["w", isLight(), panel.clientWidth, S.windows.source, S.windows.manual.context, S.windows.manual.overlap, S.windows.view, i.length, i.context, i.overlap, i.method, i.split, i.ok, i.unknown.join(), i.last.join(), i.splitWired,
            Object.keys(S.windows.prompts).filter((k) => String(S.windows.prompts[k] ?? "").trim()).join(",")]);
    }
    function render() {
        modeSelect.value = S.mode;
        if (S.mode === "motion") renderMotion(); else renderWindows();
        renderSig = signature();
    }

    // ---- keeping things in step ----
    const priorCallback = promptWidget.callback;
    promptWidget.callback = function (value) {
        const r = priorCallback?.apply(this, arguments);
        slots()[viewKey()] = String(promptWidget.value ?? "");
        if (stateWidget) stateWidget.value = JSON.stringify(S);
        return r;
    };

    const executed = node.onExecuted;
    node.onExecuted = function (message) {
        const r = executed?.apply(this, arguments);
        const real = message?.geiru_run?.[0];
        if (real && typeof real === "object") lastOwn = real;
        return r;
    };

    function tick() {
        if (!node.graph) return;
        dropHiddenSockets();
        labelInputs();
        root.classList.toggle("gpide-vue", !!root.closest("[data-node-id]"));   // inside a Nodes 2.0 node
        themeNode(node, "#000000", "#6e2347", false);   // light theme: same as the Geiru Context Suite nodes
        if (S.mode === "motion") {
            const chain = chainClip();
            if (chain != null && chain !== lastChain) {
                // the chain moved (Approve, Chain, Reset): a clip with no prompt copies the most recent one,
                // and the view goes along when it was sitting on the chain's clip
                const follow = lastChain == null || S.motion.view === lastChain;
                keepCurrentText();
                const copied = materialize(chain);
                lastChain = chain;
                if (follow && S.motion.view !== chain) {
                    S.motion.view = chain;
                    writeState();
                    showText(S.motion.clips[String(chain)] ?? "");
                } else if (copied) {
                    writeState();
                    if (S.motion.view === chain) showText(S.motion.clips[String(chain)]);
                }
            }
        }
        if (signature() !== renderSig) render();
        refreshReferences();
    }

    if (stateWidget) {
        // read at queue time: the freshest prompts plus where the chain and the windows are right now
        stateWidget.serializeValue = () => {
            keepCurrentText();
            const run = {};
            if (S.mode === "motion") {
                const chain = chainClip() ?? S.motion.view;
                materialize(chain);
                run.chain = chain;
            } else {
                const info = windowsInfo();
                run.count = Math.max(1, info.windows.length);
                run.length = info.length; run.context = info.context; run.overlap = info.overlap;
                run.windows = info.windows;
                run.total = info.total;
            }
            stateWidget.value = JSON.stringify(S);
            return JSON.stringify({...S, run});
        };
    }

    const configured = node.onConfigure;
    node.onConfigure = function () {
        const r = configured?.apply(this, arguments);
        setTimeout(() => { readState(); settle(); lastChain = chainClip(); writeState(); render(); refreshReferences(); restoreTrayHeight(); fitNode(); }, 0);
        return r;
    };
    const removed = node.onRemoved;
    node.onRemoved = function () {
        window.clearInterval(timer);
        observer?.disconnect();
        return removed?.apply(this, arguments);
    };
    // the node grows when its panels need more room than it has (References opened, more windows, a taller tray)
    let fitting = false;
    function fitNode() {
        if (fitting) return;
        fitting = true;
        requestAnimationFrame(() => {
            fitting = false;
            if (!node.graph || !root.isConnected) return;
            const extra = root.scrollHeight - root.clientHeight;
            if (extra > 1 && node.size) {
                node.setSize([node.size[0], node.size[1] + extra]);
                node.setDirtyCanvas?.(true, true);
            }
        });
    }
    const tray = root.querySelector(".gpide-ref-tray");
    const TRAY_HEIGHT = "geiruPromptReferencesHeight";
    function restoreTrayHeight() {
        const saved = Number(node.properties?.[TRAY_HEIGHT]);
        if (tray && saved > 0) tray.style.height = `${saved}px`;
    }
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(() => {
        fitNav();
        // remember a height the user dragged the References panel to
        if (tray && tray.style.height && tray.classList.contains("gpide-open")) {
            const h = Math.round(parseFloat(tray.style.height));
            if (h > 0 && node.properties && node.properties[TRAY_HEIGHT] !== h) node.properties[TRAY_HEIGHT] = h;
        }
        fitNode();
    }) : null;
    observer?.observe(root);
    observer?.observe(panel);
    if (tray) observer?.observe(tray);
    const structure = root.querySelector(".gpide-structure");
    if (structure) observer?.observe(structure);
    restoreTrayHeight();

    // what the Media Loader and Geiru Reference To Video read
    node._geiruPrompt = {
        mode:() => S.mode,
        view:() => view(),
        chain:() => chainClip(),
        windowCount:() => windowCount(),
        clipCount:() => clipCount(),
        state:() => S,
    };

    labelInputs();
    readState();
    settle();
    lastChain = chainClip();
    writeState();
    render();
    refreshReferences();
    const timer = window.setInterval(tick, 500);
}
