// The state of the shared transitions (MO-card-to-page, MO-grid-to-post) as a pure reducer behind a
// small external store. The reducer starts no timer, measures nothing and navigates nowhere: it
// answers with the effects to run, and the provider runs them. Components subscribe to the one
// slice they draw, so a long list does not draw again when one of its sources is hidden.
import type { ReactElement } from 'react';

import { chooseHeroMode, intersectsWindow, zoneHeight } from './geometry';
import type { Frame, HeroKind, HeroMode } from './types';

export type HeroRecordPhase =
  'measuring' | 'waiting' | 'flying' | 'holding' | 'landed' | 'returning';

export type HeroRecord = {
  id: number;
  kind: HeroKind;
  mode: HeroMode;
  href: string;
  heroKey: string;
  /** The provider's pathname when the source was pressed. */
  fromPathname: string;
  sourceId: string;
  content: ReactElement;
  sourceFrame: Frame | null;
  phase: HeroRecordPhase;
  /** False when the way forward ended without a flight onto a visible target. */
  reversible: boolean;
};

export type HeroOverlay = {
  recordId: number;
  direction: 'forward' | 'reverse';
  /** Where the content is laid out: the source's whole box. */
  box: Frame;
  /** The height of the part that flies; the box's height until the target is known. */
  zoneHeight: number;
  /** The frame the zone lands on (forward) or starts from (reverse). */
  to: Frame | null;
  phase: 'waiting' | 'flying' | 'leaving';
};

export type HeroState = {
  /** Oldest first; one per transitioned page still open. */
  records: readonly HeroRecord[];
  /** At most one. */
  overlay: HeroOverlay | null;
  /** By heroKey. */
  targets: Readonly<Record<string, { kind: HeroKind; frame: Frame | null; ready: boolean }>>;
  /** By sourceId, in the order of registration. */
  sources: Readonly<Record<string, { heroKey: string; frame: Frame | null; hidden: boolean }>>;
  /** The heroKeys whose target is drawn at opacity 0. */
  hiddenTargets: readonly string[];
  nextId: number;
};

export type WindowSize = { width: number; height: number };

export type HeroEvent =
  | {
      type: 'open';
      sourceId: string;
      kind: HeroKind;
      href: string;
      heroKey: string;
      content: ReactElement;
      pathname: string;
      reducedMotion: boolean;
      floor: boolean;
      viewTransitionsSupported: boolean;
    }
  | { type: 'sourceMeasured'; recordId: number; frame: Frame | null; window: WindowSize }
  | { type: 'pushed'; recordId: number }
  | {
      type: 'targetRegistered';
      heroKey: string;
      kind: HeroKind;
      frame: Frame | null;
      ready: boolean;
      window: WindowSize;
    }
  | { type: 'targetReady'; heroKey: string }
  | { type: 'targetGone'; heroKey: string }
  | { type: 'pageMounted'; heroKey: string }
  | { type: 'pathname'; pathname: string }
  | { type: 'waitExpired'; recordId: number }
  | { type: 'stalled'; recordId: number }
  | { type: 'landed'; recordId: number; finished: boolean }
  | { type: 'landNow' }
  | { type: 'overlayGone'; recordId: number }
  | { type: 'back'; recordId: number; reducedMotion: boolean; window: WindowSize }
  | { type: 'sourceRemeasured'; recordId: number; frame: Frame | null; window: WindowSize }
  | { type: 'sourceRegistered'; sourceId: string; heroKey: string }
  | { type: 'sourceGone'; sourceId: string }
  | {
      type: 'viewTransitionDone';
      recordId: number;
      direction: 'forward' | 'reverse';
      nodeReturned: boolean;
    };

export type HeroEffect =
  | { kind: 'measureSource'; recordId: number }
  | { kind: 'push'; href: string }
  | { kind: 'release'; href: string }
  | { kind: 'startWait'; recordId: number }
  | { kind: 'fly'; recordId: number; direction: 'forward' | 'reverse' }
  | { kind: 'landNow' }
  | { kind: 'fadeOverlay' }
  | { kind: 'pageFade'; heroKey: string; to: 0 | 1; duration: 'fade' | HeroKind }
  | { kind: 'pageShow'; heroKey: string }
  | { kind: 'callBack'; recordId: number }
  | { kind: 'viewTransition'; recordId: number; direction: 'forward' | 'reverse' }
  | { kind: 'measureTarget'; heroKey: string };

