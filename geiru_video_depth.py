"""Geiru Video Splitter: depth maps of the clips.

The depth is made by H3Depth by Rowan3D (Rowan0306), https://github.com/Rowan3D/H3Depth (GPL-3.0), which has to be
installed. None of his code is copied here: his model loader and his run_depth() are used as they are.

- Clips next to each other are made in ONE pass (his windows hand over to each other, so the brightness stays steady),
  and the pass is saved in pieces that end where a clip ends. A finished clip is on disk right away, so a stop or a
  crash only loses the clip being made.
- input/geiru_video/depth/<key>/ holds the pieces of one framing of one video: 10-bit H.264 (full size), and next to
  each piece a small 8-bit copy, for the browser. The key is made from the video file, crop, turn, mirror, depth size
  and motion detail, so going back to an earlier crop finds its depth again.
- A frame's place is its time in the video file x 24, so the clip length and the overlap can change without a rebuild.
- Nothing is held in memory: frames are read, turned into depth and written a few at a time.
"""
import contextlib
import gc
import hashlib
import inspect
import json
import logging
import math
import os
import re
import shutil
import sys
import threading
import time
import types
from fractions import Fraction

import numpy as np
import torch
import torch.nn.functional as F

import folder_paths
import comfy.model_management as mm

from . import geiru_media_io as media_io

FPS = 24
WHO = "Geiru Video Splitter"
PACK = "https://github.com/Rowan3D/H3Depth"
DEPTH_DIR = "geiru_video/depth"           # in ComfyUI's input folder
NODE_ID = "GeiruVideoDepth"
DETAIL = {"auto": 0, "4": 4, "2": 2, "1": 1}                            # H3Depth's frames per latent
SLOWER = {"auto": 1.0, "4": 1.0, "2": 1.9, "1": 3.4}
SIZES = ("same", "smaller")
WINDOW, CONTEXT, HANDOVER, SEED = 124, 12, 5, 42                        # H3Depth's own defaults
SMALL_SIDE = 360                          # the browser copy's short side
READ_STEP = 48                            # frames read from the video at a time

S = None                                  # geiru_video_splitter, set by it (the two files use each other)
_lock = threading.RLock()                 # guards the index files
_status = {"job": "", "state": "idle"}    # the build that runs now, or the last one


# ---------------------------------------------------------------- settings, sizes, places
def settings_of(state):
    d = state.get("depth") if isinstance(state.get("depth"), dict) else {}
    models = d.get("models") if isinstance(d.get("models"), dict) else {}
    return {"size": d.get("size") if d.get("size") in SIZES else "same",
            "detail": str(d.get("detail")) if str(d.get("detail")) in DETAIL else "auto",
            "invert": bool(d.get("invert")),
            "models": {k: str(models[k]) for k in ("unet", "lora", "head", "vae") if models.get(k)}}


def depth_size(size, how):
    """The depth map's (width, height) for clips of `size`: the same, or about half the pixels. Steps of 32."""
    if how != "smaller":
        return tuple(size)
    return tuple(max(32, round(v * math.sqrt(0.5) / 32) * 32) for v in size)


def _root():
    return os.path.join(folder_paths.get_input_directory(), *DEPTH_DIR.split("/"))


def _about(state, info, limit):
    s = settings_of(state)
    size = S.out_size(state, info, limit)
    crop = S.framing_crop(state, info, limit)
    return {"stamp": S.file_stamp(state["file"]), "crop": [round(crop[k], 5) for k in "xywh"],
            "mirror": bool(state.get("mirror")), "rotate": int(state.get("rotate") or 0) % 360,
            "size": list(depth_size(size, s["size"])), "detail": s["detail"],
            "models": {k: s["models"][k] for k in ("lora", "head") if k in s["models"]}}


def _key(about):
    return hashlib.sha1(json.dumps(about, sort_keys=True).encode()).hexdigest()[:16]


def _index(key):
    try:
        with open(os.path.join(_root(), key, "depth.json"), encoding="utf-8") as f:
            d = json.load(f)
        d["pieces"] = [p for p in d.get("pieces") or [] if os.path.isfile(os.path.join(_root(), key, p["file"]))]
        return d
    except Exception:
        return {"about": {}, "pieces": []}


