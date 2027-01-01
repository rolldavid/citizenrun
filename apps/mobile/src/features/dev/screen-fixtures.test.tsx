import {
  BRAND,
  capitalized,
  createI18n,
  firstSentence,
  formatDate,
  formatInstant,
  linkify,
  localDateTimeIn,
} from '@citizenrun/shared';
import { cleanup } from '@testing-library/react';
import type { PostProcessorModule } from 'i18next';
import { isValidElement } from 'react';
import type { JSX, ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { loadOnDemandPages } from '@/conventions/testing/render-registry';
import { SCREEN_FIXTURES } from '@/features/dev/screen-fixtures';
import { loadExploreMapParts } from '@/features/explore';
import { loadTrackRecordParts } from '@/features/track-record';
import { loadPersonFunding, loadPersonRecord } from '@/features/profile';
import { renderWithProviders, setViewport } from '@/test/render';
import { avatarInitials } from '@/ui/components/avatar';
import { loadGestureParts } from '@/ui/components/gesture-parts-loader';
import { sourceDomain } from '@/ui/present';
import { ACCOUNT } from '@/ui/shells/viewer.fixtures';

import { FixtureView } from './screens/fixture-screen';

// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// A drawing of the app loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

// TEST-i18n `pseudo-locale renders`: every screen fixture, drawn in a pseudo-locale, shows no text
// that did not come through t(). The whole document is read, so a sheet or dialog drawn in a portal
// outside the render container is judged too. A canvas sets each of its strings as lines of its
// own, wrapped and cut to fit, so its lines are judged a string at a time.

/** A pseudo-locale string: 40% longer and bracketed, so text that escaped t() stands out. */
function pseudo(value: string): string {
  return '[' + value + '~'.repeat(Math.ceil(value.length * 0.4)) + ']';
}

const PSEUDO: PostProcessorModule = {
  type: 'postProcessor',
  name: 'pseudo',
  process: (value: string) => pseudo(value),
};

/** The test's own instance with the pseudo post-processor; the app's instance is never touched. */
const pseudoInstance = createI18n();
pseudoInstance.use(PSEUDO);
pseudoInstance.options.postProcess = ['pseudo'];

const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;

const LETTER = /\p{L}/u;
const BRACKETED = /^\[[\s\S]*\]$/u;
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
/** What a canvas ends a line with when it cuts it to fit. */
const CUT = '…';

/**
 * Where the bracket that opens the text is closed: the index of its matching close, -1 when it is
 * never closed, and null for text that opens with no bracket.
 */
function bracketEnd(text: string): number | null {
  if (!text.startsWith('[')) {
    return null;
  }
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '[') {
      depth += 1;
    } else if (character === ']') {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }
  return -1;
}

/**
 * True when the text is one pseudo string: it opens with a bracket whose matching close is its last
 * character. "[A~] typed [B~]" is not, so text typed by hand between two strings is never accepted.
 */
function whollyBracketed(text: string): boolean {
  return bracketEnd(text) === text.length - 1;
}

/** The canvas a text node is a line of: the drawing around the svg `text` element that holds it. */
function canvasOf(node: Node): Element | null {
  const line = node.parentElement;
  if (line === null || line.namespaceURI !== SVG_NAMESPACE || line.localName !== 'text') {
    return null;
  }
  return line.closest('svg');
}

/**
 * How many lines of a canvas, from `start`, are one pseudo string: the lines it was wrapped into,
 * up to the one that closes its bracket, or the one it was cut at with its bracket still open.
 * Null when the lines there are no such string: text before the bracket, or after its close.
 */
function translatedLines(lines: readonly string[], start: number): number | null {
  let joined = '';
  for (let end = start; end < lines.length; end += 1) {
    const line = lines[end] ?? '';
    joined = end === start ? line : `${joined} ${line}`;
    const closed = bracketEnd(joined);
    if (closed === null) {
      return null;
    }
    if (closed !== -1) {
      return closed === joined.length - 1 ? end - start + 1 : null;
    }
    if (line.endsWith(CUT)) {
      return end - start + 1;
    }
  }
  return null;
}