export type HeroStore = {
  getState(): HeroState;
  subscribe(listener: () => void): () => void;
  dispatch(event: HeroEvent): readonly HeroEffect[];
};

type Reduced = { state: HeroState; effects: readonly HeroEffect[] };

const NO_EFFECTS: readonly HeroEffect[] = [];

const INITIAL_STATE: HeroState = {
  records: [],
  overlay: null,
  targets: {},
  sources: {},
  hiddenTargets: [],
  nextId: 1,
};

function recordOf(state: HeroState, id: number): HeroRecord | undefined {
  return state.records.find((record) => record.id === id);
}

/** The newest record of a path that `accepts` it. */
function newestOf(
  state: HeroState,
  heroKey: string,
  accepts: (record: HeroRecord) => boolean,
): HeroRecord | undefined {
  for (let index = state.records.length - 1; index >= 0; index -= 1) {
    const record = state.records[index];
    if (record !== undefined && record.heroKey === heroKey && accepts(record)) return record;
  }
  return undefined;
}

function patchRecord(state: HeroState, id: number, patch: Partial<HeroRecord>): HeroState {
  return {
    ...state,
    records: state.records.map((record) => (record.id === id ? { ...record, ...patch } : record)),
  };
}

function without(keys: readonly string[], key: string): readonly string[] {
  return keys.includes(key) ? keys.filter((other) => other !== key) : keys;
}

function withKey(keys: readonly string[], key: string): readonly string[] {
  return keys.includes(key) ? keys : [...keys, key];
}

function patchSource(
  state: HeroState,
  sourceId: string,
  patch: Partial<HeroState['sources'][string]>,
): HeroState {
  const entry = state.sources[sourceId];
  if (entry === undefined) return state;
  return { ...state, sources: { ...state.sources, [sourceId]: { ...entry, ...patch } } };
}

function withoutEntry<Entry>(
  entries: Readonly<Record<string, Entry>>,
  key: string,
): Record<string, Entry> {
  const rest: Record<string, Entry> = {};
  for (const [other, entry] of Object.entries(entries)) {
    if (other !== key) rest[other] = entry;
  }
  return rest;
}

/** A dropped record takes its hidden target and its hidden source with it: both are shown again. */
function dropRecord(state: HeroState, record: HeroRecord): HeroState {
  const shown =
    state.sources[record.sourceId]?.hidden === true
      ? patchSource(state, record.sourceId, { hidden: false })
      : state;
  return {
    ...shown,
    records: shown.records.filter((other) => other.id !== record.id),
    hiddenTargets: without(shown.hiddenTargets, record.heroKey),
  };
}

/** The overlay leaves: it fades out where it is, and is removed when the fade reports. */
function fadeOverlay(state: HeroState, effects: HeroEffect[]): HeroState {
  const { overlay } = state;
  if (overlay === null || overlay.phase === 'leaving') return state;
  effects.push({ kind: 'fadeOverlay' });
  return { ...state, overlay: { ...overlay, phase: 'leaving' } };
}

/** The way forward ends without its page: nothing flies, the page is shown at once. */
function abort(state: HeroState, record: HeroRecord, effects: HeroEffect[]): HeroState {
  const faded = state.overlay?.recordId === record.id ? fadeOverlay(state, effects) : state;
  effects.push(
    { kind: 'pageShow', heroKey: record.heroKey },
    { kind: 'release', href: record.href },
  );
  return dropRecord(faded, record);
}

/** The crossfade: the page is pushed at once and fades in when it has mounted. */
function startCrossfade(state: HeroState, record: HeroRecord, effects: HeroEffect[]): HeroState {
  effects.push({ kind: 'push', href: record.href });
  return patchRecord(state, record.id, { mode: 'crossfade', phase: 'waiting', reversible: false });
}

/**
 * A forward flight has ended. With its target ready, the real target is drawn in this frame and the
 * overlay fades out above it; until then the overlay holds where it landed.
 */
function land(state: HeroState, record: HeroRecord, effects: HeroEffect[]): HeroState {
  if (state.targets[record.heroKey]?.ready !== true) {
    return record.phase === 'holding' ? state : patchRecord(state, record.id, { phase: 'holding' });
  }
  return showTarget(state, record, effects);
}

