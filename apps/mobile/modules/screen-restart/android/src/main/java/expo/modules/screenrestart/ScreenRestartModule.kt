package expo.modules.screenrestart

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ScreenRestartModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ScreenRestart")

    Function("keepPlace") { url: String, route: String? ->
      ScreenRestart.state.keepPlace(Place(url, route))
    }

    Function("takeRestart") {
      ScreenRestart.state.takeRestart()?.let { mapOf("name" to it.name, "route" to it.route) }
    }
  }
}
