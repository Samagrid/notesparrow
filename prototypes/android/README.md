# Android ink test app

The [ink prototype](../ink/README.md) inside a small Android app. It answers two questions before the real app is built with Tauri, which shows its screens in the same Android web view:

1. Does writing feel as good in an app as it does in Chrome?
2. Can the app make the pen's side button erase properly?

Nothing is saved. The app has no permissions and does not use the internet.

## Build it

Needs Node 22.18 or later, the Android SDK, and Android Studio or JDK 17 or later. Run `npm install` once in `prototypes/ink`, then run `node build.mjs` here. The result is `dist/ink-test.apk`.

To install it on a tablet with USB debugging turned on: `adb install -r dist/ink-test.apk`.

## Side button

`SideButton.java` sees the button before the web view does, and presents the pen as an eraser while the button is held. Compared with the [workaround for Chrome](../ink/README.md#pen-side-button):

| | Chrome | This app |
|---|---|---|
| Hold, then rub | Erases | Erases |
| Hold, then tap | Nothing | Erases |
| Press in the middle of a stroke | Nothing | Starts erasing there |
| Let go in the middle of a stroke | Stops erasing | Stops erasing |

The first build did not erase on the project's tablet, a Galaxy Tab S6 Lite running LineageOS (Android 17, WebView 154). Android reports that pen as part mouse, and the web view refuses an eraser that comes from a mouse. Changed strokes are now marked as coming from a touchscreen pen.

Because devices differ, the Test panel offers three ways to handle the button:

1. Tell the web view that the pen is an eraser. This is the default.
2. Tell it that the pen is a plain pen, and let the page remember that the button was held. Pressing in the middle of a stroke does not work.
3. Change nothing, and rely on the workaround for Chrome.

Copy readings adds a log of what the pen sent, what the web view accepted and what the page received.

Tested on an Android 16 emulator with WebView 159 and two virtual pens, one a touchscreen pen and one like the tablet's. All three ways erase when the button is held before the pen lands, and the first is confirmed on the tablet.

Open issue: a press in the middle of a stroke sometimes stops erasing early. It happened in 5 of 40 tries on the emulator. Lifting the pen and touching again works.

## Pen points

Android saves up pen points and delivers them together once per frame. The web view then keeps only the last point of each delivery, so fast writing loses its shape. On the tablet, build 0.2 received 61 points per second, against about 360 in Chrome.

Since build 0.3 the app asks Android not to hold points back, and passes each point on separately. In a fast squiggle of 400 points on the emulator, build 0.2 kept 31 to 39 of them and build 0.3 kept all 400. The rate on the tablet has not been measured again yet.

The real app needs both parts of this: the side button and the separate points.