/** The real target is drawn in this frame, and the record's own overlay fades out above it. */
function showTarget(state: HeroState, record: HeroRecord, effects: HeroEffect[]): HeroState {
  const shown = { ...state, hiddenTargets: without(state.hiddenTargets, record.heroKey) };
  const faded = shown.overlay?.recordId === record.id ? fadeOverlay(shown, effects) : shown;
  return patchRecord(faded, record.id, { phase: 'landed', reversible: true });
}

/**
 * Another record is about to take the one overlay. A record whose overlay was holding on its
 * target has nothing left above that target, so the target is shown as it is.
 */
function displaceOverlay(state: HeroState, byRecordId: number): HeroState {
  const { overlay } = state;
  if (overlay === null || overlay.recordId === byRecordId) return state;
  const held = recordOf(state, overlay.recordId);
  if (held === undefined || held.phase !== 'holding') return state;
  return patchRecord(
    { ...state, hiddenTargets: without(state.hiddenTargets, held.heroKey) },
    held.id,
    { phase: 'landed', reversible: true },
  );
}

/** A reverse flight has ended: the source is shown and the overlay fades out above it. */
function landReverse(state: HeroState, record: HeroRecord, effects: HeroEffect[]): HeroState {
  return dropRecord(fadeOverlay(state, effects), record);
}

/** The flight under way ends at once, where it was going. */
function landNow(state: HeroState, effects: HeroEffect[]): HeroState {
  const { overlay } = state;
  if (overlay === null || overlay.phase !== 'flying') return state;
  const record = recordOf(state, overlay.recordId);
  if (record === undefined) return state;
  if (overlay.direction === 'forward') {
    if (record.phase !== 'flying') return state;
    effects.push({ kind: 'landNow' });
    return land(state, record, effects);
  }
  if (record.phase !== 'returning') return state;
  effects.push({ kind: 'landNow' });
  return landReverse(state, record, effects);
}

/** The page fades out and the caller's own back runs when the fade ends. */
function fadeBack(state: HeroState, record: HeroRecord, effects: HeroEffect[]): HeroState {
  effects.push(
    { kind: 'pageFade', heroKey: record.heroKey, to: 0, duration: 'fade' },
    { kind: 'callBack', recordId: record.id },
  );
  return dropRecord(state, record);
}

/** True when the overlay is the reverse overlay of this record. */
function isReverseOverlayOf(
  overlay: HeroOverlay | null,
  record: HeroRecord,
): overlay is HeroOverlay {
  return overlay !== null && overlay.recordId === record.id && overlay.direction === 'reverse';
}

/**
 * The source a way back lands on: the record's own while it is still registered under the path,
 * else the source of the path registered last (a list gives a recycled cell another item), with
 * the frame it was last seen at.
 */
export function sourceToReturnTo(
  state: HeroState,
  record: HeroRecord,
): { sourceId: string; lastFrame: Frame | null } | null {
  if (state.sources[record.sourceId]?.heroKey === record.heroKey) {
    return { sourceId: record.sourceId, lastFrame: record.sourceFrame };
  }
  let found: { sourceId: string; lastFrame: Frame | null } | null = null;
  for (const [sourceId, entry] of Object.entries(state.sources)) {
    if (entry.heroKey === record.heroKey) found = { sourceId, lastFrame: entry.frame };
  }
  return found;
}

function reduceOpen(state: HeroState, event: HeroEvent & { type: 'open' }): Reduced {
  // The second tap of a double tap starts nothing.
  if (state.records.some((record) => record.phase === 'measuring' || record.phase === 'waiting')) {
    return { state, effects: NO_EFFECTS };
  }
  const effects: HeroEffect[] = [];
  const landed = landNow(state, effects);
  const record: HeroRecord = {
    id: landed.nextId,
    kind: event.kind,
    mode: chooseHeroMode(event),
    href: event.href,
    heroKey: event.heroKey,
    fromPathname: event.pathname,
    sourceId: event.sourceId,
    content: event.content,
    sourceFrame: null,
    phase: 'measuring',
    reversible: true,
  };
  const opened: HeroState = {
    ...landed,
    records: [...landed.records, record],
    nextId: landed.nextId + 1,
  };
  switch (record.mode) {
    case 'overlay':
      effects.push({ kind: 'measureSource', recordId: record.id });
      return { state: opened, effects };
    case 'crossfade':
      return { state: startCrossfade(opened, record, effects), effects };
    case 'viewTransition':
      effects.push({ kind: 'viewTransition', recordId: record.id, direction: 'forward' });
      return { state: patchRecord(opened, record.id, { phase: 'waiting' }), effects };
  }
}

