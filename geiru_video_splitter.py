"""Geiru Video Splitter.

Geiru Video Splitter: load one long video, trim / crop / turn / mirror / size it, mask part of it, split it into
overlapping H3-length clips, and send out the clip for the current shot: as a video (clean), as a video with the masked
area filled, and as an encoded audio-video latent with the mask on it (the masked area is re-made, the rest is kept).
It does the job of Roy's Video Splitter workflow and the Masking Workstation part of his MiniMax workflow. The clip
length uses the same MiniMax H3 math as the Audio Splitter: 5 + 17k frames at 24 fps. Always 24 fps.

The masking (layers, Auto Mask with SAM 3.1, keyed shapes, brush, grow, invert, the latent-cell mask and the
paste-back) follows Adudeguyman's Fantastic H3 Prompt Builder (MIT): the functions marked "from video_edit.py" are his.
Licenses: geiru_video_THIRD_PARTY_LICENSES.md.
How the mask is cleaned, grown and fitted to H3 (fit_mask) does what drozbay's MaskVidExperiments nodes "Mask Cleanup"
and "Mask To Latent Space" do (https://github.com/drozbay/MaskVidExperiments, GPL-3.0), with the settings Roy's MiniMax
workflow had on them as the defaults (Latent mask settings on the Mask tab). A layer's or the combined mask's own grow
comes before it.
The depth maps are made with Rowan3D's H3Depth (https://github.com/Rowan3D/H3Depth, GPL-3.0), which has to be installed:
geiru_video_depth.py.

The splitters' latents go into Geiru Reference To Video (its video splitter / audio splitter inputs), which puts them
into the latent on its way to the sampler.
(Geiru Video Repair was taken out for now, Dec 22; its code is kept aside.)
"""
import asyncio
import hashlib
import json
import math
import os
import sys
import threading
import time
from fractions import Fraction

import numpy as np
import torch
import torch.nn.functional as F

import folder_paths
import comfy.model_management as mm

from . import geiru_media_io as media_io
from . import geiru_video_mask as vmask
from . import geiru_video_depth as vdepth

FPS = 24
WHO = "Geiru Video Splitter"
ROUTE = "/geiru_video"
SUBFOLDER = "geiru_video"                 # uploads live in input/geiru_video/
PREVIEW_DIR = "geiru_video/previews"      # small copies of the videos, only for the node's own viewer (safe to delete)
PREVIEW_SIDE = 360                        # their short side, in pixels
PREVIEW_KEEP = 40                         # the oldest ones past this many are deleted
SESS_DIR = "geiru_video/sessions"         # saved edits (Save edit / Load edit)
CLIPS_DIR = "prepped_video"               # output/prepped_video/<split_name>/: Split and save
EXPORT_DIR = "geiru_video_exports"        # output/geiru_video_exports/: Export, Export base video, Save mask preview
VIDEO_EXT = (".mp4", ".mov", ".mkv", ".webm", ".m4v", ".avi")
CHUNK = 16
H3_AREA = 768 * 1344                      # MiniMax H3's standard canvas area
# Fitting the mask to H3: the settings Roy's MiniMax workflow had on drozbay's Mask Cleanup and Mask To Latent Space
# (the Edit screen's FIT in geiru_video_edit.mjs has the same defaults; the lists are the choices, or the lowest and highest)
FIT = {"clean": ("shrink_grow", ["shrink_grow", "components", "off"]), "shrink": (12, [1, 256]), "min_pixels": (32, [1, 1000000]),
       "min_frames": (4, [1, 1000]), "edge_grow": (16, [0, 256]), "grow": (36, [-256, 256]), "grow_frames": (1, [-64, 64]),
       "grow_direction": ("both", ["both", "forward", "backward", "chunks"]), "spatial": ("max", ["max", "min", "mean", "nearest"]),
       "temporal": ("max", ["max", "min", "mean", "first", "last"])}
H3_CHUNK = 5                              # latent frames in one of the H3 VAE's chunks
MODIFIED = ("masked video", "depth map")    # what the modified_video output can send
EDGE_FRAMES = 8                           # extra frames read around each piece of an export
FILLS = {"grey": (0.5, 0.5, 0.5), "black": (0.0, 0.0, 0.0), "white": (1.0, 1.0, 1.0),
         "green": (0.0, 1.0, 0.0), "blue": (0.0, 0.0, 1.0)}


# ---------------------------------------------------------------- the H3 math (same as the Audio Splitter)
def clip_frames(seconds):
    f = max(5, round(float(seconds) * FPS))
    return 5 + 17 * math.ceil((f - 5) / 17)


def layout(duration, seconds, overlap, count):
    """Clip list for `duration` seconds of video: [(start_s, end_s, pad_s)], plus frames per clip."""
    L = clip_frames(seconds)
    step = L - int(overlap)
    if step <= 0:
        raise ValueError(f"{WHO}: overlap_frames ({overlap}) must be smaller than the clip ({L} frames).")
    total = round(duration * FPS)
    n = int(count) if int(count) > 0 else max(1, math.ceil(max(0, total - L) / step) + 1)
    clips = []
    for i in range(n):
        s = i * step / FPS
        e = s + L / FPS
        clips.append((s, e, max(0.0, e - duration)))
    return clips, L


# ---------------------------------------------------------------- files and state
def safe_name(n):
    s = "".join(c if (c.isalnum() or c in "-_.") else "_" for c in str(n).strip()).strip("._")
    return s or "clips"


def parse_state(edit_state):
    try:
        s = json.loads(edit_state) if isinstance(edit_state, str) else dict(edit_state or {})
    except Exception:
        s = {}
    return s if isinstance(s, dict) else {}


def kept_range(state, info=None):
    """(start, end) in seconds of the file: the part the trim keeps."""
    info = info or media_io.probe(state["file"])
    dur = float(info.get("duration") or 0)
    t = state.get("trim") if isinstance(state.get("trim"), dict) else {}
    a = max(0.0, float(t.get("start") or 0))
    b = float(t["end"]) if t.get("end") else dur
    b = min(b, dur) if dur else b
    if b - a < 5 / FPS:
        raise ValueError(f"{WHO}: the trim keeps less than 5 frames.")
    return a, b


def out_size(state, info=None, limit=True):
    """(width, height) of the clips: the frame turned, cropped, capped by the Edit screen's size, kept inside
    MiniMax H3's standard area when `limit`, and snapped to 32."""
    t = state.get("target")                         # Geiru Reference To Video's width and height, when it is wired in:
    if isinstance(t, (list, tuple)) and len(t) == 2:   # that node decides the size, and the picture is cropped to its shape
        try:
            tw, th = int(t[0]), int(t[1])
            if tw >= 32 and th >= 32:
                return max(32, round(tw / 32) * 32), max(32, round(th / 32) * 32)
        except Exception:
            pass
    info = info or media_io.probe(state["file"])
    w, h = float(info["width"]), float(info["height"])
    if vmask._quarter(state.get("rotate")) % 2:
        w, h = h, w
    c = state.get("crop") if isinstance(state.get("crop"), dict) else None
    if c:
        w, h = w * float(c.get("w", 1)), h * float(c.get("h", 1))
    cap = int(state.get("resize") or 0)
    if cap and max(w, h) > cap:
        k = cap / max(w, h)
        w, h = w * k, h * k
    if limit and w * h > H3_AREA:
        k = math.sqrt(H3_AREA / (w * h))
        w, h = w * k, h * k
    return max(32, round(w / 32) * 32), max(32, round(h / 32) * 32)


def framing_crop(state, info=None, limit=True):
    """The crop the clips are really cut with: the Edit screen's crop (or the whole picture), trimmed evenly at two
    sides so its shape is exactly the clips' size. H3 needs sizes in steps of 32, and the picture is cropped to that
    shape instead of being squeezed into it. Returns {"x", "y", "w", "h"} as fractions of the (turned) frame."""
    info = info or media_io.probe(state["file"])
    W, H = float(info["width"]), float(info["height"])
    if vmask._quarter(state.get("rotate")) % 2:
        W, H = H, W
    c = state.get("crop") if isinstance(state.get("crop"), dict) else None
    x, y, w, h = (float(c.get("x", 0)), float(c.get("y", 0)), float(c.get("w", 1)), float(c.get("h", 1))) if c else (0.0, 0.0, 1.0, 1.0)
    tw, th = out_size(state, info, limit)
    cw, ch, want = W * w, H * h, tw / th
    if cw / ch > want:                              # too wide: trim left and right
        nw = ch * want / W
        x, w = x + (w - nw) / 2, nw
    else:                                           # too tall: trim top and bottom
        nh = cw / want / H
        y, h = y + (h - nh) / 2, nh
    return {"x": x, "y": y, "w": w, "h": h}


def file_stamp(annotated):
    p = media_io.resolve(annotated)
    st = os.stat(p)
    return [os.path.abspath(p), st.st_mtime_ns, st.st_size]


