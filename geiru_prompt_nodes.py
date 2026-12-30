"""Geiru prompt nodes: store and recall prompts and media across a chain or a set of windows.

    Geiru Prompt               one editor holding a prompt per window (Context Windows) or per clip (Motion Context)
    Geiru Media Loader         keeps links to the reference files each clip or window uses (files stay in input/)
    Geiru Reference To Video   stock MiniMax H3 Reference To Video, fed by the two nodes above; in Context Windows
                               mode it makes one conditioning per window, for split_conds_to_windows

Geiru Save Latent (Geiru Context Suite) writes each clip's prompt, conditioning, LoRAs and media links into the clip's
file. It reads them from these nodes by itself.

Credits
    ethanfel       H3 Prompt IDE (GPL-3.0): Geiru Prompt's editor is a renamed copy of it (web/geiru_prompt/).
                   His README credits nkxx188 (MiniMaxH3-Easy) for the reference previews and pekkAi-dev for the
                   widget width fix.
    Adudeguyman    Fantastic MiniMax H3 PromptBuilder (MIT): the Media Loader follows his loader's layout and uses
                   his media_io.py unchanged (geiru_media_io.py). Parts of his pack come from Luisa's
                   ComfyUI-MiniMaxH3Mod (MIT).
    Kijai          Context Windows Visualizer (KJNodes): the idea behind the window display.
    See also       Trent's Window Prompts (TrentNodes), a separate take on per-window prompts.
"""

import json
import os

import folder_paths

from . import geiru_media_io as media_io

CATEGORY = "Geiru Cutting Room"
REFS = "GEIRU_REFS"
PROMPT_NODE = "GeiruPrompt"
LOADER_NODE = "GeiruMediaLoader"
PICTURES, VIDEOS, AUDIOS = 9, 3, 3
MODES = ("windows", "motion")
PICTURE_EXT = ("png", "jpg", "jpeg", "webp", "bmp", "gif", "avif")
VIDEO_EXT = ("mp4", "mov", "webm", "mkv", "avi", "m4v")


# ---------------------------------------------------------------- shared helpers

def _json(text, fallback):
    try:
        value = json.loads(text or "")
    except Exception:
        return fallback
    return value if isinstance(value, type(fallback)) else fallback


def _is_link(value):
    return (isinstance(value, (list, tuple)) and len(value) == 2
            and isinstance(value[0], (str, int)) and isinstance(value[1], int))


def _find_nodes(graph, class_type):
    return [(str(k), v) for k, v in (graph or {}).items()
            if isinstance(v, dict) and v.get("class_type") == class_type]


def _prompt_state(graph, unique_id=None, input_name="prompt"):
    """The Geiru Prompt node's saved state: the one wired into this node, else the only one in the workflow."""
    graph = graph or {}
    me = graph.get(str(unique_id)) if unique_id is not None else None
    if me:
        link = (me.get("inputs") or {}).get(input_name)
        if _is_link(link):
            src = graph.get(str(link[0]))
            if src and src.get("class_type") == PROMPT_NODE:
                return _json((src.get("inputs") or {}).get("chain_state"), {})
    found = _find_nodes(graph, PROMPT_NODE)
    if len(found) == 1:
        return _json((found[0][1].get("inputs") or {}).get("chain_state"), {})
    return {}


def _prompt_node(graph, unique_id=None, input_name="prompt"):
    """(node id, saved state) of the Geiru Prompt node: the one wired into this node, else the only one."""
    graph = graph or {}
    me = graph.get(str(unique_id)) if unique_id is not None else None
    if me:
        link = (me.get("inputs") or {}).get(input_name)
        if _is_link(link):
            src = graph.get(str(link[0]))
            if src and src.get("class_type") == PROMPT_NODE:
                return str(link[0]), _json((src.get("inputs") or {}).get("chain_state"), {})
    found = _find_nodes(graph, PROMPT_NODE)
    if len(found) == 1:
        return found[0][0], _json((found[0][1].get("inputs") or {}).get("chain_state"), {})
    return None, {}


# The numbers wired into a Geiru Prompt node (clip index, context length) as they really were on its last run. A wire
# can come from a math node, whose answer only exists while the workflow runs, so the browser cannot always know it.
_PROMPT_RUN = {}


def video_latents(frames):
    """H3 pixel frames (17n + 5) -> video latents (5n + 2), the same maths the context window nodes use."""
    return (int(frames) - 5) // 17 * 5 + 2


def static_windows(total, length, overlap):
    """ComfyUI's static standard schedule: the same windows every step."""
    if total <= 0 or length <= 0:
        return []
    if total <= length:
        return [[0, total]]
    delta = max(1, length - overlap)
    out, start = [], 0
    while start < total:
        end = start + length
        if end >= total:
            out.append([total - length, total])
            break
        out.append([start, end])
        start += delta
    return out


