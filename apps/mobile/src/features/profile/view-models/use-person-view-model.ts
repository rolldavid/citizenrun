import { useCallback, useEffect, useReducer, useRef, useState } from 'react';

import { usePublicPageChrome } from '@/features/nudges';
import { useMe } from '@/features/system';
import {
  navigateTo,
  openExploreOnOffice,
  publicPageUrl,
  replaceWith,
  takeClaimDialogRequest,
} from '@/lib/navigation';
import { useEarlyToggle, useIsHere } from '@/lib/early-toggle';
import { useNow } from '@/lib/now';
import { askForAccount } from '@/lib/pending-action';
import { useAssumedPresence } from '@/lib/session-state';
import { rememberRecipient } from '@/lib/share-handoff';
import { useShareMenu } from '@/lib/share-menu';
import { openShare, sharesOpen } from '@/lib/shares-open';
import { usePublicHeroRemoval } from '@/lib/use-public-hero-removal';
import { seatFactsOf } from '@/lib/view-models/depth';
import { querySource, useIsOnline, viewStateOf } from '@/lib/view-models/query';
import type { ViewerIssue } from '@/lib/view-models/win.types';
import { useViewerPresence } from '@/lib/viewer';
import { links } from '@/platform/links';

import { usePersonPage } from '../components/person-page-loader';
import { PERSON_TEST_IDS } from '../components/person-test-ids';
import { useMapStyle } from '../data/use-map-style';
import { useClaimPerson } from '../data/use-claim-person';
import { useHelpOffer } from '../data/use-help-offer';
import { useTogglePersonFollow } from '../data/use-person-follow';
import { useSavePersonLinks } from '../data/use-person-links';
import { usePersonPhoto } from '../data/use-person-photo';
import { useSeatOffice } from '../data/use-seat-office';
import { useUserProfileQuery } from '../data/use-user-profile';

import {
  buildPerson,
  claimInputCheck,
  claimPendingFor,
  claimStateFor,
  claimedProfileFor,
  helpTargetFor,
  mapOfficeSlug,
  messageHrefFor,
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
import type { PersonFirst } from './use-person-first';

/** The claim dialog: 'asked' was pressed before it was known who is here. */
type ClaimStep = 'closed' | 'asked' | 'open';
type ClaimCheck = NonNullable<ReturnType<typeof claimInputCheck>>;

const NO_ISSUES: readonly ViewerIssue[] = [];

/**
 * How long the first drawing of a claimed person waits for the owner's profile, whose bio stands
 * over the rest of the page. A slower answer comes in after it.
 */
const OWNER_WAIT_MS = 800;

/** SCR-c-slug, from what the screen asked for first. */
export function usePersonViewModel(slug: string, { answer, person }: PersonFirst): PersonViewModel {
  // The public footer is asked for on every render and every platform; only its result is gated.
  const chrome = usePublicPageChrome(`/c/${slug}`);
  const presence = useViewerPresence();
  // While the session is not known yet the visitor counts as having none.
  const publicPage = links.appPromotionSupported && presence !== 'signedIn' ? chrome : null;
  const detail = person.data;
  const currentSeat = detail?.seats.find((seat) => seat.current) ?? null;
  const seatSlug = currentSeat?.office.slug ?? null;
  // The seat supplies the party and district independently of page readiness. While it
  // loads, and when it fails, the page is drawn without the party.
  const seatOffice = useSeatOffice(seatSlug);
  // The page itself says what its top needs of that office, so nothing at the top waits for it.
  const pageSeat = seatSlug !== null && answer?.seat?.slug === seatSlug ? answer.seat : null;
  const now = useNow();
  const seatFacts =
    seatOffice.data === undefined || detail === undefined
      ? pageSeat
      : seatFactsOf(seatOffice.data, detail.id, now);
  // The map stands on the office the header names, which may be another than the seat held.
  const mapSlug = detail === undefined ? null : mapOfficeSlug(detail, now);
  const mapOffice = useSeatOffice(mapSlug);
  const online = useIsOnline();
  const mapStyle = useMapStyle(online && mapOffice.data?.outline != null);
  const me = useMe().me;
  const signedIn = me !== null;
  const shareMenu = useShareMenu();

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
    const openMenu = (): void => {
      openShareMenu(
        {
          kind: 'link',
          url: publicPageUrl(`/c/${shareSlug}`),
          title: shareName ?? shareSlug,
        },
        {
          extras: {
            sendInMessage:
              sendInMessage === null ? null : { type: 'person', person: sendInMessage },
          },
        },
      );
    };
    if (personKey === null) {
      openMenu();
      return;
    }
    // A visitor sends no messages. A press that waits to know who is here opens the window only for
    // somebody with an account.
    const toSend = sharesOpen() ? sendInMessage : (detail ?? null);
    openShare(
      {
        type: 'person',
        key: personKey,
        path: `/c/${shareSlug}`,
        message: toSend === null ? null : { type: 'person', person: toSend },
      },
      openMenu,
    );
  }, [openShareMenu, personKey, detail, sendInMessage, shareSlug, shareName]);

  // A merged person answers with the surviving person, whose page this then is. The route is
  // replaced, so Back never returns to the old slug.
  useEffect(() => {
    if (answeredSlug !== null && answeredSlug !== slug) {
      replaceWith(`/c/${answeredSlug}`);
    }
  }, [answeredSlug, slug]);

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

  const onRefresh = (): void => {
    void person.refetch();
    if (seatSlug !== null) {
      void seatOffice.refetch();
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
          onToggle: offer.toggle,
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

  const askToFollow = (): void => {
    if (detail === undefined) return;
    askForAccount(
      { kind: 'follow_person', personId: detail.id, slug: detail.slug },
      { subject: personSubject(detail, now) },
    );
  };
  // Until it is known who is here a press on Follow waits, and shows as done.
  const earlyFollow = useEarlyToggle(detailId, useIsHere(signedIn), {
    send: (asked) => {
      if (asked !== detail?.viewer.following) toggleFollow();
    },
    ask: askToFollow,
  });
  const following = earlyFollow.shown ?? detail?.viewer.following ?? false;
  const onToggleFollow =
    detail === undefined || isOwner
      ? null
      : () => {
          if (earlyFollow.take(!following)) return;
          if (signedIn) toggleFollow();
          else askToFollow();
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
              person: { ...detail, viewer: { ...detail.viewer, following } },
              ...(mapSlug !== null && !mapOffice.isError
                ? {
                    seatMap: {
                      office: mapOffice.data ?? null,
                      name: answer?.place?.slug === mapSlug ? answer.place.name : null,
                      meta: mapStyle.data,
                      open: openExploreOnOffice,
                    },
                  }
                : {}),
              seatPartisan: seatFacts?.partisan ?? null,
              seatOffice: seatFacts,
              seatPending: seatSlug !== null && seatFacts === null && !seatOffice.isError,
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
            share,
            shareMenu: shareMenu.vm,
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
  // The server's view stands until what draws the page is here: loading blocks never replace it.
  const page = usePersonPage();
  usePublicHeroRemoval({
    tookPageData: answer !== null,
    chromeShown: publicPage !== null,
    ...(page.parts === null ? {} : { list: PERSON_TEST_IDS.screen }),
    ready: vm.status === 'ready' && (page.parts !== null || page.failed),
  });
  return vm;
}
