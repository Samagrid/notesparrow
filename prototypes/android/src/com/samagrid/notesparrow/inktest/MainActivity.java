package com.samagrid.notesparrow.inktest;

import android.app.Activity;
import android.net.Uri;
import android.os.Bundle;
import android.view.MotionEvent;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.IOException;
import java.util.ArrayDeque;
import java.util.Map;

/** Shows the ink prototype in Android's web view, as the real app will. */
public class MainActivity extends Activity {
  /** Browsers only report every pen point on a secure address. Nothing is loaded from the network. */
  private static final String HOME = "https://ink.localhost/index.html";
  private static final Map<String, String> TYPES =
      Map.of("html", "text/html", "js", "text/javascript", "css", "text/css");

  private final SideButton sideButton = new SideButton(event -> {
        boolean used = super.dispatchTouchEvent(event);
        note("  sent", event, used ? " used" : " refused");
        return used;
      });
  /** What the pen sent lately, with repeats counted, for the page's Copy readings button. */
  private final ArrayDeque<String> log = new ArrayDeque<>();
  private String lastLine = "";
  private int repeats;

  @Override
  protected void onCreate(Bundle state) {
    super.onCreate(state);
    WebView web = new WebView(this);
    web.getSettings().setJavaScriptEnabled(true);
    web.setWebViewClient(new WebViewClient() {
      @Override
      public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        return open(request.getUrl());
      }
    });
    WebView.setWebContentsDebuggingEnabled(true); // this is only a test app
    web.addJavascriptInterface(new Bridge(), "inkTest");
    setContentView(web);
    web.requestFocus(); // without it, the web view does not select text for method 3
    web.loadUrl(HOME);
  }

  private WebResourceResponse open(Uri url) {
    String path = String.valueOf(url.getPath()).substring(1);
    String type = TYPES.getOrDefault(path.substring(path.lastIndexOf('.') + 1), "application/octet-stream");
    try {
      return new WebResourceResponse(type, "utf-8", getAssets().open(path));
    } catch (IOException missing) {
      return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", Map.of(), null);
    }
  }

  @Override
  public boolean dispatchTouchEvent(MotionEvent event) {
    note("touch", event, "");
    // Android normally saves up pen points and delivers them once per frame, and the web view then
    // keeps only the last one. This asks for every point at once, until the pen is lifted.
    if (event.getActionMasked() == MotionEvent.ACTION_DOWN && event.getToolType(0) == MotionEvent.TOOL_TYPE_STYLUS) {
      getWindow().getDecorView().requestUnbufferedDispatch(event);
    }
    return sideButton.dispatch(event);
  }

  @Override
  public boolean dispatchGenericMotionEvent(MotionEvent event) {
    note("other", event, "");
    // Android may not count Samsung's own action codes as touches.
    if (SideButton.isSamsung(event.getActionMasked())) return sideButton.dispatch(event);
    // The side button's own press and release. The strokes already carry the button.
    int action = event.getActionMasked();
    if (event.getToolType(0) == MotionEvent.TOOL_TYPE_STYLUS && sideButton.method != SideButton.Method.UNCHANGED
        && (action == MotionEvent.ACTION_BUTTON_PRESS || action == MotionEvent.ACTION_BUTTON_RELEASE)) {
      return true;
    }
    return super.dispatchGenericMotionEvent(event);
  }

  private void note(String where, MotionEvent event, String result) {
    if (event.getToolType(0) == MotionEvent.TOOL_TYPE_FINGER) return;
    String line = where + " action " + event.getActionMasked() + " tool " + event.getToolType(0)
        + " button " + event.getButtonState() + " pens " + event.getPointerCount()
        + " source " + Integer.toHexString(event.getSource()) + " flags " + Integer.toHexString(event.getFlags())
        + result;
    synchronized (log) {
      // A stroke alternates between what came in and what was sent on, so look two lines back.
      if (log.contains(line) && (line.equals(lastLine) || line.equals(beforeLast()))) {
        repeats++;
        return;
      }
      if (repeats > 0) log.add("  (repeated " + repeats + ")");
      repeats = 0;
      log.add(line);
      lastLine = line;
      while (log.size() > 60) log.removeFirst();
    }
  }

  private String beforeLast() {
    String[] lines = log.toArray(new String[0]);
    return lines.length < 2 ? "" : lines[lines.length - 2];
  }

  /** The few things the page may ask of the app. */
  private final class Bridge {
    @JavascriptInterface
    public void setMethod(String name) {
      sideButton.method = SideButton.Method.valueOf(name);
      synchronized (log) {
        log.clear();
        lastLine = "";
        repeats = 0;
      }
    }

    @JavascriptInterface
    public String penLog() {
      synchronized (log) {
        return String.join("\n", log) + (repeats > 0 ? "\n  (repeated " + repeats + ")" : "");
      }
    }
  }
}
