package expo.modules.restorecredentials

import java.io.File
import java.io.IOException

/**
 * Three empty files that say what this device knows about its restore key (PM-restore-key). The folder is
 * noBackupFilesDir: Android never copies it to another device, so a new phone starts with none.
 */
internal class RestoreKeyMarkers(directory: File) {
  private val registeredFile = File(directory, "restore-key-registered-v1")
  private val clearPendingFile = File(directory, "restore-key-clear-pending-v1")
  private val givenUpFile = File(directory, "restore-key-given-up-v1")

  /** The server holds this device's key. */
  var registered: Boolean
    get() = registeredFile.exists()
    set(value) = registeredFile.mark(value)

  /** A clear has started and not finished. */
  var clearPending: Boolean
    get() = clearPendingFile.exists()
    set(value) = clearPendingFile.mark(value)

  /** The session of this device never gets a key. The next session starts without this mark. */
  var givenUp: Boolean
    get() = givenUpFile.exists()
    set(value) = givenUpFile.mark(value)

  private fun File.mark(present: Boolean) {
    try {
      if (present) createNewFile() else delete()
    } catch (_: IOException) {
      // A full or broken disk: the mark keeps its old value.
    }
  }
}
