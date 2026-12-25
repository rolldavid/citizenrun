package expo.modules.screenrestart

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class RestartStateTest {
  private var time = 5_000L
  private val state = RestartState { time }
  private val office = Place("fixture-scheme:///office/x", "/office/[slug]")

  @Test
  fun `restarts once, and only waits until the new screen is there`() {
    state.keepPlace(office)
    assertEquals(Answer.RESTART, state.onFailure("IllegalStateException"))
    assertEquals(Answer.WAIT, state.onFailure("IllegalStateException"))
    state.keepPlace(Place("fixture-scheme:///", "/"))
    assertEquals(office, state.place)
  }

  @Test
  fun `crashes when the new screen fails within a minute`() {
    state.onFailure("IllegalStateException")
    state.onScreenCreated()
    time += RestartState.MIN_INTERVAL_MS - 1
    assertEquals(Answer.CRASH, state.onFailure("IllegalStateException"))
    time += 1
    assertEquals(Answer.RESTART, state.onFailure("IllegalStateException"))
  }

  @Test
  fun `tells of a restart once`() {
    assertNull(state.takeRestart())
    state.keepPlace(office)
    state.onFailure("IllegalStateException")
    assertEquals(Restart("IllegalStateException", "/office/[slug]"), state.takeRestart())
    assertNull(state.takeRestart())
  }
}
