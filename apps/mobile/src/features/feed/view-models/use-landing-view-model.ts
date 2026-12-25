import type { TFunction } from '@citizenrun/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { usePublicPageChrome } from '@/features/nudges';
import type { PublicPageChrome, QrPopoverState } from '@/features/nudges';
import { useMethodPagesOpen } from '@/lib/method-pages';
import { askForAccount } from '@/lib/pending-action';
import { takePublicPageData } from '@/lib/public-page-data';
import { useAssumedPresence } from '@/lib/session-state';
import { useViewerPresence } from '@/lib/viewer';

import { useLandingHighlights } from '../data/use-landing-highlights';
import { useLandingZip } from '../data/use-landing-zip';

import { candidateSubject, officeSubject } from './landing-subject';
import { buildLanding } from './landing.build';
import type { LandingInput } from './landing.build';
import type { LandingViewModel } from './landing.types';

/**
 * The public page's chrome, kept the same object while what it shows is the same: the chrome hook
 * answers new callbacks on every render, and the sample's cards should not redraw for them.
 */
function useSteadyChrome(chrome: PublicPageChrome): PublicPageChrome {
  const latest = useRef(chrome);
  useEffect(() => {
    latest.current = chrome;
  });
  const onOpenInApp = useCallback((): void => {
    latest.current.onOpenInApp?.();
  }, []);
  const onReady = useCallback((): void => {
    latest.current.onReady();
  }, []);
  const { signUpHref, qr } = chrome;
  const offered = chrome.onOpenInApp !== null;
  const { open, matrix, appStoreUrl, playStoreUrl, onOpenStore, onClose } = qr;
  const steadyQr = useMemo<QrPopoverState>(
    () => ({ open, matrix, appStoreUrl, playStoreUrl, onOpenStore, onClose }),
    [open, matrix, appStoreUrl, playStoreUrl, onOpenStore, onClose],
  );
  return useMemo(
    () => ({ signUpHref, onOpenInApp: offered ? onOpenInApp : null, qr: steadyQr, onReady }),
    [signUpHref, offered, onOpenInApp, steadyQr, onReady],
  );
}

const SUBJECT_NAMESPACES = ['cards', 'common', 'office'] as const;

/** SCR-landing's view-model. `next` is the route's raw query parameter. */
export function useLandingViewModel(next: string | null): LandingViewModel {
  const { t: typed, i18n } = useTranslation(SUBJECT_NAMESPACES);
  // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
  const t = typed as unknown as TFunction;
  const locale = i18n.language;
  // PC6B-33: the landing answer is kept for the page load; read it once per mount.
  const [page] = useState(() => takePublicPageData('landing', {}));
  const publicPage = useSteadyChrome(usePublicPageChrome('/'));
  const { status, highlights } = useLandingHighlights();
  const signedIn = useViewerPresence() === 'signedIn';
  const zip = useLandingZip();
  // Like the page's other reads, not before the session is known.
  const methodLinks = useMethodPagesOpen(useAssumedPresence() !== 'unknown');
  const data = page?.data ?? null;
  const subjectOf = useMemo<LandingInput['subjectOf']>(
    () => ({
      // A press is the moment the prompt opens: the days left are counted then.
      office: (office) => officeSubject(office, t, { locale, now: new Date() }),
      candidate: (item) => candidateSubject(item, t),
    }),
    [t, locale],
  );
  return useMemo(
    () =>
      buildLanding({
        data,
        highlights,
        highlightsPending: status === 'loading',
        next,
        signedIn,
        zip,
        methodLinks,
        publicPage,
        askForAccount,
        subjectOf,
      }),
    [data, highlights, status, next, signedIn, zip, methodLinks, publicPage, subjectOf],
  );
}
