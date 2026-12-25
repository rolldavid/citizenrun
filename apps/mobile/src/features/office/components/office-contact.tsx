import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { OfficeContact, OfficeReadyData } from '@/features/office/view-models/office.types';
import { Button } from '@/ui/components/button';
import { WordSpace } from '@/ui/components/fact-row';
import { GroupCard } from '@/ui/components/group-card';
import { SectionHeader } from '@/ui/components/section-header';
import { SourceLine } from '@/ui/components/source-line';
import { Text } from '@/ui/components/text';
import { showToast } from '@/ui/components/toast';
import { useTight } from '@/ui/shells/use-tight';
import { space } from '@/ui/tokens';

import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { contactIds, presentContact } from './present-office-contact';
import type { ContactAction, ContactRow } from './present-office-contact';

const ROWS: ViewStyle = { gap: space.x6 };
// A row that ends in its own source line has that line's room under it already.
const ROWS_SOURCED: ViewStyle = { gap: space.x4 };
const ROW: ViewStyle = { flexDirection: 'row', alignItems: 'flex-start', gap: space.x3 };
// At large text on a phone the button stands under the words, so an address keeps the whole width.
const ROW_TIGHT: ViewStyle = { alignItems: 'flex-start', gap: space.x2 };
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const WORDS_TIGHT: ViewStyle = { alignSelf: 'stretch' };
const MORE: ViewStyle = { marginTop: space.x3, alignItems: 'flex-start' };
const NONE: ViewStyle = { paddingVertical: space.x3 };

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
          {row.note === null ? null : (
            <Text role="meta" tone="secondary">
              {row.note}
            </Text>
          )}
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
      {row.source === null ? null : <SourceLine {...row.source} testID={contactIds.source(row)} />}
    </View>
  );
}

/**
 * The official ways to reach the office (D-1125): its own, those of the body it sits on and those
 * of its whole government, the most useful first. Every row says which desk it is and whose, so nobody
 * takes a general line for the holder's own, and no person is ever named. A number and a mailbox
 * are text to read and copy, with a button that calls or writes; a page has one that opens it; an
 * address and hours are text alone. The page a value was read on and the day it was checked are
 * one press away, said once where they are the same for all. A few rows stand open and one button
 * shows the rest. With nothing on file the block says so, once.
 */
export function OfficeContactPoints({
  data,
  contact,
  t,
  ctx,
}: OfficeBlockProps & { contact: OfficeContact }): JSX.Element {
  const [open, setOpen] = useState(false);
  const block = presentContact({ office: data.office, contact }, t, ctx);
  const title = t('office:contact.title');
  if (block === null || block.rows.length === 0) {
    return (
      <View testID={OFFICE_TEST_IDS.contact}>
        <SectionHeader label={title} />
        <View style={NONE}>
          <Text role="body" testID={OFFICE_TEST_IDS.contactNotKnown}>
            {t('office:contact.notKnown')}
          </Text>
        </View>
      </View>
    );
  }
  const { rows, first, source } = block;
  return (
    <View testID={OFFICE_TEST_IDS.contact}>
      <SectionHeader label={title} />
      <GroupCard>
        <View role="list" aria-label={title} style={source === null ? ROWS_SOURCED : ROWS}>
          {(open ? rows : first).map((row) => (
            <Row
              key={row.key}
              row={row}
              onOpenContact={data.onOpenContact}
              noApp={t('office:contact.noApp')}
            />
          ))}
        </View>
        {source === null ? null : <SourceLine {...source} testID={OFFICE_TEST_IDS.contactSource} />}
      </GroupCard>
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
    </View>
  );
}
