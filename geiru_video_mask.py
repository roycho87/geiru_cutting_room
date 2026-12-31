"""Geiru Video Splitter: the mask engine.

Most of this file is Adudeguyman's object_mask.py from his Fantastic H3 Prompt Builder (MIT License): the SAM 3.1 run
through core ComfyUI's SAM 3 nodes, the packed mask files with their preview sprite, and the layer stack (Auto Mask,
keyed ellipses, rectangles and polygons, brush strokes) drawn into one mask by compose_layers(). His shape keyframing
follows BISAM20's Animated Mask Editor (MIT License, Copyright (c) 2026 Bishoy Samaan).

Geiru changes:
- Auto Mask runs clip by clip (each clip with its overlap frames); where two clips overlap, both masks are laid on
  top of each other. A clip with no dots of its own starts from the clip before it.
- max objects and object index work like core's SAM3 nodes (0 = no limit; empty index = all objects).
- A black-and-white mask video can be a layer (Upload alpha mask).
- Fill holes on the combined mask.
- Masks are kept the way the editor shows the picture when it is turned (rotate), so dots and shapes line up.
"""

import contextlib
import inspect
import json
import threading
import math
import os
import uuid

import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image, ImageDraw

import folder_paths
import comfy.model_management as mm

from . import geiru_media_io as media_io

WHO = "Geiru Video Splitter"
SUBFOLDER = "geiru_video/masks"
DECODE_CAP = 1008          # SAM 3 works at 1008 px; decoding larger only costs memory
SPRITE_W = 192             # the overlay the editor draws: one small tile per frame (small on purpose: the browser
                           # holds the whole picture in memory, 4 bytes a pixel)
SPRITE_MAX = 300           # longer masks keep every Nth frame
NODE_ID = "GeiruVideoObjectMask"


@contextlib.contextmanager
def _back_at_once():
    """While SAM follows things by name: something found again shows from its first frame. ComfyUI's tracker counts how
    often each object is found, down to -4 while it is gone, and hides it until the count is back above 0. So after a
    hard cut (or when someone walks back in) its first 4 frames got no mask. The count is lifted to 1 here as soon as
    the object is matched. Only for the run inside this block; with another version of the tracker nothing is changed."""
    try:
        from comfy.ldm.sam3 import tracker
        owner = next(c for c in vars(tracker).values() if isinstance(c, type) and "_match_and_add_detections" in vars(c))
        real = vars(owner)["_match_and_add_detections"]
        if "keep_alive" not in inspect.signature(real).parameters:
            raise LookupError
    except Exception:
        yield
        return
    where = inspect.signature(real)

    def match(*args, **kw):
        alive = where.bind(*args, **kw).arguments.get("keep_alive")
        before = dict(alive) if alive is not None else {}
        out = real(*args, **kw)
        if alive is not None:
            for i, n in alive.items():
                if n <= 0 and n > before.get(i, 0):           # matched on this frame
                    alive[i] = 1
        return out

    with _track_lock:
        owner._match_and_add_detections = match
        try:
            yield
        finally:
            owner._match_and_add_detections = real


def _track(sam3, model, frames, object_indices="", **kw):
    with _back_at_once() if kw.get("conditioning") is not None else contextlib.nullcontext():
        track = sam3.SAM3_VideoTrack.execute(images=frames, model=model, **kw).result[0]
    return sam3.SAM3_TrackToMask.execute(track_data=track, object_indices=object_indices or "").result[0]


_track_lock = threading.Lock()


SHAPES = ("ellipse", "rect", "poly")
MOTIONS = ("smooth", "linear", "ease")

def _stem(annotated):
    name = os.path.basename(str(annotated).split(" [")[0])
    stem = "".join(c if c.isalnum() or c in "-_" else "_" for c in os.path.splitext(name)[0])
    return stem[:60] or "clip"


def _pixels(spec, width, height):
    """Normalised {"x", "y"} points -> [(x, y)] pixel positions."""
    return [(round(float(p["x"]) * (width - 1)), round(float(p["y"]) * (height - 1)))
            for p in spec or [] if isinstance(p, dict) and "x" in p and "y" in p]


def _points(pixels):
    """Pixel positions -> core's point-prompt JSON."""
    return json.dumps([{"x": x, "y": y} for x, y in pixels]) if pixels else None


def _clicked(found, pos, neg):
    """The text detections the clicks pick out: those under a green dot and
    under no red one, joined. None when the clicks miss every detection."""
    hits = [m for m in found if any(m[y, x] > 0 for x, y in pos) and not any(m[y, x] > 0 for x, y in neg)]
    return (torch.stack(hits).amax(dim=0) > 0).float()[None] if hits else None


