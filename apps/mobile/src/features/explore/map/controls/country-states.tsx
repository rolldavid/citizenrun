// MAP-country: the states of the whole country for a keyboard and a screen reader, each a button where
// its shape is drawn. They are never seen and take no press of a finger or a pointer: the map under them
// does. The keyboard finds them behind one Tab stop; the state with the focus is lit on the map.
import type { TFunction } from '@citizenrun/shared';
import { useRef, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import type { LngLatBounds } from '@/platform/map';
import { KeyGroup } from '@/ui/components/key-group';
import { Pressable } from '@/ui/components/pressable';
import { radius, size } from '@/ui/tokens';

import { EXPLORE_TEST_IDS } from '../../components/explore-test-ids';
import { pointsBetween } from '../camera';
import type { CountryState } from '../country';

export type CountryStatesProps = {
  states: readonly CountryState[];
  /** What the map shows, and at which zoom. */
  view: { bounds: LngLatBounds; zoom: number };
  /** The state with the focus; null when it leaves them. */
  onFocusState: (code: string | null) => void;
  onOpen: (state: CountryState) => void;
};

const OVER: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };

/** The name of a state, by its postal code. */
export function countryStateName(code: string, t: TFunction): string {
  return t(`common:state.${code.toLowerCase()}`, { defaultValue: code });
}

/** Where a state stands on the map, no smaller than a target the eye can find. */
function boxOf(
  [west, south, east, north]: LngLatBounds,
  view: CountryStatesProps['view'],
): ViewStyle {
  const corner = [view.bounds[0], view.bounds[3]] as const;
  const from = pointsBetween(corner, [west, north], view.zoom);
  const to = pointsBetween(corner, [east, south], view.zoom);
  const width = Math.max(to.x - from.x, size.icon.standard);
  const height = Math.max(to.y - from.y, size.icon.standard);
  return {
    position: 'absolute',
    left: (from.x + to.x - width) / 2,
    top: (from.y + to.y - height) / 2,
    width,
    height,
  };
}

/** The state a key goes to from `at`: the next or the one before, the first or the last, or the next that begins with a letter. */
export function stateAfterKey(key: string, at: number, names: readonly string[]): number | null {
  const count = names.length;
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return (at + 1) % count;
    case 'ArrowLeft':
    case 'ArrowUp':
      return (at + count - 1) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
  }
  if (!/^\p{L}$/u.test(key)) return null;
  const letter = key.toLowerCase();
  for (let step = 1; step <= count; step += 1) {
    const next = (at + step) % count;
    if (names[next]?.toLowerCase().startsWith(letter) === true) return next;
  }
  return null;
}

export function CountryStates({
  states,
  view,
  onFocusState,
  onOpen,
}: CountryStatesProps): JSX.Element {
  const translation = useTranslation(['explore', 'common']);
  const t = translation.t as unknown as TFunction;
  const targets = useRef<(ViewInstance | null)[]>([]);
  const [stop, setStop] = useState(0);
  const rows = states
    .map((state) => ({ state, name: countryStateName(state.code, t) }))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  return (
    <View style={OVER} pointerEvents="none" testID={EXPLORE_TEST_IDS.mapStates}>
      <KeyGroup
        role="group"
        accessibilityLabel={t('explore:map.states')}
        onKeyDown={(event) => {
          const next = stateAfterKey(
            event.key,
            stop,
            rows.map(({ name }) => name),
          );
          if (next === null) return;
          event.preventDefault();
          setStop(next);
          targets.current[next]?.focus();
        }}
      >
        {rows.map(({ state, name }, index) => (
          <View key={state.code} style={boxOf(state.bounds, view)}>
            <Pressable
              ref={(target) => {
                targets.current[index] = target;
              }}
              role="button"
              label={t('explore:map.openState', { state: name })}
              feedback="none"
              radius={radius.small}
              stretch={true}
              focusable={index === stop}
              // Touches go to the map under it: a screen reader opens the state itself.
              onAccessibilityTap={() => {
                onOpen(state);
              }}
              onFocusChange={(focused) => {
                if (focused) setStop(index);
                onFocusState(focused ? state.code : null);
              }}
              onPress={() => {
                onOpen(state);
              }}
              testID={`${EXPLORE_TEST_IDS.mapState}-${state.code.toLowerCase()}`}
            >
              <View style={OVER} />
            </Pressable>
          </View>
        ))}
      </KeyGroup>
    </View>
  );
}
