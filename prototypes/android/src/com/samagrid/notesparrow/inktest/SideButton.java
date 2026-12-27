package com.samagrid.notesparrow.inktest;

import android.view.InputDevice;
import android.view.MotionEvent;
import android.view.MotionEvent.PointerCoords;
import android.view.MotionEvent.PointerProperties;
import java.util.function.Predicate;

/**
 * Turns the pen into an eraser while its side button is held.
 *
 * <p>The web view hides the side button from the page and uses such strokes to select text. An
 * eraser is passed on normally, so this tells the web view that the pen is one. Pressing the button
 * in the middle of a stroke starts erasing there. Letting go stops the eraser, and the rest of that
 * stroke is dropped so it leaves no stray ink.
 */
final class SideButton {
  private static final int BUTTONS =
      MotionEvent.BUTTON_STYLUS_PRIMARY | MotionEvent.BUTTON_STYLUS_SECONDARY | MotionEvent.BUTTON_SECONDARY;
  /** Samsung pens can send 211 to 214 for down, up, move and cancel while the button is held. */
  private static final int SAMSUNG_FIRST = 211;
  private static final int SAMSUNG_LAST = 214;

  /**
   * Some tablets, such as those running LineageOS, report the pen as part mouse. The web view
   * refuses an eraser from a mouse, so changed strokes always come from a touchscreen pen.
   */
  private static final int SOURCE = InputDevice.SOURCE_TOUCHSCREEN | InputDevice.SOURCE_STYLUS;

  private enum Mode { PEN, ERASER, DROPPED }

  /** How to tell the web view about a held button. Devices differ, so the test app offers all. */
  enum Method {
    /** Say the pen is an eraser. */
    ERASER,
    /** Say it is a plain pen. The page remembers the button from when the pen hovered. */
    PLAIN_PEN,
    /** Change nothing, as in Chrome. The page then uses its text selection workaround. */
    UNCHANGED
  }

  volatile Method method = Method.ERASER;

  private final Predicate<MotionEvent> next;
  private Mode mode = Mode.PEN;
  private long eraserDownTime;

  SideButton(Predicate<MotionEvent> next) {
    this.next = next;
  }

  static boolean isSamsung(int action) {
    return action >= SAMSUNG_FIRST && action <= SAMSUNG_LAST;
  }

  boolean dispatch(MotionEvent event) {
    if (event.getToolType(0) != MotionEvent.TOOL_TYPE_STYLUS || event.getPointerCount() != 1) {
      return next.test(event);
    }
    if (method == Method.UNCHANGED) return next.test(event);
    int action = event.getActionMasked();
    boolean samsung = isSamsung(action);
    if (samsung) action -= SAMSUNG_FIRST;
    boolean held = samsung || (event.getButtonState() & BUTTONS) != 0;

    if (action == MotionEvent.ACTION_DOWN) {
      mode = held ? Mode.ERASER : Mode.PEN;
    } else if (action == MotionEvent.ACTION_MOVE) {
      if (held && mode != Mode.ERASER) {
        if (mode == Mode.PEN) send(event, MotionEvent.ACTION_UP, false);
        mode = Mode.ERASER;
        return send(event, MotionEvent.ACTION_DOWN, true);
      }
      if (!held && mode == Mode.ERASER) {
        mode = Mode.DROPPED;
        return send(event, MotionEvent.ACTION_UP, true);
      }
    }
    if (mode == Mode.DROPPED) return true;
    // The web view keeps only the last point of an event that carries several, so unpack those.
    if (mode == Mode.PEN) return event.getHistorySize() == 0 ? next.test(event) : send(event, action, false);
    return send(event, action, true);
  }

  /** Pass on copies with the given action, as an eraser or a plain pen, and without the button. */
  private boolean send(MotionEvent event, int action, boolean eraser) {
    // The web view tells strokes apart by their start time, so a new one needs its own.
    if (eraser && action == MotionEvent.ACTION_DOWN) eraserDownTime = event.getEventTime();
    long downTime = eraser ? eraserDownTime : event.getDownTime();
    PointerProperties pen = new PointerProperties();
    event.getPointerProperties(0, pen);
    if (eraser && method == Method.ERASER) pen.toolType = MotionEvent.TOOL_TYPE_ERASER;
    PointerProperties[] pens = {pen};

    // One event can carry several earlier points. Each is sent on its own, and only as a move.
    int earlier = action == MotionEvent.ACTION_MOVE ? event.getHistorySize() : 0;
    boolean used = false;
    for (int i = 0; i <= earlier; i++) {
      boolean last = i == earlier;
      PointerCoords[] at = {new PointerCoords()};
      if (last) event.getPointerCoords(0, at[0]);
      else event.getHistoricalPointerCoords(0, i, at[0]);
      long time = last ? event.getEventTime() : event.getHistoricalEventTime(i);
      MotionEvent copy = MotionEvent.obtain(downTime, time, action, 1, pens, at, event.getMetaState(), 0,
          event.getXPrecision(), event.getYPrecision(), event.getDeviceId(), event.getEdgeFlags(),
          eraser ? SOURCE : event.getSource(), event.getFlags());
      try {
        used = next.test(copy);
      } finally {
        copy.recycle();
      }
    }
    return used;
  }
}
