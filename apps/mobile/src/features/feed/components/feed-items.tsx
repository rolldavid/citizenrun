import {
  CardCanvas,
  canvasColorsFrom,
  carouselHeaderLine,
  eligiblePhotoUrl,
  feedCardCanvases,
  illustrationFor,
  officeShareHeaderLine,
  planStickers,
  repostHeaderLine,
  titlePageActionLabel,
} from '@citizenrun/cards';
import type { CanvasPage } from '@citizenrun/cards';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import { useMemo, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import { navigateTo } from '@/lib/navigation';
import { SharedThingBox } from '@/features/share';
import { sharesOpenSaid, useSharesOpen } from '@/lib/shares-open';
import { sharedOf } from '@/lib/shared-of';
import type { OfficeEntry, PostEntry, SuggestionEntry } from '@/lib/view-models/common.types';
import { useIsActiveVideo } from '@/ui/components/list';
import { MediaCarousel } from '@/ui/components/media-carousel';
import { PostCard } from '@/ui/components/post-card';
import { PostStateBlock } from '@/ui/components/post-state-block';
import { VideoPlayer } from '@/ui/components/video-player';
import { DeadlineCard } from '@/ui/components/deadline-card';
import { FilingCard } from '@/ui/components/filing-card';
import { OfficeCard } from '@/ui/components/office-card';
import { PromptCard } from '@/ui/components/prompt-card';
import { Skeleton } from '@/ui/components/skeleton';
import { SpotlightCarousel } from '@/ui/components/spotlight-carousel';
import type { SpotlightPage } from '@/ui/components/spotlight-carousel';
import { SuggestedFollows } from '@/ui/components/suggested-follows';
import { useFontsReady } from '@/ui/fonts';
import { presentOfficeCard } from '@/ui/present';
import { presentPostCard, presentPostMedia } from '@/ui/present/post-card';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { color, issue } from '@/ui/tokens';
import type { HomeItem, HomeData } from '../view-models/home.types';
import {
  canvasCloses,
  currentOfficeEntry,
  presentItemReason,
  suggestionRows,
  suggestionToggle,
  suggestionsTitle,
} from './present-home';

type Context = { locale: string; now: Date };
type CanvasItem = Extract<HomeItem, { kind: 'office' | 'carousel' | 'prompt' }>;
export type Row = HomeItem | { kind: 'own'; post: PostEntry };
export function rowKey(row: Row): string {
  return row.kind === 'own' ? 'own:' + row.post.post.id : row.item.id;
}
export function rowVideo(row: Row) {
  if (row.kind !== 'post' && row.kind !== 'own') return null;
  const first = row.post.post.media[0];
  const display = first?.kind === 'video' ? first.display : null;
  return display && display.durationMs !== null ? { key: display.key, url: display.url } : null;
}

export function useFeedCanvases(items: HomeData['items'], t: TFunction, ctx: Context) {
  const theme = useTheme();
  const fontsReady = useFontsReady();
  const { canvasWidth } = useBreakpoint();
  const colors = useMemo(
    () => canvasColorsFrom(theme.name, theme.color, issue, color.light),
    [theme],
  );
  return useMemo(() => {
    const allowed = planStickers(
      items.map((entry) => entry.item),
      t,
      ctx,
      eligiblePhotoUrl,
    );
    const cache = new Map<string, CanvasPage[]>();
    function pagesFor(row: CanvasItem) {
      const cached = cache.get(row.item.id);
      if (cached) return cached;
      const pages = feedCardCanvases(row.item, t, ctx, {
        stickerAllowed: allowed.has(row.item.id),
        photoHrefFor: eligiblePhotoUrl,
      });
      cache.set(row.item.id, pages);
      return pages;
    }
    function draw(page: CanvasPage) {
      if (!fontsReady) return <Skeleton shape="canvas" />;
      return (
        <View testID="feed.canvas-live">
          <CardCanvas page={page} colors={colors} width={canvasWidth} />
        </View>
      );
    }
    return { pagesFor, draw };
  }, [items, t, ctx, canvasWidth, colors, fontsReady]);
}
export function Suggestions({
  people,
  placement,
  t,
}: {
  people: readonly SuggestionEntry[];
  placement: 'feed' | 'aside';
  t: TFunction;
}): JSX.Element {
  const items = suggestionRows(people, t);
  return (
    <SuggestedFollows
      placement={placement}
      title={suggestionsTitle(items, placement, t)}
      items={items}
      testID={placement === 'feed' ? 'feed.suggestions' : 'feed.aside-people'}
      onToggleFollow={(kind, id) => {
        suggestionToggle(people, kind, id)?.();
      }}
    />
  );
}
export type FeedItemViewProps = {
  row: Row;
  offline: boolean;
  data: HomeData;
  canPlay: boolean;
  t: TFunction;
  ctx: Context;
  canvases: ReturnType<typeof useFeedCanvases>;
  onSources: (o: OfficeSummary) => void;
  /** Told the page a carousel came to show, before the feed is. */
  onCarouselPage?: (index: number) => void;
};
function PostMedia({
  entry,
  canPlay,
  data,
  t,
  onOpenThing,
}: {
  entry: PostEntry;
  canPlay: boolean;
  data: HomeData;
  t: TFunction;
  /** Told that the page of a shared thing is opened, before it is. */
  onOpenThing: (href: string) => void;
}): JSX.Element {
  const media = presentPostMedia(entry.post, t);
  const active = useIsActiveVideo(media.kind === 'video' ? media.source.key : '');
  const shared = sharedOf(entry.post);
  if (shared !== null && media.kind !== 'state')
    return <SharedThingBox shared={shared} onOpenThing={onOpenThing} testID="feed.item-media" />;
  switch (media.kind) {
    case 'photos':
      return (
        <MediaCarousel
          items={media.items}
          prefetch={media.items.slice(1, 4).map((item) => item.url)}
          testID="feed.item-media"
        />
      );
    case 'video':
      return (
        <VideoPlayer
          poster={media.poster}
          source={media.source}
          durationMs={media.durationMs}
          active={active && canPlay}
          autoplay
          muted={data.muted}
          onToggleMute={data.onToggleMute}
          alt={media.alt}
          testID="feed.item-media"
        />
      );
    case 'state':
      return (
        <PostStateBlock
          state={media.state}
          text={media.text}
          testID={media.state === 'processing' ? 'post.processing' : 'feed.item-media'}
        />
      );
  }
}

/**
 * Whether the card keeps the share icon's place empty: it was drawn before the account's answer said
 * whether sharing is open, so none of its buttons moves when the answer comes. A cell that is drawn
 * again for another item looks anew.
 */
function useShareHeld(key: string): boolean {
  const [drawn, setDrawn] = useState(() => ({ key, held: !sharesOpenSaid() }));
  if (drawn.key === key) return drawn.held;
  const next = { key, held: !sharesOpenSaid() };
  setDrawn(next);
  return next.held;
}

export function FeedItemView({
  row,
  offline,
  data,
  canPlay,
  t,
  ctx,
  canvases,
  onSources,
  onCarouselPage,
}: FeedItemViewProps): JSX.Element | null {
  const sharesOpen = useSharesOpen();
  const key = rowKey(row);
  const shareHeld = useShareHeld(key);
  const onOpenMenu = () => {
    data.onOpenMenu(key);
  };
  const onOpen = () => {
    if (row.kind !== 'own') data.onOpenItem(key, null);
  };
  if (row.kind === 'own' || row.kind === 'post') {
    const props = presentPostCard(row.post, t, ctx, {
      media: (
        <PostMedia
          entry={row.post}
          canPlay={canPlay}
          data={data}
          t={t}
          onOpenThing={(href) => {
            if (row.kind === 'post') data.onOpenItem(key, null, href);
          }}
        />
      ),
      onOpenMenu,
      place: 'feed',
      testID: 'feed.item',
    });
    const repost = row.kind === 'post' && row.item.type === 'repost' ? row.item : null;
    const first = repost?.reposts[0];
    return (
      <PostCard
        {...props}
        onOpen={onOpen}
        onOpenAuthor={() => {
          if (row.kind === 'post') data.onOpenItem(key, null, row.post.authorHref);
        }}
        repost={repost ? { text: repostHeaderLine(repost, t), testID: 'feed.repost-header' } : null}
        note={
          repost?.repostCount === 1 && first?.note
            ? { handle: first.author.handle, text: first.note }
            : null
        }
      />
    );
  }
  if (row.kind === 'suggestions') return <Suggestions people={row.people} t={t} placement="feed" />;
  const pages = canvases.pagesFor(row);
  const first = pages[0];
  if (!first) return null;
  const reason = presentItemReason(row.item, t, ctx);
  if (row.kind === 'prompt')
    return (
      <PromptCard
        reason={reason}
        canvas={canvases.draw(first)}
        altText={first.alt}
        testID="feed.item"
        actions={{
          kind: 'location',
          primaryDisabled: offline || row.device.status !== 'idle',
          primaryLabel: offline
            ? t('common:states.offlineAction')
            : row.device.status === 'idle'
              ? t('feed:prompt.useDevice')
              : t('feed:prompt.locating'),
          onPrimary: row.onUseDevice,
          secondaryLabel: t('feed:prompt.typeAddress'),
          onSecondary: () => {
            navigateTo(row.addressHref);
          },
          partTestIDs: {
            primary: 'feed.set-location-device',
            secondary: 'feed.set-location-address',
          },
          testID: 'feed.set-location',
        }}
      />
    );
  const { viewerIssueIds } = data;
  const present = (entry: OfficeEntry, page: CanvasPage) => {
    const props = presentOfficeCard(
      currentOfficeEntry(entry, ctx.now),
      { element: canvases.draw(page), altText: page.alt },
      t,
      ctx,
      {
        reason,
        viewerIssueIds,
        onOpenSources: () => {
          onSources(entry.office);
        },
        onOpenEffort: () => {
          navigateTo(entry.href);
        },
        canvasCloses: canvasCloses(page, entry.office, ctx.locale),
        testID: 'feed.item',
      },
    );
    return {
      ...props,
      actions: {
        ...props.actions,
        onShare: sharesOpen
          ? (entry.actions.onShare ?? null)
          : shareHeld
            ? ('held' as const)
            : null,
        testID: 'feed.item',
        partTestIDs: {
          run: 'feed.item-run',
          follow: 'feed.item-follow',
          bookmark: 'feed.item-bookmark',
          share: 'feed.item-share',
        },
      },
    };
  };
  if (row.kind === 'office') {
    const props = {
      ...present(row.office, first),
      href: row.boxHref,
      onOpen,
      onOpenMenu,
      itemKey: row.item.key,
    };
    if (row.item.type === 'deadline') return <DeadlineCard {...props} />;
    if (row.item.type === 'new_filing')
      return (
        <FilingCard
          {...props}
          officeHref={row.office.href}
          onOpenOffice={() => {
            data.onOpenItem(key, null, row.office.href);
          }}
        />
      );
    const post = row.item.type === 'office_share' ? row.item.post : null;
    return (
      <OfficeCard
        {...props}
        repost={
          post ? { text: officeShareHeaderLine(post, t), testID: 'feed.repost-header' } : null
        }
        note={post?.caption ? { handle: post.author.handle, text: post.caption } : null}
      />
    );
  }
  const head = row.offices[0];
  if (!head) return null;
  const carousel: SpotlightPage[] = pages.map((page, index) => {
    const entry = row.offices[index - 1];
    const office = entry ? present(entry, page) : null;
    return {
      id: entry?.office.id ?? 'title',
      header: {
        illustration: illustrationFor((entry ?? head).office.officeTypeId),
        reason,
        line: carouselHeaderLine(entry?.office ?? null, viewerIssueIds, index + 1, pages.length, t),
      },
      canvas: office?.canvas ?? canvases.draw(page),
      altText: page.alt,
      href: entry?.href ?? null,
      office,
    };
  });
  const source = carousel[1]?.office?.source;
  if (!source) return null;
  return (
    <SpotlightCarousel
      pages={carousel}
      source={source}
      titleAction={{
        label: titlePageActionLabel({ type: row.item.type, officeCount: row.offices.length }, t),
      }}
      onPageChange={(index) => {
        onCarouselPage?.(index);
        row.onPageChange(index);
      }}
      onOpenPage={(index) => {
        const page = row.offices[index - 1];
        if (page) data.onOpenItem(key, page.office.id);
      }}
      onOpenMenu={onOpenMenu}
      itemKey={row.item.key}
      testID="feed.item"
    />
  );
}
