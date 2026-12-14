import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { labelFixedBlock } from '@citizenrun/ai';
import { parseMeasureKey, scanRubricPhrase } from '@citizenrun/shared/record';
import { describe, expect, it } from 'vitest';
import { RubricFileSchema, loadRubricFiles } from '../lib/data-files-records.ts';
import { dataDir } from '../lib/paths.ts';
import { parseYaml } from '../lib/yaml.ts';
import { BIssueFamilySchema } from '@citizenrun/shared/kinds';
import { fixtureRubricFile } from './label-queue.fixtures.ts';
import {
  SPIKE_REQUIRED_FAMILIES,
  familyCountryMap,
  familyVersionMap,
  issueFamilyRows,
  labelVocabulary,
  rubricMissingIssues,
  missingVersionBumps,
  relabelEntries,
  rubricChanges,
  rubricFamilies,
  rubricForPrompt,
} from './rubric.ts';
import type { RubricFamily } from './rubric.ts';

async function issueOrder(): Promise<readonly string[]> {
  const rows = parseYaml(await readFile(join(dataDir(), 'issues.yaml'), 'utf8'), 'issues.yaml') as {
    id: string;
  }[];
  return rows.map((row) => row.id);
}

async function committed(): Promise<readonly RubricFamily[]> {
  return rubricFamilies(await loadRubricFiles(), await issueOrder());
}

/** A rubric file's text with one family whose phrases can be replaced. */
function fixtureText(phrases: Partial<Record<'effect' | 'reverse' | 'outcome' | 'topic', string>>) {
  const quote = (text: string) => JSON.stringify(text);
  return [
    'issue: rent-housing',
    "version: '2026.1'",
    'topic_name: Fixture housing costs',
    'topic_name_es: null',
    'families:',
    '  - id: rent-housing.fixture-family',
    `    topic_name: ${quote(phrases.topic ?? 'Fixture rent limits')}`,
    `    effect_phrase: ${quote(phrases.effect ?? 'limit how much fixture rent can rise')}`,
    `    reverse_phrase: ${quote(phrases.reverse ?? 'remove a limit on how much fixture rent can rise')}`,
    `    outcome_name: ${quote(phrases.outcome ?? 'limits on fixture rent increases')}`,
    '    topic_name_es: null',
    '    effect_phrase_es: null',
    '    reverse_phrase_es: null',
    '    outcome_name_es: null',
    '    exclusions: []',
    '    country: null',
    '    audit_full: false',
    '    sort: 1',
    "    version: '2026.1'",
    '    examples: { counted: [], not_counted: [] }',
    'money: { subject: Fixture housing costs, scan_terms: [], exclusions: [], approved_on: null }',
    '',
  ].join('\n');
}

function messages(text: string): string[] {
  const result = RubricFileSchema.safeParse(parseYaml(text, 'fixture.yaml'));
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
}

