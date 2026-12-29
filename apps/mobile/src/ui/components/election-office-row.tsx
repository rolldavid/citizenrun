import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { ContactTarget } from '@/lib/contact-target';
import { useTight } from '@/ui/shells/use-tight';
import { space } from '@/ui/tokens';

import { Button } from './button';
import { Text } from './text';
import { showToast } from './toast';
import { WordSpace } from './word-space';

export type ElectionOfficeRowProps = {
  /** "County elections office", "City clerk". */
  name: string;
  /** "Wren County". */
  place: string;
  /** "(336) 555-2368"; null where only its page is known. */
  number: string | null;
  call: { target: ContactTarget; label: string; name: string; noApp: string } | null;
  page: { href: string; label: string; name: string } | null;
  /** links.openContact */
  onOpenContact: (target: ContactTarget) => Promise<'opened' | 'refused' | 'failed'>;
  testID: string;
};

const ROW: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x3 };
// At large text on a phone the buttons stand under the words, which keep the whole width.
const ROW_TIGHT: ViewStyle = { alignItems: 'flex-start', gap: space.x3 };
const WORDS: ViewStyle = { flex: 1, minWidth: 0, alignItems: 'flex-start' };
const WORDS_TIGHT: ViewStyle = { alignSelf: 'stretch', alignItems: 'flex-start' };
const ACTIONS: ViewStyle = { flexDirection: 'row', gap: space.x2 };

/**
 * The election office a page tells a person to ask: its name and whose it is, its number as text to
 * read and copy, and a button that calls it and one that opens its page.
 */
export function ElectionOfficeRow({
  name,
  place,
  number,
  call,
  page,
  onOpenContact,
  testID,
}: ElectionOfficeRowProps): JSX.Element {
  const tight = useTight();
  return (
    <View style={tight ? ROW_TIGHT : ROW} testID={testID}>
      <View style={tight ? WORDS_TIGHT : WORDS}>
        <Text role="label">{name}</Text>
        <WordSpace />
        <Text role="caption" tone="secondary">
          {place}
        </Text>
        {number === null ? null : (
          <>
            <WordSpace />
            <Text role="caption" tabular={true} selectable={true}>
              {number}
            </Text>
          </>
        )}
      </View>
      <View style={ACTIONS}>
        {call === null ? null : (
          <Button
            variant="secondary"
            size="sm"
            label={call.label}
            accessibilityLabel={call.name}
            onPress={() => {
              void onOpenContact(call.target).then((outcome) => {
                if (outcome !== 'opened') {
                  showToast({ kind: 'error', text: call.noApp });
                }
              });
            }}
            testID={`${testID}-call`}
          />
        )}
        {page === null ? null : (
          <Button
            variant="secondary"
            size="sm"
            label={page.label}
            accessibilityLabel={page.name}
            href={page.href}
            external={true}
            testID={`${testID}-open`}
          />
        )}
      </View>
    </View>
  );
}
