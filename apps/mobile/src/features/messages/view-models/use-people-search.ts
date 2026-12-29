import { useEffect, useMemo, useRef, useState } from 'react';
import type { ErrorCode } from '@citizenrun/shared';

import { useMe } from '@/features/system';

import { useConversations } from '../data/use-conversations';
import { useRecipientSearch } from '../data/use-recipient-search';

import {
  PICKER_DEBOUNCE_MS,
  normalizePickerQuery,
  pickerResults,
  pickerStatus,
  recentRecipients,
} from './new-chat.build';
import type { PeopleSearch } from './new-chat.types';

/** Finds people by name or handle, never the viewer. `onFail` hears once of each search that failed. */
export function usePeopleSearch(enabled: boolean, onFail: (code: ErrorCode) => void): PeopleSearch {
  const viewerId = useMe().me?.id ?? null;
  const [text, setText] = useState('');
  const [settled, setSettled] = useState('');
  // The search waits until the typing stops.
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettled(text);
    }, PICKER_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [text]);

  const pages = useConversations('inbox', { enabled }).data?.pages;
  const query = normalizePickerQuery(settled);
  const search = useRecipientSearch(enabled ? query : null);
  const { status, users, errorCode } = search;

  const last = useRef(status);
  useEffect(() => {
    const previous = last.current;
    last.current = status;
    if (status === 'error' && previous !== 'error') onFail(errorCode ?? 'internal');
  }, [status, errorCode, onFail]);

  const recent = useMemo(
    () => (viewerId === null ? [] : recentRecipients(pages, viewerId)),
    [pages, viewerId],
  );
  const results = useMemo(
    () => (viewerId === null ? [] : pickerResults(users, viewerId)),
    [users, viewerId],
  );
  return {
    text,
    recent,
    results,
    status: pickerStatus(query, status, users.length),
    onQueryChange: setText,
  };
}
