# Geiru Cutting Room

ComfyUI nodes for making long MiniMax H3 videos, shot by shot or window by window.

| Node | What it does |
|---|---|
| **Geiru Prompt** | One prompt editor that holds a prompt for every window or every clip of a chain. |
| **Geiru Media Loader** | Holds the reference pictures, videos and audio for each clip or window. |
| **Geiru Reference To Video** | MiniMax H3 Reference To Video, fed by the two nodes above. One conditioning per window. |
| **Geiru Audio Splitter** | Load, record, edit and split one long audio track into H3-length clips, one per shot. |
| **Geiru Video Splitter** | Load one long video, trim, crop and mask it or turn it into depth maps, and split it into H3-length clips, one per shot, for video-to-video edits. |
| **Geiru Clip Combiner** | Joins your finished shot videos back into one video, with the overlaps cut out and the sound blended at every seam. |

---

## Install

Clone into `ComfyUI/custom_nodes` and restart ComfyUI:

```
cd ComfyUI/custom_nodes
git clone https://github.com/roycho87/geiru_cutting_room
```

Then install its Python libraries with ComfyUI's own Python (ComfyUI Manager and the Comfy Registry do this for you):

```
pip install -r ComfyUI/custom_nodes/geiru_cutting_room/requirements.txt
```

