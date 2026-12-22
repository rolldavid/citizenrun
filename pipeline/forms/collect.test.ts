import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { SourceEntrySchema } from '../lib/data-files.ts';
import { DataFileError, parseYamlWith } from '../lib/yaml.ts';
import { sortedStateCodes } from '../stages/s06-crawl.ts';
import { loadFormsLibrary, loadFormsRefusals } from '../stages/s12-forms.ts';
import { filingsRunContext, memoryBucket } from '../testing/filings.ts';
import {
  ManualSeedSchema,
  collectForm,
  entryRows,
  formsDueWeekly,
  formsFileSchemaFor,
  formsRefusals,
  seedAsOf,
  seedForm,
  statesForFormsRun,
} from './collect.ts';
import type { FormEntry, FormStateRecord } from './collect.ts';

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
        ballotLine: 'independent',
        sourceUrl: base.source_url,
        sourceKey: `ZZ|${base.source_url}`,
      },
    ]);
  });

  it('one office type gives one row with it', () => {
    expect(entryRows('ZZ', { ...base, office_types: ['school-board'] })).toEqual([
      {
        officeTypeId: 'school-board',
        ballotLine: 'independent',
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

describe('forms seed with an archive capture', () => {
  const URL = 'https://elections.fixture.example/forms/notice.pdf';
  const CAPTURE = `https://web.archive.org/web/20260424161603/${URL}`;
  const NOW = '2026-12-06T20:00:00.000Z';
  const load = () => Promise.resolve({ entries: parse(ENTRY), maps: new Map() } as const);
  const pdfFile = (): string => {
    const file = join(mkdtempSync(join(tmpdir(), 'forms-seed-')), 'form.pdf');
    writeFileSync(file, '%PDF-1.7\n% fixture\n');
    return file;
  };

  it('records the capture and its instant, which is the copy as-of date', async () => {
    const bucket = memoryBucket();
    const ctx = filingsRunContext({ bucket, now: NOW });
    const { sha256 } = await seedForm(
      ctx,
      { file: pdfFile(), sourceUrl: URL, state: 'ZZ', archiveUrl: CAPTURE },
      load,
    );
    const seed = await bucket.getJson(
      bucketKeys.formsManual('ZZ', sha256, 'json'),
      ManualSeedSchema,
    );
    expect(seed).toMatchObject({
      source_url: URL,
      seeded_at: NOW,
      fetched_at: '2026-04-24T16:16:03.000Z',
      archive_url: CAPTURE,
    });
    expect(seed === null ? null : seedAsOf(seed)).toBe('2026-04-24T16:16:03.000Z');
  });

  it('a copy seeded without a capture is as of the day it was seeded', async () => {
    const bucket = memoryBucket();
    const ctx = filingsRunContext({ bucket, now: NOW });
    const { sha256 } = await seedForm(ctx, { file: pdfFile(), sourceUrl: URL, state: 'ZZ' }, load);
    const seed = await bucket.getJson(
      bucketKeys.formsManual('ZZ', sha256, 'json'),
      ManualSeedSchema,
    );
    expect(seed?.fetched_at).toBeUndefined();
    expect(seed?.archive_url).toBeUndefined();
    expect(seed === null ? null : seedAsOf(seed)).toBe(NOW);
  });

  it('a live copy is as of the instant the owner saved it', async () => {
    const bucket = memoryBucket();
    const ctx = filingsRunContext({ bucket, now: NOW });
    const saved = '2026-04-20T10:00:00.000Z';
    const { sha256 } = await seedForm(
      ctx,
      { file: pdfFile(), sourceUrl: URL, state: 'ZZ', fetchedAt: saved },
      load,
    );
    const seed = await bucket.getJson(
      bucketKeys.formsManual('ZZ', sha256, 'json'),
      ManualSeedSchema,
    );
    expect(seed?.archive_url).toBeUndefined();
    expect(seed === null ? null : seedAsOf(seed)).toBe(saved);
  });

  it('refuses a save instant that is not one, is after the run, or comes with a capture', async () => {
    const bucket = memoryBucket();
    const ctx = filingsRunContext({ bucket, now: NOW });
    for (const input of [
      { fetchedAt: 'yesterday' },
      { fetchedAt: '2027-01-01T00:00:00.000Z' },
      { fetchedAt: '2026-04-20T10:00:00.000Z', archiveUrl: CAPTURE },
    ]) {
      await expect(
        seedForm(ctx, { file: pdfFile(), sourceUrl: URL, state: 'ZZ', ...input }, load),
      ).rejects.toMatchObject({ name: 'FormsSeedError', code: 'forms_seed.bad_fetched_at' });
    }
    expect(bucket.keys()).toEqual([]);
  });

  it('refuses a capture of another URL, or one with no real instant, and writes nothing', async () => {
    const bucket = memoryBucket();
    const ctx = filingsRunContext({ bucket, now: NOW });
    for (const archiveUrl of [
      'https://web.archive.org/web/20260424161603/https://elections.fixture.example/forms/other.pdf',
      `https://web.archive.org/web/20261399161603/${URL}`,
      `https://web.archive.org/web/20270101000000/${URL}`,
    ]) {
      await expect(
        seedForm(ctx, { file: pdfFile(), sourceUrl: URL, state: 'ZZ', archiveUrl }, load),
      ).rejects.toMatchObject({ name: 'FormsSeedError', code: 'forms_seed.archive_mismatch' });
    }
    expect(bucket.keys()).toEqual([]);
  });
});

describe('Oklahoma statewide declarations', () => {
  it('assigns the archived packets only to the offices each covers', async () => {
    const { entries } = await loadFormsLibrary('OK');
    const packets = entries.filter((entry) => entry.kind === 'declaration');
    const packetsFor = (type: string) =>
      packets
        .filter((entry) => entryRows('OK', entry).some((row) => row.officeTypeId === type))
        .map((entry) => new URL(entry.source_url).pathname.split('/').at(-1));
    for (const type of [
      'governor',
      'attorney-general',
      'state-treasurer',
      'state-education-board',
    ]) {
      expect(packetsFor(type)).toEqual(['2026-governor-state-officers-filing-packet.pdf']);
    }
    expect(packetsFor('insurance-commissioner')).toEqual([
      '2026-insurance-commissioner-filing-packet.pdf',
    ]);
    expect(packetsFor('utility-commission')).toEqual([
      '2026-corporation-commissioner-filing-packet.pdf',
    ]);
    expect(packetsFor('labor-commissioner')).toEqual(['2026-labor-commissioner-filing-packet.pdf']);
    expect(packetsFor('statewide-executive-other')).toEqual([]);
  });
});

describe('a refused host', () => {
  const FORM_URL = 'https://elections.fixture.example/forms/notice.pdf';
  const NOW = '2026-12-06T20:00:00.000Z';
  const SAVED = '2026-12-06T09:00:00.000Z';
  const load = () => Promise.resolve({ entries: parse(ENTRY), maps: new Map() } as const);
  const entry = (): FormEntry => {
    const found = parse(ENTRY)[0];
    if (found === undefined) {
      throw new Error('fixture entry missing');
    }
    return found;
  };
  const pdfFile = (body: string): string => {
    const file = join(mkdtempSync(join(tmpdir(), 'forms-refused-')), 'form.pdf');
    writeFileSync(file, body);
    return file;
  };
  const source = (id: string, hosts: string[], extra: Record<string, unknown>) =>
    SourceEntrySchema.parse({
      id,
      kind: 'crawl_host',
      name: 'Fixture',
      publisher: 'Fixture',
      url: `https://${hosts[0] ?? 'fixture.example'}/`,
      terms_url: null,
      terms_read_on: null,
      basis: 'Fixture',
      licence_spdx: null,
      attribution: null,
      robots_checked_on: null,
      ci_status: 'unknown',
      notes: null,
      hosts,
      ...extra,
    });

  it('names forbidden, link-only and terms-refused hosts, and no other', () => {
    const refusalOf = formsRefusals(
      [
        source('zz-forbidden', ['sos.forbidden.example'], { forbidden: true }),
        source('zz-link', ['www.link.example'], { link_only: true }),
        source('zz-read', ['elections.fixture.example'], {}),
      ],
      [
        { host: 'terms.fixture.example', decision: 'refuse' },
        { host: 'allowed.fixture.example', decision: 'allow' },
      ],
    );
    expect(refusalOf('sos.forbidden.example')).toBe('forbidden');
    expect(refusalOf('files.sos.forbidden.example')).toBe('forbidden');
    expect(refusalOf('www.link.example')).toBe('link_only');
    expect(refusalOf('terms.fixture.example')).toBe('terms');
    expect(refusalOf('allowed.fixture.example')).toBeNull();
    expect(refusalOf('elections.fixture.example')).toBeNull();
  });

  it('keeps all Michigan.gov candidate forms out of automated collection', async () => {
    const refusalOf = await loadFormsRefusals();
    const { entries } = await loadFormsLibrary('MI');
    expect(entries.length).toBeGreaterThan(0);
    expect(new Set(entries.map((e) => refusalOf(new URL(e.source_url).hostname)))).toEqual(
      new Set(['link_only']),
    );
    expect(refusalOf('www.example-city.test')).toBeNull();
  });

  it('keeps the separate Indiana forms catalog under the portal decision', async () => {
    const refusalOf = await loadFormsRefusals();
    const { entries } = await loadFormsLibrary('IN');
    expect(entries.length).toBeGreaterThan(0);
    expect(refusalOf('www.in.gov')).toBe('link_only');
    expect(refusalOf('forms.in.gov')).toBe('link_only');
    for (const entry of entries) {
      expect(refusalOf(new URL(entry.source_url).hostname)).toBe('link_only');
    }
  });

  it('every Nebraska form host is refused by the repository registers', async () => {
    const refusalOf = await loadFormsRefusals();
    const { entries } = await loadFormsLibrary('NE');
    expect(entries.length).toBeGreaterThan(0);
    expect(new Set(entries.map((e) => refusalOf(new URL(e.source_url).hostname)))).toEqual(
      new Set(['forbidden']),
    );
  });

  it('uses the newest seeded copy, as of its save, never the fetched file, and makes no request', async () => {
    const bucket = memoryBucket();
    const older = await seedForm(
      filingsRunContext({ bucket, now: NOW }),
      {
        file: pdfFile('%PDF-1.7\n% older\n'),
        sourceUrl: FORM_URL,
        state: 'ZZ',
        fetchedAt: '2026-11-01T09:00:00.000Z',
      },
      load,
    );
    const newer = await seedForm(
      filingsRunContext({ bucket, now: NOW }),
      { file: pdfFile('%PDF-1.7\n% newer\n'), sourceUrl: FORM_URL, state: 'ZZ', fetchedAt: SAVED },
      load,
    );
    expect(newer.sha256).not.toBe(older.sha256);
    const fetchedBefore: FormStateRecord = {
      id: entry().id,
      source_url: FORM_URL,
      sha256: 'a'.repeat(64),
      etag: '"fixture-etag"',
      last_modified: null,
      validators: true,
      checked_at: '2026-12-05T00:00:00.000Z',
      origin: 'fetched',
      last_result: 'ok',
      last_attempt_at: '2026-12-05T00:00:00.000Z',
    };
    // The context's fetcher throws on any call: a request would fail the test.
    const ctx = filingsRunContext({ bucket, now: '2026-12-07T08:00:00.000Z' });
    const out = await collectForm(ctx, 'ZZ', entry(), fetchedBefore, 'forbidden');
    expect(out.refusal).toBe('forbidden');
    expect(out.result).toBe('seeded');
    expect(out.record).toMatchObject({
      sha256: newer.sha256,
      checked_at: SAVED,
      origin: 'seeded',
      last_result: 'seeded',
      validators: false,
    });
    expect(out.bytes === null ? null : new TextDecoder().decode(out.bytes)).toContain('newer');
  });

  it('with no seeded copy the form has no file and keeps its refusal', async () => {
    const ctx = filingsRunContext({ bucket: memoryBucket(), now: NOW });
    const out = await collectForm(ctx, 'ZZ', entry(), null, 'terms');
    expect(out).toMatchObject({ bytes: null, result: 'disallowed', refusal: 'terms' });
    expect(out.record).toMatchObject({ sha256: null, checked_at: null, origin: null });
  });
});
