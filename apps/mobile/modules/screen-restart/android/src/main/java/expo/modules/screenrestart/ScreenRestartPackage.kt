package expo.modules.screenrestart

import android.app.Activity
import android.content.Context
import android.os.Bundle
import com.facebook.react.ReactHost
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener
import expo.modules.core.interfaces.ReactNativeHostHandler

class ScreenRestartPackage : Package {
  override fun createReactActivityLifecycleListeners(activityContext: Context): List<ReactActivityLifecycleListener> =
    listOf(
      object : ReactActivityLifecycleListener {
        override fun onCreate(activity: Activity, savedInstanceState: Bundle?) {
          ScreenRestart.onCreate(activity)
        }
      },
    )

  override fun createReactNativeHostHandlers(context: Context): List<ReactNativeHostHandler> =
    listOf(
      object : ReactNativeHostHandler {
        private var host: ReactHost? = null

        override fun onDidCreateReactHost(context: Context, reactNativeHost: ReactHost) {
          host = reactNativeHost
        }

        override fun onReactInstanceException(useDeveloperSupport: Boolean, exception: Exception) {
          // A development build shows the error itself.
          if (!useDeveloperSupport) host?.let { ScreenRestart.onFailure(it, exception) }
        }
      },
    )
}
