package expo.modules.screenrestart

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import com.facebook.react.ReactHost
import java.lang.ref.WeakReference

/** Starts the screen again after React Native has given up on it, which leaves a blank window. */
object ScreenRestart {
  val state = RestartState(SystemClock::elapsedRealtime)

  private val main = Handler(Looper.getMainLooper())
  private var activity = WeakReference<Activity>(null)

  fun onCreate(created: Activity) {
    activity = WeakReference(created)
    state.onScreenCreated()
  }

  fun onFailure(host: ReactHost, failure: Exception) {
    when (state.onFailure(failure.javaClass.simpleName)) {
      // The host lets go of its activity while it takes the old instance down, so a new one waits for the
      // end of that. The host's own call, which follows, joins this one.
      Answer.RESTART -> host.destroy("The screen starts again", failure) { main.post(::recreate) }
      Answer.WAIT -> Unit
      // On the main thread, where nothing catches it: Android closes the app and reports it.
      Answer.CRASH -> main.post { throw failure }
    }
  }

  private fun recreate() {
    val current = activity.get()
    if (current == null || current.isFinishing || current.isDestroyed) {
      // No window is left blank, and the next one starts afresh.
      state.onScreenCreated()
      return
    }
    state.place?.let { place ->
      current.intent = Intent(Intent.ACTION_VIEW, Uri.parse(place.url)).setClass(current, current.javaClass)
    }
    current.recreate()
  }
}