# ---------------------------------------------------------------- from video_edit.py (Adudeguyman, MIT)
def resize_frames(frames, tw, th):
    """[N, H, W, 3] uint8 or float -> float32 [N, th, tw, 3], a chunk at a time on the GPU."""
    n, h, w = frames.shape[:3]
    dev = mm.get_torch_device()
    out = torch.empty((n, th, tw, 3), dtype=torch.float32)
    for i in range(0, n, CHUNK):
        x = frames[i:i + CHUNK, ..., :3].to(dev)
        x = x.float() / 255.0 if x.dtype == torch.uint8 else x.float()
        if (h, w) != (th, tw):
            x = x.movedim(-1, 1)
            if th * tw < h * w:
                x = F.interpolate(x, size=(th, tw), mode="area")
            else:
                x = F.interpolate(x, size=(th, tw), mode="bicubic", align_corners=False).clamp(0, 1)
            x = x.movedim(1, -1)
        out[i:i + CHUNK] = x.cpu()
    return out


def resize_mask(mask, tw, th):
    """[N, h, w] -> [N, th, tw], 1 wherever any source pixel was masked, so a thin edge never shrinks away."""
    if tuple(mask.shape[1:]) == (th, tw):
        return (mask > 0.5).float()
    dev = mm.get_torch_device()
    out = torch.empty((mask.shape[0], th, tw), dtype=torch.float32)
    for i in range(0, mask.shape[0], CHUNK):
        m = (mask[i:i + CHUNK].to(dev) > 0.5).float()[:, None]
        m = F.interpolate(m, size=(th, tw), mode="area" if th * tw < m.shape[-2] * m.shape[-1] else "nearest")
        out[i:i + CHUNK] = (m[:, 0] > 0).float().cpu()
    return out


def _separable(fn, x, px):
    k = 2 * px + 1
    x = fn(x, (1, k), stride=1, padding=(0, px))
    return fn(x, (k, 1), stride=1, padding=(px, 0))


def _box(x, k, stride, padding):
    return F.avg_pool2d(x, k, stride=stride, padding=padding, count_include_pad=False)


def grow_mask(mask, px):
    """Widen [N, H, W] by px pixels (a square dilation), as two 1-D passes on the GPU."""
    if px <= 0:
        return mask
    dev = mm.get_torch_device()
    out = torch.empty_like(mask)
    for i in range(0, mask.shape[0], CHUNK):
        m = mask[i:i + CHUNK].to(dev, torch.float32)[:, None]
        out[i:i + CHUNK] = _separable(F.max_pool2d, m, px)[:, 0].to(out.device)
    return out


def gaussian_blur(f, sigma):
    """[n, 3, h, w] through an exact separable Gaussian of `sigma` pixels; the edges are extended."""
    r = max(1, math.ceil(3 * sigma))
    k = torch.exp(-0.5 * (torch.arange(-r, r + 1, device=f.device, dtype=torch.float32) / sigma) ** 2)
    k = (k / k.sum()).repeat(3, 1, 1, 1)
    f = F.conv2d(F.pad(f, (r, r, 0, 0), mode="replicate"), k.view(3, 1, 1, -1), groups=3)
    return F.conv2d(F.pad(f, (0, 0, r, r), mode="replicate"), k.view(3, 1, -1, 1), groups=3)


def _h3():
    try:
        from comfy.ldm.minimax.model import FRAME_PER_TOKEN
        from comfy_extras.nodes_minimax_h3 import temporal_shape, _encode_ref_audio
    except Exception as exc:
        raise RuntimeError(f"{WHO}: this ComfyUI has no native MiniMax H3 support; update it.") from exc
    return FRAME_PER_TOKEN, temporal_shape, _encode_ref_audio


# ---------------------------------------------------------------- the clip: frames, sound, mask
def load_frames(state, a, b, size, info=None, limit=True):
    """The video between a and b seconds of the file, as the Edit screen frames it (turned, mirrored, cropped) at
    `size` (w, h): uint8-range float32 [n, h, w, 3] in 0..1."""
    crop = framing_crop(state, info, limit)         # cropped to the clips' shape, never squeezed into it
    mirror, rotate = bool(state.get("mirror")), state.get("rotate") or 0
    if vmask._quarter(rotate):
        raw = media_io.load_video_frames(state["file"], start=a or None, end=b, as_uint8=True)
        raw = vmask.turn_frames(raw, rotate)
        raw = media_io._apply_crop(media_io._apply_mirror(raw, mirror), crop)
    else:
        raw = media_io.load_video_frames(state["file"], start=a or None, end=b, crop=crop, mirror=mirror, as_uint8=True)
    return resize_frames(raw, size[0], size[1])


def fit_length(x, L):
    """[n, ...] -> exactly L along the first axis: cut, or the last one held."""
    n = x.shape[0]
    if n >= L:
        return x[:L]
    if n == 0:
        raise ValueError(f"{WHO}: no frames were read for this clip.")
    return torch.cat([x, x[-1:].expand(L - n, *x.shape[1:])], dim=0)


# how loud each speaker goes into (left, right), in the order ffmpeg gives them. The bass channel (LFE) is left out.
_S = 0.7071
_SPEAKERS = {"FL": (1, 0), "FR": (0, 1), "FC": (_S, _S), "LFE": (0, 0), "BC": (0.5, 0.5), "BL": (_S, 0), "BR": (0, _S),
             "SL": (_S, 0), "SR": (0, _S)}
_LAYOUTS = {3: "FL FR FC", 4: "FL FR FC BC", 5: "FL FR FC BL BR", 6: "FL FR FC LFE BL BR",
            7: "FL FR FC LFE BC SL SR", 8: "FL FR FC LFE BL BR SL SR"}


def to_stereo(wave):
    """[..., C, N] surround sound mixed down to 2 channels, so the center speaker (the voices) isn't lost. Mono and
    stereo come back untouched."""
    c = wave.shape[-2]
    if c not in _LAYOUTS:
        return wave if c <= 2 else wave[..., :2, :]
    mix = torch.tensor([_SPEAKERS[x] for x in _LAYOUTS[c].split()], dtype=wave.dtype, device=wave.device).T
    return (mix @ wave).clamp(-1.0, 1.0)


def load_sound(state, a, b, L):
    """The clip's sound as {"waveform": [1, C, N], "sample_rate"}, padded with silence to L frames. Silence when
    the video has none."""
    want = L / FPS
    wave, sr = None, 44100
    if state.get("has_audio"):
        try:
            d = media_io.extract_audio(state["file"], start=a, end=b)
            wave, sr = d["waveform"], int(d["sample_rate"])
        except Exception as e:
            print(f"[{WHO}] couldn't read the video's sound ({e}); this clip is silent.")
    n = int(round(want * sr))
    if wave is None or wave.numel() == 0:
        return {"waveform": torch.zeros(1, 2, n), "sample_rate": sr}, False
    wave = wave.float()
    if wave.dim() == 2:
        wave = wave[None]
    wave = to_stereo(wave)
    if wave.shape[-1] < n:
        wave = F.pad(wave, (0, n - wave.shape[-1]))
    return {"waveform": wave[..., :n].contiguous(), "sample_rate": sr}, True


def clip_mask_pixels(state, a, L, info=None, limit=True, file=None):
    """The saved mask for the L frames from `a` seconds, framed like the clip (turned, mirrored, cropped), at the
    size it was saved at: float [L, h, w]. None when the video has no mask."""
    file = file or state.get("mask")
    if not file:
        return None
    delta = (int(state.get("rotate") or 0) - int(state.get("mask_rotate") or 0)) % 360     # turned after it was masked
    crop = framing_crop(state, info, limit)
    return vmask.load_mask(file, L, start=a, mirror=bool(state.get("mirror")), crop=crop, rotate=delta)


def fit_settings(state=None):
    """The Latent mask settings saved with the mask, with the default for anything missing or wrong."""
    whole = (state or {}).get("mask_whole")
    saved = whole.get("fit") if isinstance(whole, dict) and isinstance(whole.get("fit"), dict) else {}
    out = {}
    for k, (default, allowed) in FIT.items():
        v = saved.get(k, default)
        if isinstance(default, str):
            out[k] = v if v in allowed else default
        else:
            try:
                out[k] = min(allowed[1], max(allowed[0], int(round(float(v)))))
            except (TypeError, ValueError):
                out[k] = default
    return out


def layered(state):
    """True when the saved mask was made with per-layer settings: grow, invert and fill holes are already in the saved
    masks, and the fills come with their own masks."""
    return int(state.get("mask_v") or 0) >= 2


def mask_strength(state):
    """How strongly the masked area is re-made, 0..1 (the combined mask's strength setting; 1 = fully)."""
    whole = state.get("mask_whole") if isinstance(state.get("mask_whole"), dict) else {}
    v = whole.get("strength")
    try:
        return 1.0 if v is None else min(1.0, max(0.0, float(v) / 100.0))
    except (TypeError, ValueError):
        return 1.0


def latent_counts(L):
    """Pixel frames per latent frame for a clip of L frames."""
    FRAME_PER_TOKEN, temporal_shape, _enc = _h3()
    return [FRAME_PER_TOKEN[k % 5] for k in range(temporal_shape(L)[1])]


