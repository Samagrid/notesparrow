package com.samagrid.notesparrow

import android.app.Activity
import android.content.ContentValues
import android.net.Uri
import android.os.Build
import android.provider.MediaStore.Downloads
import androidx.annotation.RequiresApi
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@InvokeArg
class StartArgs {
  lateinit var name: String
}

@InvokeArg
class FinishArgs {
  lateinit var uri: String
  var keep: Boolean = false
}

/** Puts a new file in the tablet's Downloads. Used by src-tauri/src/save.rs. */
@TauriPlugin
class DownloadsPlugin(private val activity: Activity) : Plugin(activity) {
  /** Before Android 10, an app needs a permission to write there. */
  @Command
  fun available(invoke: Invoke) {
    invoke.resolve(JSObject().put("available", Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q))
  }

  /** Other apps do not see the file until it is finished. */
  @RequiresApi(Build.VERSION_CODES.Q)
  @Command
  fun start(invoke: Invoke) = answer(invoke) {
    val values = ContentValues().apply {
      put(Downloads.DISPLAY_NAME, invoke.parseArgs(StartArgs::class.java).name)
      put(Downloads.MIME_TYPE, "application/pdf")
      put(Downloads.IS_PENDING, 1)
    }
    val files = activity.contentResolver
    val uri = files.insert(Downloads.EXTERNAL_CONTENT_URI, values) ?: error("Downloads is not available.")
    val file = files.openFileDescriptor(uri, "w") ?: error("Downloads is not available.")
    JSObject().put("uri", uri.toString()).put("fd", file.detachFd())
  }

  /** Android may have added a number to the name, so this gives back the real one. */
  @RequiresApi(Build.VERSION_CODES.Q)
  @Command
  fun finish(invoke: Invoke) = answer(invoke) {
    val args = invoke.parseArgs(FinishArgs::class.java)
    val files = activity.contentResolver
    val uri = Uri.parse(args.uri)
    var name = ""
    if (args.keep) {
      files.update(uri, ContentValues().apply { put(Downloads.IS_PENDING, 0) }, null, null)
      files.query(uri, arrayOf(Downloads.DISPLAY_NAME), null, null, null)?.use {
        if (it.moveToFirst()) name = it.getString(0)
      }
    } else {
      files.delete(uri, null, null)
    }
    JSObject().put("name", name)
  }

  private fun answer(invoke: Invoke, work: () -> JSObject) {
    try {
      invoke.resolve(work())
    } catch (e: Exception) {
      invoke.reject(e.message ?: "The file could not be saved.")
    }
  }
}
