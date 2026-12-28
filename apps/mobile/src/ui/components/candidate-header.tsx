import { Fragment } from 'react';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space, z } from '@/ui/tokens';

import { Avatar } from './avatar';
import { useLargerText } from './crowded-beside';
import { PhotoCredit } from './photo-credit';
import { ProfileWords } from './profile-words';
import { Text } from './text';

export type CandidateHeaderProps = {
  image: { key: string; url: string } | null;
  /** The name as people write it. */
  name: string;
  /** One C-Tag beside the name: where the person stands. */
  tag: ReactElement | null;
  /** One line of text: the office, its place and the party as a word. */
  line: ReactElement | null;
  /** What the person does inside the body they sit in, right under the line; pressed, it opens its source. */
  duty?: ReactElement | null;
  /** "@dana.okafor · 2,318 followers"; null for a page nobody has claimed. */
  meta: string | null;
  /** Caption lines under the line, each its own fact: where sources differ, where the page came from. */
  notes: readonly { text: string; testID: string }[];
  bio: string | null;
  link: { href: string; domain: string } | null;
  photoCredit: string | null;
  /** The one or two solid buttons: Follow, then "I'll help". */
  actions: readonly ReactElement[];
  /** The buttons that are words alone: after the solid ones, or on a phone in a row under them. */
  quiet: readonly ReactElement[];
  /** The way to the page's menu, right after the solid buttons. */
  more?: ReactElement | null;
  linkTestID: string;
  testID: string;
};

const HEADER: ViewStyle = { gap: space.x3 };
const TOP: ViewStyle = { flexDirection: 'row', alignItems: 'flex-start', gap: space.x4 };
const TOP_WIDE: ViewStyle = { ...TOP, gap: space.x6 };
const INFO: ViewStyle = { flex: 1, minWidth: 0, gap: space.x1 };
const INFO_WIDE: ViewStyle = { ...INFO, gap: space.x2 };
// The target of the duty reaches down over the caption under it, which nobody presses; where there
// is none it keeps that room free.
const DUTY: ViewStyle = { zIndex: z.sticky };
const DUTY_LAST: ViewStyle = { ...DUTY, marginBottom: space.x4 };
// The tag goes under a name that fills the line.
const NAME_ROW: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.x4,
  rowGap: space.x1,
};
const NAME: ViewStyle = { flexShrink: 1, maxWidth: '100%' };
const ALONE: ViewStyle = { marginLeft: 'auto' };
// Beside the photo two quiet buttons fit the row of the solid ones; more of them take a row of their own.
const QUIET_IN_ROW = 2;
const BUTTONS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: space.x2,
};
// The words of a quiet button stand in from its edge: the row starts them on the header's own.
const QUIET: ViewStyle = { ...BUTTONS, columnGap: space.x1, marginLeft: -space.x2 };
const ROWS: ViewStyle = { gap: space.x2 };
// Beside the photo the buttons keep a step from the words, as on a phone.
const ROW_WIDE: ViewStyle = { ...BUTTONS, paddingTop: space.x1 };
const ROWS_WIDE: ViewStyle = { ...ROWS, paddingTop: space.x1 };

function row(items: readonly ReactElement[]): JSX.Element[] {
  return items.map((item, index) => <Fragment key={item.key ?? index}>{item}</Fragment>);
}

/**
 * C-CandidateHeader: the top of the page of a candidate or an officeholder. The round photo or the
 * initials, the name with one tag, one line that says what the person runs for or holds, then the
 * buttons: the solid ones and then the quiet ones, in one row beside the photo where they fit it and in
 * two on a phone.
 * Every person gets the same header, and nothing in it takes a party's color.
 */
export function CandidateHeader({
  image,
  name,
  tag,
  line,
  duty = null,
  meta,
  notes,
  bio,
  link,
  photoCredit,
  actions,
  quiet,
  more = null,
  linkTestID,
  testID,
}: CandidateHeaderProps): JSX.Element {
  const layout = useBreakpoint();
  const compact = layout.breakpoint === 'compact';
  // A name is cut after two lines at the default size; with larger text it is drawn whole.
  const nameCut = useLargerText() ? {} : { numberOfLines: 2 };
  const words =
    bio === null && link === null && (photoCredit === null || image === null) ? null : (
      <View>
        <ProfileWords bio={bio} link={link} bioTestID={`${testID}-bio`} linkTestID={linkTestID} />
        {/* A credit belongs to a photo: the initials have none. */}
        {photoCredit === null || image === null ? null : <PhotoCredit text={photoCredit} />}
      </View>
    );
  const alone = actions.length === 0 && quiet.length === 0;
  const buttons =
    alone && (more === null || !compact) ? null : compact || quiet.length > QUIET_IN_ROW ? (
      <View style={compact ? ROWS : ROWS_WIDE}>
        {actions.length === 0 && more === null ? null : (
          <View style={BUTTONS}>
            {row(actions)}
            {more}
          </View>
        )}
        {quiet.length === 0 ? null : <View style={QUIET}>{row(quiet)}</View>}
      </View>
    ) : (
      <View style={ROW_WIDE}>
        {row(actions)}
        {row(quiet)}
        {more}
      </View>
    );
  return (
    <View style={HEADER} testID={testID}>
      <View style={compact ? TOP : TOP_WIDE}>
        {/* The name is printed beside it. */}
        <Avatar size="candidate" image={image} name={name} handle={null} decorative={true} />
        <View style={compact ? INFO : INFO_WIDE}>
          <View style={NAME_ROW}>
            <View style={NAME}>
              <Text role={compact ? 'heading' : 'title'} heading={1} {...nameCut}>
                {name}
              </Text>
            </View>
            {tag}
            {/* With no button to stand after, the menu ends the name's own line. */}
            {compact || !alone ? null : <View style={ALONE}>{more}</View>}
          </View>
          {line}
          {duty === null ? null : (
            <View style={meta === null && notes.length === 0 ? DUTY_LAST : DUTY}>{duty}</View>
          )}
          {meta === null ? null : (
            <Text role="meta" tone="secondary">
              {meta}
            </Text>
          )}
          {notes.map((note) => (
            <Text key={note.testID} role="caption" tone="secondary" testID={note.testID}>
              {note.text}
            </Text>
          ))}
          {compact ? null : words}
          {compact ? null : buttons}
        </View>
      </View>
      {compact ? words : null}
      {compact ? buttons : null}
    </View>
  );
}
