import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSavedSample } from '../../testing/saved-sample.ts';
import type { GoverningBodyRow } from '../../crawl/registry-schema.ts';
import {
  PLACEHOLDER_SEAT_LABEL,
  bodyFacts,
  type BodyOffice,
  type StoredBodyPage,
} from './bodies.ts';
import {
  assignDualWardPair,
  dualWardOfficeMap,
  proveDualWardRosterPage,
} from './ward-pair-proof.ts';

const FIXTURES_DIR = join(import.meta.dirname, '__fixtures__', 'ward-pair-proof');
const TODAY = '2026-12-27';
const CHECKED_AT = '2026-12-27T12:49:00.000Z';

function makeDualWardOffices(unitKey: string, wardCount: number): BodyOffice[] {
  const offices: BodyOffice[] = [];
  for (let w = 1; w <= wardCount; w += 1) {
    offices.push(
      {
        slug: `il-test-alderperson-ward-${String(w)}-a`,
        jurisdictionKey: unitKey,
        officeTypeId: 'city-council',
        seats: 1,
        label: `Ward ${String(w)}`,
      },
      {
        slug: `il-test-alderperson-ward-${String(w)}-b`,
        jurisdictionKey: unitKey,
        officeTypeId: 'city-council',
        seats: 1,
        label: `Ward ${String(w)}`,
      },
    );
  }
  return offices;
}

function makeBody(unitKey: string, url: string): GoverningBodyRow {
  const origin = new URL(url).origin;
  return {
    unit_key: unitKey,
    name: 'City Council',
    office_type_ids: ['city-council'],
    site: origin,
    platform: 'other',
    found_via: 'unit_website',
    pages: [{ url, role: 'members', page_kind: 'roster' }],
    read_on: TODAY,
    terms: { url: null, read_on: TODAY, decision: 'no_terms_found' },
  };
}

function makeStoredPage(url: string, html: string, unitKey: string): StoredBodyPage {
  return {
    url,
    html,
    checkedAt: CHECKED_AT,
    checkedUnit: unitKey,
  };
}

