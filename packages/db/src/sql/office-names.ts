import { startsWithQuestionWord, stateInQuery } from '@citizenrun/shared';
import type { StateInQuery } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { LAST_TITLE_BAND, officeFacetsSql, titleWordsSql } from '../schema/civic.ts';

// L-search-name-sql, offices: which offices a typed text finds, by the words they share with it.
// A word may be in most offices, so every read here has a cap, and all of them go through
// `offices_search`. The first statement reads the offices that hold every typed word; the second,
// run only when those fill no page, reads by the words as meant, by the state named and by fewer words.

/** The most offices the first statement reads by their title, by any part and by their place; and the second in all. */
export const SEARCH_HITS = { title: 800, any: 400, place: 200, near: 1_000 } as const;
export type SearchHits = { title: number; any: number; place: number; near: number };

/** A page of offices, the most a search returns. */
const PAGE = 50;
/** The least similarity that counts as near (pg_trgm.similarity_threshold). */
const NEAR_MIN = 0.3;
/** What a match of the words corrected, or of all but some, counts beside a match of the words as typed. */
const CORRECTED = 0.75;
/** The most words of `search_words` near one typed word. */
const NEAR_WORDS_MAX = 20;
/** The most words looked at when some are left out: each pair of them is one more part of a text search. */
const LEAVE_OUT_MAX_WORDS = 8;
/**
 * A word that more than this share of the offices, and more than a page of them, hold is common: it
 * says little about which is meant.
 */
const COMMON_SHARE = 0.003;
/** What a place's name may end with beside what it is called. */
const PLACE_KINDS = ['borough', 'city', 'county', 'parish', 'town', 'township', 'village'];
/** The state of an office of the whole nation. */
export const NATION_STATE = 'US';
/** The most places whose name is the text, or starts with it, of which offices are read. */
const PLACES_MAX = 20;
/** Of a text that joins texts by "or", the most of them searched, and what is read for each. */
const EITHER_MAX = 4;
const EITHER_HITS = { title: 200, any: 50, place: 50, near: 0 } as const;
/** The most typed words in a row that a name may hold as one: "ash/elm", or "hartford" for "hart ford". */
const JOINED_MAX_WORDS = 3;

/** A word of offices near a typed one; `oneEdit`: the typed word with one edit is stored as it. */
type NearWord = { word: string; ofOffice: boolean; oneEdit: boolean };

/** One typed word as the text search stores it. */
export type TypedWord = {
  word: string;
  /** Whether an office holds it. */
  known: boolean;
  /** Whether many do. */
  common: boolean;
  /** Words of offices that it is the same as: one that holds its neighbours too, or a number's other form. */
  same: readonly string[];
  /** The words of offices near it. */
  near: readonly NearWord[];
};

/** The text searches for the words of a query, each null or empty when it adds nothing. */
export type NearSearches = {
  /** Every word that an office holds, when enough of them are. */
  kept: string | null;
  /** Whether `kept` holds every typed word, none of them corrected or dropped. */
  whole: boolean;
  /** Every word, as typed or corrected, when enough of them are. */
  corrected: string | null;
  /** Every word, as typed or as any word near it. */
  near: string | null;
  /** All but one word: one that many offices hold left out, or one that few do. */
  withoutCommon: string | null;
  withoutRare: string | null;
  /** All but two words. */
  withoutTwo: string | null;
  /** Each word alone, the ones that few offices hold first. */
  single: string[];
};

/** The letters to add, drop, change or swap with their neighbour to turn one word into the other. */
export function editDistance(a: string, b: string): number {
  const from = Array.from(a);
  const to = Array.from(b);
  let before: number[] = [];
  let above = Array.from({ length: to.length + 1 }, (_, j) => j);
  for (let i = 1; i <= from.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= to.length; j += 1) {
      const same = from[i - 1] === to[j - 1];
      let least = Math.min(
        (above[j] ?? 0) + 1,
        (row[j - 1] ?? 0) + 1,
        (above[j - 1] ?? 0) + (same ? 0 : 1),
      );
      if (i > 1 && j > 1 && from[i - 1] === to[j - 2] && from[i - 2] === to[j - 1]) {
        least = Math.min(least, (before[j - 2] ?? 0) + 1);
      }
      row.push(least);
    }
    before = above;
    above = row;
  }
  return above[to.length] ?? 0;
}