function reduceSourceMeasured(
  state: HeroState,
  event: HeroEvent & { type: 'sourceMeasured' },
): Reduced {
  const record = recordOf(state, event.recordId);
  if (
    record === undefined ||
    record.phase !== 'measuring' ||
    record.mode !== 'overlay' ||
    state.overlay?.recordId === record.id
  ) {
    return { state, effects: NO_EFFECTS };
  }
  const { frame } = event;
  const measured = patchSource(
    patchRecord(state, record.id, { sourceFrame: frame }),
    record.sourceId,
    { frame },
  );
  if (frame === null || !intersectsWindow(frame, event.window)) {
    const effects: HeroEffect[] = [];
    return { state: startCrossfade(measured, record, effects), effects };
  }
  return {
    state: {
      ...displaceOverlay(measured, record.id),
      overlay: {
        recordId: record.id,
        direction: 'forward',
        box: frame,
        zoneHeight: frame.height,
        to: null,
        phase: 'waiting',
      },
    },
    effects: NO_EFFECTS,
  };
}

function reducePushed(state: HeroState, event: HeroEvent & { type: 'pushed' }): Reduced {
  const record = recordOf(state, event.recordId);
  if (
    record === undefined ||
    record.phase !== 'measuring' ||
    record.mode !== 'overlay' ||
    state.overlay?.recordId !== record.id
  ) {
    return { state, effects: NO_EFFECTS };
  }
  return {
    state: patchRecord(state, record.id, { phase: 'waiting' }),
    effects: [{ kind: 'push', href: record.href }],
  };
}

function sameFrame(a: Frame, b: Frame): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

/**
 * MO-grid-to-post: the post's box may still be moving when it first says where it stands, as the
 * dialog that holds it grows while it comes in. A frame it says while its photo flies to it, or
 * holds on it, is where the photo lands: the same flight ends there. A cell's photo flies whole,
 * so only the landing changes; a card's flying part was cut to the frame its flight began for, and
 * keeps it.
 */
function followTarget(
  state: HeroState,
  heroKey: string,
  frame: Frame | null,
  window: WindowSize,
): HeroState {
  const { overlay } = state;
  if (
    overlay === null ||
    overlay.direction !== 'forward' ||
    overlay.phase !== 'flying' ||
    overlay.to === null ||
    frame === null ||
    sameFrame(overlay.to, frame) ||
    !intersectsWindow(frame, window)
  ) {
    return state;
  }
  const record = recordOf(state, overlay.recordId);
  if (
    record === undefined ||
    record.heroKey !== heroKey ||
    record.kind !== 'gridToPost' ||
    (record.phase !== 'flying' && record.phase !== 'holding')
  ) {
    return state;
  }
  return { ...state, overlay: { ...overlay, to: frame } };
}

