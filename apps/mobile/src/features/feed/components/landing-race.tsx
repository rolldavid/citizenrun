import { CandidateThumbnailCanvas } from '@citizenrun/cards';
import type { PostView } from '@citizenrun/shared';
import { Suspense, useMemo } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { averageColor } from '@/ui/blurhash-color';
import { Avatar } from '@/ui/components/avatar';
import { FollowButton } from '@/ui/components/follow-button';
import { MediaImage } from '@/ui/components/media-tap-layer';
import { PersonRow } from '@/ui/components/person-row';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { motion } from '@/ui/motion';
import { presentPostCell } from '@/ui/present/post-cell';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { candidacyLine } from '../view-models/landing-subject';
import type { LandingPerson, LandingPicture } from '../view-models/landing.types';

import type { LandingLayout } from './landing-layout';
import { LandingTile, TILE_RATIO, Unread, useCanvasColors, useLandingText } from './landing-parts';
import { presentFilingTile } from './landing-present';

const PICTURES: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap' };
const PHOTO = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const;
const CHIP: ViewStyle = {
  position: 'absolute',
  left: space.x2,
  bottom: space.x2,
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x1,
  padding: space.pip,
  paddingRight: space.x3,
  borderRadius: radius.full,
};
const NAME: ViewStyle = { flexShrink: 1 };

function Person({ person }: { person: LandingPerson }): JSX.Element {
  const { t } = useLandingText();
  const { candidacy, href, onFollow } = person;
  const { photo, name, id } = candidacy.person;
  return (
    <PersonRow
      image={photo === null ? null : { key: photo.key, url: photo.url }}
      name={name}
      handle={null}
      line={candidacyLine(person, t)}
      tag={null}
      action={
        <FollowButton
          following={false}
          onToggle={onFollow}
          size="sm"
          subject={name}
          itemKey={`person:${id}`}
          testID={`landing.follow-${id}`}
        />
      }
      href={href}
      testID={`landing.person-${id}`}
    />
  );
}

/** A post's first photo with who posted it: the one line on a picture, on its own dark ground. */
function PostPicture({
  post,
  href,
  width,
}: {
  post: PostView;
  href: string;
  width: number;
}): JSX.Element {
  const theme = useTheme();
  const { t } = useLandingText();
  const { image, alt } = presentPostCell({ post, href }, t);
  const { author } = post;
  return (
    <LandingTile
      width={width}
      href={href}
      alt={alt}
      needsFonts={false}
      testID={`landing.post-${post.id}`}
    >
      <View
        style={{
          width,
          height: width / TILE_RATIO,
          backgroundColor: averageColor(image.blurhash) ?? theme.color.well,
        }}
      >
        <Suspense fallback={null}>
          <MediaImage
            source={{ uri: image.url }}
            recyclingKey={image.key}
            contentFit="cover"
            transition={motion.duration.photoFade}
            alt=""
            accessibilityLabel=""
            style={PHOTO}
          />
        </Suspense>
        <View
          style={[
            CHIP,
            { maxWidth: width - 2 * space.x2, backgroundColor: theme.color.mediaControlBg },
          ]}
        >
          <Avatar
            size="xs"
            image={
              author.avatar === null ? null : { key: author.avatar.key, url: author.avatar.url }
            }
            name={author.name}
            handle={author.handle}
            decorative={true}
          />
          <View style={NAME}>
            <Text role="caption" tone="onMedia" numberOfLines={1}>
              {`@${author.handle}`}
            </Text>
          </View>
        </View>
      </View>
    </LandingTile>
  );
}

function FilingPicture({
  picture,
  width,
}: {
  picture: Extract<LandingPicture, { kind: 'candidate' }>;
  width: number;
}): JSX.Element {
  const { t, ctx } = useLandingText();
  const colors = useCanvasColors();
  const { model, alt } = useMemo(() => presentFilingTile(picture, t, ctx), [picture, t, ctx]);
  return (
    <LandingTile
      width={width}
      href={picture.href}
      alt={alt}
      needsFonts={true}
      testID={`landing.filing-${picture.candidacy.id}`}
    >
      <CandidateThumbnailCanvas model={model} colors={colors} width={width} />
    </LandingTile>
  );
}

/** How many pictures stand in a line: one line of four, or two of two where the room is a phone's. */
function perLine(count: number, room: number): number {
  return room < size.landing.people ? Math.min(2, count) : count;
}

/** What holds the place of two people and four pictures while they are on their way. */
const WAITING = { people: [0, 1], pictures: [0, 1, 2, 3] } as const;
const ROW_HEIGHT = size.button + 2 * space.x2;

/** The people running and what they post: two rows to follow and four pictures, where there are any. */
export function LandingRace({
  people,
  pictures,
  loading,
  layout,
}: {
  people: readonly LandingPerson[];
  pictures: readonly LandingPicture[];
  loading: boolean;
  layout: LandingLayout;
}): JSX.Element {
  const { t } = useLandingText();
  const { form, content, gap, tileGap } = layout;
  const wide = form === 'expanded';
  const pictured = loading || pictures.length > 0;
  const beside = wide && (pictured || people.length > 0);
  const room = beside ? content - size.landing.people - gap : content;
  // A lone picture in a wide place would tower over the words: a line of four sets the width.
  const count = loading ? WAITING.pictures.length : pictures.length;
  const line = perLine(Math.max(count, wide ? 4 : 1), room);
  const width = Math.min(
    (room - tileGap * (line - 1)) / line,
    form === 'compact' ? room : size.landing.card.min,
  );
  const rows = loading ? (
    <Unread>
      <View style={{ gap: space.x2 }}>
        {WAITING.people.map((index) => (
          <Skeleton key={index} shape="block" height={ROW_HEIGHT} />
        ))}
      </View>
    </Unread>
  ) : people.length === 0 ? null : (
    <View style={{ gap: space.x2 }}>
      {people.map((person) => (
        <Person key={person.candidacy.id} person={person} />
      ))}
    </View>
  );
  return (
    <View
      style={
        beside
          ? { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap }
          : { gap: space.x6 }
      }
      testID="landing.race"
    >
      <View style={{ gap: space.x4, ...(beside ? { width: size.landing.people } : {}) }}>
        <View style={{ gap: space.x2, maxWidth: size.landing.text }}>
          <Text role="title" heading={2}>
            {t('feed:landing.raceTitle')}
          </Text>
          <Text role="body" tone="secondary">
            {t('feed:landing.raceBody')}
          </Text>
        </View>
        {beside && !pictured ? null : rows}
      </View>
      {loading ? (
        <Unread>
          <View
            style={[PICTURES, { gap: tileGap, ...(beside ? { width: room } : {}) }]}
            testID="landing.pictures-loading"
          >
            {WAITING.pictures.map((index) => (
              <View key={index} style={{ width, height: width / TILE_RATIO }}>
                <Skeleton shape="cell" width={width} />
              </View>
            ))}
          </View>
        </Unread>
      ) : pictures.length > 0 ? (
        <View
          style={[PICTURES, { gap: tileGap, ...(beside ? { width: room } : {}) }]}
          testID="landing.pictures"
        >
          {pictures.map((picture) =>
            picture.kind === 'post' ? (
              <PostPicture
                key={picture.post.id}
                post={picture.post}
                href={picture.href}
                width={width}
              />
            ) : (
              <FilingPicture key={picture.candidacy.id} picture={picture} width={width} />
            ),
          )}
        </View>
      ) : beside ? (
        <View style={{ width: Math.min(room, size.landing.text) }}>{rows}</View>
      ) : null}
    </View>
  );
}
