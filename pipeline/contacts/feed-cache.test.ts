import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { scriptedRun } from '../sources/dataset.fixtures.ts';
import {
  buildVerifiedPostalAddress,
  checkRowCountAlarm,
  createRefusalTally,
  fetchCachedContactFeed,
  sanitiseWebsiteCandidate,
} from './feed-cache.ts';

const RowSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
});

describe('contact feed cache and helpers', () => {
  it('supports conditional ETag/Last-Modified not_modified, SHA-256 unchanged, and last-good retention on error or row drop', async () => {
    const initialBody = JSON.stringify([
      { id: '1', name: 'Fixture Town' },
      { id: '2', name: 'Oak Village' },
      { id: '3', name: 'Cedar City' },
      { id: '4', name: 'Pine County' },
    ]);
    let phase: 'initial' | 'not_modified' | 'unchanged' | 'alarm' | 'error' = 'initial';

    const { ctx, fetcher } = scriptedRun((_url, req) => {
      if (phase === 'initial') {
        return {
          kind: 'body',
          contentType: 'application/json',
          body: initialBody,
          etag: '"v1"',
          lastModified: 'Thu, 25 Dec 2026 00:00:00 GMT',
        };
      }
      if (phase === 'not_modified') {
        expect(req.conditional).toEqual({
          etag: '"v1"',
          lastModified: 'Thu, 25 Dec 2026 00:00:00 GMT',
        });
        return { kind: 'not_modified', finalUrl: req.url };
      }
      if (phase === 'unchanged') {
        return {
          kind: 'body',
          contentType: 'application/json',
          body: initialBody,
          etag: '"v1b"',
          lastModified: 'Fri, 26 Dec 2026 00:00:00 GMT',
        };
      }
      if (phase === 'alarm') {
        return {
          kind: 'body',
          contentType: 'application/json',
          body: JSON.stringify([{ id: '1', name: 'Fixture Town' }]),
        };
      }
      return { kind: 'error', status: 503, reason: 'http_status' };
    }, new Date('2026-12-25T12:00:00Z'));

    const opts = {
      sourceId: 'fixture-contact-feed',
      url: 'https://data.wa.gov/resource/fixture.json',
      fetchClass: 'api' as const,
      rowSchema: RowSchema,
      parse: (text: string) => JSON.parse(text) as { id: string; name: string }[],
      minRows: 3,
      maxDropFraction: 0.05,
    };

    // 1. Initial load stores snapshot.
    const first = await fetchCachedContactFeed(ctx, opts);
    expect(first.status).toBe('updated');
    expect(first.rows).toHaveLength(4);
    expect(first.etag).toBe('"v1"');
    expect(first.checkedAt).toBe('2026-12-25');

    // 2. Conditional 304 retains last-good snapshot.
    phase = 'not_modified';
    const second = await fetchCachedContactFeed(ctx, opts);
    expect(second.status).toBe('not_modified');
    expect(second.rows).toHaveLength(4);
    expect(second.checkedAt).toBe('2026-12-25');

    // 3. Identical payload SHA-256 reports unchanged.
    phase = 'unchanged';
    const third = await fetchCachedContactFeed(ctx, opts);
    expect(third.status).toBe('unchanged');
    expect(third.rows).toHaveLength(4);

    // 4. Severe row-count drop triggers alarm and retains last-good snapshot.
    phase = 'alarm';
    const fourth = await fetchCachedContactFeed(ctx, opts);
    expect(fourth.status).toBe('retained_on_alarm');
    expect(fourth.alarmReason).toBe('below_min_rows');
    expect(fourth.rows).toHaveLength(4);

    // 5. Upstream 503 retains last-good snapshot.
    phase = 'error';
    const fifth = await fetchCachedContactFeed(ctx, opts);
    expect(fifth.status).toBe('retained_on_error');
    expect(fifth.alarmReason).toBe('http_status');
    expect(fifth.rows).toHaveLength(4);
    expect(fetcher.requests).toHaveLength(5);
  });

  it('triggers fractional row-drop alarm when rows drop more than threshold', () => {
    expect(checkRowCountAlarm(940, 1000, { minRows: 500, maxDropFraction: 0.05 })).toBe(
      'row_count_drop',
    );
    expect(checkRowCountAlarm(960, 1000, { minRows: 500, maxDropFraction: 0.05 })).toBeNull();
    expect(checkRowCountAlarm(400, 1000, { minRows: 500, maxDropFraction: 0.05 })).toBe(
      'below_min_rows',
    );
  });

  it('enforces public-building or PO-box rules for official postal addresses', () => {
    const poBox = buildVerifiedPostalAddress({
      unitName: 'Town of Fixture',
      poBox: 'P.O. Box 120',
      city: 'Fixture',
      state: 'WA',
      zip: '98501',
      allowStreet: false,
    });
    expect(poBox).toEqual({
      kind: 'po_box',
      value: 'PO Box 120, Fixture, WA 98501',
      quote: 'Town of Fixture, PO Box 120, Fixture, WA 98501',
      streetDedupeKey: null,
    });

    const townHall = buildVerifiedPostalAddress({
      unitName: 'Town of Fixture',
      buildingName: 'Town Hall',
      street: '201 S Main St',
      city: 'Fixture',
      state: 'WA',
      zip: '98501',
      allowStreet: true,
    });
    expect(townHall?.kind).toBe('public_street');
    expect(townHall?.quote).toBe('Town Hall, 201 S Main St, Fixture, WA 98501');

    // Bare street with no public building is refused (never fabricates a building name).
    const bareStreet = buildVerifiedPostalAddress({
      unitName: 'Town of Fixture',
      street: '412 Maple Ln',
      city: 'Fixture',
      state: 'WA',
      zip: '98501',
      allowStreet: true,
    });
    expect(bareStreet).toBeNull();

    // Public street itself ("1 City Hall Plaza") is accepted when allowStreet is true.
    const civicStreet = buildVerifiedPostalAddress({
      unitName: 'City of Fixture',
      street: '1 City Hall Plaza',
      city: 'Fixture',
      state: 'WA',
      zip: '98501',
      allowStreet: true,
    });
    expect(civicStreet?.kind).toBe('public_street');

    // Street held when unit has no official website.
    const unlistedStreet = buildVerifiedPostalAddress({
      unitName: 'Town of Fixture',
      buildingName: 'Town Hall',
      street: '201 S Main St',
      city: 'Fixture',
      state: 'WA',
      zip: '98501',
      allowStreet: false,
    });
    expect(unlistedStreet).toBeNull();
  });

  it('refuses management-company portals and free-mail/social hosts as website candidates', () => {
    expect(sanitiseWebsiteCandidate('https://fixturetx.gov')).toBe('https://fixturetx.gov/');
    expect(sanitiseWebsiteCandidate('districtdirectory.org/fixture')).toBeNull();
    expect(sanitiseWebsiteCandidate('https://abaustin.sharefile.com/d-s123')).toBeNull();
    expect(sanitiseWebsiteCandidate('https://facebook.com/fixture')).toBeNull();
    expect(sanitiseWebsiteCandidate('N/A')).toBeNull();
  });

  it('tallies refusals strictly by sorted reason code with zero PII', () => {
    const tally = createRefusalTally();
    tally.add('no_public_building');
    tally.add('free_mail');
    tally.add('no_public_building');
    expect(tally.total()).toBe(3);
    expect(tally.snapshot()).toEqual({
      free_mail: 1,
      no_public_building: 2,
    });
  });
});
