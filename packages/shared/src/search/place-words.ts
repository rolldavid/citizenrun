import { common } from '../i18n/en/common.ts';
import { QUESTION_WORDS } from './normalize.ts';
import { stateInQuery } from './state-words.ts';
import type { StateInQuery } from './state-words.ts';
import { isTitleText } from './title-words.ts';

// Which city, town, township or county a query asks about, as "police budget chicago". The words are
// matched with the names the database holds; what is here says which of them mean a place.

/** A government of a place whose name a query may hold. */
export type NamedPlace = {
  id: string;
  name: string;
  kind: 'city' | 'township' | 'county';
  state: string;
  population: number | null;
};

/** The places a query names, the largest first, all of one name, and the query without that name. */
export type PlacesInQuery = { places: readonly NamedPlace[]; rest: string };

/** Words that no name of a place starts or ends with. */
const SMALL_WORDS: ReadonlySet<string> = new Set([
  ...QUESTION_WORDS,
  ...'a about an and around at by for from i in me my near of on or our the to us with your'.split(
    ' ',
  ),
]);
/** What the name of a government ends with. */
const KIND_WORDS: ReadonlySet<string> = new Set(
  'borough city county municipality parish town township village'.split(' '),
);
/** Words that lead to a place's name and say nothing without it. */
const LEADS_TO_PLACE: ReadonlySet<string> = new Set('around at for from in near of'.split(' '));
/** Offices that a place has and few others do: "mobile mayor". */
const LOCAL_ROLES: ReadonlySet<string> = new Set(
  (
    'alderman alderperson assessor clerk council councilman councilmember councilwoman mayor ' +
    'selectman selectmen sheriff treasurer'
  ).split(' '),
);
/** What a person is called by, whose name follows: "senator warren" is not of Warren. */
const PERSON_TITLES: ReadonlySet<string> = new Set(
  'congressman congresswoman governor judge justice president rep representative sen senator'.split(
    ' ',
  ),
);
/** The written forms of the first word of a name. */
const FIRST_WORDS: ReadonlyMap<string, readonly string[]> = new Map([
  ['st', ['st.', 'saint']],
  ['saint', ['st.']],
  ['ste', ['ste.', 'sainte']],
  ['ft', ['fort']],
  ['mt', ['mount', 'mt.']],
]);

/** Names of places that are what a topic is about; a state beside them says nothing. */
const TOPIC_WORDS: ReadonlySet<string> = new Set(
  (
    'aid bond capital case cash center chief city coal college commerce commercial day deal district ' +
    'energy enterprise field grants green home homestead house independent industry justice land ' +
    'lead lower media mineral oil park parks price protection reserve rural speed state timber ' +
    'transit union universal ward war wells worth'
  ).split(' '),
);
/** Names of places that are also words of every day, which need a sign that the place is meant. */
const EVERYDAY_NAMES: ReadonlySet<string> = new Set([
  ...TOPIC_WORDS,
  ...(
    'alliance alpine amber angels apex ash baker ball bath beacon beaver bell bend blaze bloom blue ' +
    'bonus boon bountiful bow brick brush cache canyon carver cedar central champion chase clay ' +
    'clever clover combine cook cottonwood crane defiance delta diamond drummer eagle early economy ' +
    'empire falls fate fishers flora forest forks fountain fox freedom friendship garden garland ' +
    'gates globe golden grant grapevine gray grove hall hazard heath hickory highland highlands ' +
    'holly hope hull humble hurricane independence king lake laurel lemon liberal liberty lick ' +
    'magnolia manor marathon marina mason may mechanic mentor middle mill miller mills mission ' +
    'mobile monument moon moral mound mustang needles noble normal north ocean olive orange pacific ' +
    'page paint paradise paramount pearl peculiar peninsula petal peters pigeon pike pine plain ' +
    'plains plantation pleasant plum post prairie prospect prosper providence reading reed republic ' +
    'resort rich ridge rifle rock root rose rush saline salmon sandwich sandy savage seal seaside ' +
    'severance shields silt soldier southeast sparks speedway spring staples star sterling stow ' +
    'stranger sublimity sulphur summit sunrise superior surprise tea temple triangle twin unity ' +
    'upland upper valley vestal veteran vineyard violet vista wall walnut ware warrior weed west ' +
    'western white wise wolf woodland woodside'
  ).split(' '),
  'center city',
  'center point',
  'central city',
  'good hope',
  'national park',
  'new town',
  'old town',
  'state college',
  'sweet home',
  'the colony',
  'the village',
  'town and country',
  'white house',
]);

