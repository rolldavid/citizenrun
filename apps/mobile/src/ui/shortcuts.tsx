import type { TFunction } from '@citizenrun/shared';
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { Context, JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

export type KeyEventLike = {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  inTextField: boolean;
  preventDefault: () => void;
};

export type ShortcutProviderProps = {
  /** Supplied by the root layout from the platform layer: one keydown listener on the document on the web, a no-op on phones. */
  subscribeKeyDown: (listener: (event: KeyEventLike) => void) => () => void;
  children: ReactNode;
};

export type Shortcut = { key: string; description: string; handler: () => void };

/** A shortcut as the list dialog shows it. */
export type ActiveShortcut = { key: string; description: string };

/** A live registration, or a key's live default: what the key calls when no registration holds it. */
type Entry = {
  key: string;
  description: string;
  /** Holds the caller's latest handler, so a new function each render does not register again. */
  handler: { current: () => void };
  isDefault: boolean;
  /** The ShortcutLayerContext value where the hook was called. */
  layer: number;
  /** Hands the development error of a second live registration to the caller's render. */
  onDuplicate: (error: Error) => void;
};

type EntryHandle = {
  remove: () => void;
  /** A new description keeps the entry's place in the order. */
  describe: (description: string) => void;
};

type Registry = {
  onKeyDown: (event: KeyEventLike) => void;
  /** Calls what the key would call now. */
  run: (key: string) => void;
  /** Adds a live entry at the end of the order. */
  add: (entry: Entry) => EntryHandle;
  /** Records an overlay open at `layer`; the returned function records it closed. */
  openLayer: (layer: number) => () => void;
  /** Counts one more blocker; the returned function counts it out. */
  block: () => () => void;
  /** Adds a listener for every Escape key event; the returned function removes it. */
  listenEscape: (handler: { current: () => void }) => () => void;
  /** Takes the snapshot of the active shortcuts that the list shows, unless the list is open. */
  showList: () => void;
  closeList: () => void;
  subscribe: (listener: () => void) => () => void;
  getActive: () => readonly ActiveShortcut[];
  getList: () => readonly ActiveShortcut[] | null;
};

const ONE_LETTER = /^[A-Za-z]$/;

/**
 * A registered key that is one ASCII letter matches `event.key` in either case (`'j'` matches `j` and
 * `J`); every other key matches it exactly.
 */
export function matchesKey(registered: string, event: Pick<KeyEventLike, 'key'>): boolean {
  if (ONE_LETTER.test(registered)) return registered.toLowerCase() === event.key.toLowerCase();
  return registered === event.key;
}

/** Two registered keys that one event matches alike. */
function sameKey(a: string, b: string): boolean {
  const normal = (key: string): string => (ONE_LETTER.test(key) ? key.toLowerCase() : key);
  return normal(a) === normal(b);
}

/** The list dialog's order: `?` first, `/` second, then the order the entries became live. */
function rankOf(key: string): number {
  if (key === '?') return 0;
  if (key === '/') return 1;
  return 2;
}

function createRegistry(): Registry {
  // Live registrations and defaults together, in the order they became live. In each layer the first
  // registration of a key holds it; a default holds its key only while no registration does.
  const entries: Entry[] = [];
  // The layer of each open overlay.
  const overlays: number[] = [];
  const listeners = new Set<() => void>();
  let blockers = 0;
  let active: readonly ActiveShortcut[] = [];
  let list: readonly ActiveShortcut[] | null = null;
  // Not registrations: they hear Escape whatever else holds the key, and are never listed.
  const escapeListeners = new Set<{ current: () => void }>();

  const topLayer = (): number => overlays.reduce((top, layer) => Math.max(top, layer), 0);

  /** True when no entry of the same kind, key and layer became live before this one. */
  const isFirst = (entry: Entry): boolean =>
    entries.find(
      (other) =>
        other.isDefault === entry.isDefault &&
        other.layer === entry.layer &&
        sameKey(other.key, entry.key),
    ) === entry;

  const registrationHolds = (key: string, layer: number): boolean =>
    entries.some((other) => !other.isDefault && other.layer === layer && sameKey(other.key, key));

  /** What an event calls in the top layer: its registration, else its default. */
  const holderOf = (event: Pick<KeyEventLike, 'key'>): Entry | undefined => {
    const layer = topLayer();
    const of = (isDefault: boolean): Entry | undefined =>
      entries.find(
        (entry) =>
          entry.isDefault === isDefault && entry.layer === layer && matchesKey(entry.key, event),
      );
    return of(false) ?? of(true);
  };

  const listed = (): readonly ActiveShortcut[] => {
    const layer = topLayer();
    return entries
      .filter(
        (entry) =>
          entry.layer === layer &&
          isFirst(entry) &&
          !(entry.isDefault && registrationHolds(entry.key, layer)),
      )
      .map(({ key, description }) => ({ key, description }))
      .sort((a, b) => rankOf(a.key) - rankOf(b.key));
  };

  const publish = (): void => {
    active = listed();
    for (const listener of [...listeners]) {
      listener();
    }
  };

  /**
   * The development error of two live entries of one key in one layer, checked once the commit that
   * made this one live has settled: a focus move from one screen to the next can arrive in two
   * commits, and a check between them would see both.
   */
  const check = (entry: Entry): void => {
    if (!entries.includes(entry) || isFirst(entry)) return;
    entry.onDuplicate(
      new Error(
        entry.isDefault
          ? `Two default shortcuts registered for "${entry.key}"`
          : `Two shortcuts registered for "${entry.key}"`,
      ),
    );
  };

  return {
    onKeyDown: (event) => {
      if (event.key === 'Escape') {
        for (const listener of [...escapeListeners]) {
          listener.current();
        }
      }
      if (event.inTextField || event.altKey || event.ctrlKey || event.metaKey || blockers > 0) {
        return;
      }
      const holder = holderOf(event);
      if (holder === undefined) return;
      event.preventDefault();
      holder.handler.current();
    },
    run: (key) => {
      holderOf({ key })?.handler.current();
    },
    add: (entry) => {
      entries.push(entry);
      publish();
      // Only an entry that became live after another of its key and layer can be a second one: one
      // that is first now stays ahead of every entry that becomes live later.
      const timer =
        __DEV__ && !isFirst(entry)
          ? setTimeout(() => {
              check(entry);
            }, 0)
          : null;
      return {
        remove: () => {
          if (timer !== null) clearTimeout(timer);
          const index = entries.indexOf(entry);
          if (index === -1) return;
          entries.splice(index, 1);
          publish();
        },
        describe: (description) => {
          if (entry.description === description) return;
          entry.description = description;
          if (entries.includes(entry)) publish();
        },
      };
    },
    openLayer: (layer) => {
      overlays.push(layer);
      publish();
      return () => {
        const index = overlays.indexOf(layer);
        if (index === -1) return;
        overlays.splice(index, 1);
        publish();
      };
    },
    block: () => {
      blockers += 1;
      return () => {
        blockers -= 1;
      };
    },
    listenEscape: (handler) => {
      escapeListeners.add(handler);
      return () => {
        escapeListeners.delete(handler);
      };
    },
    showList: () => {
      // While the list is open a second `?` changes nothing.
      if (list !== null) return;
      list = active;
      publish();
    },
    closeList: () => {
      if (list === null) return;
      list = null;
      publish();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getActive: () => active,
    getList: () => list,
  };
}

const RegistryContext = createContext<Registry | null>(null);

/** Milestone 9. The layer of the tree it wraps: 0 on a screen, one more inside each open overlay. */
export const ShortcutLayerContext: Context<number> = createContext(0);

const NO_SHORTCUTS: readonly ActiveShortcut[] = [];

function subscribeToNothing(): () => void {
  return () => undefined;
}

function runNothing(): void {
  // outside a provider no key does anything
}

function getNoShortcuts(): readonly ActiveShortcut[] {
  return NO_SHORTCUTS;
}

function getNoList(): readonly ActiveShortcut[] | null {
  return null;
}

/**
 * One live entry while the caller is mounted and `enabled` is true, at the layer it is called in.
 * A second live entry of its key in its layer throws from the caller's render in development.
 */
function useEntry(shortcut: Shortcut, enabled: boolean, isDefault: boolean): void {
  const registry = useContext(RegistryContext);
  const layer = useContext(ShortcutLayerContext);
  const { key, description, handler } = shortcut;
  const latest = useRef(handler);
  const latestDescription = useRef(description);
  const handle = useRef<EntryHandle | null>(null);
  const [duplicate, setDuplicate] = useState<Error | null>(null);

  useEffect(() => {
    latest.current = handler;
  }, [handler]);

  useEffect(() => {
    latestDescription.current = description;
    handle.current?.describe(description);
  }, [description]);

  useEffect(() => {
    if (registry === null || !enabled) return undefined;
    const added = registry.add({
      key,
      description: latestDescription.current,
      handler: latest,
      isDefault,
      layer,
      onDuplicate: setDuplicate,
    });
    handle.current = added;
    return () => {
      added.remove();
      if (handle.current === added) handle.current = null;
    };
  }, [registry, key, enabled, isDefault, layer]);

  if (duplicate !== null) throw duplicate;
}

/** The provider's own `?`: takes the snapshot the shortcut list shows. */
function ListShortcut({ registry }: { registry: Registry }): null {
  const { t } = useTranslation('common');
  useShortcut({
    key: '?',
    description: t('ui.shortcuts.list'),
    handler: registry.showList,
  });
  return null;
}

/** The shortcut registry (DS-shortcuts): one key subscription for every shortcut under it. */
export function ShortcutProvider({
  subscribeKeyDown,
  children,
}: ShortcutProviderProps): JSX.Element {
  const [registry] = useState(createRegistry);

  useEffect(() => subscribeKeyDown(registry.onKeyDown), [subscribeKeyDown, registry]);

  return (
    <RegistryContext.Provider value={registry}>
      <ListShortcut registry={registry} />
      {children}
    </RegistryContext.Provider>
  );
}

/**
 * Registers the shortcut while the calling component is mounted and `enabled` is true (the default).
 * The caller passes its screen's focus in `enabled`. A shortcut belongs to the layer it is called in
 * and fires only while that layer is the top layer, outside a text field, with no modifier key down
 * and while no blocker is active.
 *
 * Two live registrations of one key in one layer are an error in development; elsewhere the earlier
 * holds the key, and the later takes it when the earlier stops being live. Outside a
 * ShortcutProvider nothing is registered.
 */
export function useShortcut(shortcut: Shortcut, enabled = true): void {
  useEntry(shortcut, enabled, false);
}

/**
 * A key's default: called only when no enabled useShortcut registration holds the same key in the
 * top layer. It obeys the rules a registration does, and is listed only while it is what the key
 * calls.
 *
 * At most one enabled default per key in a layer: a second is an error in development; elsewhere the
 * earlier is the key's default. Outside a ShortcutProvider nothing is registered.
 */
export function useDefaultShortcut(shortcut: Shortcut, enabled = true): void {
  useEntry(shortcut, enabled, true);
}

/**
 * The shortcuts of the top layer right now, for the list dialog: the provider's `?` first, `/`
 * second, then the order they became live. A default is listed only when no registration holds its
 * key.
 */
export function useActiveShortcuts(): readonly ActiveShortcut[] {
  const registry = useContext(RegistryContext);
  return useSyncExternalStore(
    registry?.subscribe ?? subscribeToNothing,
    registry?.getActive ?? getNoShortcuts,
    registry?.getActive ?? getNoShortcuts,
  );
}

/** The shortcut list: the snapshot taken when `?` was last pressed, or null while the list is closed. */
export function useShortcutList(): {
  entries: readonly ActiveShortcut[] | null;
  close: () => void;
} {
  const registry = useContext(RegistryContext);
  const entries = useSyncExternalStore(
    registry?.subscribe ?? subscribeToNothing,
    registry?.getList ?? getNoList,
    registry?.getList ?? getNoList,
  );
  return {
    entries,
    close: () => {
      registry?.closeList();
    },
  };
}

/**
 * Calls what a key would call right now, for a control that does what the key does: the two never
 * drift apart. It does nothing while nothing holds the key.
 */
export function useRunShortcut(): (key: string) => void {
  const registry = useContext(RegistryContext);
  return registry?.run ?? runNothing;
}

/** Milestone 9. Records the calling overlay as open while `open` is true, and returns its layer: the caller's own layer plus one. */
export function useShortcutLayer(open: boolean): number {
  const registry = useContext(RegistryContext);
  const layer = useContext(ShortcutLayerContext) + 1;

  useEffect(() => {
    if (registry === null || !open) return undefined;
    return registry.openLayer(layer);
  }, [registry, open, layer]);

  return layer;
}

/** An overlay calls this while it is open; single-key shortcuts do not fire while any blocker is active. */
export function useShortcutBlocker(active: boolean): void {
  const registry = useContext(RegistryContext);

  useEffect(() => {
    if (registry === null || !active) return undefined;
    return registry.block();
  }, [registry, active]);
}

/** Calls the handler on every Escape key event while `enabled` is true. Not a registry shortcut. */
export function useEscapeListener(handler: () => void, enabled: boolean): void {
  const registry = useContext(RegistryContext);
  const latest = useRef(handler);

  useEffect(() => {
    latest.current = handler;
  }, [handler]);

  useEffect(() => {
    if (registry === null || !enabled) return undefined;
    return registry.listenEscape(latest);
  }, [registry, enabled]);
}

/**
 * The shortcut list's name for a key: `Enter` and the two arrows by their catalog names, a key of one
 * character as itself in upper case. Any other key throws in development, so none reaches the list
 * unnamed.
 */
export function keyLabel(key: string, t: TFunction): string {
  switch (key) {
    case 'Enter':
      return t('common:ui.keys.enter');
    case 'ArrowLeft':
      return t('common:ui.keys.left');
    case 'ArrowRight':
      return t('common:ui.keys.right');
    default:
      break;
  }
  if (key.length === 1) return key.toUpperCase();
  if (__DEV__) throw new Error(`No label for the key "${key}"`);
  return key;
}