const DIGIT = /\d/;

/**
 * The edits between a typed word and a near one. The text search stores both without their endings,
 * and a mistake may hide the ending from it, so an edit of the word as typed counts first.
 */
function editsTo(typed: TypedWord, near: NearWord): number {
  return near.oneEdit ? 1 : editDistance(typed.word, near.word);
}

/** Whether a word is so short beside the typed one that they say nothing of each other: "la" and "law". */
function isTooShort(word: string, typed: string): boolean {
  return word.length <= 3 && word.length < typed.length;
}

/** The same of a near word; the forms with one edit were looked at before their endings were dropped. */
function tooShort(typed: TypedWord, near: NearWord): boolean {
  return !near.oneEdit && isTooShort(near.word, typed.word);
}

/** The edits that a typed word may be from the word meant: none in a number or in a word of one or two letters. */
function editsAllowed({ word, known }: TypedWord): number {
  if (DIGIT.test(word) || word.length < 3) {
    return 0;
  }
  if (known && word.length < 5) {
    return 0;
  }
  return word.length < 7 ? 1 : 2;
}

/**
 * The words meant by a typed word: those of an office's type within its edits ("mayer" is "mayor"),
 * and only where there are none and no office holds the word, the others within them.
 */
function correctionsOf(typed: TypedWord): string[] {
  const allowed = editsAllowed(typed);
  const close = typed.near.filter(
    (near) => near.word !== typed.word && !tooShort(typed, near) && editsTo(typed, near) <= allowed,
  );
  const ofOffice = close.filter((row) => row.ofOffice);
  const meant = ofOffice.length > 0 ? ofOffice : typed.known ? [] : close;
  return meant.map((row) => row.word);
}

/** Every word a typed word may stand for: the near ones, and of a word that is known those one edit away. */
function nearOf(typed: TypedWord): string[] {
  if (DIGIT.test(typed.word) || typed.word.length < 3) {
    return [];
  }
  return typed.near
    .filter((near) => !tooShort(typed, near) && (!typed.known || editsTo(typed, near) <= 1))
    .map((near) => near.word);
}

/** A tsquery that finds any of the stored words. */
function anyOf(words: readonly string[]): string {
  const quoted = [...new Set(words)].map((word) => `'${word.replace(/['\\]/g, '$&$&')}'`);
  return `(${quoted.join('|')})`;
}

/** A tsquery that finds every part. */
function allOf(parts: readonly string[]): string | null {
  return parts.length === 0 ? null : parts.join('&');
}

function anyPart(searches: readonly (string | null)[]): string | null {
  const parts = searches.filter((search) => search !== null);
  return parts.length === 0 ? null : parts.map((part) => `(${part})`).join('|');
}

export function nearSearches(typed: readonly TypedWord[], question = false): NearSearches {
  const forms = typed.map((row) => {
    const own = row.known ? [row.word, ...row.same] : [...row.same];
    return { common: row.common, own, meant: [...own, ...correctionsOf(row)], wide: nearOf(row) };
  });
  // A word that no office holds and that is near none would find nothing with the others. The words
  // left tell the office meant when they are more than half and one of them is in few offices:
  // "school board" says nothing of which one. In a question none may be dropped.
  const kept = forms.filter((form) => form.own.length > 0);
  const meant = forms.filter((form) => form.meant.length > 0);
  const wide = forms.filter((form) => form.meant.length + form.wide.length > 0);
  const enough = (left: readonly { common: boolean }[]): boolean =>
    left.length === typed.length ||
    (!question && left.length > typed.length / 2 && left.some((form) => !form.common));
  const some = [...meant]
    .sort((a, b) => Number(a.common) - Number(b.common))
    .slice(0, LEAVE_OUT_MAX_WORDS);
  const without = (...left: number[]): string | null =>
    allOf(some.filter((_, index) => !left.includes(index)).map((form) => anyOf(form.meant)));
  const eachOf = (common: boolean): (string | null)[] =>
    some.flatMap((form, index) => (form.common === common ? [without(index)] : []));
  const pairs = some.flatMap((_, i) => some.slice(i + 1).map((_form, j) => without(i, i + 1 + j)));
  const keptSearch = enough(kept) ? allOf(kept.map((form) => anyOf(form.own))) : null;
  const corrected = enough(meant) ? allOf(meant.map((form) => anyOf(form.meant))) : null;
  const near = allOf(wide.map((form) => anyOf([...form.meant, ...form.wide])));
  return {
    kept: keptSearch,
    whole: kept.length === typed.length,
    corrected: corrected === keptSearch ? null : corrected,
    near: near === corrected ? null : near,
    withoutCommon: some.length < 2 ? null : anyPart(eachOf(true)),
    withoutRare: some.length < 2 ? null : anyPart(eachOf(false)),
    withoutTwo: some.length < 4 ? null : anyPart(pairs),
    single: some.length < 2 ? [] : some.map((form) => anyOf(form.meant)),
  };
}

