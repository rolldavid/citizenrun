import type { TFunction } from '@citizenrun/shared';
import { Fragment } from 'react';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Link } from '@/ui/components/link';
import { LinkifiedText } from '@/ui/components/linkified-text';
import { PhotoCredit } from '@/ui/components/photo-credit';
import { Tag } from '@/ui/components/tag';
import { Text } from '@/ui/components/text';
import { size, space } from '@/ui/tokens';

import { PERSON_TEST_IDS } from './person-test-ids';
import type { PersonHeaderParts } from './present-person';

// They start where the words of the row over them do.
const BLOCK: ViewStyle = {
  paddingTop: space.x3,
  paddingHorizontal: space.rowPadding,
  gap: space.x1,
};
// A bio is read, so its lines are never longer than a paragraph's.
const BIO: ViewStyle = { maxWidth: size.bioLine };
// The words of a quiet button stand in from its edge: the row starts them on the block's own.
const LINKS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.x1,
  marginLeft: -space.x2,
};
const SITE: ViewStyle = {
  minHeight: size.target,
  justifyContent: 'center',
  paddingHorizontal: space.x2,
};

export type PersonWordsProps = {
  header: PersonHeaderParts;
  /** The tag "Photo in review", said with its meaning. */
  notes: readonly { label: string; said: string; testID: string }[];
  /** The small actions: help, a message, the campaign's own pages, the owner's edits. */
  quiet: readonly ReactElement[];
  t: TFunction;
};

/** Whether there is anything to say between the top and the page's parts. */
export function hasWords({ header, notes, quiet }: Omit<PersonWordsProps, 't'>): boolean {
  return (
    header.meta !== null ||
    header.bio !== null ||
    header.link !== null ||
    creditOf(header) !== null ||
    notes.length + quiet.length > 0
  );
}

/** A credit belongs to a photo: the initials have none. */
function creditOf({ photoCredit, image }: PersonHeaderParts): string | null {
  return image === null ? null : photoCredit;
}

/**
 * The quiet words under the top: whose account the page is, what they wrote of themselves, the
 * website and the small actions in one line, and the credit of the photo.
 */
export function PersonWords({ header, notes, quiet, t }: PersonWordsProps): JSX.Element {
  const { meta, bio, link } = header;
  const credit = creditOf(header);
  return (
    <View style={BLOCK} testID={PERSON_TEST_IDS.words}>
      {meta === null ? null : (
        <Text role="meta" tone="secondary">
          {meta}
        </Text>
      )}
      {bio === null ? null : (
        <View style={BIO}>
          <LinkifiedText text={bio} role="body" testID={`${PERSON_TEST_IDS.header}-bio`} />
        </View>
      )}
      {link === null && quiet.length === 0 ? null : (
        <View style={LINKS}>
          {link === null ? null : (
            <View style={SITE}>
              <Text role="label">
                <Link
                  href={link.href}
                  external={true}
                  userContent={true}
                  label={t('profile:person.websiteName', { domain: link.domain })}
                  testID={PERSON_TEST_IDS.website}
                >
                  {t('profile:person.website')}
                </Link>
              </Text>
            </View>
          )}
          {quiet.map((item, index) => (
            <Fragment key={item.key ?? index}>{item}</Fragment>
          ))}
        </View>
      )}
      {notes.map((note) => (
        <View key={note.testID} testID={note.testID}>
          <Tag variant="outline" label={note.label} said={note.said} />
        </View>
      ))}
      {credit === null ? null : <PhotoCredit text={credit} />}
    </View>
  );
}
