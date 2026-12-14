// DATA-rubric: the committed rubric covers every issue, and every family reads as PIPE-rubric and
// L-never-used require (D-415).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  FUNDING_NEVER_USED,
  IMPERATIVE_VERBS,
  RECORD_NEVER_USED,
  SECOND_PERSON,
  parseFamilyKey,
  parseMeasureKey,
  scanRubricPhrase,
} from '@citizenrun/shared/record';
import { isIdentityName } from '@citizenrun/shared/funding';
import { describe, expect, it } from 'vitest';
import {
  FORBIDDEN_SCAN_TERMS,
  IdentityTermsFileSchema,
  RubricFileSchema,
  RubricMoneyBlockSchema,
  parseDataYaml,
} from '../lib/data-files.ts';
import type { RubricFile } from '../lib/data-files.ts';
import { dataDir } from '../lib/paths.ts';
import { parseYaml } from '../lib/yaml.ts';

type IssueRow = { id: string; name: string; sort: number };

const ISSUES_WITH_FULL_AUDIT: ReadonlySet<string> = new Set(['defund-israel', 'medicare-for-all']);
const FUNDING_RULES_FOR_NAMES: ReadonlySet<string> = new Set(['identity', 'causal', 'forecast']);
const VERSION = /^[0-9]{4}\.[0-9]+$/;
const SCAN_TERM = /^[A-Z0-9]+( [A-Z0-9]+)*$/;
/** Terms whose subject is guns, abortion or crypto that `FORBIDDEN_SCAN_TERMS` does not list (L-34). */
const OTHER_FORBIDDEN_WORDS: readonly string[] = ['SHOOTING', 'HUNTING', 'TOKEN'];
const ISRAEL_SUBJECT = 'United States policy toward Israel or Palestine';

function issues(): readonly IssueRow[] {
  const rows = parseYaml(readFileSync(join(dataDir(), 'issues.yaml'), 'utf8'), 'issues.yaml');
  return rows as IssueRow[];
}

function rubricFiles(): ReadonlyMap<string, RubricFile> {
  const folder = join(dataDir(), 'rubric');
  const out = new Map<string, RubricFile>();
  for (const name of readdirSync(folder)
    .filter((file) => file.endsWith('.yaml'))
    .sort()) {
    const path = join(folder, name);
    const parsed = RubricFileSchema.parse(parseDataYaml(readFileSync(path, 'utf8'), path));
    out.set(name.slice(0, -'.yaml'.length), parsed);
  }
  return out;
}

const FILES = rubricFiles();
const FAMILIES = [...FILES.values()].flatMap((file) =>
  file.families.map((family) => ({ issue: file.issue, family })),
);

/** Every phrase a reader sees after "that would": the effect and the reverse of each family. */
function phrases(): { id: string; key: string; text: string }[] {
  return FAMILIES.flatMap(({ family }) => [
    { id: family.id, key: 'effect_phrase', text: family.effect_phrase },
    { id: family.id, key: 'reverse_phrase', text: family.reverse_phrase },
  ]);
}

/** The ids of the never-used rules a name, an outcome or an exclusion breaks; [] when it passes. */
function neverUsedIn(text: string): string[] {
  const rules = [
    ...RECORD_NEVER_USED,
    ...FUNDING_NEVER_USED.filter((rule) => FUNDING_RULES_FOR_NAMES.has(rule.id)),
  ];
  const found = rules.filter((rule) => rule.pattern.test(text)).map((rule) => rule.id);
  if (SECOND_PERSON.en.test(text)) {
    found.push('second_person');
  }
  return found;
}

/**
 * The ids of the rules a published money field breaks (L-never-used): every `FUNDING_NEVER_USED`
 * rule that applies everywhere, and the second person; [] when it passes.
 */
function moneyFieldProblems(text: string): string[] {
  const found = FUNDING_NEVER_USED.filter(
    (rule) => rule.applies === 'everywhere' && rule.pattern.test(text),
  ).map((rule) => rule.id);
  if (SECOND_PERSON.en.test(text)) {
    found.push('second_person');
  }
  return found;
}

function identityTerms(): readonly string[] {
  const path = join(dataDir(), 'funding', 'identity-terms.yaml');
  return IdentityTermsFileSchema.parse(parseDataYaml(readFileSync(path, 'utf8'), path))
    .identity_terms;
}

/** True when the words of `phrase` occur as consecutive whole words of `text`. */
function hasWords(text: string, phrase: string): boolean {
  const words = (value: string) => value.split(/[^A-Z0-9]+/).filter((word) => word !== '');
  const have = words(text);
  const want = words(phrase);
  return have.some((_, start) => want.every((word, i) => have[start + i] === word));
}

/** A version `YYYY.n` as its year and number, compared as numbers, never as a float. */
function versionParts(version: string): [number, number] {
  const [year = '', number = ''] = version.split('.');
  return [Number(year), Number(number)];
}

