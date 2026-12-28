import { useMapStyle } from '../data/use-map-style';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';

import { usePublicPageChrome } from '@/features/nudges';
import { useBlockFlow, useReportFlow } from '@/features/safety';
import { useMe } from '@/features/system';
import {
  navigateTo,
  openExploreOnOffice,
  publicPageUrl,
  rememberFeedOrigin,
  replaceWith,
  takeClaimDialogRequest,
  useFeedOriginReporter,
} from '@/lib/navigation';
import { useNow } from '@/lib/now';
import { askForAccount } from '@/lib/pending-action';
import { useAssumedPresence } from '@/lib/session-state';
import { rememberRecipient } from '@/lib/share-handoff';
import { useShareMenu } from '@/lib/share-menu';
import { openShare } from '@/lib/shares-open';
import { usePublicHeroRemoval } from '@/lib/use-public-hero-removal';
import { querySource, useIsOnline, viewStateOf } from '@/lib/view-models/query';
import type { ViewerIssue } from '@/lib/view-models/win.types';
import { useViewerPresence } from '@/lib/viewer';
import { links } from '@/platform/links';

import { helpPressEvent } from '../data/help-offer';
import { personPlaceholderFromPage } from '../data/person-page-data';
import { usePersonPostPages } from '../data/person-posts';
import { useClaimPerson } from '../data/use-claim-person';
import { useHelpOffer } from '../data/use-help-offer';
import { usePerson } from '../data/use-person';
import { usePersonPageAnswer } from '../data/use-person-page-answer';
import { useTogglePersonFollow } from '../data/use-person-follow';
import { useSavePersonLinks } from '../data/use-person-links';
import { usePersonPhoto } from '../data/use-person-photo';
import { useSeatOffice } from '../data/use-seat-office';
import { useUserProfileQuery } from '../data/user-queries';

import {
  buildPerson,
  claimInputCheck,
  claimPendingFor,
  claimStateFor,
  claimedProfileFor,
  helpTargetFor,
  mapOfficeSlug,
  messageHrefFor,
  personFollowEvent,
  personMenu,
  signInHrefFor,
} from './person.build';
import type {
  PersonClaim,
  PersonHelp,
  PersonOwner,
  PersonReadyData,
  PersonViewModel,
} from './person.types';
import { personSubject } from './sign-up-subject';
import { postCells } from './user-profile.build';

/** The claim dialog: 'asked' was pressed before it was known who is here. */
type ClaimStep = 'closed' | 'asked' | 'open';
type ClaimCheck = NonNullable<ReturnType<typeof claimInputCheck>>;

const NO_ISSUES: readonly ViewerIssue[] = [];

/**
 * How long the first drawing of a claimed person waits for the owner's profile, whose bio stands
 * over the rest of the page. A slower answer comes in after it.
 */
const OWNER_WAIT_MS = 800;

