# Geiru Cutting Room

ComfyUI nodes for making long MiniMax H3 videos, shot by shot or window by window.

| Node | What it does |
|---|---|
| **Geiru Prompt** | One prompt editor that holds a prompt for every window or every clip of a chain. |
| **Geiru Media Loader** | Holds the reference pictures, videos and audio for each clip or window. |
| **Geiru Reference To Video** | MiniMax H3 Reference To Video, fed by the two nodes above. One conditioning per window. |
| **Geiru Audio Splitter** | Load, record, edit and split one long audio track into H3-length clips, one per shot. |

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

No other node packs are needed. Separate (Demucs), Transcribe (Whisper) and the voice changer (ChatterBox) are built in. Each downloads its model the first time you use it. The voice changer also uses ChatterBox weights you already have in `models/TTS/chatterbox/English/`, if TTS Audio Suite put them there.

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
- **References carry forward.** A new clip starts with the files of the clip before it. Each file shows where it came from.
- **Other references in this chain:** files other clips used that the current one doesn't. Click one to bring it in.
- A file that was moved or deleted is marked "file missing".
- `audio splitter` (optional): this clip's audio from Geiru Audio Splitter. It becomes the first audio reference. When the Audio Splitter is bypassed (its bypass switch, or the node itself), its audio is left out.
- **Trim (✂):** every video and audio card has a ✂ button that opens a trim popup. Drag the two handles (or type start and end, or press `[` and `]` at the playhead) to keep only part of the file. Space plays the kept part, the mouse wheel zooms, and audio shows a waveform. The card then shows the kept part, and the popup warns when it is under 2 or over 15 seconds, the reference lengths MiniMax H3 was trained on. A trim belongs to the clip or window you're looking at and carries forward with the file; a trimmed video's own sound is trimmed with it.

## Geiru Reference To Video
MiniMax H3 Reference To Video, fed by the two nodes above. It runs the stock node's own code.

| Input | What it's for |
|---|---|
| clip, vae, audio_vae | Same as the stock node |
| prompt | From Geiru Prompt (or any text) |
| references | From Geiru Media Loader |
| width, height, length, ref_image_size | Same as the stock node |

Outputs: `positive` and `LATENT`, same as the stock node.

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

**Open clips folder** opens that folder once the clips have been saved.

**Export** saves the whole edited track as one file, not split, to `output/geiru_audio_exports/`.

**Save edit** and **Load edit** keep an edit under a name so you can come back to it later: the audio file, every cut, track and clip, the unlocked stretches and the voice changer settings. Load edit works on an empty node. Saved edits live in `input/geiru_audio/sessions/` and point at the audio files in your input folder, so leave those where they are. Each time you press Done, an autosave is also kept, and loading that file again offers to restore it.

---

## Inputs

| Input | What it's for |
|---|---|
| shot_number (optional) | Which shot's clip to give out. Leave it empty to use the Geiru Shot Counter. |
| latent (optional) | The latent on its way to the sampler, from your video latent node (for example MiniMax H3 Reference To Video). |
| clip_frames (optional) | The clip length in frames, wired from the same number as your video length, so the two always match. It replaces the clip seconds box when you press Run. |
| context_overlap (optional) | The overlap in frames, wired from the same number as Geiru Context's head frames. It replaces the overlap box when you press Run. |

When the clip length in frames is a multiple of 3 (for example 243 or 345), the length shows green: those lengths keep the sound on H3's frame grid.

## Outputs

| Output | What it is | Connect to |
|---|---|---|
| audio | This shot's clip, stereo | Preview Audio, Save Audio, a video save node |
| audio_latent | The clip as an H3 audio latent, locked except the parts you unlocked | LTXVConcatAVLatent, if you join picture and sound yourself |
| frame_count | The clip's length in frames | The length input of your video latent node |
| text | The words spoken in this shot's clip, after Transcribe | A prompt box or a find-and-replace text node |
| latent | Your incoming latent with its sound swapped for this clip | The sampler's latent input |

**The easy way:** wire your video latent into `latent` and take `latent` out to the sampler. The node encodes the clip with the audio VAE (MiniMax H3 audio VAE by default), masks it, and joins it for you.

**Bypass:** tick Bypass to switch the node off. The latent passes straight through, so the rest of the workflow runs as normal.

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

Made by roycho87 with Claude.

## License
GPL-3.0. The built-in tools keep their own MIT and Apache-2.0 licenses: see [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
