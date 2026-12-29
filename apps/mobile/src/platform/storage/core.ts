import { sessionOwner } from '@/lib/session-generation';

import { hasOwner, isOwnedValue, ruleFor } from './keys';
import type { StorageScope } from './keys';
import type { StorageEntries, StorageKey } from './types';

export type StorageCore = {
  /** Loads entries read from one scope. Keeps a key only when ruleFor() finds it, the rule's scope is this
   *  scope, isValid is true and isExpired is false at `now`, and, for what a person wrote, it names its
   *  owner; a key already in memory is not overwritten.
   *  Returns the names it did not keep, so the caller removes them from the device. */
  load(scope: StorageScope, entries: Iterable<readonly [string, unknown]>, now: Date): string[];
  /** Null when absent or expired, and when it is not the property of the person who is here. */
  get<K extends StorageKey>(key: K, now: Date): StorageEntries[K] | null;
  /** False, and nothing is kept, when the value needs an owner and nobody is known to be here. */
  set<K extends StorageKey>(key: K, value: StorageEntries[K]): boolean;
  remove(key: StorageKey): void;
  userDataKeys(): StorageKey[];
  /** The keys whose owner is not the person who is here. */
  othersKeys(): StorageKey[];
  /** One key as the device holds it. */
  stored(key: StorageKey): unknown;
  /** The current entries of one scope, for writing to the device. */
  entries(scope: StorageScope): [StorageKey, unknown][];
};

type Held = { value: unknown; owner: string | null };

/** The memory store both index files wrap. */
export function createStorageCore(): StorageCore {
  const values = new Map<StorageKey, Held>();

  function storedOf({ value, owner }: Held): unknown {
    return owner === null ? value : { owner, value };
  }

  return {
    load: (scope, entries, now) => {
      const dropped: string[] = [];
      for (const [name, stored] of entries) {
        const rule = ruleFor(name);
        const isOwned = rule !== null && hasOwner(rule);
        const owned = isOwned && isOwnedValue(stored) ? stored : null;
        const value = isOwned ? owned?.value : stored;
        if (
          rule === null ||
          rule.scope !== scope ||
          (isOwned && owned === null) ||
          !rule.isValid(value) ||
          rule.isExpired(value, now)
        ) {
          dropped.push(name);
          continue;
        }
        // ruleFor found a row, so the name is a key
        const key = name as StorageKey;
        if (!values.has(key)) {
          values.set(key, { value, owner: owned?.owner ?? null });
        }
      }
      return dropped;
    },
    get: <K extends StorageKey>(key: K, now: Date): StorageEntries[K] | null => {
      const held = values.get(key);
      const rule = ruleFor(key);
      if (held === undefined || rule === null) {
        return null;
      }
      if (hasOwner(rule) && held.owner !== sessionOwner()) {
        return null;
      }
      if (!rule.isValid(held.value) || rule.isExpired(held.value, now)) {
        return null;
      }
      return held.value as StorageEntries[K]; // set() and load() only store values of the key's shape
    },
    set: (key, value) => {
      const rule = ruleFor(key);
      const owner = rule !== null && hasOwner(rule) ? sessionOwner() : null;
      if (rule !== null && hasOwner(rule) && owner === null) {
        return false;
      }
      values.set(key, { value, owner });
      return true;
    },
    remove: (key) => {
      values.delete(key);
    },
    userDataKeys: () => [...values.keys()].filter((key) => ruleFor(key)?.userData === true),
    othersKeys: () => {
      const here = sessionOwner();
      return [...values].flatMap(([key, { owner }]) =>
        owner !== null && owner !== here ? [key] : [],
      );
    },
    stored: (key) => {
      const held = values.get(key);
      return held === undefined ? undefined : storedOf(held);
    },
    entries: (scope) =>
      [...values.entries()].flatMap(([key, held]) =>
        ruleFor(key)?.scope === scope ? [[key, storedOf(held)]] : [],
      ),
  };
}