def clean_mask(pix, scale, fit):
    """[L, h, w] 0/1 mask without its specks. Blobs are followed through time and kept in their own shape.
    shrink_grow: a blob stays when some of it survives shrinking by `shrink` clip pixels and it lasts `min_frames`.
    components: a blob stays when it reaches `min_pixels` and is subject-sized or lasts `min_frames`.
    `scale` = mask pixels per clip pixel. When nothing at all would be left, the mask was small on purpose and is kept."""
    from scipy import ndimage
    m = pix > 0.5
    if fit["clean"] == "off" or not bool(m.any()):
        return m.float()
    full, px = m, lambda v: max(1, round(v * scale)) if v > 0 else 0
    shrink = fit["clean"] == "shrink_grow"
    f = 2 if m.numel() > 40_000_000 else 1                  # big clips: blobs are told apart at half size, for speed
    core = ~vmask._widen(~m, px(fit["shrink"])) if shrink else m     # (the picture's edge doesn't shrink)
    if f > 1:
        half = lambda x: torch.cat([F.max_pool2d(x[i:i + CHUNK, None].float(), f, ceil_mode=True)[:, 0] > 0.5 for i in range(0, x.shape[0], CHUNK)])
        m, core = half(m), half(core)
    labels, count = ndimage.label(m.numpy(), structure=np.ones((3, 3, 3), dtype=bool))
    span = np.zeros(count + 1, dtype=np.int64)
    for i, at in enumerate(ndimage.find_objects(labels), start=1):
        if at is not None:
            span[i] = at[0].stop - at[0].start
    if shrink:
        keep = np.zeros(count + 1, dtype=bool)
        keep[np.unique(labels[core.numpy()])] = True
        keep &= span >= fit["min_frames"]
    else:
        peak = np.zeros(count + 1, dtype=np.int64)
        for fr in labels:
            peak = np.maximum(peak, np.bincount(fr.ravel(), minlength=count + 1))
        peak[0] = 0
        keep = (peak * (f / scale) ** 2 >= fit["min_pixels"]) & ((peak >= 0.5 * peak.max()) | (span >= fit["min_frames"]))
    keep[0] = False
    if not keep.any():
        return full.float()
    kept = torch.from_numpy(keep[labels])
    if f > 1:
        h, w = full.shape[1:]
        kept = kept.repeat_interleave(f, dim=1).repeat_interleave(f, dim=2)[:, :h, :w]
    return (full & vmask._widen(kept, px(fit["edge_grow"]))).float()


def _resize_by(x, size, how):
    """[n, 1, H, W] down to `size`, one value for each block."""
    if how == "max":
        return F.adaptive_max_pool2d(x, size)
    if how == "min":
        return -F.adaptive_max_pool2d(-x, size)
    if how == "mean":
        return F.adaptive_avg_pool2d(x, size)
    return F.interpolate(x, size, mode="nearest-exact")


