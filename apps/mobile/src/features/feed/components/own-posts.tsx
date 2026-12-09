import type { ErrorCode, TFunction } from '@citizenrun/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSX, RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import type { HomeOfficesData } from '@/features/feed/view-models/home.types';
import { ShareMenu } from '@/features/safety';
import { useNow } from '@/lib/now';
import type { ConfirmDelete, PostEntry } from '@/lib/view-models/common.types';
import { video } from '@/platform/video';
import { Dialog } from '@/ui/components/dialog';
import { FeedRule } from '@/ui/components/feed-rule';
import { MediaCarousel } from '@/ui/components/media-carousel';
import { Menu } from '@/ui/components/menu';
import { Notice } from '@/ui/components/notice';
import { PostCard } from '@/ui/components/post-card';
import { PostStateBlock } from '@/ui/components/post-state-block';
import { showToast } from '@/ui/components/toast';
import { VideoPlayer } from '@/ui/components/video-player';
import { presentItemMenu } from '@/ui/present/item-menu';
import { presentPostCard, presentPostMedia } from '@/ui/present/post-card';
import { size, space } from '@/ui/tokens';

const NAMESPACES = ['post', 'common', 'errors'] as const;

const TEST_IDS = {
  card: 'feed.own-post',
  media: 'feed.own-post-media',
  menu: 'feed.post-menu',
  processing: 'post.processing',
  state: 'post.state',
  deleteDialog: 'feed.delete-dialog',
  deleteCancel: 'feed.delete-cancel',
  deleteConfirm: 'feed.delete-confirm',
  deleteError: 'feed.delete-error',
} as const;

// Where a card's three-dot button stands: the end of its header. Its menus open from here.
const MENU_ANCHOR: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: space.feedGap,
  width: size.target,
  height: size.cardHeaderMin,
};

/** The box a menu opens at: a popover stands by it from the medium shell up. */
type Anchor = RefObject<HostInstance | null>;

/** The own post last acted on: its three-dot menu, and where its menus open. */
type Shown = { itemKey: string; anchor: Anchor; menuOpen: boolean };

function useOwnT(): { t: TFunction; locale: string } {
  const { t, i18n } = useTranslation(NAMESPACES);
  // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
  return { t: t as unknown as TFunction, locale: i18n.language };
}

/**
 * The sentence of an error code. A refusal with no code, and the one code whose sentence holds a
 * date this screen does not have, read the generic sentence.
 */
function errorSentence(code: ErrorCode | null, t: TFunction): string {
  return code === null || code === 'handle_change_too_soon'
    ? t('errors:generic')
    : t(`errors:${code}`);
}

/** Which own post's menu is open, and the card a share was last asked from. */
export function useOwnPostMenu(): {
  shown: Shown | null;
  openMenu: (entry: PostEntry, anchor: Anchor) => void;
  markShare: (entry: PostEntry, anchor: Anchor) => void;
  closeMenu: () => void;
} {
  const [shown, setShown] = useState<Shown | null>(null);
  const openMenu = useCallback((entry: PostEntry, anchor: Anchor): void => {
    setShown({ itemKey: entry.itemKey, anchor, menuOpen: true });
  }, []);
  const markShare = useCallback((entry: PostEntry, anchor: Anchor): void => {
    setShown({ itemKey: entry.itemKey, anchor, menuOpen: false });
  }, []);
  const closeMenu = useCallback((): void => {
    // A menu that is closing keeps its rows while it leaves.
    setShown((last) => (last === null ? null : { ...last, menuOpen: false }));
  }, []);
  return { shown, openMenu, markShare, closeMenu };
}

/** True while a menu or a dialog of an own post is open: a video under it does not play. */
export function isOwnPostOverlayOpen(data: HomeOfficesData, shown: Shown | null): boolean {
  return shown?.menuOpen === true || data.shareMenu.open || data.confirmDelete !== null;
}

type OwnPostProps = {
  entry: PostEntry;
  /** True while Home is in front and nothing is open over it. */
  active: boolean;
  onRetryMedia: (postId: string) => void;
  onOpenMenu: (entry: PostEntry, anchor: Anchor) => void;
  onShareFrom: (entry: PostEntry, anchor: Anchor) => void;
};

/** What stands in an own post's box: its photos, its video, or the state its author alone sees. */
function OwnPostMedia({
  entry,
  active,
  onRetryMedia,
}: Pick<OwnPostProps, 'entry' | 'active' | 'onRetryMedia'>): JSX.Element {
  const { t } = useOwnT();
  const sound = video.useMuted();
  const { post } = entry;
  const look = presentPostMedia(post, t);
  switch (look.kind) {
    case 'photos':
      return <MediaCarousel items={look.items} testID={TEST_IDS.media} />;
    case 'video':
      return (
        <VideoPlayer
          poster={look.poster}
          source={look.source}
          durationMs={look.durationMs}
          active={active}
          // The row stands above the list's cells, so nothing reports it as the one in view: it
          // plays when it is pressed.
          autoplay={false}
          muted={sound.muted}
          onToggleMute={() => {
            sound.setMuted(!sound.muted);
          }}
          alt={look.alt}
          testID={TEST_IDS.media}
        />
      );
    case 'state':
      return (
        <PostStateBlock
          state={look.state}
          text={look.text}
          {...(look.state === 'failed'
            ? {
                onRetry: () => {
                  onRetryMedia(post.id);
                },
              }
            : {})}
          testID={look.state === 'processing' ? TEST_IDS.processing : TEST_IDS.state}
        />
      );
  }
}