const LETTERS = Array.from('abcdefghijklmnopqrstuvwxyz');

/** Every form of a typed word with one edit: the trigrams of a short pair share too little to find it. */
function oneEditAway(word: string): string[] {
  if (!/^[a-z]{3,14}$/.test(word)) {
    return [];
  }
  const letters = Array.from(word);
  const forms = [...letters, ''].flatMap((letter, i) => {
    const head = word.slice(0, i);
    const tail = word.slice(i + 1);
    const swapped = head + (letters[i + 1] ?? '') + letter + word.slice(i + 2);
    return [
      head + tail,
      swapped,
      ...LETTERS.flatMap((other) => [head + other + tail, head + other + letter + tail]),
    ];
  });
  return forms.filter((form) => !isTooShort(form, word));
}

const ORDINAL = /\b(\d+)(?:st|nd|rd|th)\b/g;
const LETTERED = /\b[a-z]0*(\d+)\b/g;

/** The text, and with the numbers of its ordinals and of "d25": "18th precinct" is also "18 precinct". */
function readAs(text: string): string[] {
  return [...new Set([text, text.replace(ORDINAL, '$1').replace(LETTERED, '$1')])];
}

/** A word that an office may hold for the typed words `from` to `to`; `plain`: stored without its ending. */
type OtherForm = { text: string; plain: boolean; from: number; to: number };

/** A number as a title may write it: "18" for "18th", "25" for "d25", "000084" for "84". */
function numberForms(word: string): string[] {
  const digits = /^[a-z]?0*(\d{1,6})(?:st|nd|rd|th)?$/.exec(word)?.[1];
  if (digits === undefined) {
    return [];
  }
  return Array.from({ length: 7 - digits.length }, (_unused, zeros) => '0'.repeat(zeros) + digits);
}

/**
 * The forms of each number, and the runs of typed words as a name may hold them in one: with a
 * slash or a full stop between them, or with nothing.
 */
function otherForms(words: readonly string[]): OtherForm[] {
  return words.flatMap((word, from) => [
    ...numberForms(word)
      .filter((text) => text !== word)
      .map((text) => ({ text, plain: false, from, to: from })),
    ...Array.from({ length: JOINED_MAX_WORDS - 1 }, (_unused, extra) => from + extra + 1)
      .filter((to) => to < words.length)
      .flatMap((to) => {
        const run = words.slice(from, to + 1);
        const marks = run.every((part) => /^\p{L}+$/u.test(part)) ? ['/', '.', ''] : ['/', '.'];
        return marks.map((mark) => ({ text: run.join(mark), plain: mark === '', from, to }));
      }),
  ]);
}

