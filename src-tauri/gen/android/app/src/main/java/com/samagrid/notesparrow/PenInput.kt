package com.samagrid.notesparrow

import android.view.InputDevice
import android.view.MotionEvent
import android.view.MotionEvent.PointerCoords
import android.view.MotionEvent.PointerProperties

/**
 * Prepares pen strokes for the web view, which would otherwise lose two things:
 *
 * - The side button. The web view hides it from the page and uses such strokes to select text, so
 *   while the button is held the pen is passed on as an eraser. Pressing it in the middle of a
 *   stroke starts erasing there. Letting go stops the eraser, and the rest of that stroke is
 *   dropped so it leaves no stray ink.
 * - Pen points. When one event carries several, the web view keeps only the last, so each point is
 *   passed on separately.
 */
class PenInput(private val next: (MotionEvent) -> Boolean) {
  private enum class Mode { PEN, ERASER, DROPPED }

  private var mode = Mode.PEN
  private var eraserDownTime = 0L

  fun dispatch(event: MotionEvent): Boolean {
    if (!isPen(event) || event.pointerCount != 1) return next(event)
    var action = event.actionMasked
    val samsung = isSamsung(action)
    if (samsung) action -= SAMSUNG_ACTIONS.first
    val held = samsung || event.buttonState and BUTTONS != 0

    if (action == MotionEvent.ACTION_DOWN) {
      mode = if (held) Mode.ERASER else Mode.PEN
    } else if (action == MotionEvent.ACTION_MOVE) {
      if (held && mode != Mode.ERASER) {
        if (mode == Mode.PEN) send(event, MotionEvent.ACTION_UP, eraser = false)
        mode = Mode.ERASER
        return send(event, MotionEvent.ACTION_DOWN, eraser = true)
      }
      if (!held && mode == Mode.ERASER) {
        mode = Mode.DROPPED
        return send(event, MotionEvent.ACTION_UP, eraser = true)
      }
    }
    return when (mode) {
      Mode.DROPPED -> true
      Mode.PEN -> if (event.historySize == 0) next(event) else send(event, action, eraser = false)
      Mode.ERASER -> send(event, action, eraser = true)
    }
  }

  /** Pass on a copy for each point in the event, with the given action and without the button. */
  private fun send(event: MotionEvent, action: Int, eraser: Boolean): Boolean {
    // The web view tells strokes apart by their start time, so a new one needs its own.
    if (eraser && action == MotionEvent.ACTION_DOWN) eraserDownTime = event.eventTime
    val pen = PointerProperties().also { event.getPointerProperties(0, it) }
    if (eraser) pen.toolType = MotionEvent.TOOL_TYPE_ERASER

    val earlier = if (action == MotionEvent.ACTION_MOVE) event.historySize else 0
    var used = false
    for (i in 0..earlier) {
      val last = i == earlier
      val at = PointerCoords()
      if (last) event.getPointerCoords(0, at) else event.getHistoricalPointerCoords(0, i, at)
      val copy = MotionEvent.obtain(
        if (eraser) eraserDownTime else event.downTime,
        if (last) event.eventTime else event.getHistoricalEventTime(i),
        action, 1, arrayOf(pen), arrayOf(at), event.metaState, 0,
        event.xPrecision, event.yPrecision, event.deviceId, event.edgeFlags,
        if (eraser) TOUCH_PEN else event.source, event.flags,
      )
      try {
        used = next(copy)
      } finally {
        copy.recycle()
      }
    }
    return used
  }

  companion object {
    private const val BUTTONS =
      MotionEvent.BUTTON_STYLUS_PRIMARY or MotionEvent.BUTTON_STYLUS_SECONDARY or MotionEvent.BUTTON_SECONDARY

    /** Samsung pens can send these for down, up, move and cancel while the button is held. */
    private val SAMSUNG_ACTIONS = 211..214

    /**
     * Some tablets, such as those running LineageOS, report the pen as part mouse. The web view
     * refuses an eraser from a mouse, so erasing always comes from a touchscreen pen.
     */
    private const val TOUCH_PEN = InputDevice.SOURCE_TOUCHSCREEN or InputDevice.SOURCE_STYLUS

    fun isPen(event: MotionEvent) = event.getToolType(0) == MotionEvent.TOOL_TYPE_STYLUS

    fun isSamsung(action: Int) = action in SAMSUNG_ACTIONS
  }
}
