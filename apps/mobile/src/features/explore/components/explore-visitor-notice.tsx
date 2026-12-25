import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { navigateTo } from '@/lib/navigation';
import { Button } from '@/ui/components/button';
import { IconButton } from '@/ui/components/icon-button';
import { useDropKept, useKept, useKeptFocus } from '@/ui/components/kept-text';
import { Text } from '@/ui/components/text';
import { ZipField } from '@/ui/components/zip-field';
import { elevationStyle } from '@/ui/elevation';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, space, textScale } from '@/ui/tokens';

import type { ExploreVisitor } from '../view-models/explore.types';

import { EXPLORE_TEST_IDS } from './explore-test-ids';
import { useExploreT } from './use-explore-t';

const CARD: ViewStyle = { padding: space.x4, borderRadius: radius.row };
const BESIDE: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x3 };
const UNDER: ViewStyle = { gap: space.x3 };
const TOP: ViewStyle = { flexDirection: 'row', alignItems: 'flex-start', gap: space.x2 };
const WORDS: ViewStyle = { flex: 1, minWidth: 0, gap: space.pip };
// The clear button's round target reaches into the card's own margin, so its icon lines up with it.
const CLEAR: ViewStyle = { margin: -space.x2 };
const ASK: ViewStyle = { gap: space.x2 };

/** What a visitor's ZIP code covers, that it can cross district lines, and the way to the exact answer. */
function ZipCovers({
  visitor,
  code,
  officeCount,
}: {
  visitor: ExploreVisitor;
  code: string;
  officeCount: number;
}): JSX.Element {
  const { t } = useExploreT();
  const theme = useTheme();
  const { breakpoint, fontScale } = useBreakpoint();
  // The code was used: a field that comes back later starts empty.
  useDropKept('zip');
  const beside = breakpoint !== 'compact' && fontScale * theme.textScale < textScale.tightFrom;
  const button = (
    <Button
      variant="primary"
      label={t('explore:visitor.seeMine')}
      onPress={() => {
        navigateTo(visitor.signUpHref);
      }}
      testID={EXPLORE_TEST_IDS.zipSignUp}
    />
  );
  const words = (
    <View style={WORDS}>
      <Text role="bodyStrong">
        {t('explore:visitor.zipCover', { count: officeCount, zip: code })}
      </Text>
      <Text role="caption" tone="secondary">
        {`${t('explore:visitor.zipCenter')} ${t('explore:visitor.zipBody')}`}
      </Text>
    </View>
  );
  const clear = (
    <View style={CLEAR}>
      <IconButton
        icon="close"
        label={t('common:ui.zip.clear')}
        onPress={visitor.zip.onClear}
        testID={EXPLORE_TEST_IDS.zipClear}
      />
    </View>
  );
  return beside ? (
    <View style={BESIDE}>
      {words}
      <View>{button}</View>
      {clear}
    </View>
  ) : (
    <View style={UNDER}>
      <View style={TOP}>
        {words}
        {clear}
      </View>
      {button}
    </View>
  );
}

/** The ZIP field of a visitor who has given no code, or one that led nowhere, which it says. */
function ZipAsk({ visitor }: { visitor: ExploreVisitor }): JSX.Element {
  const { t } = useExploreT();
  const { zip } = visitor;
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
      <Text role="label">{t('common:ui.zip.prompt')}</Text>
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
  );
}

/**
 * What stands above the grid for a person with no account (D-1088): with a ZIP code, how many
 * offices cover it and the way to the exact districts; without one, the field that takes it.
 */
export function ExploreVisitorNotice({ visitor }: { visitor: ExploreVisitor }): JSX.Element {
  const theme = useTheme();
  const { place, code } = visitor.zip;
  const isKnown = place !== null && code !== null;
  return (
    <View
      style={[CARD, { backgroundColor: theme.color.surface }, elevationStyle(theme.name, 'raised')]}
      testID={EXPLORE_TEST_IDS.zipCard}
    >
      {isKnown ? (
        <ZipCovers visitor={visitor} code={code} officeCount={place.officeCount} />
      ) : (
        <ZipAsk visitor={visitor} />
      )}
    </View>
  );
}
