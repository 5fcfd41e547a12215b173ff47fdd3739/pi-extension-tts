# pi TTS Extension 🔊

A pi coding agent extension that adds text-to-speech capabilities, allowing the agent to speak its responses aloud.

## Features

- **`speak` tool** — The LLM can call `speak` to read text aloud
- **`/tts` command** — Toggle TTS on/off; when on, all assistant text responses are automatically spoken
- **Auto-speak mode** — Reads assistant responses aloud at each `turn_end`
- **macOS `say` backend** — Uses the native `say` command (cross-platform backends can be added)
- **Voice & rate control** — Configurable voice and speech rate via `/tts voice <name>` and `/tts rate <number>`
- **Status widget** — Shows TTS state in the footer

## Installation

```bash
# Copy to global extensions
cp tts.ts ~/.pi/agent/extensions/

# Or test directly
pi -e ./tts.ts
```

## Usage

```
/tts              # Toggle auto-speak on/off
/tts voice Alex   # Set voice (macOS voices: Alex, Samantha, Daniel, etc.)
/tts rate 200     # Set speech rate (words per minute)
/tts voices       # List available voices
/tts stop         # Stop current speech
```

The LLM can also call the `speak` tool directly to say specific text.

## Requirements

- **macOS** with `say` command (built-in)
- Future: configurable backends (espeak, piper, cloud TTS APIs)