function greatestVersion(versions: readonly string[]): string {
  return [...versions].sort((a, b) => {
    const [ay, an] = versionParts(a);
    const [by, bn] = versionParts(b);
    return by - ay || bn - an;
  })[0] as string;
}

describe('DATA-rubric content', () => {
  it('one rubric file per issue', () => {
    expect([...FILES.keys()].sort()).toEqual(
      issues()
        .map((row) => row.id)
        .sort(),
    );
    for (const [name, file] of FILES) {
      expect(file.issue, name).toBe(name);
    }
  });

  it('family ids follow the key form and are unique', () => {
    const seen = new Set<string>();
    for (const { issue, family } of FAMILIES) {
      expect(parseFamilyKey(family.id), family.id).not.toBeNull();
      expect(family.id.startsWith(`${issue}.`), family.id).toBe(true);
      expect(seen.has(family.id), family.id).toBe(false);
      seen.add(family.id);
    }
  });

  it('between 45 and 60 families, at least one per issue', () => {
    expect(FAMILIES.length).toBeGreaterThanOrEqual(45);
    expect(FAMILIES.length).toBeLessThanOrEqual(60);
    for (const file of FILES.values()) {
      expect(file.families.length, file.issue).toBeGreaterThanOrEqual(1);
      expect(file.families.length, file.issue).toBeLessThanOrEqual(12);
    }
  });

  it('every phrase passes scanRubricPhrase', () => {
    for (const { id, key, text } of phrases()) {
      expect(scanRubricPhrase(text, 'en'), `${id} ${key}: ${text}`).toEqual([]);
    }
  });

  it('topic names, outcome names and exclusions carry no never-used word', () => {
    expect(neverUsedIn('Not: anti-boycott laws')).toEqual(['person_adjective']);
    expect(neverUsedIn('Not: measures about Palestinian groups')).toEqual(['identity']);
    expect(neverUsedIn('Not: rules that affect you')).toEqual(['second_person']);
    for (const file of FILES.values()) {
      expect(neverUsedIn(file.topic_name), `${file.issue}: ${file.topic_name}`).toEqual([]);
    }
    for (const { family } of FAMILIES) {
      for (const text of [family.topic_name, family.outcome_name, ...family.exclusions]) {
        expect(neverUsedIn(text), `${family.id}: ${text}`).toEqual([]);
      }
    }
  });

  it('no phrase starts with would and none is over 120 characters', () => {
    for (const { id, text } of phrases()) {
      expect(/^would\b/i.test(text), `${id}: ${text}`).toBe(false);
      expect(text.length, `${id}: ${text}`).toBeLessThanOrEqual(120);
    }
  });

  it('no phrase starts with an imperative verb', () => {
    for (const { id, text } of phrases()) {
      const first = (text.split(/\s+/)[0] ?? '').toLowerCase();
      expect(IMPERATIVE_VERBS.en.includes(first), `${id}: ${text}`).toBe(false);
    }
  });

  it('the issue topic name is not the goal name', () => {
    const names = new Map(issues().map((row) => [row.id, row.name]));
    for (const file of FILES.values()) {
      const goal = names.get(file.issue);
      expect(goal, file.issue).toBeDefined();
      expect(file.topic_name.toLowerCase(), file.issue).not.toBe(goal?.toLowerCase());
    }
  });

  it('family topic names are short noun phrases of at most 40 characters', () => {
    for (const { family } of FAMILIES) {
      expect(family.topic_name.length, `${family.id}: ${family.topic_name}`).toBeLessThanOrEqual(
        40,
      );
    }
  });

  it('every exclusion starts with "Not: "', () => {
    for (const { family } of FAMILIES) {
      expect(family.exclusions.length, family.id).toBeGreaterThanOrEqual(1);
      for (const text of family.exclusions) {
        expect(text.startsWith('Not: '), `${family.id}: ${text}`).toBe(true);
      }
    }
    for (const { family } of FAMILIES.filter(({ issue }) => issue === 'defund-israel')) {
      expect(
        family.exclusions.some((text) =>
          text.includes(
            'antisemitism or hate-crime measures; censures; Senate confirmation procedure',
          ),
        ),
        family.id,
      ).toBe(true);
    }
  });

  it('audit_full marks exactly the Israel and Medicare for All families', () => {
    for (const { issue, family } of FAMILIES) {
      expect(family.audit_full, family.id).toBe(ISSUES_WITH_FULL_AUDIT.has(issue));
    }
  });

  it('countries are codes or null, and every Israel family carries IL', () => {
    for (const { issue, family } of FAMILIES) {
      if (family.country !== null) {
        expect(family.country, family.id).toMatch(/^[A-Z]{2}$/);
      }
      if (issue === 'defund-israel') {
        expect(family.country, family.id).toBe('IL');
      }
    }
  });

  it('versions follow YYYY.n and the file carries the greatest', () => {
    for (const file of FILES.values()) {
      expect(file.version, file.issue).toMatch(VERSION);
      for (const family of file.families) {
        expect(family.version, family.id).toMatch(VERSION);
      }
      expect(file.version, file.issue).toBe(
        greatestVersion(file.families.map((family) => family.version)),
      );
    }
    expect(greatestVersion(['2026.9', '2026.10', '2025.12'])).toBe('2026.10');
  });

  it('families are listed in sort order and no sort repeats', () => {
    for (const file of FILES.values()) {
      const sorts = file.families.map((family) => family.sort);
      expect(sorts, file.issue).toEqual([...sorts].sort((a, b) => a - b));
      expect(new Set(sorts).size, file.issue).toBe(sorts.length);
    }
  });

  it('example keys parse and no key is in both lists', () => {
    for (const { family } of FAMILIES) {
      const { counted, not_counted: notCounted } = family.examples;
      expect(counted.length, family.id).toBeLessThanOrEqual(3);
      expect(notCounted.length, family.id).toBeLessThanOrEqual(3);
      for (const key of [...counted, ...notCounted]) {
        expect(parseMeasureKey(key), `${family.id}: ${key}`).not.toBeNull();
      }
      expect(
        counted.filter((key) => notCounted.includes(key)),
        family.id,
      ).toEqual([]);
    }
  });

  it('the _es keys are null', () => {
    for (const file of FILES.values()) {
      expect(file.topic_name_es, file.issue).toBeNull();
    }
    for (const { family } of FAMILIES) {
      expect(
        [
          family.topic_name_es,
          family.effect_phrase_es,
          family.reverse_phrase_es,
          family.outcome_name_es,
        ],
        family.id,
      ).toEqual([null, null, null, null]);
    }
  });

  it('every file has a money block with approved_on null', () => {
    expect(FILES.size).toBe(issues().length);
    for (const file of FILES.values()) {
      expect(RubricMoneyBlockSchema.safeParse(file.money).success, file.issue).toBe(true);
      expect(file.money.approved_on, file.issue).toBeNull();
    }
  });

  it('scan terms have the published form and are unique', () => {
    for (const file of FILES.values()) {
      const terms = file.money.scan_terms;
      expect(terms.length, file.issue).toBeGreaterThanOrEqual(1);
      expect(terms.length, file.issue).toBeLessThanOrEqual(100);
      expect(new Set(terms).size, file.issue).toBe(terms.length);
      for (const term of terms) {
        expect(term, file.issue).toMatch(SCAN_TERM);
        expect(term.length, `${file.issue}: ${term}`).toBeLessThanOrEqual(60);
      }
    }
  });

  it("the defund-israel subject is the proposal's", () => {
    expect(FILES.get('defund-israel')?.money.subject).toBe(ISRAEL_SUBJECT);
  });

  it('no scan term is an identity term', () => {
    const terms = identityTerms();
    expect(terms.length).toBeGreaterThan(0);
    expect(isIdentityName('ISRAELI', terms)).toBe(true);
    for (const file of FILES.values()) {
      for (const term of file.money.scan_terms) {
        expect(isIdentityName(term, terms), `${file.issue}: ${term}`).toBe(false);
      }
    }
  });

  it('money fields carry no never-used word', () => {
    expect(moneyFieldProblems('LOBBY')).toEqual(['lobby_sum']);
    expect(moneyFieldProblems('JEWISH')).toEqual(['identity']);
    expect(moneyFieldProblems('policy that affects you')).toEqual(['second_person']);
    for (const file of FILES.values()) {
      const { subject, scan_terms: terms, exclusions } = file.money;
      for (const text of [subject, ...terms, ...exclusions]) {
        expect(moneyFieldProblems(text), `${file.issue}: ${text}`).toEqual([]);
      }
    }
  });

  it('no gun, abortion or crypto term', () => {
    expect(
      RubricMoneyBlockSchema.safeParse({
        subject: 'A fixture subject',
        scan_terms: ['FIREARMS'],
        exclusions: [],
        approved_on: null,
      }).success,
    ).toBe(false);
    expect(hasWords('DEER HUNTING CLUB', 'HUNTING')).toBe(true);
    for (const file of FILES.values()) {
      for (const term of file.money.scan_terms) {
        expect(FORBIDDEN_SCAN_TERMS.test(term), `${file.issue}: ${term}`).toBe(false);
        for (const word of OTHER_FORBIDDEN_WORDS) {
          expect(hasWords(term, word), `${file.issue}: ${term}`).toBe(false);
        }
      }
    }
  });

  it('exclusions are whole-word phrases', () => {
    for (const file of FILES.values()) {
      const { exclusions } = file.money;
      expect(exclusions.length, file.issue).toBeLessThanOrEqual(50);
      for (const phrase of exclusions) {
        expect(phrase, file.issue).toMatch(SCAN_TERM);
        expect(phrase.length, `${file.issue}: ${phrase}`).toBeLessThanOrEqual(60);
      }
    }
  });
});
