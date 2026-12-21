import { createHash } from 'node:crypto';
import { BFormSchema } from '@citizenrun/shared';
import type { BForm } from '@citizenrun/shared';
import { expect, it } from 'vitest';
import { office } from '../bundle/testing/rows.ts';
import {
  makeElection,
  makeExtras,
  makeOffice,
  makeTrack,
} from '../ops/office-coverage/catalog/__fixtures__/zz-route.fixtures.ts';
import { evaluateRoute } from '../ops/office-coverage/catalog/evaluate.ts';
import { ballotLineOf, officeForms } from '../ops/office-coverage/report/adapt.ts';
import { runForms } from '../stages/s12-forms.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { entryRows, FormsFileSchema } from './collect.ts';
import { fixtureFlatPdf } from './forms.fixtures.ts';

const url = 'https://elections.example/blank.pdf';
const entry = {
  id: 'zz-primary',
  title: 'Primary declaration',
  kind: 'declaration' as const,
  office_types: ['mayor', 'city-council'],
  jurisdiction_key: null,
  ballot_line: ['party:democratic', 'party:republican'],
  source_url: url,
  field_map: null,
};

it('rejects duplicate, unresolved, mixed write-in and empty scope lists', () => {
  for (const lines of [
    [],
    ['party:alpha'],
    ['party:alpha', 'party:alpha'],
    [null, 'party:alpha'],
    ['independent', 'write_in'],
    ['party:alpha', 'unlisted'],
  ]) {
    expect(FormsFileSchema.safeParse([{ ...entry, ballot_line: lines }]).success).toBe(false);
  }
  expect(FormsFileSchema.safeParse([{ ...entry, office_types: ['mayor', 'mayor'] }]).success).toBe(
    false,
  );
  const both = FormsFileSchema.parse([
    { ...entry, office_types: ['mayor'], ballot_line: ['party:alpha', 'independent'] },
  ])[0];
  if (!both) throw Error('Expected two eligible lines');
  expect(entryRows('ZZ', both).map((row) => row.ballotLine)).toEqual([
    'party:alpha',
    'independent',
  ]);
});

it('downloads one blank, preserves its identity and matches only the named primary lines in the route audit', async () => {
  const bucket = createMemoryBucket();
  const body = await fixtureFlatPdf();
  const fetcher = fakeFetcher(bucket, { [url]: { body, contentType: 'application/pdf' } });
  const ctx = fixtureContext({ bucket, fetcher, now: new Date('2027-03-01T12:00:00.000Z') });
  const rows: BForm[] = [];
  const hash = createHash('sha256').update(body).digest('hex');
  const result = await runForms(
    ctx,
    'ZZ',
    () =>
      Promise.resolve({
        entries: FormsFileSchema.parse([{ ...entry, reviewed_sha256: hash }]),
        maps: new Map(),
      }),
    {
      dryRun: false,
      refusals: () => Promise.resolve(() => null),
      out: {
        async writeRows(name, source) {
          let count = 0;
          for await (const row of source) {
            if (name === 'forms') rows.push(BFormSchema.parse(row));
            count++;
          }
          return { name, rows: count, sha256: hash };
        },
      },
    },
  );
  expect(result.checks.every((c) => c.passed)).toBe(true);
  expect(fetcher.requests.map((r) => r.url)).toEqual([url]);
  expect(rows).toHaveLength(4);
  expect(new Set(rows.map((r) => r.source_key)).size).toBe(4);
  expect(new Set(rows.map((r) => r.asset)).size).toBe(1);
  for (const r of rows) {
    if (!r.office_type_id || !r.ballot_line) throw Error('unexpected generic form');
    expect(r.source_url).toBe(url);
    expect(r.sha256).toBe(hash);
    expect(r.source_key).toBe(
      `ZZ|${url}#office-type=${r.office_type_id}&ballot-line=${r.ballot_line}`,
    );
  }
  expect(officeForms(rows, office('fixture', { office_type_id: 'sheriff' }))).toEqual([]);
  const forms = officeForms(rows, office('fixture', { office_type_id: 'mayor' }));
  for (const [track, party, eligible] of [
    ['party_primary', 'democratic', true],
    ['party_primary', 'republican', true],
    ['party_primary', 'other', false],
    ['party_primary', null, false],
    ['write_in', 'democratic', false],
    ['independent', null, false],
    ['nonpartisan', null, false],
  ] as const) {
    const t = makeTrack({ track });
    const ballotLine = ballotLineOf(track, party);
    const verdict = evaluateRoute(
      makeOffice(),
      makeElection({ tracks: [t], party }),
      t,
      makeExtras({ forms, ballotLine }),
    );
    expect(verdict.cells.find((c) => c.requirement === 'run.documents')?.status).toBe(
      eligible ? 'usable' : 'missing',
    );
    expect(verdict.supported).toBe(eligible);
  }
});