function reduceTargetRegistered(
  before: HeroState,
  event: HeroEvent & { type: 'targetRegistered' },
): Reduced {
  const { heroKey, frame } = event;
  const state: HeroState = followTarget(
    {
      ...before,
      targets: {
        ...before.targets,
        [heroKey]: { kind: event.kind, frame, ready: event.ready },
      },
    },
    heroKey,
    frame,
    event.window,
  );
  const effects: HeroEffect[] = [];

  // The page's target has reported its frame: the waiting overlay flies to it.
  const waiting = newestOf(
    state,
    heroKey,
    (record) => record.phase === 'waiting' && record.mode === 'overlay',
  );
  const { overlay } = state;
  if (waiting !== undefined && frame !== null && overlay?.recordId === waiting.id) {
    const zone = zoneHeight(overlay.box, frame, waiting.kind);
    if (!intersectsWindow(frame, event.window)) {
      const faded = fadeOverlay(state, effects);
      effects.push({ kind: 'pageFade', heroKey, to: 1, duration: 'fade' });
      return {
        state: patchRecord(faded, waiting.id, { phase: 'landed', reversible: false }),
        effects,
      };
    }
    effects.push(
      { kind: 'fly', recordId: waiting.id, direction: 'forward' },
      // The page's sections fade in over the move, so they land with the hero.
      { kind: 'pageFade', heroKey, to: 1, duration: waiting.kind },
    );
    return {
      state: patchRecord(
        {
          ...state,
          overlay: { ...overlay, to: frame, zoneHeight: zone, phase: 'flying' },
          hiddenTargets: withKey(state.hiddenTargets, heroKey),
        },
        waiting.id,
        { phase: 'flying' },
      ),
      effects,
    };
  }

  // The target measured for a way back: the overlay sits on it, then the page goes back.
  const returning = newestOf(
    state,
    heroKey,
    (record) => record.phase === 'returning' && record.mode === 'overlay',
  );
  if (returning !== undefined && !isReverseOverlayOf(overlay, returning)) {
    const source = sourceToReturnTo(state, returning);
    const box = returning.sourceFrame;
    // A source never measured counts as visible here: the measurement after the pop decides.
    const sourceVisible =
      source !== null &&
      (source.lastFrame === null || intersectsWindow(source.lastFrame, event.window));
    if (
      source === null ||
      box === null ||
      !sourceVisible ||
      frame === null ||
      !intersectsWindow(frame, event.window)
    ) {
      return { state: fadeBack(state, returning, effects), effects };
    }
    effects.push(
      { kind: 'callBack', recordId: returning.id },
      { kind: 'startWait', recordId: returning.id },
    );
    const waiting = patchRecord(
      {
        ...displaceOverlay(state, returning.id),
        overlay: {
          recordId: returning.id,
          direction: 'reverse',
          box,
          zoneHeight: zoneHeight(box, frame, returning.kind),
          to: frame,
          phase: 'waiting',
        },
        hiddenTargets: withKey(state.hiddenTargets, heroKey),
      },
      returning.id,
      { sourceId: source.sourceId },
    );
    // The source is out of sight from here on: the screen under the page shows before the source
    // has said where it stands, and its place stays empty until its copy has flown home.
    return { state: patchSource(waiting, source.sourceId, { hidden: true }), effects };
  }

  // The target the overlay holds on is ready: itself, or the one that took its place in the page.
  const holding = newestOf(state, heroKey, (record) => record.phase === 'holding');
  if (holding !== undefined && event.ready) {
    return { state: land(state, holding, effects), effects };
  }

  return { state, effects };
}

function reduceTargetGone(before: HeroState, event: HeroEvent & { type: 'targetGone' }): Reduced {
  const { heroKey } = event;
  if (
    before.targets[heroKey] === undefined &&
    !before.records.some((record) => record.heroKey === heroKey)
  ) {
    return { state: before, effects: NO_EFFECTS };
  }
  const effects: HeroEffect[] = [];
  let state: HeroState = { ...before, targets: withoutEntry(before.targets, heroKey) };
  for (const record of before.records) {
    if (record.heroKey !== heroKey) continue;
    if (record.phase === 'waiting' || record.phase === 'flying' || record.phase === 'holding') {
      state = abort(state, record, effects);
    } else if (record.phase === 'landed') {
      // The page was removed by something other than its own back: a swipe, a tab change.
      state = dropRecord(state, record);
    }
  }
  return { state, effects };
}

function reducePathname(before: HeroState, event: HeroEvent & { type: 'pathname' }): Reduced {
  const { pathname } = event;
  const effects: HeroEffect[] = [];
  let state = before;
  for (const record of before.records) {
    if (record.phase === 'waiting') {
      if (pathname === record.heroKey) {
        // A View Transition keeps its own wait.
        if (record.mode !== 'viewTransition') {
          effects.push({ kind: 'startWait', recordId: record.id });
        }
      } else if (pathname !== record.fromPathname) {
        // A guard sent the navigation somewhere else.
        state = abort(state, record, effects);
      }
    } else if (
      record.phase === 'returning' &&
      record.mode === 'overlay' &&
      pathname === record.fromPathname &&
      isReverseOverlayOf(state.overlay, record) &&
      state.overlay.phase === 'waiting'
    ) {
      effects.push({ kind: 'measureSource', recordId: record.id });
    }
  }
  return { state, effects };
}

function reduceWaitExpired(state: HeroState, event: HeroEvent & { type: 'waitExpired' }): Reduced {
  const record = recordOf(state, event.recordId);
  if (record === undefined) return { state, effects: NO_EFFECTS };
  const effects: HeroEffect[] = [];
  if (record.phase === 'waiting' && record.mode !== 'viewTransition') {
    return { state: abort(state, record, effects), effects };
  }
  if (record.phase === 'returning' && record.mode === 'overlay') {
    if (!isReverseOverlayOf(state.overlay, record)) {
      // Another transition took the overlay: nothing is left to land.
      return { state: dropRecord(state, record), effects };
    }
    if (state.overlay.phase === 'waiting') {
      return { state: dropRecord(fadeOverlay(state, effects), record), effects };
    }
  }
  return { state, effects: NO_EFFECTS };
}