describe('page-proven two-per-ward council pairing', () => {
  it('seats all proven pairs across real Illinois fixtures and drops expired printed terms', async () => {
    const cases = [
      {
        file: 'il-geneseo-council.html',
        unitKey: 'census:162369',
        wards: 4,
        expectedSeated: 8,
        expectedExpired: 0,
      },
      {
        file: 'il-arcola-officials.html',
        unitKey: 'census:225769',
        wards: 3,
        expectedSeated: 6,
        expectedExpired: 0,
      },
      {
        file: 'il-east-dubuque-officials.html',
        unitKey: 'census:162394',
        wards: 3,
        expectedSeated: 4,
        expectedExpired: 2,
      },
      {
        file: 'il-troy-officials.html',
        unitKey: 'census:189940',
        wards: 4,
        expectedSeated: 8,
        expectedExpired: 0,
      },
    ] as const;

    for (const c of cases) {
      const sample = await readSavedSample(join(FIXTURES_DIR, c.file));
      const html = new TextDecoder('utf-8').decode(sample.bytes);
      const offices = makeDualWardOffices(c.unitKey, c.wards);
      const body = makeBody(c.unitKey, sample.meta.url);
      const out = bodyFacts({
        bodies: [body],
        offices,
        pages: new Map([[sample.meta.url, makeStoredPage(sample.meta.url, html, c.unitKey)]]),
        today: TODAY,
      });
      expect(out.members, c.file).toHaveLength(c.expectedSeated);
      expect(out.counts['dual_ward_pages_proven'], c.file).toBe(1);
      if (c.expectedExpired > 0) {
        expect(out.counts['members_not_current'], c.file).toBe(c.expectedExpired);
      }
      // Every seated member lands on a distinct office slug with zero PII in quote.
      expect(new Set(out.members.map((m) => m.office_key)).size).toBe(c.expectedSeated);
      expect(JSON.stringify(out.members)).not.toMatch(/@|\d{3}[-.]\d{3}[-.]\d{4}/);
    }
  });

  it('refuses a real page whose printed ward count disagrees with the modeled ward count', async () => {
    const sample = await readSavedSample(join(FIXTURES_DIR, 'il-knoxville-officials.html'));
    const html = new TextDecoder('utf-8').decode(sample.bytes);
    const unitKey = 'census:162399';
    // Knoxville prints 4 full wards while our model has 3 wards -> must seat 0.
    const offices = makeDualWardOffices(unitKey, 3);
    const body = makeBody(unitKey, sample.meta.url);
    const out = bodyFacts({
      bodies: [body],
      offices,
      pages: new Map([[sample.meta.url, makeStoredPage(sample.meta.url, html, unitKey)]]),
      today: TODAY,
    });
    expect(out.members).toHaveLength(0);
    expect(out.counts['dual_ward_ward_count_mismatch']).toBe(1);
    expect(out.counts['dual_ward_pages_proven']).toBeUndefined();
  });

  it('refuses commission form, missing ward, incomplete ward, duplicate person, and past-council pages', () => {
    const commissionHtml = `<html><head><title>City Council</title></head><body>
      <h1>City Commission</h1>
      <p>Jane Sample - Commissioner of Public Health</p>
      <p>John Fixture - Commissioner of Accounts</p>
    </body></html>`;
    expect(
      proveDualWardRosterPage({ html: commissionHtml, expectedWardCount: 3, today: TODAY }),
    ).toEqual({ kind: 'unproven' });

    const oneShortHtml = `<html><head><title>City Council</title></head><body>
      <h1>City Council</h1>
      <p>Alice Sample (Ward 1)</p><p>Bob Fixture (Ward 1)</p>
      <p>Carol Example (Ward 2)</p><p>Dan Model (Ward 2)</p>
      <p>Eve Proof (Ward 3)</p>
    </body></html>`;
    expect(
      proveDualWardRosterPage({ html: oneShortHtml, expectedWardCount: 3, today: TODAY }),
    ).toEqual({ kind: 'unproven' });

    const duplicateAcrossWardsHtml = `<html><head><title>City Council</title></head><body>
      <h1>City Council</h1>
      <p>Alice Sample (Ward 1)</p><p>Bob Fixture (Ward 1)</p>
      <p>Alice Sample (Ward 2)</p><p>Dan Model (Ward 2)</p>
    </body></html>`;
    expect(
      proveDualWardRosterPage({
        html: duplicateAcrossWardsHtml,
        expectedWardCount: 2,
        today: TODAY,
      }),
    ).toEqual({ kind: 'unproven' });

    const formerCouncilHtml = `<html><head><title>Former City Council Members</title></head><body>
      <h1>Former City Council</h1>
      <p>Alice Sample (Ward 1)</p><p>Bob Fixture (Ward 1)</p>
      <p>Carol Example (Ward 2)</p><p>Dan Model (Ward 2)</p>
    </body></html>`;
    expect(
      proveDualWardRosterPage({ html: formerCouncilHtml, expectedWardCount: 2, today: TODAY }),
    ).toEqual({ kind: 'unproven' });
  });

  it('keeps an already-sitting ward alderperson on the same office slug', () => {
    const html = `<html><head><title>City Council</title></head><body>
      <h1>City Council</h1>
      <p>Zoe Sample (Ward 1)</p><p>Aaron Fixture (Ward 1)</p>
      <p>Carol Example (Ward 2)</p><p>Dan Model (Ward 2)</p>
    </body></html>`;
    const proof = proveDualWardRosterPage({ html, expectedWardCount: 2, today: TODAY });
    expect(proof.kind).toBe('proven');
    if (proof.kind !== 'proven') return;
    const ward1 = proof.members.filter((m) => m.ward === 1);
    const defaultAssigned = assignDualWardPair({
      slugs: ['w1-a', 'w1-b'],
      members: ward1,
    });
    expect(defaultAssigned.map((x) => [x.slug, x.member.name.full])).toEqual([
      ['w1-a', 'Aaron Fixture'],
      ['w1-b', 'Zoe Sample'],
    ]);
    // When Zoe Sample is already seated on w1-a, keep Zoe on w1-a and put Aaron on w1-b.
    const existing = new Map([['w1-a', 'zoe sample']]);
    const kept = assignDualWardPair({
      slugs: ['w1-a', 'w1-b'],
      members: ward1,
      existingHolderKeysByOffice: existing,
    });
    expect(kept.map((x) => [x.slug, x.member.name.full])).toEqual([
      ['w1-a', 'Zoe Sample'],
      ['w1-b', 'Aaron Fixture'],
    ]);
  });

  it('only builds a dualWardOfficeMap for strict two-per-ward single-seat bodies', () => {
    expect(dualWardOfficeMap(makeDualWardOffices('census:100001', 3))?.size).toBe(3);
    expect(
      dualWardOfficeMap([
        ...makeDualWardOffices('census:100001', 2),
        {
          slug: 'at-large',
          jurisdictionKey: 'census:100001',
          officeTypeId: 'city-council',
          seats: 1,
          label: 'At-Large',
        },
      ]),
    ).toBeNull();
  });

  it('recognizes directional ward labels and seats ward-labeled members onto single unlabeled known-size boards within capacity', () => {
    for (const label of ['North Ward', 'South Ward', 'East Ward', 'West Ward', 'Central Ward']) {
      expect(PLACEHOLDER_SEAT_LABEL.test(label)).toBe(true);
    }
    const unitKey = 'census:199001';
    const url = 'https://example-city.gov/elected-officials/';
    const html = `<html><head><title>Elected Officials</title></head><body>
      <h1>Board of Aldermen</h1>
      <table>
        <thead><tr><th>Name</th><th>Ward</th></tr></thead>
        <tbody>
          <tr><td>Avery Sample</td><td>North Ward</td></tr>
          <tr><td>Jordan Fixture</td><td>South Ward</td></tr>
          <tr><td>Casey Example</td><td>East Ward</td></tr>
          <tr><td>Morgan Model</td><td>West Ward</td></tr>
        </tbody>
      </table>
    </body></html>`;
    const body = makeBody(unitKey, url);
    const sizedOffice: BodyOffice = {
      slug: 'mo-sample-board-of-aldermen',
      jurisdictionKey: unitKey,
      officeTypeId: 'city-council',
      seats: 4,
      label: null,
    };
    const out = bodyFacts({
      bodies: [body],
      offices: [sizedOffice],
      pages: new Map([[url, makeStoredPage(url, html, unitKey)]]),
      today: TODAY,
    });
    expect(out.members).toHaveLength(4);
    expect(out.members.map((m) => m.seat_label).sort()).toEqual([
      'East Ward',
      'North Ward',
      'South Ward',
      'West Ward',
    ]);
    // Over-capacity (> seats) is still refused cleanly.
    const tooSmall = bodyFacts({
      bodies: [body],
      offices: [{ ...sizedOffice, seats: 3 }],
      pages: new Map([[url, makeStoredPage(url, html, unitKey)]]),
      today: TODAY,
    });
    expect(tooSmall.members).toHaveLength(0);
    expect(tooSmall.listed.every((l) => l.reason === 'over_seats')).toBe(true);
  });
});
