package com.samagrid.notesparrow

import android.accounts.Account
import android.app.Activity
import androidx.activity.result.ActivityResult
import androidx.activity.result.IntentSenderRequest
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.AuthorizationResult
import com.google.android.gms.auth.api.identity.ClearTokenRequest
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.common.api.CommonStatusCodes
import com.google.android.gms.common.api.Scope

@InvokeArg
class TokenArgs {
  /** Show Google's window if the user has to sign in. */
  var ask: Boolean = false
  /** Let the user choose between their accounts. */
  var choose: Boolean = false
  var address: String? = null
  /** A token that Google Drive has just refused. */
  var spoilt: String? = null
}

/** Asks Android for a token for Google Drive. Android itself keeps the user signed in. */
@TauriPlugin
class GooglePlugin(private val activity: Activity) : Plugin(activity) {
  private val google by lazy { Identity.getAuthorizationClient(activity) }

  @Command
  fun token(invoke: Invoke) {
    val args = invoke.parseArgs(TokenArgs::class.java)
    val spoilt = args.spoilt ?: return authorize(invoke, args)
    google.clearToken(ClearTokenRequest.builder().setToken(spoilt).build()).addOnCompleteListener { authorize(invoke, args) }
  }

  private fun authorize(invoke: Invoke, args: TokenArgs) {
    val request = AuthorizationRequest.builder().setRequestedScopes(listOf(DRIVE))
    args.address?.let { request.setAccount(Account(it, "com.google")) }
    if (args.choose) request.setPrompt(AuthorizationRequest.Prompt.SELECT_ACCOUNT)
    google.authorize(request.build())
      .addOnSuccessListener { result ->
        val window = result.pendingIntent
        if (window == null) answer(invoke, result)
        else if (args.ask) startIntentSenderForResult(invoke, IntentSenderRequest.Builder(window.intentSender).build(), "answered")
        else invoke.resolve(JSObject())
      }
      .addOnFailureListener { failed(invoke, it) }
  }

  @ActivityCallback
  fun answered(invoke: Invoke, result: ActivityResult) {
    try {
      answer(invoke, google.getAuthorizationResultFromIntent(result.data))
    } catch (e: ApiException) {
      failed(invoke, e)
    }
  }

  private fun answer(invoke: Invoke, result: AuthorizationResult) {
    // The user can sign in and still leave the box for Drive empty.
    val allowed = DRIVE.scopeUri in result.grantedScopes
    invoke.resolve(JSObject().apply { if (allowed) put("token", result.accessToken) })
  }

  private fun failed(invoke: Invoke, error: Exception) {
    when ((error as? ApiException)?.statusCode) {
      CommonStatusCodes.CANCELED -> invoke.resolve(JSObject())
      CommonStatusCodes.NETWORK_ERROR, CommonStatusCodes.TIMEOUT -> invoke.resolve(JSObject().put("offline", true))
      CommonStatusCodes.DEVELOPER_ERROR -> invoke.reject("This build of NoteSparrow is not registered with Google.")
      else -> invoke.reject(error.message ?: "Google did not answer.")
    }
  }

  private companion object {
    val DRIVE = Scope("https://www.googleapis.com/auth/drive.file")
  }
}