/**
 * A record has stood in one turn for far longer than the turn can take: its source never said
 * where it stands, its path never arrived, or the web's transition never settled. It gives way, so
 * the next press is taken, and the navigation it stood for is not lost.
 */
function reduceStalled(state: HeroState, event: HeroEvent & { type: 'stalled' }): Reduced {
  const record = recordOf(state, event.recordId);
  if (record === undefined) return { state, effects: NO_EFFECTS };
  const effects: HeroEffect[] = [];
  if (record.phase === 'measuring') {
    // Nothing was pushed yet: the page opens now, as any page does.
    effects.push({ kind: 'push', href: record.href });
  } else if (record.phase === 'returning') {
    // The caller's back runs now if it has not: a page is never kept from leaving.
    effects.push({ kind: 'callBack', recordId: record.id });
  } else if (record.phase !== 'waiting') {
    return { state, effects: NO_EFFECTS };
  }
  return { state: abort(state, record, effects), effects };
}

function reduceLanded(state: HeroState, event: HeroEvent & { type: 'landed' }): Reduced {
  const { overlay } = state;
  const record = recordOf(state, event.recordId);
  if (
    overlay === null ||
    overlay.recordId !== event.recordId ||
    overlay.phase !== 'flying' ||
    record === undefined
  ) {
    return { state, effects: NO_EFFECTS };
  }
  const effects: HeroEffect[] = [];
  if (overlay.direction === 'forward') {
    if (!event.finished || record.phase !== 'flying') return { state, effects: NO_EFFECTS };
    return { state: land(state, record, effects), effects };
  }
  if (record.phase !== 'returning') return { state, effects: NO_EFFECTS };
  return { state: landReverse(state, record, effects), effects };
}

function reduceBack(before: HeroState, event: HeroEvent & { type: 'back' }): Reduced {
  const pressed = recordOf(before, event.recordId);
  if (pressed === undefined || pressed.phase === 'returning') {
    return { state: before, effects: NO_EFFECTS };
  }
  const effects: HeroEffect[] = [];
  if (pressed.phase === 'measuring' || pressed.phase === 'waiting') {
    const aborted = abort(before, pressed, effects);
    effects.push({ kind: 'callBack', recordId: pressed.id });
    return { state: aborted, effects };
  }

  let state = pressed.phase === 'flying' ? landNow(before, effects) : before;
  if (recordOf(state, pressed.id)?.phase === 'holding') {
    // The overlay gives way to the target as it is, ready or not.
    state = showTarget(state, pressed, effects);
  }
  const record = recordOf(state, pressed.id);
  if (record === undefined || record.phase !== 'landed')
    return { state: before, effects: NO_EFFECTS };

  if (record.mode === 'crossfade' || event.reducedMotion || !record.reversible) {
    return { state: fadeBack(state, record, effects), effects };
  }
  const returning = patchRecord(state, record.id, { phase: 'returning' });
  if (record.mode === 'viewTransition') {
    effects.push({ kind: 'viewTransition', recordId: record.id, direction: 'reverse' });
  } else {
    effects.push({ kind: 'measureTarget', heroKey: record.heroKey });
  }
  return { state: returning, effects };
}

function reduceSourceRemeasured(
  state: HeroState,
  event: HeroEvent & { type: 'sourceRemeasured' },
): Reduced {
  const record = recordOf(state, event.recordId);
  if (record === undefined || record.phase !== 'returning' || record.mode !== 'overlay') {
    return { state, effects: NO_EFFECTS };
  }
  const { overlay } = state;
  if (!isReverseOverlayOf(overlay, record)) {
    // Another transition took the overlay: nothing is left to land.
    return { state: dropRecord(state, record), effects: NO_EFFECTS };
  }
  if (overlay.phase !== 'waiting' || overlay.to === null) return { state, effects: NO_EFFECTS };
  const effects: HeroEffect[] = [];
  const { frame } = event;
  if (frame === null || !intersectsWindow(frame, event.window)) {
    // The source scrolled away while the page was open: the overlay fades and nothing else moves.
    return { state: dropRecord(fadeOverlay(state, effects), record), effects };
  }
  effects.push({ kind: 'fly', recordId: record.id, direction: 'reverse' });
  const flying: HeroState = {
    ...state,
    overlay: {
      ...overlay,
      box: frame,
      zoneHeight: zoneHeight(frame, overlay.to, record.kind),
      phase: 'flying',
    },
  };
  return {
    state: patchSource(patchRecord(flying, record.id, { sourceFrame: frame }), record.sourceId, {
      frame,
      hidden: true,
    }),
    effects,
  };
}