describe('PIPE-rubric', () => {
  it('the committed rubric validates and gives the families in issue order, then id order', async () => {
    const order = await issueOrder();
    const files = await loadRubricFiles();
    expect(order).toHaveLength(19);
    expect([...files.keys()].sort()).toEqual([...order].sort());
    const families = rubricFamilies(files, order);
    const keys = families.map((family) => ({
      place: order.indexOf(family.issueId),
      id: family.familyId,
    }));
    const sorted = [...keys].sort(
      (a, b) => a.place - b.place || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
    expect(keys).toEqual(sorted);
    expect(
      families.map((family) => family.issueId).filter((v, i, a) => a.indexOf(v) === i),
    ).toEqual(order);
    for (const family of families) {
      expect(family.issueTopicName).toBe(files.get(family.issueId)?.topic_name);
      expect(family.version).toMatch(/^[0-9]{4}\.[0-9]+$/);
    }
  });

  it('every required family exists', async () => {
    const families = new Map((await committed()).map((family) => [family.familyId, family]));
    expect(SPIKE_REQUIRED_FAMILIES).toHaveLength(10);
    const expected: Record<string, { country: string | null; auditFull: boolean }> = {
      'defund-israel.military-aid-israel': { country: 'IL', auditFull: true },
      'defund-israel.anti-boycott-laws': { country: 'IL', auditFull: true },
      'medicare-for-all.single-payer': { country: null, auditFull: true },
      'medicare-for-all.public-option': { country: null, auditFull: true },
      'medicare-for-all.premium-help': { country: null, auditFull: true },
      'foreign-wars.remove-forces-iran': { country: 'IR', auditFull: false },
      'foreign-wars.remove-forces-venezuela': { country: 'VE', auditFull: false },
      'climate.emission-limits': { country: null, auditFull: false },
      'rent-housing.limit-rent-increases': { country: null, auditFull: false },
      'rent-housing.allow-more-homes': { country: null, auditFull: false },
    };
    expect([...SPIKE_REQUIRED_FAMILIES].sort()).toEqual(Object.keys(expected).sort());
    for (const id of SPIKE_REQUIRED_FAMILIES) {
      const family = families.get(id);
      expect(family, id).toBeDefined();
      expect({ country: family?.country, auditFull: family?.auditFull }, id).toEqual(expected[id]);
    }
    const israel = families.get('defund-israel.military-aid-israel');
    expect(israel?.topicName).toBe('Israel: military aid');
    expect(israel?.effectPhrase).toBe('provide weapons or military aid to Israel');
    expect(israel?.reversePhrase).toBe('block or cut weapons or military aid to Israel');
    expect(israel?.outcomeName).toBe('weapons or military aid to Israel');
    expect(families.get('climate.emission-limits')?.reversePhrase).toBe(
      'remove a limit on greenhouse-gas emissions',
    );
    expect(families.get('climate.emission-limits')?.outcomeName).toBe(
      'limits on greenhouse-gas emissions',
    );
    expect(families.get('foreign-wars.remove-forces-iran')?.effectPhrase).toBe(
      'direct the President to remove US forces from hostilities with Iran',
    );
    const rent = families.get('rent-housing.limit-rent-increases');
    expect(rent?.effectPhrase).toBe('limit how much rent can rise each year');
    expect(rent?.reversePhrase).toBe('remove or loosen a limit on how much rent can rise');
    expect(rent?.exclusions).toEqual([
      'Not: antisemitism or hate-crime measures; censures; Senate confirmation procedure',
    ]);
    expect(families.get('rent-housing.allow-more-homes')?.effectPhrase).toBe(
      'allow more homes on land now zoned for fewer',
    );
    // One country, one family: no country is shared by two war-powers families. The military
    // spending family is a budget family and carries none.
    expect(families.get('foreign-wars.military-spending')?.country).toBeNull();
    const warCountries = [...families.values()]
      .filter(
        (family) =>
          family.issueId === 'foreign-wars' && family.familyId !== 'foreign-wars.military-spending',
      )
      .map((family) => family.country);
    expect(warCountries.every((country) => country !== null)).toBe(true);
    expect(new Set(warCountries).size).toBe(warCountries.length);
  });

  it('every phrase passes the scan', async () => {
    const files = await loadRubricFiles();
    for (const file of files.values()) {
      expect(scanRubricPhrase(file.topic_name, 'en'), file.issue).toEqual([]);
    }
    for (const family of await committed()) {
      for (const phrase of [
        family.topicName,
        family.effectPhrase,
        family.reversePhrase,
        family.outcomeName,
      ]) {
        expect(scanRubricPhrase(phrase, 'en'), `${family.familyId}: ${phrase}`).toEqual([]);
      }
    }
  });

  it('the fixture text with plain phrases parses', () => {
    expect(messages(fixtureText({}))).toEqual([]);
  });

  it('a phrase containing "pro-" as a label for a person fails', () => {
    expect(messages(fixtureText({ effect: 'be pro-Israel' }))).toContain(
      'rubric phrase rule person_adjective',
    );
  });

  it('"vote against" fails', () => {
    expect(messages(fixtureText({ reverse: 'vote against a limit on rent' }))).toContain(
      'rubric phrase rule imperative',
    );
  });

  it('"you" fails', () => {
    expect(messages(fixtureText({ outcome: 'limits on the rent you pay' }))).toContain(
      'rubric phrase rule second_person',
    );
  });

  it('a phrase that starts with "would" fails', () => {
    expect(messages(fixtureText({ effect: 'would limit rents' }))).toContain(
      'rubric phrase rule starts_with_would',
    );
  });

  it('a phrase naming a party fails', () => {
    expect(messages(fixtureText({ topic: 'Republican rent plan' }))).toContain(
      'rubric phrase rule party',
    );
  });

  it('the block is byte-identical for the same files', async () => {
    const order = await issueOrder();
    const files = await loadRubricFiles();
    const first = labelFixedBlock(rubricForPrompt(rubricFamilies(files, order)));
    const second = labelFixedBlock(rubricForPrompt(rubricFamilies(files, order)));
    const reread = labelFixedBlock(rubricForPrompt(rubricFamilies(await loadRubricFiles(), order)));
    expect(second).toBe(first);
    expect(reread).toBe(first);
    expect(first).toContain('Issue defund-israel: Israel\nFamily defund-israel.anti-boycott-laws');
    expect(first.indexOf('Issue rent-housing:')).toBeLessThan(first.indexOf('Issue climate:'));
  });

  it('the vocabulary holds the issue, family and country ids in order, with each version', async () => {
    const families = await committed();
    const vocabulary = labelVocabulary(families);
    expect(vocabulary.issues).toEqual(await issueOrder());
    expect(vocabulary.families).toEqual(families.map((family) => family.familyId));
    expect(vocabulary.countries[0]).toBe('IL');
    expect(new Set(vocabulary.countries).size).toBe(vocabulary.countries.length);
    expect(vocabulary.countries).toEqual(expect.arrayContaining(['IL', 'IR', 'VE']));
    expect(vocabulary.rubricVersions['climate.emission-limits']).toBe(
      families.find((family) => family.familyId === 'climate.emission-limits')?.version,
    );
  });

  it("a version bump queues only that issue's measures", async () => {
    const previous = await committed();
    const current = previous.find((family) => family.familyId === 'climate.fossil-fuel-approvals');
    if (current === undefined) throw new Error('no climate.fossil-fuel-approvals');
    const [year = '', n = ''] = current.version.split('.');
    const next = [year, String(Number(n) + 1)].join('.');
    const edit = (version: string) =>
      previous.map((family) =>
        family.familyId === 'climate.fossil-fuel-approvals'
          ? { ...family, effectPhrase: 'approve permits for fossil-fuel plants', version }
          : family,
      );
    const raised = rubricChanges(previous, edit(next));
    expect(raised).toEqual([
      {
        familyId: 'climate.fossil-fuel-approvals',
        issueId: 'climate',
        change: 'changed',
        versionRaised: true,
      },
    ]);
    expect(missingVersionBumps(raised)).toEqual([]);
    const text = (n: string, issues: string[]) => ({
      versionKey: `congress:119:hr:${n}@ih`,
      textSha256: n.repeat(64).slice(0, 64),
      body: 'us-house',
      lastVoteOn: '2026-01-08',
      issues,
      estInputTokens: 7000,
    });
    const tagged = [
      text('1', ['climate']),
      text('2', ['defund-israel']),
      text('3', ['defund-israel', 'climate']),
    ];
    const now = '2026-11-30T00:00:00.000Z';
    const entries = relabelEntries(raised, tagged, now);
    expect(entries.map((entry) => entry.version_key)).toEqual([
      'congress:119:hr:1@ih',
      'congress:119:hr:3@ih',
    ]);
    expect(entries[0]).toEqual({
      kind: 'label_a',
      text_sha256: '1'.repeat(64),
      body: 'us-house',
      version_key: 'congress:119:hr:1@ih',
      items: null,
      page_url: null,
      last_vote_on: '2026-01-08',
      est_input_tokens: 7000,
      attempt: 1,
      enqueued_at: now,
    });
    const same = rubricChanges(previous, edit(current.version));
    expect(missingVersionBumps(same)).toEqual(['climate.fossil-fuel-approvals']);
    expect(rubricChanges(previous, previous)).toEqual([]);
    expect(relabelEntries([], tagged, now)).toEqual([]);
  });

  it('versions compare numerically and additions and removals are changes', async () => {
    const previous = await committed();
    const [first, ...rest] = previous;
    if (first === undefined) throw new Error('no family');
    const tenth = previous.map((family) =>
      family.familyId === first.familyId
        ? { ...family, outcomeName: 'x', version: '2026.10' }
        : family,
    );
    const nine = previous.map((family) =>
      family.familyId === first.familyId
        ? { ...family, outcomeName: 'y', version: '2026.9' }
        : family,
    );
    expect(rubricChanges(nine, tenth)[0]?.versionRaised).toBe(true);
    expect(rubricChanges(tenth, nine)[0]?.versionRaised).toBe(false);
    expect(rubricChanges(previous, rest)).toEqual([
      { familyId: first.familyId, issueId: first.issueId, change: 'removed', versionRaised: false },
    ]);
    expect(rubricChanges(rest, previous)[0]?.change).toBe('added');
  });

  it('example keys are real keys', async () => {
    for (const family of await committed()) {
      for (const key of [...family.examples.counted, ...family.examples.notCounted]) {
        expect(parseMeasureKey(key), `${family.familyId}: ${key}`).not.toBeNull();
      }
    }
    const families = new Map((await committed()).map((family) => [family.familyId, family]));
    expect(families.get('defund-israel.military-aid-israel')?.examples.counted).toContain(
      'congress:119:sjres:41',
    );
    expect(families.get('foreign-wars.remove-forces-venezuela')?.examples.counted).toEqual(
      expect.arrayContaining(['congress:119:hconres:64', 'congress:119:sjres:98']),
    );
    expect(families.get('climate.emission-limits')?.examples.counted).toContain(
      'congress:119:hjres:35',
    );
    expect(families.get('medicare-for-all.premium-help')?.examples.counted).toContain(
      'congress:119:hr:1834',
    );
    expect(families.get('rent-housing.allow-more-homes')?.examples.counted).toContain(
      'openstates:ocd-bill/fec5d690-b840-494a-af94-9a0ffef2a20b',
    );
    expect(
      families
        .get('defund-israel.military-aid-israel')
        ?.examples.notCounted.some((key) => key.startsWith('congress:118:hres:')),
    ).toBe(true);
  });

  it('family versions', async () => {
    const files = await loadRubricFiles();
    const versions = familyVersionMap(files);
    const families = await committed();
    expect(versions.size).toBe(families.length);
    for (const family of families) {
      expect(versions.get(family.familyId)).toBe(family.version);
    }
  });

  it('family countries', async () => {
    const files = await loadRubricFiles();
    const countries = familyCountryMap(files);
    const families = await committed();
    expect(countries.size).toBe(families.length);
    for (const family of families) {
      expect(countries.get(family.familyId)).toBe(family.country);
    }
    expect(countries.get('foreign-wars.ukraine-aid')).toBe('UA');
    expect(countries.get('foreign-wars.military-spending')).toBeNull();
  });

  it('issue family rows parse', async () => {
    const files = await loadRubricFiles();
    const rows = issueFamilyRows(files);
    expect(rows).toHaveLength((await committed()).length);
    for (const row of rows) {
      expect(() => BIssueFamilySchema.parse(row)).not.toThrow();
      expect(row).not.toHaveProperty('audit_full');
      expect(row).not.toHaveProperty('examples');
      const file = files.get(row.issue_id);
      expect(row.issue_topic_name).toBe(file?.topic_name);
    }
    for (const issue of new Set(rows.map((row) => row.issue_id))) {
      const names = new Set(
        rows.filter((row) => row.issue_id === issue).map((r) => r.issue_topic_name),
      );
      expect(names.size).toBe(1);
    }
    const aid = rows.find((row) => row.source_key === 'defund-israel.military-aid-israel');
    expect(aid).toMatchObject({
      issue_id: 'defund-israel',
      country: 'IL',
      version: familyVersionMap(files).get('defund-israel.military-aid-israel'),
    });
  });

  it('missing issues', () => {
    const partial = new Map([
      ['a', fixtureRubricFile('a', ['one'])],
      ['b', fixtureRubricFile('b', [])],
    ]);
    expect(rubricMissingIssues(['a', 'b', 'c'], partial)).toEqual(['b', 'c']);
    const whole = new Map([
      ['a', fixtureRubricFile('a', ['one'])],
      ['b', fixtureRubricFile('b', ['two'])],
      ['c', fixtureRubricFile('c', ['three'])],
    ]);
    expect(rubricMissingIssues(['a', 'b', 'c'], whole)).toEqual([]);
  });
});