def _save_sprite(masks, folder, stem, sub=SUBFOLDER):
    """The mask as one small PNG of tiles, one per frame, white with the mask
    as alpha. The editor and the loader card draw the tile for the frame on
    screen, so the overlay follows scrubbing exactly. Returns its layout."""
    n, h, w = masks.shape
    tw, th = SPRITE_W, max(1, round(h * SPRITE_W / w))
    step = -(-n // SPRITE_MAX)
    picks = masks[::step]
    cols = max(1, int(np.ceil(np.sqrt(picks.shape[0]))))
    rows = -(-picks.shape[0] // cols)
    # "area" keeps a thin edge visible at thumbnail size instead of dropping it
    small = torch.cat([F.interpolate(picks[i:i + 32, None].float(), size=(th, tw), mode="area")[:, 0] > 0.2
                       for i in range(0, picks.shape[0], 32)]).to(torch.uint8) * 255
    alpha = np.zeros((rows * th, cols * tw), dtype=np.uint8)
    for i in range(small.shape[0]):
        r, c = divmod(i, cols)
        alpha[r * th:(r + 1) * th, c * tw:(c + 1) * tw] = small[i].numpy()
    name = f"{stem}.png"
    Image.fromarray(np.stack([np.full_like(alpha, 255), alpha], axis=-1), "LA").save(
        os.path.join(folder, name), optimize=True)
    return {"file": f"{sub}/{name} [input]", "tw": tw, "th": th, "cols": cols,
            "count": int(small.shape[0]), "step": int(step)}


def _keyframes(spec, first, n, w, h):
    """[(frame, positive, negative)] from the panel's points, sorted, one per
    frame. Takes {"frames": [{time, positive, negative}, ...]} or the older
    single {time, positive, negative}. A frame needs a green dot to seed."""
    frames = spec.get("frames") if isinstance(spec.get("frames"), list) else [spec]
    keys = {}
    for f in frames:
        if not isinstance(f, dict):
            continue
        pos, neg = _pixels(f.get("positive"), w, h), _pixels(f.get("negative"), w, h)
        if pos:
            k = min(n - 1, max(0, round(float(f.get("time") or 0) * media_io.FPS) - first))
            keys[k] = (pos, neg)
    return [(k, *keys[k]) for k in sorted(keys)]


def _seed(sam3, model, cond, frame, pos, neg, threshold):
    """A mask on one frame from its dots: with a name, the matches under the
    green dots; otherwise SAM's own segment of the clicked point."""
    if cond is not None:
        # A click alone is ambiguous (a jacket, or the person wearing it).
        # With a name too, SAM finds every match and the clicks choose.
        found = sam3.SAM3_Detect.execute(model=model, image=frame, conditioning=cond, threshold=threshold,
                                         refine_iterations=2, individual_masks=True).result[0]
        seed = _clicked(found.cpu(), pos, neg)
        if seed is not None:
            return seed, True
    # One refine pass only: later passes see the mask without the clicks and
    # tend to grow it to the whole object.
    seed = sam3.SAM3_Detect.execute(model=model, image=frame, positive_coords=_points(pos),
                                    negative_coords=_points(neg), threshold=threshold,
                                    refine_iterations=1, individual_masks=False).result[0]
    return seed, False


def pack(masks):
    """bool [n, h, w] -> uint8 [n, h, ceil(w/8)], one bit per pixel."""
    return torch.from_numpy(np.packbits(masks.numpy(), axis=-1))


def read_mask(annotated):
    """(metadata, bool [n, h, w]) for a saved mask, packed or older one-byte."""
    from safetensors import safe_open
    path = media_io.resolve(annotated)
    if not os.path.isfile(path):
        raise ValueError(f"The clip's mask file is missing ({str(annotated).split(' [')[0]}). Mask the clip "
                         "again, or clear its mask in the Media Loader.")
    with safe_open(path, framework="pt") as fh:
        meta = fh.metadata() or {}
        stored = fh.get_tensor("mask")
    if meta.get("format") == "packed1":
        w = int(meta["width"])
        return meta, torch.from_numpy(np.unpackbits(stored.numpy(), axis=-1, count=w).view(bool))
    return meta, stored > 0


def _read_part(annotated, start, n):
    """(metadata, bool [k, h, w], where they start among the n) for the n frames from `start` seconds: just those
    frames are read from the file."""
    from safetensors import safe_open
    path = media_io.resolve(annotated)
    if not os.path.isfile(path):
        read_mask(annotated)                                   # raises the message that says what to do
    with safe_open(path, framework="pt") as fh:
        meta = fh.metadata() or {}
        sl = fh.get_slice("mask")
        have = sl.get_shape()[0]
        at = round(float(start or 0) * media_io.FPS) - int(meta.get("start_frame", 0))
        a = min(have, max(0, at))
        b = max(a, min(have, at + n))
        rows = sl[a:b]
    if meta.get("format") == "packed1":
        w = int(meta["width"])
        rows = torch.from_numpy(np.unpackbits(rows.numpy(), axis=-1, count=w).view(bool))
    else:
        rows = rows > 0
    return meta, rows, max(0, min(n, a - at))


def save_mask(masks, source, first, how, sub=SUBFOLDER, prefix=""):
    """Write bool [n, h, w] as a packed mask plus its overlay sprite; the info
    the panel keeps on the clip. `sub` is the input subfolder: the masks
    folder, or the cache for the RefMod Create tab's subject masks, which are
    only kept until the RefMod is made."""
    from safetensors.torch import save_file
    n, _h, w = masks.shape
    hit = int(masks.flatten(1).any(dim=1).sum())
    if not hit:
        raise ValueError("The mask is empty on every frame.")
    folder = os.path.join(folder_paths.get_input_directory(), sub)
    os.makedirs(folder, exist_ok=True)
    tag = f"{prefix}{_stem(source)}_{uuid.uuid4().hex[:8]}"
    name = f"{tag}.safetensors"
    save_file({"mask": pack(masks).contiguous()}, os.path.join(folder, name),
              metadata={"format": "packed1", "width": str(w), "fps": str(media_io.FPS),
                        "start_frame": str(first), "source": os.path.basename(str(source).split(" [")[0])})
    sprite = _save_sprite(masks, folder, tag, sub)
    sprite["start"] = first
    return {"file": f"{sub}/{name} [input]", "frames": n, "hit": hit,
            "share": round(np.count_nonzero(masks.numpy()) / masks.numel(), 4), "how": how, "sprite": sprite}


def turn(masks, rotate, mirror):
    """[n, h, w] the way the editor shows its picture: turned `rotate`
    degrees clockwise, then mirrored (load_image's order)."""
    k = (int(rotate or 0) % 360) // 90
    if k:
        masks = torch.rot90(masks, -k, dims=(1, 2))
    return masks.flip(2) if mirror else masks


def unturn(masks, rotate, mirror):
    """turn() undone: back to the file's own orientation, where masks are kept
    so a later turn or mirror still lines up."""
    if mirror:
        masks = masks.flip(2)
    k = (int(rotate or 0) % 360) // 90
    return torch.rot90(masks, k, dims=(1, 2)) if k else masks


def _aligned(base, first, n, h, w):
    """A saved mask on this run's frames and size: frames it doesn't cover are empty."""
    meta, bm = read_mask(base)
    if tuple(bm.shape[1:]) != (h, w):
        bm = F.interpolate(bm[:, None].float(), size=(h, w), mode="nearest")[:, 0] > 0.5
    idx = torch.arange(first - int(meta.get("start_frame", 0)), first - int(meta.get("start_frame", 0)) + n)
    inside = (idx >= 0) & (idx < bm.shape[0])
    out = torch.zeros(n, h, w, dtype=torch.bool)
    out[inside] = bm[idx[inside]]
    return out


def _stamp(stroke, h, w):
    """One brush stroke as bool [h, w]: disks along its path."""
    r = max(1.0, float(stroke.get("r", 0.02)) * h)
    pts = [(float(p["x"]) * (w - 1), float(p["y"]) * (h - 1)) for p in stroke.get("points") or []
           if isinstance(p, dict) and "x" in p and "y" in p]
    out = np.zeros((h, w), dtype=bool)
    if not pts:
        return out
    path = [pts[0]]
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        steps = max(1, int(math.hypot(x1 - x0, y1 - y0) / max(1.0, r / 2)))
        path += [(x0 + (x1 - x0) * t / steps, y0 + (y1 - y0) * t / steps) for t in range(1, steps + 1)]
    for x, y in path:
        x0, x1 = max(0, int(x - r)), min(w, int(x + r) + 1)
        y0, y1 = max(0, int(y - r)), min(h, int(y + r) + 1)
        if x0 >= x1 or y0 >= y1:
            continue
        yy, xx = np.ogrid[y0:y1, x0:x1]
        out[y0:y1, x0:x1] |= (xx - x) ** 2 + (yy - y) ** 2 <= r * r
    return out


def _keys(layer):
    """A shape layer's keys, sorted by time, one per time."""
    out = []
    for k in sorted((k for k in layer.get("keys") or [] if isinstance(k, dict)), key=lambda k: float(k["t"])):
        if out and abs(float(k["t"]) - float(out[-1]["t"])) < 1e-6:
            out[-1] = k
        else:
            out.append(k)
    if layer.get("kind") == "poly" and out:
        count = len(out[0].get("pts") or [])
        if count < 3 or any(len(k.get("pts") or []) != count for k in out):
            raise ValueError(f"The polygon layer '{layer.get('name')}' has keys with different point counts.")
    return out


def _curve(keys, t, get, motion):
    """get(key) at time t between keys: held before the first and after the
    last. smooth = a curve through every key (Catmull-Rom tangents, spaced by
    time), linear = straight between keys, ease = slowing into and out of
    each key. The editor's preview (medialoader.js) computes the same."""
    if t <= float(keys[0]["t"]):
        return get(keys[0])
    if t >= float(keys[-1]["t"]):
        return get(keys[-1])
    i = max(j for j in range(len(keys) - 1) if float(keys[j]["t"]) <= t)
    a, b = keys[i], keys[i + 1]
    ta, tb = float(a["t"]), float(b["t"])
    u = (t - ta) / (tb - ta)
    va, vb = get(a), get(b)
    if motion == "linear":
        return va + (vb - va) * u
    if motion == "ease":
        return va + (vb - va) * u * u * (3 - 2 * u)
    p0 = keys[i - 1] if i > 0 else a
    p3 = keys[i + 2] if i + 2 < len(keys) else b
    m1 = (vb - get(p0)) / (tb - float(p0["t"])) * (tb - ta)
    m2 = (get(p3) - va) / (float(p3["t"]) - ta) * (tb - ta)
    u2, u3 = u * u, u * u * u
    return (2 * u3 - 3 * u2 + 1) * va + (u3 - 2 * u2 + u) * m1 + (3 * u2 - 2 * u3) * vb + (u3 - u2) * m2


def shape_at(layer, t):
    """A shape layer at time t in seconds, or None where it's hidden (the last
    key at or before t is Hidden; before the first key, the first key says).
    Ellipse and rectangle: centre x, y and full w, h as fractions of the
    frame, rot in degrees. Polygon: pts as fractions, rot about the centre of
    their bounding box (a point added on an edge doesn't move it)."""
    keys = _keys(layer)
    if not keys:
        return None
    cur = keys[0]
    for k in keys:
        if float(k["t"]) <= t + 1e-6:
            cur = k
    if cur.get("off"):
        return None
    motion = layer.get("motion") if layer.get("motion") in MOTIONS else "smooth"
    val = lambda get: float(_curve(keys, t, get, motion))
    rot = val(lambda k: float(k.get("rot") or 0))
    if layer.get("kind") == "poly":
        return {"pts": [(val(lambda k, i=i: float(k["pts"][i][0])), val(lambda k, i=i: float(k["pts"][i][1])))
                        for i in range(len(keys[0]["pts"]))], "rot": rot}
    return {name: val(lambda k, name=name: float(k[name])) for name in ("x", "y", "w", "h")} | {"rot": rot}


def _outline(kind, s, w, h):
    """A shape's outline in pixels of a w x h frame, rotated about its centre."""
    if kind == "poly":
        pts = [(x * w, y * h) for x, y in s["pts"]]
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    else:
        cx, cy, rx, ry = s["x"] * w, s["y"] * h, abs(s["w"]) * w / 2, abs(s["h"]) * h / 2
        if kind == "ellipse":
            pts = [(cx + rx * math.cos(a), cy + ry * math.sin(a)) for a in (2 * math.pi * i / 96 for i in range(96))]
        else:
            pts = [(cx - rx, cy - ry), (cx + rx, cy - ry), (cx + rx, cy + ry), (cx - rx, cy + ry)]
    c, sn = math.cos(math.radians(s["rot"])), math.sin(math.radians(s["rot"]))
    return [(cx + (x - cx) * c - (y - cy) * sn, cy + (x - cx) * sn + (y - cy) * c) for x, y in pts]


def _layer_frames(layer, first, n, h, w):
    """One layer as bool [n, h, w] over the clip's frames first .. first + n - 1
    at media_io.FPS, or None when it has nothing to draw yet."""
    kind = layer.get("kind")
    if kind == "auto":
        return _aligned(layer["result"], first, n, h, w) if layer.get("result") else None
    out = torch.zeros(n, h, w, dtype=torch.bool)
    if kind == "brush":
        # a stroke reaches its frame, from there to the end, or the whole clip
        for stroke in layer.get("strokes") or []:
            k = round(float(stroke.get("time") or 0) * media_io.FPS) - first
            reach = stroke.get("reach")
            if reach not in ("forward", "all") and not 0 <= k < n:
                continue
            span = slice(max(0, k), n) if reach == "forward" else slice(0, n) if reach == "all" else slice(k, k + 1)
            stamp = torch.from_numpy(_stamp(stroke, h, w))
            if stroke.get("erase"):
                out[span] &= ~stamp
            else:
                out[span] |= stamp
        return out
    if kind not in SHAPES:
        raise ValueError(f"Unknown mask layer kind {kind!r}.")
    if not _keys(layer):
        return None
    for f in range(n):
        s = shape_at(layer, (first + f) / media_io.FPS)
        if s is not None:
            img = Image.new("1", (w, h), 0)
            ImageDraw.Draw(img).polygon(_outline(kind, s, w, h), fill=1)
            out[f] = torch.from_numpy(np.array(img, dtype=bool))
    return out


def load_mask(annotated, n, start=None, mirror=False, crop=None, rotate=0):
    """A saved mask cut and framed the way the Media Loader sends its clip: the
    trim's `n` frames, turned (pictures only), mirrored then cropped. It stays
    at the resolution it was saved at; callers bring it to the size they work
    at. Frames it doesn't cover (the trim was widened after masking) come out
    empty, so they are kept as filmed. Returns [n, h, w] float."""
    meta, stored, at = _read_part(annotated, start, n)          # only the frames asked for, not the whole video's mask
    m = torch.zeros(n, *stored.shape[1:])
    inside = torch.zeros(n, dtype=torch.bool)
    inside[at:at + stored.shape[0]] = True
    m[at:at + stored.shape[0]] = stored.float()
    if not bool(inside.all()):
        print(f"[Geiru Video Splitter] the mask covers {int(inside.sum())} of the {n} frames sent; the rest "
              "stay as filmed. Mask the clip again to cover the new trim.")
    return media_io._apply_crop(turn(m, rotate, mirror)[..., None], crop)[..., 0]


def _quarter(rotate):
    return (int(rotate or 0) % 360) // 90


def turn_frames(frames, rotate):
    """[n, h, w, c] turned `rotate` degrees clockwise, the way the editor shows the picture."""
    k = _quarter(rotate)
    return torch.rot90(frames, -k, dims=(1, 2)) if k else frames


def mask_size(clip, rotate=0):
    """(w, h, duration) of the frame masks are kept at: the clip at the size masking decodes to, turned."""
    info = media_io.probe(clip)
    if not info["width"] or not info["duration"]:
        raise ValueError("Couldn't read the clip's size and length.")
    w, h = media_io._scaled_size(info["width"], info["height"], DECODE_CAP) or (info["width"], info["height"])
    if _quarter(rotate) % 2:
        w, h = h, w
    return int(w), int(h), float(info["duration"])


def fill_holes(masks):
    """bool [n, h, w] with every enclosed hole filled, frame by frame. The same result as scipy's binary_fill_holes,
    several times faster: only the part of the frame with the mask is looked at, and what doesn't reach its edge is a hole."""
    try:
        from scipy.ndimage import label
    except Exception:
        print(f"[{WHO}] fill holes needs scipy, which isn't installed; the mask is left as it is.")
        return masks
    out = masks.numpy().copy()
    for m in out:
        rows = np.flatnonzero(m.any(axis=1))
        if not rows.size:
            continue
        cols = np.flatnonzero(m.any(axis=0))
        part = m[rows[0]:rows[-1] + 1, cols[0]:cols[-1] + 1]
        spots, n = label(~np.pad(part, 1))
        if n > 1:
            part |= ((spots != spots[0, 0]) & (spots > 0))[1:-1, 1:-1]
    return torch.from_numpy(out)


def _fit(masks, h, w):
    masks = masks.float().cpu() > 0.5
    if tuple(masks.shape[1:]) != (h, w):
        masks = F.interpolate(masks[:, None].float(), size=(h, w), mode="nearest")[:, 0] > 0.5
    return masks


# SAM is held here between Auto Mask runs, so running again after moving a dot is quick, and let go when the Edit screen
# closes. (Loaded by ComfyUI's Load Checkpoint in the queue it stayed in memory until ComfyUI ran short of it.)
_sam = {"name": "", "model": None, "clip": None, "keep": False, "busy": False}
_sam_lock = threading.Lock()


def _get_sam(name):
    if _sam["name"] != name or _sam["model"] is None:
        _drop_sam()
        import nodes
        model, clip = nodes.CheckpointLoaderSimple().load_checkpoint(name)[:2]
        _sam.update(name=name, model=model, clip=clip)
    return _sam["model"], _sam["clip"]


def _drop_sam():
    had = _sam["model"] is not None
    _sam.update(name="", model=None, clip=None)
    if had:
        import gc
        gc.collect()
        print("[Geiru Video Splitter] SAM was let go of")
    return had


def keep_sam(keep):
    """The Edit screen says whether Auto Mask may be used again. Not any more: SAM goes, or right after the run that is
    using it."""
    with _sam_lock:
        _sam["keep"] = bool(keep)
        dropped = False if keep or _sam["busy"] else _drop_sam()
    if dropped:
        try:
            from server import PromptServer
            if not PromptServer.instance.prompt_queue.get_tasks_remaining():      # a generation that runs looks after its own memory
                mm.soft_empty_cache()
        except Exception:
            pass
    return {"ok": True, "dropped": dropped}


class GeiruVideoObjectMask:
    CATEGORY = "Geiru Cutting Room/internal"
    DESCRIPTION = (
        "Used by Geiru Video Splitter's Edit screen (Auto Mask): finds an object or person in the video "
        "with SAM 3.1 (core ComfyUI's SAM 3 nodes), clip by clip, and saves its mask. You don't need to place this "
        "node yourself. From Adudeguyman's Fantastic H3 Object Mask (MIT)."
    )
    RETURN_TYPES = ()
    FUNCTION = "run"
    OUTPUT_NODE = True

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "ckpt": ("STRING", {"default": "", "tooltip": "The SAM 3.1 checkpoint's name in models/checkpoints."}),
                "video": ("STRING", {"default": "", "tooltip": "The video file, e.g. geiru_video/clip.mp4 [input]."}),
                "text": ("STRING", {"default": "", "tooltip": "What to find, e.g. woman. Commas for several."}),
                "points": ("STRING", {"default": "", "tooltip": "Clicked points as JSON."}),
                "start": ("FLOAT", {"default": 0.0, "min": 0.0, "max": 36000.0, "step": 0.001,
                                    "tooltip": "Trim start in seconds: only the kept span is masked."}),
                "end": ("FLOAT", {"default": 0.0, "min": 0.0, "max": 36000.0, "step": 0.001,
                                  "tooltip": "Trim end in seconds; 0 is the end of the video."}),
                "threshold": ("FLOAT", {"default": 0.5, "min": 0.05, "max": 0.95, "step": 0.05}),
                "max_objects": ("INT", {"default": 0, "min": 0, "max": 64,
                                        "tooltip": "Most objects tracked at once. 0 = no limit (core's cap of 64)."}),
            },
            "optional": {
                "mode": (["replace", "add", "subtract"], {"default": "replace"}),
                "base": ("STRING", {"default": "", "tooltip": "The layer's current mask file, for add and subtract."}),
                "every_frame": ("BOOLEAN", {"default": False}),
                "clips": ("STRING", {"default": "", "tooltip": "The clips as JSON, [[start, end], ...] in seconds of the "
                                                               "file. SAM runs on one clip at a time."}),
                "object_indices": ("STRING", {"default": "", "tooltip": "Which found objects to keep, like 0,2,3. "
                                                                        "Empty = all of them. 0 is the first object."}),
                "rotate": ("INT", {"default": 0, "min": 0, "max": 270, "step": 90}),
                "run_clips": ("STRING", {"default": "", "tooltip": "Which clips to run, as JSON like [3] or [3, 4, 5] (0 is the first "
                                                                   "clip). Empty = all of them. The mask on the other clips is kept."}),
                "sam_size": ("INT", {"default": 0, "min": 0, "max": DECODE_CAP, "step": 1,
                                     "tooltip": "Shrink the video so its longest side is this many pixels before SAM looks "
                                                "at it. 0 = full size. A smaller picture loads faster and needs less memory; "
                                                "the mask comes out a little blockier."}),
            },
        }

    @classmethod
    def IS_CHANGED(cls, **kwargs):
        return float("nan")

    def run(self, ckpt, **kw):
        with _sam_lock:
            _sam["busy"] = True
        try:
            model, clip = _get_sam(ckpt)
            return self.find(model, clip, **kw)
        finally:
            model = clip = None
            with _sam_lock:
                _sam["busy"] = False
                if not _sam["keep"]:
                    _drop_sam()

    def find(self, model, clip, video, text, points, start=0.0, end=0.0, threshold=0.5, max_objects=0,
            mode="replace", base="", every_frame=False, clips="", object_indices="", rotate=0, sam_size=0, run_clips=""):
        try:
            import comfy_extras.nodes_sam3 as sam3
        except Exception as exc:
            raise RuntimeError("This ComfyUI has no SAM 3 support; update it.") from exc
        import comfy.utils

        text = " ".join(text.split())
        object_indices = ",".join(p.strip() for p in str(object_indices or "").split(",") if p.strip().lstrip("-").isdigit())
        cond = clip.encode_from_tokens_scheduled(clip.tokenize(text)) if text else None
        w, h, dur = mask_size(video, rotate)
        fps = media_io.FPS
        first = round(float(start or 0) * fps)
        last = round(min(float(end or 0) or dur, dur) * fps)
        total = max(1, last - first + 1)
        try:
            spans = [(float(a), float(b)) for a, b in json.loads(clips)] if clips.strip() else []
        except Exception:
            spans = []
        spans = [(max(a, first / fps), min(b, last / fps)) for a, b in spans if b > a] or [(first / fps, last / fps)]
        spec = json.loads(points) if points.strip() else {}
        marked = [f for f in (spec.get("frames") if isinstance(spec.get("frames"), list) else [])
                  if isinstance(f, dict) and f.get("positive")]
        if not marked and not text:
            raise ValueError("Click the object or type its name first.")

        full = torch.zeros(total, h, w, dtype=torch.bool)
        # a partial run: only some clips. The mask the layer already has stays on the others, and a clip that runs
        # with no dots of its own starts from that mask at its edge.
        try:
            only = sorted({int(i) for i in json.loads(run_clips)} & set(range(len(spans)))) if str(run_clips or "").strip() else []
        except Exception:
            only = []
        partial = bool(only) and len(only) < len(spans)
        current = _aligned(base, first, total, h, w) if (partial and base.strip()) else None
        ref = current.clone() if current is not None else full      # where a clip looks for its neighbour's mask
        done = [False] * len(spans)
        notes = {"dots": 0, "carried": 0, "name": 0, "empty": 0, "named": 0}
        bar = comfy.utils.ProgressBar(len(spans))

        cap = min(DECODE_CAP, int(sam_size)) if int(sam_size or 0) >= 64 else DECODE_CAP     # the picture SAM gets
        import time as _time
        began, saw = _time.perf_counter(), []

        def keys_for(i, n, fw, fh):
            s = spans[i][0]
            inside = [f for f in marked if s - 0.5 / fps <= float(f.get("time") or 0) < s + (n - 0.5) / fps]
            return _keyframes({"frames": inside}, round(s * fps), n, fw, fh) if inside else []     # dots land on SAM's picture

        def load(i):
            s, e = spans[i]
            frames = turn_frames(media_io.load_video_frames(video, start=s or None, end=e or None, resize=cap), rotate)
            return frames, round(s * fps) - first

        def put(i, f0, masks):
            masks = _fit(masks, h, w)
            a, b = max(0, f0), min(total, f0 + masks.shape[0])
            if b > a:
                full[a:b] |= masks[a - f0:b - f0]
                if ref is not full:
                    ref[a:b] = masks[a - f0:b - f0]
            done[i] = True
            bar.update(1)

        def by_name(frames):
            return _track(sam3, model, frames, object_indices=object_indices, conditioning=cond,
                          detection_threshold=threshold, max_objects=max_objects, detect_interval=1)

        def run_span(i, back=False):
            """One clip. From its own dots; else carried on from the clip next to it; else by name."""
            mm.throw_exception_if_processing_interrupted()
            frames, f0 = load(i)
            n = frames.shape[0]
            fh, fw = int(frames.shape[1]), int(frames.shape[2])
            if not saw:
                saw.append((fw, fh))
            keys = keys_for(i, n, fw, fh)
            if keys:
                seeds = []
                for k, pos, neg in keys:
                    seed, named = _seed(sam3, model, cond, frames[k:k + 1], pos, neg, threshold)
                    if not seed.any():
                        raise ValueError(f"SAM found nothing at the dots on frame {f0 + first + k + 1}; click on the object itself.")
                    seeds.append(seed[:1])
                    notes["named"] += named
                parts = []
                if keys[0][0] > 0:
                    parts.append(_track(sam3, model, frames[:keys[0][0] + 1].flip(0), initial_mask=seeds[0],
                                        max_objects=max_objects).flip(0)[:keys[0][0]])
                for j, (k, _p, _n) in enumerate(keys):
                    stop = keys[j + 1][0] if j + 1 < len(keys) else n
                    parts.append(_track(sam3, model, frames[k:stop], initial_mask=seeds[j], max_objects=max_objects))
                masks = torch.cat([m.float().cpu() for m in parts], dim=0)
                notes["dots"] += 1
            else:
                edge = min(total - 1, max(0, f0 + n - 1 if back else f0))        # the frame shared with the clip next to it
                seed = ref[edge] if (marked or partial) else None
                if seed is not None and not seed.any():      # no overlap between the clips: the neighbouring clip's nearest frame
                    near = min(total - 1, max(0, f0 + n if back else f0 - 1))
                    seed = ref[near]
                if seed is not None and seed.any():
                    seed = seed[None].float()
                    if tuple(seed.shape[1:]) != (fh, fw):           # the carried mask, at the size SAM is working at
                        seed = F.interpolate(seed[:, None], size=(fh, fw), mode="nearest")[:, 0]
                    masks = (_track(sam3, model, frames.flip(0), initial_mask=seed, max_objects=max_objects).flip(0) if back
                             else _track(sam3, model, frames, initial_mask=seed, max_objects=max_objects))
                    notes["carried"] += 1
                elif cond is not None:
                    masks = by_name(frames)
                    notes["name"] += 1
                else:
                    notes["empty"] += 1
                    done[i] = True
                    bar.update(1)
                    return
            masks = _fit(masks, h, w)
            if keys and every_frame and cond is not None:
                named = _fit(by_name(frames), h, w)
                lost = ~masks.flatten(1).any(dim=1) & named.flatten(1).any(dim=1)
                masks[lost] = named[lost]
            put(i, f0, masks)
            del frames

        if partial:
            for i in only:                          # in order, so each can carry on from the one before it
                run_span(i)
        elif marked:
            with_keys = [i for i, (s, e) in enumerate(spans)
                         if any(s - 0.5 / fps <= float(f.get("time") or 0) < e for f in marked)]
            start_at = with_keys[0] if with_keys else 0
            for i in range(start_at, len(spans)):
                run_span(i)
            for i in range(start_at - 1, -1, -1):
                run_span(i, back=True)
        else:
            for i in range(len(spans)):
                run_span(i)

        how = ", ".join(x for x in [
            (f"clip {only[0] + 1} only" if len(only) == 1 else f"clips {only[0] + 1} to {only[-1] + 1} of {len(spans)}") if partial
            else f"{len(spans)} clip(s)",
            (f"SAM was given {saw[0][0]}×{saw[0][1]} frames" + (" (resized)" if cap < DECODE_CAP else " (full size)")) if saw else "",
            f"took {_time.perf_counter() - began:.0f} s",
            f"dots on {notes['dots']}" + (f", matching {text!r}" if notes["named"] else "") if notes["dots"] else "",
            f"{notes['carried']} carried on from the clip next to it" if notes["carried"] else "",
            f"{notes['name']} found by name ({text!r})" if notes["name"] else "",
            f"{notes['empty']} with nothing to follow" if notes["empty"] else ""] if x)
        if not full.any():
            raise ValueError("SAM didn't find the object on any frame. Try other wording or click on it." if not partial else
                             "SAM didn't find the object in the chosen clip(s). Click on it in that clip, or type what it is.")
        if partial:
            # only the frames of the clips that ran change; everything else is the mask as it was
            ran = torch.zeros(total, dtype=torch.bool)
            for i in only:
                a = max(0, round(spans[i][0] * fps) - first)
                b = min(total, round(spans[i][1] * fps) - first + 1)
                ran[a:b] = True
            was = current if current is not None else torch.zeros_like(full)
            new = was.clone()
            new[ran] = (was[ran] | full[ran]) if mode == "add" else (was[ran] & ~full[ran]) if mode == "subtract" else full[ran]
            full = new
            if not full.any():
                raise ValueError("That leaves nothing masked.")
        elif mode in ("add", "subtract") and base.strip():
            current = _aligned(base, first, total, h, w)
            full = current | full if mode == "add" else current & ~full
            how = f"{'added' if mode == 'add' else 'subtracted'}: {how}"
            if not full.any():
                raise ValueError("Subtracting that leaves nothing masked.")
        info = save_mask(full, video, first, how)
        print(f"[{WHO}] {os.path.basename(str(video))}: masked on {info['hit']} of {total} frames ({how}), "
              f"saved {info['file'].split(' [')[0]}")
        return {"ui": {"geiru_mask": [info]}}