/**
 * How many lines of a canvas, from `start`, are one of the fixture's own strings: the lines it was
 * wrapped into, whole, or cut after its first words. The longest such run; null when there is none.
 */
function dataLines(
  lines: readonly string[],
  start: number,
  data: ReadonlySet<string>,
): number | null {
  let joined = '';
  let longest: number | null = null;
  for (let end = start; end < lines.length; end += 1) {
    const line = lines[end] ?? '';
    joined = end === start ? line : `${joined} ${line}`;
    const stem = line.endsWith(CUT) ? joined.slice(0, -CUT.length).trimEnd() : null;
    const cutFrom =
      stem !== null &&
      stem !== '' &&
      [...data].some((value) => value.length > stem.length && value.startsWith(stem));
    if (data.has(joined) || cutFrom) {
      longest = end - start + 1;
    }
  }
  return longest;
}

/**
 * The lines of one canvas that are neither translated nor the fixture's data. A canvas wraps a
 * string at its spaces into lines of their own and ends a line it cuts with an ellipsis, so its
 * lines are read a string at a time: the lines of one pseudo string joined, then the lines of one
 * of the fixture's strings joined. A line that belongs to neither is reported when it holds a letter.
 */
function untranslatedCanvasLines(lines: readonly string[], data: ReadonlySet<string>): string[] {
  // A canvas sets a string with every run of white space as one space.
  const written = new Set([...data].map((value) => value.replace(/\s+/gu, ' ').trim()));
  const found: string[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? '';
    const run = translatedLines(lines, index) ?? dataLines(lines, index, written);
    if (run === null && LETTER.test(line)) {
      found.push(line);
    }
    index += run ?? 1;
  }
  return found;
}

/**
 * The text under an element without its text nodes that are wholly one of the `data` strings, or
 * wholly one pseudo string of their own (a source named under a sentence).
 */
function textBesideData(element: Element, data: ReadonlySet<string>): string {
  let text = '';
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const value = node.textContent ?? '';
    if (!data.has(value.trim()) && !whollyBracketed(value.trim())) {
      text += value;
    }
  }
  return text;
}

/**
 * True when the text node is a part of one translated sentence that tags split into several nodes
 * (a link inside a sentence): an element around it holds the whole sentence as one pseudo string,
 * once the fixture's own data drawn in the same text (a quoted comment under the sentence) is left out.
 */
function insideTranslatedSentence(node: Node, root: Node, data: ReadonlySet<string>): boolean {
  for (let element = node.parentElement; element !== null; element = element.parentElement) {
    if (whollyBracketed(textBesideData(element, data).trim())) {
      return true;
    }
    if (element === root) {
      return false;
    }
  }
  return false;
}

/** Between two facts on one line, as a handle and an age are drawn. */
const FACT_SEPARATOR = ' · ';

/** True when each line of the text is wholly translated, one of the `data` strings, or facts of both. */
function linesOfData(text: string, data: ReadonlySet<string>): boolean {
  const lines = text.split('\n').map((line) => line.trim());
  return (
    lines.length > 1 &&
    lines.every((line) => whollyBracketed(line) || data.has(line) || factsOfData(line, data))
  );
}

/** True when the text is facts on one line, each wholly translated or one of the `data` strings. */
function factsOfData(text: string, data: ReadonlySet<string>): boolean {
  const facts = text.split(FACT_SEPARATOR).map((fact) => fact.trim());
  return facts.length > 1 && facts.every((fact) => whollyBracketed(fact) || data.has(fact));
}

/**
 * Every text node under the root that holds a letter, is not wholly bracketed, is not a part of a
 * bracketed sentence and is not one of the `data` strings (the fixture's own values: a name, a bio, an
 * email address, the brand's name). The lines of a canvas are judged together, a string at a time.
 */
