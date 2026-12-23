import { act, cleanup, render } from '@testing-library/react';
import { Profiler, useContext, useEffect } from 'react';
import type { JSX, ReactNode } from 'react';
import { BackHandler, View } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setViewport } from '@/test/render';

import { HeroContext, HeroTransitionProvider } from './provider';
import type { HeroRuntime } from './provider';
import { HeroSourceScope, HeroSourceView, useHeroSource } from './source';
import { HeroPage, HeroTarget } from './target';
import type { Frame, HeroKind, HeroSourceBinding } from './types';

const OFFICE = '/office/fixture-county-treasurer';
const POST = '/p/fixture-post';
const WINDOW = { width: 390, height: 844 };
const CARD: Frame = { x: 0, y: 100, width: 390, height: 487.5 };
const HERO: Frame = { x: 0, y: 48, width: 390, height: 231 };

const push = vi.fn<(href: string) => void>();
const release = vi.fn<(href: string) => void>();

/** What the mounted fixtures hand to the test: each source's binding by its name, and the provider's runtime. */
const handles: { bindings: Map<string, HeroSourceBinding>; runtime: HeroRuntime | null } = {
  bindings: new Map(),
  runtime: null,
};

type SourceProps = {
  name?: string;
  kind?: HeroKind;
  href?: string | undefined;
  testID?: string;
  /** False: the caller has nothing to hand the overlay. */
  hasContent?: boolean;
};

function Source(props: SourceProps): JSX.Element {
  const { name = 'only', kind = 'cardToPage', href = OFFICE, testID, hasContent = true } = props;
  const binding = useHeroSource({
    kind,
    href,
    content: hasContent ? <View testID="fixture.canvas" /> : null,
    ...(testID === undefined ? {} : { testID }),
  });
  useEffect(() => {
    handles.bindings.set(name, binding);
  });
  return (
    <HeroSourceView binding={binding}>
      <View testID={`fixture.card-${name}`} />
    </HeroSourceView>
  );
}

function Probe(): null {
  const runtime = useContext(HeroContext);
  useEffect(() => {
    handles.runtime = runtime;
  });
  return null;
}

function Provider(props: { pathname?: string; children: ReactNode }): JSX.Element {
  return (
    <HeroTransitionProvider
      push={push}
      release={release}
      pathname={props.pathname ?? '/'}
      viewTransitionsSupported={false}
      runViewTransition={() => Promise.resolve('skipped')}
    >
      <Probe />
      {props.children}
    </HeroTransitionProvider>
  );
}