def _add_piece(key, about, piece):
    with _lock:
        d = _index(key)
        d["about"] = about
        d["pieces"].append(piece)
        # what this pass has made again is not needed twice: an older piece that lies wholly inside it goes
        mine = [p for p in d["pieces"] if p["pass"] == piece["pass"]]
        a, b = min(p["at"] for p in mine), max(p["at"] + p["n"] for p in mine)
        gone = [p for p in d["pieces"] if p["pass"] != piece["pass"] and p["at"] >= a - 0.5 and p["at"] + p["n"] <= b + 0.5]
        d["pieces"] = [p for p in d["pieces"] if p not in gone]
        path = os.path.join(_root(), key, "depth.json")
        with open(path + ".part", "w", encoding="utf-8") as f:
            json.dump(d, f)
        os.replace(path + ".part", path)
        for p in gone:
            for f in (p["file"], p["file"][:-4] + "_small.mp4"):
                with contextlib.suppress(OSError):
                    os.remove(os.path.join(_root(), key, f))


def _others(stamp, key):
    """The indexes of this video's other framings (another crop, size or setting)."""
    out = []
    for k in (os.listdir(_root()) if os.path.isdir(_root()) else []):
        if k != key and os.path.isfile(os.path.join(_root(), k, "depth.json")):
            d = _index(k)
            if d["about"].get("stamp") == stamp:
                out.append((k, d))
    return out


# ---------------------------------------------------------------- which clips there are, and which are built
def clip_spans(state, info, seconds, overlap, count):
    """Each clip as [first, frames]: its first frame's place (seconds in the file x 24) and how many frames of the kept
    video it has (the last clip's held frames are not counted)."""
    t0, t1 = S.kept_range(state, info)
    clips, L = S.layout(t1 - t0, seconds, overlap, count)
    out = []
    for s, e, _pad in clips:
        a, b = t0 + s, min(t0 + e, t1)
        out.append([a * FPS, min(L, round((b - a) * FPS)) if b > a else 0])
    return out, L


def _offset(piece, first):
    """How many frames into the piece `first` is, or None when the piece's frames fall between this clip's frames."""
    d = first - piece["at"]
    return round(d) if abs(d - round(d)) < 0.06 else None


def find(pieces, first, n):
    """The parts of the saved pieces that make up a clip: [(piece, from, to)], or None when some of it is missing.
    A pass that has the whole clip comes first (newest first), so a clip isn't mixed from two passes unless it has to be."""
    if n <= 0:
        return None
    passes = {}
    for p in pieces:
        passes.setdefault(p["pass"], []).append(p)
    order = sorted(passes.values(), key=lambda ps: -max(p["made"] for p in ps))
    for group in [*order, sorted(pieces, key=lambda p: -p["made"])]:
        out, at = [], 0
        while at < n:
            best = None
            for p in group:
                o = _offset(p, first)
                if o is None or not (0 <= o + at < p["n"]):
                    continue
                best = (p, o + at, min(p["n"], o + n))
                break
            if best is None:
                break
            out.append(best)
            at += best[2] - best[1]
        if at >= n:
            return out
    return None


def _was_built(d, first, n):
    """Most of this clip has depth in there, but made for another framing or start (a neighbour's overlap doesn't count)."""
    got = set()
    for p in d["pieces"]:
        got.update(range(max(0, round(p["at"] - first)), min(n, round(p["at"] - first) + p["n"])))
    return len(got) > n * 0.6


def look(state, seconds, overlap, count, limit):
    """(about, key, spans, frames per clip, status per clip, the parts per clip)."""
    info = media_io.probe(state["file"])
    about = _about(state, info, limit)
    key = _key(about)
    here, others = _index(key), None
    spans, L = clip_spans(state, info, seconds, overlap, count)
    status, parts = [], []
    for first, n in spans:
        got = find(here["pieces"], first, n)
        parts.append(got)
        if got:
            status.append("built")
            continue
        if others is None:
            others = [d for _k, d in _others(about["stamp"], key)]
            moved = [p for p in here["pieces"] if _offset(p, spans[0][0]) is None]        # same framing, but the start was moved
            others.append({"pieces": moved})
        status.append("past" if n <= 0 else "stale" if any(_was_built(d, first, n) for d in others) else "none")
    return about, key, spans, L, status, parts


