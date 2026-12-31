import { describe, expect, it } from 'vitest';
import type { PositionedPdfItem } from '../../lib/pdf-columns.ts';
import {
  CO_ELECTION_CANCELLATIONS,
  MT_CASCADE_CANCELLATIONS,
  MT_CASCADE_DEMOCRATIC_URL,
  MT_CASCADE_REPUBLICAN_URL,
  SOURCE_IDS,
  parseCascadeMtCancellationPages,
  parseCoCancellationNotice,
  reconcileCancellationWithRoster,
  resolveCoDistrictCounty,
} from './declared-elected-cancellations.ts';
import { holderName, rowCarriesContact } from './types.ts';

const DAY = '2026-12-30';

function pdfLine(y: number, cols: readonly [number, string][]): PositionedPdfItem[] {
  return cols.map(([x, str]) => ({ x, y, str, width: Math.max(20, str.length * 6) }));
}

describe('declared-elected & uncontested cancellation notices (CR-32)', () => {
  it('exports SOURCE_IDS and DirectorySource definitions for MT Cascade and CO cancellations', () => {
    expect(SOURCE_IDS).toEqual(['mt-cascade-cancellations', 'co-election-cancellations']);
    expect(MT_CASCADE_CANCELLATIONS.key).toBe('mt-cascade-cancellations');
    expect(MT_CASCADE_CANCELLATIONS.state).toBe('MT');
    expect(CO_ELECTION_CANCELLATIONS.key).toBe('co-election-cancellations');
    expect(CO_ELECTION_CANCELLATIONS.state).toBe('CO');
  });

  it('adapts dynamically to Cascade County MT shifting role-column X offset (x=216 Republican vs x=180 Democratic) and preserves Precinct 78', () => {
    const republicanPage: PositionedPdfItem[] = [
      ...pdfLine(760, [
        [40, 'Cascade County 2026 Primary Election Cancellation Notice - Republican'],
      ]),
      ...pdfLine(730, [
        [30, 'Precinct'],
        [90, 'Precinct Committeeman'],
        [216, 'Precinct Committeewoman'],
      ]),
      ...pdfLine(710, [
        [30, 'Precinct 78'],
        [90, 'Alice Rivera'],
        [216, 'Devon Carter'],
      ]),
      ...pdfLine(690, [
        [30, '79'],
        [90, 'Jordan Patel'],
        [216, 'Vacant'],
      ]),
    ];

    const repRes = parseCascadeMtCancellationPages([republicanPage], {
      partySelectionMethod: 'election',
      readOn: DAY,
      sourceUrl: MT_CASCADE_REPUBLICAN_URL,
      declaredOn: '2026-03-16',
      expectedParty: 'republican',
    });
    expect(repRes.kind).toBe('ok');
    if (repRes.kind !== 'ok') return;
    expect(repRes.detectedSecondColumnX).toBe(216);
    expect(repRes.declarations).toHaveLength(3);
    expect(repRes.rows.map((r) => [r.seat, r.officeTitle, r.holder?.full, r.party])).toEqual([
      ['Precinct 78', 'Precinct Committeeman', 'Alice Rivera', 'republican'],
      ['Precinct 78', 'Precinct Committeewoman', 'Devon Carter', 'republican'],
      ['Precinct 79', 'Precinct Committeeman', 'Jordan Patel', 'republican'],
    ]);
    for (const row of repRes.rows) {
      expect(rowCarriesContact(row)).toBe(false);
    }

    // Democratic form shifts second column from x=216 to x=180!
    const democraticPage: PositionedPdfItem[] = [
      ...pdfLine(760, [
        [40, 'Cascade County 2026 Primary Election Cancellation Notice - Democratic'],
      ]),
      ...pdfLine(730, [
        [30, 'Precinct'],
        [80, 'Precinct Committeeman'],
        [180, 'Precinct Committeewoman'],
      ]),
      ...pdfLine(710, [
        [30, 'Precinct 78'],
        [80, 'Morgan Ellis'],
        [180, 'Taylor Brooks'],
      ]),
    ];

    const demRes = parseCascadeMtCancellationPages([democraticPage], {
      partySelectionMethod: 'election',
      readOn: DAY,
      sourceUrl: MT_CASCADE_DEMOCRATIC_URL,
      declaredOn: '2026-03-16',
      expectedParty: 'democratic',
    });
    expect(demRes.kind).toBe('ok');
    if (demRes.kind !== 'ok') return;
    expect(demRes.detectedSecondColumnX).toBe(180);
    expect(demRes.rows.map((r) => [r.seat, r.officeTitle, r.holder?.full, r.party])).toEqual([
      ['Precinct 78', 'Precinct Committeeman', 'Morgan Ellis', 'democratic'],
      ['Precinct 78', 'Precinct Committeewoman', 'Taylor Brooks', 'democratic'],
    ]);
  });

  it('rejects Yellowstone-style sheets lacking required party field and gates on MCA 13-38-201 appointment method', () => {
    const noPartySheet: PositionedPdfItem[] = [
      ...pdfLine(760, [[40, 'Yellowstone County Early Precinct Filing Sheet']]),
      ...pdfLine(730, [
        [30, 'Precinct'],
        [90, 'Precinct Committeeman'],
        [216, 'Precinct Committeewoman'],
      ]),
      ...pdfLine(710, [
        [30, 'Precinct 12'],
        [90, 'Casey Quinn'],
      ]),
    ];
    const missingParty = parseCascadeMtCancellationPages([noPartySheet], {
      partySelectionMethod: 'election',
      readOn: DAY,
      sourceUrl: MT_CASCADE_REPUBLICAN_URL,
    });
    expect(missingParty).toEqual({
      kind: 'format',
      reason: 'missing_required_party',
      declarations: [],
      rows: [],
    });

    const appointmentGate = parseCascadeMtCancellationPages([noPartySheet], {
      partySelectionMethod: 'appointment',
      readOn: DAY,
      sourceUrl: MT_CASCADE_REPUBLICAN_URL,
    });
    expect(appointmentGate).toEqual({
      kind: 'held',
      reason: 'party_uses_appointment_method',
      declarations: [],
      rows: [],
    });
  });

  it('separates multi-entity Colorado hosts, normalizes cross-county Fort Collins-Loveland Water District, holds contradictory Boulder Mountain terms and inconsistent Canterberry II vacancy dates, and blocks landowner-only seats', () => {
    const multiEntityNotice = [
      'Notice of Cancellation of May 6, 2025 Regular Election — Dated March 10, 2025',
      'Foxhill Metropolitan District No. 1',
      'Alice Rivera - 4-year term ending May 2029',
      'Vacant - 2-year term ending May 2027',
      'Foxhill Metropolitan District No. 2',
      'Devon Carter - 4-year term ending May 2029',
      'Canterberry Crossing Metropolitan District',
      'Jordan Patel - 4-year term ending May 8, 2029',
      'Canterberry Crossing Metropolitan District II',
      'Morgan Ellis - 4-year term ending May 8, 2029',
      // Inconsistent day on Canterberry II last vacant line (May 14 vs peer May 8) -> held!
      'Vacant - 4-year term ending May 14, 2029',
      'Fort Collins-Loveland Water District',
      'Taylor Brooks - 4-year term ending May 2029',
      'Boulder Mountain Fire Protection District',
      // Contradictory term: 4-year term ending 2027 in a 2025 election -> held!
      'Casey Quinn - 4-year term ending May 2027',
      'Sample Irrigation District',
      'Directors are elected only by landowners under statutory petition.',
      'Riley Landowner - 4-year term ending May 2029',
    ].join('\n');

    const res = parseCoCancellationNotice(multiEntityNotice, {
      sourceCounty: 'Weld County',
      sourceUrl: 'https://publicnotices.douglasco.gov/notice-2025',
      readOn: DAY,
    });

    // Multi-entity hosts cleanly separated
    expect(res.districts).toContain('Foxhill Metropolitan District No. 1');
    expect(res.districts).toContain('Foxhill Metropolitan District No. 2');
    expect(res.districts).toContain('Canterberry Crossing Metropolitan District');
    expect(res.districts).toContain('Canterberry Crossing Metropolitan District II');

    // Cross-county normalization: Fort Collins-Loveland Water District -> Larimer County even from Weld!
    const fclwd = res.rows.find((r) => r.unit.name === 'Fort Collins-Loveland Water District');
    expect(fclwd?.unit.county).toBe('Larimer County');
    expect(resolveCoDistrictCounty('Fort Collins–Loveland Water District', 'Weld')).toBe(
      'Larimer County',
    );

    // Explicit vacancy line on Foxhill No. 1 preserved cleanly
    expect(res.vacancies).toHaveLength(1);
    expect(res.vacancies[0]).toMatchObject({
      unit: { name: 'Foxhill Metropolitan District No. 1' },
      holder: null,
      vacant: true,
      termEnd: '2027-05',
      asOf: '2025-03-10',
    });

    // Contradictory Boulder Mountain term (4-year ending 2027 in 2025 election) & Canterberry II inconsistent vacancy date HELD!
    const boulderHold = res.held.find(
      (h) => h.districtIdentity === 'Boulder Mountain Fire Protection District',
    );
    expect(boulderHold).toMatchObject({
      holdReason: 'term_length_end_conflict',
      termEnd: null,
      termYears: 4,
    });
    const canterberryHold = res.held.find(
      (h) => h.districtIdentity === 'Canterberry Crossing Metropolitan District II' && h.vacant,
    );
    expect(canterberryHold).toMatchObject({
      holdReason: 'inconsistent_vacancy_date',
      termEnd: null,
    });

    // Landowner-only seat NEVER emitted (CR-33 / DN-87)
    expect(res.skippedLandownerOnly).toBe(1);
    expect(res.rows.some((r) => r.holder?.full === 'Riley Landowner')).toBe(false);
    expect(res.entries.some((e) => e.holder?.full === 'Riley Landowner')).toBe(false);
  });

  it('reconciles cancellation snapshots against later direct roster, appointment, oath, or resignation evidence so cancellations never renew service forever', () => {
    const notice = [
      'Notice of Cancellation of May 6, 2025 Regular Election — Dated March 10, 2025',
      'Foxhill Metropolitan District No. 1',
      'Alice Rivera - 4-year term ending May 2029',
      'Devon Carter - 2-year term ending May 2027',
    ].join('\n');

    const parsed = parseCoCancellationNotice(notice, {
      sourceCounty: 'Douglas County',
      sourceUrl: 'https://www.foxhillmd.org/elections',
      readOn: DAY,
    });

    const reconciled = reconcileCancellationWithRoster(parsed.rows, [
      // Later resignation supersedes Alice Rivera's cancellation snapshot!
      {
        kind: 'resignation',
        effectiveDate: '2025-10-01',
        districtIdentity: 'Foxhill Metropolitan District No. 1',
        seatKey: '4-year term (2029-05)',
        holder: null,
        sourceUrl: 'https://www.foxhillmd.org/minutes/2025-10',
      },
      // Later appointment supersedes the vacancy!
      {
        kind: 'appointment',
        effectiveDate: '2025-11-15',
        districtIdentity: 'Foxhill Metropolitan District No. 1',
        seatKey: '4-year term (2029-05)',
        holder: holderName('Jordan Patel'),
        sourceUrl: 'https://www.foxhillmd.org/minutes/2025-11',
      },
    ]);

    expect(reconciled.activeFromCancellation).toHaveLength(1);
    expect(reconciled.activeFromCancellation[0]?.holder?.full).toBe('Devon Carter');

    expect(reconciled.supersededByLaterEvidence).toHaveLength(1);
    expect(reconciled.supersededByLaterEvidence[0]).toMatchObject({
      effectiveSource: 'appointment',
      effectiveDate: '2025-11-15',
      supersededCancellationDate: '2025-03-10',
      vacant: false,
    });
    expect(reconciled.supersededByLaterEvidence[0]?.holder?.full).toBe('Jordan Patel');
  });
});