/** The typed words as the text search stores them, and what `search_words` says about each. */
async function typedWords(db: Db | Tx, words: readonly string[]): Promise<TypedWord[]> {
  const others = otherForms(words);
  const typed = await db.execute<{ word: string; at: number[]; known: boolean; common: boolean }>(
    sql`-- index: search_words_pkey; the statistics of offices.search say which words are common
with typed as (
  select l.word, array_agg(t.ord::int - 1 order by t.ord) as at
  from unnest(${sql.param(words)}::text[]) with ordinality as t(raw, ord)
  cross join lateral unnest(tsvector_to_array(to_tsvector('english', t.raw))) as l(word)
  group by l.word
), often as materialized (
  select e.word from pg_stats s
  cross join lateral unnest(s.most_common_elems::text::text[], s.most_common_elem_freqs) as e(word, share)
  where s.schemaname = 'public' and s.tablename = 'offices' and s.attname = 'search'
    -- The shares hold two more numbers than there are words.
    and e.word is not null and e.share > ${COMMON_SHARE}::real
    and e.share * (select c.reltuples from pg_class c where c.oid = 'public.offices'::regclass) > ${PAGE}
)
select t.word, t.at, exists (select from search_words w where w.word = t.word) as known,
       t.word in (select word from often) as common
from typed t order by t.at[1], t.word`,
    'objects',
  );
  if (typed.length === 0) {
    return [];
  }
  const edited = typed.flatMap((row) =>
    [...new Set(row.at.flatMap((at) => oneEditAway(words[at] ?? '')))].map((form) => ({
      form,
      typed: row.word,
    })),
  );
  const near = await db.execute<{
    typed: string | null;
    form: string | null;
    word: string;
    one_edit: boolean;
    of_office: boolean;
  }>(
    sql`-- index: search_words_near, search_words_pkey; office_types is read whole (48 rows)
with of_types as materialized (
  select distinct unnest(tsvector_to_array(to_tsvector('english', t.name))) as word from office_types t
), found as (
  select t.word as typed, null as form, n.word, false as one_edit, n.near
  from unnest(${sql.param(typed.map((row) => row.word))}::text[]) as t(word)
  cross join lateral (
    select w.word, similarity(w.word, t.word) as near from search_words w
     where w.word % t.word                                                -- search_words_near
     order by near desc, w.word
     limit ${NEAR_WORDS_MAX}
  ) n
  union all
  select f.typed, null, w.word, true, 1
  from (select distinct e.typed, (ts_lexize('english_stem', e.form))[1] as word
        from unnest(${sql.param(edited.map((row) => row.typed))}::text[],
                    ${sql.param(edited.map((row) => row.form))}::text[]) as e(typed, form)) f
  join search_words w on w.word = f.word                                  -- search_words_pkey
  union all
  select null, f.form, w.word, false, 0
  from (select distinct o.form, case when o.plain then (ts_lexize('english_stem', o.form))[1] else o.form end as word
        from unnest(${sql.param(others.map((other) => other.text))}::text[],
                    ${sql.param(others.map((other) => other.plain))}::boolean[]) as o(form, plain)) f
  join search_words w on w.word = f.word                                  -- search_words_pkey
)
select f.typed, f.form, f.word, bool_or(f.one_edit) as one_edit,
       f.word in (select word from of_types) as of_office
from found f group by f.typed, f.form, f.word order by max(f.near) desc, f.word`,
    'objects',
  );
  const held = new Map(
    near.flatMap((row) => (row.form === null ? [] : [[row.form, row.word] as const])),
  );
  return typed.map((row) => ({
    word: row.word,
    known: row.known,
    common: row.common,
    same: others
      .filter((other) => row.at.some((at) => at >= other.from && at <= other.to))
      .flatMap((other) => held.get(other.text) ?? []),
    near: near
      .filter((other) => other.typed === row.word)
      .map((other) => ({
        word: other.word,
        ofOffice: other.of_office,
        oneEdit: other.one_edit,
      })),
  }));
}

/**
 * One reading of `offices_search`: the offices whose title, or whose any part, a text search finds,
 * in one state or in all. `ordered` reads those whose titles hold little else first, with one scan
 * of the index for each band.
 */
type Reading = {
  search: SQL;
  in: 'title' | 'any';
  state?: string | undefined;
  ordered?: boolean;
  most: number;
};

const COLUMNS = sql`o.id, o.title, o.search, o.jurisdiction_id, o.state`;