# ---------------------------------------------------------------- writing and reading the pieces
class _Encoder:
    """One video file, grey frames in. deep: 10-bit, full range (what the node sends out); else the small 8-bit copy,
    a full picture every frame so it can be cut anywhere."""

    def __init__(self, path, w, h, deep):
        import av
        self.path, self.deep, self.w, self.h, self.n = path, deep, w, h, 0
        for fmt in (("gray10le", "yuv420p10le") if deep else ("yuv420p",)):
            self.c = av.open(path, "w", format="mp4")
            try:
                s = self.c.add_stream("libx264", rate=FPS)
                s.width, s.height, s.pix_fmt = w, h, fmt
                cc = s.codec_context
                cc.color_primaries = cc.color_trc = cc.colorspace = 1
                cc.color_range = 2 if deep else 1
                s.options = ({"crf": "10", "preset": "medium", "g": "24", "bf": "0"} if deep
                             else {"crf": "26", "preset": "veryfast", "g": "1", "bf": "0"})
                cc.open()
                self.s, self.fmt = s, fmt
                return
            except Exception as e:
                err = e
                with contextlib.suppress(Exception):
                    self.c.close()
        raise RuntimeError(f"{WHO}: this ComfyUI can't write the depth file ({err}).")

    def put(self, g):
        """g: uint16 [h, w] (deep, 0..1023) or uint8 [h, w] (small, already 16..235)."""
        import av
        f = av.VideoFrame(self.w, self.h, self.fmt)
        for i, plane in enumerate(f.planes):
            step = plane.line_size // (2 if self.deep else 1)
            a = np.frombuffer(plane, dtype="<u2" if self.deep else np.uint8).reshape(plane.height, step)
            a.setflags(write=True) if not a.flags.writeable else None
            if i == 0:
                a[:, :self.w] = g
            else:
                a[:] = 512 if self.deep else 128
        f.pts, f.time_base = self.n, Fraction(1, FPS)
        self.n += 1
        for p in self.s.encode(f):
            self.c.mux(p)

    def close(self):
        for p in self.s.encode():
            self.c.mux(p)
        self.c.close()

    def drop(self):
        with contextlib.suppress(Exception):
            self.c.close()
        with contextlib.suppress(OSError):
            os.remove(self.path)


