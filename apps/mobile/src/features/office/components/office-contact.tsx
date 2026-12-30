import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { OfficeReadyData } from '@/features/office/view-models/office.types';
import { Button } from '@/ui/components/button';
import { WordSpace } from '@/ui/components/fact-row';
import { GroupCard } from '@/ui/components/group-card';
import { useLineTarget } from '@/ui/components/line-target';
import { Link } from '@/ui/components/link';
import { Text } from '@/ui/components/text';
import { showToast } from '@/ui/components/toast';
import { useTight } from '@/ui/shells/use-tight';
import { size, space } from '@/ui/tokens';

import type { OfficeBlockProps } from './office-block';
import { OFFICE_TEST_IDS } from './office-test-ids';
import type { OfficialLink } from '@citizenrun/shared/pages/office-parts';
import { contactIds } from './present-office-contact';
import type { ContactAction, ContactBlock, ContactRow } from './present-office-contact';

const ROWS: ViewStyle = { gap: space.x6 };
const ROW: ViewStyle = { flexDirection: 'row', alignItems: 'flex-start', gap: space.x3 };
// At large text on a phone the button stands under the words, so an address keeps the whole width.
const ROW_TIGHT: ViewStyle = { alignItems: 'flex-start', gap: space.x2 };
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const WORDS_TIGHT: ViewStyle = { alignSelf: 'stretch' };
const PARTS: ViewStyle = { gap: space.x3 };
const MORE: ViewStyle = { alignItems: 'flex-start' };
// The links stand side by side where the column holds them, and under one another where it does not.
const LINKS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  columnGap: space.x6,
  rowGap: space.x2,
};
// Each link is a target of its own.
const ITEM: ViewStyle = {
  minHeight: size.target,
  maxWidth: '100%',
  justifyContent: 'center',
  alignItems: 'flex-start',
};

type OpenContact = OfficeReadyData['onOpenContact'];

function RowButton({
  action,
  onOpenContact,
  noApp,
  testID,
}: {
  action: ContactAction;
  onOpenContact: OpenContact;
  noApp: string;
  testID: string;
}): JSX.Element {
  const { label, name, open } = action;
  const words = { label, accessibilityLabel: name, testID };
  if ('href' in open) {
    return <Button variant="secondary" size="sm" href={open.href} external={true} {...words} />;
  }
  const { target } = open;
  return (
    <Button
      variant="secondary"
      size="sm"
      onPress={() => {
        void onOpenContact(target).then((outcome) => {
          if (outcome !== 'opened') {
            showToast({ kind: 'error', text: noApp });
          }
        });
      }}
      {...words}
    />
  );
}

function Row({
  row,
  onOpenContact,
  noApp,
}: {
  row: ContactRow;
  onOpenContact: OpenContact;
  noApp: string;
}): JSX.Element {
  const tight = useTight();
  return (
    <View role="listitem" testID={contactIds.row(row)}>
      <View style={tight ? ROW_TIGHT : ROW}>
        <View style={tight ? WORDS_TIGHT : WORDS}>
          <Text role="label" tone="secondary">
            {row.title}
          </Text>
          <WordSpace />
          {row.lines.map((line, index) => (
            // Kept readable and copyable: a computer may have no app that calls.
            <Text
              key={`${String(index)}-${line}`}
              role={row.dialled ? 'bodyStrong' : 'body'}
              tabular={true}
              selectable={true}
            >
              {line}
            </Text>
          ))}
          <WordSpace />
          <Text role="meta" tone="secondary">
            {row.whose}
          </Text>
        </View>
        {row.action === null ? null : (
          <RowButton
            action={row.action}
            onOpenContact={onOpenContact}
            noApp={noApp}
            testID={contactIds.open(row)}
          />
        )}
      </View>
    </View>
  );
}

/**
 * The official ways to reach the office (D-1125): its own, those of the body it sits on and those
 * of its whole government, the most useful first. Every row says which desk it is and whose, so nobody
 * takes a general line for the holder's own, and no person is ever named. A number and a mailbox
 * are text to read and copy, with a button that calls or writes; a page has one that opens it; an
 * address and hours are text alone. A few rows stand open and one button shows the rest. The body's
 * own page comes last.
 */
export function OfficeContactPoints({
  data,
  block,
  links,
  t,
}: Pick<OfficeBlockProps, 'data' | 't'> & {
  block: ContactBlock | null;
  links: readonly OfficialLink[];
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const linkTarget = useLineTarget('label');
  const { rows, first } = block ?? { rows: [], first: [] };
  return (
    <View style={PARTS} testID={OFFICE_TEST_IDS.contact}>
      {rows.length === 0 ? null : (
        <GroupCard>
          <View role="list" aria-label={t('office:contact.title')} style={ROWS}>
            {(open ? rows : first).map((row) => (
              <Row
                key={row.key}
                row={row}
                onOpenContact={data.onOpenContact}
                noApp={t('office:contact.noApp')}
              />
            ))}
          </View>
        </GroupCard>
      )}
      {first.length === rows.length ? null : (
        <View style={MORE}>
          <Button
            variant="secondary"
            size="sm"
            label={
              open
                ? t('office:contact.showFewer')
                : t('office:contact.showAll', { count: rows.length })
            }
            onPress={() => {
              setOpen(!open);
            }}
            testID={OFFICE_TEST_IDS.contactShowAll}
          />
        </View>
      )}
      {links.length === 0 ? null : (
        <View style={LINKS}>
          {links.map((link, index) => (
            <View key={link.key} style={ITEM}>
              {index === 0 ? null : <WordSpace />}
              <Link href={link.href} external={true} drawn={linkTarget} testID={link.testID}>
                <Text role="label">{link.label}</Text>
              </Link>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}
