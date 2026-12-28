import { AndroidConfig, withAndroidManifest } from 'expo/config-plugins';
import type { ConfigPlugin } from 'expo/config-plugins';

type Manifest = AndroidConfig.Manifest.AndroidManifest;

/** Switches Android's sampling of memory errors (GWP-ASan) off for the whole app. */
export function switchMemorySamplerOff(manifest: Manifest): Manifest {
  const { $: attributes } = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
  attributes['android:gwpAsanMode'] = 'never';
  return manifest;
}

/** Android 14 and later sample some app starts, and the sampler can crash the app when it walks a stack of Hermes' own. */
const withMemorySamplerOff: ConfigPlugin = (config) =>
  withAndroidManifest(config, (props) => {
    props.modResults = switchMemorySamplerOff(props.modResults);
    return props;
  });

export default withMemorySamplerOff;
