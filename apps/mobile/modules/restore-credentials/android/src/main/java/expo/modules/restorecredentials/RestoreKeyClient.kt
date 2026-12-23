package expo.modules.restorecredentials

import android.content.Context
import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.CreateRestoreCredentialRequest
import androidx.credentials.CreateRestoreCredentialResponse
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetRestoreCredentialOption
import androidx.credentials.RestoreCredential

/** The three calls to Credential Manager. Each throws the library's own exceptions. */
internal interface RestoreKeyClient {
  /** The WebAuthn registration response. */
  suspend fun create(requestJson: String, cloudBackup: Boolean): String

  /** The WebAuthn authentication response. */
  suspend fun get(requestJson: String): String

  suspend fun clear()
}

internal class CredentialManagerClient(private val context: Context) : RestoreKeyClient {
  private val credentialManager = CredentialManager.create(context)

  override suspend fun create(requestJson: String, cloudBackup: Boolean): String {
    val request = CreateRestoreCredentialRequest(requestJson, isCloudBackupEnabled = cloudBackup)
    val response = credentialManager.createCredential(context, request)
    return (response as CreateRestoreCredentialResponse).responseJson
  }

  override suspend fun get(requestJson: String): String {
    // A restore option is refused beside any other option.
    val request = GetCredentialRequest(listOf(GetRestoreCredentialOption(requestJson)))
    val response = credentialManager.getCredential(context, request)
    return (response.credential as RestoreCredential).authenticationResponseJson
  }

  override suspend fun clear() {
    credentialManager.clearCredentialState(
      ClearCredentialStateRequest(ClearCredentialStateRequest.TYPE_CLEAR_RESTORE_CREDENTIAL)
    )
  }
}
