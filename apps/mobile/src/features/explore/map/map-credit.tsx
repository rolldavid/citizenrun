// MAP-attribution: the one credit of every map that draws the base map's streets, on phones and the
// web. The map library draws none of its own.
import { typeRoles } from '@citizenrun/shared';
import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState, View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { Icon } from '@/ui/components/icon';
import { Link } from '@/ui/components/link';
import { Pressable, hitSlopFor } from '@/ui/components/pressable';
import { Sheet } from '@/ui/components/sheet';
import { Text } from '@/ui/components/text';
import { Tooltip } from '@/ui/components/tooltip';
import { isKeyboardFocus } from '@/ui/focus';
import { motion, useFade } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { mapStyle, radius, size, space } from '@/ui/tokens';

import { ATTRIBUTION_LINKS } from './map-constants';

/** How long the credit is seen before it folds, and how often it looks whether it is. */
const SEEN_MS = 5_000;
const LOOK_MS = 250;

/** The room under the words, down to the edge of the map: no target reaches past it. */
const ROOM = { bottom: mapStyle.controlInset + space.x1 };

const SHEET_ROW: ViewStyle = { minHeight: size.listRowCompact, justifyContent: 'center' };

/** Whether a credit has had its time since the app started or the page was loaded. In memory only. */
let seenThisVisit = false;

/** For tests: a new visit. */
export function resetMapCredit(): void {
  seenThisVisit = false;
}

/** The height of the credit's words. */
function useLine(): number {
  const { textScale } = useTheme();
  const { fontScale } = useBreakpoint();
  return typeRoles.meta.lineHeight * textScale * fontScale;
}

const targetOf = (line: number): { width: number; height: number } => ({
  width: size.target,
  height: line,
});
/** Between two lines of words: the target of the lower one ends under the upper one. */
const gapOf = (line: number): number => hitSlopFor(targetOf(line), ROOM)?.top ?? 0;

/**
 * What a map keeps free for its credit, in a corner `room` wide: the words, or in a visit that has
 * seen them the button alone. It stays the same when the words fold, so nothing beside them moves.
 */
export function useMapCreditSize(room: number | null): { width: number; height: number } {
  const [folded] = useState(() => seenThisVisit);
  const line = useLine();
  const height = line + 2 * space.x1;
  if (folded) return { width: height, height };
  const width = (mapStyle.creditWidth * line) / typeRoles.meta.lineHeight;
  if (room === null || room >= width) return { width, height };
  return { width: Math.max(0, room), height: height + gapOf(line) + line };
}

/** The words, the words on their way out, and the button that brings them back. */
type Phase = 'open' | 'folding' | 'folded';

export type MapCreditProps = {
  /** True from the person's first touch of the map: a press, a drag, a zoom. */
  touched?: boolean;
  testID: string;
};

/**
 * MAP-attribution: who the streets come from, in the map's lower right corner and only while they
 * are drawn. After five seconds in view, or as the map is touched, the words fold into a button that
 * opens them again. While a pointer is on them or the keyboard is in them they stay.
 *
 * Both are as quiet as they may be. The words stand on the color of the land, which nobody sees as a
 * ground and which keeps roads, borders and names from running through them. The button has none,
 * and one step quieter would be lost on the color of a district.
 */
export function MapCredit({ touched = false, testID }: MapCreditProps): JSX.Element {
  const { t } = useTranslation(['explore']);
  const theme = useTheme();
  const line = useLine();
  const { height: windowHeight } = useBreakpoint();
  const [phase, setPhase] = useState<Phase>(() => (seenThisVisit ? 'folded' : 'open'));
  const [wasTouched, setWasTouched] = useState(touched);
  const [listed, setListed] = useState(false);
  const place = useRef<HostInstance>(null);
  const held = useRef(false);
  /** Kept through another height of the window: a phone's browser changes it with every scroll. */
  const seen = useRef(0);
  const fade = useFade(phase === 'open');

  if (touched !== wasTouched) {
    setWasTouched(touched);
    if (touched && phase === 'open') setPhase('folding');
  }

  useEffect(() => {
    if (phase === 'folded') return;
    if (phase === 'folding') {
      const gone = setTimeout(() => {
        setPhase('folded');
      }, motion.duration.fade);
      return () => {
        clearTimeout(gone);
      };
    }
    let watching = true;
    const timer = setInterval(() => {
      if (held.current || AppState.currentState === 'background') return;
      place.current?.measureInWindow((_x, y, _width, height) => {
        // All of it, and drawn at all: a part of a page that is put away measures nothing.
        if (!watching || height <= 0 || y < 0 || y + height > windowHeight) {
          return;
        }
        seen.current += LOOK_MS;
        if (seen.current < SEEN_MS || held.current) return;
        seenThisVisit = true;
        setPhase('folding');
      });
    }, LOOK_MS);
    return () => {
      watching = false;
      clearInterval(timer);
    };
  }, [phase, windowHeight]);

  const credits = [
    {
      id: 'openmaptiles',
      name: t('explore:map.creditOpenMapTiles'),
      href: ATTRIBUTION_LINKS.openMapTiles,
    },
    {
      id: 'openstreetmap',
      name: t('explore:map.creditOpenStreetMap'),
      href: ATTRIBUTION_LINKS.openStreetMap,
    },
  ] as const;
  if (phase === 'folded') {
    const side = line + 2 * space.x1;
    const title = t('explore:map.credits');
    return (
      <View testID={testID}>
        <Tooltip text={title}>
          <Pressable
            role="button"
            label={title}
            pressScale="icon"
            radius={radius.full}
            drawn={{ width: side, height: side }}
            testID={`${testID}-open`}
            onPress={() => {
              setListed(true);
            }}
          >
            <View
              style={{
                width: side,
                height: side,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name="info" size="small" tone="secondary" />
            </View>
          </Pressable>
        </Tooltip>
        <Sheet
          open={listed}
          onClose={() => {
            setListed(false);
          }}
          label={title}
          testID={`${testID}-sheet`}
        >
          {credits.map((credit) => (
            <Link
              key={credit.id}
              variant="bare"
              external={true}
              href={credit.href}
              label={credit.name}
              testID={`${testID}-${credit.id}`}
            >
              <View style={SHEET_ROW}>
                <Text role="body">{credit.name}</Text>
              </View>
            </Link>
          ))}
        </Sheet>
      </View>
    );
  }

  const hold = (): void => {
    held.current = true;
    setPhase('open');
  };
  const release = (): void => {
    held.current = false;
  };
  const row: ViewStyle = {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    columnGap: space.x2,
    rowGap: gapOf(line),
    paddingVertical: space.x1,
    paddingHorizontal: space.x2,
    borderRadius: radius.small,
    backgroundColor: theme.color.mapLand,
  };
  return (
    <Animated.View style={fade}>
      <View
        ref={place}
        collapsable={false}
        testID={testID}
        style={row}
        onPointerEnter={(event) => {
          if (event.nativeEvent.pointerType !== 'touch') hold();
        }}
        onPointerLeave={release}
        onFocus={(event) => {
          if (isKeyboardFocus(event.target)) hold();
        }}
        onBlur={release}
      >
        {credits.map((credit) => (
          <Link
            key={credit.id}
            external={true}
            href={credit.href}
            label={credit.name}
            line={{ role: 'meta', tone: theme.name === 'dark' ? 'quiet' : 'secondary' }}
            quiet={true}
            drawn={targetOf(line)}
            room={ROOM}
            testID={`${testID}-${credit.id}`}
          >
            {credit.name}
          </Link>
        ))}
      </View>
    </Animated.View>
  );
}
