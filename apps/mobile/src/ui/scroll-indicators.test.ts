import { describe, expect, it } from 'vitest';

// No scroller of the app draws a scroll indicator. On the web one rule of the shell's stylesheet
// says so for every element (NO_SCROLLBAR_CSS, tested with it); a phone has no such rule, so every
// scroller says it itself. The sources are read as text: importing a screen would load the app.
const sources = {
  ...import.meta.glob('../**/*.tsx', { query: '?raw', import: 'default', eager: true }),
  ...import.meta.glob('../../app/**/*.tsx', {
    query: '?raw',
    import: 'default',
    eager: true,
  }),
};

/** Every element that scrolls: React Native's own, the lists over them, and their animated forms. */
const SCROLLER =
  /<(Animated\.ScrollView|Animated\.FlatList|ScrollView|FlashList|FlatList|SectionList|AnimatedGestureScrollView|GestureScrollView)\b/g;

/** The opening tags of the scrollers a source draws, each from its `<` to the `>` that closes it. */
function scrollerTags(source: string): string[] {
  const tags: string[] = [];
  for (const match of source.matchAll(SCROLLER)) {
    let depth = 0;
    let end = match.index + match[0].length;
    for (; end < source.length; end += 1) {
      const char = source[end];
      if (char === '{') depth += 1;
      else if (char === '}') depth -= 1;
      else if (char === '>' && depth === 0) break;
    }
    tags.push(source.slice(match.index, end + 1));
  }
  return tags;
}

/** What a scroller's tag has to say, by the axis it scrolls on. */
function required(tag: string): string {
  return /\bhorizontal(=\{true\})?[\s/>]/.test(tag)
    ? 'showsHorizontalScrollIndicator={false}'
    : 'showsVerticalScrollIndicator={false}';
}

describe('scroll indicators', () => {
  const drawn = Object.entries(sources).filter(([file]) => !file.includes('.test.'));

  it('reads the app', () => {
    // The glob found the sources: the screen's own scroll area and the list are among them.
    const files = drawn.map(([file]) => file);
    expect(files).toContain('./components/screen.tsx');
    expect(files).toContain('./components/list.tsx');
    expect(files.some((file) => file.startsWith('../features/'))).toBe(true);
    expect(drawn.flatMap(([, source]) => scrollerTags(source)).length).toBeGreaterThan(30);
  });

  it('every scroller hides its indicator', () => {
    const shown = drawn.flatMap(([file, source]) =>
      scrollerTags(source)
        .filter((tag) => !tag.includes(required(tag)))
        .map((tag) => `${file}: ${tag.split('\n')[0] ?? ''} lacks ${required(tag)}`),
    );
    expect(shown).toEqual([]);
  });

  it('no scroller turns an indicator on', () => {
    const on = drawn
      .filter(([, source]) =>
        /shows(Vertical|Horizontal)ScrollIndicator=\{(?!false\})/.test(source),
      )
      .map(([file]) => file);
    expect(on).toEqual([]);
  });

  it('finds a scroller that shows one', () => {
    const vertical = scrollerTags(
      '<View><ScrollView style={{ flex: 1 }}>{rows}</ScrollView></View>',
    );
    expect(vertical).toEqual(['<ScrollView style={{ flex: 1 }}>']);
    expect(vertical.map(required)).toEqual(['showsVerticalScrollIndicator={false}']);
    const [pager = ''] = scrollerTags(
      '<ScrollView\n  horizontal={true}\n  onScroll={(event) => { on(event); }}\n>',
    );
    expect(required(pager)).toBe('showsHorizontalScrollIndicator={false}');
    expect(pager.endsWith('}\n>')).toBe(true);
  });
});