function find(testID: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-testid="${testID}"]`);
}

function byTestId(testID: string): HTMLElement {
  const element = find(testID);
  if (element === null) throw new Error(`no element with the id ${testID}`);
  return element;
}

function runtime(): HeroRuntime {
  if (handles.runtime === null) throw new Error('no provider is mounted');
  return handles.runtime;
}

function binding(name = 'only'): HeroSourceBinding {
  const found = handles.bindings.get(name);
  if (found === undefined) throw new Error(`no source named ${name} is mounted`);
  return found;
}

/** Says where the page drew an element, for the measurement the transition asks for. */
function place(element: HTMLElement, frame: Frame): void {
  element.getBoundingClientRect = () => new DOMRect(frame.x, frame.y, frame.width, frame.height);
}

/** Lets a measurement come back: the page answers it on the next turn. */
function settle(): void {
  act(() => {
    vi.advanceTimersByTime(1);
  });
}

beforeEach(() => {
  setViewport(WINDOW.width, WINDOW.height);
  vi.useFakeTimers();
  handles.bindings.clear();
  handles.runtime = null;
  push.mockReset();
  release.mockReset();
  // The web's BackHandler only reports that it does nothing there.
  vi.spyOn(BackHandler, 'addEventListener').mockImplementation(() => ({ remove: () => undefined }));
});

afterEach(() => {
  // Unmounting can start a fade: on the real clock it would outlive the test environment.
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useHeroSource', () => {
  it('a card source needs a scope', () => {
    const view = render(
      <Provider>
        <View testID="fixture.root">
          <Source />
        </View>
      </Provider>,
    );
    // Outside a scope the card is drawn as it is, and its tap navigates plainly.
    expect(binding().enabled).toBe(false);
    expect(byTestId('fixture.card-only').parentElement).toBe(byTestId('fixture.root'));
    expect(runtime().getState().sources).toEqual({});
    let taken = true;
    act(() => {
      taken = binding().open();
    });
    expect(taken).toBe(false);
    expect(runtime().getState().records).toEqual([]);

    view.rerender(
      <Provider>
        <HeroSourceScope testID="fixture.card-hero">
          <Source />
        </HeroSourceScope>
      </Provider>,
    );
    expect(binding().enabled).toBe(true);
    act(() => {
      taken = binding().open();
    });
    expect(taken).toBe(true);
    expect(runtime().getState().records).toMatchObject([
      { kind: 'cardToPage', href: OFFICE, heroKey: OFFICE, fromPathname: '/', mode: 'overlay' },
    ]);
  });

  it('a source with nothing to draw, or with no page of its kind, is not enabled', () => {
    render(
      <Provider>
        <HeroSourceScope testID="fixture.card-hero">
          <Source name="empty" hasContent={false} />
          <Source name="deadline" href={`${OFFICE}#filing`} />
          <Source name="filing" href="/c/fixture-candidate" />
          <Source name="queried" href={`${OFFICE}?issue=housing`} />
        </HeroSourceScope>
      </Provider>,
    );
    expect(binding('empty').enabled).toBe(false);
    expect(binding('deadline').enabled).toBe(false);
    expect(binding('filing').enabled).toBe(false);
    // The query is dropped from the key and kept in what is pushed.
    expect(binding('queried').enabled).toBe(true);
    act(() => {
      binding('queried').open();
    });
    expect(runtime().getState().records).toMatchObject([
      { href: `${OFFICE}?issue=housing`, heroKey: OFFICE },
    ]);
  });

  it('a modified press is not taken', () => {
    render(
      <Provider>
        <HeroSourceScope testID="fixture.card-hero">
          <Source />
        </HeroSourceScope>
      </Provider>,
    );
    const before = runtime().getState();
    const answers: boolean[] = [];
    act(() => {
      // The link's own: a new tab, a new window, a download, the middle button.
      answers.push(binding().open({ nativeEvent: { metaKey: true } }));
      answers.push(binding().open({ nativeEvent: { button: 1 } }));
      answers.push(binding().open({ nativeEvent: { ctrlKey: true } }));
      answers.push(binding().open({ nativeEvent: { shiftKey: true } }));
      answers.push(binding().open({ nativeEvent: { altKey: true } }));
    });
    expect(answers).toEqual([false, false, false, false, false]);
    expect(runtime().getState()).toBe(before);

    // A plain press with the first button is taken.
    act(() => {
      answers.push(binding().open({ nativeEvent: { metaKey: false, button: 0 } }));
    });
    expect(answers.at(-1)).toBe(true);
    expect(runtime().getState().records).toHaveLength(1);

    // A phone's press carries a touch, which says nothing of a key or a button: it is taken too.
    act(() => {
      answers.push(binding().open({ nativeEvent: { pageX: 12, pageY: 340, touches: [] } }));
    });
    expect(answers.at(-1)).toBe(true);
  });

  it("the scope's testID goes on the wrapper", () => {
    render(
      <Provider>
        <HeroSourceScope testID="fixture.card-hero">
          {/* A card has no id of its own to give. */}
          <Source testID="fixture.ignored" />
        </HeroSourceScope>
      </Provider>,
    );
    const wrapper = byTestId('fixture.card-hero');
    expect(byTestId('fixture.card-only').parentElement).toBe(wrapper);
    expect(find('fixture.ignored')).toBeNull();
    // The wrapper adds nothing of its own to what it wraps.
    expect(wrapper.style.opacity).toBe('');
    expect(wrapper.style.margin).toBe('');
    expect(wrapper.style.backgroundColor).toBe('');
  });

  it('a grid source needs no scope and takes its own testID', () => {
    render(
      <Provider>
        <Source kind="gridToPost" href={POST} testID="fixture.cell-hero" />
      </Provider>,
    );
    expect(binding().enabled).toBe(true);
    expect(byTestId('fixture.card-only').parentElement).toBe(byTestId('fixture.cell-hero'));
    act(() => {
      binding().open();
    });
    expect(runtime().getState().records).toMatchObject([{ kind: 'gridToPost', heroKey: POST }]);
  });

  it('a source registers under its key and re-registers when the key changes', () => {
    const view = render(
      <Provider>
        <HeroSourceScope testID="fixture.card-hero">
          <Source />
        </HeroSourceScope>
      </Provider>,
    );
    const first = Object.entries(runtime().getState().sources);
    expect(first).toHaveLength(1);
    expect(first[0]?.[1]).toEqual({ heroKey: OFFICE, frame: null, hidden: false });
    const sourceId = first[0]?.[0];

    // The list gives the cell another office.
    view.rerender(
      <Provider>
        <HeroSourceScope testID="fixture.card-hero">
          <Source href="/office/fixture-city-clerk" />
        </HeroSourceScope>
      </Provider>,
    );
    expect(Object.entries(runtime().getState().sources)).toEqual([
      [sourceId, { heroKey: '/office/fixture-city-clerk', frame: null, hidden: false }],
    ]);

    // Then an item that is no office card: nothing stays registered.
    view.rerender(
      <Provider>
        <HeroSourceScope testID="fixture.card-hero">
          <Source href="/c/fixture-candidate" />
        </HeroSourceScope>
      </Provider>,
    );
    expect(runtime().getState().sources).toEqual({});

    view.rerender(
      <Provider>
        <HeroSourceScope testID="fixture.card-hero">
          <Source />
        </HeroSourceScope>
      </Provider>,
    );
    expect(Object.keys(runtime().getState().sources)).toEqual([sourceId]);
    view.rerender(<Provider>{null}</Provider>);
    expect(runtime().getState().sources).toEqual({});
  });

  it('only the hidden source re-renders', () => {
    const names = Array.from({ length: 50 }, (_, index) => `office-${String(index)}`);
    const renders = new Map<string, number>();
    const count = (name: string): void => {
      renders.set(name, (renders.get(name) ?? 0) + 1);
    };
    const pressed = 'office-17';
    const key = `/office/fixture-${pressed}`;
    function Feed(props: { pathname: string; page: boolean }): JSX.Element {
      return (
        <Provider pathname={props.pathname}>
          <HeroSourceScope testID="fixture.card-hero">
            {names.map((name) => (
              <Profiler key={name} id={name} onRender={count}>
                <Source name={name} href={`/office/fixture-${name}`} />
              </Profiler>
            ))}
          </HeroSourceScope>
          {props.page ? (
            <HeroPage heroKey={key}>
              <HeroTarget kind="cardToPage" heroKey={key} ready={true} testID="fixture.hero">
                <View />
              </HeroTarget>
            </HeroPage>
          ) : null}
        </Provider>
      );
    }
    const wrapperOf = (name: string): HTMLElement => {
      const wrapper = byTestId(`fixture.card-${name}`).parentElement;
      if (wrapper === null) throw new Error('the card has no wrapper');
      return wrapper;
    };
    const dispatch = (event: Parameters<HeroRuntime['dispatch']>[0]): void => {
      act(() => {
        runtime().dispatch(event);
      });
    };

    // Forward: the card is pressed, its page arrives and the flight lands.
    const view = render(<Feed pathname="/" page={false} />);
    place(wrapperOf(pressed), CARD);
    act(() => {
      binding(pressed).open();
    });
    settle();
    view.rerender(<Feed pathname={key} page />);
    place(byTestId('fixture.hero'), HERO);
    settle();
    dispatch({ type: 'landed', recordId: 1, finished: true });
    // Back: the hero is measured and the overlay stands on it. The card is out of sight from
    // here on, and no other card was drawn again.
    renders.clear();
    dispatch({ type: 'back', recordId: 1, reducedMotion: false, window: WINDOW });
    settle();
    expect(wrapperOf(pressed).style.opacity).toBe('0');
    expect([...renders.entries()]).toEqual([[pressed, 1]]);
    expect(wrapperOf('office-16').style.opacity).toBe('');
    // The feed returns and the card is measured again.
    view.rerender(<Feed pathname="/" page={false} />);
    place(wrapperOf(pressed), CARD);
    expect(wrapperOf(pressed).style.opacity).toBe('0');

    renders.clear();
    settle();
    // The card says where it stands once more on the next frame, and it is the same place.
    act(() => {
      vi.advanceTimersByTime(17);
    });
    settle();
    // The overlay flies home over the hidden card, and no card was drawn again.
    expect(runtime().getState().overlay?.phase).toBe('flying');
    expect(wrapperOf(pressed).style.opacity).toBe('0');
    expect([...renders.entries()]).toEqual([]);
    expect(wrapperOf('office-16').style.opacity).toBe('');

    renders.clear();
    dispatch({ type: 'landed', recordId: 1, finished: true });
    expect(wrapperOf(pressed).style.opacity).toBe('');
    expect([...renders.entries()]).toEqual([[pressed, 1]]);
  });
});