def plan_windows(length, context, overlap):
    """(windows, total latents) for a render of `length` frames, from the real numbers of the run."""
    try:
        length, context, overlap = int(length), int(context or 0), int(overlap or 0)
    except Exception:
        return [], 0
    if length <= 0 or context <= 0:
        return [], 0
    total, size = video_latents(length), video_latents(context)
    lap = max(0, min(video_latents(overlap), size - 5))
    return static_windows(total, size, lap), total


def _nearest(mapping, index):
    """mapping["index"], else the nearest earlier key that has something (prompts carry forward)."""
    for i in range(int(index), 0, -1):
        value = (mapping or {}).get(str(i))
        if isinstance(value, str) and value.strip():
            return value
    return ""


def window_prompts(state, count, fallback=""):
    """One prompt per window. A window with no prompt of its own uses the one before it."""
    prompts = ((state or {}).get("windows") or {}).get("prompts") or {}
    out = []
    for i in range(1, int(count) + 1):
        text = _nearest(prompts, i)
        if not text:
            # nothing before it either: the first prompt that exists, else the wired text
            later = [prompts[k] for k in sorted(prompts, key=lambda k: int(k) if str(k).isdigit() else 0)
                     if isinstance(prompts[k], str) and prompts[k].strip()]
            text = later[0] if later else fallback
        out.append(text)
    return out


def motion_prompt(state, fallback="", clip=None):
    motion = (state or {}).get("motion") or {}
    chain = int(((state or {}).get("run") or {}).get("chain") or motion.get("view") or 1)
    if clip is not None:
        chain = max(1, int(clip))        # a wired clip index is the real one
    return _nearest(motion.get("clips") or {}, chain) or fallback, chain


# ---------------------------------------------------------------- Geiru Prompt

class GeiruPrompt:
    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "prompt": ("STRING", {"multiline": True, "default": "", "dynamicPrompts": True,
                                      "tooltip": "The prompt being viewed in the editor."}),
                "chain_state": ("STRING", {"default": "{}", "multiline": False,
                                           "tooltip": "Every prompt this node holds. Written by the editor."}),
            },
            "optional": {
                "references": (REFS, {"rawLink": True,
                                      "tooltip": "From Geiru Media Loader, for the picture, video and audio tags and "
                                                 "previews in the editor. Nothing is loaded through this wire."}),
                "context_length": ("INT", {"forceInput": True,
                                           "tooltip": "Optional. Only needed when the context length of your windows "
                                                      "node comes from a wire (an INT or a math node): wire the same "
                                                      "number in here, so Geiru Prompt knows the real window length. "
                                                      "Left unwired, it reads the windows node (or Manual input) by "
                                                      "itself. A wire always wins."}),
                "clip_index": ("INT", {"forceInput": True,
                                       "tooltip": "Optional. Only needed in Motion Context mode when Save Latent's "
                                                  "clip_index comes from a wire (an INT or a math node): wire the "
                                                  "same number in here, so Geiru Prompt sends the right clip's "
                                                  "prompt. Left unwired, it reads Save Latent by itself. A wire "
                                                  "always wins."}),
            },
            "hidden": {"unique_id": "UNIQUE_ID"},
        }

    RETURN_TYPES = ("STRING",)
    RETURN_NAMES = ("prompt",)
    OUTPUT_TOOLTIPS = ("Motion Context: the prompt of the clip the chain is on, as plain text (works with any text "
                       "input). Context Windows: the first window's prompt; Geiru Reference To Video reads the rest "
                       "from this node.",)
    FUNCTION = "run"
    CATEGORY = CATEGORY
    DESCRIPTION = ("One editor that keeps a prompt for every window (Context Windows) or every clip of a chain "
                   "(Motion Context). The editor is a copy of ethanfel's H3 Prompt IDE.")

    def run(self, prompt, chain_state="{}", references=None, context_length=None, clip_index=None, unique_id=None):
        state = _json(chain_state, {})
        live = {"context_length": int(context_length) if context_length is not None else None,
                "clip_index": int(clip_index) if clip_index is not None else None}
        if unique_id is not None:
            _PROMPT_RUN[str(unique_id)] = live
        ui = {"geiru_run": [live]}
        if state.get("mode") == "motion":
            text, chain = motion_prompt(state, prompt, live["clip_index"])
            print("[Geiru Prompt] Motion Context: clip %d" % chain)
            return {"ui": ui, "result": (text,)}
        prompts = window_prompts(state, 1, prompt)
        return {"ui": ui, "result": (prompts[0] if prompts else str(prompt or ""),)}


