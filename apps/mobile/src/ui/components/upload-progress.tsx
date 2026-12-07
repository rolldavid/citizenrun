import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';

import { Progress } from './progress';
import { Text } from './text';

export type UploadProgressProps = {
  /** How much has been done, in the unit of `max`. */
  value: number;
  max: number;
  /** What is being done: "Uploading 2 of 3". It names the bar, and stands under it. */
  text: string;
};

const ROOT: ViewStyle = { alignSelf: 'stretch' };
const WORDS: ViewStyle = { paddingTop: space.x2, paddingBottom: space.x2 };

/**
 * C-UploadProgress: how far a post has got while it is sent. An amount bar across the full width,
 * for the place right under the app bar, with the sentence under it at the gutter. It covers
 * nothing and takes no press, so the rest of the app stays in use. The bar moves only as its value
 * does, and there is no percentage.
 */
export function UploadProgress({ value, max, text }: UploadProgressProps): JSX.Element {
  const layout = useBreakpoint();
  return (
    <View style={ROOT}>
      <Progress kind="amount" value={value} max={max} label={text} />
      {/* The bar is named by the sentence, so a screen reader meets it once. */}
      <View style={[WORDS, { paddingHorizontal: layout.gutter }]}>
        <Text role="caption" hidden={true}>
          {text}
        </Text>
      </View>
    </View>
  );
}
