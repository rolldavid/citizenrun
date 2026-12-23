import { typeRoles } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { DEPTH_TEST_IDS } from '@/lib/view-models/depth';
import { WordSpace } from '@/ui/components/fact-row';
import { Pressable } from '@/ui/components/pressable';
import { Tag } from '@/ui/components/tag';
import { TextScaleLimit } from '@/ui/components/text';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import { PERSON_TEST_IDS } from './person-test-ids';
import type { PersonHeaderTag } from './present-person';
import { usePersonT } from './use-person-t';

export type PersonTagsProps = {
  /** The status of the newest candidacy, then the party words (D-944). */
  tags: readonly PersonHeaderTag[];
  /** Opens the party's footing; null where nothing says where the party was read. */
  onOpenParty: (() => void) | null;
};

/**
 * The longest tag, in characters, that the narrowest phone holds whole beside the photo, at the
 * size the role is drawn at and with larger text. A longer one stands under the header's words,
 * where it has the card's whole measure.
 */
const LONG_TAG = 18;
const LONG_TAG_LARGER = 14;
/**
 * The characters of a tag that the narrowest phone holds on one line across the card. A tag is one
 * line, so a longer share of this grows less with larger text and stays whole.
 */
const TAG_MEASURE = 28;
/** A tag as it is drawn: one line of its type, its padding and its edge. */
const TAG_HEIGHT = typeRoles.eyebrow.lineHeight + 2 * space.tagPadding[0] + 2 * rule.control;

// The tags stand in a row that wraps: a tag keeps its own width and goes to the next line.
const TAGS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: space.x2,
  flexShrink: 1,
  minWidth: 0,
  maxWidth: '100%',
};
// A tag is never squeezed beside another; one wider than the whole measure ends at the measure.
const TAG_BOX: ViewStyle = { flexShrink: 0, maxWidth: '100%', overflow: 'hidden' };
// The party words keep together while the line holds them, and wrap among themselves when not.
const PARTY: ViewStyle = { flexShrink: 1, minWidth: 0, maxWidth: '100%' };
const PARTY_WORDS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: space.x2,
};
// Under the header's words, the tags take a line of their own across the card.
const LINE: ViewStyle = { width: '100%' };

/**
 * True where the header's tags stand under its words: on a phone, when one of them is longer than
 * the room beside the photo holds. Everywhere else they follow the name on its line, and go under
 * the name by themselves when the line is full.
 */
export function useTagsUnder(tags: readonly PersonHeaderTag[]): boolean {
  const theme = useTheme();
  const layout = useBreakpoint();
  if (layout.breakpoint !== 'compact') {
    return false;
  }
  const larger = theme.textScale * layout.fontScale > 1;
  const longest = larger ? LONG_TAG_LARGER : LONG_TAG;
  return tags.some((tag) => tag.text.length > longest);
}

/** The tags on a line of their own, for the row under the header's words. */
export function PersonTagsLine(props: PersonTagsProps): JSX.Element {
  return (
    <View style={LINE}>
      <PersonTags {...props} />
    </View>
  );
}

/**
 * The tags of a person's header: the status of the newest candidacy, then the party as a word in a
 * neutral tag (D-944). A fusion candidate's parties share one tag; sources that differ give one
 * tag each; a partisan seat with no party known gives the dashed tag. Nothing is colored by party.
 * Where the party has a footing, the party words are one target that opens it, and draw nothing to
 * say so. No tag is squeezed or cut while the card's measure holds it: the row wraps.
 */
export function PersonTags({ tags, onOpenParty }: PersonTagsProps): JSX.Element | null {
  const t = usePersonT();
  const status = tags.filter((tag) => tag.part === 'status');
  const party = tags.filter((tag) => tag.part === 'party');
  if (tags.length === 0) {
    return null;
  }
  // `spaced` puts a space before the tag's word in the page's text, so two tags read as two words.
  const draw = (tag: PersonHeaderTag, index: number, spaced: boolean): JSX.Element => (
    <View
      key={`${String(index)}:${tag.text}`}
      style={TAG_BOX}
      {...(tag.part === 'status' ? { testID: PERSON_TEST_IDS.badge } : {})}
    >
      {spaced ? <WordSpace /> : null}
      <TextScaleLimit max={TAG_MEASURE / tag.text.length}>
        <Tag label={tag.text} variant={tag.variant === 'neutral' ? 'outline' : tag.variant} />
      </TextScaleLimit>
    </View>
  );
  const partyWords = (
    <View style={PARTY_WORDS}>
      {party.map((tag, index) => draw(tag, index, index > 0 || status.length > 0))}
    </View>
  );
  return (
    <View style={TAGS}>
      {status.map((tag, index) => draw(tag, index, false))}
      {party.length === 0 ? null : (
        <>
          {onOpenParty === null ? (
            <View style={PARTY} testID={DEPTH_TEST_IDS.personPartyTags}>
              {partyWords}
            </View>
          ) : (
            <View style={PARTY}>
              <Pressable
                role="button"
                // The name holds the tags' words as they are drawn, in their order, so what a
                // person reads on the target is in what it is called.
                label={t('common:ui.factRow.label', {
                  label: t('profile:facts.party'),
                  value: party
                    .map((tag) => tag.text)
                    .reduce((head, next) => t('common:list.joiner', { head, next })),
                })}
                hint={t('common:proof.hint')}
                radius={radius.full}
                drawn={{ width: size.target, height: TAG_HEIGHT }}
                testID={DEPTH_TEST_IDS.personPartyTags}
                onPress={onOpenParty}
              >
                {partyWords}
              </Pressable>
            </View>
          )}
        </>
      )}
    </View>
  );
}
