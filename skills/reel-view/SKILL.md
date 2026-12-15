---
name: reel-view
description: Watch a short video from a link: Instagram reels and posts, TikTok, YouTube Shorts, X videos. Use whenever the user pastes an instagram.com/reel, /p/ or /tv link (or another short-video URL) or asks you to watch, view, summarize or react to a reel.
---

# Reel view

`~/.local/bin/reel-view` downloads the video and turns it into things you can read: still frames and a transcript.

```bash
reel-view <url> [seconds-between-frames] [--cookies]
```

- Default is one frame every 2 seconds. Use 1 for fast-cut reels, 3 or more for long videos.
- The output folder is `~/.cache/reel-view/<shortcode>/` (the command prints it). It holds `frame_NNN.jpg`, `transcript.txt` (from whisper.cpp, English) and `info.json` (caption, uploader, likes, views, duration).
- Public reels need no login. Pass `--cookies` only if the download fails with a login or private error. It uses the user's Instagram login from Chrome.

## Watching

1. Run `reel-view` with a Bash timeout of 300000.
2. Read `transcript.txt`, and read the caption from `info.json` with `jq '{title,description,uploader,like_count,view_count,duration}'`.
3. Read the frames as images. For a reel up to 30 seconds, read them all. For a longer one, read about 10 frames spread evenly, then more around any part that matters.
4. Answer from what you saw and heard. Say what is on screen (text overlays, people, the product, the setting), not only what is said. If the transcript is empty or "(no audio)", say the reel is music or has no speech.

Needs `yt-dlp`, `ffmpeg`, `whisper-cli` and a whisper model at `~/.local/share/whisper/ggml-base.en.bin`. Link the `reel-view` script onto your PATH.

## Several reels or an account

- For several links, run them one after another, not in parallel. Each one is heavy on memory.
- To list an account's reels, use Firecrawl Alexandria `scrapecreators` / `instagram/user-reels` with `{"handle": "<user>"}` (about 1 credit). It returns media ids, not URLs. The shortcode is the media id (the part before `_`) encoded in base64 with the alphabet `A-Za-z0-9-_`.

## If it breaks

- If yt-dlp errors, update it with `python3 -m pip install -U --break-system-packages yt-dlp` and retry once.
- Never log in for the user. If a reel needs a login and `--cookies` does not work, tell them.
- Clean up with `rm -rf ~/.cache/reel-view/<code>` when the reel is not needed again.
