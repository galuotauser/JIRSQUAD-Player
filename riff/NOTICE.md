# Riff integration

Adapted on 2026-12-17 from rootscripts/riff 0.8.2, revision [43ad858b7dd845faff76733230953ffbb7ed553f](https://github.com/rootscripts/riff/tree/43ad858b7dd845faff76733230953ffbb7ed553f). Copyright belongs to the Riff authors and contributors. This directory's Riff-derived JavaScript is under GNU AGPL version 3, see LICENSE.

engine.js contains the import, lyrics, translation, scoring, stream selection, metadata and cache routines extracted from src/server/server.js. Rebuild with Node and acorn 8 using `node riff/extract.cjs path/to/riff/src/server/server.js`. The extraction excludes the server, update routes and Electron lifecycle, adjusts local module imports and disables the automatic geographic workaround. search-text.js and logger.js come from the same revision. exports.js contains the CSV and JSON parsers from the renderer import module with a small standalone wrapper.

platform.js and worker.js adapt these routines to the MACLOURIER private standard input/output protocol, per-user storage and bundled tools. Browser cookie extraction and third-party yt-dlp plugins are disabled. The host supplies the player, queue, controls and library persistence. The local audio cache defaults to 5 GB. There is no separate Riff HTTP listener. The worker is started with Node and requires RIFF_DATA_DIR and MACLOURIER_TOOLS.

The Windows package includes Node.js (Node-LICENSE.txt), yt-dlp (yt-dlp-LICENSE.txt) and FFmpeg 9.0.2 from imageio-ffmpeg 0.8.2 (GPL v3 or later, FFmpeg-LICENSE.txt). Sources and build information are available from [Node.js](https://github.com/nodejs/node), [yt-dlp](https://github.com/yt-dlp/yt-dlp), [FFmpeg](https://ffmpeg.org/releases/) and [imageio-ffmpeg](https://github.com/imageio/imageio-ffmpeg).

english.js uses Latin trigram profiles from franc-min 6.2.0 (MIT, franc-LICENSE.txt). The translation adapter fixes the language pair to English → Russian.
