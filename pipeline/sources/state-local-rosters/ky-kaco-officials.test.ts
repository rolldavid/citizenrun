import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { jurisdiction, office } from '../../bundle/testing/rows.ts';
import type { RunContext } from '../../lib/runner.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { loadPilotUnits } from '../../stages/pilots/harness.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { repoRoot } from '../../stages/shared/repo.ts';
import {
  KY_KACO_DIRECTORY_URL,
  KY_KACO_OFFICIALS,
  KY_KACO_PAGE_URL,
  kyCommonwealthAttorneyTitle,
  kyKacoOfficialTitle,
  normalizeKyCountyName,
  parseKyKacoOfficialsHtml,
  readKyKacoOfficials,
} from './ky-kaco-officials.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-22',
    now: new Date('2026-12-22T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const match = responses[req.url];
        if (match === undefined) return Promise.resolve({ kind: 'error', status: 404 });
        if (match.status === 403) return Promise.resolve({ kind: 'error', status: 403 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'text/html; charset=utf-8',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Kentucky KACo officials adapter', () => {
  it('normalizes county names and maps canonical Kentucky office titles', () => {
    expect(normalizeKyCountyName('Adair County')).toBe('Adair County');
    expect(normalizeKyCountyName('McCracken')).toBe('McCracken County');
    expect(normalizeKyCountyName('LaRue County')).toBe('LaRue County');
    expect(kyKacoOfficialTitle('Adair County', 'Sheriff')).toBe('Adair County Sheriff');
    expect(kyKacoOfficialTitle('Adair County', 'Property Valuation Administrator')).toBe(
      'Adair County Property Valuation Administrator',
    );
    expect(kyKacoOfficialTitle('Adair County', 'Judge/Executive')).toBe(
      'Adair County Judge/Executive',
    );
    expect(kyKacoOfficialTitle('Adair County', 'Unknown')).toBeNull();
    expect(kyCommonwealthAttorneyTitle('McCracken County')).toBe(
      "Commonwealth's Attorney, Second Judicial Circuit",
    );
    expect(kyCommonwealthAttorneyTitle('LaRue County')).toBe(
      "Commonwealth's Attorney, Tenth Judicial Circuit",
    );
    expect(kyCommonwealthAttorneyTitle('Bath County')).toBe(
      "Commonwealth's Attorney, Twenty-first Judicial Circuit",
    );
    expect(kyCommonwealthAttorneyTitle('Jefferson County')).toBe(
      "Commonwealth's Attorney, Thirtieth Judicial Circuit",
    );
    expect(kyCommonwealthAttorneyTitle('Unknown County')).toBeNull();
  });

  it('parses county official cards, skips vacant/interim entries, and drops contact data', () => {
    const html = `
      <div class="contact-county">
        <span class="title-county-name-all">Adair County</span>
        <div class="official-name"><h3>Alex Mercer</h3></div>
        <div class="official-title">County Sheriff</div>
        <div>100 Public Square</div>
        <div><a href="tel:555-555-0100">555-555-0100</a></div>
      </div>
      <div class="contact-county">
        <span class="title-county-name-all">Adair County</span>
        <div class="official-name"><h3>Jordan Vance, Jr.</h3></div>
        <div class="official-title">County PVA</div>
      </div>
      <div class="contact-county">
        <span class="title-county-name-all">Boone County</span>
        <div class="official-name"><h3>Vacant</h3></div>
        <div class="official-title">County Coroner</div>
      </div>
      <div class="contact-county">
        <span class="title-county-name-all">Boone County</span>
        <div class="official-name"><h3>Taylor Quinn</h3></div>
        <div class="official-title">County Magistrate</div>
      </div>
    `;
    const parsed = parseKyKacoOfficialsHtml(
      html,
      { sourceUrl: KY_KACO_PAGE_URL, readOn: '2026-12-22' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.bodyName, r.holder?.full]),
    ).toEqual([
      ['Adair County', 'Property Valuation Administrator', null, 'Jordan Vance, Jr.'],
      ['Adair County', 'Sheriff', null, 'Alex Mercer'],
      ['Boone County', 'Magistrate', 'Fiscal Court', 'Taylor Quinn'],
    ]);
    expect(parsed?.unread).toEqual([]);
  });

  it('places the officers of Fayette County on the merged unit until their term is over', async () => {
    const captured = await loadPilotUnits(
      join(repoRoot(), 'pipeline/stages/pilots/__fixtures__/ky/counties/consolidated'),
    );
    const unit = captured.jurisdictions.find((u) => u.name === 'Lexington-Fayette urban county');
    expect(unit).toMatchObject({ source_key: 'census:165831', kind: 'city', census_active: true });
    if (!unit) throw Error('No unit');
    const listed = [
      ['County Sheriff', 'Sheriff', 'sheriff'],
      ['County Clerk', 'Clerk', 'county-clerk'],
      ['County Attorney', 'Attorney', 'district-attorney'],
      ['County Coroner', 'Coroner', 'county-row-other'],
      ['Circuit Court Clerk', 'Circuit Court Clerk', 'county-row-other'],
      ['County PVA', 'Property Valuation Administrator', 'county-assessor'],
      // The merged unit has no such office.
      ['County Jailer', null, null],
      ['County Judge/Executive', null, null],
    ] as const;
    const offices = listed.flatMap(([, role, type]) =>
      role === null
        ? []
        : [
            office(`ky-fayette-${role.toLowerCase().replaceAll(' ', '-')}`, {
              title: `Fayette County ${role}`,
              jurisdiction_key: unit.source_key,
              office_type_id: type,
              seats: 1,
            }),
          ],
    );
    const parsed = parseKyKacoOfficialsHtml(
      listed
        .map(
          ([title], i) =>
            `<div class="contact-county"><span class="title-county-name-all">Fayette County</span><div class="official-name"><h3>Morgan Reyes${String.fromCharCode(97 + i)}</h3></div><div class="official-title">${title}</div></div>`,
        )
        .join(''),
      { sourceUrl: KY_KACO_PAGE_URL, readOn: '2026-12-26' },
      1,
    );
    const input = {
      checkedAt: '2026-12-26T12:00:00.000Z',
      rows: (parsed?.rows ?? []).flatMap((row) => directoryHolderOf(row) ?? []),
      records: new Map(offices.map((o) => [o.slug, o])),
      offices: offices.map(bodyOfficeOf),
      units: [
        unit,
        jurisdiction('census:999001', { state: 'KY', kind: 'county', name: 'Adair County' }),
      ],
      outcomes: { [KY_KACO_OFFICIALS.key]: 'ok' } as const,
    };
    expect(input.rows).toHaveLength(8);
    const placed = (today: string) =>
      placeDirectoryRows({ ...input, today })
        .holdings.map((h) => h.officeKey)
        .sort();
    expect(placed('2026-12-26')).toEqual(offices.map((o) => o.slug).sort());
    expect(placed('2027-01-03')).toHaveLength(6);
    // The list prints no date: from the first Monday in January it may still name the old officers.
    expect(placed('2027-01-04')).toEqual([
      'ky-fayette-circuit-court-clerk',
      'ky-fayette-property-valuation-administrator',
    ]);
  });

  it('reads via fetcher and reports refused on 403', async () => {
    const refused = await readKyKacoOfficials(
      mockContext({ [KY_KACO_DIRECTORY_URL]: { status: 403, body: '' } }),
    );
    expect(refused).toEqual({
      kind: 'refused',
      directory: KY_KACO_OFFICIALS.key,
      url: KY_KACO_DIRECTORY_URL,
      status: 403,
    });

    const cards = Array.from({ length: 105 }, (_, i) => {
      const a = String.fromCharCode(65 + Math.floor(i / 26));
      const b = String.fromCharCode(65 + (i % 26));
      return `<div class="contact-county"><span class="title-county-name-all">County${a}${b} County</span><div class="official-name"><h3>Morgan Reyes</h3></div><div class="official-title">County Sheriff</div></div>`;
    }).join('');
    const ok = await readKyKacoOfficials(
      mockContext({ [KY_KACO_DIRECTORY_URL]: { status: 200, body: cards } }),
    );
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.counts.holders).toBe(105);
      expect(ok.counts.droppedContact).toBe(0);
    }
  });
});
