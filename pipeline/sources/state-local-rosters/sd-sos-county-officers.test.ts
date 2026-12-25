import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  SD_AUDITORS_API_URL,
  SD_COMBINED_FINANCE_COUNTIES,
  parseSdRegistersOfDeedsPages,
  parseSdTotalVoteAuditors,
  readSdSosAuditors,
} from './sd-sos-county-officers.ts';
import { cleanRows, rowCarriesContact } from './types.ts';
import type { PdfItem } from './va.ts';

const SAMPLE_SD_AUDITORS_JSON = JSON.stringify({
  data: [
    {
      county: 'Minnehaha',
      firstName: 'Leah',
      lastName: 'Anderson',
      title: 'County Auditor',
      phone: '(605) 555-0101',
      email: 'auditor@minnehaha.example',
      address1: '415 N Dakota Ave, Sioux Falls, SD 57104',
    },
    {
      county: 'Brookings',
      firstName: 'Lori',
      lastName: 'Schultz',
      title: 'Interim Finance Officer',
      phone: '(605) 555-0102',
    },
    {
      county: 'Perkins',
      firstName: 'Sylvia',
      lastName: 'Chapman',
      title: 'Finance Officer',
      phone: '(605) 555-0103',
    },
    {
      county: 'Oglala Lakota',
      firstName: 'Sue',
      lastName: 'Ganje',
      title: 'County Auditor',
      email: 'sue@oglalalakota.example',
    },
  ],
});

function linesToPage(lines: readonly string[]): PdfItem[] {
  return lines.map((str, idx) => ({
    str,
    x: 40,
    y: 720 - idx * 16,
    width: str.length * 5,
  }));
}

describe('South Dakota county auditors JSON and registers of deeds PDF readers', () => {
  it('parses SD TotalVote auditors, holds Brookings and Perkins combined finance offices, and strips all PII', () => {
    expect(SD_COMBINED_FINANCE_COUNTIES.has('Brookings County')).toBe(true);
    expect(SD_COMBINED_FINANCE_COUNTIES.has('Perkins County')).toBe(true);

    const parsed = parseSdTotalVoteAuditors(SAMPLE_SD_AUDITORS_JSON, '2026-12-24');
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;

    expect(parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Minnehaha County', 'County Auditor', 'Leah Anderson'],
      ['Oglala Lakota County', 'County Auditor', 'Sue Ganje'],
    ]);
    expect(parsed.heldCounties).toEqual(['Brookings County', 'Perkins County']);

    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toMatch(
      /555-0101|minnehaha\.example|Dakota Ave|57104|oglalalakota\.example/iu,
    );
    expect(cleanRows(parsed.rows).droppedContact).toBe(0);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('parses SD Register of Deeds PDF lines and holds names differing from confirmed November 2026 winners', () => {
    const pages = [
      linesToPage([
        'South Dakota County Registers of Deeds',
        'Clay County Register of Deeds Ruth Jensen 211 W Main St Vermillion, SD 57069 (605) 555-0120',
        'Buffalo County Register of Deeds Debra Olson PO Box 146 Gann Valley, SD 57341 rod@buffalo.example',
        'Oglala Lakota County Register of Deeds Melody Engebretson 906 N River St Hot Springs, SD 57747',
      ]),
    ];

    const parsed = parseSdRegistersOfDeedsPages(pages, '2026-12-24', {
      'Clay County': 'Ruth Jensen',
      'Buffalo County': 'Mark NewlyElected',
    });
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;

    expect(parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Clay County', 'Register of Deeds', 'Ruth Jensen'],
      ['Oglala Lakota County', 'Register of Deeds', 'Melody Engebretson'],
    ]);
    expect(parsed.heldCounties).toEqual(['Buffalo County']);

    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toMatch(/211 W Main|57069|555-0120|PO Box|buffalo\.example/iu);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('refuses auditor rows whose name field itself carries personal contact data', () => {
    const piiJson = JSON.stringify({
      data: [
        { county: 'Pennington', firstName: 'auditor@pennington.example', lastName: '' },
        { county: 'Brown', firstName: 'Lynn', lastName: 'Heupel' },
      ],
    });
    const parsed = parseSdTotalVoteAuditors(piiJson, '2026-12-24');
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.unit.name).toBe('Brown County');
    expect(JSON.stringify(parsed.rows)).not.toContain('pennington.example');
  });

  it('detects SHA-256 changes and preserves last-good SD auditor rows on fetch failure', async () => {
    const bucket = createMemoryBucket();
    const ctxOk = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {
        [SD_AUDITORS_API_URL]: { body: SAMPLE_SD_AUDITORS_JSON, contentType: 'application/json' },
      }),
      now: new Date('2026-12-24T12:00:00Z'),
    });

    const first = await readSdSosAuditors(ctxOk);
    expect(first.kind).toBe('ok');
    if (first.kind !== 'ok') return;
    expect(first.changed).toBe(true);
    expect(first.contentHash).toMatch(/^[0-9a-f]{64}$/u);

    const unchanged = await readSdSosAuditors(ctxOk, {
      previousRows: first.rows,
      previousHash: first.contentHash ?? null,
    });
    expect(unchanged.kind).toBe('ok');
    if (unchanged.kind === 'ok') expect(unchanged.changed).toBe(false);

    const ctxFail = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {
        [SD_AUDITORS_API_URL]: { kind: 'error', status: 502, reason: 'http_status' },
      }),
      now: new Date('2026-12-24T12:00:00Z'),
    });
    const fallback = await readSdSosAuditors(ctxFail, {
      previousRows: first.rows,
      previousHash: first.contentHash ?? null,
    });
    expect(fallback.kind).toBe('ok');
    if (fallback.kind === 'ok') {
      expect(fallback.preservedLastGood).toBe(true);
      expect(fallback.rows).toEqual(first.rows);
    }
  });
});