function untranslatedText(root: Node, data: ReadonlySet<string> = new Set()): string[] {
  const found: string[] = [];
  const canvases = new Map<Element, string[]>();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = (node.textContent ?? '').trim();
    const canvas = canvasOf(node);
    if (canvas !== null) {
      if (text !== '') {
        canvases.set(canvas, [...(canvases.get(canvas) ?? []), text]);
      }
      continue;
    }
    if (
      LETTER.test(text) &&
      !BRACKETED.test(text) &&
      !data.has(text) &&
      !factsOfData(text, data) &&
      !linesOfData(text, data) &&
      !insideTranslatedSentence(node, root, data)
    ) {
      found.push(text);
    }
  }
  for (const lines of canvases.values()) {
    found.push(...untranslatedCanvasLines(lines, data));
  }
  return found;
}

/** The lines an address suggestion's row draws its label as: up to its first ', ', and the rest. */
function suggestionRowLines(label: string): string[] {
  const at = label.indexOf(', ');
  return at === -1 ? [label] : [label.slice(0, at), label.slice(at + 2)];
}

/** The fields that hold a source's own words, which a tile begins with a capital. */
const SOURCE_WORDS = ['whereToFile', 'payChangeNote'] as const;

/** What every root layout fixture is drawn around: Explore, with its grid. */
const UNDER_ROOT_LAYOUT = { screen: 'explore', fixture: 'exploreGrid' } as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** An instant as the API writes one, `2027-03-05T14:04:00.000Z`. */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/u;