No other node packs are needed, except for depth maps (see [Depth](#depth--depth)). The Video Splitter's Auto Mask uses the SAM 3 nodes built into ComfyUI: put a SAM 3.1 checkpoint in `models/checkpoints` and pick it in the Mask tab. Separate (Demucs), Transcribe (Whisper) and the voice changer (ChatterBox) are built in. Each downloads its model the first time you use it. The voice changer also uses ChatterBox weights you already have in `models/TTS/chatterbox/English/`, if TTS Audio Suite put them there.

**Optional:** **[Geiru Context Suite](https://github.com/roycho87/geiru_context_suite)**. The nodes here work with its Hybrid Windows, Save / Load Latent, Chain and Shot Counter: the Audio Splitter reads the shot number from the Geiru Shot Counter by itself, and Geiru Save Latent saves each clip's prompt and reference links from Geiru Prompt.

---

---

# Geiru Prompt, Media Loader and Reference To Video

Three nodes that keep the prompts and reference files for a whole video in one place, so you don't need a prompt node and a set of Load Image nodes for every clip or window.

**Wiring**
- Geiru Media Loader `references` → Geiru Prompt and Geiru Reference To Video
- Geiru Prompt `prompt` → Geiru Reference To Video
- Geiru Reference To Video replaces MiniMax H3 Reference To Video

## Geiru Prompt
One prompt editor that holds a prompt for every window or every clip. The editor is a copy of ethanfel's H3 Prompt IDE.

Pick the mode at the top:

**Context Windows** (default): one prompt per window of one long render.
- The node shows the windows as bars, with the overlaps striped and a blend line under them. Click a bar to write that window's prompt.
- **Window settings from:** *Geiru Hybrid* reads context length and overlap from the Geiru Hybrid Windows node. *Manual input* lets you type them, for any other context windows node.
- The total length is read from Geiru Reference To Video. The bars update as you change settings.
- Turn on `split_conds_to_windows` on your windows node. With Geiru Hybrid, the node warns you and has a button for it.

**Motion Context**: one prompt per clip of a chain.
- A row of clip numbers. Click one, or use the arrows, to look at that clip's prompt. Pink is the clip the chain is on, the white border is the clip you're looking at.
- **Set chain to clip N** sets Save Latent to that clip and Load Latent to the one before it, so the next run makes that clip again. Looking through clips never moves the chain.
- **+** adds the next clip with a copy of the last prompt. The **✕** on the last clip removes it, if it hasn't been made yet.
- If you press Approve without adding a clip, the next clip uses the most recent prompt.
- Works with Geiru Save / Load Latent and with H3 Motion Context's. Set the Geiru Shot Counter to "follow motion context" so it follows when you go back.

**↺ Reset, Save and Load** sit on the top line.
- **Save** writes every clip's and window's prompt, with its reference links, to one `.txt` file in `output/geiru_prompts/`. You can read and edit the file in any text editor.
- **Load** brings a saved file back: every clip and window, with its references. It doesn't move the chain.
- **↺ Reset** goes back to clip 1 (or window 1). Clip 1 stays, everything after it is removed, and in Motion Context mode the chain goes back to clip 1. If there are unsaved changes it asks first: Save and reset, Reset without saving, or Cancel.

**References** opens a box with this clip's or window's pictures, videos and audio. Click one to put its tag in the prompt. Drag the box's corner to resize it.

The `prompt` output is plain text, so in Motion Context mode it also works with the stock Reference To Video node.

**Settings that come from a wire.** If length, context length, overlap or `clip_index` is wired in from another node instead of typed on its own node, Geiru Prompt follows the wire. A plain number node (an INT, through reroutes) is read straight away. A number worked out by a math node only exists while the workflow runs, so the node says "wired, known after the first run"; the render always uses the real number, and after a run the node shows it marked "from last run". Two optional inputs cover the math-node cases:
- `context length (optional)`: when the context length of your windows node comes from a wire, wire the same number in here. A wire here wins over the windows node and over Manual input.
- `clip index (optional)`: in Motion Context mode, when Save Latent's `clip_index` comes from a wire, wire the same number in here so the right clip's prompt is sent.

When `clip_index` is wired on Save or Load Latent, **Set chain to clip N** is turned off: change the number on the node the wire comes from.

## Geiru Media Loader
Holds the reference files for each clip or window: up to 9 pictures, 3 videos and 3 audio files.

- It follows Geiru Prompt. Look at clip 4 there and the loader shows clip 4's files.
- **Links only.** Files you add are put in `ComfyUI/input/geiru_media/` and the node only remembers where they are. Leave them there.
- **Each clip or window has its own files.** Adding, removing, trimming or muting one only changes the clip you're looking at. A new clip starts with a copy of the last clip's files. Each file shows where it came from.
- **Media list** (the box at the bottom): every file you've used stays here, even after you take it out of a clip. Click one to add it to the clip you're looking at. Files that clip already has are greyed out with a ✓. Drop files on the list to keep them there for later. A file no clip uses has a ✕ that takes it off the list.
- **All clips** and **From clip N** (next to the tag order): drag a file onto one to add it to every clip, or to the clip you're looking at and every clip after it. It goes in the next free slot. If a clip has no free slot, the node tells you which one.

| Do this | What happens |
|---|---|
| Drag a slot onto another slot | They swap places, and so their numbers |
| Drag from the media list onto a slot | Replaces the file in this clip |
| Shift + drag from the media list onto a slot | Replaces the file in every clip that uses it |
| Drag from the media list onto an empty slot | Adds it to this clip |
| Drag a video onto an audio slot | Uses only its sound |
| ✕ | Removes the file from this clip |
| Shift + ✕ | Removes the file from every clip |

- **A video as an audio reference:** drop a video in the audio section and only its sound is used, with an Audio tag and no Video tag. Its thumbnail there is darkened with a waveform on top. A video with no sound can't go there.
- A file that was moved or deleted is marked "file missing".
- `audio splitter` (optional): this clip's audio from Geiru Audio Splitter. It becomes the first audio reference. When the Audio Splitter is bypassed (its bypass switch, or the node itself), its audio is left out.
- `video splitter` (optional): this shot's clip from Geiru Video Splitter (its `base_video` or `modified_video` output). It becomes Video 1. When the Video Splitter is bypassed it is left out.
- **Mute (🔊):** every video card has a mute button. A muted video is sent as a picture reference only, without its sound.
- **Trim (✂):** every video and audio card has a ✂ button that opens a trim popup. Drag the two handles (or type start and end, or press `[` and `]` at the playhead) to keep only part of the file. Space plays the kept part, the mouse wheel zooms, and audio shows a waveform. The card then shows the kept part (on a narrow node the ✂ turns pink instead; hover over it to see the part), and the popup warns when it is under 2 or over 15 seconds, the reference lengths MiniMax H3 was trained on. A trim belongs to the clip or window you're looking at, and new clips copy it with the file; a trimmed video's own sound is trimmed with it.

## Geiru Reference To Video
MiniMax H3 Reference To Video, fed by the two nodes above. It runs the stock node's own code.

| Input | What it's for |
|---|---|
| clip, vae, audio_vae | Same as the stock node |
| prompt | From Geiru Prompt (or any text) |
| references | From Geiru Media Loader |
| width, height, length, ref_image_size | Same as the stock node |
| video splitter (optional) | Geiru Video Splitter's `av_latent`. Its picture goes into the `LATENT` output. |
| audio splitter (optional) | Geiru Audio Splitter's `audio_latent`. Its sound goes into the `LATENT` output. |
| sound_source | Where the latent's sound comes from: **sampled sound** (MiniMax makes it, the default), **audio splitter** or **video splitter**. A splitter can only be picked while it is wired in and not bypassed. Wiring the audio splitter in picks it for you. |

Outputs: `positive` and `LATENT`, same as the stock node. With a splitter wired in, `LATENT` already has that splitter's picture or sound in it, so it goes straight to the sampler.

With the video splitter wired in, this node's width and height set the size of the video splitter's clips, and its length follows the video splitter's clip length.

- **Motion Context:** it encodes the current clip's prompt and files once, like the stock node.
- **Context Windows:** it makes one conditioning per window, each from that window's prompt and files. This replaces one Reference To Video node per window joined with Conditioning Combine.
- Every window gets the prompt you wrote for it. Stock ComfyUI picks a window's prompt by where the window's middle falls, so when the last two windows overlap a lot they can both get the last prompt. This node arranges the list so each window gets its own.

## Saving the prompt with each clip
**Geiru Save Latent** (Geiru Context Suite 1.1.45 or newer) writes each clip's prompt, conditioning, LoRAs and reference links into the clip's file. With the nodes above in the workflow it picks them up by itself, with no extra wires.

The prompt, conditioning and LoRAs are saved the way NikoDemon80's H3 Motion Context saves them, so its Chain Upscale and Chain Prompt can read them.

With H3 Motion Context's own Save Latent, wire Geiru Prompt's `prompt` into its `prompt` input and Geiru Reference To Video's `positive` into its `conditioning` input.

---

# Geiru Audio Splitter


A ComfyUI node for making long MiniMax H3 videos with one long audio track. Load or record the audio, edit it, and split it into H3-length clips. Each run gives out the clip for the current shot, as plain audio and as a masked audio latent that's ready for the sampler.

It's a panel that sits in your workflow and works with buttons.

## Why I made it
I made this to help others create videos like the ones I make of Geiru Toneido, the character I regularly post with, using MiniMax H3. H3 makes short clips, so a long video with one continuous voice or song has to be built shot by shot, and each shot needs the right piece of the audio, cut to H3's frame lengths.

I was doing that with my own [audio splitter workflow](https://github.com/roycho87/workflows/tree/main/workflows/minimax_continuous_audio_splitter). This node is based on that workflow and uses the same clip math.

I made it so that anybody can do the same thing, by putting a voice recorder, a voice changer, an audio editor, transcription and the clip splitting all into one node that you can download for free.

It's my Clown Creator: the audio side of how I make Geiru.

## How it works
1. Load an audio file or a video from your input folder (a video's sound is pulled out for you), or record from your mic. Click the file name to search your input folder.
2. Set the clip length and overlap. Both snap to H3's frame grid (5 + 17n frames at 24 fps).
3. The timeline shows where every clip falls. The last clip is padded with silence.
4. Press **Run** in ComfyUI. The node finds the shot number from the **Geiru Shot Counter** and gives out that shot's clip. You can also wire a number into `shot_number`.

**Split and save** writes every clip to `output/geiru_clips/<split name>/` as FLAC files. Audio is always made stereo, since H3 is stereo.

**Copy folder path** copies the path of that folder once the clips have been saved, so you can paste it in your file manager.

**Export** saves the whole edited track as one file, not split, to `output/geiru_audio_exports/`.

**Save edit** and **Load edit** keep an edit under a name so you can come back to it later: the audio file, every cut, track and clip, the unlocked stretches and the voice changer settings. Load edit works on an empty node. Saved edits live in `input/geiru_audio/sessions/` and point at the audio files in your input folder, so leave those where they are. Each time you press Done, an autosave is also kept, and loading that file again offers to restore it.

---

## Inputs

| Input | What it's for |
|---|---|
| shot_number (optional) | Which shot's clip to give out. Leave it empty to use the Geiru Shot Counter. |
| clip_frames (optional) | The clip length in frames, wired from the same number as your video length, so the two always match. It replaces the clip seconds box when you press Run. |
| context_overlap (optional) | The overlap in frames, wired from the same number as Geiru Context's head frames. It replaces the overlap box when you press Run. |

When the clip length in frames is a multiple of 3 (for example 243 or 345), the length shows green: those lengths keep the sound on H3's frame grid.

## Outputs

| Output | What it is | Connect to |
|---|---|---|
| audio | This shot's clip, stereo | Preview Audio, Save Audio, a video save node |
| audio_latent | The clip as an H3 audio latent, locked except the parts you unlocked | Geiru Reference To Video's `audio splitter` input (or LTXVConcatAVLatent, if you join picture and sound yourself) |
| frame_count | The clip's length in frames | The length input of your video latent node |
| text | The words spoken in this shot's clip, after Transcribe | A prompt box or a find-and-replace text node |

**The easy way:** wire `audio_latent` into Geiru Reference To Video's `audio splitter` input. That node puts the clip's sound into its `LATENT` output, which goes to the sampler. The Audio Splitter encodes the clip with the audio VAE (MiniMax H3 audio VAE by default) and masks it.

**Changed in 1.4.0:** the `latent` input and `latent` output are gone. Geiru Reference To Video does that job now. In an older workflow, wire `audio_latent` into Geiru Reference To Video's `audio splitter` input and take its `LATENT` to the sampler.

**Bypass:** tick Bypass to switch the node off. It sends no audio latent, so Geiru Reference To Video leaves the sound alone and the rest of the workflow runs as normal. A bypassed node also lets go of the audio it was holding in the browser's memory.

---

## The editor (✂ Edit)
A small multi-track audio editor:
- Tracks with mute and solo. Only the tracks you can hear get split.
- Add a track, record onto a new track, or drop a file onto a track.
- **Razor** cuts a clip, **Duplicate track** copies a track.
- Drag a clip to move it, drag its edges to trim, and drag its top corners to fade. The mouse pointer shows what a click will do.
- **Alt+drag** copies a clip, **Ctrl+drag** slips the sound inside it.
- Ripple delete, Insert space and Trim to selection work on the main track. **Silence** works on the track you're working in (click a track's name to pick it).
- Drag across a track to select a stretch on it. On a clip, hold Shift and drag.
- **Clip volume** makes the selected clip louder or quieter in dB. The waveform grows and shrinks with it, and turns red where it's too loud.
- **Unlock** a stretch to have MiniMax remake just that part of the sound. It shows pink on the timeline. Everything else stays locked.
- **Crossfade all** sets the fade at every edit point.
- Undo and redo.
- **Voice changer** sidebar converts a voice with ChatterBox, onto a new track or in place. It converts the selected clip, or else the track you picked, or else Main. Drop a file on the sidebar to use it as the target voice. While it runs, Convert becomes a Stop button.

- **Unconvert** (on a clip made with Replace) puts back the sound that was there before it.

**Keys:** Space play · Ctrl+Z / Ctrl+Y undo / redo · Ctrl+X / C / V cut, copy, paste · Delete · W razor · I / O mark in / out · F fit · Home start · hold Shift while scrubbing to snap

Press **Done** to keep your edits. The split uses the edited version.

### Separate audio tracks
Pick a track (click its name) and press **Separate** to split it into parts with Demucs: Vocals, Drums, Bass, Other, or Instrumental (Guitar and Piano with the htdemucs_6s model). The parts go under the track in a folder you can open and close. Each part is its own track, so every tool works on it: cut, move, silence, turn down, mute, or voice-change it. **Undo separation** puts the original track back. Separate is greyed out when there's nothing left to separate.

### Audio output and latent output
By default one edit makes both outputs. Press **Separate audio and latent output** to give the latent its own copy, on its own tab:
- **Audio output** is the full song. Connect it to your video save node, and to the reference if you want.
- **Latent output** is what the model samples on. Mute the music so the singing lines up tighter, or silence an off-screen voice. It never changes the audio output.

The Latent output tab is locked in place: nothing moves, and only Silence, Mute clip, Separate, track mute / solo and volume are there. **Remove latent separation** goes back to one edit. Editing the audio output while the latent has its own copy asks first, because that copy is deleted.

---

## Transcribe
Runs Whisper on the full audio and on each clip by itself. It runs in the background and shows its progress, so long audio doesn't time out. The words show as captions on the timeline, and the `text` output gives the current shot's words. Split and save also writes a `.txt` file for each clip, plus `transcript_timed.txt` with timings.

**Vocals only** takes the music out with Demucs first, so Whisper hears just the voice.

**Chunk transcript at silence** (recommended when the audio is longer than 3 minutes): the full audio is transcribed in pieces of up to 28 seconds, cut at its quiet spots so no word is cut, then put back together with the right times. Each clip still gets its own transcript either way.

---

---

# Geiru Video Splitter

Load one long video, trim, crop and mask it, and split it into H3-length clips. Each time ComfyUI runs, it gives out the clip for the current shot. It's the Audio Splitter's partner for video-to-video edits: mask the part of the picture MiniMax should re-make, and the rest of the picture is kept.

The trim, crop and mask editor is from **[Adudeguyman](https://github.com/Adudeguyman/ComfyUI-Fantastic-MiniMaxH3-PromptBuilder)**'s Fantastic MiniMax H3 Prompt Builder. How the mask is cleaned, grown and fitted to MiniMax H3's latent follows **[drozbay](https://github.com/drozbay/MaskVidExperiments)**'s MaskVidExperiments (Mask Cleanup and Mask To Latent Space). The depth maps are made with **[Rowan3D](https://github.com/Rowan3D/H3Depth)**'s H3Depth.

## How it works
1. Press **Load file** (or click the file row, or drop a video on it).
2. Set the clip length and overlap, the same way as on the Audio Splitter. The timeline shows every clip. Drag on the pictures to scrub, click a numbered box to play that clip.
3. Press **✂ Edit** to trim, crop, rotate or mirror, and **◐ Mask** to mark what MiniMax should re-make. **◩ Depth** builds depth maps of the clips. While you drag either end of the kept part, the picture shows its first and last frame side by side.
4. Wire `av_latent` into Geiru Reference To Video's `video splitter` input and press **Run**. The node finds the shot number from the **Geiru Shot Counter**, or you can wire a number into `shot_number`.

**Split and save** writes every clip to `output/prepped_video/<split name>/`, and **Copy folder path** copies the path of that folder. **Export base video** saves the whole kept video as one clean file. **Save edit** and **Load edit** keep an edit under a name.

**Small previews:** the node plays a small copy of your video, which keeps the browser light. ComfyUI makes it the first time you load a video, and the node plays the full video until it's ready. **✂ Edit** and **◐ Mask** always open the full video, and your clips are always made from the full video. The copies are kept in `input/geiru_video/previews/`. **Clear cache** deletes them, except for the videos loaded now. It doesn't touch your videos, masks, depth maps, saved edits or clips.

**What you see:** the checkboxes under the picture (on the node, next to **Play all**) pick what is shown: **video**, **latent mask**, **masked video** and **depth map**, in any mix. What isn't made yet is greyed out. With the video or depth map on, the fills are see-through, so you can see what's behind them. This only changes the preview, not what the node sends out.

## Size
Geiru Reference To Video's width and height set the size of the clips. When the workflow runs, the video is cropped to that shape and resized to that size. Nothing is stretched.

- The preview shows what will be cropped: the kept part has a dashed outline and the rest is darkened.
- **Snap to video** (under the preview) sets Geiru Reference To Video to your video's aspect ratio at the megapixels set in the size row.
- The size row works like the Kirei Video Resolution node: pick an **aspect ratio**, type the **megapixels**, and pick the **rounding** (floor, nearest or ceil). The width and height follow, in steps of 32. For example, 16:9 at 0.50 MP on ceil gives 960×544.
- You can also type the **width** and **height**. The aspect ratio then changes to the closest one in the list, or to **custom** when none is close. Changing the megapixels always keeps the shape, on custom too.
- The two **locks** decide what happens when you change the width or height:

| Locked | What happens |
|---|---|
| Nothing | The other side stays. The megapixels and aspect ratio follow. |
| Aspect ratio | The other side changes with it, and the megapixels follow. |
| Megapixels | The other side makes up for it, and the aspect ratio follows. |
| Both | The width and height are greyed out. |

- If the width and height are wired from plain number nodes, the button and the boxes change those nodes. If they come from a node that can't be set (a math node), the button shows the aspect ratio and the size to type in by hand.

Without Geiru Reference To Video, the node sizes the clips itself (inside H3's standard picture area by default).

## Mask (◐ Mask)
The mask is built from layers, newest on top. **Add** puts a layer's area into the mask, **Cut** takes it out of the layers below.

**Latent mask settings:** when the node runs, it does three things to the finished mask, after your layers and settings. The button under **Mask settings** opens them. The defaults suit most masks.
1. **Clean up:** specks are removed: spots thinner than about 24 pixels, or that last less than 4 frames. If the whole mask is that small, it's kept.
2. **Grow:** the mask grows 36 pixels, and one frame earlier and later.
3. **Fit to 32-pixel blocks:** that's how H3 reads a mask. With the defaults, every block is fully re-made or fully kept.

**Show Latent Pixel Mask**, next to that button, shows the mask in the blocks the sampler gets. Off, you see its own shape. The masked video always follows the mask's own shape.

- **Auto Mask:** click what you want masked (a green dot), right-click what to leave out (a red dot), or type what it is, then press **Run Auto**. It uses SAM 3.1 through ComfyUI's own SAM 3 nodes, one clip at a time, and carries the mask from clip to clip.
  - **Run on:** Whole video, This clip, or From here to the end. A partial run only changes the clips that run. The clips under the timeline show which ones those are.
  - **resize longest to** shrinks the video before SAM looks at it. The mask is still saved at full size.
  - While it runs the button is a **Stop** button.
  - SAM stays loaded while the Edit screen is open, so running it again is quick. Closing the screen unloads it.
- **Ellipse, rectangle and polygon** shapes, with keyframes.
- **Brush** to paint or erase.
- **Upload alpha mask:** a black-and-white mask video made in another program. Press **Export base video** first and draw your mask on that file, so it lines up.
- **Layer settings:** each layer has its own **grow** (widens it, in the masked video too), **feather** (softens the edge of its fill in the masked video; it doesn't change what MiniMax re-makes), **fill holes**, **invert** and **mask fill** (the colour that covers it in the masked video). **goes to** picks where the layer counts: **both**, **latent mask only** (re-made by MiniMax, the masked video stays clean there) or **masked video only** (covered in the masked video, kept by MiniMax).
- **Mask settings** apply on top of the layers, to the whole mask: grow, feather, fill holes, invert, one mask fill for every layer, and **strength** (100% = fully re-made, lower keeps part of the original). All start at no effect, strength at 100%. **grow** is added on top of the grow in Latent mask settings.
- The preview colours: **cyan** is your mask, **green** is what your grow added, **magenta** is what the latent grow adds. A mask saved before 1.5.5 shows its grow in cyan too, until you Apply it again.
- **mask preview**, next to the checkboxes under the picture, sets how the mask looks while the video plays. **fast** draws a small copy that can be a few frames off on long videos. **full** draws the real mask on every frame. Either way, when you stop, you see the exact frame.
- **Apply these Changes** saves the mask onto the video. The button says **Changes Applied** when everything is saved. The main node then shows the mask on the preview and the timeline.
- **Export masked video** saves the kept video with the fills, as one file. **Export masked clips** cuts every clip like Split and save, with the fills, into `output/prepped_video/<split name>_masked/`.
- **Remove mask from video** takes the saved mask off (your layers stay, and Apply puts it back). **Delete all layers** clears the layers (the saved mask stays until you Apply).

Undo and Redo are buttons. The editor doesn't use Ctrl+Z, because that belongs to ComfyUI.

## Depth (◩ Depth)
Turns the clips into depth maps, near bright and far dark, so the reference only shows shapes and movement. They're made with **[Rowan3D](https://github.com/Rowan3D/H3Depth)**'s H3Depth, which runs on MiniMax H3 itself.

**What you need** (only for depth):
- The [H3Depth](https://github.com/Rowan3D/H3Depth) node pack in `custom_nodes`.
- Its depth LoRA in `models/loras` and its depth head in `models/depth_heads`. Both are on [Hugging Face](https://huggingface.co/Rowan3D/H3Depth); read the license there first.
- A MiniMax H3 Ref2VA model, and the **fp16** H3 video VAE. The int8 VAE isn't supported for depth.

**How to use it**
1. Press **◩ Depth**, pick the clips and press **Build depth**. It goes through ComfyUI's queue, and the time it will take is shown before you start.
2. Set **modified_video output** on the node to **depth map**.
3. Wire `modified_video` into Geiru Media Loader's `video splitter` input and press **Run**.

- **Depth is built once and saved**, in `input/geiru_video/depth/`, so a run doesn't wait for it. If the clip's depth isn't built, the run stops and tells you.
- Clips next to each other are built in one pass, which keeps their brightness steadier. Clips built at different times can differ a little.
- Each clip is saved as it finishes. **Stop** only loses the one in progress.
- **needs a rebuild** shows up when you change the crop, rotation, mirror, size, motion detail or models. Moving the start usually needs one too. Changing the clip length or overlap doesn't.
- **size:** same as the clips, or smaller and much faster. **motion detail:** how finely small, fast things are followed. **invert:** near is dark; no rebuild needed.
- **Depth adjustments** change the depth maps without a rebuild (see below).
- **Export depth video** and **Export depth clips** save them as files, with the adjustments. **Delete depth files** frees the disk space.
- The depth models are unloaded when the build is done.

**Depth adjustments** hide or change details in the depth map, like a backpack your character shouldn't have. Add as many as you want; they're done from top to bottom.

| Adjustment | What it does |
|---|---|
| **Blur** | Smooths out straps, folds and lumps |
| **Threshold** | Flattens everything nearer than the near limit, or farther than the far limit |
| **Fill** | Paints the area one flat depth (a grey) |
| **Color Fill** | Paints the area one flat colour |
| **Levels** | Black, mids and white with a histogram, and output black and white |

- **mask** picks where it works: the whole picture, the whole mask, or one layer from the Mask tab. It follows the mask frame by frame. New layers show up after **Apply these Changes**.
- **grow** widens the picked mask, or shrinks it below 0, and **feather** softens its edge. Both are only for that adjustment; the mask itself doesn't change.
- **opacity** mixes the adjustment with the depth below it.
- **Keyframes:** the diamond next to a setting adds a keyframe at the playhead. After that, changing the setting on another frame adds one there. The arrows step from one to the next, and the strip at the bottom shows them all.
- **Apply these Changes** (Depth tab) saves the adjustments onto the video. The picture shows them right away, but the node keeps using the last applied ones until you press it. The button says **Changes Applied** when everything is saved.
- To mask something only for the depth map, set its layer to **masked video only**, so MiniMax doesn't re-make it.

## Inputs

| Input | What it's for |
|---|---|
| shot_number (optional) | Which shot's clip to give out. Leave it empty to use the Geiru Shot Counter. |
| clip_frames (optional) | The clip length in frames, wired from the same number as your video length. |
| context_overlap (optional) | The overlap in frames, wired from the same number as Geiru Context's head frames. |

## Outputs

| Output | What it is | Connect to |
|---|---|---|
| base_video | This shot's clip with every change except the mask (trim, crop, size), with its sound, at 24 fps. Called `video` before 1.5.0; old workflows keep their wires | Geiru Media Loader's `video splitter` input, or anything that takes VIDEO |
| modified_video | The same clip, changed. **modified_video output** on the node picks how: **masked video** (the masked areas filled, each in its layer's mask fill) or **depth map**. Called `masked_video` before 1.5.16; old workflows keep their wires | Geiru Media Loader's `video splitter` input, when the reference shouldn't show what is being replaced, or should only show shapes and movement |
| frame_count | The clip's length in frames | The length input of your video latent node |
| av_latent | The clip as an H3 audio-video latent. The masked area is re-made, the rest is kept | Geiru Reference To Video's `video splitter` input |
| mask | The area the sampler re-makes | Anything that takes MASK |

The video VAE and audio VAE are picked on the node. A clip with no mask keeps its whole picture.

**Bypass:** tick Bypass to switch the node off. It sends nothing, so Geiru Reference To Video uses its own latent.

---

# Geiru Clip Combiner

Joins your finished shot videos back into one video. It's a panel with buttons, no inputs or outputs. It moved here from the Geiru Context Suite in 1.4.0 because it's a better fit for the Cutting Room. Workflows that already have the node keep working.

It's based on my [Seamless Video Combiner](https://github.com/roycho87/workflows/tree/main/workflows/seamless_video_combiner) workflow and uses the same join math.

If you're going to join your clips with this node or the Seamless Video Combiner, it's better not to use Geiru Context Trim: they need the overlap frames to make the joins, and Trim cuts them off.

1. Pick a folder inside your output folder (the list is searchable, newest first, and looks for new folders each time you open it) and press **Load folder**, or **Load clips** to pick single clips from thumbnails (hover to play them with sound). You can also drop clips onto the clip bar.
2. Put the clips in order on the clip bar, or switch some off. **Clear** empties the clip bar (nothing is deleted from disk).
3. Watch the preview (▶ / ■, frame step, 1× to 3× speed, loop). The two-lane timeline shows the overlaps and joins, and you can drag the join lines.
4. Drag the yellow brackets to save only part of it.
5. Press **Combine**. The video is saved as `combined_00001.mp4` and so on.

Only clips with both picture and sound are listed. Each clip's real length is read from the file, so clips don't need to be the same length.

| Mode | What it does |
|---|---|
| Overlap | The next clip starts at its join frame. The clip before it loses (overlap − join) frames off its end. |
| Trim only odds | Odd clips lose the overlap at both ends, even clips stay whole. Going into an odd clip, the sound blend finishes 50 ms before the cut. |
| End to end | Nothing is cut. |

The sound is blended for 40 ms at every seam and stays the same length as the picture. **Advanced** has the codec (h264 / h265), CRF, preset and pixel format.

It only reads from and saves to ComfyUI's output folder. Clips you drop on the bar are copied into `output/clip_combiner_uploads/`.

Needs ffmpeg (on your system, or from the `imageio-ffmpeg` package).

---

## Example workflows
Start with one of these. The notes inside each one explain how to set it up and what every node does. They also need the [Geiru Context Suite](https://github.com/roycho87/geiru_context_suite).

- [`Geiru_Cutting_Room_ExampleWorkflow.json`](example_workflows/Geiru_Cutting_Room_ExampleWorkflow.json) makes a long video one clip at a time, and each clip picks up where the last one ended. Start from a prompt and references, follow your own audio, or change part of a video. The Clip Combiner joins the clips at the end.
- [`Geiru_Cutting_Room_Upscale.json`](example_workflows/Geiru_Cutting_Room_Upscale.json) is the same workflow with an upscale at the end: each clip is upscaled 1.5x in the same run, right after it's made. See [Upscaling](#upscaling).
- [`Geiru_Hybrid_Windows_ExampleWorkflow.json`](example_workflows/Geiru_Hybrid_Windows_ExampleWorkflow.json) makes one long video in overlapping windows. You approve each window before the next one is made, then the joins are blended.

## Upscaling
The upscaler is in the [Geiru Context Suite](https://github.com/roycho87/geiru_context_suite#geiru-upscale) (1.1.54 or newer): **Geiru Upscale**, **Geiru Decode**, and two optional nodes, **Geiru Upscale LoRA** and **Geiru Protection Override**. The `Geiru_Cutting_Room_Upscale.json` workflow has them wired in.

- Geiru Upscale reads the clip Geiru Save Latent saved. With Geiru Reference To Video in the workflow, the prompt and references are in that file by themselves.
- It continues from the last upscaled clip by itself, so upscale in order from clip 1.
- It needs the **3D** [H3 latent upscaler](https://huggingface.co/LBH-123-AI/Minimax_h3_latent_Upscaler) by LBH-123-AI in `models/latent_upscale_models`.
- Tiling is on in the workflow, for less memory.
- The upscaled clips are saved in `output/geiru_cutting_room_upscaled`. Load that folder in the Clip Combiner to join them.
- Only want low-res? Bypass the **Upscale** group.

## Example workflow: Geiru Christmas Special
[`example_workflows/Geiru_Christmas_Special.json`](example_workflows/Geiru_Christmas_Special.json) makes a music video from one long song, shot by shot: the Audio Splitter gives each shot its piece of the song, Geiru Context carries each shot into the next with degradation protection, and the Clip Combiner joins the clips at the end. The notes in the workflow explain each node, how to run the chain and how to join the clips.

**🎁 Easter egg:** as saved, the workflow is set up for a Christmas special. Get the song and the two pictures, then press **Chain**: it makes a 12-clip chain of the whole song with the current settings.
- **The song:** [We Wish You A Merry Christmas (Lounge Vocal)](https://pixabay.com/music/christmas-we-wish-you-a-merry-christmas-lounge-vocal-featured-anya-saribekyan-646632/) by Art_Roseman, vocals by Anya Saribekyan, on Pixabay. Put it in `ComfyUI/input/geiru_audio/`.
- **The pictures:** [`Santa_Geiru.png`](example_workflows/media/Santa_Geiru.png) and [`Christmas_Morning.png`](example_workflows/media/Christmas_Morning.png), in `example_workflows/media`. Put them in `ComfyUI/input`.

---

## Credits
**Geiru Prompt, Media Loader and Reference To Video**
- **[ethanfel](https://github.com/ethanfel/ComfyUI-H3-Prompt-IDE)**: Geiru Prompt's editor is a copy of his H3 Prompt IDE (GPL-3.0). His README credits **[nkxx188](https://github.com/nkxx188/ComfyUI-MiniMaxH3-Easy)**'s MiniMaxH3-Easy for the reference previews and **[pekkAi-dev](https://github.com/pekkAi-dev/ComfyUI-LegacyWidgetWidthFix)** for the widget width fix.
- **[Adudeguyman](https://github.com/Adudeguyman/ComfyUI-Fantastic-MiniMaxH3-PromptBuilder)**: Geiru Media Loader follows the media loader in Fantastic MiniMax H3 Prompt Builder and uses its file loading code and a cut-down copy of its trim editor (MIT). Parts of his pack come from **[Luisa](https://github.com/Luisacaotica/ComfyUI-MiniMaxH3Mod)**'s ComfyUI-MiniMaxH3Mod (MIT).
- **[Kijai](https://github.com/kijai/ComfyUI-KJNodes)**: Geiru Prompt's window display follows the idea of his Context Windows Visualizer.
- **[NikoDemon80](https://github.com/NikoDemon80/ComfyUI-H3-Motion-Context)**: Geiru Prompt's Motion Context mode works with the Save / Load Latent nodes of his H3 Motion Context, and with Geiru's copies of them.
- See also **[Trent](https://github.com/TrentHunter82/TrentNodes)**'s Window Prompts, a separate take on per-window prompts.

**Geiru Audio Splitter**
- **[Nekodificador](https://github.com/Nekodificador/ComfyUI-NKD-Preview-Tools)**: the editor's layout follows his NKD Audio Timeline (GPL-3.0).
- **[diodiogod](https://github.com/diodiogod/TTS-Audio-Suite)**: the ChatterBox voice changer is built in from TTS Audio Suite (MIT). ChatterBox is by Resemble AI (MIT).
- **[Trent](https://github.com/TrentHunter82/TrentNodes)**: Transcribe is built in from TrentNodes' Whisper code (MIT).
- **[christian-byrne](https://github.com/christian-byrne/audio-separation-nodes-comfyui)**: Separate runs Demucs (by Meta, MIT) the way his audio separation nodes do.
- **[Adudeguyman](https://github.com/Adudeguyman/ComfyUI-Fantastic-MiniMaxH3-PromptBuilder)**: the Audio Splitter's file loader ideas come from Fantastic MiniMax H3 Prompt Builder.

**Geiru Video Splitter**
- **[Adudeguyman](https://github.com/Adudeguyman/ComfyUI-Fantastic-MiniMaxH3-PromptBuilder)**: the trim, crop and mask editor, the layer mask, Auto Mask and the latent mask are from Fantastic MiniMax H3 Prompt Builder (MIT).
- **[drozbay](https://github.com/drozbay/MaskVidExperiments)**: how the mask is cleaned, grown and fitted to H3's latent (Latent mask settings) follows Mask Cleanup and Mask To Latent Space from his MaskVidExperiments (GPL-3.0).
- **[hyukudan](https://github.com/hyukudan/comfyui-video-resolution)**: the size row's aspect ratios, megapixels and rounding follow his Kirei ComfyUI Video Resolution node (MIT).
- **[Rowan3D](https://github.com/Rowan3D/H3Depth)**: the depth maps are made with his H3Depth (GPL-3.0) and its models. It's installed separately; none of its code or models are in this pack.
- **SAM 3.1** by Meta does the Auto Mask, through ComfyUI's own SAM 3 nodes. Its weights come under the [SAM License](https://github.com/facebookresearch/sam3/blob/main/LICENSE).

**Geiru Clip Combiner**
- **[Nekodificador](https://github.com/Nekodificador/ComfyUI-NKD-Preview-Tools)**: the two-lane timeline follows his NKD Timeline and Video Viewer (GPL-3.0).
- **[NikoDemon80](https://github.com/NikoDemon80/ComfyUI-H3-Motion-Context)**: the clip bar follows his Video Oasis Viewer.

Made by roycho87 with Claude.

## License
GPL-3.0. The built-in tools keep their own MIT and Apache-2.0 licenses: see [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
