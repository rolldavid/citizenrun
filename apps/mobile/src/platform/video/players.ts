// PM-video's players (D-177): one active player and at most one spare preloading the next clip, made
// lazily and never more than two. A surface takes the active player while it is mounted; the player
// library is passed in, so both index files share this pool.

export type PoolSource = { uri: string; cacheKey: string | null };

export type PlayerLike = {
  loop: boolean;
  muted: boolean;
  readonly playing: boolean;
  play(): unknown;
  pause(): void;
  replaceAsync(source: unknown): Promise<void>;
};

// Members are function properties, so a caller may hand one on by itself (the controller does).
export type PlayerPool<P extends PlayerLike> = {
  acquire: (owner: symbol, itemId: string, source: PoolSource) => void;
  release: (owner: symbol) => void;
  /** The active player when owner holds it, else null. */
  playerFor: (owner: symbol) => P | null;
  subscribe: (listener: () => void) => () => void;
  preload: (itemId: string, source: PoolSource) => void;
  cancelPreload: (itemId: string) => void;
  activeId: () => string | null;
  setWantsPlay: (owner: symbol, wants: boolean) => void;
  /** Pauses the active player. */
  background: () => void;
  /** Resumes it when its owner still wants to play. */
  foreground: () => void;
};

type Slot<P> = { player: P; itemId: string | null };

export function createPlayerPool<P extends PlayerLike>(deps: {
  create: () => P;
  toSource: (source: PoolSource) => unknown;
}): PlayerPool<P> {
  let active: Slot<P> | null = null;
  let spare: Slot<P> | null = null;
  let owner: symbol | null = null;
  let wantsPlay = false;
  const listeners = new Set<() => void>();

  function make(): Slot<P> {
    const player = deps.create();
    player.loop = true;
    return { player, itemId: null };
  }

  function load(slot: Slot<P>, itemId: string | null, source: PoolSource | null): void {
    slot.itemId = itemId;
    // A source that fails reaches the surface through the player's error status.
    slot.player.replaceAsync(source === null ? null : deps.toSource(source)).catch(() => undefined);
  }

  function notify(): void {
    for (const listener of [...listeners]) {
      listener();
    }
  }

  return {
    acquire: (next, itemId, source) => {
      if (spare !== null && spare.itemId === itemId) {
        // The preloaded clip is shown by swapping roles.
        const previous = active;
        active = spare;
        spare = previous;
        if (spare !== null) {
          spare.player.pause();
          load(spare, null, null);
        }
      } else {
        active ??= make();
        active.player.pause();
        if (active.itemId !== itemId) {
          load(active, itemId, source);
        }
      }
      owner = next;
      wantsPlay = false;
      notify();
    },
    release: (held) => {
      if (owner !== held || active === null) {
        return;
      }
      // The decoder is released when the cell leaves (D-177).
      active.player.pause();
      load(active, null, null);
      owner = null;
      wantsPlay = false;
      notify();
    },
    playerFor: (held) => (owner === held && active !== null ? active.player : null),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    preload: (itemId, source) => {
      if (owner !== null && active?.itemId === itemId) {
        return;
      }
      spare ??= make();
      if (spare.itemId === itemId) {
        return;
      }
      load(spare, itemId, source);
    },
    cancelPreload: (itemId) => {
      if (spare !== null && spare.itemId === itemId) {
        load(spare, null, null);
      }
    },
    activeId: () => (owner !== null && active !== null ? active.itemId : null),
    setWantsPlay: (held, wants) => {
      if (owner === held) {
        wantsPlay = wants;
      }
    },
    background: () => {
      active?.player.pause();
    },
    foreground: () => {
      if (owner !== null && wantsPlay && active !== null) {
        active.player.play();
      }
    },
  };
}
