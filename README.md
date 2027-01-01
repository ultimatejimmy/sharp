# Sharp Composer

A piano arranging app, called Sharp for short. Play a phrase on a MIDI keyboard and Sharp writes it down, rhythm included.
Works on Android tablets, Chromebooks and Windows (Chrome or Edge), installs like an app, and works offline.

- **Note by note:** pick a length, press keys. On a touchscreen, Build chord collects a chord one tap at a time, for screens that can't feel every finger. This is the default, and the last way used is remembered.
- **Play it in:** play a phrase at any speed and pause. Sharp guesses the rhythm; one tap makes the whole phrase shorter, longer, or exactly 1, 2 or 4 measures. An optional metronome counts you in and keeps the beat.
- **Both hands at once:** choose Both and Sharp sorts the notes onto the two staves, even when the hands don't land exactly together, or move any notes between hands afterwards.
- **Instruments:** about fifty, alone or together in one score. Pipe organ has a pedal staff, guitars and other fretted instruments have tab (with alternate tunings for guitar) and an on-screen fretboard, and drums have a percussion staff and on-screen pads. Print all the instruments or just one.
- **Two voices per hand**, with no rests shown for a voice that isn't playing.
- **Notation:** down to 64ths, ties, triplets, duplets, quintuplets, grace notes, articulations, ornaments, dynamics, slurs, hairpins, pedal, 8va and 15ma, rit. and accel., repeats, endings, D.C., D.S. and codas. All of it plays back and exports.
- **Clef changes** (treble, bass, alto) on any staff, for a few notes or from a point onward.
- **Tempo, key and time signature** anywhere, note colors, copy and paste, undo.
- **Export** PDF, audio (MP3), MusicXML and MIDI, for all the instruments or, as PDF and audio, for just one.
- **Get ready to publish** checks a score against what ArrangeMe asks for (`src/publish.ts`) and makes the PDF to upload there.
- **Change** the key, time signature, tempo and measures from the bar under the music, which always shows what they are. Panels open over the music, so the page never jumps.
- **Select** by dragging along the notes, over as many measures as you like, and pull the ring at either end to change it. One staff at a time, or several if you turn that on in Settings.
- **Listen on YouTube** beside the score: play, pause, jump back a few seconds, repeat a part, slow it down, or match spots in the video to measures and switch between the two (`src/video.ts`). YouTube's script is only fetched once a video is chosen. People who are signed in can search for music, through the server, if it has a key (`server/README.md`).
- **On a phone** (`useSmall` in `src/ui/parts.tsx`) there is one row of buttons above the music and one below. The rest is in the More menu (`src/ui/More.tsx`).
- **Import** PDFs exported from flat.io, MuseScore and similar apps (real notation, not scans), plus MusicXML and MIDI, with all their instruments. It tells you which measures to double-check.
- **Top of the page:** title, subtitle, composer, arranger, words, notes for the player and copyright.

Clarinet, saxophone, trumpet, horn and other transposing instruments are written the way their players read them, which can be turned off for each one. Chord symbols and up to four verses of lyrics are under Symbols. So are finger numbers, rolled chords, tremolos, glissandos, written directions, section names and changing the key of a whole piece (`src/transpose.ts`). Not there yet: guitar bends and slides.

Scores are stored on the device. Use "Back up all" to move them, or sign in to sync them.

The full list is in [features.md](features.md). Update it when a feature changes: the build (`scripts/about.ts`) turns it into the [features page](https://sharp.jimmypautz.com/features), `llms.txt` and the text in `index.html` that search engines and AI tools read, since they don't run the app.

## How it works

Notes live on a plain timeline (`src/model.ts`). Written notation is worked out from that timeline each time (`src/notate.ts`) and never stored, so editing one note cannot change the length of another. The rhythm guesser is `src/quantize.ts`. `src/perform.ts` turns the written score into what is heard, taking repeats and shaping dynamics, for both playback and MIDI export.

Import is in `src/import`: `pdf.ts` pulls shapes and characters out of the file, `glyphs.ts` names the music symbols, `page.ts` works out staves, chords and symbols from their positions, `words.ts` tells chord symbols, lyrics and section names apart, `timing.ts` finds the rhythm that makes each measure add up, and `assemble.ts` builds the score.

Instruments are listed in `src/instruments.ts`, and `src/drums.ts` says which drum each pitch is and where it is written. A score has a list of parts, and `layout()` in `src/model.ts` turns that into staves. `src/tab.ts` picks strings and frets. Sounds in `public/sounds` are small files of looped recordings, fetched the first time an instrument is used and kept for offline use.

`src/export/pdf.ts` writes PDF files itself from the drawn page. On paper `render.ts` spaces the music closer than on screen, breaks the piece into evenly filled lines, and draws each line twice so the staves end up only as far apart as the notes need; `pdf.ts` then fits the lines onto pages. The header and footer that repeat on every page are worked out in `src/running.ts`, for the PDF and for the browser's own printing. The letter and music shapes it uses are in `src/export/outlines.json`, made by `scripts/outlines.py` from Leland and Edwin, the fonts MuseScore uses.

`src/library.ts` holds what the list of scores can do: searching, sorting, tags and playlists. Tags are kept on each score, playlists in a list of their own; a backup has both.

## Development

    npm install
    npm run dev       # try it locally
    npm test          # music logic
    npm run e2e       # builds, then plays the app with a pretend keyboard (needs Playwright)
    npm run build     # writes the published site to docs/

GitHub Pages serves the `docs/` folder of `main`, so commit it after building.

## Credits

Piano: Salamander Grand Piano V3 by Alexander Holm, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Other instruments: MuseScore_General by S. Christian Collins, FluidR3Mono by Michael Cowgill and FluidR3 by Frank Wen (MIT; full notice in [`public/sounds/LICENSE.txt`](public/sounds/LICENSE.txt)). Audio files: [LAME](https://lame.sourceforge.io) (LGPL), built by [wasm-media-encoders](https://github.com/arseneyr/wasm-media-encoders) (MIT). Notation: [VexFlow](https://github.com/vexflow/vexflow) (MIT). Music and text on the page: Leland and Edwin by MuseScore (SIL Open Font License; full notice in [`public/fonts/LICENSE.txt`](public/fonts/LICENSE.txt)).

## Accounts

Signing in is optional and syncs scores between devices. The server is in [`server`](server/README.md). `src/cloud.ts` does the syncing: a device is always complete by itself, changes are only accepted on top of the newest version, and when two devices changed the same score both are kept.
