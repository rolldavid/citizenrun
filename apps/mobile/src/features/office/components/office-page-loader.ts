import type { CardContext } from '@citizenrun/cards';
import { loadOfficePageWords } from '@citizenrun/shared';
import type { OfficeDetail, TFunction } from '@citizenrun/shared';
import { useCallback, useEffect, useState } from 'react';

import type { SignUpSubject } from '@/lib/view-models/sign-up.types';

import type * as OfficePageModule from './office-page';

/** What the screen draws a loaded office with: the hero, its blocks, its sheets and its actions. */
export type OfficePageParts = typeof OfficePageModule;

/** The parts when they have loaded, whether the last try failed, and a way to try again. */
export type OfficePageLoad = {
  parts: OfficePageParts | null;
  failed: boolean;
  retry: () => void;
};

/** The parts, once loaded; null before. */
let loaded: OfficePageParts | null = null;
let loading: Promise<OfficePageParts> | null = null;

/**
 * Loads what draws a loaded office and the words its parts say, once. The screen asks for it as it
 * mounts, beside the office's own request, so the office's route carries its frame and its loading
 * blocks on its first load and none of the page's parts (D-1058). A try that fails is forgotten, so the next one asks again.
 */
export function loadOfficePage(): Promise<OfficePageParts> {
  loading ??= Promise.all([import('./office-page'), loadOfficePageWords()])
    .then(([parts]) => {
      loaded = parts;
      return parts;
    })
    .catch((error: unknown) => {
      loading = null;
      throw error;
    });
  return loading;
}

/**
 * The office as the sign-up prompt shows it. Its place and its drawing come from the page's parts,
 * which have loaded before anyone can press an action; without them it is named by its title.
 */
export function officeSignUpSubject(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
): SignUpSubject {
  return (
    loaded?.presentSignUpSubject(office, t, ctx) ?? {
      kind: 'office',
      title: office.title,
      detail: null,
      illustration: null,
    }
  );
}

/**
 * The parts once they have loaded, else null; the caller draws again when they arrive or when the
 * try fails. `retry` asks for them again after a failure.
 */
export function useOfficePage(): OfficePageLoad {
  // The parts are held in state, not read from the module on each render: what this returns is
  // built again only when a state it is made of changes.
  const [parts, setParts] = useState(loaded);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (parts !== null) return undefined;
    let live = true;
    void loadOfficePage().then(
      (arrived) => {
        if (live) setParts(arrived);
      },
      () => {
        if (live) setFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, [attempt, parts]);
  const retry = useCallback(() => {
    setFailed(false);
    setAttempt((count) => count + 1);
  }, []);
  return { parts, failed: parts === null && failed, retry };
}