/** True for an IANA zone name Intl knows, `America/New_York`. */
function isZoneName(value: string): boolean {
  if (!/^[A-Za-z_]+\/[A-Za-z_/+-]+$/u.test(value)) {
    return false;
  }
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/**
 * The strings a fixture carries as data: every string in the props its entry draws the view with,
 * the initials an avatar draws from a person's name and handle (or name alone), a handle written
 * with its at sign, the domain of every https URL, every instant of the fixture as L-format-instant
 * writes it in each zone the fixture names, the letters of a chat's title and the day of its row, the two lines an address suggestion's label is drawn as,
 * a source's words as a tile begins them, and the brand's name. A root layout fixture carries the data of the Explore it is drawn around as well.
 */
function fixtureData(screen: string, fixture: string): Set<string> {
  const data = new Set<string>([BRAND.displayName]);
  const entry = Object.hasOwn(SCREEN_FIXTURES, screen) ? SCREEN_FIXTURES[screen] : undefined;
  const element: ReactElement | null = entry?.render(fixture) ?? null;
  const seen = new Set<object>();
  const instants = new Set<string>();
  const zones = new Set<string>();
  const visit = (value: unknown): void => {
    if (typeof value === 'string') {
      data.add(value.trim());
      if (INSTANT.test(value)) {
        instants.add(value);
      } else if (isZoneName(value)) {
        zones.add(value);
      }
      // A link drawn as its website's domain shows the fixture's own URL in another form.
      const domain = sourceDomain(value);
      if (domain !== null) {
        data.add(domain);
      }
      // A text of several lines drawn line by line, as a reply is: each line is a text of its own.
      for (const line of value.split('\n')) {
        data.add(line.trim());
      }
      // A caption or a bio drawn with its links: each run of words and each link is a text of its own.
      for (const segment of linkify(value)) {
        data.add(segment.value.trim());
      }
      return;
    }
    if (!isRecord(value) || seen.has(value)) {
      return;
    }
    seen.add(value);
    // What a person had begun to write is asked for as the bar is drawn.
    const readDraft = value['readDraft'];
    if (typeof readDraft === 'function') {
      visit((readDraft as () => unknown)());
    }
    const name = value['name'];
    const handle = Object.hasOwn(value, 'handle') ? value['handle'] : null;
    if (
      (typeof name === 'string' || name === null) &&
      (typeof handle === 'string' || handle === null)
    ) {
      // A person summary (an office holder, a candidate) has a name and no handle; its avatar's
      // initials come from the name alone.
      data.add(avatarInitials(name, handle));
      if (typeof handle === 'string') {
        data.add(`@${handle}`);
      }
    }
    // A chat has a title, whose letters stand where it has no picture.
    if (typeof value['title'] === 'string' && typeof value['activityAt'] === 'string') {
      data.add(avatarInitials(value['title'], null));
    }
    // An invitation names a group, which has no picture but its letters.
    if (typeof value['groupName'] === 'string') {
      data.add(avatarInitials(value['groupName'], null));
    }
    // The winners of an election are a list of names, each drawn with the avatar of its name alone.
    const names = value['names'];
    for (const winner of Array.isArray(names) ? (names as unknown[]) : []) {
      if (typeof winner === 'string') {
        data.add(avatarInitials(winner, null));
      }
    }
    // A shared account has its handle as the part of an address.
    const slug = Object.hasOwn(value, 'slug') ? value['slug'] : null;
    if (value['kind'] === 'user' && typeof slug === 'string') data.add(`@${slug}`);
    // A tag of a user draws its avatar from its label and its handle.
    const label = value['label'];
    if (typeof label === 'string' && (typeof handle === 'string' || handle === null)) {
      data.add(avatarInitials(label, handle));
    }
    // A tile draws a source's words with a capital at their start: whole, or their first sentence.
    for (const field of SOURCE_WORDS) {
      const said = value[field];
      if (typeof said === 'string') {
        data.add(capitalized(said));
        data.add(firstSentence(capitalized(said)));
      }
    }
    // An address suggestion's row shows its label as two lines: up to the first comma, and the rest.
    const suggestions = value['suggestions'];
    const offered: unknown = isRecord(suggestions) ? suggestions['items'] : null;
    for (const suggestion of Array.isArray(offered) ? (offered as unknown[]) : []) {
      const label = isRecord(suggestion) ? suggestion['label'] : null;
      for (const line of typeof label === 'string' ? suggestionRowLines(label) : []) {
        data.add(line.trim());
      }
    }
    for (const child of Object.values(value)) {
      visit(child);
    }
  };
  if (element !== null && isValidElement(element)) {
    visit(element.props);
  }
  // A time drawn from one of the fixture's instants (an Activity row's time) is its data in another form.
  for (const iso of instants) {
    for (const zone of zones) {
      for (const style of ['time', 'dateTime'] as const) {
        data.add(formatInstant(iso, zone, pseudoInstance.language, style).trim());
      }
      // The day of a chat of this week is a weekday, and before that a date.
      const { date: day } = localDateTimeIn(zone, new Date(iso));
      data.add(
        new Intl.DateTimeFormat(pseudoInstance.language, {
          weekday: 'long',
          timeZone: 'UTC',
        }).format(new Date(`${day}T12:00:00.000Z`)),
      );
      // A day of an earlier year has its year.
      for (const style of ['short', 'medium'] as const) {
        data.add(formatDate(day, pseudoInstance.language, style));
      }
    }
  }
  // The shell drawn round a screen names the person of its own fixture.
  if (screen !== 'root-layout' && SCREEN_FIXTURES[screen]?.shell?.mode === 'app') {
    visit(ACCOUNT);
  }
  if (screen === 'root-layout') {
    for (const value of fixtureData(UNDER_ROOT_LAYOUT.screen, UNDER_ROOT_LAYOUT.fixture)) {
      data.add(value);
    }
  }
  return data;
}

/** Draws an element and returns the text of the whole document outside t() and outside `data`. */
function drawnText(element: ReactElement, data: ReadonlySet<string>): string[] {
  const { unmount } = renderWithProviders(element, { i18n: pseudoInstance });
  expect(document.body.textContent).not.toBe('');
  const found = untranslatedText(document.body, data);
  unmount();
  return found;
}

/** Draws one pair at a phone width and at a desktop width, and returns any text outside t(). */
function escapedText(screen: string, fixture: string): string[] {
  const data = fixtureData(screen, fixture);
  const found: string[] = [];
  for (const [width, height] of [COMPACT, EXPANDED]) {
    setViewport(width, height);
    found.push(...drawnText(<FixtureView screen={screen} fixture={fixture} />, data));
  }
  return found;
}

/** Text drawn in a portal on the document's body, outside the render container, as a sheet is. */
function InPortal({ text }: { text: string }): JSX.Element {
  return createPortal(<p>{text}</p>, document.body);
}

const PAIRS = Object.entries(SCREEN_FIXTURES).flatMap(([screen, entry]) =>
  entry.fixtures.map((fixture) => [screen, fixture] as const),
);

beforeAll(async () => {
  // The map and the parts drawn with the gesture library are chunks of their own: loaded before the
  // first screen asks for them, so no load is still running when the file ends.
  await loadGestureParts();
  await loadExploreMapParts();
  // The person page's Funding and Record blocks load on demand too.
  await loadPersonFunding();
  await loadPersonRecord();
  await loadTrackRecordParts();
  // What draws a loaded post, person, office and account loads on demand as well.
  await loadOnDemandPages();
});

afterEach(() => {
  cleanup();
});

describe('pseudo-locale renders', () => {
  it('the pseudo-locale brackets and lengthens a translated string', () => {
    expect(pseudoInstance.t('common:ui.retry')).toBe('[Try again~~~~]');
  });

  it('finds text that did not come through t()', () => {
    const container = document.createElement('div');
    container.innerHTML = '<p>[Translated~~~]</p><p>Typed by hand</p><p>42</p>';
    expect(untranslatedText(container)).toEqual(['Typed by hand']);
  });

  it('finds text that did not come through t() in a portal outside the render container', () => {
    expect(drawnText(<InPortal text="Typed by hand" />, new Set())).toEqual(['Typed by hand']);
    expect(drawnText(<InPortal text="[Translated~~~]" />, new Set())).toEqual([]);
  });

  it('accepts the parts of one translated sentence that link tags split', () => {
    const container = document.createElement('div');
    container.innerHTML =
      '<p>[By tapping Agree you accept the <a>Terms</a>, and you have read the <a>Privacy policy</a>.~~~]</p>';
    expect(untranslatedText(container)).toEqual([]);
  });

  it('finds a link typed by hand between two translated strings', () => {
    const container = document.createElement('div');
    container.innerHTML = '<p>[Read the~~] <a>Terms</a> [today~~]</p>';
    expect(untranslatedText(container)).toEqual(['Terms']);
  });

  it('reads the lines a canvas wraps one translated string into as that string', () => {
    const container = document.createElement('div');
    container.innerHTML =
      '<svg><text>[Fixture County,</text><text>ZZ~~~~~~~~]</text><text>$52,900</text>' +
      '<text>[a year~~~]</text></svg>';
    expect(untranslatedText(container)).toEqual([]);
    // A translated string cut to fit ends with an ellipsis and its bracket still open.
    container.innerHTML =
      '<svg><text>[Election Apr 6, 2027~…</text><text>[Fixture Soil and Water</text>' +
      '<text>Conservation District,…</text></svg>';
    expect(untranslatedText(container)).toEqual([]);
  });

  it("reads the lines a canvas wraps one of the fixture's strings into as that string", () => {
    const container = document.createElement('div');
    const data = new Set(['County Treasurer', 'Soil and Water Conservation District Supervisor']);
    container.innerHTML = '<svg><text>County</text><text>Treasurer</text></svg>';
    expect(untranslatedText(container, data)).toEqual([]);
    // Cut to fit: the first words of the fixture's string, then an ellipsis.
    container.innerHTML = '<svg><text>Soil and Water</text><text>Conservation…</text></svg>';
    expect(untranslatedText(container, data)).toEqual([]);
    // The longest run is the string: a first line that is data by itself does not end it.
    container.innerHTML = '<svg><text>County</text><text>Treasurer</text></svg>';
    expect(untranslatedText(container, new Set([...data, 'County']))).toEqual([]);
    // Without the fixture's string the same lines are text of no source.
    expect(untranslatedText(container)).toEqual(['County', 'Treasurer']);
  });

  it('finds text typed by hand in a canvas', () => {
    const container = document.createElement('div');
    const data = new Set(['County Treasurer']);
    container.innerHTML =
      '<svg><text>County</text><text>Treasurer</text><text>Typed by hand</text>' +
      '<text>[Translated~~~]</text><text>Cut by hand…</text><text>42</text></svg>';
    expect(untranslatedText(container, data)).toEqual(['Typed by hand', 'Cut by hand…']);
    // Text before a pseudo string, after its close, or after a cut one is not a part of it.
    container.innerHTML =
      '<svg><text>Typed [Translated~~~]</text><text>[Translated~~~] typed</text>' +
      '<text>[Election Apr 6~…</text><text>typed</text></svg>';
    expect(untranslatedText(container)).toEqual([
      'Typed [Translated~~~]',
      '[Translated~~~] typed',
      'typed',
    ]);
    // Lines are joined inside one canvas only, and never outside one.
    container.innerHTML =
      '<svg><text>County</text></svg><svg><text>Treasurer</text></svg>' +
      '<p>[Fixture County,</p><p>ZZ~~~~]</p><p>County</p><p>Treasurer</p>';
    expect(untranslatedText(container, data)).toEqual([
      '[Fixture County,',
      'ZZ~~~~]',
      'County',
      'Treasurer',
      'County',
      'Treasurer',
    ]);
  });

  it('accepts a sentence in parts with a second translated string under it, and nothing typed', () => {
    const container = document.createElement('div');
    const data = new Set(['Fixture Treasurer']);
    const sentence = '[The government of <b>Fixture Treasurer</b> ends.~~~~]';
    container.innerHTML = `<p>${sentence}<span>\n[Source: laws.example.test~~~]</span></p>`;
    expect(untranslatedText(container, data)).toEqual([]);
    container.innerHTML = `<p>${sentence}<span>\nTyped by hand</span></p>`;
    expect(untranslatedText(container, data)).toContain('Typed by hand');
    container.innerHTML = `<p>${sentence} typed<span>\n[Source: laws.example.test~~~]</span></p>`;
    expect(untranslatedText(container, data)).toContain('ends.~~~~] typed');
  });

  it('accepts facts under one another, and no line among them typed by hand', () => {
    const container = document.createElement('div');
    const data = new Set(['Fixture Treasurer']);
    container.innerHTML = '<p>[Board president · [Since~~]~~]\nFixture Treasurer</p>';
    expect(untranslatedText(container, data)).toEqual([]);
    container.innerHTML = '<p>[Board president~~]\nTyped by hand</p>';
    expect(untranslatedText(container, data)).toHaveLength(1);
  });

  it("accepts the two lines of an address suggestion's label", () => {
    const data = fixtureData('settings-location', 'locationSuggestions');
    for (const line of ['100 Fixture Street', 'Fixture City, ZZ 00001', '00001', 'ZZ']) {
      expect(data.has(line), line).toBe(true);
    }
    // Only what a suggestion's label is drawn as: no other fixture string is taken apart.
    expect(fixtureData('settings-location', 'locationIdle').has('ZZ')).toBe(false);
  });

  it("accepts only the fixture's own data and the brand's name", () => {
    const container = document.createElement('div');
    container.innerHTML = `<p>Fixture bio text.</p><p>${BRAND.displayName}</p><p>Typed by hand</p>`;
    expect(untranslatedText(container, new Set(['Fixture bio text.', BRAND.displayName]))).toEqual([
      'Typed by hand',
    ]);
    expect(untranslatedText(container)).toEqual([
      'Fixture bio text.',
      BRAND.displayName,
      'Typed by hand',
    ]);
  });

  for (const [screen, fixture] of PAIRS) {
    it(`${screen} ${fixture} shows only translated text`, () => {
      expect(escapedText(screen, fixture)).toEqual([]);
    });
  }

  it('an unknown pair shows translated not-found text', () => {
    expect(escapedText('none', 'none')).toEqual([]);
  });
});
