import { useMapStyle } from '../data/use-map-style';
import { useCallback, useEffect, useMemo } from 'react';

import { useBlockFlow, useReportFlow } from '@/features/safety';
import { useMe } from '@/features/system';
import {
  openExploreOnOffice,
  publicPageUrl,
  rememberFeedOrigin,
  replaceWith,
  useFeedOriginReporter,
} from '@/lib/navigation';
import { useShareMenu } from '@/lib/share-menu';
import { querySource, useIsOnline, viewStateOf } from '@/lib/view-models/query';
import { links } from '@/platform/links';

import { usePersonPostPages } from '../data/person-posts';
import { usePerson } from '../data/use-person';
import { useSeatOffice } from '../data/use-seat-office';

import { buildPerson, personMenu } from './person.build';
import type { PersonReadyData, PersonViewModel } from './person.types';
import { postCells } from './user-profile.build';

/** SCR-c-slug. */
export function usePersonViewModel(slug: string): PersonViewModel {
  const person = usePerson(slug);
  const detail = person.data;
  const currentSeat = detail?.seats.find((seat) => seat.current) ?? null;
  const seatSlug = currentSeat?.office.slug ?? null;
  // The seat supplies the party and district independently of page readiness. While it
  // loads, and when it fails, the page is drawn without the party.
  const seatOffice = useSeatOffice(seatSlug);
  const online = useIsOnline();
  const mapStyle = useMapStyle(online && seatOffice.data?.outline != null);
  const signedIn = useMe().me !== null;
  const posts = usePersonPostPages(detail?.id ?? null);
  const postItems = useMemo(() => postCells(posts.posts), [posts.posts]);
  const shareMenu = useShareMenu();
  const report = useReportFlow();
  // The feed item this page was opened from, if any; the share menu reports the share to it.
  const { origin: feedOrigin } = useFeedOriginReporter(`/c/${slug}`);
  // A person is not a user until a claim, so nothing here opens it; the overlays still take it.
  const block = useBlockFlow();

  const openShare = shareMenu.open;
  const shareSlug = detail?.slug ?? slug;
  const shareName = detail?.name ?? null;
  // "Send in a message" hands this person to the recipient picker; a signed-in viewer only.
  const sendInMessage = signedIn && detail !== undefined ? detail : null;
  const share = useCallback(() => {
    openShare(
      {
        kind: 'link',
        url: publicPageUrl(`/c/${shareSlug}`),
        title: shareName ?? shareSlug,
      },
      {
        feedOrigin,
        extras: {
          onRepost: null,
          onShareToFollowers: null,
          sendInMessage: sendInMessage === null ? null : { type: 'person', person: sendInMessage },
        },
      },
    );
  }, [feedOrigin, openShare, sendInMessage, shareSlug, shareName]);

  // A merged person answers with the surviving person, whose page this then is. The route is
  // replaced, so Back never returns to the old slug.
  const answeredSlug = detail?.slug ?? null;
  useEffect(() => {
    if (answeredSlug !== null && answeredSlug !== slug) {
      // The replacing page claims the feed item this one was opened from.
      if (feedOrigin !== null) {
        rememberFeedOrigin(feedOrigin, `/c/${answeredSlug}`);
      }
      replaceWith(`/c/${answeredSlug}`);
    }
  }, [answeredSlug, feedOrigin, slug]);

  const postsLoaded = posts.source.status === 'success';
  const onRefresh = (): void => {
    void person.refetch();
    if (seatSlug !== null) {
      void seatOffice.refetch();
    }
    if (detail !== undefined) {
      void posts.source.refetch();
    }
  };

  const view = viewStateOf<PersonReadyData | null>(
    [querySource(person)],
    () =>
      detail === undefined
        ? null
        : {
            ...buildPerson({
              person: detail,
              ...(seatSlug !== null && !seatOffice.isError
                ? {
                    seatMap: {
                      office: seatOffice.data ?? null,
                      meta: mapStyle.data,
                      open: openExploreOnOffice,
                    },
                  }
                : {}),
              seatPartisan: seatOffice.data?.partisan ?? null,
              openExternal: (url) => {
                void links.openExternal(url);
              },
              onRefresh,
            }),
            // The posts block never holds the page back: it is drawn once its first page answers.
            posts: postsLoaded
              ? {
                  items: postItems,
                  status: posts.status,
                  onEndReached: posts.onEndReached,
                  onRetryMore: posts.onRetryMore,
                }
              : null,
            share,
            shareMenu: shareMenu.vm,
            menu: personMenu({ personId: detail.id, signedIn, share, report }),
            report,
            block,
            // SCR-c-slug: null until PersonDetail carries claimedBy
            messageHref: null,
          },
    online,
  );
  if (view.status !== 'ready') {
    return view;
  }
  if (view.data === null) {
    return { status: 'loading' };
  }
  return { ...view, data: view.data };
}
