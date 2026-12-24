import type { JSX } from 'react';
import { Text as NativeText } from 'react-native';
import type { TextStyle } from 'react-native';

import { textScale } from '@/ui/tokens';

export type FaceTextProps = {
  /** The family and the weight of a face that is no text style of the app: one a person writes in. */
  face: Pick<TextStyle, 'fontFamily' | 'fontWeight'>;
  points: number;
  /** The step from line to line. */
  line: number;
  color: string;
  children: string;
};

/** A few letters set in a face of its own, where the letters are a picture of the face. */
export function FaceText({ face, points, line, color, children }: FaceTextProps): JSX.Element {
  return (
    <NativeText
      maxFontSizeMultiplier={textScale.maxLargeRoles}
      style={[face, { fontSize: points, lineHeight: line, color }]}
    >
      {children}
    </NativeText>
  );
}