# ---------------------------------------------------------------- Geiru Media Loader

def resolve_set(sets, index):
    """The media of clip or window `index`: its own list, else the nearest earlier one (references carry forward)."""
    sets = sets or {}
    for i in range(int(index), 0, -1):
        if str(i) in sets and isinstance(sets[str(i)], list):
            return sets[str(i)]
    return []


def _partition(items):
    pictures = [i for i in items if isinstance(i, dict) and i.get("kind") == "picture"][:PICTURES]
    videos = [i for i in items if isinstance(i, dict) and i.get("kind") == "video"][:VIDEOS]
    audios = [i for i in items if isinstance(i, dict) and i.get("kind") == "audio"][:AUDIOS]
    return pictures, videos, audios


class GeiruMediaLoader:
    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "media_state": ("STRING", {"default": "{}", "multiline": False,
                                           "tooltip": "Links to the files each clip or window uses. Written by the panel."}),
            },
            "optional": {
                "audio": ("AUDIO", {"tooltip": "Shown as 'audio splitter (optional)'. Optional. This clip's audio from Geiru Audio Splitter. It becomes the "
                                               "first standalone <Audio> reference of every clip."}),
                "video": ("VIDEO", {"tooltip": "Shown as 'video splitter (optional)'. Optional. This shot's clip from Geiru Video Splitter (its video "
                                               "or modified_video output). It becomes <Video 1> of every clip, with its sound, unless "
                                               "that is muted on its card."}),
            },
        }

    RETURN_TYPES = (REFS,)
    RETURN_NAMES = ("references",)
    FUNCTION = "load"
    CATEGORY = CATEGORY
    DESCRIPTION = ("Reference pictures, videos and audio for Geiru Prompt and Geiru Reference To Video. Follows the "
                   "clip or window Geiru Prompt is on. Keeps links only: the files stay in ComfyUI's input folder. "
                   "Based on Adudeguyman's Fantastic MiniMax H3 Media Loader.")

    @classmethod
    def IS_CHANGED(cls, media_state="{}", **kwargs):
        return media_state

    def load(self, media_state="{}", audio=None, video=None):
        state = _json(media_state, {})
        run = state.get("run") or {}
        mode = run.get("mode") if run.get("mode") in MODES else "windows"
        if mode == "motion":
            indexes = [max(1, int(run.get("chain") or 1))]
        else:
            indexes = list(range(1, max(1, int(run.get("count") or 1)) + 1))
        if run.get("splitter") is False:
            audio = None        # the Audio Splitter is bypassed (its switch or the node): its audio is left out
        wired_video = None
        if video is not None and run.get("vsplitter") is not False:      # the Video Splitter's clip: frames and its sound
            try:
                parts = video.get_components()
                snd = getattr(parts, "audio", None)
                wired_video = {"frames": parts.images, "audio": None if run.get("vmute") else snd}
            except Exception as exc:
                raise RuntimeError("Geiru Media Loader: the video splitter input could not be read (%s)." % exc) from exc
        out = load_sets(state, mode, indexes, audio, wired_video)
        first = out[0]
        print("[Geiru Media Loader] %s: %d set(s); first has %d picture(s), %d video(s), %d audio"
              % ("Motion Context clip %d" % indexes[0] if mode == "motion" else "Context Windows",
                 len(out), len(first["pictures"]), len(first["videos"]), len(first["audios"])))
        # state and audio ride along so Geiru Reference To Video can load another clip's or window's set when the
        # real clip index or window count of the run differs from what the browser knew
        return ({"mode": mode, "sets": out, "state": state, "audio": audio, "video": wired_video},)