const NAME_MAX_WORDS = 4;
const QUERY_MAX_WORDS = 16;
/** The people a place needs for its name alone to mean it: one word may be anything, two less so. */
const ONE_WORD_MIN_PEOPLE = 5_000;
const WORDS_MIN_PEOPLE = 1_000;
/** "Boise" is Boise City; a smaller city's name has the word: "rapid transit" is not Rapid City's. */
const CITY_WORD_MIN_PEOPLE = 100_000;
/** A county answers to its name without "county" when it is so much larger than any city of the name. */
const COUNTY_TIMES_LARGER = 10;
const COUNTY_MIN_PEOPLE = 100_000;
/** A county named as a state is with "county" before an office is the state's: "indiana county clerk". */
const STATE_COUNTY_MIN_PEOPLE = 500_000;
/** The most places shown of one name, and the share of the largest one's people the others have. */
const PLACES_MAX = 3;
const PLACES_SHARE = 1 / 3;

/** Some of a query's words in a row. */
type Span = { from: number; to: number; text: string };

function spansOf(words: readonly string[]): Span[] {
  return words.slice(0, QUERY_MAX_WORDS).flatMap((first, from) =>
    SMALL_WORDS.has(first)
      ? []
      : Array.from({ length: NAME_MAX_WORDS }, (_unused, extra) => from + extra + 1)
          .filter((to) => to <= words.length && !SMALL_WORDS.has(words[to - 1] ?? ''))
          // "city of orange" is Orange, not a township called City of Orange.
          .filter((to) => to === from + 1 || !(KIND_WORDS.has(first) && words[from + 1] === 'of'))
          .map((to) => ({ from, to, text: words.slice(from, to).join(' ') }))
          .filter(({ text }) => /\p{L}/u.test(text)),
  );
}

/** The ways a typed name may be written: "st louis" is "st. louis", "winston salem" "winston-salem". */
function writtenAs(text: string): string[] {
  const [first = '', ...others] = text.split(' ');
  const forms = [
    text,
    ...(others.length === 0
      ? []
      : (FIRST_WORDS.get(first) ?? []).map((word) => [word, ...others].join(' '))),
  ];
  return others.length === 1 ? [...forms, `${first}-${others.join('')}`] : forms;
}

/**
 * The names, in lower case, that a place named in the query may have, and what the name of a city
 * joined with its county starts with ("nashville-davidson metropolitan government").
 */
export function placeNames(normalized: string): { names: string[]; starts: string[] } {
  const forms = new Set(spansOf(normalized.split(' ')).flatMap(({ text }) => writtenAs(text)));
  const kinds = [...KIND_WORDS, 'city (balance)'];
  return {
    names: [...forms].flatMap((form) => [
      form,
      ...kinds.map((kind) => `${form} ${kind}`),
      `${form} city city`,
      `urban ${form} cdp`,
    ]),
    // One word alone: "nashville-", "louisville/".
    starts: [...forms]
      .filter((form) => !/[ -]/.test(form))
      .flatMap((form) => [`${form}-`, `${form}/`]),
  };
}

type Match = Span & { places: NamedPlace[]; kindTyped: boolean };