function readingSql({ search, in: part, state, ordered = false, most }: Reading): SQL {
  const words = part === 'title' ? titleWordsSql(sql`o.search`) : sql`o.search`;
  const facets = officeFacetsSql(sql`o.title`, sql`o.state`);
  if (!ordered) {
    const inState = state === undefined ? sql`` : sql` and ${facets} @> array[${state}::text]`;
    return sql`(select ${COLUMNS} from offices o
    where ${words} @@ ${search}${inState} and o.retired_at is null        -- offices_search
    limit ${most})`;
  }
  const wanted = state === undefined ? sql`array[l.band]` : sql`array[l.band, ${state}::text]`;
  return sql`(select o.*
    from (select n::text as band from generate_series(0, ${sql.raw(String(LAST_TITLE_BAND))}) as n order by n) as l
    cross join lateral (
      select ${COLUMNS} from offices o
      where ${words} @@ ${search} and ${facets} @> ${wanted}
        and o.retired_at is null                                          -- offices_search
      limit ${most}
    ) o
    limit ${most})`;
}

/** The offices of the places whose whole name is the text, and then of those whose name starts with it. */
function placeSql(normalized: string, most: number): SQL {
  return sql`(select o.*
    from (
      select j.id from jurisdictions j
      where j.retired_at is null and lower(j.name) ~>=~ ${normalized}
        and lower(j.name) ~<~ ${`${normalized}!`}                         -- jurisdictions_lower_name
      order by lower(j.name) using ~<~
      limit ${PLACES_MAX}
    ) j
    cross join lateral (
      select ${COLUMNS} from offices o
      where o.jurisdiction_id = j.id and o.retired_at is null             -- offices_jurisdiction
      limit ${most}
    ) o
    limit ${most})`;
}

/** The parts of an office's score that compare it with a text: its title, its place and both together. */
function likenessSql(text: string): { title: SQL; place: SQL; both: SQL } {
  const to = (value: SQL): SQL => {
    const likes = readAs(text).map((form) => sql`similarity(${value}, ${form})`);
    return sql`greatest(${sql.join(likes, sql`, `)})`;
  };
  return {
    title: to(sql`h.title`),
    place: to(sql`j.name`),
    both: to(sql`h.title || ' ' || j.name`),
  };
}

/** The search for every word of a text, an ordinal also as its number. */
export function typedSql(text: string): SQL {
  const searches = readAs(text).map((form) => sql`plainto_tsquery('english', ${form})`);
  return sql`(${sql.join(searches, sql` || `)})`;
}

/** Whether the office is of the state, or of the nation and serves it too. */
function ofStateSql({ state }: StateInQuery): SQL {
  return sql`h.state in (${state}, ${NATION_STATE})`;
}

/** Whether the office's place is called by the state's name and the word beside it: "ohio county". */
function ofPhraseSql({ phrases }: StateInQuery): SQL {
  return sql`exists (select from unnest(${sql.param(phrases)}::text[]) as p(phrase)
                     where strpos(' ' || lower(j.name) || ' ', ' ' || p.phrase || ' ') > 0)`;
}

/** Whether that is the whole name of the place, its kind aside: "Iowa City city", not "North Iowa City". */
function ofPlaceSql({ phrases }: StateInQuery): SQL {
  return sql`exists (select from unnest(${sql.param(phrases)}::text[]) as p(phrase)
                     where lower(j.name) = p.phrase
                        or lower(j.name) = any(array(select p.phrase || ' ' || k from unnest(${sql.param(PLACE_KINDS)}::text[]) k)))`;
}

/**
 * Whether the office's title holds every typed word. When the text names a state, that is every other
 * word in the title of an office of the state, or every word in that of a place called so.
 */
function titledSql(normalized: string, named: StateInQuery | null): SQL {
  const title = titleWordsSql(sql`h.search`);
  const whole = sql`${title} @@ ${typedSql(normalized)}`;
  return named === null
    ? whole
    : sql`(${ofStateSql(named)} and ${title} @@ ${typedSql(named.rest)} or ${ofPhraseSql(named)} and ${whole})`;
}