def _open_packed(annotated):
    """(metadata, the stored tensor) of a saved mask, still packed."""
    from safetensors import safe_open
    path = media_io.resolve(annotated)
    if not os.path.isfile(path):
        raise ValueError(f"A layer's mask file is missing ({str(annotated).split(' [')[0]}). Run that layer again.")
    with safe_open(path, framework="pt") as fh:
        return fh.metadata() or {}, fh.get_tensor("mask")


RUN = 48                  # frames in one piece of the full quality preview (2 seconds)


def mask_run(annotated, frame):
    """The piece of a saved mask that `frame` (counted from the start of the video) is in, for the editor's full quality
    preview: ({w, h, first, count, run}, the frames' packed bits). Only those frames are read from the file. No bits when
    the mask has no such frame."""
    from safetensors import safe_open
    path = media_io.resolve(annotated)
    if not os.path.isfile(path):
        raise ValueError("The mask file is missing.")
    with safe_open(path, framework="pt") as fh:
        meta = fh.metadata() or {}
        sl = fh.get_slice("mask")
        n, h, w = sl.get_shape()
        first, rows = int(meta.get("start_frame", 0)), None
        at = int(frame) - first
        if 0 <= at < n:
            a = at // RUN * RUN
            rows = sl[a:min(n, a + RUN)]
    old = meta.get("format") != "packed1"
    if rows is not None and old:
        rows = pack(rows.bool())
    return ({"w": w if old else int(meta["width"]), "h": h, "first": first, "count": n, "run": RUN},
            b"" if rows is None else rows.contiguous().numpy().tobytes())


