import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { IconButton } from '@/ui/components/icon-button';
import { useDropKept, useKept, useKeptFocus } from '@/ui/components/kept-text';
import { ROW_ROOM } from '@/ui/components/row-room';
import { Text } from '@/ui/components/text';
import { ZipField } from '@/ui/components/zip-field';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import type { ExploreVisitor } from '../view-models/explore.types';

import { EXPLORE_TEST_IDS } from './explore-test-ids';
import { phoneGrid } from './phone-grid';
import { useExploreT } from './use-explore-t';

// The clear button is higher than the row by as much on each side: the row stands far enough under
// the list's edge that the button and its focus ring are drawn whole.
const ANSWER: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  paddingTop: ROW_ROOM.content.paddingVertical + space.x1,
};
// Over a phone's grid with room at its sides the sentence starts where the heading over it starts.
const INSET: ViewStyle = { paddingHorizontal: space.x3 };
// The sentence and the way on share a line where both fit; where not, the way on stands under it.
const LINE: ViewStyle = {
  flex: 1,
  minWidth: 0,
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.x3,
  rowGap: space.x2,
};
// A sentence with less room than this beside the button has the button under it.
const WORDS: ViewStyle = { flexGrow: 1, flexShrink: 1, flexBasis: 2 * space.x12 };
// The clear button's round target reaches past the row, so its icon ends near the grid's end. At the
// side it reaches no further than leaves its focus ring whole.
const CLEAR: ViewStyle = { margin: -space.x2, marginRight: -space.x1 };
// The sentence and the field share a line where both fit, and stand one over the other where not.
const ASK: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.x6,
  rowGap: space.x2,
};
// The sentence, and at the end of its line the way that asks the device.
const WHERE: ViewStyle = {
  flexGrow: 1,
  flexShrink: 1,
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
};
const PROMPT: ViewStyle = { flex: 1, minWidth: 0 };
const FIELD: ViewStyle = {
  flexGrow: 1,
  flexShrink: 1,
  flexBasis: size.landing.people,
  maxWidth: size.landing.field,
};
const WHOLE: ViewStyle = { width: '100%' };

/** What a ZIP code's list is based on, the way to the exact one, and the way back. */
function ZipCovers({ visitor }: { visitor: ExploreVisitor }): JSX.Element {
  const { t } = useExploreT();
  // The code was used: a field that comes back later starts empty.
  useDropKept('zip');
  const layout = useBreakpoint();
  const inset = layout.breakpoint === 'compact' && phoneGrid(layout).form === 'column';
  return (
    <View style={[ANSWER, inset ? INSET : null]}>
      <View style={LINE}>
        <View style={WORDS}>
          <Text role="caption" tone="secondary">
            {t('explore:visitor.zipCenter')}
          </Text>
        </View>
        <View>
          <Button
            variant="secondary"
            size="sm"
            label={t('explore:visitor.seeMine')}
            href={visitor.signUpHref}
            testID={EXPLORE_TEST_IDS.zipSignUp}
          />
        </View>
      </View>
      <View style={CLEAR}>
        <IconButton
          icon="close"
          label={t('common:ui.zip.clear')}
          onPress={visitor.zip.onClear}
          testID={EXPLORE_TEST_IDS.zipClear}
        />
      </View>
    </View>
  );
}

/** The two ways to the offices near a visitor: their device, or a ZIP code, which says when it led nowhere. */
function ZipAsk({ visitor }: { visitor: ExploreVisitor }): JSX.Element {
  const { t } = useExploreT();
  const { zip, near } = visitor;
  const compact = useBreakpoint().breakpoint === 'compact';
  // What is typed stays on this screen and goes to the view-model alone (D-1088).
  const [text, setText] = useKept('zip', () => '');
  const { hadFocus, onFocusChange } = useKeptFocus('zip');
  const [takesFocus] = useState(hadFocus);
  const [isInvalid, setInvalid] = useState(false);
  const error = isInvalid
    ? t('common:ui.zip.invalid')
    : zip.status === 'unknown'
      ? t('common:ui.zip.unknown', { zip: zip.code ?? '' })
      : zip.status === 'failed'
        ? t('common:ui.zip.failed')
        : null;
  return (
    <View style={ASK}>
      <View style={compact ? [WHERE, WHOLE] : WHERE}>
        <View style={PROMPT}>
          <Text role="label">{t('common:ui.zip.prompt')}</Text>
        </View>
        <Button
          variant="secondary"
          size="sm"
          icon="near"
          label={t('explore:map.nearMe')}
          busy={near.isBusy}
          onPress={near.onPress}
          testID={EXPLORE_TEST_IDS.zipNear}
        />
      </View>
      <View style={compact ? WHOLE : FIELD}>
        <ZipField
          label={t('common:ui.zip.label')}
          value={text}
          onChangeText={(next) => {
            setText(next);
            setInvalid(false);
          }}
          submitLabel={t('explore:filters.apply')}
          busy={zip.status === 'looking'}
          error={error}
          onSubmit={() => {
            setInvalid(!zip.onSubmit(text));
          }}
          autoFocus={takesFocus}
          onFocusChange={onFocusChange}
          testID={EXPLORE_TEST_IDS.zipField}
        />
      </View>
    </View>
  );
}

/**
 * What stands above the grid for a person with no account (D-1088): with a ZIP code, the way to the
 * exact districts; without one, the field that takes it.
 */
export function ExploreVisitorNotice({ visitor }: { visitor: ExploreVisitor }): JSX.Element {
  const { place, code } = visitor.zip;
  const isKnown = place !== null && code !== null;
  return (
    <View testID={EXPLORE_TEST_IDS.zipCard}>
      {isKnown ? <ZipCovers visitor={visitor} /> : <ZipAsk visitor={visitor} />}
    </View>
  );
}
