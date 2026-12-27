# Ink prototype

One page for testing how handwriting feels in a browser: pen, eraser, pan and zoom. It decides whether NoteSparrow can use web ink on Android or needs a native ink layer.

Nothing is saved. Reloading the page clears it.

## Run it

Needs Node 22.18 or later. Run `npm install` once in this folder.

- **On this computer:** `npm run dev`, then open <http://localhost:5173>.
- **On a tablet, by Wi-Fi:** `npm run tablet`, then open the `https://` Network address it prints, in Chrome on the same Wi-Fi. Chrome warns about the certificate because it was made on your computer. Choose Advanced, then Proceed.
- **On a tablet, by USB:** turn on USB debugging, run `npm run dev` and `adb reverse tcp:5173 tcp:5173`, then open <http://localhost:5173> on the tablet.

Do not use a plain `http://` Wi-Fi address. Browsers hide some pen points on pages that are not secure, which makes the ink look worse than it is.

## Controls

| Input | Action |
|---|---|
| Pen, or left mouse button | Draw or erase |
| Pen side button held, or eraser end | Erase until let go |
| One finger | Move the page |
| Two fingers | Zoom and move |
| Wheel, Ctrl + wheel | Scroll, zoom |

The Test button shows settings to compare and measurements of the last stroke. "Pen event to drawing" is only the software part of the lag. The screen and pen hardware add more, so judge the total with slow-motion video.

## Tablet results, 2026-12-26

Tested with a pen on the project's Android tablet, in Chrome 159.

| Low-latency canvas | Predict ahead | How it felt | Pen event to drawing |
|---|---|---|---|
| On | On | Lag after a few seconds, growing with time | 1.8 ms |
| On | Off | Same lag | 1.9 ms |
| Off | On | Little or no lag, similar to Samsung Notes | 2.9 ms |
| Off | Off | No lag | 2.4 ms |

Both settings are now off by default. All four runs received about 360 points per second, with pressure.

The low-latency setting changes two things together: the kind of canvas, and drawing on every raw pen event instead of once per frame. The test does not show which one causes the lag. The drawing code stays fast in every run, so the delay builds up after it, in the browser.

### Pen side button

Hold the side button, then touch the page: the pen erases until the button is let go.

Chrome on Android makes this hard. According to Chromium's source, read on 2026-12-26:

- While the pen hovers, the button is reported with the same code as the tip.
- If the button is held as the pen lands, Chrome uses the stroke to select text and the page receives no pen events ([stylus_text_selector.cc](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/content/browser/renderer_host/input/stylus_text_selector.cc)).
- If the button is pressed after the pen lands, the page is never told ([pointer_event_factory.cc](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/third_party/blink/renderer/core/events/pointer_event_factory.cc), bug 816504).

`src/held-sheet.ts` works around the second point. While the button is held, an invisible sheet of dots covers the page. Chrome selects the dots under the pen, and the end of that selection gives the pen's position, to about 5 pixels.

Limits:

- The button must be pressed before the pen touches the page.
- A tap does not erase. The pen has to move a little.
- After letting go in the middle of a stroke, lift the pen before writing again.
- This relies on how Chrome behaves today, not on a web standard, so a Chrome update could break it.

Tested on an Android 16 emulator with a virtual pen and WebView 134, at the tablet's screen size. Holding the button also erases on the tablet itself, with its real pen.

## Check the code

`npm test` runs the geometry tests. `npm run build` checks types and builds.