def mask_frame_png(annotated, frame, width=640):
    """One frame of a saved mask as a PNG (white, the mask as alpha), the same look as a sprite tile but exact and
    sharper, for the editor's preview when it stops on a frame. `frame` counts from the start of the video. Only
    that frame is read from the file. None when the mask has nothing on that frame."""
    import io
    from safetensors import safe_open
    path = media_io.resolve(annotated)
    if not os.path.isfile(path):
        return None
    with safe_open(path, framework="pt") as fh:
        meta = fh.metadata() or {}
        sl = fh.get_slice("mask")
        n = sl.get_shape()[0]
        at = int(frame) - int(meta.get("start_frame", 0))
        if at < 0 or at >= n:
            return None
        row = sl[at:at + 1]
    if meta.get("format") == "packed1":
        m = torch.from_numpy(np.unpackbits(row.numpy(), axis=-1, count=int(meta["width"])).view(bool))[0]
    else:
        m = row[0] > 0
    h, w = m.shape
    tw = max(16, min(int(width), w)); th = max(1, round(h * tw / w))
    small = (F.interpolate(m[None, None].float(), size=(th, tw), mode="area")[0, 0] > 0.2).to(torch.uint8).numpy() * 255
    buf = io.BytesIO()
    Image.fromarray(np.stack([np.full_like(small, 255), small], axis=-1), "LA").save(buf, format="PNG")
    return buf.getvalue()


