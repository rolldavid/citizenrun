import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  KY_KACO_DIRECTORY_URL,
  KY_KACO_OFFICIALS,
  KY_KACO_PAGE_URL,
  KY_KACO_PVA_2026_EFFECTIVE_FROM,
  KY_KACO_WINNERS_2026_EFFECTIVE_FROM,
  kyCommonwealthAttorneyTitle,
  kyKacoOfficialTitle,
  normalizeKyCountyName,
  normalizeKyKacoDistrict,
  parseKyKacoOfficialsHtml,
  parseKyKacoWinnersCsv,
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
    expect(kyKacoOfficialTitle('Kenton County', 'Commissioner', 'Dist. 2')).toBe(
      'Kenton County Commissioner, District 2',
    );
    expect(kyKacoOfficialTitle('Pike County', 'Magistrate', 'Dist. 6')).toBe(
      'Pike County Magistrate, District 6',
    );
    expect(kyKacoOfficialTitle('Adair County', 'Magistrate')).toBe('Adair County Magistrate');
    expect(kyKacoOfficialTitle('Louisville/Jefferson County metro government', 'Sheriff')).toBe(
      'Jefferson County Sheriff',
    );
    expect(kyKacoOfficialTitle('Lexington-Fayette urban county', 'Clerk')).toBe(
      'Fayette County Clerk',
    );
    expect(normalizeKyKacoDistrict('Dist. 3')).toBe('District 3');
    expect(normalizeKyKacoDistrict('Central')).toBe('Central');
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

  it('parses KACo 2026 winners CSV as dated rows effective 2027-01-04 (2026-12-07 for PVA)', () => {
    const csv = [
      'county,office,district,name,party,marked_incumbent',
      'Adair,Magistrate,Dist. 1,Alex Mercer,Republican,True',
      'Adair,Magistrate,Dist. 2,"James ""Jimmy"" Sloan",Republican,False',
      'Kenton,Commissioner,Dist. 1,Morgan Vance,Republican,True',
      'Kenton,Commissioner,Dist. 2,Taylor Brooks,Republican,False',
      'Kenton,Commissioner,Dist. 3,Casey Quinn,Republican,True',
      'Daviess,Commissioner,Central,Devon Ellis,Republican,True',
      'Pike,Magistrate,Dist. 6,"Noal Parker, Jr.",Republican,False',
      'Adair,Property Valuation Administrator,,Jordan Avery,Republican,True',
    ].join('\n');

    const parsed = parseKyKacoWinnersCsv(csv, { readOn: '2026-12-26' }, { minCounties: 4 });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.winners).toHaveLength(8);
    expect(
      parsed?.winners.map((w) => [
        w.county,
        w.officeTitle,
        w.seat,
        w.holder.full,
        w.party,
        w.effective_from,
      ]),
    ).toEqual([
      [
        'Adair County',
        'Magistrate',
        'District 1',
        'Alex Mercer',
        'Republican',
        KY_KACO_WINNERS_2026_EFFECTIVE_FROM,
      ],
      [
        'Adair County',
        'Magistrate',
        'District 2',
        'James "Jimmy" Sloan',
        'Republican',
        KY_KACO_WINNERS_2026_EFFECTIVE_FROM,
      ],
      [
        'Adair County',
        'Property Valuation Administrator',
        null,
        'Jordan Avery',
        'Republican',
        KY_KACO_PVA_2026_EFFECTIVE_FROM,
      ],
      [
        'Daviess County',
        'Commissioner',
        'Central',
        'Devon Ellis',
        'Republican',
        KY_KACO_WINNERS_2026_EFFECTIVE_FROM,
      ],
      [
        'Kenton County',
        'Commissioner',
        'District 1',
        'Morgan Vance',
        'Republican',
        KY_KACO_WINNERS_2026_EFFECTIVE_FROM,
      ],
      [
        'Kenton County',
        'Commissioner',
        'District 2',
        'Taylor Brooks',
        'Republican',
        KY_KACO_WINNERS_2026_EFFECTIVE_FROM,
      ],
      [
        'Kenton County',
        'Commissioner',
        'District 3',
        'Casey Quinn',
        'Republican',
        KY_KACO_WINNERS_2026_EFFECTIVE_FROM,
      ],
      [
        'Pike County',
        'Magistrate',
        'District 6',
        'Noal Parker, Jr.',
        'Republican',
        KY_KACO_WINNERS_2026_EFFECTIVE_FROM,
      ],
    ]);
    expect(parsed?.rows.every((r) => r.termStart !== null && r.asOf === '2026-11-03')).toBe(true);

    const fiscalOnly = parseKyKacoWinnersCsv(
      csv,
      { readOn: '2026-12-26' },
      { offices: ['Magistrate', 'Commissioner'], minCounties: 4 },
    );
    expect(fiscalOnly?.winners).toHaveLength(7);
  });
});
