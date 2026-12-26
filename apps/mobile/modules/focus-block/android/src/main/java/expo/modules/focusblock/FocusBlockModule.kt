package expo.modules.focusblock

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class FocusBlockModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("FocusBlock")

    View(FocusBlockView::class) {}
  }
}