def _aligned_part(src, first, n, h, w):
    """_aligned() for a few frames of an already opened mask, so a long mask is never unpacked whole."""
    meta, stored = src
    at = first - int(meta.get("start_frame", 0))
    idx = torch.arange(at, at + n)
    inside = (idx >= 0) & (idx < stored.shape[0])
    out = torch.zeros(n, h, w, dtype=torch.bool)
    if bool(inside.any()):
        rows = stored[idx[inside]]
        if meta.get("format") == "packed1":
            bm = torch.from_numpy(np.unpackbits(rows.numpy(), axis=-1, count=int(meta["width"])).view(bool))
        else:
            bm = rows > 0
        if tuple(bm.shape[1:]) != (h, w):
            bm = F.interpolate(bm[:, None].float(), size=(h, w), mode="nearest")[:, 0] > 0.5
        out[inside] = bm
    return out


def _widen(m, px):
    """bool [n, h, w] grown by px pixels: up, down, left and right one pixel at a time, px times over (the shape
    drozbay's Mask To Latent Space grows in). Done in a few doubling steps that give the same result."""
    if px <= 0:
        return m
    dev = mm.get_torch_device()
    out = torch.empty_like(m)
    h, w = m.shape[1:]
    for i in range(0, m.shape[0], 16):
        x, r = m[i:i + 16].to(dev), 0
        while r < px:
            s = min(r + 1, px - r)
            y = x.clone()
            if s < h:
                y[:, s:] |= x[:, :-s]
                y[:, :-s] |= x[:, s:]
            if s < w:
                y[:, :, s:] |= x[:, :, :-s]
                y[:, :, :-s] |= x[:, :, s:]
            x, r = y, r + s
        out[i:i + 16] = x.to(out.device)
    return out


