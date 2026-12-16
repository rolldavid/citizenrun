import { describe, expect, it } from 'vitest';

// MO-feed-enter has no preset: it is the rule that a feed item and its canvas are whole in their
// first frame. Each file a feed item is drawn by is read as text and must name no entering motion.
// The photo fade, the meters' fill and the figure's rise live in files of their own, which are not
// read here; neither is the "New posts" pill, which is no feed item and rises in over the feed.

const SCANNED = [
  'card-shell',
  'office-card',
  'deadline-card',
  'filing-card',
  'spotlight-carousel',
  'prompt-card',
  'post-card',
  'repost-header',
  'suggested-follows',
  'feed-end',
  'get-app-card',
  'deadline-ledger',
  'list',
] as const;

// Read as text: a component file loaded as a module would be the component, not its source.
const SOURCES = import.meta.glob(
  [
    './components/card-shell.tsx',
    './components/office-card.tsx',
    './components/deadline-card.tsx',
    './components/filing-card.tsx',
    './components/spotlight-carousel.tsx',
    './components/prompt-card.tsx',
    './components/post-card.tsx',
    './components/repost-header.tsx',
    './components/suggested-follows.tsx',
    './components/feed-end.tsx',
    './components/get-app-card.tsx',
    './components/deadline-ledger.tsx',
    './components/list.tsx',
  ],
  { query: '?raw', import: 'default', eager: true },
);

const ENTERING =
  /(FadeIn|FadeOut|SlideIn|SlideOut|ZoomIn|BounceIn|FlipIn|LightSpeedIn|PinwheelIn|RollIn|RotateIn|StretchIn)\w*|LinearTransition|LayoutAnimation|\bentering=|\bexiting=|\blayout=\{|\buseRise\(|\buseFade\(|\buseStagger\(/;

describe('MO-feed-enter', () => {
  it('reads every file a feed item is drawn by', () => {
    expect(Object.keys(SOURCES).sort()).toEqual(
      SCANNED.map((name) => `./components/${name}.tsx`).sort(),
    );
  });

  it('the pattern knows an entering motion', () => {
    expect(ENTERING.test('<Animated.View entering={FadeInUp}>')).toBe(true);
    expect(ENTERING.test('const rise = useRise(shown, 8, 120);')).toBe(true);
    expect(ENTERING.test('<Animated.View layout={LinearTransition}>')).toBe(true);
    expect(ENTERING.test('const press = usePressMotion("control", pressed);')).toBe(false);
  });

  describe.each(SCANNED)('%s.tsx', (name) => {
    it('has no entering motion', () => {
      const source = SOURCES[`./components/${name}.tsx`];
      expect(source).toBeTypeOf('string');
      expect(source?.match(ENTERING)?.[0]).toBeUndefined();
    });
  });
});