/** The card of one own post. Its menus open at `anchor`. */
function OwnPostCard({
  entry,
  active,
  onRetryMedia,
  onOpenMenu,
  onShareFrom,
  anchor,
}: OwnPostProps & { anchor: Anchor }): JSX.Element {
  const { t, locale } = useOwnT();
  const now = useNow();
  const ctx = useMemo(() => ({ locale, now }), [locale, now]);
  const card = presentPostCard(entry, t, ctx, {
    media: <OwnPostMedia entry={entry} active={active} onRetryMedia={onRetryMedia} />,
    onOpenMenu: () => {
      onOpenMenu(entry, anchor);
    },
    place: 'feed',
    testID: TEST_IDS.card,
  });
  const { actions } = card;
  return (
    <PostCard
      {...card}
      actions={
        actions === null
          ? null
          : {
              ...actions,
              // The share menu opens by the card whose Share was pressed.
              onShare: () => {
                onShareFrom(entry, anchor);
                actions.onShare();
              },
            }
      }
    />
  );
}

function OwnPost(props: OwnPostProps): JSX.Element {
  const anchor = useRef<HostInstance | null>(null);
  return (
    <View>
      <OwnPostCard {...props} anchor={anchor} />
      <View ref={anchor} collapsable={false} pointerEvents="none" style={MENU_ANCHOR} />
    </View>
  );
}

/**
 * The posts the viewer made in this session, newest first, above the list: each as a post card
 * with the feed's gap after it, so a post is seen where its author looks for it while it is
 * processed, held or failed. A processing post has no action row.
 */
export function OwnPosts({
  posts,
  ...rest
}: { posts: readonly PostEntry[] } & Omit<OwnPostProps, 'entry'>): JSX.Element | null {
  if (posts.length === 0) {
    return null;
  }
  return (
    <>
      {posts.map((entry) => (
        <View key={entry.itemKey}>
          <OwnPost entry={entry} {...rest} />
          <FeedRule />
        </View>
      ))}
    </>
  );
}

/**
 * The question asked before an own post is deleted. It says what goes with it; the destructive
 * action comes last and is busy while the delete is sent. A delete that was refused says why
 * inside the dialog, which stays open. A dialog that is closing keeps its question.
 */
function DeleteDialog({ confirm }: { confirm: ConfirmDelete }): JSX.Element {
  const { t } = useOwnT();
  const [kind, setKind] = useState(confirm?.kind ?? 'post');
  if (confirm !== null && confirm.kind !== kind) {
    setKind(confirm.kind);
  }
  const ofPost = kind === 'post';
  const cancel = (): void => {
    confirm?.onCancel();
  };
  return (
    <Dialog
      open={confirm !== null}
      onClose={cancel}
      size="sm"
      title={ofPost ? t('post:delete.title') : t('post:deleteComment.title')}
      body={ofPost ? t('post:delete.body') : t('post:deleteComment.body')}
      actions={[
        {
          label: t('common:cancel'),
          variant: 'quiet',
          onPress: cancel,
          testID: TEST_IDS.deleteCancel,
        },
        {
          label: t('post:delete.confirm'),
          variant: 'destructive',
          onPress: () => {
            confirm?.onConfirm();
          },
          busy: confirm?.status === 'sending',
          testID: TEST_IDS.deleteConfirm,
        },
      ]}
      testID={TEST_IDS.deleteDialog}
    >
      {confirm?.status === 'error' ? (
        <Notice
          kind="error"
          text={errorSentence(confirm.errorCode, t)}
          testID={TEST_IDS.deleteError}
        />
      ) : null}
    </Dialog>
  );
}

/** Says each new notice of the view-model once, in a toast. One that stands at the first draw is not said again. */
function useNoticeToast(notice: HomeOfficesData['notice']): void {
  const { t } = useOwnT();
  // The words and the notice of the latest render.
  const latest = useRef({ t, notice });
  useEffect(() => {
    latest.current = { t, notice };
  });
  const seq = notice?.seq ?? null;
  const said = useRef(seq);
  useEffect(() => {
    const now = latest.current.notice;
    if (seq !== null && now !== null && seq !== said.current) {
      showToast({ kind: 'error', text: errorSentence(now.code, latest.current.t) });
    }
    said.current = seq;
  }, [seq]);
}

/**
 * Everything that opens over Home from an own post: its three-dot menu, the share menu, the
 * delete question, and the toast of each notice. Choosing a row closes the menu first; the row
 * then acts.
 */
export function OwnPostOverlays({
  data,
  shown,
  onCloseMenu,
}: {
  data: HomeOfficesData;
  shown: Shown | null;
  onCloseMenu: () => void;
}): JSX.Element {
  const { t } = useOwnT();
  useNoticeToast(data.notice);
  const none = useRef<HostInstance | null>(null);
  // The post as it is now: its menu acts on the latest entry, and a post that is gone offers nothing.
  const entry =
    shown === null ? undefined : data.ownPosts.find((own) => own.itemKey === shown.itemKey);
  const items =
    entry === undefined
      ? []
      : presentItemMenu(entry.menu, t, { handle: entry.post.author.handle, deleteLabel: 'post' });
  const anchor = shown?.anchor ?? none;
  return (
    <>
      <Menu
        open={shown?.menuOpen === true && entry !== undefined}
        onClose={onCloseMenu}
        anchor={anchor}
        items={items}
        label={t('post:title')}
        testID={TEST_IDS.menu}
      />
      <ShareMenu vm={data.shareMenu} anchor={anchor} />
      <DeleteDialog confirm={data.confirmDelete} />
    </>
  );
}
