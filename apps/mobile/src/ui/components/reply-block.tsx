import { Fragment } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

import { Button } from './button';
import { Text } from './text';

export type ReplyBlockProps = {
  /** Whose reply it is, worded. */
  label: string;
  /** The reply as it was written, line breaks included. */
  text: string;
  /** The date it was last changed, worded. */
  updated: string;
  /** For the person who owns the profile: opens the editor. Offline it is the disabled form. */
  edit: { label: string; onPress: () => void } | { label: string; disabled: true } | null;
  testID: string;
};

const UNDER: ViewStyle = { marginTop: space.x1 };
// The small button keeps its own width, under the reply.
const CONTROL: ViewStyle = { marginTop: space.x1, marginLeft: -space.x2, alignItems: 'flex-start' };
const LINE_BREAK = '\n';

/**
 * C-ReplyBlock: a person's reply on a topic, as readers see it. Whose it is in the secondary
 * caption, the text in the type of a family's sentences whatever its length, never larger or heavier, and
 * the date it was last changed. The text is printed as written, with its line breaks: C-Text
 * turns nothing in it into a link, a phone number or an address on any platform. Each line is its
 * own run inside the one text, because a line break is not a glyph: a reply of several lines
 * keeps the face a reply of one line has, and only a line the face cannot draw falls back. It has
 * no like, reply or share control, and no reply is set above another's.
 */
export function ReplyBlock({ label, text, updated, edit, testID }: ReplyBlockProps): JSX.Element {
  return (
    <View testID={testID}>
      <Text role="caption" tone="secondary">
        {label}
      </Text>
      <View style={UNDER}>
        <Text role="caption" tone="secondary" selectable={true}>
          {text.split(LINE_BREAK).map((line, index) => (
            <Fragment key={index}>
              {index === 0 ? null : LINE_BREAK}
              {line === '' ? null : (
                <Text role="caption" tone="secondary">
                  {line}
                </Text>
              )}
            </Fragment>
          ))}
        </Text>
      </View>
      <View style={UNDER}>
        <Text role="meta" tone="secondary">
          {updated}
        </Text>
      </View>
      {edit === null ? null : (
        <View style={CONTROL}>
          {'disabled' in edit ? (
            <Button
              variant="quiet"
              size="sm"
              label={edit.label}
              disabled={true}
              testID={`${testID}-edit`}
            />
          ) : (
            <Button
              variant="quiet"
              size="sm"
              label={edit.label}
              onPress={edit.onPress}
              testID={`${testID}-edit`}
            />
          )}
        </View>
      )}
    </View>
  );
}
