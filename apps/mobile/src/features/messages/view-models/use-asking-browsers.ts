import { useListStoresAside, useOpenStore } from '@citizenrun/shared/api';
import { useCallback, useMemo, useState } from 'react';

import type { AskingBrowser } from '@/features/sealed';
import { noteRefused, placesNoteOf, usePlacesWrites } from '@/lib/chats-places-note';
import { failureCode, readApiFailure } from '@/lib/view-models/query';

import { deviceNameOf } from '../data/device-name';

/** While the list of chats is there. The browser that asks may stand beside the phone. */
const ASK_EVERY_MS = 60_000;

const refusedBy = (person: string | null, _turn: number): readonly string[] =>
  person === null ? [] : (placesNoteOf(person).refused ?? []);

/**
 * The browser that asks for the chats it keeps closed, the one that asked last first. Only a device of the
 * person's list hears of it, so `isHere`: the chats are open in this place.
 */
export function useAskingBrowsers(person: string | null, isHere: boolean): AskingBrowser | null {
  const { data, refetch } = useListStoresAside({
    query: { enabled: isHere, refetchInterval: ASK_EVERY_MS, staleTime: 0 },
  });
  const { mutate, isPending } = useOpenStore();
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const writes = usePlacesWrites();
  const refused = useMemo(() => refusedBy(person, writes), [person, writes]);
  const stores = isHere ? data?.stores : undefined;
  const asking =
    stores?.find(({ isMine, session }) => !isMine && !refused.includes(session)) ?? null;
  const asksToo =
    asking !== null &&
    stores?.some(({ store, session }) => store === asking.store && session !== asking.session) ===
      true;
  const onGo = useCallback(() => {
    if (asking === null) return;
    const { store, session } = asking;
    setFailedFor(null);
    mutate(
      { id: store, data: { session } },
      {
        onError: (error) => {
          // It is logged out again, or another device has answered.
          if (failureCode(readApiFailure(error)) !== 'not_found') setFailedFor(session);
        },
        onSettled: () => void refetch(),
      },
    );
  }, [asking, mutate, refetch]);
  const onClose = useCallback(() => {
    if (person !== null && asking !== null) noteRefused(person, asking.session);
  }, [asking, person]);
  return useMemo(
    () =>
      asking === null
        ? null
        : {
            place: {
              kind: 'browser',
              name:
                asking.browser === null
                  ? null
                  : deviceNameOf({
                      browser: asking.browser.name,
                      system: asking.browser.system,
                    }),
            },
            signedInAt: asking.signedInAt,
            asksToo,
            isBusy: isPending,
            isFailed: failedFor === asking.session,
            onGo,
            onClose,
          },
    [asking, asksToo, failedFor, isPending, onClose, onGo],
  );
}
