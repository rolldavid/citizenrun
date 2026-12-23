import { createElement } from 'react';
import { describe, expect, it } from 'vitest';

import { createHeroStore, heroReducer } from './store';
import type { HeroEffect, HeroEvent, HeroState } from './store';
import type { Frame } from './types';

type OpenEvent = HeroEvent & { type: 'open' };

const WINDOW = { width: 390, height: 844 };
const OFFICE = '/office/fixture-county-treasurer';
const POST = '/p/fixture-post';
/** A feed card's box: 4:5 at the phone's full width. */
const CARD: Frame = { x: 0, y: 100, width: 390, height: 487.5 };
/** The office page's hero: the card's width, 231 tall, so the zone that flies is 231 tall. */
const HERO: Frame = { x: 0, y: 48, width: 390, height: 231 };
/** A grid cell and the post's media box. */
const CELL: Frame = { x: 132, y: 420, width: 126, height: 126 };
const MEDIA: Frame = { x: 0, y: 56, width: 390, height: 390 };
/** Fixture content: the element the overlay would draw. */
const CONTENT = createElement('fixture-canvas');

const EMPTY: HeroState = createHeroStore().getState();

/** Feeds the events in order; answers the last state and the effects of each event. */
function play(
  from: HeroState,
  events: readonly HeroEvent[],
): { state: HeroState; effects: (readonly HeroEffect[])[] } {
  let state = from;
  const effects: (readonly HeroEffect[])[] = [];
  for (const event of events) {
    const reduced = heroReducer(state, event);
    state = reduced.state;
    effects.push(reduced.effects);
  }
  return { state, effects };
}

function open(overrides: Partial<OpenEvent> = {}): OpenEvent {
  return {
    type: 'open',
    sourceId: 'card-1',
    kind: 'cardToPage',
    href: OFFICE,
    heroKey: OFFICE,
    content: CONTENT,
    pathname: '/',
    reducedMotion: false,
    floor: false,
    viewTransitionsSupported: false,
    ...overrides,
  };
}

function target(heroKey: string, frame: Frame | null, ready: boolean): HeroEvent {
  return {
    type: 'targetRegistered',
    heroKey,
    kind: heroKey === POST ? 'gridToPost' : 'cardToPage',
    frame,
    ready,
    window: WINDOW,
  };
}

/** A feed card pressed, measured, drawn as the overlay and pushed: the overlay waits for its page. */
const TO_WAITING: readonly HeroEvent[] = [
  { type: 'sourceRegistered', sourceId: 'card-1', heroKey: OFFICE },
  open(),
  { type: 'sourceMeasured', recordId: 1, frame: CARD, window: WINDOW },
  { type: 'pushed', recordId: 1 },
];
/** The page has arrived with a ready hero: the overlay flies. */
const TO_FLYING: readonly HeroEvent[] = [
  ...TO_WAITING,
  { type: 'pathname', pathname: OFFICE },
  target(OFFICE, HERO, true),
];
/** The flight has ended and the overlay has faded out. */
const TO_LANDED: readonly HeroEvent[] = [
  ...TO_FLYING,
  { type: 'landed', recordId: 1, finished: true },
  { type: 'overlayGone', recordId: 1 },
];
/** Back pressed on the landed page, its hero measured, and the pop under way. */
const TO_RETURNING: readonly HeroEvent[] = [
  ...TO_LANDED,
  { type: 'back', recordId: 1, reducedMotion: false, window: WINDOW },
  target(OFFICE, HERO, true),
];

