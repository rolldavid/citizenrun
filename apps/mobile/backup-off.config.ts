import { AndroidConfig, withAndroidManifest } from 'expo/config-plugins';
import type { ConfigPlugin } from 'expo/config-plugins';

type Manifest = AndroidConfig.Manifest.AndroidManifest;

const ATTRIBUTE = 'android:allowBackup';

/** Marks the app's own backup setting as the one that counts, over a bundled library's. */
export function keepBackupSetting(manifest: Manifest): Manifest {
  const changed = AndroidConfig.Manifest.ensureToolsAvailable(manifest);
  const { $: attributes } = AndroidConfig.Manifest.getMainApplicationOrThrow(changed);
  const replaced = attributes['tools:replace']?.split(',') ?? [];
  if (!replaced.includes(ATTRIBUTE)) {
    attributes['tools:replace'] = [...replaced, ATTRIBUTE].join(',');
  }
  return changed;
}

/**
 * Android: a library of react-native-compressor asks for backups in its manifest, and the build stops
 * where that differs from the app config's `allowBackup`.
 */
const withBackupOff: ConfigPlugin = (config) =>
  withAndroidManifest(config, (props) => {
    props.modResults = keepBackupSetting(props.modResults);
    return props;
  });

export default withBackupOff;
