# BorderIQ dark UI and motion study

The working website uses the BorderIQ wordmark on graphite surfaces, silver (#EDEDED) text, copper (#E0AD89) primary actions and selections, and Geist. Business values still come from the Java backend. The motion study is a separate recorded demonstration, not a second implementation of the backend.

## Deliverables

- `../frontend/motion-demo.html`: self-contained 1440×1440 composition with embedded Geist and an embedded soundtrack. Open it directly or visit `/motion-demo.html` on the Java server. It starts paused; sound is opt-in.
- `borderiq-motion.mp4`: 14-second H.264/AAC export at 1440×1440, 60 fps.
- `beat-contact-sheet.jpg`: one proof frame for each of the 28 beats.
- `backend-snapshot.json`: recorded synthetic backend data used in the film. It is not a live dashboard.
- `sound-cues.json`: measured generated-tick peak offsets and target beats.
- `render.cjs`: reproducible Playwright → ffmpeg renderer. Install `playwright`, run `npx playwright install chromium`, and have ffmpeg on PATH. `node motion-study/render.cjs --beats-only` generates proof frames. The full render reads soundtrack audio from `MOTION_AUDIO` (default `/tmp/borderiq-film-audio.m4a`). To recreate that file, decode the embedded Audio data URL in the HTML; no original stock track is required.

## Direction

Product: recover dealership inquiries when market conditions change.
Character: exact, composed, tactile.
World: graphite instruments and an after-hours showroom.
Moments: the recovery breakdown and the opportunity evidence.
Signature: a fine copper case marker connecting blocker, change and next action.

Unslop audit: tracked uppercase labels, generic promotional headings and repeated card treatments were the main source-level issues. The revision uses sentence case, task-specific headings, a neutral surface ramp, quiet controls and one emphasized pipeline figure. Existing features and section order remain intact.

## Motion implementation

The working UI uses native accessible inputs and dialogs with optional visual feedback: action buttons morph through working and success/error states; two independently sampled spring edges follow navigation and status filters; chart meters reveal real values; number changes settle; case content swaps exit before entering; search opens with a short lift/blur; notifications persist until dismissed. Native range input controls the FX value while boundary dragging adds a small elastic preview displacement. Reduced-motion preference is read at action time; movement is replaced by short opacity changes. CSS loading rotation is present only while a real operation is active.

The film uses one persistent `#shape` element. All visual frame properties are derived in `window.seek(seconds)` from absolute time. Spring targets sum closed-form step responses; slider drag segments map directly to cursor position. The composition has no CSS transitions, CSS animations or timers controlling its timeline. The optional viewer uses requestAnimationFrame only to call seek. It can be sought in any order, including backwards. The camera and typography have no will-change promotion.

The cursor in the film is a deterministic illustration of interactions. Actual clicks, typing, keyboard navigation and native drags operate the working website. Film controls only play, pause, restart and enable/mute its soundtrack; it does not issue backend mutations.

The film transitions through restore button, loader, check, compact restoration status, comparison, analysis progress, liquid tabs, recovery chart, FX slider, command search and review notification before returning to the restore button. The final notification explicitly represents readiness for human review, not a fabricated task approval. Data and conversions use the recorded backend snapshot; the progress ramp is a demonstration of analysis, not a live request.

## Audio sources and licensing

Music: **Minimal Techno 01**, Alejandro Magaña (A. M.), from [Mixkit’s techno collection](https://mixkit.co/free-stock-music/techno/). Asset ID 162. Usage is governed by the [Mixkit Stock Music Free License](https://mixkit.co/license/modal/musicFree/). The music is embedded as accompaniment to the animation and mixed into the exported video; the original standalone stock track is not included.

A numpy low-frequency spectral-flux/autocorrelation analysis measured approximately **128 BPM**. The excerpt starts at the strong onset near **11.194558 seconds**, then is time-stretched by `atempo=0.9375` to **120 BPM**. This is an onset-based downbeat estimate, not a claim of manually verified musical phrasing. UI ticks were synthesized for this project; their waveform peak index was measured, then subtracted from each intended placement so the peak aligns to the 0.5-second beat grid. A short boundary fade avoids audio clicks; the musical excerpt is not guaranteed to form a seamless musical phrase.

Typeface: [Geist by Vercel](https://github.com/vercel/geist-font), distributed under the SIL Open Font License. The film embeds the Google Fonts version. The working site requests Geist with a system fallback.

Design craft guided by **unslop by Damir Sokolovsky** ([@heydamir](https://x.com/heydamir), [skill project](https://heydamir.design/unslop)), **CC BY 4.0**. Credit is retained in the production CSS and film footer. Timing/choreography was also guided by the motion-design skill by LottieFiles (MIT).

## Verification

- JavaScript syntax and Git whitespace checks pass.
- Actual Chromium tests passed at 1440, 768 and 320px for every application screen: no viewport-level horizontal overflow. Wide data tables retain their own visible scroll containers.
- CSV sample load, restoration, note analysis and opening a case file passed in the browser.
- Search filters commands; one Escape closes it and returns focus. Native FX slider responds to keyboard arrows. File input is keyboard-focusable with a visible 3px outline.
- Rendered axe-core returned zero reported violations on all four populated screens, including its contrast checks.
- 200% text-size reflow and a 320px RTL overflow stress check passed. These are limited mechanical checks, not a full localization or screen-reader certification.
- Reduced-motion media query was exercised in Chromium. No human screen-reader walkthrough was performed.
- The film was checked one frame per beat before export. `seek(0)` and `seek(14)` screenshots are pixel-identical after seeking elsewhere in between.
- Renderer samples 240 times per second. ffmpeg `tmix=frames=4`, frame selection and an explicit 60 fps output create the exported film.

Declared dark contrast: body/card 15.00:1; secondary/raised 7.85:1; muted/raised 6.10:1; copper/soft surface 7.31:1; primary button 15.73:1; positive 8.30:1; warning 8.33:1; danger 7.61:1; control edge/raised 3.53:1; focus/raised 10.06:1.
