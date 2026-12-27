import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { ContactTarget } from '@/lib/contact-target';
import { useTight } from '@/ui/shells/use-tight';
import { radius, space } from '@/ui/tokens';

import { Button } from './button';
import { FieldProofSheet } from './field-proof-sheet';
import { Icon } from './icon';
import { useLineTarget } from './line-target';
import { Pressable } from './pressable';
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
  /** Said of a number whose source was read long ago. */
  note: string | null;
  call: { target: ContactTarget; label: string; name: string; noApp: string } | null;
  page: { href: string; label: string; name: string } | null;
  /** The footing, one press away on the office's name. */
  source: { name: string; publisher: string; url: string; checked: string };
  /** links.openContact */
  onOpenContact: (target: ContactTarget) => Promise<'opened' | 'refused' | 'failed'>;
  testID: string;
};

const ROW: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x3 };
// At large text on a phone the buttons stand under the words, which keep the whole width.
const ROW_TIGHT: ViewStyle = { alignItems: 'flex-start', gap: space.x3 };
const WORDS: ViewStyle = { flex: 1, minWidth: 0, alignItems: 'flex-start' };
const WORDS_TIGHT: ViewStyle = { alignSelf: 'stretch', alignItems: 'flex-start' };
const NAME: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x1 };
const NAME_WORDS: ViewStyle = { flexShrink: 1, minWidth: 0 };
// The number under the name is text to copy: the name's target takes what it lacks over it.
const NAME_ROOM = { bottom: 0 };
const ACTIONS: ViewStyle = { flexDirection: 'row', gap: space.x2 };

/**
 * The election office a page tells a person to ask: its name and whose it is, its number as text to
 * read and copy, and a button that calls it and one that opens its page. The name opens its footing,
 * the page it was read on and the day of the check. One quiet row on the page's own ground, under the
 * sentence that sends a person there.
 */
export function ElectionOfficeRow({
  name,
  place,
  number,
  note,
  call,
  page,
  source,
  onOpenContact,
  testID,
}: ElectionOfficeRowProps): JSX.Element {
  const tight = useTight();
  const drawn = useLineTarget('label');
  const [open, setOpen] = useState(false);
  return (
    <View style={tight ? ROW_TIGHT : ROW} testID={testID}>
      <View style={tight ? WORDS_TIGHT : WORDS}>
        <Pressable
          role="button"
          label={source.name}
          drawn={drawn}
          room={NAME_ROOM}
          radius={radius.small}
          onPress={() => {
            setOpen(true);
          }}
          testID={`${testID}-source`}
        >
          <View style={NAME}>
            <View style={NAME_WORDS}>
              <Text role="label">{name}</Text>
            </View>
            <Icon name="chevronRight" size="small" tone="secondary" />
          </View>
        </Pressable>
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
        {note === null ? null : (
          <>
            <WordSpace />
            <Text role="caption" tone="secondary">
              {note}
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
      <FieldProofSheet
        proof={
          open
            ? {
                label: name,
                value: number ?? place,
                sources: [
                  {
                    publisher: source.publisher,
                    url: source.url,
                    quote: null,
                    checked: source.checked,
                    value: null,
                  },
                ],
                confidence: null,
                cadence: null,
                derived: null,
                ruleCitation: null,
                disputed: null,
                stale: note,
                onReport: null,
                onClose: () => {
                  setOpen(false);
                },
              }
            : null
        }
        testID={`${testID}-proof`}
      />
    </View>
  );
}