/** The spans that are the name of a place, with the places of that name, the largest first. */
function matchesIn(words: readonly string[], found: readonly NamedPlace[]): Match[] {
  const people = (place: NamedPlace): number => place.population ?? 0;
  return spansOf(words).flatMap((span) => {
    const forms = writtenAs(span.text);
    const lastWord = words[span.to - 1] ?? '';
    const before = words[span.from - 1] === 'of' ? (words[span.from - 2] ?? '') : '';
    const kindTyped = KIND_WORDS.has(lastWord) && span.to - span.from > 1;
    const named = found.filter((place) => {
      const name = place.name.toLowerCase();
      if (forms.some((form) => name.startsWith(`${form}-`) || name.startsWith(`${form}/`))) {
        // A name that is only longer, as "winston-salem city" of "winston".
        return /government|urban county/.test(name);
      }
      return forms.some(
        (form) =>
          name === form ||
          name === `urban ${form} cdp` ||
          (name === `${form} city city` && people(place) >= CITY_WORD_MIN_PEOPLE) ||
          (name.startsWith(`${form} `) &&
            /^(?:city \(balance\)|\S+)$/.test(name.slice(form.length + 1)) &&
            KIND_WORDS.has(name.slice(form.length + 1).split(' ')[0] ?? '')),
      );
    });
    const ofKind =
      before === 'county' || before === 'parish'
        ? named.filter((place) => place.kind === 'county')
        : KIND_WORDS.has(before)
          ? named.filter((place) => place.kind !== 'county')
          : named;
    const others = ofKind.filter((place) => place.kind !== 'county');
    const largest = Math.max(0, ...others.map(people));
    // "los angeles" is the city, "maricopa" the county of four million and not its small namesake.
    const places = ofKind.filter(
      (place) =>
        place.kind !== 'county' ||
        kindTyped ||
        KIND_WORDS.has(before) ||
        people(place) >= Math.max(COUNTY_MIN_PEOPLE, COUNTY_TIMES_LARGER * largest),
    );
    const sorted = [...places].sort((a, b) => people(b) - people(a) || (a.id < b.id ? -1 : 1));
    return sorted.length === 0
      ? []
      : [{ ...span, places: sorted, kindTyped: kindTyped || KIND_WORDS.has(before) }];
  });
}

/**
 * Whether the words are written as a name in a text that is not: "school taxes in Reading". The first
 * word of a text says nothing, nor does a text with every word in capitals.
 */