class _Pieces:
    """Takes H3Depth's frames as they are finished and saves them in pieces. It stands in for his VideoWriter."""

    def __init__(self, folder, key, about, first, total, ends, on_piece):
        self.folder, self.key, self.about, self.first, self.total = folder, key, about, first, total
        self.ends, self.on_piece = sorted({min(e, total) for e in ends} | {total}), on_piece
        self.pas, self.n, self.start, self.enc, self.last = f"{int(time.time() * 1000):x}", 0, 0, None, None

    def _open(self):
        self.stem = f"p{self.pas}_{self.start:06d}"
        h, w = self.last.shape
        k = min(1.0, SMALL_SIDE / min(w, h))
        self.small = (max(2, round(w * k / 2) * 2), max(2, round(h * k / 2) * 2))
        self.enc = [_Encoder(os.path.join(self.folder, self.stem + ".part"), w, h, True)]
        self.enc.append(_Encoder(os.path.join(self.folder, self.stem + "_small.part"), *self.small, False))

    def put(self, g16):
        if self.n >= self.total:
            return
        self.last = g16
        if self.enc is None:
            self._open()
        self.enc[0].put(((g16.astype(np.uint32) * 1023 + 32767) // 65535).astype(np.uint16))
        t = torch.from_numpy(g16.astype(np.float32))[None, None] / 65535.0
        t = F.interpolate(t, size=(self.small[1], self.small[0]), mode="area")[0, 0]
        self.enc[1].put((16.0 + 219.0 * t + 0.5).to(torch.uint8).numpy())
        self.n += 1
        if self.n == self.ends[0]:
            self.ends.pop(0)
            self._finish()

    def _finish(self):
        for e in self.enc:
            e.close()
        os.replace(self.enc[1].path, os.path.join(self.folder, self.stem + "_small.mp4"))
        os.replace(self.enc[0].path, os.path.join(self.folder, self.stem + ".mp4"))
        self.enc = None
        _add_piece(self.key, self.about, {"file": self.stem + ".mp4", "pass": self.pas, "at": self.first + self.start,
                                          "n": self.n - self.start, "made": time.time()})
        self.start = self.n
        self.on_piece(self.n)

    def close(self):
        if self.last is None:
            raise RuntimeError(f"{WHO}: H3Depth gave back no frames.")
        if self.n < self.total:
            print(f"[{WHO}] depth: got {self.n} of {self.total} frames; the last one is held for the rest")
        while self.n < self.total:
            self.put(self.last)

    def abort(self):
        for e in self.enc or []:
            e.drop()
        self.enc = None


class _Frames:
    """The kept video's frames, framed like the clips, a few at a time. It stands in for H3Depth's FrameReader, so no
    copy of the video is written for it."""

    def __init__(self, state, info, limit, first, total, size, on_read):
        self.state, self.info, self.limit, self.first, self.total, self.size = state, info, limit, first, total, size
        self.t1 = S.kept_range(state, info)[1]
        self.n, self.buf, self.at, self.on_read = 0, None, 0, on_read

    def read(self):
        if self.n >= self.total:
            return None
        mm.throw_exception_if_processing_interrupted()
        if self.buf is None or self.at >= len(self.buf):
            want = min(READ_STEP, self.total - self.n)
            a = (self.first + self.n) / FPS
            fr = S.load_frames(self.state, a, min(self.t1, a + want / FPS), self.size, self.info, self.limit)
            self.buf = (S.fit_length(fr, want).clamp(0, 1) * 255.0 + 0.5).to(torch.uint8).cpu().numpy()
            self.at = 0
        f = self.buf[self.at]
        self.at += 1
        self.n += 1
        self.on_read(self.n)
        return f

    def close(self):
        self.buf = None


def _grey(frame):
    """A decoded frame's brightness, 0..1 (float32 [h, w])."""
    p = frame.planes[0]
    ten = "10" in frame.format.name
    a = np.frombuffer(p, dtype="<u2" if ten else np.uint8).reshape(frame.height, p.line_size // (2 if ten else 1))[:, :frame.width]
    return a.astype(np.float32) / (1023.0 if ten else 255.0)


def read_part(path, a, b):
    """Frames a..b (b not included) of a piece, one at a time."""
    import av
    with av.open(path) as c:
        s = c.streams.video[0]
        s.thread_type = "AUTO"
        if a:
            c.seek(int(a / FPS / s.time_base), stream=s, backward=True)
        for fr in c.decode(s):
            i = round(float(fr.pts * s.time_base) * FPS)
            if i < a:
                continue
            if i >= b:
                return
            yield _grey(fr)


def frames_of(key, parts, invert):
    for p, a, b in parts:
        for g in read_part(os.path.join(_root(), key, p["file"]), a, b):
            yield 1.0 - g if invert else g


def clip_frames(state, seconds, overlap, count, shot, limit):
    """One clip's depth as float [L, H, W, 3] at the clip's size, from disk. Raises with a plain message when it isn't
    built. Returns None when there is no such clip (the caller's own error says that better)."""
    _about_, key, spans, L, status, parts = look(state, seconds, overlap, count, limit)
    if not 1 <= shot <= len(spans):
        return None
    if not parts[shot - 1]:
        raise ValueError(f"{WHO}: clip {shot}'s depth map " + ("needs a rebuild (the crop, size, start or depth settings changed)."
                         if status[shot - 1] == "stale" else "isn't built yet.") +
                         " Press Depth on the node and build it, or set modified_video output to masked video.")
    w, h = S.out_size(state, None, limit)
    out, i = torch.empty((L, h, w, 3), dtype=torch.float32), 0
    for g in frames_of(key, parts[shot - 1], settings_of(state)["invert"]):
        t = torch.from_numpy(g)
        if tuple(t.shape) != (h, w):
            t = F.interpolate(t[None, None], size=(h, w), mode="bilinear", align_corners=False)[0, 0].clamp(0, 1)
        out[i] = t[..., None]
        i += 1
    if i == 0:
        raise ValueError(f"{WHO}: clip {shot}'s depth file couldn't be read. Build it again.")
    if i < L:
        out[i:] = out[i - 1].clone()                 # the last clip holds its last frame, like its picture
    return out


def whole(state, seconds, overlap, count, limit, progress, chunk=32):
    """The depth of the whole kept video, in chunks of float [n, H, W, 3] (for the export)."""
    info = media_io.probe(state["file"])
    about = _about(state, info, limit)
    key = _key(about)
    t0, t1 = S.kept_range(state, info)
    total = round((t1 - t0) * FPS)
    segs = _segments(*look(state, seconds, overlap, count, limit)[1:3], None)
    if not segs or sum(b - a for _p, a, b, _at in segs) < total - 1:
        raise ValueError("Some of the kept video has no depth yet. Build all the clips first.")
    inv, buf, n = settings_of(state)["invert"], [], 0
    size = S.out_size(state, info, limit)
    for g in frames_of(key, [(p, a, b) for p, a, b, _at in segs], inv):
        buf.append(torch.from_numpy(g))
        n += 1
        if len(buf) == chunk or n == total:
            x = torch.stack(buf)
            if tuple(x.shape[1:]) != (size[1], size[0]):
                x = F.interpolate(x[:, None], size=(size[1], size[0]), mode="bilinear", align_corners=False)[:, 0].clamp(0, 1)
            yield x[..., None].expand(-1, -1, -1, 3)
            buf = []
            progress(n, total)
        if n >= total:
            break


# ---------------------------------------------------------------- the browser's small copy
def _segments(key, spans, parts):
    """What to show where: [(piece, from, to, place)] in order. Each clip shows its own depth up to where the next one
    starts."""
    if parts is None:
        ps = _index(key)["pieces"]
        parts = [find(ps, a, n) for a, n in spans]
    out = []
    for i, ((first, n), got) in enumerate(zip(spans, parts)):
        if not got:
            continue
        upto = n
        if i + 1 < len(spans) and parts[i + 1]:
            upto = min(n, round(spans[i + 1][0] - first))
        at = 0
        for p, a, b in got:
            b = min(b, a + upto - at)
            if b > a:
                out.append((p, a, b, first + at))
                at += b - a
    return out


def small_copy(key, segs):
    """One small video of everything that is built, put together from the pieces' small copies without encoding again.
    Returns its annotated name (or None) and the place its first frame is at."""
    if not segs:
        return None, 0.0
    import av
    folder = os.path.join(_root(), key)
    name = "view_" + hashlib.sha1(json.dumps([[p["file"], a, b, round(at, 2)] for p, a, b, at in segs]).encode()).hexdigest()[:12] + ".mp4"
    path, base = os.path.join(folder, name), segs[0][3]
    with _lock:
        if not os.path.isfile(path):
            tmp, out, os_ = path + ".part", None, None
            try:
                out = av.open(tmp, "w", format="mp4", options={"movflags": "+faststart"})
                for p, a, b, at in segs:
                    with av.open(os.path.join(folder, p["file"][:-4] + "_small.mp4")) as c:
                        s = c.streams.video[0]
                        if os_ is None:
                            os_ = out.add_stream_from_template(s) if hasattr(out, "add_stream_from_template") else out.add_stream(template=s)
                        for pk in c.demux(s):
                            if pk.pts is None:
                                continue
                            i = round(float(pk.pts * s.time_base) * FPS)
                            if a <= i < b:
                                pk.stream = os_
                                pk.time_base = Fraction(1, FPS)
                                pk.pts = pk.dts = round(at - base) + i - a
                                pk.duration = 1
                                out.mux(pk)
                out.close()
                out = None
                os.replace(tmp, path)
            finally:
                if out is not None:
                    with contextlib.suppress(Exception):
                        out.close()
                with contextlib.suppress(OSError):
                    os.remove(tmp)
            for f in os.listdir(folder):               # the ones from before
                if f.startswith("view_") and f != name:
                    with contextlib.suppress(OSError):
                        os.remove(os.path.join(folder, f))
    return f"{DEPTH_DIR}/{key}/{name} [input]", base


def frame_jpg(key, file, i):
    """One frame of a piece at full size, for a paused picture."""
    import io
    from PIL import Image
    if not re.fullmatch(r"[0-9a-f]{16}", key or "") or not re.fullmatch(r"p[0-9a-f]+_\d+\.mp4", file or ""):
        return None
    for g in read_part(os.path.join(_root(), key, file), i, i + 1):
        out = io.BytesIO()
        Image.fromarray((g * 255.0 + 0.5).astype(np.uint8), "L").save(out, "JPEG", quality=90)
        return out.getvalue()
    return None


# ---------------------------------------------------------------- disk space
def _video_dirs(stamp):
    return [k for k in (os.listdir(_root()) if os.path.isdir(_root()) else [])
            if re.fullmatch(r"[0-9a-f]{16}", k) and _index(k)["about"].get("stamp") == stamp]


def _bytes(k):
    d = os.path.join(_root(), k)
    return sum(os.path.getsize(os.path.join(d, f)) for f in os.listdir(d) if os.path.isfile(os.path.join(d, f)))


def delete(state):
    """Delete this video's depth files (all its framings). Only folders in input/geiru_video/depth/ are touched."""
    if _status.get("state") == "running":
        return {"ok": False, "error": "Depth is being built right now. Stop it first."}
    n, left = 0, 0
    with _lock:
        for k in _video_dirs(S.file_stamp(state["file"])):
            n += _bytes(k)
            with contextlib.suppress(OSError):
                os.remove(os.path.join(_root(), k, "depth.json"))
            shutil.rmtree(os.path.join(_root(), k), ignore_errors=True)
            left += os.path.isdir(os.path.join(_root(), k))
    return {"ok": True, "mb": round(n / 1e6, 1), "left": left}


def clear_views():
    """Delete the small put-together copies (Clear cache). They are made again when needed; the depth stays."""
    n = size = 0
    with _lock:
        for k in (os.listdir(_root()) if os.path.isdir(_root()) else []):
            d = os.path.join(_root(), k)
            for f in (os.listdir(d) if os.path.isdir(d) else []):
                if f.startswith("view_"):
                    p = os.path.join(d, f)
                    with contextlib.suppress(OSError):
                        b = os.path.getsize(p)
                        os.remove(p)
                        n, size = n + 1, size + b
    return n, size


# ---------------------------------------------------------------- the time it takes
def _speed_file():
    return os.path.join(_root(), "speed.json")


def _guess(frames, size, detail):
    """Seconds, from Roy's runs on an RTX 5090 (1.3 s a frame at 736x1312, 0.44 s at 576x1024)."""
    return frames * 1.3 * (size[0] * size[1] / 965632) ** 2.2 * SLOWER[detail]


def _speed():
    """How this computer compares with that guess: 1 = the same. None until something was built here."""
    try:
        with open(_speed_file(), encoding="utf-8") as f:
            return float(json.load(f)["k"])
    except Exception:
        return None


# ---------------------------------------------------------------- the models
def _pack():
    """H3Depth's loader class and the module of his that makes the depth."""
    import nodes
    cls = nodes.NODE_CLASS_MAPPINGS.get("H3DepthModelLoader")
    if cls is None:
        raise RuntimeError(f"The H3Depth pack by Rowan3D is not installed. Put {PACK} in custom_nodes and restart ComfyUI.")
    mod = sys.modules.get(cls.__module__)
    long_video = getattr(mod, "long_video", None)
    want = {"pipe", "src", "long_side", "window_frames", "ctx_latents", "seed", "out_path", "progress", "blend", "per_latent"}
    if long_video is None or not hasattr(long_video, "video_io") or not want <= set(inspect.signature(long_video.run_depth).parameters):
        raise RuntimeError("This version of H3Depth works differently from the one this node was made for. Look for an update of this node.")
    return cls, long_video


def model_lists():
    """The files to choose from and the ones picked by default, from his loader's own lists."""
    try:
        cls, _ = _pack()
    except RuntimeError as e:
        return {"error": str(e), "lists": {}, "picked": {}, "fast": False}
    req = cls.INPUT_TYPES()["required"]
    out = {"error": "", "lists": {}, "picked": {}, "fast": "fast_decoder" in inspect.signature(cls.load).parameters}
    for k, name in (("unet", "unet_name"), ("lora", "lora_name"), ("head", "depth_head"), ("vae", "vae_name")):
        names = [n for n in list(req[name][0]) if isinstance(n, str) and not n.startswith("(")]
        if k == "vae":
            names = [n for n in names if "audio" not in n.lower()]
        pick = req[name][1].get("default")
        if k == "vae" and (pick not in names or "int8" in str(pick).lower()):
            pick = next((n for n in names if "minimax" in n.lower() and "int8" not in n.lower()), pick if pick in names else None)
        if k == "unet" and "ref2va" not in str(pick).lower():
            pick = None
        if k == "lora" and "depth" not in str(pick).lower():
            pick = None
        if k == "vae" and "h3" not in str(pick).lower() and "minimax" not in str(pick).lower():
            pick = None
        out["lists"][k], out["picked"][k] = names, pick if pick in names else None
    return out


@contextlib.contextmanager
def _exact_vae_attention():
    """While H3Depth runs, the H3 video VAE uses PyTorch's own attention. With --use-sage-attention ComfyUI gives the VAE
    decoder Sage Attention (an INT8 approximation), and the depth head reads that decoder's hidden states, which then
    turn into NaN. Everything is put back afterwards; quantized layers are left as they are."""
    try:
        import comfy.ldm.minimax.vae as h3vae
        import comfy.ops
        from comfy.ldm.modules.attention import attention_pytorch
        cls = h3vae.Attention
    except Exception:
        yield
        return
    original = cls.attention

    def attention(self, query, key, value):
        if isinstance(self.to_qkv.weight, getattr(comfy.ops, "QuantizedTensor", ())):
            return original(self, query, key, value)
        return torch.nan_to_num(attention_pytorch(query, key, value, self.heads, skip_reshape=True))

    cls.attention = attention
    try:
        yield
    finally:
        cls.attention = original


def _not_lcm(record):
    return "lora key not loaded: h3_lcm." not in record.getMessage()


@contextlib.contextmanager
def _quiet_lcm():
    """The depth LoRA's file also holds four h3_lcm weights that H3Depth's loader reads by itself. ComfyUI's LoRA loader
    warns that it skips them; only those lines are hidden, any other LoRA warning still shows."""
    log = logging.getLogger()
    log.addFilter(_not_lcm)
    try:
        yield
    finally:
        log.removeFilter(_not_lcm)


@contextlib.contextmanager
def _our_files(long_video, reader, writer):
    """H3Depth reads its frames from `reader` and hands its depth to `writer`, for as long as this lasts."""
    was = long_video.video_io
    long_video.video_io = types.SimpleNamespace(FrameReader=lambda *a, **k: reader, VideoWriter=lambda *a, **k: writer)
    try:
        yield
    finally:
        long_video.video_io = was


# ---------------------------------------------------------------- building
def build(state, seconds, overlap, count, limit, picks, models, fast, job):
    """Make the depth of the picked clips (numbers from 0): clips next to each other in one pass."""
    import comfy.utils
    if not state.get("file"):
        raise ValueError("No video is loaded.")
    info = media_io.probe(state["file"])
    about, key, spans, L, status, _parts = look(state, seconds, overlap, count, limit)
    picks = sorted({int(i) for i in picks if 0 <= int(i) < len(spans) and spans[int(i)][1] > 0})
    if not picks:
        raise ValueError("Pick at least one clip to build.")
    groups = []
    for i in picks:
        if groups and groups[-1][-1] == i - 1:
            groups[-1].append(i)
        else:
            groups.append([i])
    s = settings_of(state)
    size = about["size"]
    known = model_lists()
    if known["error"]:
        raise RuntimeError(known["error"])
    use = {k: models.get(k) or known["picked"].get(k) for k in ("unet", "lora", "head", "vae")}
    labels = {"unet": "H3 Ref2VA model", "lora": "depth LoRA", "head": "depth head", "vae": "video VAE"}
    for k, v in use.items():
        if not v or v not in known["lists"][k]:
            raise ValueError(f"The {labels[k]} wasn't found. Pick it under Models on the Depth tab.")
    if "int8" in use["vae"].lower():
        raise ValueError("The int8 video VAE gives errors in the depth. Pick the fp16 one under Models on the Depth tab.")
    cls, long_video = _pack()

    def stretch(g):
        first = spans[g[0]][0]
        return first, round(spans[g[-1]][0] - first) + spans[g[-1]][1]
    total = sum(stretch(g)[1] for g in groups)
    folder = os.path.join(_root(), key)
    os.makedirs(folder, exist_ok=True)
    known_files = {f for p in _index(key)["pieces"] for f in (p["file"], p["file"][:-4] + "_small.mp4")}
    for f in os.listdir(folder):                       # left behind by a crash, or by a file that was open when it was replaced
        if f.endswith(".part") or (re.match(r"p[0-9a-f]+_\d+", f) and f not in known_files):
            with contextlib.suppress(OSError):
                os.remove(os.path.join(folder, f))
    k = _speed()
    _status.update(job=job, state="running", error="", what="Loading the depth models", clips=picks, done=[], now=picks[0],
                   frame=0, frames=spans[picks[0]][1], made=0, total=total, left=_guess(total, size, s["detail"]) * (k or 1.0))
    bar = comfy.utils.ProgressBar(total)
    pipe = None
    began = time.perf_counter()
    try:
        args = {"unet_name": use["unet"], "lora_name": use["lora"], "vae_name": use["vae"], "depth_head": use["head"],
                "text_encoder": "cached caption (no text encoder needed)", "depth_2x": "off"}
        if known["fast"]:
            args["fast_decoder"] = bool(fast)
        with _quiet_lcm():
            pipe = cls().load(**args)[0]
        t_run, before = time.perf_counter(), 0
        for g in groups:
            first, n = stretch(g)
            ends = [round(spans[i][0] - first) + spans[i][1] for i in g]

            def on_piece(at, g=g, ends=ends):
                for i, e in zip(g, ends):
                    if e <= at and i not in _status["done"]:
                        _status["done"] = _status["done"] + [i]

            def where(made, g=g, first=first):
                i = next((i for i in g if i not in _status["done"]), g[-1])
                _status.update(now=i, frame=max(0, min(spans[i][1], made - round(spans[i][0] - first))), frames=spans[i][1])

            def told(i, n_, info_=None, before=before):
                mm.throw_exception_if_processing_interrupted()
                made = writer.n
                where(made)
                _status["made"] = before + made
                if made + before:
                    _status["left"] = (time.perf_counter() - t_run) / (before + made) * (total - before - made)
                bar.update_absolute(before + made, total)
            told.phase = lambda what, *_a: _status.update(what=str(what))

            writer = _Pieces(folder, key, about, first, n, ends, on_piece)
            reader = _Frames(state, info, limit, first, n, size, lambda at: None)
            src = {"path": "", "width": size[0], "height": size[1], "size": tuple(size), "fps": str(FPS), "source_fps": str(FPS),
                   "resample": False, "start": 0.0, "duration": None, "frames_est": n, "audio": False}
            where(0)
            with _exact_vae_attention(), _our_files(long_video, reader, writer):
                long_video.run_depth(pipe, src, max(size), WINDOW, CONTEXT, SEED, "", progress=told, blend=HANDOVER,
                                     per_latent=DETAIL[s["detail"]])
            before += n
        real = (time.perf_counter() - t_run) / max(0.01, _guess(total, size, s["detail"]))
        with contextlib.suppress(Exception), open(_speed_file(), "w", encoding="utf-8") as f:
            json.dump({"k": round(real if k is None else (k + real) / 2, 3)}, f)
        _status.update(state="done", what="", left=0)
        print(f"[{WHO}] depth: clips {', '.join(str(i + 1) for i in picks)}, {total} frames at {size[0]}x{size[1]} in "
              f"{len(groups)} pass(es), {time.perf_counter() - began:.0f} s, saved in {folder}")
    except BaseException as e:
        stopped = isinstance(e, mm.InterruptProcessingException)
        _status.update(state="stopped" if stopped else "error", error="" if stopped else str(e), what="", left=0)
        raise
    finally:
        del pipe                                       # let go of his copies of H3 and the VAE
        gc.collect()
        with contextlib.suppress(Exception):
            mm.cleanup_models_gc() if hasattr(mm, "cleanup_models_gc") else None
        with contextlib.suppress(Exception):
            mm.soft_empty_cache()
    return {"clips": picks, "frames": total}


# ---------------------------------------------------------------- what the page asks for
def _args(b):
    return (float(b.get("clip_seconds") or 10), int(b.get("overlap_frames") or 0), int(b.get("number_of_clips") or 0),
            b.get("size_limit") != "as set in Edit")


def info(b):
    """Everything the node and the Depth tab show. view: also the small video to look at."""
    state = S.parse_state(b.get("state"))
    if not state.get("file"):
        return {"ok": True, "status": []}
    secs, ov, cnt, limit = _args(b)
    about, key, spans, L, status, parts = look(state, secs, ov, cnt, limit)
    inf = media_io.probe(state["file"])
    size = S.out_size(state, inf, limit)
    s = settings_of(state)
    k = _speed()
    out = {"ok": True, "status": status, "spans": [[round(a, 3), n] for a, n in spans], "frames": L, "key": key,
           "clip_size": list(size), "sizes": {h: list(depth_size(size, h)) for h in SIZES},
           "per_frame": _guess(1, about["size"], s["detail"]) * (k or 1.0), "measured": k is not None}
    if b.get("view"):
        segs = _segments(key, spans, parts)
        file, base = small_copy(key, segs)
        out.update(view=file, base=base, crop=S.framing_crop(state, inf, limit),
                   segs=[[p["file"], a, b_, round(at, 3)] for p, a, b_, at in segs])
    if b.get("models"):
        out["models"] = model_lists()
    if b.get("disk"):
        out["mb"] = round(sum(_bytes(d) for d in _video_dirs(about["stamp"])) / 1e6, 1)
    return out


def status():
    return {"ok": True, **_status}


class GeiruVideoDepth:
    CATEGORY = "Geiru Cutting Room/internal"
    DESCRIPTION = ("Used by Geiru Video Splitter's Depth tab: builds depth maps of the clips with Rowan3D's H3Depth "
                   "(https://github.com/Rowan3D/H3Depth) and saves them. You don't need to place this node yourself.")
    RETURN_TYPES = ()
    FUNCTION = "run"
    OUTPUT_NODE = True

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"data": ("STRING", {"default": "{}", "tooltip": "Set by the Depth tab."})}}

    @classmethod
    def IS_CHANGED(cls, **kw):
        return float("nan")

    def run(self, data):
        b = json.loads(data)
        secs, ov, cnt, limit = _args(b)
        state = S.parse_state(b.get("state"))
        r = build(state, secs, ov, cnt, limit, b.get("clips") or [], b.get("models") or {}, bool(b.get("fast")), str(b.get("job") or ""))
        return {"ui": {"geiru_depth": [r]}}


NODE_CLASS_MAPPINGS = {NODE_ID: GeiruVideoDepth}
NODE_DISPLAY_NAME_MAPPINGS = {NODE_ID: "Geiru Video Depth (H3Depth)"}
