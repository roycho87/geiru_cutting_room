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
                "audio": ("AUDIO", {"tooltip": "Shown as 'audio splitter'. Optional. This clip's audio from Geiru Audio Splitter. It becomes the "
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
        if mode == "motion":
            indexes = [max(1, int(run.get("chain") or 1))]
        else:
            indexes = list(range(1, max(1, int(run.get("count") or 1)) + 1))
        if run.get("splitter") is False:
            audio = None        # the Audio Splitter is bypassed (its switch or the node): its audio is left out
        out = load_sets(state, mode, indexes, audio)
        first = out[0]
        print("[Geiru Media Loader] %s: %d set(s); first has %d picture(s), %d video(s), %d audio"
              % ("Motion Context clip %d" % indexes[0] if mode == "motion" else "Context Windows",
                 len(out), len(first["pictures"]), len(first["videos"]), len(first["audios"])))
        # state and audio ride along so Geiru Reference To Video can load another clip's or window's set when the
        # real clip index or window count of the run differs from what the browser knew
        return ({"mode": mode, "sets": out, "state": state, "audio": audio},)


def load_sets(state, mode, indexes, audio=None):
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
        out.append({
            "index": index,
            "pictures": [decode("picture", i, what) for i in pictures],
            "videos": [decode("video", i, what) for i in videos],
            "video_audios": [decode("soundtrack", i, what) for i in videos],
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
    for built in load_sets(references.get("state"), mode, missing, references.get("audio")):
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
