import { encodeQr } from '@citizenrun/shared/qr';
import { useCallback, useMemo, useRef, useState } from 'react';

import type { OpenChats, PersonView } from '@/lib/protected-chats';

import { comparedOf, halvesOf } from './from-core';
import type { CodeMatrix, DetailsViewModel } from './sealed.types';

type State = {
  open: boolean;
  step: DetailsViewModel['step'];
  /** A line of the chat led straight to comparing: there is no step back. */
  isDirect: boolean;
  numbers: DetailsViewModel['numbers'];
  /** What the numbers on the screen stand for: "They match" is said of these alone. */
  shown: string | null;
  differs: boolean;
  hasNewNumbers: boolean;
};
const SHEET: State = {
  open: true,
  step: 'details',
  isDirect: false,
  numbers: null,
  shown: null,
  differs: false,
  hasNewNumbers: false,
};

function matrixOf(code: string): CodeMatrix | null {
  try {
    return encodeQr(code);
  } catch {
    return null;
  }
}

/** The person has other keys by now, so the numbers on the screen say nothing any more. */
function isNumbersChanged(error: unknown): boolean {
  return (error as { code?: unknown }).code === 'numbers_changed';
}

/** The details of a private chat of two people, and comparing with the other one. */
export function useChatDetails({
  chats,
  account,
  other,
  isGroup = false,
  person,
  onBlock,
  onReport,
  onFailed,
}: {
  chats: OpenChats['chats'];
  /** The own account; null until it is known. */
  account: string | null;
  other: { id: string; name: string; handle: string } | null;
  /** A group has details of its own, without one other person. */
  isGroup?: boolean;
  person: PersonView | null;
  onBlock: () => void;
  onReport: () => void;
  /** The numbers could not be worked out, or the answer could not be kept. */
  onFailed: (error: unknown) => void;
}): { details: DetailsViewModel | null; onDetails: () => void; onCompare: () => void } {
  const [state, setState] = useState<State | null>(null);
  // Counts the openings: an answer to an earlier one changes nothing.
  const opening = useRef(0);
  const otherId = other?.id ?? null;

  const compare = useCallback(
    (isDirect: boolean, hasNewNumbers = false) => {
      if (otherId === null || account === null) return;
      opening.current += 1;
      const own = opening.current;
      setState({ ...SHEET, step: 'compare', isDirect, hasNewNumbers });
      chats.numbers({ person: otherId }).then(
        ({ digits, code }) => {
          if (opening.current !== own) return;
          const numbers = { ...halvesOf(digits, account, otherId), code: matrixOf(code) };
          setState((now) => (now === null ? now : { ...now, numbers, shown: code }));
        },
        (error: unknown) => {
          if (opening.current !== own) return;
          setState((now) => (now === null ? now : { ...now, open: false }));
          onFailed(error);
        },
      );
    },
    [account, chats, onFailed, otherId],
  );
  const onDetails = useCallback(() => {
    opening.current += 1;
    setState(SHEET);
  }, []);
  const onClose = useCallback(() => {
    opening.current += 1;
    setState((now) => (now === null ? now : { ...now, open: false }));
  }, []);
  const onCompare = useCallback(() => {
    compare(true);
  }, [compare]);
  const onStep = useCallback(() => {
    compare(false);
  }, [compare]);
  const shown = state?.shown ?? null;
  const isDirect = state?.isDirect ?? false;
  const onMatch = useCallback(() => {
    if (otherId === null || shown === null) return;
    const own = opening.current;
    chats.match({ person: otherId, code: shown }).then(
      () => {
        if (opening.current === own) onClose();
      },
      (error: unknown) => {
        if (opening.current !== own) return;
        if (isNumbersChanged(error)) compare(isDirect, true);
        else onFailed(error);
      },
    );
  }, [chats, compare, isDirect, onClose, onFailed, otherId, shown]);
  const onNoMatch = useCallback(() => {
    setState((now) => (now === null ? now : { ...now, differs: true }));
  }, []);

  const details = useMemo<DetailsViewModel | null>(() => {
    if (state === null || (other === null && !isGroup)) return null;
    const leave = (then: () => void) => () => {
      onClose();
      then();
    };
    return {
      open: state.open,
      step: state.step,
      isGroup,
      other: other === null ? null : { name: other.name, handle: other.handle },
      compared: isGroup ? null : comparedOf(person?.compared ?? null),
      numbers: state.numbers,
      differs: state.differs,
      hasNewNumbers: state.hasNewNumbers,
      onScan: null,
      onCompare: onStep,
      onBlock: isGroup ? null : leave(onBlock),
      onReport: leave(onReport),
      onMatch,
      onNoMatch,
      onBack: state.step === 'compare' && !state.isDirect ? onDetails : null,
      onClose,
    };
  }, [
    state,
    other,
    isGroup,
    person,
    onStep,
    onBlock,
    onReport,
    onMatch,
    onNoMatch,
    onDetails,
    onClose,
  ]);
  return { details, onDetails, onCompare };
}