def _dress(layer, m, px):
    """A layer's own settings on its frames: fill holes, grow (pixels of the clip; `px` = mask pixels per clip pixel),
    then invert."""
    if layer.get("fill_holes"):
        m = fill_holes(m)
    m = _widen(m, round(max(0.0, float(layer.get("grow") or 0)) * px))
    return ~m if layer.get("invert") else m


class _MaskOut:
    """One mask being written a few frames at a time: only the packed bits and the sprite's frames are kept."""

    def __init__(self, n):
        self.n, self.parts, self.picks, self.hit, self.count, self.cells = n, [], [], 0, 0, 0
        self.step = -(-n // SPRITE_MAX)

    def add(self, m, at):
        self.parts.append(pack(m))
        self.hit += int(np.count_nonzero(m.numpy().any(axis=(1, 2))))
        self.count += int(torch.count_nonzero(m))
        self.cells += m.numel()
        idx = [i for i in range(m.shape[0]) if (at + i) % self.step == 0]
        if idx:
            self.picks.append(m[idx].clone())

    def packed(self):
        return torch.cat(self.parts)

    def save(self, w, source, first, how, sprite=True, prefix=""):
        from safetensors.torch import save_file
        folder = os.path.join(folder_paths.get_input_directory(), SUBFOLDER)
        os.makedirs(folder, exist_ok=True)
        tag = f"{prefix}{_stem(source)}_{uuid.uuid4().hex[:8]}"
        save_file({"mask": self.packed().contiguous()}, os.path.join(folder, f"{tag}.safetensors"),
                  metadata={"format": "packed1", "width": str(w), "fps": str(media_io.FPS),
                            "start_frame": str(first), "source": os.path.basename(str(source).split(" [")[0])})
        info = {"file": f"{SUBFOLDER}/{tag}.safetensors [input]", "frames": self.n, "hit": self.hit,
                "share": round(self.count / max(1, self.cells), 4), "how": how}
        if sprite:
            sp = _save_sprite(torch.cat(self.picks), folder, tag, SUBFOLDER)
            sp["step"], sp["start"] = int(self.step), first
            info["sprite"] = sp
        return info


def compose_layers(clip, layers, start=0.0, end=0.0, fill=False, rotate=0, frame_w=0.0, whole=None):
    """The editor's layers over the kept range (`end` 0 = to the end of the clip): shown layers applied in stack
    order, bottom first, each adding to or cutting from those below it. Adudeguyman's compose_layers, with the
    turned frame and Geiru's per-layer settings.

    Every layer carries its own grow, feather, fill holes, invert and mask fill, and says where it goes (`to`):
    "both", "latent" (the mask the sampler gets) or "video" (the modified_video output). So this writes
    - the latent mask (the returned info, as before),
    - `video`: the modified_video output's fills, bottom first, one mask per fill; where layers overlap the top one wins.
      `blocks` = the layer goes to the latent mask too (the fill itself keeps the mask's own shape).
      `feather` = the soft edge around that fill, in clip pixels. The latent mask never gets one: it is on or off.
    `frame_w` is the uncropped frame's width in clip pixels, so grow means pixels of the clip.

    `whole` is the same set of settings for the combined mask, applied on top of the layers' own: fill holes, grow
    and invert on the latent mask and on everything the masked video covers, feather
    on the masked video, and a fill that replaces every layer's ("layers" = leave them). What grow or invert adds to the masked video takes
    the top fill."""
    w, h, dur = mask_size(clip, rotate)
    first = round(float(start or 0) * media_io.FPS)
    last = round(min(float(end or 0) or dur, dur) * media_io.FPS)
    n = max(1, last - first + 1)
    px = w / float(frame_w) if frame_w and float(frame_w) > 0 else 1.0
    whole = dict(whole) if isinstance(whole, dict) else {}
    if fill:
        whole["fill_holes"] = True
    shapes = bool(whole.get("fill_holes") or whole.get("invert") or float(whole.get("grow") or 0) > 0)
    w_feather = round(max(0.0, float(whole.get("feather") or 0)))
    w_fill = str(whole.get("fill") or "layers")
    w_colour = str(whole.get("fill_colour") or "#808080") if w_fill == "custom" else ""
    live = [l for l in layers if isinstance(l, dict) and l.get("visible") is not False]
    opened = {id(l): _open_packed(l["result"]) for l in live if l.get("kind") == "auto" and l.get("result")}
    main, groups, order, names = _MaskOut(n), {}, [], []
    # the mask before any grow, only for the preview: it shows the mask and what grow added in different colours
    grown = float(whole.get("grow") or 0) > 0 or any(float(l.get("grow") or 0) > 0 and l.get("to") != "video" for l in live)
    core = _MaskOut(n) if grown else None
    for at in range(0, n, 96):
        k = min(96, n - at)
        H = torch.zeros(k, h, w, dtype=torch.bool)
        C = H.clone() if grown else None
        gr, seen = {}, []
        for layer in live:
            if layer.get("kind") == "auto":
                m = _aligned_part(opened[id(layer)], first + at, k, h, w) if id(layer) in opened else None
            else:
                m = _layer_frames(layer, first + at, k, h, w)
            if m is None:
                continue
            bare = _dress({**layer, "grow": 0}, m, px) if grown and layer.get("to") != "video" else None
            m = _dress(layer, m, px)
            to = layer.get("to") if layer.get("to") in ("latent", "video") else "both"
            cut = layer.get("mode") == "cut"
            if at == 0:
                names.append(str(layer.get("name") or layer.get("kind")))
            if to != "video":
                if cut:
                    H &= ~m
                else:
                    H |= m
                if grown:
                    C = C & ~bare if cut else C | bare
            if to != "latent":
                for v in gr.values():                       # a cut removes it; a layer on top takes its place
                    v &= ~m
                if not cut:
                    how = str(layer.get("fill") or "green")
                    key = (how, str(layer.get("fill_colour") or "#808080") if how == "custom" else "", to == "both",
                           max(w_feather, round(max(0.0, float(layer.get("feather") or 0)))))
                    gr[key] = gr.get(key, torch.zeros_like(H)) | m
                    seen = [q for q in seen if q != key] + [key]
        if shapes:
            H = _dress(whole, H, px)
            if grown:
                C = _dress({**whole, "grow": 0}, C, px)
        if gr and (shapes or w_fill != "layers"):
            if w_fill != "layers":                          # one fill for everything: only blocks / as drawn stay apart
                merged, order2 = {}, []
                for key in seen:
                    k2 = (w_fill, w_colour, key[2], key[3])
                    merged[k2] = merged.get(k2, torch.zeros_like(H)) | gr[key]
                    order2 = [q for q in order2 if q != k2] + [k2]
                gr, seen = merged, order2
            if shapes:
                U = torch.zeros_like(H)
                for v in gr.values():
                    U |= v
                U2 = _dress(whole, U, px)
                for v in gr.values():
                    v &= U2
                gr[seen[-1]] |= U2 & ~U
        main.add(H, at)
        if grown:
            core.add(C, at)
        for key in seen:
            if key not in groups:
                groups[key] = _MaskOut(n)
            order = [q for q in order if q != key] + [key]
        for key, out in groups.items():
            out.add(gr.get(key, torch.zeros_like(H)), at)
    # (a fill that first shows up after the first frames would be short by those frames)
    for out in list(groups.values()):
        if sum(p.shape[0] for p in out.parts) != n:
            raise ValueError("Internal: a layer's mask came out the wrong length.")
    if not main.hit and not any(g.hit for g in groups.values()):
        raise ValueError("The layers don't mask anything on the kept frames.")
    info = main.save(w, clip, first, "layers: " + ", ".join(names))
    whole = main.packed()
    if grown and core.hit:
        saved = core.save(w, clip, first, "", prefix="c_")
        info["core"] = {"file": saved["file"], "sprite": saved["sprite"]}
    info["video"] = []
    for key in order:
        out = groups[key]
        if not out.hit:
            continue
        g = {"fill": key[0], "colour": key[1], "blocks": key[2], "feather": key[3]}
        if torch.equal(out.packed(), whole):
            g.update(file=info["file"], sprite=info["sprite"])
        else:
            saved = out.save(w, clip, first, "", prefix="v_")
            g.update(file=saved["file"], sprite=saved["sprite"])
        info["video"].append(g)
    return info


def alpha_mask(clip, alpha, start=0.0, end=0.0, rotate=0, mirror=False, crop=None, invert=False, threshold=0.5, grow=0):
    """A black-and-white mask video as a saved mask (white = redone). The mask video lines up with the video as the
    editor frames it: its first frame is the trim start and its picture is the cropped (and mirrored) frame, the
    same as Export base video writes. Returns the mask info, like a masking run."""
    w, h, dur = mask_size(clip, rotate)
    first = round(float(start or 0) * media_io.FPS)
    last = round(min(float(end or 0) or dur, dur) * media_io.FPS)
    n = max(1, last - first + 1)
    frames = media_io.load_video_frames(alpha, resize=DECODE_CAP, max_frames=n)
    if frames.shape[0] == 0:
        raise ValueError("The mask video has no frames.")
    m = frames[..., 0].float()                                  # the red channel, like the workflow's ImageToMask
    if m.max() > 1.5:
        m = m / 255.0
    m = m > float(threshold)
    if invert:
        m = ~m
    x0 = y0 = 0
    bw, bh = w, h
    if isinstance(crop, dict):
        x0 = max(0, min(w - 1, round(float(crop.get("x", 0)) * w)))
        y0 = max(0, min(h - 1, round(float(crop.get("y", 0)) * h)))
        bw = max(1, min(w - x0, round(float(crop.get("w", 1)) * w)))
        bh = max(1, min(h - y0, round(float(crop.get("h", 1)) * h)))
    m = F.interpolate(m[:, None].float(), size=(bh, bw), mode="nearest")[:, 0]
    if grow > 0:
        g = max(1, round(grow * bw / max(1, frames.shape[2])))
        m = F.max_pool2d(m[:, None], 2 * g + 1, stride=1, padding=g)[:, 0]
    m = m > 0.5
    out = torch.zeros(n, h, w, dtype=torch.bool)
    k = min(n, m.shape[0])
    out[:k, y0:y0 + bh, x0:x0 + bw] = m[:k]
    if mirror:                                                  # masks are kept un-mirrored; the mask video was mirrored
        box = out[:k, y0:y0 + bh, x0:x0 + bw].flip(2)
        out[:k] = False
        fx = w - x0 - bw
        out[:k, y0:y0 + bh, fx:fx + bw] = box
    if not out.any():
        raise ValueError("The mask video is black on every frame (nothing would be redone). Try Invert.")
    name = os.path.basename(str(alpha).split(" [")[0])
    return save_mask(out, clip, first, f"mask video {name}" + (", inverted" if invert else "")
                     + (f", {m.shape[0]} of {n} frames" if m.shape[0] < n else ""))


NODE_CLASS_MAPPINGS = {NODE_ID: GeiruVideoObjectMask}
NODE_DISPLAY_NAME_MAPPINGS = {NODE_ID: "Geiru Video Object Mask (SAM 3.1)"}