/** SCR-c-slug. */
export function usePersonViewModel(slug: string): PersonViewModel {
  // The page's own data and the public footer, asked for on every render and every platform; only
  // their results are gated.
  const answer = usePersonPageAnswer(slug);
  const chrome = usePublicPageChrome(`/c/${slug}`);
  const presence = useViewerPresence();
  // While the session is not known yet the visitor counts as having none.
  const publicPage = links.appPromotionSupported && presence !== 'signedIn' ? chrome : null;
  const placeholder = useMemo(
    () => (answer === null ? null : personPlaceholderFromPage(answer)),
    [answer],
  );
  // The feed item this page was opened from, if any: the share menu, Follow and "I'll help" report to it.
  const feed = useFeedOriginReporter(`/c/${slug}`);
  const feedOrigin = feed.origin;
  const person = usePerson(slug, placeholder);
  const detail = person.data;
  const currentSeat = detail?.seats.find((seat) => seat.current) ?? null;
  const seatSlug = currentSeat?.office.slug ?? null;
  // The seat supplies the party and district independently of page readiness. While it
  // loads, and when it fails, the page is drawn without the party.
  const seatOffice = useSeatOffice(seatSlug);
  // The map stands on the office the header names, which may be another than the seat held.
  const now = useNow();
  const mapSlug = detail === undefined ? null : mapOfficeSlug(detail, now);
  const mapOffice = useSeatOffice(mapSlug);
  const online = useIsOnline();
  const mapStyle = useMapStyle(online && mapOffice.data?.outline != null);
  const me = useMe().me;
  const signedIn = me !== null;
  // The page's data names the person before the API has: the posts are on their way with it.
  const posts = usePersonPostPages(detail?.id ?? answer?.data.id ?? null);
  const postItems = useMemo(() => postCells(posts.posts), [posts.posts]);
  const shareMenu = useShareMenu();
  const report = useReportFlow();
  // A person is not a user until a claim, so nothing here opens it; the overlays still take it.
  const block = useBlockFlow();

  // The owner's bio, link and message setting: E-USR-01 for the owner's handle. The first drawing
  // waits a moment for it; after that it never changes the page's status, and it reads as nothing
  // while it loads or has failed.
  const ownerHandle = detail?.claimedBy?.handle ?? null;
  const ownerQuery = useUserProfileQuery(ownerHandle);
  const ownerProfile =
    ownerHandle === null || ownerQuery.status !== 'success' ? null : (ownerQuery.data ?? null);

  const personHere = detail !== undefined;
  const ownerPending = ownerHandle !== null && online && ownerQuery.status === 'pending';
  const [ownerAwaited, setOwnerAwaited] = useState(false);
  useEffect(() => {
    if (!personHere || ownerAwaited) return undefined;
    const timer = setTimeout(
      () => {
        setOwnerAwaited(true);
      },
      ownerPending ? OWNER_WAIT_MS : 0,
    );
    return () => {
      clearTimeout(timer);
    };
  }, [personHere, ownerPending, ownerAwaited]);

  const isOwner = detail?.viewer.isOwner ?? false;
  const toggleFollow = useTogglePersonFollow(
    detail === undefined
      ? null
      : { id: detail.id, slug: detail.slug, following: detail.viewer.following },
  );
  const claimRequest = useClaimPerson(detail?.id ?? null);
  const helpTarget = detail === undefined ? null : helpTargetFor(detail);
  const askToHelp = useCallback(() => {
    if (detail === undefined || detail.claimedBy === null) return;
    const { id, handle } = detail.claimedBy;
    askForAccount({ kind: 'help', userId: id, handle }, { subject: personSubject(detail, now) });
  }, [detail, now]);
  const offer = useHelpOffer({
    candidateUserId: helpTarget?.candidateUserId ?? null,
    offered: helpTarget?.offered ?? false,
    signedIn,
    onAsk: askToHelp,
  });
  const ownedPerson = detail !== undefined && isOwner ? { id: detail.id, slug: detail.slug } : null;
  const photo = usePersonPhoto(ownedPerson);
  const linksSave = useSavePersonLinks(ownedPerson);

  // The claim dialog: open or closed here, its stage from the answer (D-798).
  const [claimStep, setClaimStep] = useReducer(
    (_step: ClaimStep, next: ClaimStep) => next,
    'closed',
  );
  const [claimCheck, setClaimCheck] = useState<ClaimCheck | null>(null);
  // A request from another screen (an Activity row) opens the dialog on the first ready render.
  const detailId = detail?.id ?? null;
  const answeredSlug = detail?.slug ?? null;
  const claimNone = detail !== undefined && claimStateFor(detail)?.status === 'none';
  const takenFor = useRef<string | null>(null);
  useEffect(() => {
    if (detailId === null || takenFor.current === detailId) return;
    takenFor.current = detailId;
    if (takeClaimDialogRequest(detailId) && claimNone) setClaimStep('open');
  }, [detailId, claimNone]);
  // Until it is known who is here a press waits: it then opens the dialog, or leads to sign-in.
  const nobodyHere = useAssumedPresence() === 'absent';
  const signInHere = useCallback(() => {
    navigateTo(signInHrefFor(`/c/${answeredSlug ?? slug}`));
  }, [answeredSlug, slug]);
  useEffect(() => {
    if (claimStep !== 'asked' || (!signedIn && !nobodyHere)) return;
    setClaimStep(signedIn && claimNone ? 'open' : 'closed');
    if (!signedIn) signInHere();
  }, [claimStep, signedIn, nobodyHere, claimNone, signInHere]);

  const openShareMenu = shareMenu.open;
  const shareSlug = detail?.slug ?? slug;
  const shareName = detail?.name ?? null;
  // "Send in a message" hands this person to the recipient picker; a signed-in viewer only.
  const sendInMessage = signedIn && detail !== undefined ? detail : null;
  const personKey = detail?.id ?? null;
  const share = useCallback(() => {
    if (
      personKey !== null &&
      openShare({
        type: 'person',
        key: personKey,
        path: `/c/${shareSlug}`,
        message: sendInMessage === null ? null : { type: 'person', person: sendInMessage },
        feedOrigin,
      })
    ) {
      return;
    }
    openShareMenu(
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
  }, [feedOrigin, openShareMenu, personKey, sendInMessage, shareSlug, shareName]);

  // A merged person answers with the surviving person, whose page this then is. The route is
  // replaced, so Back never returns to the old slug.
  useEffect(() => {
    if (answeredSlug !== null && answeredSlug !== slug) {
      // The replacing page claims the feed item this one was opened from.
      if (feedOrigin !== null) {
        rememberFeedOrigin(feedOrigin, `/c/${answeredSlug}`);
      }
      replaceWith(`/c/${answeredSlug}`);
    }
  }, [answeredSlug, feedOrigin, slug]);

  // "Message" to the owner: a new pair's thread reads the owner from memory.
  const messageHref = detail === undefined ? null : messageHrefFor(detail, ownerProfile);
  const claimedBy = detail?.claimedBy ?? null;
  const latestOwner = useRef(claimedBy);
  useEffect(() => {
    latestOwner.current = claimedBy;
  });
  useEffect(() => {
    const owner = latestOwner.current;
    if (messageHref !== null && owner !== null) rememberRecipient(owner);
  }, [messageHref]);

  const postsLoaded = posts.source.status === 'success';
  const onRefresh = (): void => {
    void person.refetch();
    if (seatSlug !== null) {
      void seatOffice.refetch();
    }
    if (detail !== undefined) {
      void posts.source.refetch();
    }
    if (ownerHandle !== null) {
      void ownerQuery.refetch();
    }
  };

  const claimState = detail === undefined ? null : claimStateFor(detail);
  const claimSending = claimRequest.sending;
  const resetClaim = claimRequest.reset;
  const claim: PersonClaim | null =
    detail === undefined || claimState === null
      ? null
      : {
          status: claimState.status,
          dialog: claimStep !== 'open' ? 'closed' : claimRequest.sent !== null ? 'sent' : 'form',
          website: detail.website ?? '',
          pending: claimRequest.sent ?? claimPendingFor(detail),
          sending: claimSending,
          errorCode: claimCheck?.code ?? claimRequest.errorCode,
          fieldError: claimCheck?.field ?? claimRequest.errorField,
          onOpen: () => {
            setClaimStep(signedIn ? 'open' : 'asked');
          },
          onClaim: signedIn
            ? (input) => {
                // The checks the server makes, before anything is sent (L-links, D-798).
                const check = claimInputCheck(input);
                setClaimCheck(check);
                if (check === null) claimRequest.claim(input);
              }
            : signInHere,
          onClose: () => {
            if (claimSending) return;
            setClaimStep('closed');
            setClaimCheck(null);
            resetClaim();
          },
        };

  const help: PersonHelp | null =
    helpTarget === null
      ? null
      : {
          offered: offer.offered,
          sending: offer.sending,
          errorCode: offer.errorCode,
          // With no session useHelpOffer asks for an account and sends nothing.
          onToggle: () => {
            // Reported at the press that makes the offer, before it is sent; it stands when the
            // server refuses it.
            const event = helpPressEvent({
              offered: offer.offered,
              sending: offer.sending,
              signedIn,
            });
            if (event !== null) feed.report(event);
            offer.toggle();
          },
        };

  const owner: PersonOwner | null =
    detail === undefined || !isOwner
      ? null
      : {
          photoPending: detail.viewer.photoPending,
          photoUpload: photo.upload,
          linksSaving: linksSave.saving,
          linksError: linksSave.errorCode,
          editHref: '/settings/profile',
          onChoosePhoto: photo.choose,
          onSaveLinks: linksSave.save,
        };

  const onToggleFollow =
    detail === undefined || isOwner
      ? null
      : signedIn
        ? () => {
            // Reported at the press that follows, from the person as it stood at the press.
            const event = personFollowEvent(detail);
            if (event !== null) feed.report(event);
            toggleFollow();
          }
        : () => {
            askForAccount(
              { kind: 'follow_person', personId: detail.id, slug: detail.slug },
              { subject: personSubject(detail, now) },
            );
          };

  // A visitor is not told whether the owner takes messages; that is answered once they have an account.
  const askToMessage =
    signedIn || detail === undefined || claimedBy === null
      ? null
      : () => {
          askForAccount(
            { kind: 'message', userId: claimedBy.id, handle: claimedBy.handle },
            { subject: personSubject(detail, now) },
          );
        };

  const view = viewStateOf<PersonReadyData | null>(
    [querySource(person)],
    () =>
      detail === undefined
        ? null
        : {
            ...buildPerson({
              person: detail,
              ...(mapSlug !== null && !mapOffice.isError
                ? {
                    seatMap: {
                      office: mapOffice.data ?? null,
                      meta: mapStyle.data,
                      open: openExploreOnOffice,
                    },
                  }
                : {}),
              seatPartisan: seatOffice.data?.partisan ?? null,
              seatOffice: seatOffice.data ?? null,
              seatPending:
                seatSlug !== null && seatOffice.data === undefined && !seatOffice.isError,
              openExternal: (url) => {
                void links.openExternal(url);
              },
              onRefresh,
              help,
              viewerIssues: me?.issues ?? NO_ISSUES,
            }),
            onToggleFollow,
            claimedProfile: claimedProfileFor(ownerProfile),
            claim,
            help,
            owner,
            // The posts block never holds the page back: it is drawn once its first page answers.
            posts: postsLoaded
              ? {
                  items: postItems,
                  status: posts.status,
                  onEndReached: posts.onEndReached,
                  onRetryMore: posts.onRetryMore,
                }
              : null,
            onRetryPosts:
              posts.source.status === 'error'
                ? () => {
                    void posts.source.refetch();
                  }
                : null,
            share,
            shareMenu: shareMenu.vm,
            menu: personMenu({ personId: detail.id, signedIn, share, report }),
            report,
            block,
            messageHref,
            onAskToMessage: askToMessage,
            publicPage,
          },
    online,
  );
  let vm: PersonViewModel;
  if (view.status !== 'ready') {
    vm = view;
  } else if (view.data === null || (ownerPending && !ownerAwaited)) {
    vm = { status: 'loading' };
  } else {
    // The page's placeholder is shown while its request runs.
    vm = { ...view, data: view.data, refreshing: view.refreshing || person.isPlaceholderData };
  }
  usePublicHeroRemoval({
    tookPageData: answer !== null,
    chromeShown: publicPage !== null,
    ready: vm.status === 'ready',
  });
  return vm;
}