/** The offices that hold every typed word, and those of the places the text names, ranked. */
function wordOfficesSql(normalized: string, most: SearchHits, named: StateInQuery | null): SQL {
  const typed = typedSql(normalized);
  const inState =
    named === null
      ? sql`false`
      : sql`(${ofStateSql(named)} and h.search @@ ${typedSql(named.rest)}
              or ${ofPhraseSql(named)} and h.search @@ ${typed})`;
  const like = likenessSql(normalized);
  const holds = sql`(h.search @@ ${typed} or ${inState})`;
  const readings = [
    readingSql({ search: typed, in: 'title', ordered: true, most: most.title }),
    readingSql({ search: typed, in: 'any', ordered: true, most: most.any }),
    placeSql(normalized, most.place),
  ];
  return sql`-- index: offices_search, jurisdictions_lower_name, offices_jurisdiction, jurisdictions_name_by_id
with hits as materialized (
  ${sql.join(readings, sql` union all `)}
)
select s.* from (
  select h.id, h.title, j.name as place, h.state, false as guessed, ${holds} as holds, ${inState} as in_state,
         ${named === null ? sql`false` : sql`${ofPlaceSql(named)} and h.search @@ ${typed}`} as placed,
         false as near_state, ${titledSql(normalized, named)} as titled, ${like.title} as title_score,
         greatest(ts_rank_cd(h.search, ${typed}, 32), ${like.title}, ${like.place}, ${like.both}) as score
  from (select distinct on (id) * from hits) h
  join jurisdictions j on j.id = h.jurisdiction_id
) s
order by ${leadsSql(named)}s.score desc, s.title_score desc, s.id
limit ${PAGE}`;
}

/**
 * When the text names a state, the place called by its name and the next word comes first, then what
 * the text asks for in the state, and with it an office whose title is like the whole text, then the
 * offices of the state that are like the rest of the text.
 */
function leadsSql(named: StateInQuery | null): SQL {
  return named === null
    ? sql``
    : sql`s.placed desc, (s.in_state or s.title_score >= 1) desc, s.near_state desc, `;
}

/** The part of a query beside the state it names. */
type InState = StateInQuery & { searches: NearSearches };

/** The readings of the second statement, the likeliest first: together they may find more than it reads. */
function nearReadings(searches: NearSearches, inState: InState | null): Reading[] {
  const readings: Reading[] = [];
  const add = (text: string | null | undefined, reading: Omit<Reading, 'search'>): void => {
    if (text !== null && text !== undefined) {
      readings.push({ search: sql`${text}::tsquery`, ...reading });
    }
  };
  if (inState !== null) {
    const { state, searches: rest } = inState;
    const meant = rest.corrected ?? rest.kept;
    add(meant, { in: 'title', state, ordered: true, most: 200 });
    add(meant, { in: 'any', state, most: 100 });
    add(rest.near, { in: 'any', state, most: 100 });
    add(rest.withoutCommon, { in: 'any', state, most: 100 });
    add(rest.withoutRare, { in: 'title', state, most: 50 });
  }
  add(searches.kept, { in: 'title', ordered: true, most: 200 });
  add(searches.kept, { in: 'any', most: 100 });
  add(searches.corrected, { in: 'title', ordered: true, most: 200 });
  add(searches.corrected, { in: 'any', most: 100 });
  add(searches.near, { in: 'title', most: 150 });
  add(inState?.searches.corrected ?? inState?.searches.kept, { in: 'title', most: 100 });
  add(searches.withoutCommon, { in: 'title', most: 150 });
  add(searches.withoutCommon, { in: 'any', most: 50 });
  add(searches.withoutRare, { in: 'title', most: 100 });
  add(searches.withoutTwo, { in: 'title', most: 100 });
  for (const word of searches.single) {
    add(word, { in: 'any', most: 100 });
  }
  return readings;
}

/**
 * The offices near the text, ranked: those that hold the typed words an office can hold, as typed
 * or corrected, and those whose title or live place is similar to the text. When the text names a
 * state, an office of it is also compared with the rest of the text. An office is `guessed` when it
 * neither holds every word as typed, the state aside, nor has such a title or place.
 */
