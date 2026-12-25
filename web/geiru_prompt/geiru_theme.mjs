// Geiru: follow ComfyUI's light or dark theme.
// Dark theme: the Geiru look, black panels with pink accents. Light theme: light panels with dark text, and pink only
// on the title bar and the small accents. Nothing to set: it is read from the theme ComfyUI is showing.

import {themeStamp} from "../geiru_signals.mjs?v=g1";

export const LIGHT_BODY = "#f6f1f3";
const CLASS = "geiru-light";
let probe = null;
let lastRaw = null;
let light = false;

function luminance(css) {
    if (!css) return null;
    try {
        probe ||= document.createElement("canvas").getContext("2d");
        probe.fillStyle = "#000"; probe.fillStyle = css;
        const v = probe.fillStyle;
        let r, g, b;
        if (v.startsWith("#")) { r = parseInt(v.slice(1, 3), 16); g = parseInt(v.slice(3, 5), 16); b = parseInt(v.slice(5, 7), 16); }
        else { const m = v.match(/[\d.]+/g); if (!m) return null; [r, g, b] = m.map(Number); }
        return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    } catch { return null; }
}

let readAt = -1;
/** True when ComfyUI is showing a light theme (its own background colour is light). */
export function isLight() {
    // worked out once per theme: reading the page's colours makes the browser redo its styles
    if (readAt === themeStamp() && lastRaw !== null) return light;
    readAt = themeStamp();
    // ComfyUI's light themes lighten every node (LiteGraph.nodeLightness above 0): the surest sign of a light theme
    const lift = Number(globalThis.LiteGraph?.nodeLightness);
    if (Number.isFinite(lift)) {
        const now = lift > 0;
        if (now !== light || lastRaw === null) { light = now; lastRaw = "litegraph"; document.documentElement.classList.toggle(CLASS, light); }
        return light;
    }
    try {
        const cs = getComputedStyle(document.documentElement);
        const raw = ["--bg-color", "--comfy-menu-bg", "--comfy-input-bg"].map((n) => cs.getPropertyValue(n).trim()).join("|");
        if (raw !== lastRaw) {
            lastRaw = raw;
            const lums = raw.split("|").map(luminance).filter((x) => x != null);
            // no theme colours to read: go by the class ComfyUI puts on the page for dark themes
            light = lums.length ? lums[0] > 0.6 : false;
            document.documentElement.classList.toggle(CLASS, light);
        }
    } catch { /* keep the last answer */ }
    return light;
}

// ComfyUI's light theme makes every node colour lighter before drawing it (canvas and Nodes 2.0 alike: it adds
// LiteGraph.nodeLightness, 0.5 = 50 points, to the colour's lightness). Our pink title went to white that way.
// So on a light theme we hand it a colour that much darker, and it lands back on the colour we want.
function nodeLightness() {
    const v = Number(globalThis.LiteGraph?.nodeLightness);
    if (Number.isFinite(v)) return v;
    return isLight() ? 0.5 : 0;   // no LiteGraph to ask: ComfyUI's light theme uses 0.5
}
function hexToHsl(hex) {
    const n = parseInt(hex.slice(1), 16), r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
    let h = 0, s = 0;
    if (d) {
        s = d / (1 - Math.abs(2 * l - 1));
        h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
        h = (h * 60 + 360) % 360;
    }
    return [Math.round(h), +(s * 100).toFixed(1), +(l * 100).toFixed(1)];
}
/** The colour to give a node so that, once the theme has lightened it, it is drawn as `hex`. */
export function compensate(hex) {
    const lift = nodeLightness() * 100;
    if (!lift) return hex;
    const [h, s, l] = hexToHsl(hex);
    return `hsl(${h}, ${s}%, ${Math.max(0, +(l - lift).toFixed(1))}%)`;
}

const TITLE = "#c2407a";
const ours = new WeakMap();      // node -> the colours we last gave it, so a colour the user picked is left alone

/**
 * Title bar pink in every theme. Body: `darkBody` on a dark theme; on a light one `lightBody` (drawn as that,
 * after the theme lightens it), or the theme's own lightening of `darkBody` when lightBody is null.
 */
export function themeNode(node, darkBody, lightBody = LIGHT_BODY, keepTitlePink = true) {
    const light = isLight();
    // a title we darkened earlier (also one saved that way in a workflow) counts as ours
    const was = ours.get(node) || {color:[TITLE, compensate(TITLE), "hsl(333, 51.6%, 0.6%)"], bg:[darkBody, "hsl(336, 21.7%, 45.5%)"]};
    // keepTitlePink false: hand ComfyUI the plain pink and let its theme do what it does to every Geiru node
    const color = keepTitlePink ? compensate(TITLE) : TITLE;
    // keepTitlePink false: like every Geiru Context Suite node, the theme shows it white title, pink body
    const bg = light && lightBody ? (keepTitlePink ? compensate(lightBody) : lightBody) : darkBody;
    let changed = false;
    if (was.color.includes(node.color) && node.color !== color) { node.color = color; changed = true; }
    if (was.bg.includes(node.bgcolor) && node.bgcolor !== bg) { node.bgcolor = bg; changed = true; }
    ours.set(node, {color:[TITLE, color], bg:[darkBody, bg]});
    if (changed) node.setDirtyCanvas?.(true, true);
    return light;
}

/** The colour for lines and text that sit on the panel: white on dark, near-black on light. */
export function ink() { return isLight() ? "#1f1a1c" : "#fff"; }
