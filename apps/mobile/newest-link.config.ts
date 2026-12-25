import { withMainActivity } from 'expo/config-plugins';
import type { ConfigPlugin } from 'expo/config-plugins';

const OVERRIDE = `
  /**
   * A link opened before the app's code runs reaches this activity alone. Kept as the activity's own
   * intent, it is what the app reads as the link it was started with.
   */
  override fun onNewIntent(intent: android.content.Intent) {
    setIntent(intent)
    super.onNewIntent(intent)
  }

  /**
   * Another font size, display size or language builds this activity again from the same intent. A
   * link the app has read by then is not a link it is started with a second time.
   */
  override fun onDestroy() {
    if (isChangingConfigurations && reactHost?.currentReactContext != null) {
      intent?.data = null
    }
    super.onDestroy()
  }
`;

/** Adds the overrides to the main activity's source; a source that has one is refused, not guessed at. */
export function addNewestLink(source: string): string {
  if (source.includes(OVERRIDE)) {
    return source;
  }
  const end = source.lastIndexOf('}');
  if (end === -1 || /fun (onNewIntent|onDestroy)\(/.test(source)) {
    throw new Error('newest-link: the main activity is not the one this plugin knows');
  }
  return source.slice(0, end) + OVERRIDE + source.slice(end);
}

/** Android: a link that arrives while the app is starting is not lost with the intent it came in, and opens once. */
const withNewestLink: ConfigPlugin = (config) =>
  withMainActivity(config, (props) => {
    props.modResults.contents = addNewestLink(props.modResults.contents);
    return props;
  });

export default withNewestLink;
