import type { AndroidConfig, ConfigPlugin } from 'expo/config-plugins';
import { withAndroidManifest } from 'expo/config-plugins';

type Manifest = AndroidConfig.Manifest.AndroidManifest;

// What Google Play reads as required out of camera, microphone and location permissions, a library's too:
// https://developer.android.com/guide/topics/manifest/uses-feature-element#permissions
const FEATURES = [
  'android.hardware.camera',
  'android.hardware.camera.autofocus',
  'android.hardware.microphone',
  'android.hardware.location',
  'android.hardware.location.gps',
  'android.hardware.location.network',
];

/** Declares each feature as one the app can do without; what the manifest says of others stays. */
export function makeFeaturesOptional(manifest: Manifest): Manifest {
  const declared = [...(manifest.manifest['uses-feature'] ?? [])];
  for (const name of FEATURES) {
    const entry = { $: { 'android:name': name, 'android:required': 'false' as const } };
    const at = declared.findIndex(({ $ }) => $['android:name'] === name);
    if (at === -1) declared.push(entry);
    else declared[at] = entry;
  }
  return { ...manifest, manifest: { ...manifest.manifest, 'uses-feature': declared } };
}

/**
 * Android: every use of the camera, the microphone and the location has another way in, so Google
 * Play may offer the app to a device without them.
 */
const withOptionalFeatures: ConfigPlugin = (config) =>
  withAndroidManifest(config, (props) => {
    props.modResults = makeFeaturesOptional(props.modResults);
    return props;
  });

export default withOptionalFeatures;
