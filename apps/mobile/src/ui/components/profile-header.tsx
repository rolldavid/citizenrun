import { Fragment } from 'react';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { space, textScale } from '@/ui/tokens';

import { Avatar } from './avatar';
import { useLargerText } from './crowded-beside';
import { ProfileWords } from './profile-words';
import { StatRow } from './stat-row';
import type { StatRowProps } from './stat-row';
import { Tag } from './tag';
import { Text } from './text';

export type ProfileHeaderProps = {
  image: { key: string; url: string } | null;
  name: string | null;
  handle: string;
  /** A C-Tag, the owner's own candidacy: beside the name on a phone, else beside the handle. */
  tag: ReactElement | null;
  bio: string | null;
  link: { href: string; domain: string } | null;
  /** The counts of an account, drawn as C-StatRow; none draws no row. */
  stats: StatRowProps['stats'];
  /**
   * The one or two buttons beside the name. On a phone they share a row at full width, so a caller
   * hands them over with `fullWidth` there.
   */
  actions: readonly ReactElement[];
  /** The way to the page's menu, after the buttons and at its own width. */
  more?: ReactElement | null;
  /** A further button: after the others, and on a phone in a row of its own under them. */
  support?: ReactElement | null;
  /** C-RunningChip: what the account runs for. */
  chip?: ReactElement | null;
  /** "You blocked this account.": replaces the counts, the bio, the link, the chip and the notes. */
  notice: string | null;
  /** Tags under the bio, for the owner: "Photo in review", each said with its meaning. */
  notes?: readonly { label: string; said: string }[];
  /** The ids a screen names for its counts that are targets, by stat id (D-522). */
  statPartTestIDs?: Partial<Record<string, string>>;
  testID: string;
};

const NOTES: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: space.x2 };
/** A handle as it is written. */
const AT = '@';

// The photo starts on the edge the tabs and the list under it start on.
const WIDE: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'flex-start',
  paddingTop: space.x2,
  paddingBottom: space.x6,
};
const INFO: ViewStyle = { flex: 1, minWidth: 0, alignItems: 'flex-start', gap: space.x3 };
// A long name takes its lines and the buttons go under it.
const NAME_ROW: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.x4,
  rowGap: space.x2,
};
const NAME: ViewStyle = { flexShrink: 1, maxWidth: '100%' };
const NAME_WITH_HANDLE: ViewStyle = { gap: space.x1, maxWidth: '100%' };
// The tag stands in the room round the handle's line: it comes after the page, and moves nothing.
const HANDLE_ROW: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.x2,
  maxWidth: '100%',
};
const TAG_BESIDE_HANDLE: ViewStyle = { marginVertical: -space.x2, maxWidth: '100%' };
const WIDE_ACTIONS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: space.x2,
};
const PART: ViewStyle = { maxWidth: '100%' };

const COMPACT: ViewStyle = { gap: space.x3, paddingTop: space.x2 };
const PHOTO_ROW: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x4 };
const BESIDE_PHOTO: ViewStyle = { flex: 1, minWidth: 0 };
const TAGGED: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: space.x2,
};
const BUTTON_ROW: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x2 };
const EQUAL: ViewStyle = { flex: 1, minWidth: 0 };
// At a large text size two labels do not fit side by side on a phone: each takes the whole row.
const BUTTON_COLUMN: ViewStyle = { gap: space.x2 };

/**
 * C-ProfileHeader: the top of an account's page. The large round photo or the initials, the name
 * with its buttons on the same line, the handle, the figures, the bio with the link, and what the
 * account runs for. On a phone the bar over the page holds the handle, the figures stand beside the
 * photo, the words under both, and the buttons share one row at full width. A notice stands in for everything but who it is and the
 * buttons. Every account gets the same header: no issues, no location, no square photo.
 */
export function ProfileHeader({
  image,
  name,
  handle,
  tag,
  bio,
  link,
  stats,
  actions,
  more = null,
  support = null,
  chip = null,
  notice,
  notes = [],
  statPartTestIDs,
  testID,
}: ProfileHeaderProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const compact = layout.breakpoint === 'compact';
  // A name is cut after two lines at the default size; with larger text it is drawn whole.
  const nameCut = useLargerText() ? {} : { numberOfLines: 2 };
  const blocked = notice !== null;
  // The name is printed beside it.
  const photo = (
    <Avatar size="profile" image={image} name={name} handle={handle} decorative={true} />
  );
  // On a phone the bar over the page holds the handle.
  const who = (
    <View style={TAGGED}>
      <View style={NAME}>
        <Text role="heading" heading={1} {...nameCut}>
          {name ?? handle}
        </Text>
      </View>
      {tag === null ? null : <View>{tag}</View>}
    </View>
  );
  const figures =
    blocked || stats.length === 0 ? null : (
      <StatRow
        stats={stats}
        testID={`${testID}-stats`}
        {...(statPartTestIDs === undefined ? {} : { partTestIDs: statPartTestIDs })}
      />
    );
  const words = blocked ? (
    <Text role="body">{notice}</Text>
  ) : (
    <ProfileWords bio={bio} link={link} bioTestID={`${testID}-bio`} linkTestID={`${testID}-link`} />
  );
  const running = blocked || chip === null ? null : <View style={PART}>{chip}</View>;
  const told =
    blocked || notes.length === 0 ? null : (
      <View style={NOTES}>
        {notes.map(({ label, said }) => (
          <Tag key={label} variant="outline" label={label} said={said} />
        ))}
      </View>
    );

  if (compact) {
    const stacked = theme.textScale * layout.fontScale > textScale.maxLargeRoles;
    return (
      <View style={COMPACT} testID={testID}>
        <View style={PHOTO_ROW}>
          {photo}
          {/* With no figures the name takes their place, and leaves no gap beside the photo. */}
          <View style={BESIDE_PHOTO}>{figures ?? who}</View>
        </View>
        {figures === null ? null : who}
        {words}
        {told}
        {running}
        {actions.length === 0 && more === null ? null : (
          <View style={stacked ? BUTTON_COLUMN : BUTTON_ROW}>
            {actions.map((action, index) => (
              <View key={action.key ?? index} style={stacked ? null : EQUAL}>
                {action}
              </View>
            ))}
            {more}
          </View>
        )}
        {support}
      </View>
    );
  }
  return (
    <View
      style={[WIDE, { gap: layout.breakpoint === 'expanded' ? space.x12 + space.x4 : space.x8 }]}
      testID={testID}
    >
      {photo}
      <View style={INFO}>
        <View style={NAME_WITH_HANDLE}>
          <View style={NAME_ROW}>
            <View style={NAME}>
              <Text role="title" heading={1} {...nameCut}>
                {name ?? handle}
              </Text>
            </View>
            {actions.length === 0 && more === null && support === null ? null : (
              <View style={WIDE_ACTIONS}>
                {actions.map((action, index) => (
                  <Fragment key={action.key ?? index}>{action}</Fragment>
                ))}
                {support}
                {more}
              </View>
            )}
            {/* With no name the handle stands in its place, and the tag after the buttons. */}
            {tag === null || name !== null ? null : <View>{tag}</View>}
          </View>
          {name === null ? null : (
            <View style={HANDLE_ROW}>
              <Text role="meta" tone="secondary">
                {AT + handle}
              </Text>
              {tag === null ? null : <View style={TAG_BESIDE_HANDLE}>{tag}</View>}
            </View>
          )}
        </View>
        {figures}
        {words}
        {told}
        {running}
      </View>
    </View>
  );
}
