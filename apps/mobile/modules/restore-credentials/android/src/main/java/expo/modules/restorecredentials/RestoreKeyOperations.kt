package expo.modules.restorecredentials

import androidx.credentials.exceptions.restorecredential.E2eeUnavailableException
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull

/**
 * The restore key's operations (PM-restore-key, D-1078). They run one at a time in the order asked, so a
 * clear that follows a create always has the last word.
 */
internal class RestoreKeyOperations(
  private val markers: RestoreKeyMarkers,
  private val client: RestoreKeyClient,
  private val timeoutMillis: Long = 8_000
) {
  private val lock = Mutex()

  /** Clears asked and not finished. Nothing removes the pending mark while another one waits. */
  private val openClears = AtomicInteger()

  suspend fun create(requestJson: String): RestoreKeyOutcome = bounded {
    retryPendingClear()?.let { return@bounded it }
    val created = try {
      RestoreKeyOutcome.Created(client.create(requestJson, cloudBackup = true), cloudBackup = true)
    } catch (_: E2eeUnavailableException) {
      // No screen lock or no backup: the key can still move over a cable or Wi-Fi.
      RestoreKeyOutcome.Created(client.create(requestJson, cloudBackup = false), cloudBackup = false)
    }
    // The key the server knew has been replaced.
    markers.registered = false
    created
  }

  suspend fun get(requestJson: String): RestoreKeyOutcome = bounded {
    if (markers.clearPending) {
      // A key that was to be forgotten never signs.
      return@bounded retryPendingClear() ?: RestoreKeyOutcome.None
    }
    RestoreKeyOutcome.Found(client.get(requestJson))
  }

  suspend fun clear(): RestoreKeyOutcome {
    openClears.incrementAndGet()
    // Before the wait for the lock: the app may be stopped at any moment from here.
    markers.clearPending = true
    markers.registered = false
    return try {
      bounded {
        client.clear()
        markers.clearPending = openClears.get() > 1
        RestoreKeyOutcome.Cleared
      }
    } finally {
      openClears.decrementAndGet()
    }
  }

  /** Null when nothing is pending any more, else the outcome that stops the caller. */
  private suspend fun retryPendingClear(): RestoreKeyOutcome? {
    if (!markers.clearPending) return null
    try {
      client.clear()
    } catch (error: CancellationException) {
      throw error
    } catch (error: Exception) {
      return when (RestoreKeyOutcome.of(error)) {
        RestoreKeyOutcome.Unsupported -> RestoreKeyOutcome.Unsupported
        else -> RestoreKeyOutcome.Failed(FailureReason.CLEAR_PENDING)
      }
    }
    markers.clearPending = openClears.get() > 0
    return null
  }

  private suspend fun bounded(block: suspend () -> RestoreKeyOutcome): RestoreKeyOutcome =
    try {
      withTimeoutOrNull(timeoutMillis) { lock.withLock { block() } }
        ?: RestoreKeyOutcome.Failed(FailureReason.TIMEOUT)
    } catch (error: CancellationException) {
      throw error
    } catch (error: Exception) {
      RestoreKeyOutcome.of(error)
    }
}
