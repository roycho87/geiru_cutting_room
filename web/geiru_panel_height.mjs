// The height a panel needs, kept instead of measured on every redraw of the canvas. It is measured again only when a
// part of the panel changes size, is shown or hidden, or is added or removed.
const kept = new WeakMap();                          // panel -> its height

/** Wraps a panel's measuring function: it still measures when asked, and what it finds is kept. */
export const keeps = (measure) => (root) => {
  const h = measure(root);
  if (h != null) kept.set(root, h);                  // null: the page is still laying it out, or it is off screen
  return h;
};
/** The kept height. Until there is one, it measures. */
export const keptHeight = (root, measure) => kept.get(root) ?? measure(root);

/** Measure again when a part of the panel changes. `boxes`: the elements whose children make up the height.
 *  `changed` (optional): called when the height is a new one. */
export function followHeight(node, root, boxes, measure, changed) {
  const sizes = new ResizeObserver(() => {
    const was = kept.get(root), h = measure(root);
    if (h == null || h === was) return;
    node.setDirtyCanvas?.(true, true); changed?.();
  });
  const all = () => { for (const b of boxes) for (const k of b.children) sizes.observe(k); };
  const parts = new MutationObserver(() => { all(); measure(root); });
  for (const b of boxes) parts.observe(b, { childList: true });
  sizes.observe(root);
  all();
}
