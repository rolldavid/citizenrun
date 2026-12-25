import type { ReportReason } from '@citizenrun/shared';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';

/** What a person fills in that a screen draws in another place in a wide window. */
type KeptValues = {
  comment: string;
  repost: string;
  zip: string;
  /** A report not sent yet, and the name of what it is about. */
  report: { target: string | null; reason: ReportReason | null; detail: string };
};
type KeptField = keyof KeptValues;

export type KeptTexts = {
  valueOf: <K extends KeptField>(field: K) => KeptValues[K] | undefined;
  keep: <K extends KeptField>(field: K, value: KeptValues[K]) => void;
  /** Whether the field has the focus, or had it as it went. */
  hadFocus: (field: KeptField) => boolean;
  noteFocus: (field: KeptField, focused: boolean) => void;
  drop: (field: KeptField) => void;
};

export function newKeptTexts(): KeptTexts {
  const values: Partial<KeptValues> = {};
  let inside: KeptField | null = null;
  return {
    valueOf: (field) => values[field],
    keep: (field, value) => {
      values[field] = value;
    },
    hadFocus: (field) => inside === field,
    noteFocus: (field, focused) => {
      if (focused) inside = field;
      else if (inside === field) inside = null;
    },
    drop: (field) => {
      Reflect.deleteProperty(values, field);
      if (inside === field) inside = null;
    },
  };
}

/**
 * What is filled in on a screen that draws a field in one place or another by the width of the
 * window, held above both: the next field starts with what the last one held, and with its focus.
 * It lives as long as the screen. Null round a field that has one place.
 */
export const KeptTextsContext = createContext<KeptTexts | null>(null);

/** The state of the component that draws one field; it starts with what was kept, or `empty`. */
export function useKept<K extends KeptField>(
  field: K,
  empty: () => KeptValues[K],
): [value: KeptValues[K], setValue: Dispatch<SetStateAction<KeptValues[K]>>] {
  const kept = useContext(KeptTextsContext);
  const [value, setValue] = useState(() => kept?.valueOf(field) ?? empty());
  useEffect(() => {
    kept?.keep(field, value);
  }, [kept, field, value]);
  return [value, setValue];
}

export type KeptFocus = {
  /** True while the field has the focus, and for the next one when it went with the focus in it. */
  hadFocus: () => boolean;
  onFocusChange: (focused: boolean) => void;
};

/** The focus of one field. */
export function useKeptFocus(field: KeptField): KeptFocus {
  const kept = useContext(KeptTextsContext);
  const hadFocus = useCallback(() => kept?.hadFocus(field) === true, [kept, field]);
  const onFocusChange = useCallback(
    (focused: boolean): void => {
      kept?.noteFocus(field, focused);
    },
    [kept, field],
  );
  return { hadFocus, onFocusChange };
}

/** Drops what is kept of a field, for what stands in its place once it was used. */
export function useDropKept(field: KeptField): void {
  const kept = useContext(KeptTextsContext);
  useEffect(() => {
    kept?.drop(field);
  }, [kept, field]);
}
