package expo.modules.restorecredentials

import androidx.credentials.exceptions.ClearCredentialProviderConfigurationException
import androidx.credentials.exceptions.ClearCredentialUnknownException
import androidx.credentials.exceptions.CreateCredentialProviderConfigurationException
import androidx.credentials.exceptions.CreateCredentialUnknownException
import androidx.credentials.exceptions.GetCredentialProviderConfigurationException
import androidx.credentials.exceptions.NoCredentialException
import androidx.credentials.exceptions.domerrors.DataError
import androidx.credentials.exceptions.restorecredential.CreateRestoreCredentialDomException
import androidx.credentials.exceptions.restorecredential.E2eeUnavailableException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

private class FakeClient : RestoreKeyClient {
  val calls = mutableListOf<String>()
  var onCreate: suspend (cloudBackup: Boolean) -> String = { "registration" }
  var onGet: suspend () -> String = { "assertion" }
  var onClear: suspend () -> Unit = {}

  override suspend fun create(requestJson: String, cloudBackup: Boolean): String {
    calls += "create $requestJson cloud=$cloudBackup"
    return onCreate(cloudBackup)
  }

  override suspend fun get(requestJson: String): String {
    calls += "get $requestJson"
    return onGet()
  }

  override suspend fun clear() {
    calls += "clear"
    onClear()
  }
}

class RestoreKeyOperationsTest {
  @get:Rule
  val folder = TemporaryFolder()

  private val client = FakeClient()
  private lateinit var markers: RestoreKeyMarkers
  private lateinit var operations: RestoreKeyOperations

  @Before
  fun setUp() {
    markers = RestoreKeyMarkers(folder.root)
    operations = RestoreKeyOperations(markers, client, timeoutMillis = 300)
  }

  private fun failed(reason: FailureReason) = RestoreKeyOutcome.Failed(reason)

  @Test
  fun `create asks for cloud backup and drops the registered mark of the old key`() = runBlocking {
    markers.registered = true
    assertEquals(RestoreKeyOutcome.Created("registration", true), operations.create("{}"))
    assertEquals(listOf("create {} cloud=true"), client.calls)
    assertFalse(markers.registered)
  }

  @Test
  fun `create falls back to no cloud backup when encryption is unavailable`() = runBlocking {
    client.onCreate = { cloud -> if (cloud) throw E2eeUnavailableException("x") else "local" }
    assertEquals(RestoreKeyOutcome.Created("local", false), operations.create("{}"))
    assertEquals(listOf("create {} cloud=true", "create {} cloud=false"), client.calls)
  }

  @Test
  fun `create does not fall back on another failure and keeps the registered mark`() = runBlocking {
    markers.registered = true
    client.onCreate = { throw CreateCredentialUnknownException("x") }
    assertEquals(failed(FailureReason.PROVIDER_ERROR), operations.create("{}"))
    client.onCreate = { throw CreateRestoreCredentialDomException(DataError(), "x") }
    assertEquals(failed(FailureReason.INVALID_REQUEST), operations.create("{}"))
    client.onCreate = { throw CreateCredentialProviderConfigurationException("x") }
    assertEquals(RestoreKeyOutcome.Unsupported, operations.create("{}"))
    assertEquals(3, client.calls.size)
    assertTrue(markers.registered)
  }

  @Test
  fun `get answers the assertion, none and unsupported`() = runBlocking {
    assertEquals(RestoreKeyOutcome.Found("assertion"), operations.get("{}"))
    client.onGet = { throw NoCredentialException("x") }
    assertEquals(RestoreKeyOutcome.None, operations.get("{}"))
    client.onGet = { throw GetCredentialProviderConfigurationException("x") }
    assertEquals(RestoreKeyOutcome.Unsupported, operations.get("{}"))
    client.onGet = { throw IllegalStateException("x") }
    assertEquals(failed(FailureReason.PROVIDER_ERROR), operations.get("{}"))
  }

  @Test
  fun `clear drops both marks when it succeeds`() = runBlocking {
    markers.registered = true
    var pendingDuringClear = false
    client.onClear = { pendingDuringClear = markers.clearPending }
    assertEquals(RestoreKeyOutcome.Cleared, operations.clear())
    assertTrue(pendingDuringClear)
    assertFalse(markers.clearPending)
    assertFalse(markers.registered)
  }