def load_sets(state, mode, indexes, audio=None, video=None):
    """The decoded reference set of each clip or window in `indexes`."""
    sets_src = (((state or {}).get(mode) or {}).get("sets")) or {}
    cache = {}

    def trim_of(item):
        """(start, end) seconds set in the trim popup, or (None, None) for the whole file."""
        t = item.get("trim") if isinstance(item, dict) else None
        if not isinstance(t, dict):
            return None, None
        try:
            start = max(0.0, float(t.get("start") or 0.0)) or None
            end = float(t.get("end") or 0.0)
            end = end if end > (start or 0.0) else None
        except (TypeError, ValueError):
            return None, None
        return start, end

    def decode(kind, item, what):
        start, end = trim_of(item)
        key = (kind, item.get("file"), start, end)
        if key not in cache:
            try:
                if kind == "picture":
                    cache[key] = media_io.load_image(item["file"])
                elif kind == "video":
                    cache[key] = media_io.load_video_frames(item["file"], start=start, end=end)
                elif kind == "soundtrack":
                    cache[key] = (media_io.extract_audio(item["file"], start=start, end=end)
                                  if media_io.probe(item["file"]).get("has_audio") else None)
                else:
                    cache[key] = media_io.load_audio(item["file"], start=start, end=end)
            except Exception as exc:
                raise RuntimeError("Geiru Media Loader: %s uses %r, which could not be loaded (%s). If the file "
                                   "was moved or deleted from the input folder, put it back or remove it from "
                                   "that slot." % (what, item.get("name") or item.get("file"), exc)) from exc
        return cache[key]

    out = []
    for index in indexes:
        items = resolve_set(sets_src, index)
        what = ("clip %d" if mode == "motion" else "window %d") % index
        pictures, videos, audios = _partition(items)
        aud = [decode("audio", i, what) for i in audios]
        if audio is not None:
            aud = ([audio] + aud)[:AUDIOS]
        if video is not None:                       # the Video Splitter's clip is <Video 1>; a file takes the slots after it
            videos = videos[:VIDEOS - 1]
        vid = [decode("video", i, what) for i in videos]
        vid_aud = [None if i.get("muted") else decode("soundtrack", i, what) for i in videos]      # a muted video goes in without its sound
        if video is not None:
            vid, vid_aud = [video["frames"]] + vid, [video.get("audio")] + vid_aud
        out.append({
            "index": index,
            "pictures": [decode("picture", i, what) for i in pictures],
            "videos": vid,
            "video_audios": vid_aud,
            "audios": aud,
            "items": items,
        })
    return out


def sets_for(references, mode, indexes):
    """The loader's sets for exactly these clips or windows, loading the ones it did not already hand over."""
    if not references:
        return [None] * len(indexes)
    have = references.get("sets") or []
    if references.get("mode") == mode and [s.get("index") for s in have] == list(indexes):
        return have
    if "state" not in references:
        return have or [None]
    by_index = {s.get("index"): s for s in have} if references.get("mode") == mode else {}
    missing = [i for i in indexes if i not in by_index]
    for built in load_sets(references.get("state"), mode, missing, references.get("audio"), references.get("video")):
        by_index[built["index"]] = built
    return [by_index[i] for i in indexes]


# ---------------------------------------------------------------- Geiru Reference To Video

def _stock_ref2v():
    import nodes
    cls = nodes.NODE_CLASS_MAPPINGS.get("MiniMaxH3ReferenceToVideo")
    if cls is None:
        from comfy_extras.nodes_minimax_h3 import MiniMaxH3ReferenceToVideo as cls
    return cls


def _unpack(output):
    for name in ("args", "result"):
        value = getattr(output, name, None)
        if isinstance(value, (tuple, list)) and len(value) >= 2:
            return value[0], value[1]
    if isinstance(output, (tuple, list)) and len(output) >= 2:
        return output[0], output[1]
    raise RuntimeError("Geiru Reference To Video: MiniMax H3 Reference To Video returned something unexpected. "
                       "ComfyUI may have changed it; update this pack.")


def _ref_kwargs(ref_set):
    ref_set = ref_set or {}
    kwargs = {
        "ref_images": {"ref_image_%d" % i: t for i, t in enumerate(ref_set.get("pictures") or [])},
        "ref_videos": {"ref_video_%d" % i: t for i, t in enumerate(ref_set.get("videos") or [])},
        "ref_video_audios": {"ref_video_audio_%d" % i: t
                             for i, t in enumerate(ref_set.get("video_audios") or []) if t is not None},
        "ref_audios": {"ref_audio_%d" % i: t for i, t in enumerate(ref_set.get("audios") or [])},
    }
    return kwargs


# What each Geiru Reference To Video node made on its last run, so Geiru Save Latent can save the conditioning without
# a wire. Kept per node with the inputs it was made from; it is only used when those inputs match the run.
_LAST_CONDITIONING = {}


# The real numbers of each node's last run (clip, windows, prompts), for Geiru Save Latent's notes.
_LAST_RUN = {}


def _remember(unique_id, graph, positive, facts=None):
    if unique_id is None:
        return
    graph = graph or {}
    # only the workflow being run is kept: what an earlier workflow left behind is let go here
    for store in (_LAST_CONDITIONING, _LAST_RUN, _PROMPT_RUN):
        for key in [k for k in store if k not in graph]:
            del store[key]
    key = _inputs_key(graph.get(str(unique_id)) or {})
    _LAST_CONDITIONING[str(unique_id)] = (key, positive)
    _LAST_RUN[str(unique_id)] = (key, facts or {})


def _inputs_key(node):
    return json.dumps((node or {}).get("inputs"), sort_keys=True, default=str)


