import { landingScene } from '@citizenrun/shared/landing';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { radius, size, space } from '@/ui/tokens';

import type { LandingOpen, LandingStepId } from '../view-models/landing.types';

import { drawnAt } from './layout';
import type { Shape } from './layout';
import { HOME_SCALE, HOME_SIZE, HomeMap, Pin, StillAt } from './map';
import {
  CampaignOffice,
  CampaignPerson,
  Conversation,
  GroupRow,
  NewsOfChat,
  NewsOfOffice,
  OfficeCard,
  OfficeDrawing,
  OfficeMark,
  OfficeName,
  OfficePage,
  PersonPage,
  Plate,
  StillTouch,
} from './objects';
import type { Place, PlaceId } from './story';
import { CARD_ART, WholeOfficePage, WholePersonPage } from './whole-pictures';

const { card, map, page, pin, room } = landingScene;
const NAME_HALF = 13;
const HOME_BOX = { width: HOME_SIZE, height: HOME_SIZE } as const;
const HOME_ZOOM = 3.2;
const ABSOLUTE: ViewStyle = { position: 'absolute', transformOrigin: 'top left' };
const STACK: ViewStyle = { gap: space.x3 };
const ROOM = {
  page: page.whole,
  room: room.still,
} as const;

/**
 * A place as the moving scene shows it, whole, with the name and the drawing where they come to stand;
 * in larger text its words hold the name themselves, and it is as high as they are.
 */
function Picture({
  id,
  place,
  shape,
  children,
}: {
  id: PlaceId;
  place: Place;
  shape: Shape;
  children: ReactNode;
}): JSX.Element {
  const isLarge = id === 1 || id === 2;
  const artSide = isLarge ? card.artSide : size.officeTile.lg;
  if (shape.whole) {
    return (
      <View style={{ width: place.w }}>
        <Plate place={id} shape={shape} />
        {children}
        {id === 1 ? (
          <View style={CARD_ART}>
            <OfficeDrawing />
          </View>
        ) : null}
      </View>
    );
  }
  return (
    <View style={{ width: place.w, height: place.h }}>
      <Plate place={id} shape={shape} />
      {children}
      {id === 3 ? null : (
        <View
          style={[
            ABSOLUTE,
            {
              left: place.art.x - place.art.s / 2,
              top: place.art.y - place.art.s / 2,
              transform: [{ scale: place.art.s / artSide }],
            },
          ]}
        >
          {isLarge ? <OfficeDrawing /> : <OfficeMark />}
        </View>
      )}
      <View
        style={[
          ABSOLUTE,
          {
            left: place.name.x,
            top: place.name.y - NAME_HALF * place.name.s,
            transform: [{ scale: place.name.s }],
          },
        ]}
      >
        <OfficeName onHero={id === 2 || id === 3} />
      </View>
    </View>
  );
}

/** The pictures of one step, `width` wide, where nothing moves: hidden from readers, with no control. */
export function StillPicture({
  step,
  open,
  width,
  grown,
}: {
  step: LandingStepId;
  open: LandingOpen;
  width: number;
  /** How many times as large the reader's text is. */
  grown: number;
}): JSX.Element {
  const whole = grown > 1;
  const { places, shape: drawn } = drawnAt(width, ROOM, whole || width < landingScene.object);
  const shape = { ...drawn, whole };
  const at = (id: PlaceId, children: ReactNode): JSX.Element | null => {
    const place = places[id];
    return place === undefined ? null : (
      <Picture id={id} place={place} shape={shape}>
        {children}
      </Picture>
    );
  };
  const pictures = {
    explore: () => {
      const middle = map.still / 2 + (places[1]?.h ?? 0) / 2;
      return (
        <View
          style={{
            [whole ? 'minHeight' : 'height']: map.still,
            overflow: 'hidden',
            borderRadius: radius.card,
          }}
        >
          <StillAt x={width / 2} y={middle} scale={HOME_ZOOM / HOME_SCALE} side={HOME_BOX}>
            <HomeMap />
          </StillAt>
          <View
            style={{ position: 'absolute', left: width / 2 - pin.width / 2, top: middle - pin.tip }}
          >
            <Pin />
          </View>
          <View
            style={{
              alignItems: 'center',
              paddingTop: space.x6,
              ...(whole ? { paddingBottom: space.x6 } : {}),
            }}
          >
            {at(1, <OfficeCard touch={StillTouch} whole={whole} />)}
          </View>
        </View>
      );
    },
    offices: () =>
      whole ? (
        <>
          <WholeOfficePage open={open} />
          <WholePersonPage open={open} />
        </>
      ) : (
        <>
          {at(2, <OfficePage shape={shape} open={open} />)}
          {at(3, <PersonPage shape={shape} open={open} />)}
        </>
      ),
    campaigns: () => (
      <>
        {at(4, <CampaignOffice shape={shape} open={open} />)}
        <CampaignPerson shape={shape} open={open} />
      </>
    ),
    chats: () => (
      <>
        {at(5, <Conversation shape={shape} open={open} touch={StillTouch} />)}
        {open.rooms ? <GroupRow whole={whole} /> : null}
      </>
    ),
    activity: () => (
      <>
        {at(6, <NewsOfOffice whole={whole} />)}
        {open.dms ? <NewsOfChat /> : null}
      </>
    ),
  };
  return (
    <View
      style={[STACK, { width }]}
      pointerEvents="none"
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
    >
      {pictures[step]()}
    </View>
  );
}
