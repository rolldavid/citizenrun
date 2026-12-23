package expo.modules.restorecredentials

import androidx.credentials.exceptions.ClearCredentialProviderConfigurationException
import androidx.credentials.exceptions.ClearCredentialUnsupportedException
import androidx.credentials.exceptions.CreateCredentialProviderConfigurationException
import androidx.credentials.exceptions.CreateCredentialUnsupportedException
import androidx.credentials.exceptions.GetCredentialProviderConfigurationException
import androidx.credentials.exceptions.GetCredentialUnsupportedException
import androidx.credentials.exceptions.NoCredentialException
import androidx.credentials.exceptions.restorecredential.CreateRestoreCredentialDomException

internal enum class FailureReason(val value: String) {
  INVALID_REQUEST("invalid_request"),
  CLEAR_PENDING("clear_pending"),
  TIMEOUT("timeout"),
  PROVIDER_ERROR("provider_error")
}

/** What an operation answers. No exception and no exception text leaves the module. */
internal sealed interface RestoreKeyOutcome {
  data class Created(val responseJson: String, val cloudBackup: Boolean) : RestoreKeyOutcome
  data class Found(val responseJson: String) : RestoreKeyOutcome
  data object None : RestoreKeyOutcome
  data object Cleared : RestoreKeyOutcome
  data object Unsupported : RestoreKeyOutcome
  data class Failed(val reason: FailureReason) : RestoreKeyOutcome

  fun toMap(): Map<String, Any> = when (this) {
    is Created -> mapOf(
      "kind" to "created",
      "responseJson" to responseJson,
      "cloudBackup" to cloudBackup
    )
    is Found -> mapOf("kind" to "found", "responseJson" to responseJson)
    None -> mapOf("kind" to "none")
    Cleared -> mapOf("kind" to "cleared")
    Unsupported -> mapOf("kind" to "unsupported")
    is Failed -> mapOf("kind" to "failed", "reason" to reason.value)
  }

  companion object {
    fun of(error: Exception): RestoreKeyOutcome = when (error) {
      // No Google Play services, or a version without restore keys.
      is CreateCredentialProviderConfigurationException,
      is GetCredentialProviderConfigurationException,
      is ClearCredentialProviderConfigurationException,
      is CreateCredentialUnsupportedException,
      is GetCredentialUnsupportedException,
      is ClearCredentialUnsupportedException -> Unsupported
      is NoCredentialException -> None
      is CreateRestoreCredentialDomException,
      is IllegalArgumentException -> Failed(FailureReason.INVALID_REQUEST)
      else -> Failed(FailureReason.PROVIDER_ERROR)
    }
  }
}
