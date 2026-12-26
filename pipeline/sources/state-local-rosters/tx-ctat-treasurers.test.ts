import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  mergeRosterHolders,
  resolveTexasCountyTreasurerHoldings,
  type RosterHolding,
} from '../../stages/s09-local.ts';
import { TX_SOS_COUNTY_OFFICERS, TX_SOS_DIRECTORY_URL } from './tx-sos-county-officers.ts';
import {
  TX_CTAT_DIRECTORY_URL,
  TX_CTAT_TREASURERS,
  parseTxCtatTreasurersHtml,
  readTxCtatTreasurers,
  txCtatTreasurerTitle,
} from './tx-ctat-treasurers.ts';

function mockContext(body: string): RunContext {
  const bytes = new TextEncoder().encode(body);
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: { getBytes: () => Promise.resolve(bytes) },
    fetcher: {
      fetch: (req: { url: string }) =>
        Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: 'mock:tx-ctat',
          contentType: 'text/html',
        }),
    },
  } as unknown as RunContext;
}

describe('Texas CTAT county treasurers adapter', () => {
  it('maps county treasurer rows to canonical Texas county template titles', () => {
    expect(txCtatTreasurerTitle('Denton County', 'Treasurer')).toBe('Denton County Treasurer');
    expect(txCtatTreasurerTitle('Denton County', 'Sheriff')).toBeNull();
    expect(txCtatTreasurerTitle('Austin', 'Treasurer')).toBeNull();
  });

  it('parses Last, First options, preserves suffixes, and skips non-elected/auditor stand-ins', () => {
    const html = `
      <select name="Treasurer">
        <option value="DirectoryDetail.asp?county=Bexar">No Elected Treasurer, (Bexar County)</option>
        <option value="DirectoryDetail.asp?county=Bee">Morgan, Bee County Auditor, Casey (Bee County)</option>
        <option value="DirectoryDetail.asp?county=Denton">Mercer, Jordan A. (Denton County)</option>
        <option value="DirectoryDetail.asp?county=Travis">Brooks, Jr., Taylor (Travis County)</option>
      </select>
    `;
    const parsed = parseTxCtatTreasurersHtml(
      html,
      { sourceUrl: TX_CTAT_DIRECTORY_URL, readOn: '2026-12-23' },
      null,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.droppedContact).toBe(0);
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.selection]),
    ).toEqual([
      ['Denton County', 'Treasurer', 'Jordan A. Mercer', 'elected'],
      ['Travis County', 'Treasurer', 'Taylor Brooks, Jr.', 'elected'],
    ]);
  });

  it('fails closed when fewer than minimum expected counties are returned', async () => {
    const html = `<select><option value="DirectoryDetail.asp?county=Denton">Mercer, Jordan (Denton County)</option></select>`;
    const res = await readTxCtatTreasurers(mockContext(html));
    expect(res).toEqual({
      kind: 'format',
      directory: TX_CTAT_TREASURERS.key,
      url: TX_CTAT_DIRECTORY_URL,
    });
  });

  it('resolves CTAT vs TX SOS county treasurer clashes before merge so single-seat offices stay filled', () => {
    const makeHolding = (
      overrides: Partial<RosterHolding> & {
        officeKey: string;
        name: string;
        first: string;
        last: string;
      },
    ): RosterHolding => ({
      kind: 'directory',
      directory: TX_CTAT_TREASURERS.key,
      middle: null,
      suffix: null,
      seatLabel: null,
      since: null,
      termEnd: null,
      sinceProof: null,
      termEndProof: null,
      website: null,
      proof: {
        source_url: TX_CTAT_DIRECTORY_URL,
        quote: `${overrides.officeKey} | ${overrides.name}`,
        confidence: 'medium',
        checked_at: '2026-12-23T12:00:00.000Z',
      },
      ...overrides,
    });

    // 1. Conflicting treasurer names: CTAT wins over stale SOS so merge seats CTAT instead of blanking.
    const ctatConflict = makeHolding({
      officeKey: 'tx-anderson-county-treasurer',
      directory: TX_CTAT_TREASURERS.key,
      name: 'Jordan Mercer',
      first: 'Jordan',
      last: 'Mercer',
    });
    const sosConflict = makeHolding({
      officeKey: 'tx-anderson-county-treasurer',
      directory: TX_SOS_COUNTY_OFFICERS.key,
      name: 'Taylor Former',
      first: 'Taylor',
      last: 'Former',
      proof: {
        source_url: TX_SOS_DIRECTORY_URL,
        quote: 'Anderson County | County Treasurer | Taylor Former',
        confidence: 'medium',
        checked_at: '2026-12-23T12:00:00.000Z',
      },
    });
    // 2. Agreeing treasurer names: both holdings stay so merge corroborates to high confidence.
    const ctatAgree = makeHolding({
      officeKey: 'tx-denton-county-treasurer',
      directory: TX_CTAT_TREASURERS.key,
      name: 'Morgan A. Brooks',
      first: 'Morgan',
      last: 'Brooks',
    });
    const sosAgree = makeHolding({
      officeKey: 'tx-denton-county-treasurer',
      directory: TX_SOS_COUNTY_OFFICERS.key,
      name: 'Morgan Brooks',
      first: 'Morgan',
      last: 'Brooks',
      proof: {
        source_url: TX_SOS_DIRECTORY_URL,
        quote: 'Denton County | County Treasurer | Morgan Brooks',
        confidence: 'medium',
        checked_at: '2026-12-23T12:00:00.000Z',
      },
    });
    // 3. Third source corroborating SOS breaks tie in favor of SOS.
    const ctatCorroborated = makeHolding({
      officeKey: 'tx-ellis-county-treasurer',
      directory: TX_CTAT_TREASURERS.key,
      name: 'Casey Outdated',
      first: 'Casey',
      last: 'Outdated',
    });
    const sosCorroborated = makeHolding({
      officeKey: 'tx-ellis-county-treasurer',
      directory: TX_SOS_COUNTY_OFFICERS.key,
      name: 'Alex Current',
      first: 'Alex',
      last: 'Current',
      proof: {
        source_url: TX_SOS_DIRECTORY_URL,
        quote: 'Ellis County | County Treasurer | Alex Current',
        confidence: 'medium',
        checked_at: '2026-12-23T12:00:00.000Z',
      },
    });
    const countySiteCorroborator: RosterHolding = {
      kind: 'body_page',
      officeKey: 'tx-ellis-county-treasurer',
      name: 'Alex Current',
      first: 'Alex',
      middle: null,
      last: 'Current',
      suffix: null,
      seatLabel: null,
      since: null,
      termEnd: null,
      sinceProof: null,
      termEndProof: null,
      website: null,
      proof: {
        source_url: 'https://www.co.ellis.tx.us/treasurer',
        quote: 'County Treasurer: Alex Current',
        confidence: 'medium',
        checked_at: '2026-12-23T12:00:00.000Z',
      },
    };
    // 4. Fresh SOS beats carried CTAT; non-treasurer SOS rows and SOS-only treasurers stay untouched.
    const ctatCarried = makeHolding({
      officeKey: 'tx-brown-county-treasurer',
      directory: TX_CTAT_TREASURERS.key,
      carried: true,
      name: 'Riley Stale',
      first: 'Riley',
      last: 'Stale',
    });
    const sosFresh = makeHolding({
      officeKey: 'tx-brown-county-treasurer',
      directory: TX_SOS_COUNTY_OFFICERS.key,
      name: 'Skylar Fresh',
      first: 'Skylar',
      last: 'Fresh',
      proof: {
        source_url: TX_SOS_DIRECTORY_URL,
        quote: 'Brown County | County Treasurer | Skylar Fresh',
        confidence: 'medium',
        checked_at: '2026-12-23T12:00:00.000Z',
      },
    });
    const sosOnlySheriff = makeHolding({
      officeKey: 'tx-anderson-county-sheriff',
      directory: TX_SOS_COUNTY_OFFICERS.key,
      name: 'Jamie Law',
      first: 'Jamie',
      last: 'Law',
      proof: {
        source_url: TX_SOS_DIRECTORY_URL,
        quote: 'Anderson County | Sheriff | Jamie Law',
        confidence: 'medium',
        checked_at: '2026-12-23T12:00:00.000Z',
      },
    });

    const input = [
      ctatConflict,
      sosConflict,
      ctatAgree,
      sosAgree,
      ctatCorroborated,
      sosCorroborated,
      countySiteCorroborator,
      ctatCarried,
      sosFresh,
      sosOnlySheriff,
    ];
    const resolved = resolveTexasCountyTreasurerHoldings(input);
    expect(resolved.resolved).toBe(3);

    const seats = new Map([
      ['tx-anderson-county-treasurer', 1],
      ['tx-denton-county-treasurer', 1],
      ['tx-ellis-county-treasurer', 1],
      ['tx-brown-county-treasurer', 1],
      ['tx-anderson-county-sheriff', 1],
    ]);
    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: resolved.holdings,
      seats,
      derived: [],
      vacancies: [],
    });
    expect(merged.counts.roster_over_seats).toBe(0);
    const byOffice = new Map(
      merged.officeholders.map((oh) => [
        oh.office_key,
        {
          name: merged.people.find((p) => p.source_key === oh.person_key)?.name,
          confidence: oh.field_meta['person']?.confidence,
        },
      ]),
    );
    expect(byOffice.get('tx-anderson-county-treasurer')).toEqual({
      name: 'Jordan Mercer',
      confidence: 'medium',
    });
    expect(byOffice.get('tx-denton-county-treasurer')).toEqual({
      name: 'Morgan A. Brooks',
      confidence: 'high',
    });
    expect(byOffice.get('tx-ellis-county-treasurer')).toEqual({
      name: 'Alex Current',
      confidence: 'high',
    });
    expect(byOffice.get('tx-brown-county-treasurer')).toEqual({
      name: 'Skylar Fresh',
      confidence: 'medium',
    });
    expect(byOffice.get('tx-anderson-county-sheriff')).toEqual({
      name: 'Jamie Law',
      confidence: 'medium',
    });
  });
});