# ---------------------------------------------------------------- the splitters' latents (Geiru Video / Audio Splitter)

GENERATE = "sampled sound"
SOUND_SOURCES = [GENERATE, "audio splitter", "video splitter"]


def _core_node(name, **kw):
    """Run one of ComfyUI's own nodes (old or new style) and return its outputs."""
    import nodes
    cls = nodes.NODE_CLASS_MAPPINGS.get(name)
    if cls is None:
        raise RuntimeError("Geiru Reference To Video: ComfyUI's %s node wasn't found." % name)
    fn = getattr(cls, "FUNCTION", None)
    res = getattr(cls(), fn)(**kw) if fn else cls.execute(**kw)
    if isinstance(res, dict):
        res = res.get("result", res)
    return getattr(res, "result", None) or getattr(res, "args", None) or res


def _split_av(latent):
    """(video part, audio part or None) of a latent."""
    try:
        v, a = _core_node("LTXVSeparateAVLatent", av_latent=latent)[:2]
        return v, a
    except RuntimeError:
        raise
    except Exception:
        return latent, None             # a plain video latent: nothing to take apart


def _join_av(video, audio):
    return _core_node("LTXVConcatAVLatent", video_latent=video, audio_latent=audio)[0]


def _latent_size(av_latent):
    """(width, height, frames) of the video in a latent: 16 px per cell, and H3's 5 latent frames per 17 frames."""
    try:
        s = _split_av(av_latent)[0]["samples"]
        t, h, w = int(s.shape[-3]), int(s.shape[-2]), int(s.shape[-1])
        return w * 16, h * 16, max(5, (t - 2) // 5 * 17 + 5)
    except Exception:
        return None


def splitter_latent(base, av_latent, audio_latent, sound_source=GENERATE):
    """This node's latent with the splitters' picture and sound in it. Returns (latent, a few words for the info line).
    The video splitter's picture is used whenever it is connected. The sound follows sound_source; a source that is
    not connected (or bypassed, so it sends nothing) falls back to sampled sound."""
    import torch
    if av_latent is None and audio_latent is None:
        return base, ""
    want = sound_source if sound_source in SOUND_SOURCES else GENERATE      # an older "new sound" / "generate sound" too
    if (want == "audio splitter" and audio_latent is None) or (want == "video splitter" and av_latent is None):
        want = GENERATE
    where = "the video splitter" if av_latent is not None else "this node"
    if want == "audio splitter":
        video, old = _split_av(av_latent if av_latent is not None else base)
        try:
            a, b = old["samples"].shape[-1], audio_latent["samples"].shape[-1]
            if a != b:
                print("[Geiru Reference To Video] note: the picture's sound is %d steps long and the audio splitter's clip "
                      "is %d. Check that both splitters use the same clip length." % (a, b))
        except Exception:
            pass
        return _join_av(video, audio_latent), " · picture from %s, sound from the audio splitter" % where
    if want == "video splitter":
        return av_latent, " · picture and sound from the video splitter"
    if av_latent is None:                           # sampled sound, and no video splitter: this node's own latent
        return base, " · sampled sound (the audio splitter is connected but not picked as the sound source)"
    video, own = _split_av(av_latent)               # the video splitter's picture, this node's empty sound
    sound = _split_av(base)[1] if base is not None else None
    if sound is None and own is not None:
        s = own["samples"]
        sound = {"samples": torch.zeros_like(s), "noise_mask": torch.ones_like(s)}
    out = _join_av(video, sound) if sound is not None else av_latent
    return out, " · picture from the video splitter, sampled sound"


class GeiruReferenceToVideo:
    # Geiru Save Latent (Geiru Context Suite) reads this to save a clip's conditioning without a wire:
    # {node id: (that node's inputs as JSON, conditioning)}
    LAST_CONDITIONING = _LAST_CONDITIONING
    LAST_RUN = _LAST_RUN

    @classmethod
    def INPUT_TYPES(cls):
        import nodes
        return {
            "required": {
                "clip": ("CLIP",),
                "prompt": ("STRING", {"forceInput": True, "tooltip": "From Geiru Prompt (or any text)."}),
                "width": ("INT", {"default": 1344, "min": 32, "max": nodes.MAX_RESOLUTION, "step": 32}),
                "height": ("INT", {"default": 768, "min": 32, "max": nodes.MAX_RESOLUTION, "step": 32}),
                "length": ("INT", {"default": 124, "min": 5, "max": 3600, "step": 17,
                                   "tooltip": "Frame count at 24 fps. Geiru Prompt reads this to work out the windows."}),
                "ref_image_size": (["match", "max"], {"default": "match",
                                   "tooltip": "Same as MiniMax H3 Reference To Video: 'match' scales each reference "
                                              "picture (down only) to the generation's pixel area; 'max' keeps up "
                                              "to 2048 px on the short edge and can be several times slower."}),
            },
            "optional": {
                "vae": ("VAE", {"tooltip": "Video VAE. Without it reference pictures and videos only condition the text encoder."}),
                "audio_vae": ("VAE", {"tooltip": "Audio VAE. Without it reference audio only conditions the text encoder."}),
                "references": (REFS, {"tooltip": "From Geiru Media Loader."}),
                "av_latent": ("LATENT", {"tooltip": "Shown as 'video splitter (optional)'. Optional. The Geiru Video Splitter's av_latent output. "
                                                    "Its picture goes into this node's LATENT output, and this node takes its width, "
                                                    "height and length from it. Not connected, or the splitter bypassed: nothing changes."}),
                "audio_latent": ("LATENT", {"tooltip": "Shown as 'audio splitter (optional)'. Optional. The Geiru Audio Splitter's audio_latent "
                                                       "output. Its sound goes into this node's LATENT output. Not connected, or the "
                                                       "splitter bypassed: nothing changes."}),
                "sound_source": (SOUND_SOURCES, {"default": GENERATE,
                    "tooltip": "Where the latent's sound comes from.\n"
                               "sampled sound: MiniMax makes the sound fresh while it samples.\n"
                               "audio splitter: this shot's clip from the Geiru Audio Splitter (only when it is connected).\n"
                               "video splitter: the video's own sound (only when it is connected)."}),
            },
            "hidden": {"graph": "PROMPT", "unique_id": "UNIQUE_ID"},
        }

    RETURN_TYPES = ("CONDITIONING", "LATENT")
    RETURN_NAMES = ("positive", "LATENT")
    FUNCTION = "run"
    CATEGORY = CATEGORY
    DESCRIPTION = ("MiniMax H3 Reference To Video, fed by Geiru Prompt and Geiru Media Loader. In Context Windows "
                   "mode it makes one conditioning per window (turn on split_conds_to_windows on the windows node).")

    def run(self, clip, prompt, width, height, length, ref_image_size="match", vae=None, audio_vae=None,
            references=None, graph=None, unique_id=None, av_latent=None, audio_latent=None, sound_source=GENERATE):
        stock = _stock_ref2v()
        if av_latent is not None:
            # the video splitter's clip decides the size and length, so the prompt side and the latent always match
            size = _latent_size(av_latent)
            if size:
                if (width, height, length) != size:
                    print("[Geiru Reference To Video] video splitter connected: using its %dx%d, %d frames "
                          "(this node's own %dx%d, %d are not used)" % (size + (width, height, length)))
                width, height, length = size

        def finish(latent):
            return splitter_latent(latent, av_latent, audio_latent, sound_source)
        prompt_id, state = _prompt_node(graph, unique_id)
        # the numbers wired into Geiru Prompt count only while the wire is there
        wired = ((graph or {}).get(prompt_id) or {}).get("inputs") or {}
        live = {k: v for k, v in (_PROMPT_RUN.get(prompt_id) or {}).items() if _is_link(wired.get(k))}
        run = state.get("run") or {}
        mode = state.get("mode") if state.get("mode") in MODES else None

        # the windows are worked out here from the numbers this run really has: the length this node was handed,
        # and a context length wired into Geiru Prompt when there is one (the browser's numbers otherwise)
        context = live.get("context_length") if live.get("context_length") is not None else run.get("context")
        overlap = run.get("overlap")
        windows, total = plan_windows(length, context, overlap) if mode == "windows" else ([], 0)
        count = max(1, len(windows))
        chain = None
        if mode == "motion":
            chain = live.get("clip_index") if live.get("clip_index") is not None else run.get("chain")
            chain = max(1, int(chain or 1))
        facts = {"mode": mode, "length": int(length), "context": int(context or 0), "overlap": int(overlap or 0),
                 "count": count, "chain": chain}

        def encode(text, ref_set):
            return _unpack(stock.execute(clip=clip, prompt=text, width=width, height=height, length=length,
                                         ref_image_size=ref_image_size, vae=vae, audio_vae=audio_vae,
                                         **_ref_kwargs(ref_set)))

        if count <= 1:
            text = prompt
            if mode == "windows":
                text = window_prompts(state, 1, prompt)[0]
            # no Geiru Prompt node: the loader's own set, as it is
            sets = sets_for(references, mode, [chain or 1]) if mode else ((references or {}).get("sets") or [None])
            cond, latent = encode(text, sets[0])
            facts["prompts"] = [text]
            _remember(unique_id, graph, cond, facts)
            info = "1 prompt, 1 conditioning" + (", clip %d" % chain if chain else "")
            latent, said = finish(latent)
            info += said
            print("[Geiru Reference To Video] %s" % info)
            return {"ui": {"geiru_info": [info], "geiru_run": [_public(facts)]}, "result": (cond, latent)}

        prompts = window_prompts(state, count, prompt)
        sets = sets_for(references, "windows", list(range(1, count + 1)))
        regions = window_regions(windows, total, count)
        latent, done, per_window = None, {}, []
        for i, text in enumerate(prompts):
            ref_set = sets[i] if i < len(sets) else sets[-1]
            key = (text, json.dumps((ref_set or {}).get("items"), sort_keys=True, default=str))
            if key not in done:
                done[key] = encode(text, ref_set)
            cond, lat = done[key]
            if latent is None:
                latent = lat
            per_window.append(cond)
        # ComfyUI hands conditioning number int(centre * count) to a window (split_conds_to_windows), so each
        # window's conditioning sits in the slot its centre lands in; a slot no window lands in repeats its neighbour
        positive = []
        for slot in regions:
            positive += [[c[0], dict(c[1])] for c in per_window[slot]]
        facts["prompts"] = prompts
        _remember(unique_id, graph, positive, facts)
        info = "%d windows: %d different conditioning(s), %d slot(s)" % (count, len(done), len(regions))
        latent, said = finish(latent)
        info += said
        print("[Geiru Reference To Video] %s" % info)
        return {"ui": {"geiru_info": [info], "geiru_run": [_public(facts)]}, "result": (positive, latent)}


def _public(facts):
    return {k: v for k, v in facts.items() if k != "prompts"}


def window_regions(windows, total, count):
    """Which window's conditioning goes in each conditioning slot.

    With split_conds_to_windows, ComfyUI gives a window the conditioning at index int(centre_ratio * slots), where
    centre_ratio = (first + last latent) / (2 * total). Returns a list, one entry per slot, of window numbers
    (0-based), using the fewest slots in which every window lands in a slot of its own.
    """
    count = int(count)
    try:
        spans = [(int(a), int(b)) for a, b in windows]
        total = int(total)
    except Exception:
        spans, total = [], 0
    if len(spans) != count or total <= 0:
        return list(range(count))
    centres = [(a + (b - 1)) / (2.0 * total) for a, b in spans]
    for slots in range(count, count * 16 + 1):
        hit = [min(max(int(c * slots), 0), slots - 1) for c in centres]
        if len(set(hit)) == count:
            owner = dict(zip(hit, range(count)))
            return [owner[min(owner, key=lambda k: abs(k - s))] for s in range(slots)]
    return list(range(count))


# ---------------------------------------------------------------- routes (media loader panel)

try:
    from aiohttp import web
    from server import PromptServer

    @PromptServer.instance.routes.post("/geiru_media/check")
    async def _geiru_media_check(request):
        """Which linked files are missing, and which videos carry sound."""
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"error": "bad request"}, status=400)
        out = {}
        for name in (body.get("files") or [])[:200]:
            if not isinstance(name, str):
                continue
            try:
                path = media_io.resolve(name)
                exists = os.path.isfile(path)
            except Exception:
                exists = False
            entry = {"exists": exists}
            if exists and name.lower().rsplit(".", 1)[-1] in VIDEO_EXT:
                entry.update(media_io.probe(name))
            out[name] = entry
        return web.json_response({"files": out})

    # ---- small pictures for the panels: the full-size files are far too heavy to show as thumbnails
    THUMB = 384

    def _thumb(name, grey):
        """A small copy of a picture, or of a video's first frame, kept in ComfyUI's temp folder. None if it can't be made."""
        import hashlib
        path = media_io.resolve(name)             # refuses anything outside ComfyUI's own folders
        if not os.path.isfile(path):
            return None, None
        st = os.stat(path)
        key = hashlib.sha1(("%s|%s|%s|%s" % (path, st.st_mtime_ns, st.st_size, THUMB)).encode("utf-8")).hexdigest()
        d = os.path.join(folder_paths.get_temp_directory(), "geiru_thumbs")
        out = os.path.join(d, key + ("_grey" if grey else "") + ".webp")
        if os.path.isfile(out):
            return path, out
        try:
            from PIL import Image, ImageOps
            if name.lower().rsplit(".", 1)[-1] in VIDEO_EXT:
                import av
                with av.open(path) as box:
                    img = next(box.decode(video=0)).to_image()
            else:
                img = Image.open(path)
                img.draft("RGB", (THUMB * 2, THUMB * 2))
                img = ImageOps.exif_transpose(img)
            clear = img.mode in ("RGBA", "LA", "PA") or "transparency" in img.info
            img = img.convert("RGBA" if clear else "RGB")
            img.thumbnail((THUMB, THUMB), Image.LANCZOS, reducing_gap=2.0)
            if grey:
                img = img.convert("LA" if clear else "L").convert(img.mode)
            os.makedirs(d, exist_ok=True)
            tmp = "%s.%s.tmp" % (out, os.urandom(4).hex())
            img.save(tmp, "WEBP", quality=88)
            os.replace(tmp, out)
            return path, out
        except Exception as e:
            print("[Geiru Media Loader] no thumbnail for %s: %s" % (name, e))
            return path, None

    @PromptServer.instance.routes.get("/geiru_media/thumb")
    async def _geiru_media_thumb(request):
        import asyncio
        name = str(request.query.get("file") or "")
        kind = name.lower().rsplit(".", 1)[-1]
        if kind not in PICTURE_EXT + VIDEO_EXT:
            return web.Response(status=404)
        # right-click > "Open image in new tab": the browser asks for a page, not a picture. Send the original file.
        if "text/html" in request.headers.get("Accept", ""):
            try:
                path = media_io.resolve(name)
            except Exception:
                path = ""
            if not os.path.isfile(path):
                return web.Response(status=404)
            from urllib.parse import quote
            return web.FileResponse(path, headers={"Cache-Control": "no-store", "Vary": "Accept",
                                    "Content-Disposition": "inline; filename*=UTF-8''" + quote(os.path.basename(path))})
        try:
            path, out = await asyncio.get_running_loop().run_in_executor(None, _thumb, name, request.query.get("grey") == "1")
        except Exception:
            path = out = None
        # a picture that can't be shrunk is sent as it is; a video is not
        if out is None and path and kind in PICTURE_EXT:
            out = path
        if out is None:
            return web.Response(status=404)
        return web.FileResponse(out, headers={"Cache-Control": "no-cache", "Vary": "Accept"})

    # ---- Geiru Prompt: prompt chains kept as plain .txt files in output/geiru_prompts/
    def _chain_dir():
        import folder_paths
        d = os.path.join(folder_paths.get_output_directory(), "geiru_prompts")
        os.makedirs(d, exist_ok=True)
        return d

    def _chain_name(name):
        import re
        n = re.sub(r"[^\w \-.]+", "_", str(name or "").strip(), flags=re.UNICODE).strip(" .")
        if n.lower().endswith(".txt"):
            n = n[:-4].strip(" .")
        return n[:80]

    @PromptServer.instance.routes.get("/geiru_prompt/chains")
    async def _geiru_chain_list(request):
        d = _chain_dir()
        files = [f for f in os.listdir(d) if f.lower().endswith(".txt") and os.path.isfile(os.path.join(d, f))]
        files.sort(key=lambda f: os.path.getmtime(os.path.join(d, f)), reverse=True)
        return web.json_response({"files": [f[:-4] for f in files], "folder": d})

    @PromptServer.instance.routes.post("/geiru_prompt/chain_save")
    async def _geiru_chain_save(request):
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"error": "bad request"}, status=400)
        name = _chain_name(body.get("name"))
        if not name:
            return web.json_response({"error": "Give the file a name."}, status=400)
        path = os.path.join(_chain_dir(), name + ".txt")
        if os.path.isfile(path) and not body.get("overwrite"):
            return web.json_response({"exists": True, "name": name})
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8", newline="\n") as f:
            f.write(str(body.get("text") or ""))
        os.replace(tmp, path)
        return web.json_response({"ok": True, "name": name, "path": path})

    @PromptServer.instance.routes.get("/geiru_prompt/chain_load")
    async def _geiru_chain_load(request):
        name = _chain_name(request.query.get("name"))
        path = os.path.join(_chain_dir(), name + ".txt")
        if not name or not os.path.isfile(path):
            return web.json_response({"error": "That file is not in output/geiru_prompts."}, status=404)
        with open(path, "r", encoding="utf-8-sig") as f:
            return web.json_response({"name": name, "text": f.read()})
except Exception as _exc:  # outside ComfyUI
    print("[Geiru Media Loader] routes not registered: %s" % _exc)


NODE_CLASS_MAPPINGS = {
    "GeiruPrompt": GeiruPrompt,
    "GeiruMediaLoader": GeiruMediaLoader,
    "GeiruReferenceToVideo": GeiruReferenceToVideo,
}
NODE_DISPLAY_NAME_MAPPINGS = {
    "GeiruPrompt": "Geiru Prompt",
    "GeiruMediaLoader": "Geiru Media Loader",
    "GeiruReferenceToVideo": "Geiru Reference To Video",
}
