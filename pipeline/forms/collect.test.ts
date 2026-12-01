import { describe, expect, it } from 'vitest';
import { DataFileError, parseYamlWith } from '../lib/yaml.ts';
import { sortedStateCodes } from '../stages/s06-crawl.ts';
import { entryRows, formsDueWeekly, formsFileSchemaFor, statesForFormsRun } from './collect.ts';
import type { FormEntry } from './collect.ts';

const LABEL = 'data/forms/zz.yaml';
const OFFICE_TYPES: ReadonlySet<string> = new Set([
  'county-commission',
  'school-board',
  'city-council',
]);

const ENTRY = `- id: zz-fixture-notice
  kind: declaration
  title: Fixture Notice of Candidacy
  office_types: [county-commission, school-board]
  jurisdiction_key: null
  ballot_line: null
  source_url: https://elections.fixture.example/forms/notice.pdf
  field_map: data/forms/zz/zz-fixture-notice.fieldmap.yaml
- id: zz-fixture-petition
  kind: petition
  title: Fixture Petition
  office_types: null
  jurisdiction_key: census:000001
  ballot_line: independent
  source_url: https://elections.fixture.example/forms/petition.pdf
  field_map: null
`;

function parse(text: string): readonly FormEntry[] {
  return parseYamlWith(text, LABEL, formsFileSchemaFor('ZZ', OFFICE_TYPES));
}

function problems(text: string): readonly string[] {
  try {
    parse(text);
  } catch (error) {
    if (error instanceof DataFileError) {
      return error.problems;
    }
    throw error;
  }
  return [];
}

describe('the forms file', () => {
  it('a valid file parses', () => {
    const entries = parse(ENTRY);
    expect(entries.map((entry) => entry.id)).toEqual(['zz-fixture-notice', 'zz-fixture-petition']);
    expect(entries[1]?.ballot_line).toBe('independent');
  });

  const cases: readonly [string, string, string][] = [
    ['a duplicate id', ENTRY.replace('id: zz-fixture-petition', 'id: zz-fixture-notice'), '[1].id'],
    ['a duplicate URL', ENTRY.replace('forms/petition.pdf', 'forms/notice.pdf'), '[1].source_url'],
    [
      'an http URL',
      ENTRY.replace(
        'https://elections.fixture.example/forms/petition',
        'http://elections.fixture.example/forms/petition',
      ),
      '[1].source_url',
    ],
    ['a URL with #', ENTRY.replace('petition.pdf', 'petition.pdf#page=2'), '[1].source_url'],
    [
      "an id with another state's prefix",
      ENTRY.replace('id: zz-fixture-petition', 'id: nc-fixture-petition'),
      '[1].id',
    ],
    [
      'an unknown office type',
      ENTRY.replace('[county-commission, school-board]', '[county-commission, fixture-unknown]'),
      '[0].office_types[1]',
    ],
    [
      'a field map at another path',
      ENTRY.replace(
        'data/forms/zz/zz-fixture-notice.fieldmap.yaml',
        'data/forms/zz/zz-other.fieldmap.yaml',
      ),
      '[0].field_map',
    ],
  ];
  for (const [label, text, path] of cases) {
    it(`${label} fails with its YAML path`, () => {
      const found = problems(text);
      expect(found.length, label).toBeGreaterThan(0);
      expect(
        found.some((problem) => problem.startsWith(`${LABEL}: ${path} (line`)),
        found.join('\n'),
      ).toBe(true);
    });
  }

  it('more than 200 entries fail', () => {
    const entry = (i: number) =>
      [
        `- id: zz-fixture-${String(i)}`,
        '  kind: other',
        `  title: Fixture Form ${String(i)}`,
        '  office_types: null',
        '  jurisdiction_key: null',
        '  ballot_line: null',
        `  source_url: https://elections.fixture.example/forms/f${String(i)}.pdf`,
        '  field_map: null',
      ].join('\n');
    const text = (n: number) => `${Array.from({ length: n }, (_, i) => entry(i)).join('\n')}\n`;
    expect(parse(text(200))).toHaveLength(200);
    expect(problems(text(201)).length).toBeGreaterThan(0);
  });
});

describe('rows per entry', () => {
  const base = parse(ENTRY)[1] as FormEntry;

  it('no office types give one row with none', () => {
    expect(entryRows('ZZ', { ...base, office_types: null })).toEqual([
      {
        officeTypeId: null,
        sourceUrl: base.source_url,
        sourceKey: `ZZ|${base.source_url}`,
      },
    ]);
  });

  it('one office type gives one row with it', () => {
    expect(entryRows('ZZ', { ...base, office_types: ['school-board'] })).toEqual([
      {
        officeTypeId: 'school-board',
        sourceUrl: base.source_url,
        sourceKey: `ZZ|${base.source_url}`,
      },
    ]);
  });

  it('three office types give three rows with the fragment and distinct keys', () => {
    const rows = entryRows('ZZ', {
      ...base,
      office_types: ['county-commission', 'school-board', 'city-council'],
    });
    expect(rows.map((row) => row.sourceUrl)).toEqual([
      `${base.source_url}#office-type=county-commission`,
      `${base.source_url}#office-type=school-board`,
      `${base.source_url}#office-type=city-council`,
    ]);
    expect(new Set(rows.map((row) => row.sourceKey)).size).toBe(3);
  });
});

describe('the weekly rotation', () => {
  const week = [
    '2026-11-30',
    '2026-12-01',
    '2026-12-02',
    '2026-12-03',
    '2026-12-04',
    '2026-12-05',
    '2026-12-06',
  ];

  it('each of the 51 is due on exactly one of seven consecutive dates', () => {
    const codes = sortedStateCodes();
    expect(codes).toHaveLength(51);
    for (const code of codes) {
      expect(
        week.filter((day) => formsDueWeekly(code, day)),
        code,
      ).toHaveLength(1);
    }
  });

  // By hand: in the alphabetical list of the 51 counted from 0, NC is 27 and WA is 47.
  // 27 mod 7 = 6 (Sunday, Monday being 0) and 47 mod 7 = 5 (Saturday).
  it('North Carolina is due on Sunday 6 December 2026 and Washington on Saturday the 5th', () => {
    expect(week.filter((day) => formsDueWeekly('NC', day))).toEqual(['2026-12-06']);
    expect(week.filter((day) => formsDueWeekly('WA', day))).toEqual(['2026-12-05']);
  });

  it('statesForFormsRun splits by the day only when weekly', () => {
    expect(statesForFormsRun(['NC', 'WA'], '2026-12-05', false)).toEqual({
      due: ['NC', 'WA'],
      notDue: [],
    });
    expect(statesForFormsRun(['NC', 'WA'], '2026-12-05', true)).toEqual({
      due: ['WA'],
      notDue: ['NC'],
    });
    expect(statesForFormsRun(['NC', 'WA'], '2026-12-06', true)).toEqual({
      due: ['NC'],
      notDue: ['WA'],
    });
  });
});