function writtenAsName(raw: string, text: string): boolean {
  const written = raw.split(/[^\p{L}\p{N}'’-]+/u).filter((word) => word !== '');
  const lower = written.map((word) => word.toLowerCase());
  const wanted = text.split(' ');
  const capital = (word: string): boolean => /^\p{Lu}/u.test(word);
  const plain = written.some(
    (word) => /^\p{Ll}/u.test(word) && !SMALL_WORDS.has(word) && !LEADS_TO_PLACE.has(word),
  );
  return (
    plain &&
    lower.some(
      (_word, at) =>
        at > 0 &&
        wanted.every((word, index) => lower[at + index] === word) &&
        written.slice(at, at + wanted.length).every(capital),
    )
  );
}

/** A state's name and its code, as a query has them. */
function stateWords(state: string): string[] {
  const names: Readonly<Record<string, string>> = common.state;
  const name = names[state.toLowerCase()];
  return [state.toLowerCase(), ...(name === undefined ? [] : [name.toLowerCase()])];
}

type Reading = {
  words: readonly string[];
  /** The places are of this state. */
  state: string | null;
  /** The name holds these words and more. */
  holds?: string;
  /** The name is the end of the words. */
  atEnd?: boolean;
};

function readPlaces(
  input: { raw: string; normalized: string; found: readonly NamedPlace[] },
  { words, state, holds, atEnd = false }: Reading,
): PlacesInQuery | null {
  const { raw, normalized } = input;
  const found = state === null ? input.found : input.found.filter((place) => place.state === state);
  const besideState = (text: string): boolean =>
    state !== null &&
    stateWords(state).some((word) => ` ${normalized} `.includes(` ${text} ${word} `));
  const means = (match: Match): boolean => {
    const { text, kindTyped, places } = match;
    const people = places[0]?.population ?? 0;
    const next = words[match.to] ?? '';
    if (holds !== undefined) {
      if (text === holds || !` ${text} `.includes(` ${holds} `)) {
        return false;
      }
      if (text === `${holds} county` && isTitleText(next)) {
        return people >= STATE_COUNTY_MIN_PEOPLE;
      }
    }
    if (atEnd && match.to !== words.length) {
      return false;
    }
    if (kindTyped || writtenAsName(raw, text)) {
      return true;
    }
    if (!besideState(text) && PERSON_TITLES.has(words[match.from - 1] ?? '')) {
      return false;
    }
    // No county has a mayor: "mayor adams" is a person.
    if (places[0]?.kind === 'county' && words.includes('mayor')) {
      return false;
    }
    if (TOPIC_WORDS.has(text)) {
      return false;
    }
    if (EVERYDAY_NAMES.has(text)) {
      return besideState(text) || words.some((word) => LOCAL_ROLES.has(word));
    }
    return (
      besideState(text) || people >= (text.includes(' ') ? WORDS_MIN_PEOPLE : ONE_WORD_MIN_PEOPLE)
    );
  };
  const [best] = matchesIn(words, found)
    .filter(means)
    .sort(
      (a, b) =>
        b.to - b.from - (a.to - a.from) ||
        (b.places[0]?.population ?? 0) - (a.places[0]?.population ?? 0) ||
        a.from - b.from,
    );
  if (best === undefined) {
    return null;
  }
  let { from, to } = best;
  // "city of chicago", then "in the city of chicago".
  if (words[from - 1] === 'of' && KIND_WORDS.has(words[from - 2] ?? '')) {
    from -= 2;
  }
  while (from > 0 && (LEADS_TO_PLACE.has(words[from - 1] ?? '') || words[from - 1] === 'the')) {
    from -= 1;
  }
  // "chicago city council" asks for a city council.
  if (to - best.from > 1 && KIND_WORDS.has(words[to - 1] ?? '') && isTitleText(words[to] ?? '')) {
    to -= 1;
  }
  const rest = [...words.slice(0, from), ...words.slice(to)].join(' ');
  if (rest === '') {
    return null;
  }
  const least = (best.places[0]?.population ?? 0) * PLACES_SHARE;
  const places = best.places
    .filter((place, index) => index === 0 || (place.population ?? 0) >= least)
    .slice(0, PLACES_MAX);
  return { places, rest };
}

/**
 * The places whose offices a query asks for by what they do, or null; `found` are those that have one
 * of its `placeNames`, and `asked` the state it names. Several places when they share the name and are
 * nearly as large. A name that is also a word counts only with a clear sign: its state beside it, an
 * office that only a place has, "city of" or "county", or capitals. Null too when nothing else is said.
 */
export function placesInQuery(input: {
  raw: string;
  normalized: string;
  asked: StateInQuery | null;
  found: readonly NamedPlace[];
}): PlacesInQuery | null {
  const { normalized, asked, found } = input;
  if (found.length === 0) {
    return null;
  }
  const words = normalized.split(' ');
  if (asked !== null) {
    // "kansas city" and "virginia beach" are no state's.
    const name = stateWords(asked.state)[1];
    const longer =
      asked.phrases.length === 0 || name === undefined
        ? null
        : readPlaces(input, { words, state: null, holds: name });
    // Unless the state is named beside it too: "kansas city kansas".
    const both = longer !== null && ` ${longer.rest} `.includes(` ${name ?? ''} `);
    const inState =
      longer === null || both
        ? readPlaces(input, { words: asked.rest.split(' '), state: asked.state })
        : null;
    return inState ?? longer;
  }
  // A code that is also a word is the state's right after a place of it: "portland me".
  const code = stateInQuery(normalized);
  const beforeCode =
    code === null
      ? null
      : readPlaces(input, { words: code.rest.split(' '), state: code.state, atEnd: true });
  return beforeCode ?? readPlaces(input, { words, state: null });
}
