package expo.modules.screenrestart

/** The page the app shows: the link that opens it, and its route pattern for the report. */
data class Place(val url: String, val route: String?)

/** A restart that has happened: the class of the failure and the route pattern of its page. */
data class Restart(val name: String, val route: String?)

enum class Answer {
  RESTART,

  /** The same failure is already being answered. */
  WAIT,

  /** The screen failed again too soon. */
  CRASH,
}

/** What survives the screen, in memory only. It logs nothing. */
class RestartState(private val now: () -> Long) {
  private var lastRestart: Long? = null
  private var restarting = false
  private var done: Restart? = null

  @get:Synchronized
  var place: Place? = null
    private set

  @Synchronized
  fun keepPlace(place: Place) {
    // The old screen's code may still run after it failed.
    if (!restarting) this.place = place
  }

  @Synchronized
  fun onFailure(name: String): Answer {
    if (restarting) return Answer.WAIT
    val last = lastRestart
    if (last != null && now() - last < MIN_INTERVAL_MS) return Answer.CRASH
    lastRestart = now()
    restarting = true
    done = Restart(name, place?.route)
    return Answer.RESTART
  }

  @Synchronized
  fun onScreenCreated() {
    restarting = false
  }

  /** The restart nobody has reported yet, once. */
  @Synchronized
  fun takeRestart(): Restart? = done.also { done = null }

  companion object {
    const val MIN_INTERVAL_MS = 60_000L
  }
}
