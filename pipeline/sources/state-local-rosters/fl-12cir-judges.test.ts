import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  FL_12CIR_JUDGES,
  FL_12CIR_URL,
  parseFl12CirHtml,
  readFl12CirJudges,
} from './fl-12cir-judges.ts';

const READ_ON = '2026-12-24';
const NOW = new Date('2026-12-24T16:00:00.000Z');

const SAMPLE_HTML = `
<ul class="judges">
  <li class="isotope-item sarasota">
    <span class="thumb-info-title">
      <span class="thumb-info-inner">Chief Judge Dana Sample</span>
      <span class="thumb-info-type">Circuit Court Judge</span>
    </span>
    <p>private@example.org</p>
  </li>
  <li class="isotope-item manatee">
    <span class="thumb-info-title">
      <span class="thumb-info-inner">Judge Robin Example</span>
      <span class="thumb-info-type">Circuit Court Judge</span>
    </span>
  </li>
  <li class="isotope-item desoto">
    <span class="thumb-info-title">
      <span class="thumb-info-inner">Judge Casey Fixture</span>
      <span class="thumb-info-type">County Court Judge</span>
    </span>
  </li>
  <li class="isotope-item manatee">
    <span class="thumb-info-title">
      <span class="thumb-info-inner">Judge Morgan Tester</span>
      <span class="thumb-info-type">County Court Judge</span>
    </span>
  </li>
  <li class="isotope-item sarasota">
    <span class="thumb-info-title">
      <span class="thumb-info-inner">Judge Jordan Bench</span>
      <span class="thumb-info-type">County Court Judge</span>
    </span>
  </li>
  <li class="isotope-item">
    <span class="thumb-info-title">
      <span class="thumb-info-inner">Judge Missing County</span>
      <span class="thumb-info-type">County Court Judge</span>
    </span>
  </li>
  <li class="isotope-item sarasota">
    <span class="thumb-info-title">
      <span class="thumb-info-inner">Magistrate Pat Staff</span>
      <span class="thumb-info-type">General Magistrate</span>
    </span>
  </li>
  <li class="isotope-item sarasota">
    <span class="thumb-info-title">
      <span class="thumb-info-inner">TBD Vacancy</span>
      <span class="thumb-info-type">Circuit Court Judge</span>
    </span>
  </li>
</ul>`;

describe('Florida 12th Judicial Circuit judges directory', () => {
  it('parses both circuit judges and county court judges with normalized county names and skips magistrates/TBD/unassigned', () => {
    const parsed = parseFl12CirHtml(SAMPLE_HTML, { sourceUrl: FL_12CIR_URL, readOn: READ_ON });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(5);
    expect(
      parsed?.rows.map((r) => [
        r.unit.name,
        r.unit.kind,
        r.officeTitle,
        r.bodyName,
        r.holder?.full,
        r.role,
      ]),
    ).toEqual([
      ['DeSoto', 'county', 'County Court Judge', 'County Court', 'Casey Fixture', null],
      [
        'Florida',
        null,
        'Circuit Judge, Judicial Circuit 12',
        'Twelfth Judicial Circuit Court of Florida',
        'Dana Sample',
        'Chief Judge',
      ],
      ['Sarasota', 'county', 'County Court Judge', 'County Court', 'Jordan Bench', null],
      ['Manatee', 'county', 'County Court Judge', 'County Court', 'Morgan Tester', null],
      [
        'Florida',
        null,
        'Circuit Judge, Judicial Circuit 12',
        'Twelfth Judicial Circuit Court of Florida',
        'Robin Example',
        null,
      ],
    ]);
    expect(parsed?.unread).toEqual(['County Court Judge | Judge Missing County']);
    expect(JSON.stringify(parsed)).not.toMatch(/@|Magistrate|TBD/);
  });

  it('fetches cleanly and returns format on empty or invalid pages', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {
        [FL_12CIR_URL]: { body: SAMPLE_HTML, contentType: 'text/html' },
      }),
      now: NOW,
    });
    const res = await readFl12CirJudges(ctx);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.directory).toBe(FL_12CIR_JUDGES.key);
      expect(res.rows).toHaveLength(5);
    }

    const emptyCtx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {
        [FL_12CIR_URL]: {
          body: '<html><body><p>Empty</p></body></html>',
          contentType: 'text/html',
        },
      }),
      now: NOW,
    });
    expect(await readFl12CirJudges(emptyCtx)).toEqual({
      kind: 'format',
      directory: FL_12CIR_JUDGES.key,
      url: FL_12CIR_URL,
    });
  });
});