function reduceViewTransitionDone(
  state: HeroState,
  event: HeroEvent & { type: 'viewTransitionDone' },
): Reduced {
  const record = recordOf(state, event.recordId);
  if (record === undefined || record.mode !== 'viewTransition') {
    return { state, effects: NO_EFFECTS };
  }
  if (event.direction === 'forward' && record.phase === 'waiting') {
    return {
      state: patchRecord(state, record.id, { phase: 'landed', reversible: event.nodeReturned }),
      effects: NO_EFFECTS,
    };
  }
  if (event.direction === 'reverse' && record.phase === 'returning') {
    return { state: dropRecord(state, record), effects: NO_EFFECTS };
  }
  return { state, effects: NO_EFFECTS };
}

/**
 * The next state and the effects to run, in order. An event that names an unknown record, or that
 * its record's mode and phase do not expect, changes nothing but the two registries.
 */
export function heroReducer(state: HeroState, event: HeroEvent): Reduced {
  switch (event.type) {
    case 'sourceRegistered':
      // Removed first, then added last: the order of the entries is the order of registration.
      return {
        state: {
          ...state,
          sources: {
            ...withoutEntry(state.sources, event.sourceId),
            [event.sourceId]: { heroKey: event.heroKey, frame: null, hidden: false },
          },
        },
        effects: NO_EFFECTS,
      };
    case 'sourceGone':
      if (state.sources[event.sourceId] === undefined) return { state, effects: NO_EFFECTS };
      return {
        state: { ...state, sources: withoutEntry(state.sources, event.sourceId) },
        effects: NO_EFFECTS,
      };
    case 'open':
      return reduceOpen(state, event);
    case 'sourceMeasured':
      return reduceSourceMeasured(state, event);
    case 'pushed':
      return reducePushed(state, event);
    case 'targetRegistered':
      return reduceTargetRegistered(state, event);
    case 'targetReady': {
      const holding = newestOf(state, event.heroKey, (record) => record.phase === 'holding');
      if (holding === undefined) return { state, effects: NO_EFFECTS };
      const effects: HeroEffect[] = [];
      return { state: land(state, holding, effects), effects };
    }
    case 'targetGone':
      return reduceTargetGone(state, event);
    case 'pageMounted': {
      const waiting = newestOf(
        state,
        event.heroKey,
        (record) => record.phase === 'waiting' && record.mode === 'crossfade',
      );
      if (waiting === undefined) return { state, effects: NO_EFFECTS };
      return {
        state: patchRecord(state, waiting.id, { phase: 'landed' }),
        effects: [{ kind: 'pageFade', heroKey: event.heroKey, to: 1, duration: 'fade' }],
      };
    }
    case 'pathname':
      return reducePathname(state, event);
    case 'waitExpired':
      return reduceWaitExpired(state, event);
    case 'stalled':
      return reduceStalled(state, event);
    case 'landed':
      return reduceLanded(state, event);
    case 'landNow': {
      const effects: HeroEffect[] = [];
      return { state: landNow(state, effects), effects };
    }
    case 'overlayGone':
      if (
        state.overlay === null ||
        state.overlay.recordId !== event.recordId ||
        state.overlay.phase !== 'leaving'
      ) {
        return { state, effects: NO_EFFECTS };
      }
      return { state: { ...state, overlay: null }, effects: NO_EFFECTS };
    case 'back':
      return reduceBack(state, event);
    case 'sourceRemeasured':
      return reduceSourceRemeasured(state, event);
    case 'viewTransitionDone':
      return reduceViewTransitionDone(state, event);
  }
}

/** A store over heroReducer: `dispatch` answers with the effects for its caller to run. */
export function createHeroStore(): HeroStore {
  let state = INITIAL_STATE;
  const listeners = new Set<() => void>();
  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispatch: (event) => {
      const reduced = heroReducer(state, event);
      if (reduced.state !== state) {
        state = reduced.state;
        for (const listener of [...listeners]) {
          listener();
        }
      }
      return reduced.effects;
    },
  };
}
