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


def motion_prompt(state, fallback=""):
    motion = (state or {}).get("motion") or {}
    chain = int(((state or {}).get("run") or {}).get("chain") or motion.get("view") or 1)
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
            },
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

    def run(self, prompt, chain_state="{}", references=None):
        state = _json(chain_state, {})
        if state.get("mode") == "motion":
            text, chain = motion_prompt(state, prompt)
            print("[Geiru Prompt] Motion Context: clip %d" % chain)
            return (text,)
        count = int((state.get("run") or {}).get("count") or 1)
        prompts = window_prompts(state, max(1, count), prompt)
        if count > 1:
            print("[Geiru Prompt] Context Windows: %d windows" % count)
        return (prompts[0] if prompts else str(prompt or ""),)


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
                "audio": ("AUDIO", {"tooltip": "Optional. This clip's audio from Geiru Audio Splitter. It becomes the "
                                               "first standalone <Audio> reference of every clip."}),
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

    def load(self, media_state="{}", audio=None):
        state = _json(media_state, {})
        run = state.get("run") or {}
        mode = run.get("mode") if run.get("mode") in MODES else "windows"
        sets_src = ((state.get(mode) or {}).get("sets")) or {}
        if mode == "motion":
            indexes = [max(1, int(run.get("chain") or 1))]
        else:
            indexes = list(range(1, max(1, int(run.get("count") or 1)) + 1))

        cache = {}

        def decode(kind, item, what):
            key = (kind, item.get("file"))
            if key not in cache:
                try:
                    if kind == "picture":
                        cache[key] = media_io.load_image(item["file"])
                    elif kind == "video":
                        cache[key] = media_io.load_video_frames(item["file"])
                    elif kind == "soundtrack":
                        cache[key] = (media_io.extract_audio(item["file"])
                                      if media_io.probe(item["file"]).get("has_audio") else None)
                    else:
                        cache[key] = media_io.load_audio(item["file"])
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
            out.append({
                "index": index,
                "pictures": [decode("picture", i, what) for i in pictures],
                "videos": [decode("video", i, what) for i in videos],
                "video_audios": [decode("soundtrack", i, what) for i in videos],
                "audios": aud,
                "items": items,
            })
        first = out[0]
        print("[Geiru Media Loader] %s: %d set(s); first has %d picture(s), %d video(s), %d audio"
              % ("Motion Context clip %d" % indexes[0] if mode == "motion" else "Context Windows",
                 len(out), len(first["pictures"]), len(first["videos"]), len(first["audios"])))
        return ({"mode": mode, "sets": out},)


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


def _remember(unique_id, graph, positive):
    if unique_id is None:
        return
    node = (graph or {}).get(str(unique_id)) or {}
    _LAST_CONDITIONING[str(unique_id)] = (_inputs_key(node), positive)


def _inputs_key(node):
    return json.dumps((node or {}).get("inputs"), sort_keys=True, default=str)


class GeiruReferenceToVideo:
    # Geiru Save Latent (Geiru Context Suite) reads this to save a clip's conditioning without a wire:
    # {node id: (that node's inputs as JSON, conditioning)}
    LAST_CONDITIONING = _LAST_CONDITIONING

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
            references=None, graph=None, unique_id=None):
        stock = _stock_ref2v()
        state = _prompt_state(graph, unique_id)
        sets = (references or {}).get("sets") or [None]
        count = int((state.get("run") or {}).get("count") or 1) if state.get("mode") == "windows" else 1

        def encode(text, ref_set):
            return _unpack(stock.execute(clip=clip, prompt=text, width=width, height=height, length=length,
                                         ref_image_size=ref_image_size, vae=vae, audio_vae=audio_vae,
                                         **_ref_kwargs(ref_set)))

        if count <= 1:
            text = prompt
            if state.get("mode") == "windows":
                text = window_prompts(state, 1, prompt)[0]
            cond, latent = encode(text, sets[0])
            _remember(unique_id, graph, cond)
            info = "1 prompt, 1 conditioning"
            print("[Geiru Reference To Video] %s" % info)
            return {"ui": {"geiru_info": [info]}, "result": (cond, latent)}

        prompts = window_prompts(state, count, prompt)
        regions = window_regions((state.get("run") or {}).get("windows"), (state.get("run") or {}).get("total"), count)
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
        _remember(unique_id, graph, positive)
        info = "%d windows: %d different conditioning(s), %d slot(s)" % (count, len(done), len(regions))
        print("[Geiru Reference To Video] %s" % info)
        return {"ui": {"geiru_info": [info]}, "result": (positive, latent)}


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
            if exists and name.lower().rsplit(".", 1)[-1] in ("mp4", "mov", "webm", "mkv", "avi", "m4v"):
                entry.update(media_io.probe(name))
            out[name] = entry
        return web.json_response({"files": out})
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