describe('heroReducer', () => {
  it('a second tap while a transition starts is ignored', () => {
    const first = heroReducer(EMPTY, open());
    expect(first.effects).toEqual([{ kind: 'measureSource', recordId: 1 }]);
    expect(first.state.records).toHaveLength(1);

    const second = heroReducer(first.state, open({ sourceId: 'card-2', href: '/office/other' }));
    expect(second.effects).toEqual([]);
    expect(second.state).toBe(first.state);

    // And while the first waits for its page.
    const waiting = play(EMPTY, TO_WAITING).state;
    const third = heroReducer(waiting, open({ sourceId: 'card-2' }));
    expect(third.effects).toEqual([]);
    expect(third.state).toBe(waiting);
  });

  it('the forward overlay', () => {
    const { state: pressed, effects: untilPushed } = play(EMPTY, TO_WAITING);
    // The page is pushed only after the overlay has been drawn.
    expect(untilPushed).toEqual([
      [],
      [{ kind: 'measureSource', recordId: 1 }],
      [],
      [{ kind: 'push', href: OFFICE }],
    ]);
    expect(pressed.records).toEqual([
      {
        id: 1,
        kind: 'cardToPage',
        mode: 'overlay',
        href: OFFICE,
        heroKey: OFFICE,
        fromPathname: '/',
        sourceId: 'card-1',
        content: CONTENT,
        sourceFrame: CARD,
        phase: 'waiting',
        reversible: true,
      },
    ]);
    expect(pressed.overlay).toEqual({
      recordId: 1,
      direction: 'forward',
      box: CARD,
      zoneHeight: 487.5,
      to: null,
      phase: 'waiting',
    });
    expect(pressed.sources['card-1']).toEqual({ heroKey: OFFICE, frame: CARD, hidden: false });
    expect(pressed.nextId).toBe(2);

    const arrived = heroReducer(pressed, { type: 'pathname', pathname: OFFICE });
    expect(arrived.effects).toEqual([{ kind: 'startWait', recordId: 1 }]);

    const flying = heroReducer(arrived.state, target(OFFICE, HERO, true));
    expect(flying.effects).toEqual([
      { kind: 'fly', recordId: 1, direction: 'forward' },
      { kind: 'pageFade', heroKey: OFFICE, to: 1, duration: 'cardToPage' },
    ]);
    // The zone has the hero's shape: 390 wide, 231 tall.
    expect(flying.state.overlay).toEqual({
      recordId: 1,
      direction: 'forward',
      box: CARD,
      zoneHeight: 231,
      to: HERO,
      phase: 'flying',
    });
    expect(flying.state.hiddenTargets).toEqual([OFFICE]);
    expect(flying.state.records[0]?.phase).toBe('flying');

    const landed = heroReducer(flying.state, { type: 'landed', recordId: 1, finished: true });
    expect(landed.effects).toEqual([{ kind: 'fadeOverlay' }]);
    expect(landed.state.hiddenTargets).toEqual([]);
    expect(landed.state.overlay?.phase).toBe('leaving');

    const gone = heroReducer(landed.state, { type: 'overlayGone', recordId: 1 });
    expect(gone.effects).toEqual([]);
    expect(gone.state.overlay).toBeNull();
    expect(gone.state.records[0]).toMatchObject({ phase: 'landed', reversible: true });
  });

  it('a source off screen falls back to the crossfade', () => {
    const above: Frame = { x: 0, y: -600, width: 390, height: 487.5 };
    const { state, effects } = play(EMPTY, [
      open(),
      { type: 'sourceMeasured', recordId: 1, frame: above, window: WINDOW },
    ]);
    expect(effects[1]).toEqual([{ kind: 'push', href: OFFICE }]);
    expect(state.overlay).toBeNull();
    expect(state.records[0]).toMatchObject({
      mode: 'crossfade',
      phase: 'waiting',
      reversible: false,
      sourceFrame: above,
    });

    // A source with no view to measure does the same.
    const unmeasured = play(EMPTY, [
      open(),
      { type: 'sourceMeasured', recordId: 1, frame: null, window: WINDOW },
    ]);
    expect(unmeasured.effects[1]).toEqual([{ kind: 'push', href: OFFICE }]);
    expect(unmeasured.state.records[0]).toMatchObject({ mode: 'crossfade', phase: 'waiting' });

    // The page then fades in as a crossfade does.
    const mounted = heroReducer(state, { type: 'pageMounted', heroKey: OFFICE });
    expect(mounted.effects).toEqual([
      { kind: 'pageFade', heroKey: OFFICE, to: 1, duration: 'fade' },
    ]);
  });

  it('a target that is not ready holds the overlay', () => {
    const { state: flying } = play(EMPTY, [
      ...TO_WAITING,
      { type: 'pathname', pathname: OFFICE },
      target(OFFICE, HERO, false),
    ]);
    expect(flying.records[0]?.phase).toBe('flying');

    const held = heroReducer(flying, { type: 'landed', recordId: 1, finished: true });
    expect(held.effects).toEqual([]);
    expect(held.state.records[0]?.phase).toBe('holding');
    // The overlay stays where it landed, over a target still hidden.
    expect(held.state.overlay).toEqual(flying.overlay);
    expect(held.state.hiddenTargets).toEqual([OFFICE]);

    // A touch has nothing left to land.
    const touched = heroReducer(held.state, { type: 'landNow' });
    expect(touched.effects).toEqual([]);
    expect(touched.state).toBe(held.state);

    const { state: ready, effects } = play(held.state, [
      target(OFFICE, HERO, true),
      { type: 'targetReady', heroKey: OFFICE },
    ]);
    // The registration that says the target is ready lands the overlay; the report after it finds
    // nothing left to land.
    expect(effects).toEqual([[{ kind: 'fadeOverlay' }], []]);
    expect(ready.hiddenTargets).toEqual([]);
    expect(ready.overlay?.phase).toBe('leaving');
    expect(ready.records[0]).toMatchObject({ phase: 'landed', reversible: true });
  });

  it('a ready target that takes the place of the one held on lands the overlay', () => {
    const { state: flying } = play(EMPTY, [
      ...TO_WAITING,
      { type: 'pathname', pathname: OFFICE },
      target(OFFICE, HERO, false),
    ]);
    const held = heroReducer(flying, { type: 'landed', recordId: 1, finished: true }).state;
    expect(held.records[0]?.phase).toBe('holding');

    // The page drew its loading hero, then the hero itself: another view, which was never "not
    // ready" and so never reports that it turned ready. Its registration is all that says so.
    const taller: Frame = { ...HERO, height: 420 };
    const landed = heroReducer(held, target(OFFICE, taller, true));
    expect(landed.effects).toEqual([{ kind: 'fadeOverlay' }]);
    expect(landed.state.targets[OFFICE]).toEqual({
      kind: 'cardToPage',
      frame: taller,
      ready: true,
    });
    expect(landed.state.hiddenTargets).toEqual([]);
    expect(landed.state.overlay?.phase).toBe('leaving');
    expect(landed.state.records[0]).toMatchObject({ phase: 'landed', reversible: true });

    // One that is still not ready changes nothing but what is known of the target.
    const waiting = heroReducer(held, target(OFFICE, taller, false));
    expect(waiting.effects).toEqual([]);
    expect(waiting.state.records[0]?.phase).toBe('holding');
    expect(waiting.state.hiddenTargets).toEqual([OFFICE]);
  });

  it("a post's box that moves while its photo flies takes the landing with it", () => {
    // The dialog that holds the box grows as it comes in: the box first reports a frame a little
    // small, about the dialog's centre, and the frame it keeps once the dialog has come in.
    const growing: Frame = { x: 8, y: 62.4, width: 374.4, height: 374.4 };
    const { state: flying, effects: started } = play(EMPTY, [
      { type: 'sourceRegistered', sourceId: 'cell-1', heroKey: POST },
      open({ sourceId: 'cell-1', kind: 'gridToPost', href: POST, heroKey: POST }),
      { type: 'sourceMeasured', recordId: 1, frame: CELL, window: WINDOW },
      { type: 'pushed', recordId: 1 },
      { type: 'pathname', pathname: POST },
      target(POST, growing, false),
    ]);
    expect(started.at(-1)).toEqual([
      { kind: 'fly', recordId: 1, direction: 'forward' },
      { kind: 'pageFade', heroKey: POST, to: 1, duration: 'gridToPost' },
    ]);
    expect(flying.overlay).toMatchObject({ to: growing, phase: 'flying' });

    // The frame it keeps, reported in flight: the same flight ends there. Nothing starts again.
    const moved = heroReducer(flying, target(POST, MEDIA, false));
    expect(moved.effects).toEqual([]);
    expect(moved.state.overlay).toEqual({ ...flying.overlay, to: MEDIA });
    expect(moved.state.records).toEqual(flying.records);
    expect(moved.state.hiddenTargets).toEqual([POST]);
    // The same frame again changes nothing but what is known of the target.
    const again = heroReducer(moved.state, target(POST, MEDIA, false));
    expect(again.state.overlay).toBe(moved.state.overlay);

    // Reported once the photo has arrived and holds for the post: the photo stands on the box.
    const held = heroReducer(flying, { type: 'landed', recordId: 1, finished: true }).state;
    expect(held.records[0]?.phase).toBe('holding');
    const stood = heroReducer(held, target(POST, MEDIA, false));
    expect(stood.effects).toEqual([]);
    expect(stood.state.overlay).toEqual({ ...flying.overlay, to: MEDIA });
    expect(stood.state.records[0]?.phase).toBe('holding');
    // And the box that is ready lands the photo where the box is.
    const landed = heroReducer(held, target(POST, MEDIA, true));
    expect(landed.effects).toEqual([{ kind: 'fadeOverlay' }]);
    expect(landed.state.overlay).toMatchObject({ to: MEDIA, phase: 'leaving' });
    expect(landed.state.records[0]).toMatchObject({ phase: 'landed', reversible: true });

    // A frame outside the window, or none, moves nothing.
    const away = heroReducer(flying, target(POST, { ...MEDIA, y: WINDOW.height + 10 }, false));
    expect(away.state.overlay).toBe(flying.overlay);
    expect(heroReducer(flying, target(POST, null, false)).state.overlay).toBe(flying.overlay);

    // An office page's hero keeps the frame the flight began for: the part of the card that flies
    // was cut to that frame's shape.
    const { state: toHero } = play(EMPTY, TO_FLYING);
    const taller: Frame = { ...HERO, height: 420 };
    const later = heroReducer(toHero, target(OFFICE, taller, true));
    expect(later.state.overlay).toBe(toHero.overlay);
    expect(later.state.targets[OFFICE]?.frame).toEqual(taller);

    // The way back flies from the frame it measured: a report after it has begun moves nothing.
    const { state: back } = play(moved.state, [
      { type: 'landed', recordId: 1, finished: true },
      target(POST, MEDIA, true),
      { type: 'overlayGone', recordId: 1 },
      { type: 'back', recordId: 1, reducedMotion: false, window: WINDOW },
      target(POST, MEDIA, true),
    ]);
    expect(back.overlay).toMatchObject({ direction: 'reverse', to: MEDIA });
    const nudged = heroReducer(back, target(POST, growing, true));
    expect(nudged.state.overlay).toBe(back.overlay);
  });

  it('a redirect aborts', () => {
    const waiting = play(EMPTY, TO_WAITING).state;
    const redirected = heroReducer(waiting, { type: 'pathname', pathname: '/welcome' });
    expect(redirected.effects).toEqual([
      { kind: 'fadeOverlay' },
      { kind: 'pageShow', heroKey: OFFICE },
      { kind: 'release', href: OFFICE },
    ]);
    expect(redirected.state.records).toEqual([]);
    expect(redirected.state.overlay?.phase).toBe('leaving');

    // The path the source was pressed on is no redirect.
    const still = heroReducer(waiting, { type: 'pathname', pathname: '/' });
    expect(still.effects).toEqual([]);
    expect(still.state).toBe(waiting);
  });

  it('no target within the wait aborts', () => {
    const { state, effects } = play(EMPTY, [
      ...TO_WAITING,
      { type: 'pathname', pathname: OFFICE },
      { type: 'waitExpired', recordId: 1 },
    ]);
    expect(effects[4]).toEqual([{ kind: 'startWait', recordId: 1 }]);
    expect(effects[5]).toEqual([
      { kind: 'fadeOverlay' },
      { kind: 'pageShow', heroKey: OFFICE },
      { kind: 'release', href: OFFICE },
    ]);
    expect(state.records).toEqual([]);
    expect(state.overlay?.phase).toBe('leaving');
    expect(state.hiddenTargets).toEqual([]);
  });

  it('reduced motion is a crossfade', () => {
    const pressed = heroReducer(EMPTY, open({ reducedMotion: true }));
    expect(pressed.effects).toEqual([{ kind: 'push', href: OFFICE }]);
    expect(pressed.state.overlay).toBeNull();
    expect(pressed.state.records[0]).toMatchObject({
      mode: 'crossfade',
      phase: 'waiting',
      reversible: false,
    });

    // It waits for its page, whatever else reports.
    const { state: waiting, effects: meanwhile } = play(pressed.state, [
      { type: 'pathname', pathname: OFFICE },
      target(OFFICE, HERO, true),
    ]);
    expect(meanwhile).toEqual([[{ kind: 'startWait', recordId: 1 }], []]);
    expect(waiting.records[0]?.phase).toBe('waiting');
    expect(waiting.hiddenTargets).toEqual([]);

    const mounted = heroReducer(waiting, { type: 'pageMounted', heroKey: OFFICE });
    expect(mounted.effects).toEqual([
      { kind: 'pageFade', heroKey: OFFICE, to: 1, duration: 'fade' },
    ]);
    expect(mounted.state.records[0]).toMatchObject({ phase: 'landed', reversible: false });
    expect(mounted.state.overlay).toBeNull();
  });

  it('the floor is a crossfade without View Transitions', () => {
    const pressed = heroReducer(EMPTY, open({ floor: true }));
    expect(pressed.effects).toEqual([{ kind: 'push', href: OFFICE }]);
    expect(pressed.state.records[0]).toMatchObject({ mode: 'crossfade', reversible: false });
    expect(pressed.state.overlay).toBeNull();
  });

  it('no page within the wait aborts', () => {
    const { state, effects } = play(EMPTY, [
      open({ reducedMotion: true }),
      { type: 'pathname', pathname: OFFICE },
      { type: 'waitExpired', recordId: 1 },
    ]);
    // No overlay to fade: the page is shown and the route is released.
    expect(effects[2]).toEqual([
      { kind: 'pageShow', heroKey: OFFICE },
      { kind: 'release', href: OFFICE },
    ]);
    expect(state.records).toEqual([]);
  });

  it('a target off screen fades instead of flying', () => {
    const below: Frame = { x: 0, y: 900, width: 390, height: 231 };
    const { state, effects } = play(EMPTY, [
      ...TO_WAITING,
      { type: 'pathname', pathname: OFFICE },
      target(OFFICE, below, true),
    ]);
    expect(effects[5]).toEqual([
      { kind: 'fadeOverlay' },
      { kind: 'pageFade', heroKey: OFFICE, to: 1, duration: 'fade' },
    ]);
    expect(state.overlay?.phase).toBe('leaving');
    expect(state.overlay?.to).toBeNull();
    expect(state.hiddenTargets).toEqual([]);
    expect(state.records[0]).toMatchObject({ phase: 'landed', reversible: false });
  });

  it('View Transitions take the forward path', () => {
    const pressed = heroReducer(EMPTY, open({ viewTransitionsSupported: true }));
    expect(pressed.effects).toEqual([
      { kind: 'viewTransition', recordId: 1, direction: 'forward' },
    ]);
    expect(pressed.state.records[0]).toMatchObject({ mode: 'viewTransition', phase: 'waiting' });

    // The provider's own update waits for the page: nothing here starts a wait, flies or hides.
    const { state: arrived, effects } = play(pressed.state, [
      { type: 'pathname', pathname: OFFICE },
      { type: 'pageMounted', heroKey: OFFICE },
      target(OFFICE, HERO, true),
      { type: 'waitExpired', recordId: 1 },
    ]);
    expect(effects).toEqual([[], [], [], []]);
    expect(arrived.overlay).toBeNull();
    expect(arrived.hiddenTargets).toEqual([]);
    expect(arrived.records[0]?.phase).toBe('waiting');

    const done = heroReducer(arrived, {
      type: 'viewTransitionDone',
      recordId: 1,
      direction: 'forward',
      nodeReturned: true,
    });
    expect(done.effects).toEqual([]);
    expect(done.state.records[0]).toMatchObject({ phase: 'landed', reversible: true });

    // With no target to name, the way back is a fade.
    const unnamed = heroReducer(arrived, {
      type: 'viewTransitionDone',
      recordId: 1,
      direction: 'forward',
      nodeReturned: false,
    });
    expect(unnamed.state.records[0]).toMatchObject({ phase: 'landed', reversible: false });

    // A redirect still ends it.
    const redirected = heroReducer(pressed.state, { type: 'pathname', pathname: '/welcome' });
    expect(redirected.effects).toEqual([
      { kind: 'pageShow', heroKey: OFFICE },
      { kind: 'release', href: OFFICE },
    ]);
    expect(redirected.state.records).toEqual([]);
  });

  it('View Transitions win over the floor', () => {
    const pressed = heroReducer(EMPTY, open({ viewTransitionsSupported: true, floor: true }));
    expect(pressed.effects).toEqual([
      { kind: 'viewTransition', recordId: 1, direction: 'forward' },
    ]);
    expect(pressed.state.records[0]?.mode).toBe('viewTransition');
  });

  it('a touch lands the flight at once', () => {
    const flying = play(EMPTY, TO_FLYING).state;
    const touched = heroReducer(flying, { type: 'landNow' });
    expect(touched.effects).toEqual([{ kind: 'landNow' }, { kind: 'fadeOverlay' }]);
    expect(touched.state.hiddenTargets).toEqual([]);
    expect(touched.state.overlay?.phase).toBe('leaving');
    expect(touched.state.records[0]).toMatchObject({ phase: 'landed', reversible: true });

    // Nothing is flying while the overlay waits for its page.
    const waiting = play(EMPTY, TO_WAITING).state;
    const early = heroReducer(waiting, { type: 'landNow' });
    expect(early.effects).toEqual([]);
    expect(early.state).toBe(waiting);
  });

  it('a second open lands the first', () => {
    const flying = play(EMPTY, [
      ...TO_FLYING,
      { type: 'sourceRegistered', sourceId: 'cell-3', heroKey: POST },
    ]).state;
    const opened = heroReducer(
      flying,
      open({ sourceId: 'cell-3', kind: 'gridToPost', href: POST, heroKey: POST, pathname: OFFICE }),
    );
    expect(opened.effects).toEqual([
      { kind: 'landNow' },
      { kind: 'fadeOverlay' },
      { kind: 'measureSource', recordId: 2 },
    ]);
    expect(opened.state.records.map((record) => [record.id, record.phase])).toEqual([
      [1, 'landed'],
      [2, 'measuring'],
    ]);
    expect(opened.state.hiddenTargets).toEqual([]);
  });

  it('a target gone in flight aborts', () => {
    const flying = play(EMPTY, TO_FLYING).state;
    const gone = heroReducer(flying, { type: 'targetGone', heroKey: OFFICE });
    expect(gone.effects).toEqual([
      { kind: 'fadeOverlay' },
      { kind: 'pageShow', heroKey: OFFICE },
      { kind: 'release', href: OFFICE },
    ]);
    expect(gone.state.records).toEqual([]);
    expect(gone.state.hiddenTargets).toEqual([]);
    expect(gone.state.targets).toEqual({});
    expect(gone.state.overlay?.phase).toBe('leaving');
  });

  it('a target gone after landing drops the record only', () => {
    const landed = play(EMPTY, TO_LANDED).state;
    const gone = heroReducer(landed, { type: 'targetGone', heroKey: OFFICE });
    expect(gone.effects).toEqual([]);
    expect(gone.state.records).toEqual([]);
    expect(gone.state.targets).toEqual({});
    expect(gone.state.overlay).toBeNull();
  });

  it('back before the landing aborts and goes back', () => {
    const waiting = play(EMPTY, TO_WAITING).state;
    const back = heroReducer(waiting, {
      type: 'back',
      recordId: 1,
      reducedMotion: false,
      window: WINDOW,
    });
    expect(back.effects).toEqual([
      { kind: 'fadeOverlay' },
      { kind: 'pageShow', heroKey: OFFICE },
      { kind: 'release', href: OFFICE },
      { kind: 'callBack', recordId: 1 },
    ]);
    expect(back.state.records).toEqual([]);
    expect(back.state.overlay?.phase).toBe('leaving');
  });

  it('events out of turn change nothing', () => {
    const flying = play(EMPTY, TO_FLYING).state;

    const unknown = heroReducer(flying, { type: 'landed', recordId: 99, finished: true });
    expect(unknown.effects).toEqual([]);
    expect(unknown.state).toBe(flying);

    // The wait of a flight that has started.
    const lateWait = heroReducer(flying, { type: 'waitExpired', recordId: 1 });
    expect(lateWait.effects).toEqual([]);
    expect(lateWait.state).toBe(flying);

    // The fade of an overlay that another one has replaced.
    const second = play(EMPTY, [
      ...TO_LANDED,
      { type: 'sourceRegistered', sourceId: 'cell-3', heroKey: POST },
      open({ sourceId: 'cell-3', kind: 'gridToPost', href: POST, heroKey: POST, pathname: OFFICE }),
      { type: 'sourceMeasured', recordId: 2, frame: CELL, window: WINDOW },
    ]).state;
    const olderFade = heroReducer(second, { type: 'overlayGone', recordId: 1 });
    expect(olderFade.effects).toEqual([]);
    expect(olderFade.state).toBe(second);
    // And the fade of the overlay now drawn, before it was asked to leave.
    const earlyFade = heroReducer(second, { type: 'overlayGone', recordId: 2 });
    expect(earlyFade.state).toBe(second);

    // The flight a touch landed reports afterwards that it did not finish.
    const touched = heroReducer(flying, { type: 'landNow' }).state;
    const cancelled = heroReducer(touched, { type: 'landed', recordId: 1, finished: false });
    expect(cancelled.effects).toEqual([]);
    expect(cancelled.state).toBe(touched);
    const unfinished = heroReducer(flying, { type: 'landed', recordId: 1, finished: false });
    expect(unfinished.effects).toEqual([]);
    expect(unfinished.state).toBe(flying);

    // Events that name no record at all.
    for (const event of [
      { type: 'pushed', recordId: 7 },
      { type: 'sourceMeasured', recordId: 7, frame: CARD, window: WINDOW },
      { type: 'sourceRemeasured', recordId: 7, frame: CARD, window: WINDOW },
      { type: 'back', recordId: 7, reducedMotion: false, window: WINDOW },
      { type: 'viewTransitionDone', recordId: 7, direction: 'forward', nodeReturned: true },
      { type: 'targetReady', heroKey: OFFICE },
      { type: 'pageMounted', heroKey: OFFICE },
      { type: 'sourceGone', sourceId: 'never-registered' },
      { type: 'targetGone', heroKey: '/office/never-opened' },
    ] satisfies HeroEvent[]) {
      const reduced = heroReducer(flying, event);
      expect(reduced.effects, event.type).toEqual([]);
      expect(reduced.state, event.type).toBe(flying);
    }

    // A registry event changes its registry and nothing else.
    const registered = heroReducer(flying, target('/office/elsewhere', HERO, true));
    expect(registered.effects).toEqual([]);
    expect(registered.state.records).toBe(flying.records);
    expect(registered.state.overlay).toBe(flying.overlay);
    expect(registered.state.hiddenTargets).toBe(flying.hiddenTargets);
    expect(registered.state.sources).toBe(flying.sources);
  });

  it('the reverse', () => {
    const landed = play(EMPTY, TO_LANDED).state;

    const back = heroReducer(landed, {
      type: 'back',
      recordId: 1,
      reducedMotion: false,
      window: WINDOW,
    });
    expect(back.effects).toEqual([{ kind: 'measureTarget', heroKey: OFFICE }]);
    expect(back.state.records[0]?.phase).toBe('returning');

    // A second press on the way back does nothing.
    const again = heroReducer(back.state, {
      type: 'back',
      recordId: 1,
      reducedMotion: false,
      window: WINDOW,
    });
    expect(again.effects).toEqual([]);
    expect(again.state).toBe(back.state);

    // The overlay sits on the hero before the page goes back.
    const measured = heroReducer(back.state, target(OFFICE, HERO, true));
    expect(measured.effects).toEqual([
      { kind: 'callBack', recordId: 1 },
      { kind: 'startWait', recordId: 1 },
    ]);
    expect(measured.state.overlay).toEqual({
      recordId: 1,
      direction: 'reverse',
      box: CARD,
      zoneHeight: 231,
      to: HERO,
      phase: 'waiting',
    });
    expect(measured.state.hiddenTargets).toEqual([OFFICE]);

    const popped = heroReducer(measured.state, { type: 'pathname', pathname: '/' });
    expect(popped.effects).toEqual([{ kind: 'measureSource', recordId: 1 }]);

    // The feed came back 40 points lower than the card was pressed.
    const moved: Frame = { ...CARD, y: 140 };
    const flying = heroReducer(popped.state, {
      type: 'sourceRemeasured',
      recordId: 1,
      frame: moved,
      window: WINDOW,
    });
    expect(flying.effects).toEqual([{ kind: 'fly', recordId: 1, direction: 'reverse' }]);
    expect(flying.state.overlay).toEqual({
      recordId: 1,
      direction: 'reverse',
      box: moved,
      zoneHeight: 231,
      to: HERO,
      phase: 'flying',
    });
    expect(flying.state.sources['card-1']).toEqual({ heroKey: OFFICE, frame: moved, hidden: true });

    // Its wait ends while it flies: nothing.
    const lateWait = heroReducer(flying.state, { type: 'waitExpired', recordId: 1 });
    expect(lateWait.state).toBe(flying.state);

    const landedBack = heroReducer(flying.state, { type: 'landed', recordId: 1, finished: true });
    expect(landedBack.effects).toEqual([{ kind: 'fadeOverlay' }]);
    expect(landedBack.state.sources['card-1']?.hidden).toBe(false);
    expect(landedBack.state.overlay?.phase).toBe('leaving');
    expect(landedBack.state.records).toEqual([]);
    expect(landedBack.state.hiddenTargets).toEqual([]);

    // A touch lands the way back at once, the same way.
    const touched = heroReducer(flying.state, { type: 'landNow' });
    expect(touched.effects).toEqual([{ kind: 'landNow' }, { kind: 'fadeOverlay' }]);
    expect(touched.state.sources['card-1']?.hidden).toBe(false);
    expect(touched.state.records).toEqual([]);
  });

  it('the source is out of sight from the moment its copy stands on the target for the way back', () => {
    // The page is about to go back: the place the photo left stays empty until it has flown home,
    // however many frames the list under it takes to say where the source stands.
    const returning = play(EMPTY, TO_RETURNING).state;
    expect(returning.overlay?.phase).toBe('waiting');
    expect(returning.sources['card-1']?.hidden).toBe(true);
    const popped = heroReducer(returning, { type: 'pathname', pathname: '/' }).state;
    expect(popped.sources['card-1']?.hidden).toBe(true);

    // A way back that gives up shows the source again.
    const expired = heroReducer(popped, { type: 'waitExpired', recordId: 1 });
    expect(expired.state.records).toEqual([]);
    expect(expired.state.sources['card-1']?.hidden).toBe(false);
  });

  it('a recycled source is matched by key', () => {
    // The list gave the pressed cell another office, and another cell now shows this one.
    const { state, effects } = play(EMPTY, [
      ...TO_LANDED,
      { type: 'sourceRegistered', sourceId: 'card-1', heroKey: '/office/other' },
      { type: 'sourceRegistered', sourceId: 'card-4', heroKey: OFFICE },
      { type: 'sourceRegistered', sourceId: 'card-7', heroKey: OFFICE },
      { type: 'back', recordId: 1, reducedMotion: false, window: WINDOW },
      target(OFFICE, HERO, true),
    ]);
    expect(effects.at(-1)).toEqual([
      { kind: 'callBack', recordId: 1 },
      { kind: 'startWait', recordId: 1 },
    ]);
    // The source of the key registered last.
    expect(state.records[0]?.sourceId).toBe('card-7');
    expect(state.overlay?.direction).toBe('reverse');

    const flown = play(state, [
      { type: 'pathname', pathname: '/' },
      { type: 'sourceRemeasured', recordId: 1, frame: CARD, window: WINDOW },
    ]).state;
    expect(flown.sources['card-7']?.hidden).toBe(true);
    expect(flown.sources['card-1']?.hidden).toBe(false);
    expect(flown.sources['card-4']?.hidden).toBe(false);
  });

  it('no source of the key fades the page back', () => {
    const { state, effects } = play(EMPTY, [
      ...TO_LANDED,
      { type: 'sourceGone', sourceId: 'card-1' },
      { type: 'back', recordId: 1, reducedMotion: false, window: WINDOW },
      target(OFFICE, HERO, true),
    ]);
    expect(effects.at(-2)).toEqual([{ kind: 'measureTarget', heroKey: OFFICE }]);
    expect(effects.at(-1)).toEqual([
      { kind: 'pageFade', heroKey: OFFICE, to: 0, duration: 'fade' },
      { kind: 'callBack', recordId: 1 },
    ]);
    expect(state.records).toEqual([]);
    expect(state.overlay).toBeNull();
    expect(state.hiddenTargets).toEqual([]);

    // The same when the hero has scrolled out of the window, or has no view to measure.
    for (const frame of [{ x: 0, y: -400, width: 390, height: 231 }, null]) {
      const away = play(EMPTY, [
        ...TO_LANDED,
        { type: 'back', recordId: 1, reducedMotion: false, window: WINDOW },
        target(OFFICE, frame, true),
      ]);
      expect(away.effects.at(-1)).toEqual([
        { kind: 'pageFade', heroKey: OFFICE, to: 0, duration: 'fade' },
        { kind: 'callBack', recordId: 1 },
      ]);
      expect(away.state.records).toEqual([]);
    }
  });

  it('reduced motion turned on since the open fades the page back', () => {
    const landed = play(EMPTY, TO_LANDED).state;
    const back = heroReducer(landed, {
      type: 'back',
      recordId: 1,
      reducedMotion: true,
      window: WINDOW,
    });
    expect(back.effects).toEqual([
      { kind: 'pageFade', heroKey: OFFICE, to: 0, duration: 'fade' },
      { kind: 'callBack', recordId: 1 },
    ]);
    expect(back.state.records).toEqual([]);

    // A crossfade forward is a fade back, with the setting off again.
    const crossfaded = play(EMPTY, [
      open({ reducedMotion: true }),
      { type: 'pageMounted', heroKey: OFFICE },
      { type: 'back', recordId: 1, reducedMotion: false, window: WINDOW },
    ]);
    expect(crossfaded.effects[2]).toEqual([
      { kind: 'pageFade', heroKey: OFFICE, to: 0, duration: 'fade' },
      { kind: 'callBack', recordId: 1 },
    ]);
    expect(crossfaded.state.records).toEqual([]);
  });

  it('View Transitions take the way back', () => {
    const { state: landed } = play(EMPTY, [
      open({ viewTransitionsSupported: true }),
      { type: 'viewTransitionDone', recordId: 1, direction: 'forward', nodeReturned: true },
    ]);
    const back = heroReducer(landed, {
      type: 'back',
      recordId: 1,
      reducedMotion: false,
      window: WINDOW,
    });
    expect(back.effects).toEqual([{ kind: 'viewTransition', recordId: 1, direction: 'reverse' }]);
    expect(back.state.records[0]?.phase).toBe('returning');
    expect(back.state.overlay).toBeNull();

    // The path coming back measures nothing here: the update of the transition waits for it.
    const popped = heroReducer(back.state, { type: 'pathname', pathname: '/' });
    expect(popped.effects).toEqual([]);

    const done = heroReducer(popped.state, {
      type: 'viewTransitionDone',
      recordId: 1,
      direction: 'reverse',
      nodeReturned: true,
    });
    expect(done.effects).toEqual([]);
    expect(done.state.records).toEqual([]);
  });

  it('the source scrolled away after the pop fades the overlay', () => {
    const popped = play(EMPTY, [...TO_RETURNING, { type: 'pathname', pathname: '/' }]).state;
    const away = heroReducer(popped, {
      type: 'sourceRemeasured',
      recordId: 1,
      frame: { x: 0, y: -600, width: 390, height: 487.5 },
      window: WINDOW,
    });
    expect(away.effects).toEqual([{ kind: 'fadeOverlay' }]);
    expect(away.state.overlay?.phase).toBe('leaving');
    expect(away.state.records).toEqual([]);
    expect(away.state.hiddenTargets).toEqual([]);
    expect(away.state.sources['card-1']?.hidden).toBe(false);

    // The same when the feed never came back within the wait.
    const returning = play(EMPTY, TO_RETURNING).state;
    const expired = heroReducer(returning, { type: 'waitExpired', recordId: 1 });
    expect(expired.effects).toEqual([{ kind: 'fadeOverlay' }]);
    expect(expired.state.records).toEqual([]);
    expect(expired.state.overlay?.phase).toBe('leaving');
  });

  it('records stack', () => {
    // Feed to office, then a post from the office page's grid.
    const { state: both } = play(EMPTY, [
      ...TO_LANDED,
      { type: 'sourceRegistered', sourceId: 'cell-3', heroKey: POST },
      open({ sourceId: 'cell-3', kind: 'gridToPost', href: POST, heroKey: POST, pathname: OFFICE }),
      { type: 'sourceMeasured', recordId: 2, frame: CELL, window: WINDOW },
      { type: 'pushed', recordId: 2 },
      { type: 'pathname', pathname: POST },
      target(POST, MEDIA, true),
      { type: 'landed', recordId: 2, finished: true },
      { type: 'overlayGone', recordId: 2 },
    ]);
    expect(both.records.map((record) => [record.id, record.heroKey, record.phase])).toEqual([
      [1, OFFICE, 'landed'],
      [2, POST, 'landed'],
    ]);
    // A grid cell flies whole.
    expect(both.records[1]).toMatchObject({ kind: 'gridToPost', fromPathname: OFFICE });

    // The first back resolves the post and leaves the office page's record.
    const { state: afterPost, effects: postBack } = play(both, [
      { type: 'back', recordId: 2, reducedMotion: false, window: WINDOW },
      target(POST, MEDIA, true),
      { type: 'pathname', pathname: OFFICE },
      { type: 'sourceRemeasured', recordId: 2, frame: CELL, window: WINDOW },
      { type: 'landed', recordId: 2, finished: true },
      { type: 'overlayGone', recordId: 2 },
      { type: 'targetGone', heroKey: POST },
    ]);
    expect(postBack).toEqual([
      [{ kind: 'measureTarget', heroKey: POST }],
      [
        { kind: 'callBack', recordId: 2 },
        { kind: 'startWait', recordId: 2 },
      ],
      [{ kind: 'measureSource', recordId: 2 }],
      [{ kind: 'fly', recordId: 2, direction: 'reverse' }],
      [{ kind: 'fadeOverlay' }],
      [],
      [],
    ]);
    expect(afterPost.records.map((record) => [record.id, record.phase])).toEqual([[1, 'landed']]);
    expect(afterPost.overlay).toBeNull();

    // The second back resolves the office page.
    const { state: afterOffice, effects: officeBack } = play(afterPost, [
      { type: 'back', recordId: 1, reducedMotion: false, window: WINDOW },
      target(OFFICE, HERO, true),
      { type: 'pathname', pathname: '/' },
      { type: 'sourceRemeasured', recordId: 1, frame: CARD, window: WINDOW },
      { type: 'landed', recordId: 1, finished: true },
      { type: 'overlayGone', recordId: 1 },
    ]);
    expect(officeBack[0]).toEqual([{ kind: 'measureTarget', heroKey: OFFICE }]);
    expect(officeBack[3]).toEqual([{ kind: 'fly', recordId: 1, direction: 'reverse' }]);
    expect(afterOffice.records).toEqual([]);
    expect(afterOffice.overlay).toBeNull();
    expect(afterOffice.hiddenTargets).toEqual([]);
  });

  it('back in flight lands first, and back on a held overlay shows the target as it is', () => {
    const flying = play(EMPTY, TO_FLYING).state;
    const inFlight = heroReducer(flying, {
      type: 'back',
      recordId: 1,
      reducedMotion: false,
      window: WINDOW,
    });
    expect(inFlight.effects).toEqual([
      { kind: 'landNow' },
      { kind: 'fadeOverlay' },
      { kind: 'measureTarget', heroKey: OFFICE },
    ]);
    expect(inFlight.state.records[0]?.phase).toBe('returning');
    expect(inFlight.state.hiddenTargets).toEqual([]);

    const held = play(EMPTY, [
      ...TO_WAITING,
      target(OFFICE, HERO, false),
      { type: 'landed', recordId: 1, finished: true },
    ]).state;
    expect(held.records[0]?.phase).toBe('holding');
    const fromHeld = heroReducer(held, {
      type: 'back',
      recordId: 1,
      reducedMotion: false,
      window: WINDOW,
    });
    expect(fromHeld.effects).toEqual([
      { kind: 'fadeOverlay' },
      { kind: 'measureTarget', heroKey: OFFICE },
    ]);
    expect(fromHeld.state.hiddenTargets).toEqual([]);
    expect(fromHeld.state.records[0]).toMatchObject({ phase: 'returning', reversible: true });
  });

  it('a held overlay gives way to the next transition', () => {
    // The office page's hero never became ready, and a post is opened from the page's grid.
    const { state, effects } = play(EMPTY, [
      ...TO_WAITING,
      target(OFFICE, HERO, false),
      { type: 'landed', recordId: 1, finished: true },
      { type: 'sourceRegistered', sourceId: 'cell-3', heroKey: POST },
      open({ sourceId: 'cell-3', kind: 'gridToPost', href: POST, heroKey: POST, pathname: OFFICE }),
      { type: 'sourceMeasured', recordId: 2, frame: CELL, window: WINDOW },
    ]);
    expect(effects.at(-2)).toEqual([{ kind: 'measureSource', recordId: 2 }]);
    // The one overlay is the post's now, so the hero it covered is shown.
    expect(state.overlay?.recordId).toBe(2);
    expect(state.hiddenTargets).toEqual([]);
    expect(state.records[0]).toMatchObject({ id: 1, phase: 'landed', reversible: true });
  });

  it('a way back whose overlay was taken ends with its wait', () => {
    const { state } = play(EMPTY, [
      ...TO_RETURNING,
      { type: 'sourceRegistered', sourceId: 'card-2', heroKey: '/office/other' },
      open({ sourceId: 'card-2', href: '/office/other', heroKey: '/office/other' }),
      { type: 'sourceMeasured', recordId: 2, frame: CARD, window: WINDOW },
    ]);
    expect(state.overlay?.recordId).toBe(2);
    expect(state.records.map((record) => [record.id, record.phase])).toEqual([
      [1, 'returning'],
      [2, 'measuring'],
    ]);

    const expired = heroReducer(state, { type: 'waitExpired', recordId: 1 });
    expect(expired.effects).toEqual([]);
    expect(expired.state.records.map((record) => record.id)).toEqual([2]);
    expect(expired.state.hiddenTargets).toEqual([]);
    // The overlay of the new transition is left alone.
    expect(expired.state.overlay).toBe(state.overlay);
  });

  it('a source that never says where it stands gives way, and its page opens as any page does', () => {
    // Pressed, and no measurement ever answered.
    const measuring = heroReducer(EMPTY, open()).state;
    const second = open({ sourceId: 'card-2', href: '/office/other', heroKey: '/office/other' });
    expect(heroReducer(measuring, second).state).toBe(measuring);

    const stalled = heroReducer(measuring, { type: 'stalled', recordId: 1 });
    // The page is not lost: it is pushed now, and its route keeps the navigator's own animation.
    expect(stalled.effects).toEqual([
      { kind: 'push', href: OFFICE },
      { kind: 'pageShow', heroKey: OFFICE },
      { kind: 'release', href: OFFICE },
    ]);
    expect(stalled.state.records).toEqual([]);
    // The next press is taken.
    expect(heroReducer(stalled.state, second).state.records).toHaveLength(1);
  });

  it('an overlay that was measured and never drawn gives way with its record', () => {
    const { state: measured } = play(EMPTY, [
      { type: 'sourceRegistered', sourceId: 'card-1', heroKey: OFFICE },
      open(),
      { type: 'sourceMeasured', recordId: 1, frame: CARD, window: WINDOW },
    ]);
    expect(measured.records[0]?.phase).toBe('measuring');
    const stalled = heroReducer(measured, { type: 'stalled', recordId: 1 });
    expect(stalled.effects).toEqual([
      { kind: 'push', href: OFFICE },
      { kind: 'fadeOverlay' },
      { kind: 'pageShow', heroKey: OFFICE },
      { kind: 'release', href: OFFICE },
    ]);
    expect(stalled.state.records).toEqual([]);
    expect(stalled.state.overlay?.phase).toBe('leaving');
    // A late report that the overlay was drawn pushes nothing again.
    const late = heroReducer(stalled.state, { type: 'pushed', recordId: 1 });
    expect(late.effects).toEqual([]);
    expect(late.state).toBe(stalled.state);
  });

  it('a path that never arrives gives the wait up, in every mode, and the next press is taken', () => {
    const second = open({ sourceId: 'card-2', href: '/office/other', heroKey: '/office/other' });
    const cases: readonly [string, HeroState, readonly HeroEffect[]][] = [
      [
        'overlay',
        play(EMPTY, TO_WAITING).state,
        [
          { kind: 'fadeOverlay' },
          { kind: 'pageShow', heroKey: OFFICE },
          { kind: 'release', href: OFFICE },
        ],
      ],
      [
        'crossfade',
        heroReducer(EMPTY, open({ reducedMotion: true })).state,
        [
          { kind: 'pageShow', heroKey: OFFICE },
          { kind: 'release', href: OFFICE },
        ],
      ],
      [
        'viewTransition',
        heroReducer(EMPTY, open({ viewTransitionsSupported: true })).state,
        [
          { kind: 'pageShow', heroKey: OFFICE },
          { kind: 'release', href: OFFICE },
        ],
      ],
    ];
    for (const [mode, waiting, effects] of cases) {
      expect(waiting.records[0], mode).toMatchObject({ mode, phase: 'waiting' });
      // Until it gives way, every other press is dropped.
      expect(heroReducer(waiting, second).state, mode).toBe(waiting);
      const stalled = heroReducer(waiting, { type: 'stalled', recordId: 1 });
      expect(stalled.effects, mode).toEqual(effects);
      expect(stalled.state.records, mode).toEqual([]);
      expect(stalled.state.hiddenTargets, mode).toEqual([]);
      const next = heroReducer(stalled.state, second);
      expect(next.state.records, mode).toHaveLength(1);
      expect(next.state.records[0]?.heroKey, mode).toBe('/office/other');
    }
  });

  it('a way back that never ends runs the back and drops its record', () => {
    const left = [
      { kind: 'pageShow', heroKey: OFFICE },
      { kind: 'release', href: OFFICE },
    ];
    // The overlay: the hero's measurement never answered, so nothing has gone back yet.
    const { state: asked } = play(EMPTY, [
      ...TO_LANDED,
      { type: 'back', recordId: 1, reducedMotion: false, window: WINDOW },
    ]);
    expect(asked.records[0]?.phase).toBe('returning');
    const stalled = heroReducer(asked, { type: 'stalled', recordId: 1 });
    expect(stalled.effects).toEqual([{ kind: 'callBack', recordId: 1 }, ...left]);
    expect(stalled.state.records).toEqual([]);

    // With its copy on the target: the copy fades, and the source and the target show again.
    const returning = play(EMPTY, TO_RETURNING).state;
    expect(returning.sources['card-1']?.hidden).toBe(true);
    const cut = heroReducer(returning, { type: 'stalled', recordId: 1 });
    expect(cut.effects).toEqual([
      { kind: 'callBack', recordId: 1 },
      { kind: 'fadeOverlay' },
      ...left,
    ]);
    expect(cut.state.records).toEqual([]);
    expect(cut.state.overlay?.phase).toBe('leaving');
    expect(cut.state.sources['card-1']?.hidden).toBe(false);
    expect(cut.state.hiddenTargets).toEqual([]);

    // The web's transition that never settled.
    const { state: web } = play(EMPTY, [
      open({ viewTransitionsSupported: true }),
      { type: 'viewTransitionDone', recordId: 1, direction: 'forward', nodeReturned: true },
      { type: 'back', recordId: 1, reducedMotion: false, window: WINDOW },
    ]);
    const webStalled = heroReducer(web, { type: 'stalled', recordId: 1 });
    expect(webStalled.effects).toEqual([{ kind: 'callBack', recordId: 1 }, ...left]);
    expect(webStalled.state.records).toEqual([]);
  });

  it('a record that is not waiting for anything is left as it is when told it stalled', () => {
    for (const events of [TO_FLYING, TO_LANDED]) {
      const { state } = play(EMPTY, events);
      const told = heroReducer(state, { type: 'stalled', recordId: 1 });
      expect(told.effects).toEqual([]);
      expect(told.state).toBe(state);
    }
    const unknown = heroReducer(EMPTY, { type: 'stalled', recordId: 7 });
    expect(unknown.state).toBe(EMPTY);
  });

  it('the registries keep the order of registration', () => {
    const { state } = play(EMPTY, [
      { type: 'sourceRegistered', sourceId: 'card-1', heroKey: OFFICE },
      { type: 'sourceRegistered', sourceId: 'card-2', heroKey: '/office/other' },
      // Registered again: it moves to the end.
      { type: 'sourceRegistered', sourceId: 'card-1', heroKey: '/office/third' },
      target(OFFICE, HERO, false),
    ]);
    expect(Object.entries(state.sources)).toEqual([
      ['card-2', { heroKey: '/office/other', frame: null, hidden: false }],
      ['card-1', { heroKey: '/office/third', frame: null, hidden: false }],
    ]);
    expect(state.targets).toEqual({ [OFFICE]: { kind: 'cardToPage', frame: HERO, ready: false } });

    const gone = play(state, [
      { type: 'sourceGone', sourceId: 'card-2' },
      { type: 'targetGone', heroKey: OFFICE },
    ]).state;
    expect(Object.keys(gone.sources)).toEqual(['card-1']);
    expect(gone.targets).toEqual({});
  });
});

describe('createHeroStore', () => {
  it('tells its listeners of a change, and only of a change', () => {
    const store = createHeroStore();
    let told = 0;
    const stop = store.subscribe(() => {
      told += 1;
    });

    expect(store.dispatch(open())).toEqual([{ kind: 'measureSource', recordId: 1 }]);
    expect(told).toBe(1);
    expect(store.getState().records).toHaveLength(1);

    // The second tap changes nothing, so nothing is told.
    const before = store.getState();
    expect(store.dispatch(open())).toEqual([]);
    expect(store.getState()).toBe(before);
    expect(told).toBe(1);

    stop();
    store.dispatch({ type: 'sourceRegistered', sourceId: 'card-1', heroKey: OFFICE });
    expect(told).toBe(1);
  });
});