def fit_mask(pix, size, fit, invert=False, clean=True):
    """Pixel mask [L, h, w] -> the cells the sampler re-makes on every frame, [L, th/16, tw/16]: cleaned, grown in clip
    pixels and in frames, then given one value for each block of 2x2 cells (32 pixels), because that is how H3 reads
    its mask. A block that is part open and part locked keeps bits of the old picture. 0 or 1, unless a mean is used."""
    tw, th = size
    m = (pix > 0.5).float()
    if invert:
        m = 1.0 - m
    if clean:
        m = clean_mask(m, m.shape[-1] / tw, fit)
    g, big = fit["grow"], torch.empty((m.shape[0], th, tw), dtype=torch.bool)
    for i in range(0, m.shape[0], CHUNK):
        x = resize_mask(m[i:i + CHUNK], tw, th) > 0.5
        big[i:i + CHUNK] = vmask._widen(x, g) if g >= 0 else ~vmask._widen(~x, -g)
    gf, way = fit["grow_frames"], fit["grow_direction"]
    if gf and way != "chunks" and big.shape[0] > 1:
        x = big if gf > 0 else ~big                         # shrinking is the same thing done to what isn't masked
        for _ in range(abs(gf)):
            y = x.clone()
            if way != "backward":
                y[1:] |= x[:-1]
            if way != "forward":
                y[:-1] |= x[1:]
            x = y
        big = x if gf > 0 else ~x
    rows, how = [], fit["spatial"]
    for i in range(0, big.shape[0], CHUNK):
        c = _resize_by(big[i:i + CHUNK, None].float(), (th // 16, tw // 16), how)
        h, w = c.shape[-2:]
        c = _resize_by(F.pad(c, (0, w % 2, 0, h % 2), mode="replicate"), ((h + 1) // 2, (w + 1) // 2), how)
        rows.append(c.repeat_interleave(2, dim=-2).repeat_interleave(2, dim=-1)[:, 0, :h, :w])
    return torch.cat(rows)


def fit_latent(cells, counts, fit):
    """fit_mask's cells for every frame -> [1, 1, T, h, w], one for each latent frame."""
    pick = {"max": lambda g: g.amax(0), "min": lambda g: g.amin(0), "mean": lambda g: g.mean(0),
            "first": lambda g: g[0], "last": lambda g: g[-1]}[fit["temporal"]]
    rows, at = [], 0
    for n in counts:
        rows.append(pick(cells[at:at + n]))
        at += n
    x = torch.stack(rows)
    g = fit["grow_frames"]
    if fit["grow_direction"] == "chunks" and g > 0 and x.shape[0] > 1:       # whole chunks of the VAE at a time
        starts = list(range(0, x.shape[0], H3_CHUNK))
        whole = [x[a:a + H3_CHUNK].amax(0) for a in starts]
        for i, a in enumerate(starts):
            x[a:a + H3_CHUNK] = torch.stack(whole[max(0, i - (g - 1) // 2):i + g // 2 + 1]).amax(0)
    return x[None, None]


def mask_cells(state, pix, size, L):
    """The area the sampler re-makes, on H3's latent grid: with the default settings 1 in every 32-pixel block and latent
    frame the mask touches, 0 everywhere else, never in between. Returns (cells [1, 1, T, h/16, w/16] times the mask strength, the same without
    the strength, pixel frames per latent frame).
    A layered mask is used as saved. An older mask is grown and turned inside out here, from the one grow / invert
    setting it was saved with. (Feather only softens the modified_video output's fills. A feather saved with an older mask is not used here.)"""
    tw, th = size
    counts, fit = latent_counts(L), fit_settings(state)
    if layered(state):
        hard = fit_latent(fit_mask(pix, size, fit), counts, fit)
        return hard * mask_strength(state), hard, counts
    grow = float(state.get("mask_grow") if state.get("mask_grow") is not None else 25)
    obj = grow_mask((pix > 0.5).float(), round(grow * pix.shape[-1] / tw))
    hard = fit_latent(fit_mask(obj, size, fit, bool(state.get("mask_invert"))), counts, fit)
    return hard, hard, counts


def video_areas(state, load, size, n, pad=0):
    """The modified_video output's fills for n frames: [(area float [n, H, W], fill settings)], bottom first. `load(file)`
    gives a saved mask's pixels for these frames. The fills have the mask's own shape, with its own grow: only the latent
    mask is fitted to H3's blocks. The specks that are cleaned off the latent mask aren't filled either. `pad` = `load`
    gives this many frames more on each side, so the cleaning is the same across the pieces an export is made in."""
    tw, th = size
    out, fit = [], fit_settings(state)
    if not layered(state):                                  # an older mask: one grow and invert for everything
        pix = load(None)
        if pix is None:
            return out
        grow = float(state.get("mask_grow") if state.get("mask_grow") is not None else 25)
        m = grow_mask((pix > 0.5).float(), round(grow * pix.shape[-1] / tw))
        groups = [(clean_mask(1.0 - m if state.get("mask_invert") else m, m.shape[-1] / tw, fit), state)]
    else:
        groups, clean = [], None
        for g in state.get("mask_video") or []:
            pix = load(g.get("file"))
            if pix is None or not bool((pix > 0.5).any()):
                continue
            if g.get("blocks"):                             # a layer that goes to the latent mask too
                if clean is None:
                    whole = load(None)
                    clean = clean_mask(whole, whole.shape[-1] / tw, fit) if whole is not None else False
                pix = pix * clean if clean is not False else pix
            groups.append((pix, {"mask_fill": g.get("fill"), "mask_fill_colour": g.get("colour"), "feather": g.get("feather")}))
    for m, st in groups:
        m = m[pad:pad + n] if pad else m
        area = torch.cat([resize_mask((m[i:i + CHUNK] > 0.5).float(), tw, th) for i in range(0, n, CHUNK)])
        if bool((area > 0.5).any()):
            out.append((soften(area, float(st.get("feather") or 0)), st))
    return out


def soften(area, px):
    """[n, H, W] 0/1 -> the same with a soft edge `px` wide around it: solid inside, fading out outside. Only for the
    modified_video output's fills."""
    half = int(px // 2)
    if half <= 0:
        return area
    dev = mm.get_torch_device()
    out = torch.empty_like(area)
    for i in range(0, area.shape[0], CHUNK):
        x = area[i:i + CHUNK].to(dev, torch.float32)[:, None]
        out[i:i + CHUNK] = torch.maximum(x, _separable(_box, _separable(F.max_pool2d, x, half), half))[:, 0].to(out.device)
    return out


def paint_fills(frames, areas):
    """The frames with every fill laid on, bottom first. Blurred fills blur the clean picture."""
    out = frames
    for area, st in areas:
        out = fill_frames(out, area, st, frames)
    return out


def cells_to_frames(cells, counts, size, L):
    """Latent cells [1, 1, T, h, w] -> the same blocks on every pixel frame: float [L, H, W]."""
    latent_of = [t for t, c in enumerate(counts) for _ in range(c)][:L]
    while len(latent_of) < L:
        latent_of.append(latent_of[-1])
    c = cells[0, 0]
    out = torch.empty((L, size[1], size[0]), dtype=torch.float32)
    for i in range(0, L, CHUNK):
        out[i:i + CHUNK] = F.interpolate(c[latent_of[i:i + CHUNK]][:, None].float(), size=(size[1], size[0]), mode="nearest")[:, 0]
    return out


def fill_frames(frames, area, state, src=None):
    """The clip with the masked area filled: a flat colour, or blurred. `area` is float [L, H, W], 1 = filled,
    in between on a feathered edge."""
    how = str(state.get("mask_fill") or "green")
    out = torch.empty_like(frames)
    dev = mm.get_torch_device()
    colour = FILLS.get(how)
    if how == "custom":
        hx = str(state.get("mask_fill_colour") or "#808080").lstrip("#")
        try:
            colour = tuple(int(hx[i:i + 2], 16) / 255.0 for i in (0, 2, 4))
        except Exception:
            colour = FILLS["grey"]
    for i in range(0, frames.shape[0], CHUNK):
        f = frames[i:i + CHUNK].to(dev)
        m = area[i:i + CHUNK].to(dev, torch.float32).clamp(0, 1)[..., None]
        if colour is None:                                    # blurred
            clean = f if src is None else src[i:i + CHUNK].to(dev)
            hidden = gaussian_blur(clean.movedim(-1, 1), max(4.0, frames.shape[2] / 40)).movedim(1, -1)
        else:
            hidden = torch.tensor(colour, device=dev, dtype=torch.float32).expand_as(f)
        out[i:i + CHUNK] = torch.lerp(f, hidden, m).cpu()
    return out


def make_video(images, audio):
    try:
        from comfy_api.latest import InputImpl, Types
    except Exception as exc:
        raise RuntimeError(f"{WHO}: this ComfyUI has no video type; update it.") from exc
    return InputImpl.VideoFromComponents(Types.VideoComponents(images=images, audio=audio, frame_rate=Fraction(FPS)))


def video_parts(video):
    """(images [n, h, w, 3] float, audio or None) of a ComfyUI VIDEO."""
    c = video.get_components()
    return c.images, getattr(c, "audio", None)


# ---------------------------------------------------------------- shot number, VAE, latent
def find_shot(prompt):
    """The Geiru Shot Counter's number, worked out the way the counter does it. None if there's no counter."""
    try:
        import nodes
        for n in (prompt or {}).values():
            if n.get("class_type") != "H3ClownShotCounter":
                continue
            inp = n.get("inputs", {})
            cls = nodes.NODE_CLASS_MAPPINGS.get("H3ClownShotCounter")
            if inp.get("use_classic_counter", True) or cls is None:
                v = inp.get("shot_number", 1)
                return None if isinstance(v, (list, tuple)) else int(v)
            return int(cls._saved_shot(inp.get("latent_prefix", ""))) + 1
    except Exception as e:
        print(f"[{WHO}] couldn't read the Geiru Shot Counter: {e}")
    return None


def output_wired(prompt, unique_id, slot):
    for n in (prompt or {}).values():
        for v in n.get("inputs", {}).values():
            if isinstance(v, (list, tuple)) and len(v) == 2 and str(v[0]) == str(unique_id) and int(v[1]) == slot:
                return True
    return False


def vae_names():
    try:
        return list(folder_paths.get_filename_list("vae"))
    except Exception:
        return []


def _call_node_all(name, **kw):
    """Run one of ComfyUI's own nodes (old or new style) and return its outputs."""
    import nodes
    cls = nodes.NODE_CLASS_MAPPINGS.get(name)
    if cls is None:
        raise RuntimeError(f"{WHO}: ComfyUI's {name} node wasn't found.")
    fn = getattr(cls, "FUNCTION", None)
    res = getattr(cls(), fn)(**kw) if fn else cls.execute(**kw)
    if isinstance(res, dict):
        res = res.get("result", res)
    return getattr(res, "result", None) or getattr(res, "args", None) or res


_vae_cache = {}
_latent_cache = {}


def get_vae(name):
    if name not in _vae_cache:
        if len(_vae_cache) > 1:
            _vae_cache.clear()
        _vae_cache[name] = _call_node_all("VAELoader", vae_name=name)[0]     # the same loader the workflows use
    return _vae_cache[name]


def as_latent(video, video_mask, audio_latent, audio_mask):
    import comfy.nested_tensor
    return {"samples": comfy.nested_tensor.NestedTensor((video, audio_latent)),
            "noise_mask": comfy.nested_tensor.NestedTensor((video_mask, audio_mask))}


def encode_clip(video_vae, audio_vae, frames, audio, has_sound, cells, key):
    """The clip as an audio-video latent with its noise mask (1 = re-made). The picture is kept except the masked
    cells; the sound is kept when there is an audio VAE and the video has sound, otherwise it is made fresh."""
    _fpt, temporal_shape, _encode_ref_audio = _h3()
    k = hashlib.sha1(json.dumps(key, sort_keys=True, default=str).encode()).hexdigest()
    hit = _latent_cache.get(k)
    L = frames.shape[0]
    _fc, latent_t, audio_t = temporal_shape(L)
    if hit is None:
        if len(_latent_cache) > 4:
            _latent_cache.clear()
        video = get_vae(video_vae).encode(frames).to(mm.intermediate_device())
        if video.shape[2] != latent_t:
            raise ValueError(f"{WHO}: the VAE gave {video.shape[2]} latent frames for {L} frames; H3 expects {latent_t}. "
                             "Pick the MiniMax H3 video VAE in the node's video_vae box.")
        audio_latent = torch.zeros([1, 32, 2, audio_t], device=video.device)
        audio_mask = torch.ones_like(audio_latent)
        if audio_vae != "none" and has_sound:
            z, _t = _encode_ref_audio(get_vae(audio_vae), audio)
            z = z.to(video.device)[..., :audio_t]
            audio_latent[..., :z.shape[-1]] = z
            audio_mask[..., :z.shape[-1]] = 0.0
        hit = _latent_cache[k] = (video, audio_latent, audio_mask)
    video, audio_latent, audio_mask = hit
    video_mask = (cells.to(video.device) if cells is not None
                  else torch.zeros([1, 1, video.shape[2], video.shape[3], video.shape[4]], device=video.device))
    return as_latent(video, video_mask, audio_latent, audio_mask), float(audio_mask.mean()) < 0.5


def build_clip(state, clip_seconds, overlap_frames, number_of_clips, shot, limit=True):
    """Everything the node and the buttons need for one clip: (frames [L, H, W, 3], audio, has_sound, pixel mask or
    None, info dict)."""
    info = media_io.probe(state["file"])
    t0, t1 = kept_range(state, info)
    clips, L = layout(t1 - t0, clip_seconds, overlap_frames, number_of_clips)
    if shot < 1 or shot > len(clips):
        raise ValueError(f"{WHO}: shot {shot} is past the last clip. This video makes {len(clips)} clips "
                         f"of {L} frames ({clip_seconds} s, overlap {overlap_frames}).")
    s, e, pad = clips[shot - 1]
    a, b = t0 + s, min(t0 + e, t1)
    size = out_size(state, info, limit)
    frames = fit_length(load_frames(state, a, b, size, info, limit), L)
    audio, has_sound = load_sound(state, a, b, L)
    real = max(1, min(L, round((b - a) * FPS)))                  # frames really in the kept video; the rest hold the last one
    pix = clip_mask_pixels(state, a, real, info, limit)
    if pix is not None:
        pix = fit_length(pix, L)
    return frames, audio, has_sound, pix, {"L": L, "clips": clips, "a": a, "b": b, "pad": pad, "size": size,
                                           "t0": t0, "t1": t1, "s": s, "e": e, "real": real, "info": info}


# ---------------------------------------------------------------- the nodes
class GeiruVideoSplitter:
    CATEGORY = "Geiru Cutting Room"
    DESCRIPTION = ("Load one long video, trim, crop and mask it in the Edit screen, split it into overlapping H3-length "
                   "clips, and send out the clip for the current shot: as a clean video, as a video with the masked area "
                   "filled or as its depth map, and as an audio-video latent whose masked area MiniMax re-makes. Use the node's buttons to "
                   "edit, split and save; ComfyUI's Run only sends out the current shot's clip. With nothing wired to "
                   "shot_number it uses the Geiru Shot Counter in the workflow. Always 24 fps. "
                   "Masking follows Adudeguyman's Fantastic H3 Prompt Builder. Depth maps are made with Rowan3D's H3Depth.")
    RETURN_TYPES = ("VIDEO", "VIDEO", "INT", "LATENT", "MASK")
    RETURN_NAMES = ("base_video", "modified_video", "frame_count", "av_latent", "mask")
    OUTPUT_TOOLTIPS = (
        "What it is: this shot's clip, clean, with its sound, at 24 fps. The last clip holds its last frame to the full length.\n"
        "Connect to: the Geiru Media Loader's video splitter input, or anything that takes VIDEO.",
        "What it is: the same clip changed, as picked under modified_video output on the node: with the masked area filled (a colour, or "
        "blurred), or as its depth map (built beforehand on the Depth tab).\n"
        "Connect to: the Geiru Media Loader's video splitter input, when the reference should not show what is being replaced, or "
        "should only show the shapes and the movement.",
        "What it is: the clip's length in frames (5 + 17n at 24 fps).\n"
        "Connect to: the length (frames) input of the node that makes the video latent, so the lengths match.",
        "What it is: this shot's clip as an audio-video latent, made with the VAEs picked on the node. The picture is kept "
        "except the masked area, which gets re-made; the sound is kept when an audio VAE is picked.\n"
        "Connect to: Geiru Reference To Video's video splitter input (or straight to the sampler's latent input).",
        "What it is: the area that gets re-made, as blocks: the same latent mask the sampler uses, scaled up to the clip's size.\n"
        "Connect to: anything that takes MASK.",
    )
    FUNCTION = "run"
    OUTPUT_NODE = False

    @classmethod
    def INPUT_TYPES(cls):
        vaes = vae_names()
        low = [(v, v.lower()) for v in vaes]
        def pick(word, prefer):
            return next((v for v in prefer if v in vaes), None) or next(
                (v for v, l in low if "minimax" in l and word in l), None) or next(
                (v for v, l in low if "h3" in l and word in l), "none")
        return {
            "required": {
                "edit_state": ("STRING", {"socketless": True, "default": "{}", "tooltip": "Set by the node's loader and Edit screen."}),
                "video_vae": (["none"] + vaes, {"socketless": True, "default": pick("video", ("minimax_h3_video_vae_fp32.safetensors",)),
                                                "tooltip": "The H3 video VAE, loaded inside the node for the av_latent output. "
                                                           "none = the av_latent output is off."}),
                "audio_vae": (["none"] + vaes, {"socketless": True, "default": pick("audio", ("minimax_h3_audio_vae_fp32.safetensors",)),
                                                "tooltip": "The H3 audio VAE, loaded inside the node so the av_latent keeps the "
                                                           "video's own sound. none = the sound is made fresh."}),
                "clip_seconds": ("FLOAT", {"socketless": True, "default": 10.125, "min": 0.2, "max": 30.0, "step": 0.001, "round": 0.001,
                                           "tooltip": "Clip length in seconds. Snapped up to an H3 length "
                                                      "(5 + 17k frames at 24 fps): 10 s = 243 frames."}),
                "overlap_frames": ("INT", {"socketless": True, "default": 39, "min": 0, "max": 340, "step": 17,
                                           "tooltip": "Frames each clip shares with the clip before it (5, 22, 39, 56...)."}),
                "number_of_clips": ("INT", {"socketless": True, "default": 0, "min": 0, "max": 999, "step": 1,
                                            "tooltip": "0 = auto: as many clips as the video fills."}),
                "split_name": ("STRING", {"socketless": True, "default": "clips",
                                          "tooltip": "Name of the clips' folder: output/prepped_video/<name>/ when you press Split and save."}),
                "size_limit": (["H3 standard", "as set in Edit"], {"socketless": True, "default": "H3 standard",
                                "tooltip": "H3 standard: clips are kept inside MiniMax H3's standard picture area (768 x 1344, about "
                                           "one megapixel), so the latent is a size the model is made for. as set in Edit: only the Edit "
                                           "screen's size setting applies (bigger clips need much more VRAM)."}),
            },
            "optional": {
                "shot_number": ("INT", {"forceInput": True,
                                        "tooltip": "Optional. Wire a number here to override the Geiru Shot Counter "
                                                   "the node finds by itself."}),
                "bypass": ("BOOLEAN", {"socketless": True, "default": False,
                                       "tooltip": "On: the node does nothing and sends out nothing, so Geiru Reference To Video "
                                                  "passes its own latent straight through."}),
                "clip_frames": ("INT", {"forceInput": True,
                                        "tooltip": "Optional. The clip length in frames, wired from the same number that sets your video "
                                                   "length, so the two always match. Snapped to an H3 length (5 + 17n). It replaces "
                                                   "clip_seconds; the number arrives when you press Run, so the node's timeline shows it after a run."}),
                "context_overlap": ("INT", {"forceInput": True,
                                            "tooltip": "Optional. The overlap in frames, wired from the same number as Geiru Context's head "
                                                       "frames. It replaces overlap_frames; the number arrives when you press Run."}),
                "modified_output": (list(MODIFIED), {"socketless": True, "default": MODIFIED[0],
                                    "tooltip": "What the modified_video output sends out. masked video: the clip with the masked areas filled "
                                               "in. depth map: the clip's depth map, built beforehand on the Depth tab."}),
            },
            "hidden": {"prompt": "PROMPT", "unique_id": "UNIQUE_ID"},
        }

    @classmethod
    def IS_CHANGED(cls, **kw):
        return float("nan")          # the shot can change with nothing on this node changing

    def run(self, edit_state, video_vae, audio_vae, clip_seconds, overlap_frames, number_of_clips, split_name,
            size_limit="H3 standard", shot_number=None, bypass=False, prompt=None, unique_id=None,
            context_overlap=None, modified_output=MODIFIED[0], **kw):
        wired = {}                                 # numbers wired in replace the node's own; the panel is told so it can match
        if kw.get("clip_frames") is not None and int(kw["clip_frames"]) > 0:
            clip_seconds = int(kw["clip_frames"]) / FPS
            wired["frames"] = clip_frames(clip_seconds)
        if context_overlap is not None and int(context_overlap) >= 0:
            overlap_frames = int(context_overlap)
            wired["overlap"] = overlap_frames
        L = clip_frames(clip_seconds)
        if bypass:
            print(f"[{WHO}] bypassed: nothing is sent out")
            return {"ui": {"geiru_shot": [int(shot_number or 1)], "geiru_wired": [wired]}, "result": (None, None, L, None, None)}
        state = parse_state(edit_state)
        if not state.get("file"):
            raise ValueError(f"{WHO}: no video is loaded. Press Load file on the node (or switch Bypass on).")
        if shot_number is not None:
            shot, how = int(shot_number), "wired"
        else:
            found = find_shot(prompt)
            shot, how = (found, "Geiru Shot Counter") if found is not None else (1, "no counter found, using 1")
        limit = size_limit != "as set in Edit"
        t = time.perf_counter()
        depth = None                               # read first: a missing depth map stops the run before anything else is done
        if modified_output == MODIFIED[1] and output_wired(prompt, unique_id, 1):
            depth = vdepth.clip_frames(state, clip_seconds, overlap_frames, number_of_clips, shot, limit)
        frames, audio, has_sound, pix, c = build_clip(state, clip_seconds, overlap_frames, number_of_clips, shot, limit)
        size = c["size"]
        def load(file):                                # a saved mask's pixels for this clip (None = the latent mask)
            if file is None or file == state.get("mask"):
                return pix
            got = clip_mask_pixels(state, c["a"], c["real"], c["info"], limit, file=file)
            return None if got is None else fit_length(got, L)

        cells = hard = None
        counts = latent_counts(L)
        if pix is not None:
            cells, hard, counts = mask_cells(state, pix, size, L)
            if not bool(hard.any()) or not bool(cells.any()):       # nothing masked, or strength 0
                cells = hard = None
        mask = cells_to_frames(cells, counts, size, L) if cells is not None else torch.zeros((L, size[1], size[0]), dtype=torch.float32)
        if depth is not None:
            masked = depth
        else:
            masked = paint_fills(frames, video_areas(state, load, size, L))
        av, note = None, ""
        if output_wired(prompt, unique_id, 3):
            if video_vae == "none":
                raise ValueError(f"{WHO}: the av_latent output is connected, but no video VAE is picked. "
                                 "Pick the H3 video VAE in the node's video_vae box.")
            key = [file_stamp(state["file"]), round(c["a"], 4), L, size, state.get("crop"), bool(state.get("mirror")),
                   int(state.get("rotate") or 0), video_vae, audio_vae]
            av, kept_sound = encode_clip(video_vae, audio_vae, frames, audio, has_sound, cells, key)
            note = (f", latent: {float(cells.mean()):.0%} of the picture re-made" if cells is not None
                    else ", latent: no mask on this clip, so the whole picture is kept") + \
                   (", sound kept" if kept_sound else ", sound made fresh")
        print(f"[{WHO}] shot {shot} ({how}) -> clip {shot} of {len(c['clips'])}: {c['s']:.2f}-{c['e']:.2f}s of the kept "
              f"video, {L} frames at {size[0]}x{size[1]}" + (f", last {c['pad']:.2f}s holds the last frame" if c["pad"] > 0.005 else "")
              + (", modified_video: depth map" + (f" with {k} adjustment{'s' if k > 1 else ''}" if (k := len(vdepth.adjustments(state))) else "") if depth is not None else "") + note + f" ({time.perf_counter() - t:.1f}s)")
        return {"ui": {"geiru_shot": [shot], "geiru_wired": [wired]},
                "result": (make_video(frames, audio if has_sound else None), make_video(masked, audio if has_sound else None), L, av, mask)}


# ---------------------------------------------------------------- writing video files
def write_video(path, chunks, size, audio=None):
    """Write an mp4 at 24 fps from an iterator of float [n, H, W, 3] chunks, with stereo sound when given."""
    import av
    w, h = size[0] // 2 * 2, size[1] // 2 * 2
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".part.mp4"
    with av.open(tmp, "w") as c:
        vs = c.add_stream("libx264", rate=FPS)
        vs.width, vs.height, vs.pix_fmt = w, h, "yuv420p"
        vs.options = {"crf": "16", "preset": "medium"}
        ast = None
        if audio is not None and audio["waveform"].numel():
            sr = int(audio["sample_rate"])
            ast = c.add_stream("aac", rate=sr)
        for chunk in chunks:
            arr = (chunk[:, :h, :w].clamp(0, 1) * 255.0 + 0.5).to(torch.uint8).cpu().numpy()
            for f in arr:
                for p in vs.encode(av.VideoFrame.from_ndarray(f, format="rgb24")):
                    c.mux(p)
        for p in vs.encode():
            c.mux(p)
        if ast is not None:
            wave = audio["waveform"][0].float().cpu()
            if wave.shape[0] == 1:
                wave = wave.repeat(2, 1)
            arr = np.ascontiguousarray(wave[:2].numpy().astype(np.float32))
            for i in range(0, arr.shape[1], 1024 * 64):
                fr = av.AudioFrame.from_ndarray(np.ascontiguousarray(arr[:, i:i + 1024 * 64]), format="fltp", layout="stereo")
                fr.sample_rate = sr
                for p in ast.encode(fr):
                    c.mux(p)
            for p in ast.encode():
                c.mux(p)
    os.replace(tmp, path)


def _unique(path):
    base, ext = os.path.splitext(path)
    i, p = 1, path
    while os.path.exists(p):
        i += 1
        p = f"{base}_{i:03d}{ext}"
    return p


_job_lock = threading.Lock()
_job = {"running": False, "label": "", "error": None, "result": None, "done": 0, "total": 0, "id": 0}


def _start(label, fn):
    with _job_lock:
        if _job["running"]:
            return {"ok": False, "error": f"Still busy: {_job['label']}."}
        _job.update(running=True, label=label, error=None, result=None, done=0, total=0, id=_job["id"] + 1)

    def work():
        try:
            res = fn(lambda done, total: _job.update(done=done, total=total))
            _job.update(result=res)
        except Exception as e:
            import traceback
            traceback.print_exc()
            _job.update(error=str(e))
        finally:
            _job.update(running=False)
    threading.Thread(target=work, daemon=True).start()
    return {"ok": True, "started": True}


def clips_folder(split_name):
    return os.path.join(folder_paths.get_output_directory(), CLIPS_DIR, safe_name(split_name))


def masked_clip(state, frames, pix, c, limit):
    """A clip's frames with the masked areas filled in, exactly as the modified_video output gives them."""
    L, size = frames.shape[0], c["size"]

    def load(file):
        if file is None or file == state.get("mask"):
            return pix
        got = clip_mask_pixels(state, c["a"], c["real"], c["info"], limit, file=file)
        return None if got is None else fit_length(got, L)

    return paint_fills(frames, video_areas(state, load, size, L))


def split_and_save(b, progress):
    """Every clip as an mp4 with its sound, in output/prepped_video/<split_name>/. With `masked`, the clips have the
    masked areas filled in (the modified_video output) and go to output/prepped_video/<split_name>_masked/. With `depth`, their depth maps, to <split_name>_depth/."""
    state = parse_state(b.get("state"))
    masked, deep = bool(b.get("masked")), bool(b.get("depth"))
    if masked and not state.get("mask"):
        raise ValueError("There is no saved mask yet. Press Apply these Changes first.")
    limit = b.get("size_limit") != "as set in Edit"
    info = media_io.probe(state["file"])
    t0, t1 = kept_range(state, info)
    secs, ov, cnt = float(b.get("clip_seconds") or 10), int(b.get("overlap_frames") or 0), int(b.get("number_of_clips") or 0)
    clips, L = layout(t1 - t0, secs, ov, cnt)
    d = clips_folder((b.get("split_name") or "clips") + ("_depth" if deep else "_masked" if masked else ""))
    os.makedirs(d, exist_ok=True)
    out = []
    for i in range(1, len(clips) + 1):
        progress(i - 1, len(clips))
        frames, audio, has_sound, pix, c = build_clip(state, secs, ov, cnt, i, limit)
        if deep:
            frames = vdepth.clip_frames(state, secs, ov, cnt, i, limit)
        elif masked:
            frames = masked_clip(state, frames, pix, c, limit)
        fn = os.path.join(d, f"clip_{i:03d}.mp4")
        write_video(fn, (frames[k:k + 32] for k in range(0, L, 32)), c["size"], audio if has_sound else None)
        out.append(os.path.basename(fn))
    progress(len(clips), len(clips))
    with open(os.path.join(d, "split.json"), "w", encoding="utf-8") as f:
        json.dump({"source": os.path.basename(str(state["file"]).split(" [")[0]), "frames": L, "overlap": ov, "clips": out}, f)
    return {"folder": d, "count": len(out), "frames": L}


def _whole(state, limit, progress, paint=None, step=5.0):
    """The kept video in pieces of `step` seconds, as the clips are framed: yields float [n, H, W, 3]."""
    info = media_io.probe(state["file"])
    t0, t1 = kept_range(state, info)
    size = out_size(state, info, limit)
    n_steps = max(1, math.ceil((t1 - t0) / step))
    for k in range(n_steps):
        progress(k, n_steps)
        a, b = t0 + k * step, min(t1, t0 + (k + 1) * step)
        want = round(b * FPS) - round(a * FPS)
        if want <= 0:
            continue
        frames = fit_length(load_frames(state, a, b, size, info, limit), want)
        yield paint(frames, a, size) if paint else frames
    progress(n_steps, n_steps)


def export_video(b, progress):
    """The whole kept video as one file: 'base' = clean (for masking elsewhere), 'preview' = the mask drawn on it,
    'masked' = the masked area filled in, like the modified_video output, 'depth' = its depth map."""
    state = parse_state(b.get("state"))
    kind = b.get("kind") or "base"
    limit = b.get("size_limit") != "as set in Edit"
    info = media_io.probe(state["file"])
    t0, t1 = kept_range(state, info)
    size = out_size(state, info, limit)
    stem = safe_name(os.path.splitext(os.path.basename(str(state["file"]).split(" [")[0]))[0])[:60]
    path = _unique(os.path.join(folder_paths.get_output_directory(), EXPORT_DIR, f"{stem}_{'mask_preview' if kind == 'preview' else kind if kind in ('masked', 'depth') else 'base'}.mp4"))
    paint = None
    if kind == "masked":
        if not state.get("mask"):
            raise ValueError("There is no saved mask yet. Press Apply these Changes first.")

        def paint(frames, a, size):
            n = frames.shape[0]
            g = EDGE_FRAMES
            return paint_fills(frames, video_areas(state, lambda file: clip_mask_pixels(state, a - g / FPS, n + 2 * g, info, limit, file=file), size, n, pad=g))
    if kind == "preview":
        if not state.get("mask"):
            raise ValueError("There is no saved mask yet. Press Apply these Changes first.")

        def paint(frames, a, size):
            n = frames.shape[0]
            pix = clip_mask_pixels(state, a, n, info, limit)
            grow = 0.0 if layered(state) else float(state.get("mask_grow") if state.get("mask_grow") is not None else 25)
            own = resize_mask((pix > 0.5).float(), size[0], size[1])
            grown = resize_mask(grow_mask((pix > 0.5).float(), round(grow * pix.shape[-1] / size[0])), size[0], size[1])
            if state.get("mask_invert") and not layered(state):
                own, grown = 1.0 - own, 1.0 - grown
            ring = (grown - own).clamp(0, 1)[..., None]
            own = own[..., None]
            green = torch.tensor((0.11, 0.62, 0.46)).expand_as(frames)
            red = torch.tensor((0.89, 0.29, 0.29)).expand_as(frames)
            out = torch.lerp(frames, green, ring * 0.5)
            return torch.lerp(out, red, own * 0.5)
    audio = None
    if state.get("has_audio"):
        try:
            audio = media_io.extract_audio(state["file"], start=t0, end=t1)
            audio = {**audio, "waveform": to_stereo(audio["waveform"].float())}
        except Exception as e:
            print(f"[{WHO}] export: couldn't read the sound ({e}); the file is silent.")
    source = vdepth.whole(state, float(b.get("clip_seconds") or 10), int(b.get("overlap_frames") or 0), int(b.get("number_of_clips") or 0),
                          limit, progress) if kind == "depth" else _whole(state, limit, progress, paint)
    write_video(path, source, size, audio)
    return {"file": path, "width": size[0] // 2 * 2, "height": size[1] // 2 * 2, "seconds": round(t1 - t0, 2)}


# ---------------------------------------------------------------- saved edits (Save edit / Load edit)
def _sess_dir():
    d = os.path.join(folder_paths.get_input_directory(), SESS_DIR)
    os.makedirs(d, exist_ok=True)
    return d


def session_list():
    out = []
    d = _sess_dir()
    for fn in sorted(os.listdir(d)):
        if fn.endswith(".json"):
            p = os.path.join(d, fn)
            try:
                with open(p, encoding="utf-8") as f:
                    data = json.load(f)
                out.append({"name": data.get("name") or fn[:-5], "file": str((data.get("state") or {}).get("name") or ""),
                            "saved": os.path.getmtime(p), "masked": bool((data.get("state") or {}).get("mask"))})
            except Exception:
                continue
    return sorted(out, key=lambda x: -x["saved"])


def session_save(name, data, overwrite=False):
    name = str(name or "").strip()
    if not name:
        return {"ok": False, "error": "Give it a name first."}
    p = os.path.join(_sess_dir(), safe_name(name) + ".json")
    if os.path.exists(p) and not overwrite:
        return {"ok": False, "exists": True, "error": f"There is already an edit called {name}."}
    with open(p, "w", encoding="utf-8") as f:
        json.dump({"name": name, **(data if isinstance(data, dict) else {})}, f)
    return {"ok": True, "name": name}


def session_load(name):
    p = os.path.join(_sess_dir(), safe_name(name) + ".json")
    if not os.path.isfile(p):
        return {"ok": False, "error": f"The saved edit {name} is missing."}
    with open(p, encoding="utf-8") as f:
        return {"ok": True, "data": json.load(f)}


def describe(annotated):
    """What the panel needs to know about a video file."""
    info = media_io.probe(annotated)
    if not info.get("width") or not info.get("duration"):
        raise ValueError("Couldn't read that file as a video.")
    name = os.path.basename(str(annotated).split(" [")[0])
    return {"kind": "video", "file": annotated, "name": name, "width": int(info["width"]), "height": int(info["height"]),
            "duration": float(info["duration"]), "fps": float(info.get("fps") or FPS), "has_audio": bool(info.get("has_audio"))}


# ---------------------------------------------------------------- the small preview copy
# The node's own viewer is small, so it plays a small copy of the video instead of the full file (the Edit screen
# still opens the full one). The copy keeps every frame at its own time, so the playhead and masks line up. It has a
# full picture twice a second, so scrubbing is quick. Nothing sent to the model is read from it.
_pv_lock = threading.Lock()               # guards the two below
_pv_busy, _pv_failed = {}, set()          # key -> how far (0..1); keys that couldn't be made: the full video is used
_pv_turn = threading.Lock()               # one copy is made at a time


def make_preview(src, dst, progress=lambda f: None):
    """Write the small copy of `src`. Returns False when the video is already small (or HDR, whose colours a plain
    copy would get wrong): the original is used then."""
    import av
    tmp = dst + f".{os.getpid()}.part.mp4"
    try:
        with av.open(src) as c:
            if not c.streams.video:
                return False
            s = c.streams.video[0]
            s.thread_type = "AUTO"
            sar = float(s.sample_aspect_ratio or s.codec_context.sample_aspect_ratio or 1) or 1.0
            total = float(c.duration or 0) / 1e6
            sound = c.streams.audio[0] if c.streams.audio else None
            first = None                                       # times count from the start of the file, as in the browser
            t_first = float(c.start_time or 0) / 1e6
            with av.open(tmp, "w", options={"movflags": "+faststart"}) as o:
                vs = ast = rs = None
                last, n_audio, told = -1, 0, 0.0
                for pkt in c.demux([x for x in (s, sound) if x is not None]):
                    try:
                        frames = pkt.decode()
                    except av.error.InvalidDataError:          # a damaged frame: skip it, like a player does
                        continue
                    for fr in frames:
                        if fr.pts is None:
                            continue
                        t = max(0.0, float(fr.pts * fr.time_base) - t_first)
                        if isinstance(fr, av.VideoFrame):
                            if first is None:
                                first = t
                                if int(getattr(fr, "color_trc", 0) or 0) in (16, 18):
                                    return False
                                w0, h0 = fr.width * sar, fr.height
                                if min(w0, h0) <= PREVIEW_SIDE * 1.2:
                                    return False
                                k = PREVIEW_SIDE / min(w0, h0)
                                w, h = max(2, round(w0 * k / 2) * 2), max(2, round(h0 * k / 2) * 2)
                                turn = (int(round(float(getattr(fr, "rotation", 0) or 0) / 90.0)) % 4)     # quarter turns, anticlockwise
                                tw, th = (h, w) if turn % 2 else (w, h)
                                vs = o.add_stream("libx264", rate=Fraction(s.average_rate or FPS).limit_denominator(1001))
                                vs.width, vs.height, vs.pix_fmt = tw, th, "yuv420p"
                                vs.codec_context.time_base = Fraction(1, 90000)
                                vs.codec_context.thread_count = 4
                                vs.codec_context.color_primaries = vs.codec_context.color_trc = vs.codec_context.colorspace = 1    # BT.709
                                vs.codec_context.color_range = 1
                                gop = max(1, round(float(s.average_rate or FPS) / 2))
                                vs.options = {"crf": "27", "preset": "veryfast", "g": str(gop), "bf": "0", "tune": "fastdecode"}
                                if sound is not None:
                                    ast = o.add_stream("aac", rate=48000)
                                    ast.layout = "stereo"
                                    ast.bit_rate = 96000
                                    rs = av.AudioResampler(format="fltp", layout="stereo", rate=48000)
                            pts = round(t * 90000)
                            if pts <= last:
                                continue
                            last = pts
                            cs = int(getattr(fr, "colorspace", 2) or 2)
                            cs = cs if cs in (1, 5, 6, 9) else (1 if fr.height >= 720 else 5)      # untagged: what browsers assume
                            fr.colorspace = {1: 1, 5: 5, 6: 5, 9: 9}[cs]
                            if turn:
                                arr = np.ascontiguousarray(np.rot90(fr.to_ndarray(format="rgb24", width=w, height=h), turn))
                                small = av.VideoFrame.from_ndarray(arr, format="rgb24").reformat(format="yuv420p", dst_colorspace=1, dst_color_range=1)
                            else:
                                small = fr.reformat(width=w, height=h, format="yuv420p", dst_colorspace=1, dst_color_range=1)
                            small.pts, small.time_base = pts, Fraction(1, 90000)
                            small.pict_type = 0
                            for p in vs.encode(small):
                                o.mux(p)
                            if total and t / total - told > 0.02:
                                told = t / total
                                progress(min(0.99, told))
                        elif ast is not None:
                            if n_audio == 0:
                                n_audio = round(t * 48000)
                            fr.pts = None
                            for a in rs.resample(fr):
                                a.pts, a.time_base = n_audio, Fraction(1, 48000)
                                n_audio += a.samples
                                for p in ast.encode(a):
                                    o.mux(p)
                if vs is None:
                    return False
                for p in vs.encode():
                    o.mux(p)
                if ast is not None:
                    for p in ast.encode():
                        o.mux(p)
        os.replace(tmp, dst)
        return True
    finally:
        if os.path.exists(tmp):
            try:
                os.remove(tmp)
            except OSError:
                pass


def preview_video(annotated):
    """The file the node's viewer should play: {"ready": True, "file"}: the small copy, or the video itself when it
    is small already or can't be copied. {"ready": False} while the copy is being made (in the background)."""
    stamp = file_stamp(annotated)
    key = hashlib.sha1(json.dumps([stamp, PREVIEW_SIDE, 1]).encode()).hexdigest()[:20]
    folder = os.path.join(folder_paths.get_input_directory(), *PREVIEW_DIR.split("/"))
    path = os.path.join(folder, key + ".mp4")
    if os.path.isfile(path):
        try:
            os.utime(path)                                     # used just now: kept longest
        except OSError:
            pass
        return {"ready": True, "file": f"{PREVIEW_DIR}/{key}.mp4 [input]"}
    with _pv_lock:
        if key in _pv_failed:
            return {"ready": True, "file": annotated}
        if key in _pv_busy:
            return {"ready": False, "done": round(_pv_busy[key], 2)}
        _pv_busy[key] = 0.0

    def work():
        ok = False
        try:
            with _pv_turn:
                os.makedirs(folder, exist_ok=True)
                ok = make_preview(stamp[0], path, lambda f: _pv_busy.__setitem__(key, f))
                old = sorted((os.path.join(folder, f) for f in os.listdir(folder) if f.endswith(".mp4")), key=os.path.getmtime)
                for f in old[:-PREVIEW_KEEP]:
                    try:
                        os.remove(f)
                    except OSError:                            # playing in a browser right now
                        pass
        except Exception as e:
            print(f"[{WHO}] couldn't make the small preview copy ({e}); the node's viewer plays the full video.")
        with _pv_lock:
            if not ok:
                _pv_failed.add(key)
            _pv_busy.pop(key, None)
    threading.Thread(target=work, daemon=True).start()
    return {"ready": False, "done": 0}


def clear_previews(keep=()):
    """Delete the small preview copies, except those of the videos in `keep` (open on a node right now). Copies are
    made again when a video is next loaded. Only this folder is touched: no video, mask, saved edit or clip."""
    folder = os.path.join(folder_paths.get_input_directory(), *PREVIEW_DIR.split("/"))
    held, n, size, left = set(), 0, 0, 0
    for f in keep:
        try:
            held.add(hashlib.sha1(json.dumps([file_stamp(f), PREVIEW_SIDE, 1]).encode()).hexdigest()[:20] + ".mp4")
        except Exception:                                      # that video is gone: nothing to keep for it
            pass
    with _pv_lock:
        making = bool(_pv_busy)
        _pv_failed.clear()
    for f in (os.listdir(folder) if os.path.isdir(folder) else []):
        p = os.path.join(folder, f)
        if not f.endswith(".mp4") or not os.path.isfile(p) or (making and f.endswith(".part.mp4")):
            continue
        if f in held:
            left += 1
            continue
        try:
            b = os.path.getsize(p)
            os.remove(p)
            n, size = n + 1, size + b
        except OSError:                                        # being read right now
            left += 1
    dn, db = vdepth.clear_views()                              # and the small copies of the depth maps
    n, size = n + dn, size + db
    return {"ok": True, "removed": n, "mb": round(size / 1e6, 1), "kept": left}


def list_videos():
    base = folder_paths.get_input_directory()
    out = []
    for sub in ("", SUBFOLDER):
        d = os.path.join(base, sub)
        if not os.path.isdir(d):
            continue
        for fn in sorted(os.listdir(d)):
            if fn.lower().endswith(VIDEO_EXT) and os.path.isfile(os.path.join(d, fn)):
                out.append((f"{sub}/{fn}" if sub else fn) + " [input]")
    return out


vdepth.S = sys.modules[__name__]                              # the depth maps use this file's clip layout and framing


# ---------------------------------------------------------------- routes
try:
    from server import PromptServer
    from aiohttp import web
    routes = PromptServer.instance.routes

    async def _body(request):
        try:
            return await request.json()
        except Exception:
            return {}

    def _json(fn):
        async def handler(request):
            b = await _body(request)
            try:
                return web.json_response(await asyncio.to_thread(fn, b))
            except Exception as e:
                return web.json_response({"ok": False, "error": str(e)})
        return handler

    async def _mask_frame(request):
        q = request.rel_url.query
        try:
            png = await asyncio.to_thread(vmask.mask_frame_png, q.get("file", ""), int(q.get("frame", "0")), int(q.get("w", "640")))
        except Exception:
            png = None
        if png is None:
            return web.Response(status=204)
        return web.Response(body=png, content_type="image/png", headers={"Cache-Control": "max-age=600"})

    async def _mask_run(request):
        q = request.rel_url.query
        try:
            about, bits = await asyncio.to_thread(vmask.mask_run, q.get("file", ""), int(q.get("frame", "0")))
        except Exception:
            return web.Response(status=404)
        return web.Response(body=bits, content_type="application/octet-stream",
                            headers={"Cache-Control": "no-store", "X-Geiru-Mask": json.dumps(about)})

    async def _depth_frame(request):
        q = request.rel_url.query
        try:
            jpg = await asyncio.to_thread(vdepth.frame_jpg, q.get("key", ""), q.get("file", ""), int(q.get("i", "0")))
        except Exception:
            jpg = None
        if jpg is None:
            return web.Response(status=204)
        return web.Response(body=jpg, content_type="image/jpeg", headers={"Cache-Control": "max-age=600"})

    async def _depth_look(request):
        b = await _body(request)
        try:
            jpg = await asyncio.to_thread(vdepth.look_jpg, b)
        except Exception as e:
            return web.json_response({"ok": False, "error": str(e)})
        if jpg is None:
            return web.Response(status=204)
        return web.Response(body=jpg, content_type="image/jpeg", headers={"Cache-Control": "no-store"})

    routes.get(ROUTE + "/mask_frame")(_mask_frame)
    routes.get(ROUTE + "/mask_run")(_mask_run)
    routes.get(ROUTE + "/depth_frame")(_depth_frame)
    routes.post(ROUTE + "/sam")(_json(lambda b: vmask.keep_sam(b.get("keep"))))
    routes.post(ROUTE + "/depth_info")(_json(vdepth.info))
    routes.post(ROUTE + "/depth_look")(_depth_look)
    routes.post(ROUTE + "/depth_hist")(_json(vdepth.look_hist))
    routes.post(ROUTE + "/depth_look_copy")(_json(vdepth.look_copy))
    routes.get(ROUTE + "/depth_status")(_json(lambda b: vdepth.status()))
    routes.post(ROUTE + "/depth_delete")(_json(lambda b: vdepth.delete(parse_state(b.get("state")))))
    routes.post(ROUTE + "/describe")(_json(lambda b: {"ok": True, "item": describe(str(b.get("file") or ""))}))
    routes.post(ROUTE + "/preview")(_json(lambda b: {"ok": True, **preview_video(str(b.get("file") or ""))}))
    routes.post(ROUTE + "/clear_previews")(_json(lambda b: clear_previews([str(f) for f in (b.get("keep") or [])])))
    routes.get(ROUTE + "/videos")(_json(lambda b: {"ok": True, "files": list_videos()}))
    routes.post(ROUTE + "/layout")(_json(lambda b: (lambda st: (lambda t: {
        "ok": True, "kept": [t[0], t[1]], "size": out_size(st, None, b.get("size_limit") != "as set in Edit"),
        "frames": clip_frames(float(b.get("clip_seconds") or 10)),
        "clips": [[round(s, 4), round(e, 4), round(p, 4)] for s, e, p in layout(
            t[1] - t[0], float(b.get("clip_seconds") or 10), int(b.get("overlap_frames") or 0), int(b.get("number_of_clips") or 0))[0]]})(
        kept_range(st)))(parse_state(b.get("state")))))
    routes.post(ROUTE + "/mask_compose")(_json(lambda b: {"ok": True, "mask": vmask.compose_layers(
        str(b.get("clip") or ""), b.get("layers") or [], float(b.get("start") or 0), float(b.get("end") or 0),
        fill=bool(b.get("fill")), rotate=int(b.get("rotate") or 0), frame_w=float(b.get("frame_w") or 0), whole=b.get("whole"))}))
    routes.post(ROUTE + "/alpha")(_json(lambda b: {"ok": True, "mask": vmask.alpha_mask(
        str(b.get("clip") or ""), str(b.get("alpha") or ""), float(b.get("start") or 0), float(b.get("end") or 0),
        rotate=int(b.get("rotate") or 0), mirror=bool(b.get("mirror")), crop=b.get("crop"), invert=bool(b.get("invert")),
        threshold=float(b.get("threshold") or 0.5), grow=int(b.get("grow") or 0))}))
    routes.post(ROUTE + "/split")(_json(lambda b: _start("saving the depth clips" if b.get("depth") else "saving the masked clips" if b.get("masked") else "splitting and saving the clips", lambda p: split_and_save(b, p))))
    routes.post(ROUTE + "/export")(_json(lambda b: _start(
        "saving the mask preview" if b.get("kind") == "preview" else "exporting the masked video" if b.get("kind") == "masked" else "exporting the depth video" if b.get("kind") == "depth" else "exporting the video", lambda p: export_video(b, p))))
    routes.get(ROUTE + "/job")(_json(lambda b: {"ok": True, **{k: _job[k] for k in ("running", "label", "error", "result", "done", "total")}}))
    routes.post(ROUTE + "/clips_saved")(_json(lambda b: {"ok": True, "exists": os.path.isdir(clips_folder(b.get("split_name") or "clips")),
                                                        "folder": clips_folder(b.get("split_name") or "clips")}))

    def _path(b):
        d = os.path.realpath(clips_folder(b.get("split_name") or "clips"))
        if not os.path.isdir(d):
            return {"ok": False, "error": "That folder doesn't exist yet."}
        return {"ok": True, "path": d}
    routes.post(ROUTE + "/clips_path")(_json(_path))
    routes.get(ROUTE + "/sessions")(_json(lambda b: {"ok": True, "sessions": session_list()}))
    routes.post(ROUTE + "/session_save")(_json(lambda b: session_save(b.get("name"), b.get("data"), bool(b.get("overwrite")))))
    routes.post(ROUTE + "/session_load")(_json(lambda b: session_load(b.get("name"))))
except Exception as _e:                                       # no server (tests): the nodes still import
    print(f"[{WHO}] routes not registered: {_e}")


NODE_CLASS_MAPPINGS = {
    "GeiruVideoSplitter": GeiruVideoSplitter,
    **vmask.NODE_CLASS_MAPPINGS,
    **vdepth.NODE_CLASS_MAPPINGS,
}
NODE_DISPLAY_NAME_MAPPINGS = {
    "GeiruVideoSplitter": "Geiru Video Splitter",
    **vmask.NODE_DISPLAY_NAME_MAPPINGS,
    **vdepth.NODE_DISPLAY_NAME_MAPPINGS,
}
