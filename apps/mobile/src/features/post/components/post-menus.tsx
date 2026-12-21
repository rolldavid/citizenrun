import { assertNever } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { JSX, RefObject } from 'react';
import type { HostInstance } from 'react-native';

import type { CommentEntry, PostData } from '@/features/post/view-models/post.types';
import { SafetyOverlays, ShareMenu } from '@/features/safety';
import { Menu } from '@/ui/components/menu';
import { showToast } from '@/ui/components/toast';
import { presentItemMenu } from '@/ui/present/item-menu';

import { DeleteDialog } from './delete-dialog';
import { RepostOverlay } from './repost-overlay';
import { errorSentence, usePostT } from './use-post-t';

/** The control a menu opens by: a popover stands at it from the medium shell up. */
export type MenuAnchor = RefObject<HostInstance | null>;

/** The three-dot menu that is open, or was last: the post's, or one comment's. */
export type OpenMenu = {
  target: { kind: 'post' } | { kind: 'comment'; entry: CommentEntry };
  anchor: MenuAnchor;
  open: boolean;
};

/** The screen's one three-dot menu: which one is open, and the two ways to open it. */
export function usePostMenu(): {
  menu: OpenMenu | null;
  openPost: (anchor: MenuAnchor) => void;
  openComment: (entry: CommentEntry, anchor: MenuAnchor) => void;
  close: () => void;
} {
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const openPost = useCallback((anchor: MenuAnchor): void => {
    setMenu({ target: { kind: 'post' }, anchor, open: true });
  }, []);
  const openComment = useCallback((entry: CommentEntry, anchor: MenuAnchor): void => {
    setMenu({ target: { kind: 'comment', entry }, anchor, open: true });
  }, []);
  const close = useCallback((): void => {
    // A menu that is closing keeps its rows while it leaves.
    setMenu((shown) => (shown === null ? null : { ...shown, open: false }));
  }, []);
  return { menu, openPost, openComment, close };
}

/** True while a menu, a sheet or a dialog stands over the post: its video does not play then. */
export function isOverlayOpen(data: PostData, menu: OpenMenu | null): boolean {
  return (
    menu?.open === true ||
    data.shareMenu.open ||
    data.confirmDelete !== null ||
    data.report.target !== null ||
    data.block.target !== null ||
    data.repostFlow.target !== null
  );
}

/** True while a small dialog stands over the post: the post's own dialog stays open under it. */
export function isDialogOpen(data: PostData): boolean {
  return (
    data.confirmDelete !== null || data.block.target !== null || data.repostFlow.target !== null
  );
}

type PostNotice = NonNullable<PostData['notice']>;

function noticeText(notice: PostNotice, t: TFunction): string {
  switch (notice.kind) {
    case 'tagRemoved':
      return t('post:tag.removed');
    case 'error':
      return errorSentence(notice.code, t);
    default:
      return assertNever(notice.kind);
  }
}

/** Says each new notice of the view-model once, in a toast. One that stands at the first draw is not said again. */
function useNoticeToast(notice: PostData['notice']): void {
  const { t } = usePostT();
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
      showToast({
        kind: now.kind === 'tagRemoved' ? 'success' : 'error',
        text: noticeText(now, latest.current.t),
      });
    }
    said.current = seq;
  }, [seq]);
}

/**
 * Everything that opens over the post: the three-dot menu of the post or of a comment, the share
 * menu, the report sheet and the block dialog, the repost dialog, the delete question, and the
 * toasts of the view-model's notices. Choosing a row closes the menu first; the row then acts.
 */
export function PostOverlays({
  data,
  menu,
  onCloseMenu,
  shareAnchor,
}: {
  data: PostData;
  menu: OpenMenu | null;
  onCloseMenu: () => void;
  shareAnchor: MenuAnchor;
}): JSX.Element {
  const { t } = usePostT();
  useNoticeToast(data.notice);
  const none = useRef<HostInstance | null>(null);

  const items =
    menu === null
      ? []
      : menu.target.kind === 'post'
        ? presentItemMenu(data.entry.menu, t, {
            handle: data.entry.post.author.handle,
            deleteLabel: 'post',
          })
        : presentItemMenu(menu.target.entry.menu, t, {
            handle: menu.target.entry.comment.author.handle,
            deleteLabel: 'comment',
          });

  return (
    <>
      <Menu
        open={menu?.open === true}
        onClose={onCloseMenu}
        anchor={menu?.anchor ?? none}
        items={items}
        label={t('post:title')}
        testID="post.menu"
      />
      <ShareMenu vm={data.shareMenu} anchor={shareAnchor} />
      <SafetyOverlays report={data.report} block={data.block} />
      <RepostOverlay flow={data.repostFlow} />
      <DeleteDialog confirm={data.confirmDelete} />
    </>
  );
}
