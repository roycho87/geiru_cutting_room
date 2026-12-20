# Third-party licenses

Geiru Cutting Room builds in code from these projects. Thank you to all of them.

## Whisper code, from TrentNodes by Trent
https://github.com/TrentHunter82/TrentNodes (geiru_audio_tools/whisper.py)

```
MIT License

Copyright (c) 2025 Trent

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## ChatterBox voice changer code, from TTS Audio Suite by diodiogod
https://github.com/diodiogod/TTS-Audio-Suite (geiru_audio_tools/chatterbox/, geiru_audio_tools/voice.py)

```
MIT License

Copyright (c) 2025 Shmuel Ronen

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

The ChatterBox model and code are by Resemble AI (MIT): https://github.com/resemble-ai/chatterbox .
Some files in geiru_audio_tools/chatterbox/models/s3gen are modified from CosyVoice
(https://github.com/FunAudioLLM/CosyVoice) and keep their Apache-2.0 headers.

## Demucs, by Meta (MIT)
https://github.com/facebookresearch/demucs . Installed as a library (requirements.txt), not copied.
The way Separate runs it follows christian-byrne's audio-separation-nodes-comfyui:
https://github.com/christian-byrne/audio-separation-nodes-comfyui

## Media loading code, from ComfyUI-Fantastic-MiniMaxH3-PromptBuilder by Adudeguyman
https://github.com/Adudeguyman/ComfyUI-Fantastic-MiniMaxH3-PromptBuilder (geiru_media_io.py, unchanged; Geiru Media Loader's layout follows his Media Loader; web/geiru_media_trim.mjs is a cut-down copy of his trim editor)

```
MIT License

Copyright (c) 2026 Adudeguyman

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## H3 Prompt IDE by ethanfel
https://github.com/ethanfel/ComfyUI-H3-Prompt-IDE (web/geiru_prompt/, a renamed copy of version 0.8.26 with Geiru's clip and window controls added)

GPL-3.0, the same license as this pack: see [LICENSE](LICENSE). His README credits nkxx188's ComfyUI-MiniMaxH3-Easy (MIT) for the reference previews and pekkAi-dev's ComfyUI-LegacyWidgetWidthFix for the widget width fix.