  @Test
  fun `a failed clear stays pending across a restart and blocks the key`() = runBlocking {
    client.onClear = { throw ClearCredentialUnknownException("x") }
    assertEquals(failed(FailureReason.PROVIDER_ERROR), operations.clear())

    val restarted = RestoreKeyOperations(RestoreKeyMarkers(folder.root), client)
    client.calls.clear()
    assertEquals(failed(FailureReason.CLEAR_PENDING), restarted.get("{}"))
    assertEquals(failed(FailureReason.CLEAR_PENDING), restarted.create("{}"))
    assertEquals(listOf("clear", "clear"), client.calls)

    client.onClear = {}
    assertEquals(RestoreKeyOutcome.None, restarted.get("{}"))
    assertFalse(markers.clearPending)
    assertEquals(RestoreKeyOutcome.Found("assertion"), restarted.get("{}"))
  }

  @Test
  fun `create finishes a pending clear first`() = runBlocking {
    markers.clearPending = true
    assertEquals(RestoreKeyOutcome.Created("registration", true), operations.create("{}"))
    assertEquals(listOf("clear", "create {} cloud=true"), client.calls)
    assertFalse(markers.clearPending)
  }

  @Test
  fun `a pending clear without Play services answers unsupported and stays pending`() = runBlocking {
    client.onClear = { throw ClearCredentialProviderConfigurationException("x") }
    assertEquals(RestoreKeyOutcome.Unsupported, operations.clear())
    assertEquals(RestoreKeyOutcome.Unsupported, operations.get("{}"))
    assertTrue(markers.clearPending)
  }

  @Test
  fun `a clear waits for the create before it and marks itself at once`() = runBlocking {
    val gate = CompletableDeferred<Unit>()
    client.onCreate = { gate.await(); "registration" }
    val create = async(start = CoroutineStart.UNDISPATCHED) { operations.create("{}") }
    val clear = async(start = CoroutineStart.UNDISPATCHED) { operations.clear() }
    assertTrue(markers.clearPending)
    assertEquals(listOf("create {} cloud=true"), client.calls)
    gate.complete(Unit)
    assertEquals(RestoreKeyOutcome.Created("registration", true), create.await())
    assertEquals(RestoreKeyOutcome.Cleared, clear.await())
    assertEquals(listOf("create {} cloud=true", "clear"), client.calls)
    assertFalse(markers.clearPending)
  }

  @Test
  fun `the mark stays while a second clear still waits`() = runBlocking {
    val gates = List(2) { CompletableDeferred<Unit>() }
    var clears = 0
    val pendingAtCreate = mutableListOf<Boolean>()
    client.onClear = { gates[clears++].await() }
    client.onCreate = { pendingAtCreate += markers.clearPending; "registration" }
    val first = async(start = CoroutineStart.UNDISPATCHED) { operations.clear() }
    val create = async(start = CoroutineStart.UNDISPATCHED) { operations.create("{}") }
    client.calls.clear()
    val second = async(start = CoroutineStart.UNDISPATCHED) { operations.clear() }
    gates[0].complete(Unit)
    assertEquals(RestoreKeyOutcome.Cleared, first.await())
    assertTrue(markers.clearPending)
    client.onClear = {}
    gates[1].complete(Unit)
    create.await()
    assertEquals(RestoreKeyOutcome.Cleared, second.await())
    assertEquals(listOf(true), pendingAtCreate)
    assertEquals("clear", client.calls.last())
    assertFalse(markers.clearPending)
  }

  @Test
  fun `a call that never answers times out and frees the next one`() = runBlocking {
    client.onGet = { awaitCancellation() }
    assertEquals(failed(FailureReason.TIMEOUT), operations.get("{}"))
    assertEquals(RestoreKeyOutcome.Cleared, operations.clear())
    client.onClear = { awaitCancellation() }
    assertEquals(failed(FailureReason.TIMEOUT), operations.clear())
    assertTrue(markers.clearPending)
  }

  @Test
  fun `the given up mark lasts until it is dropped`() {
    markers.givenUp = true
    assertTrue(RestoreKeyMarkers(folder.root).givenUp)
    markers.givenUp = false
    assertFalse(RestoreKeyMarkers(folder.root).givenUp)
  }

  @Test
  fun `the marks can be set in a folder that is gone without an error`() {
    val lost = RestoreKeyMarkers(folder.root.resolve("missing"))
    lost.registered = true
    lost.clearPending = false
    assertFalse(lost.registered)
    assertFalse(lost.clearPending)
  }
}
