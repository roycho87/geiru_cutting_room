// Signals between the Geiru nodes. A panel checks once when its node is placed or a workflow is loaded; after that it
// only looks again when something sends a signal: a setting, wire or bypass switch changed on a node it reads, a node was
// added or removed, the workflow changed, a run moved on, or the theme changed. Nothing runs while nothing happens.
import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const subs = new Set();
let queued = false;

function run() {
  if (!queued) return;
  queued = false;
  for (const s of [...subs]) {
    const wait = s.gap - (performance.now() - s.last);
    if (wait > 0) { if (!s.timer) s.timer = setTimeout(() => { s.timer = 0; call(s); }, wait); }
    else call(s);
  }
}
function call(s) {
  if (!subs.has(s)) return;
  s.last = performance.now();
  try { s.fn(); } catch (e) { console.error("[Geiru] a panel could not refresh:", e); }
}

/** Something changed: every listening panel looks once, together, in the next frame. */
export function signal() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(run);
  setTimeout(run, 150);                 // a hidden browser tab draws no frames
}
/** A node was placed or a workflow loaded: look now, and twice more once the other nodes have built their panels. */
function settle() { signal(); setTimeout(signal, 300); setTimeout(signal, 1200); }

/** Call fn on every signal (at most once per `gap` ms), starting with a check now. Returns the function that stops it. */
export function onSignal(fn, gap = 0) {
  const s = { fn, gap, last: -Infinity, timer: 0 };
  subs.add(s);
  settle();
  return () => { subs.delete(s); clearTimeout(s.timer); };
}

// ---- watching the nodes a panel reads ----
const seen = new WeakSet();
/** Send a signal whenever obj[key] is given a new value, by the user or by code. What it holds is left alone. */
function hookValue(obj, key) {
  let own = true, d = Object.getOwnPropertyDescriptor(obj, key);
  for (let p = Object.getPrototypeOf(obj); !d && p; p = Object.getPrototypeOf(p)) { own = false; d = Object.getOwnPropertyDescriptor(p, key); }
  if (!d || (own && !d.configurable) || (!("value" in d) && !d.set)) return;
  let held = d.value;
  const get = d.get ? function () { return d.get.call(this); } : "value" in d ? () => held : undefined;
  Object.defineProperty(obj, key, {
    configurable: true, enumerable: own && d.enumerable, get,
    set(v) {
      const before = get?.call(this);
      if (d.set) d.set.call(this, v); else held = v;
      if (!Object.is(before, v)) signal();
    },
  });
}
function hookCall(obj, key) {
  const before = obj[key];
  obj[key] = function () { const r = before?.apply(this, arguments); signal(); return r; };
}
/** Listen to a node: its settings, its bypass / mute, its wires, and it being deleted. Safe to call again and again. */
export function watch(node) {
  if (!node) return node;
  try {
    if (!seen.has(node)) {
      seen.add(node);
      hookValue(node, "mode");
      hookCall(node, "onConnectionsChange");
      hookCall(node, "onRemoved");
    }
    for (const w of node.widgets ?? []) {
      if (seen.has(w)) continue;
      seen.add(w);
      hookValue(w, "value");
      hookCall(w, "callback");          // Nodes 2.0 can store a new value without going through the widget
    }
  } catch (e) { console.warn("[Geiru] can't listen to a node:", e); }
  return node;
}

// ---- the theme ----
let stamp = 0, dark = null, look = "";
/** Goes up by one each time ComfyUI's theme changes. */
export const themeStamp = () => stamp;
function checkTheme() {
  const cs = getComputedStyle(document.documentElement);
  const now = [globalThis.LiteGraph?.nodeLightness, ...["--bg-color", "--comfy-menu-bg", "--comfy-input-bg"].map((n) => cs.getPropertyValue(n).trim())].join("|");
  if (now !== look) { look = now; stamp++; signal(); }
}
let themeTimer = 0;
function themeMoved() {
  if (themeTimer) return;
  themeTimer = setTimeout(() => { themeTimer = 0; checkTheme(); setTimeout(checkTheme, 400); }, 30);
}
new MutationObserver(themeMoved).observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class"] });
new MutationObserver(() => {
  const d = document.body.classList.contains("dark-theme");
  if (d !== dark) { dark = d; themeMoved(); }
}).observe(document.body, { attributes: true, attributeFilter: ["class"] });

themeMoved();

// ---- ComfyUI's own events ----
for (const name of ["graphChanged", "execution_start", "executed", "execution_success", "execution_error", "execution_interrupted"]) {
  api.addEventListener(name, signal);
}
window.addEventListener("focus", signal);
document.addEventListener("litegraph:set-graph", settle);           // a subgraph was opened or closed
// Geiru Chain's buttons can delete saved clips, which the Shot Counter counts
document.addEventListener("click", (e) => { if (e.target?.closest?.(".clownchain-chain")) { setTimeout(signal, 500); setTimeout(signal, 2000); } }, true);
app.registerExtension({
  name: "geiru.signals",
  nodeCreated() { settle(); },
  afterConfigureGraph() { settle(); themeMoved(); },
});
