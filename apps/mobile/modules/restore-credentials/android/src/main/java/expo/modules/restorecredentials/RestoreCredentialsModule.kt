package expo.modules.restorecredentials

import android.content.Context
import android.os.Build
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** The Android restore key (PM-restore-key, D-1078). It logs nothing. */
class RestoreCredentialsModule : Module() {
  private val context: Context
    get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()

  private val markers by lazy { RestoreKeyMarkers(context.noBackupFilesDir) }
  private val operations by lazy { RestoreKeyOperations(markers, CredentialManagerClient(context)) }

  override fun definition() = ModuleDefinition {
    Name("RestoreCredentials")

    // Restore keys start at Android 9.
    Constant("supported") { Build.VERSION.SDK_INT >= Build.VERSION_CODES.P }

    AsyncFunction("create") Coroutine { requestJson: String ->
      operations.create(requestJson).toMap()
    }

    AsyncFunction("get") Coroutine { requestJson: String ->
      operations.get(requestJson).toMap()
    }

    AsyncFunction("clear") Coroutine { ->
      operations.clear().toMap()
    }

    Function("isRegistered") { markers.registered }

    Function("setRegistered") { registered: Boolean -> markers.registered = registered }

    Function("isClearPending") { markers.clearPending }

    Function("isGivenUp") { markers.givenUp }

    Function("setGivenUp") { givenUp: Boolean -> markers.givenUp = givenUp }
  }
}
