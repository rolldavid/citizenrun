// The parts the MEDSL label rules share (PIPE-results-money step 3, D-313): a district string of a
// MEDSL file and a TIGER district name are both reduced to one key, and a string is placed on the
// one district of the election year's past vintage whose name gives that key. A state with a label
// table of its own (pipeline/sources/openstates-districts) reads the table first and takes its
// GEOID only when the past vintage holds it under the same name.
import type { PastFeature } from '../tiger-past.ts';

/** What a label rule reads of a past district: its GEOID and its NAMELSAD. */
export type LabelFeature = Pick<PastFeature, 'geoid' | 'name'>;

/** The legislative layer of a row: the upper or the lower chamber. */
export type MedslChamber = 'sldu' | 'sldl';

/** The past district a MEDSL string names, and the seat inside it when the string names one. */
export type MedslPlace = { readonly geoid: string; readonly position: number | null };

/**
 * A state's label rule: a MEDSL `district` string of a legislative row to the TIGER district of
 * the election year's vintage (`past`), or null when it cannot place the string (`label`).
 */
export type MedslDistrictRule = (
  districtText: string,
  year: number,
  chamber: MedslChamber,
  past: readonly LabelFeature[],
) => MedslPlace | null;

const UNIT_ORDINALS: Readonly<Record<string, number>> = Object.freeze({
  FIRST: 1,
  SECOND: 2,
  THIRD: 3,
  FOURTH: 4,
  FIFTH: 5,
  SIXTH: 6,
  SEVENTH: 7,
  EIGHTH: 8,
  NINTH: 9,
  TENTH: 10,
  ELEVENTH: 11,
  TWELFTH: 12,
  THIRTEENTH: 13,
  FOURTEENTH: 14,
  FIFTEENTH: 15,
  SIXTEENTH: 16,
  SEVENTEENTH: 17,
  EIGHTEENTH: 18,
  NINETEENTH: 19,
  TWENTIETH: 20,
  THIRTIETH: 30,
  FORTIETH: 40,
});
const TENS: Readonly<Record<string, number>> = Object.freeze({ TWENTY: 20, THIRTY: 30, FORTY: 40 });
const COMPOUND_ORDINAL =
  /\b(TWENTY|THIRTY|FORTY)[- ]?(FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH|SEVENTH|EIGHTH|NINTH)\b/g;
const WORD = /\b[A-Z]+\b/g;
const NUMBER_ORDINAL = /\b(\d+)(ST|ND|RD|TH)\b/g;
/** The words TIGER and MEDSL write around a district's own name. */
const CHAMBER_WORDS =
  /\b(STATE (HOUSE|SENATE|LEGISLATIVE) (SUB)?DISTRICT|SENATORIAL DISTRICT|SENATE DISTRICT|STATE HOUSE|DISTRICT)\b/g;

/**
 * A district string or name as a key: upper case, `&` read as AND, ordinals written in words or as
 * `1ST` read as numbers, the chamber words (`State House District`, `Senatorial District`,
 * `District`...) and every character outside A-Z and 0-9 dropped, the word AND dropped, leading
 * zeros of a number dropped (`01A` is `1A`), words joined by one space.
 */
export function labelKey(text: string): string {
  const upper = text
    .toUpperCase()
    .replace(/&/g, ' AND ')
    .replace(COMPOUND_ORDINAL, (_whole, tens: string, unit: string) =>
      String((TENS[tens] ?? 0) + (UNIT_ORDINALS[unit] ?? 0)),
    )
    .replace(WORD, (word) => {
      const value = UNIT_ORDINALS[word];
      return value === undefined ? word : String(value);
    })
    .replace(NUMBER_ORDINAL, '$1')
    .replace(CHAMBER_WORDS, ' ')
    .replace(/[^A-Z0-9]+/g, ' ');
  return upper
    .split(' ')
    .filter((word) => word !== '' && word !== 'AND')
    .map((word) => word.replace(/^0+(?=\d)/, ''))
    .join(' ');
}

/** The GEOID of the one past district whose name has the key; null for none or several. */
export function uniqueByName(past: readonly LabelFeature[], key: string): string | null {
  if (key === '') {
    return null;
  }
  const found = past.filter((feature) => labelKey(feature.name) === key);
  const [only] = found;
  return only !== undefined && found.length === 1 ? only.geoid : null;
}

/** How a MEDSL string reads: the key of the district's name, its label in the table, its seat. */
export type ReadLabel = {
  readonly key: string;
  readonly label: string;
  readonly position: number | null;
};

/** A wave label table (D-313): a label of the chamber to the current GEOID, or null. */
export type LabelTable = (chamber: 'upper' | 'lower', label: string) => string | null;

/**
 * A label rule from a reading of the state's strings and, when the state has one, its label table:
 * the table's GEOID is taken when the past vintage holds it under the string's name; otherwise the
 * one past district of that name; otherwise null.
 */
export function namedRule(opts: {
  readonly read?: (districtText: string, chamber: MedslChamber) => ReadLabel | null;
  readonly table?: LabelTable;
}): MedslDistrictRule {
  const read =
    opts.read ??
    ((districtText: string): ReadLabel => {
      const key = labelKey(districtText);
      return { key, label: key, position: null };
    });
  return (districtText, _year, chamber, past) => {
    const reading = read(districtText, chamber);
    if (reading === null || reading.key === '') {
      return null;
    }
    const fromTable = opts.table?.(chamber === 'sldu' ? 'upper' : 'lower', reading.label) ?? null;
    if (fromTable !== null) {
      const feature = past.find((candidate) => candidate.geoid === fromTable);
      if (feature !== undefined && labelKey(feature.name) === reading.key) {
        return { geoid: fromTable, position: reading.position };
      }
    }
    const geoid = uniqueByName(past, reading.key);
    return geoid === null ? null : { geoid, position: reading.position };
  };
}

/** A table of labels to GEOIDs read through labelKey, so its labels match MEDSL's spelling. */
export function keyedTable(
  upper: Readonly<Record<string, string>>,
  lower: Readonly<Record<string, string>>,
): LabelTable {
  const keyed = (table: Readonly<Record<string, string>>): ReadonlyMap<string, string> =>
    new Map(Object.entries(table).map(([label, geoid]) => [labelKey(label), geoid] as const));
  const byChamber = { upper: keyed(upper), lower: keyed(lower) };
  return (chamber, label) => byChamber[chamber].get(labelKey(label)) ?? null;
}
