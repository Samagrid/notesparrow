package com.samagrid.notesparrow

import android.graphics.Color
import android.os.Bundle
import android.os.Process
import android.view.MotionEvent
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.SystemBarStyle
import androidx.activity.addCallback
import androidx.activity.enableEdgeToEdge

class MainActivity : TauriActivity() {
  private var page: WebView? = null
  private val pen = PenInput { super.dispatchTouchEvent(it) }

  override fun onCreate(savedInstanceState: Bundle?) {
    // Tauri works with one window per process, and quits when the old one is gone. Android starts
    // a window that was just opened again in a new process, so a second one simply asks for that.
    if (hasOpened && savedInstanceState == null) endProcess()
    hasOpened = true
    showBars(getPreferences(MODE_PRIVATE).getBoolean(DARK, false))
    // Used when the page has nowhere to go back to. A note that was reopened at the start still
    // closes first. After that, this keeps the app ready instead of closing it.
    onBackPressedDispatcher.addCallback(this) {
      page?.evaluateJavascript("location.hash.startsWith('#/note/') && (location.replace('#/'), true)") {
        if (it != "true") moveTaskToBack(true)
      }
    }
    super.onCreate(savedInstanceState)
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    page = webView
    // Android's text size setting would also change the text on the pages, which then leaves its
    // ruled lines and breaks in other places than on the user's other devices.
    webView.settings.textZoom = 100
    webView.addJavascriptInterface(Bars(), "AndroidBars")
  }

  /** The icons in the status bar have to suit the app's theme, which may differ from Android's. */
  private fun showBars(dark: Boolean) {
    val style = if (dark) SystemBarStyle.dark(Color.TRANSPARENT) else SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
    enableEdgeToEdge(style, style)
    // Behind the page, and so what shows while the app starts.
    window.decorView.setBackgroundColor(Color.parseColor(if (dark) "#17102B" else "#FBFAFD"))
  }

  /** What the page can ask for. It only ever sets these colours. */
  private inner class Bars {
    @JavascriptInterface
    fun dark(on: Boolean) = runOnUiThread {
      getPreferences(MODE_PRIVATE).edit().putBoolean(DARK, on).apply()
      showBars(on)
    }
  }

  override fun onDestroy() {
    // Tauri would quit now too, but in a way that can crash Android's drawing thread.
    if (!isChangingConfigurations) endProcess()
    super.onDestroy()
  }

  /** Every finished stroke is already saved, so nothing is lost. */
  private fun endProcess() = Process.killProcess(Process.myPid())

  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    // Android normally saves up pen points and delivers them once per frame. This asks for each
    // one at once, until the pen is lifted.
    if (event.actionMasked == MotionEvent.ACTION_DOWN && PenInput.isPen(event)) {
      window.decorView.requestUnbufferedDispatch(event)
    }
    return pen.dispatch(event)
  }

  override fun dispatchGenericMotionEvent(event: MotionEvent): Boolean {
    val action = event.actionMasked
    // Android may not count Samsung's own action codes as touches.
    if (PenInput.isSamsung(action)) return pen.dispatch(event)
    // The side button's own press and release. The strokes already carry the button.
    val button = action == MotionEvent.ACTION_BUTTON_PRESS || action == MotionEvent.ACTION_BUTTON_RELEASE
    if (button && PenInput.isPen(event)) return true
    return super.dispatchGenericMotionEvent(event)
  }

  private companion object {
    const val DARK = "dark"
    var hasOpened = false
  }
}