function nearOfficesSql(
  normalized: string,
  searches: NearSearches,
  inState: InState | null,
  most: number,
): SQL {
  const nothing = sql`''::tsquery`;
  const query = (text: string | null | undefined): SQL =>
    text === null || text === undefined ? nothing : sql`${text}::tsquery`;
  const like = likenessSql(normalized);
  const rest = inState === null ? null : likenessSql(inState.rest);
  const state = inState?.state ?? '';
  const wholeRest = inState !== null && inState.searches.whole;
  // An office of the state that holds every other word, or the words meant when one is not known.
  const asTyped = sql`(h.search @@ q.typed or h.search @@ ${searches.whole ? sql`q.kept` : sql`q.fixed`})`;
  const inStateWhole =
    inState === null
      ? sql`false`
      : sql`(${ofStateSql(inState)} and (h.search @@ q.rest_typed or h.search @@ ${wholeRest ? sql`q.rest` : sql`q.rest_fixed`})
              or ${ofPhraseSql(inState)} and ${asTyped})`;
  const ofRest =
    rest === null || inState === null
      ? sql`0`
      : sql`case when h.state = ${inState.state} then greatest(
             ts_rank_cd(h.search, q.rest_typed, 32), ${CORRECTED}::real * ts_rank_cd(h.search, q.rest, 32),
             ${CORRECTED}::real * ts_rank_cd(h.search, q.rest_fixed, 32),
             ${rest.title}, ${rest.place}, ${rest.both}) else 0 end`;
  // An office of the state like the rest of the text is no more a guess than one like the whole text.
  const nearState =
    rest === null || inState === null
      ? sql`false`
      : sql`(${ofStateSql(inState)} and (${rest.title} >= ${NEAR_MIN}::real
              or j.retired_at is null and ${rest.place} >= ${NEAR_MIN}::real))`;
  return sql`-- index: offices_search, jurisdictions_name_by_id
with hits as materialized (
  select r.* from (
    ${sql.join(nearReadings(searches, inState).map(readingSql), sql` union all `)}
  ) r limit ${most}
),
scored as (
  select h.id, h.title, j.name as place, h.state, j.retired_at is null as live, h.search @@ q.typed as holds,
         h.search @@ q.kept or h.search @@ q.fixed or (h.state = ${state}
                                 and (h.search @@ q.rest or h.search @@ q.rest_fixed)) as holds_fixed,
         greatest(ts_rank_cd(h.search, q.typed, 32), ${CORRECTED}::real * ts_rank_cd(h.search, q.kept, 32),
                  ${CORRECTED}::real * ts_rank_cd(h.search, q.fixed, 32)) as words,
         ${like.title} as title_score, ${like.place} as place_alone, ${like.both} as both_score,
         ${ofRest} as rest_score,
         ${searches.whole}::boolean and h.search @@ q.kept or h.state = ${state}
           and (h.search @@ q.rest_typed or ${wholeRest}::boolean and h.search @@ q.rest) as holds_whole,
         ${inStateWhole} as in_state,
         ${inState === null ? sql`false` : sql`${ofPlaceSql(inState)} and ${asTyped}`} as placed,
         ${nearState} as near_state, ${titledSql(normalized, inState)} as titled
  from (select distinct on (id) * from hits) h
  join jurisdictions j on j.id = h.jurisdiction_id
  cross join (select ${typedSql(normalized)} as typed, ${query(searches.kept)} as kept,
                     ${query(searches.corrected)} as fixed, ${query(inState?.searches.kept)} as rest,
                     ${query(inState?.searches.corrected)} as rest_fixed,
                     ${typedSql(inState?.rest ?? '')} as rest_typed) q
)
select s.id, s.title, s.place, s.state, s.title_score, s.holds or s.holds_whole as holds, s.in_state, s.placed, s.near_state, s.titled,
       not (s.holds or s.holds_whole or s.near_state or s.title_score >= ${NEAR_MIN}::real
            or s.live and s.place_alone >= ${NEAR_MIN}::real) as guessed,
       greatest(s.words, s.title_score, s.place_alone, s.both_score, s.rest_score) as score
from scored s
where s.holds or s.title_score >= ${NEAR_MIN}::real
   or (s.live and (s.holds_fixed or greatest(s.place_alone, s.both_score, s.rest_score) >= ${NEAR_MIN}::real))
order by ${leadsSql(inState)}score desc, s.state = ${state} desc, s.title_score desc, s.id
limit ${PAGE}`;
}

