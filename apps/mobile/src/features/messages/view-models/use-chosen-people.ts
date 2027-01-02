import { useCallback, useMemo, useState } from 'react';

import type { UserEntry } from '@/lib/view-models/common.types';

import { INVITED_MAX } from './new-chat.build';
import type { ChosenPeople, PeopleSearch } from './new-chat.types';

/** Who was chosen from a search to be invited. A choice stays while the search goes on. */
export function useChosenPeople(people: PeopleSearch): ChosenPeople & {
  ids: readonly string[];
  setRefused: (userIds: readonly string[]) => void;
  /** The server takes nobody new any more today: so many it is in a day. */
  setDayMost: (most: number) => void;
  /** Nobody is chosen any more. */
  clear: () => void;
} {
  const [entries, setEntries] = useState<readonly UserEntry[]>([]);
  const [refused, setRefused] = useState<readonly string[]>([]);
  const [dayMost, setDayMost] = useState<number | null>(null);
  const { recent, results } = people;
  const onToggle = useCallback(
    (userId: string) => {
      setDayMost(null);
      setRefused((held) => held.filter((id) => id !== userId));
      setEntries((held) => {
        if (held.some(({ user }) => user.id === userId)) {
          return held.filter(({ user }) => user.id !== userId);
        }
        const found = [...results, ...recent].find(({ user }) => user.id === userId);
        return found === undefined || held.length >= INVITED_MAX ? held : [...held, found];
      });
    },
    [recent, results],
  );
  const onDropRefused = useCallback(() => {
    setEntries((held) => held.filter(({ user }) => !refused.includes(user.id)));
    setRefused([]);
  }, [refused]);
  const clear = useCallback(() => {
    setDayMost(null);
    setEntries([]);
    setRefused([]);
  }, []);
  const ids = useMemo(() => entries.map(({ user }) => user.id), [entries]);
  return {
    entries,
    refused,
    isFull: entries.length >= INVITED_MAX,
    ...(dayMost === null ? {} : { dayMost }),
    onToggle,
    onDropRefused,
    ids,
    setRefused,
    setDayMost,
    clear,
  };
}
