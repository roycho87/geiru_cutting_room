# Geiru Cutting Room
#   Geiru Audio Splitter: load, edit and split one long audio track into MiniMax H3-length clips, one per shot.
#   Geiru Prompt, Geiru Media Loader, Geiru Reference To Video: prompts and reference files for every clip or window.
#   Geiru Video Splitter: load, trim, crop, mask and split one long video into H3-length clips, one per shot.
#   Geiru Clip Combiner: joins the finished shot videos back into one video (moved here from the Geiru Context Suite).
from .geiru_audio_splitter import NODE_CLASS_MAPPINGS as _SPLITTER_NODES, NODE_DISPLAY_NAME_MAPPINGS as _SPLITTER_NAMES

NODE_CLASS_MAPPINGS = dict(_SPLITTER_NODES)
NODE_DISPLAY_NAME_MAPPINGS = dict(_SPLITTER_NAMES)

try:
    from .geiru_prompt_nodes import NODE_CLASS_MAPPINGS as _PROMPT_NODES, NODE_DISPLAY_NAME_MAPPINGS as _PROMPT_NAMES
    NODE_CLASS_MAPPINGS.update(_PROMPT_NODES)
    NODE_DISPLAY_NAME_MAPPINGS.update(_PROMPT_NAMES)
except Exception as _e:  # the Audio Splitter still loads if these can't
    print(f"[Geiru Cutting Room] Geiru Prompt nodes not loaded: {_e}")

try:
    from .geiru_video_splitter import NODE_CLASS_MAPPINGS as _VIDEO_NODES, NODE_DISPLAY_NAME_MAPPINGS as _VIDEO_NAMES
    NODE_CLASS_MAPPINGS.update(_VIDEO_NODES)
    NODE_DISPLAY_NAME_MAPPINGS.update(_VIDEO_NAMES)
except Exception as _e:
    print(f"[Geiru Cutting Room] Geiru Video Splitter not loaded: {_e}")

try:
    from .geiru_clip_combiner import NODE_CLASS_MAPPINGS as _GCC_NODES, NODE_DISPLAY_NAME_MAPPINGS as _GCC_NAMES
    NODE_CLASS_MAPPINGS.update(_GCC_NODES)
    NODE_DISPLAY_NAME_MAPPINGS.update(_GCC_NAMES)
except Exception as _e:
    print(f"[Geiru Cutting Room] Geiru Clip Combiner not loaded: {_e}")

WEB_DIRECTORY = "./web"
__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]