export type OfficeNameRow = {
  id: string;
  title: string;
  /** The name of its jurisdiction. */
  place: string;
  state: string;
  score: string | number;
  title_score: string | number;
  /** Found by corrected words or by some of them, and not like the text itself. */
  guessed: boolean;
  /** It holds every word of the text as typed, the state it names aside. */
  holds: boolean;
  /** What the text asks for in the state it names, or in a place called by the state's name. */
  in_state: boolean;
  /** The same, of the place whose whole name that is: "ohio county". */
  placed: boolean;
  /** An office of the state named, with a title or a live place like the rest of the text. */
  near_state: boolean;
  /** Its title holds every word of the text. */
  titled: boolean;
};

/** The better row of each office, best first; those of `state` lead among equals. */
function bestOf(rows: readonly OfficeNameRow[], state?: string): OfficeNameRow[] {
  const best = new Map<string, OfficeNameRow>();
  for (const row of rows) {
    const other = best.get(row.id);
    const better = other === undefined || Number(row.score) > Number(other.score) ? row : other;
    best.set(row.id, {
      ...better,
      guessed: row.guessed && other?.guessed !== false,
      holds: row.holds || other?.holds === true,
      in_state: row.in_state || other?.in_state === true,
      placed: row.placed || other?.placed === true,
      near_state: row.near_state || other?.near_state === true,
      titled: row.titled || other?.titled === true,
    });
  }
  const ofState = (row: OfficeNameRow): number => Number(row.state === state);
  const leads = (row: OfficeNameRow): number =>
    4 * Number(row.placed) +
    2 * Number(state !== undefined && (row.in_state || Number(row.title_score) >= 1)) +
    Number(row.near_state);
  return [...best.values()]
    .sort(
      (a, b) =>
        leads(b) - leads(a) ||
        Number(b.score) - Number(a.score) ||
        ofState(b) - ofState(a) ||
        Number(b.title_score) - Number(a.title_score) ||
        (a.id < b.id ? -1 : 1),
    )
    .slice(0, PAGE);
}

/** The offices of either text of "judge or clerk", which no office holds together. */
async function eitherOffices(tx: Tx, normalized: string): Promise<OfficeNameRow[]> {
  const texts = [...new Set(normalized.split(' or '))].slice(0, EITHER_MAX);
  const found: OfficeNameRow[] = [];
  if (texts.length > 1) {
    for (const text of texts) {
      found.push(
        ...(await tx.execute<OfficeNameRow>(wordOfficesSql(text, EITHER_HITS, null), 'objects')),
      );
    }
  }
  return bestOf(found);
}

/** The statements of `nameOffices`, one after another, under the settings of `withBoundedReads`. */
export async function searchNames(
  tx: Tx,
  normalized: string,
  most: SearchHits,
): Promise<OfficeNameRow[]> {
  const named = stateInQuery(normalized);
  const found = await tx.execute<OfficeNameRow>(wordOfficesSql(normalized, most, named), 'objects');
  const last = found.at(-1);
  // The text search leaves out "in", "me" and "or", so a page may hold every word and no office of
  // the state that the text names.
  if (
    named === null &&
    found.length >= PAGE &&
    last !== undefined &&
    Number(last.score) >= NEAR_MIN
  ) {
    return found;
  }
  const typed = await typedWords(tx, normalized.split(' '));
  const question = startsWithQuestionWord(normalized);
  const searches = nearSearches(typed, question);
  if (searches.kept === null && searches.corrected === null && searches.near === null) {
    return found;
  }
  const inState =
    named === null
      ? null
      : { ...named, searches: nearSearches(await typedWords(tx, named.rest.split(' ')), question) };
  const near = await tx.execute<OfficeNameRow>(
    nearOfficesSql(normalized, searches, inState, most.near),
    'objects',
  );
  // The first statement alone reads the offices of the places the text names.
  const best = bestOf([...found, ...near], inState?.state);
  return best.length > 0 ? best : eitherOffices(tx, normalized);
}
