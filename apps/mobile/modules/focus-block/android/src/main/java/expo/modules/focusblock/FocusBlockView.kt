package expo.modules.focusblock

import android.content.Context
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView

/** Nothing in this view takes the focus, neither from a key nor when Android looks for a view to give it to. */
class FocusBlockView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  init {
    descendantFocusability = FOCUS_BLOCK_DESCENDANTS
  }
}
