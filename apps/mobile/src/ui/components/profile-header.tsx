import { Fragment, useState } from 'react';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { rule, size, space } from '@/ui/tokens';

import { Avatar } from './avatar';
import { Link } from './link';
import { LinkifiedText } from './linkified-text';
import { MeasureRuns, wordsOf } from './measure-runs';
import { PhotoCredit } from './photo-credit';
import { StatRow } from './stat-row';
import type { StatRowProps } from './stat-row';
import { Text } from './text';

export type ProfileHeaderProps = {
  image: { key: string; url: string } | null;
  name: string | null;
  /** Null for a person nobody has claimed. */
  handle: string | null;
  /** A C-Tag: the current candidacy status. */
  tag: ReactElement | null;
  /** Caption lines under the name: an office and place, "Created from public filings". */
  lines: readonly string[];
  bio: string | null;
  link: { href: string; domain: string } | null;
  photoCredit: string | null;
  /** The counts of an account, drawn as C-StatRow; none draws no row. */
  stats: StatRowProps['stats'];
  /** C-FollowButton, C-Button, C-IconButton, in order. */
  actions: readonly ReactElement[];
  /**
   * "You blocked this account.": replaces the lines, the bio, the link, the photo credit, the note
   * and the counts. The actions stay under it.
   */
  notice: string | null;
  /** One caption line under the bio, for the owner: "Your new photo is being checked." */
  note?: string | null;
  /** The ids a screen names for its counts that are targets, by stat id (D-522). */
  statPartTestIDs?: Partial<Record<string, string>>;
  /** The ids a screen names for the tag, a line (by its place) and the link (D-522). */
  partTestIDs?: { tag?: string; lines?: readonly (string | null)[]; link?: string };
  testID: string;
};

/** A handle as it is written. */
const AT = '@';

const ROW: ViewStyle = { flexDirection: 'row', alignItems: 'flex-start', gap: space.x4 };
// The credit wraps under the photo, at the photo's width, or at its longest word's where that is
// wider, so a word is never broken (a long word at a large text size).
const PHOTO_WIDTH = size.avatar.xl;
const WORDS: ViewStyle = { flex: 1, minWidth: 0, gap: space.x1 };
const NAME_LINE: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.x2,
  rowGap: space.x2,
};
const NAME: ViewStyle = { flexShrink: 1 };
// The tag's holder stands where the tag itself would.
const TAG_PART: ViewStyle = { alignSelf: 'flex-start' };
// Each action keeps its own height and width: one with a line under it never stretches the others.
const ACTIONS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'flex-start',
  gap: space.x2,
  marginTop: space.x3,
};

// The counts stand a little clear of the words above them.
const STATS: ViewStyle = { marginTop: space.x1 };

/**
 * C-ProfileHeader: the top of a person's or an account's page. A round photo or the initials, the
 * name with its tag, the handle, the caption lines, the bio and the link, the counts of an account
 * in one line, then the actions in one wrapping row. What a person wrote in a bio is drawn as it
 * is, with its https links made links; those and the account's own link say on the web that a
 * person wrote them (L-links). A notice stands in for everything under the name but the actions.
 * Every person gets the same header: no issues, no location, no square photo.
 */
export function ProfileHeader({
  image,
  name,
  handle,
  tag,
  lines,
  bio,
  link,
  photoCredit,
  stats,
  actions,
  notice,
  note = null,
  statPartTestIDs,
  partTestIDs,
  testID,
}: ProfileHeaderProps): JSX.Element {
  const blocked = notice !== null;
  // A credit belongs to a photo: the initials have none.
  const credited = photoCredit !== null && image !== null && !blocked;
  const creditWords = credited ? wordsOf(photoCredit) : [];
  const [wordWidths, setWordWidths] = useState<Readonly<Partial<Record<string, number>>>>({});
  // The words are measured once the page has laid the column out.
  const [laidOut, setLaidOut] = useState(false);
  const widest = creditWords.reduce((most, word) => Math.max(most, wordWidths[word] ?? 0), 0);
  // A width is reported in whole points, and a word a fraction wider than its report would leave
  // its last mark, a comma, on a line of its own: the column keeps a hairline over the widest word.
  const creditColumn = widest === 0 ? 0 : Math.ceil(widest) + rule.hairline;
  return (
    <View testID={testID}>
      <View style={ROW}>
        <View
          style={{ width: Math.max(PHOTO_WIDTH, creditColumn) }}
          onLayout={() => {
            setLaidOut(true);
          }}
        >
          {/* The name is printed beside it. */}
          <Avatar size="xl" image={image} name={name} handle={handle} decorative={true} />
          {credited ? (
            <>
              {laidOut ? (
                <MeasureRuns
                  role="meta"
                  runs={creditWords}
                  onRun={(index, width) => {
                    const word = creditWords[index];
                    if (word === undefined) return;
                    setWordWidths((known) =>
                      known[word] === width ? known : { ...known, [word]: width },
                    );
                  }}
                />
              ) : null}
              <PhotoCredit text={photoCredit} />
            </>
          ) : null}
        </View>
        <View style={WORDS}>
          <View style={NAME_LINE}>
            <View style={NAME}>
              {/* The page's first heading where the app bar shows the handle, not the name. */}
              <Text role="heading" heading={handle === null ? 2 : 1}>
                {name ?? handle ?? ''}
              </Text>
            </View>
            {/* C-ProfileHeader partTestIDs, D-522 */}
            {tag === null || partTestIDs?.tag === undefined ? (
              tag
            ) : (
              <View style={TAG_PART} testID={partTestIDs.tag}>
                {tag}
              </View>
            )}
          </View>
          {name === null || handle === null ? null : (
            <Text role="meta" tone="secondary">
              {AT + handle}
            </Text>
          )}
          {blocked ? (
            <Text role="body">{notice}</Text>
          ) : (
            <>
              {lines.length === 0 ? null : (
                <View>
                  {lines.map((line, index) => {
                    const lineTestID = partTestIDs?.lines?.[index] ?? null;
                    return (
                      <Text
                        key={line}
                        role="caption"
                        tone="secondary"
                        {...(lineTestID === null ? {} : { testID: lineTestID })}
                      >
                        {line}
                      </Text>
                    );
                  })}
                </View>
              )}
              {bio === null ? null : (
                <LinkifiedText text={bio} role="caption" testID={`${testID}-bio`} />
              )}
              {note === null ? null : (
                <Text role="caption" tone="secondary">
                  {note}
                </Text>
              )}
              {link === null ? null : (
                <Link
                  href={link.href}
                  external={true}
                  userContent={true}
                  label={link.domain}
                  testID={partTestIDs?.link ?? `${testID}-link`}
                >
                  <Text role="caption">{link.domain}</Text>
                </Link>
              )}
              {stats.length === 0 ? null : (
                <View style={STATS}>
                  <StatRow
                    stats={stats}
                    testID={`${testID}-stats`}
                    {...(statPartTestIDs === undefined ? {} : { partTestIDs: statPartTestIDs })}
                  />
                </View>
              )}
            </>
          )}
        </View>
      </View>
      {actions.length === 0 ? null : (
        <View style={ACTIONS}>
          {actions.map((action, index) => (
            <Fragment key={action.key ?? index}>{action}</Fragment>
          ))}
        </View>
      )}
    </View>
  );
}
