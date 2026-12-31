import { describe, expect, it } from 'vitest';
import type { PdfItem } from './state-local-rosters/batch23-shared.ts';
import {
  LYCOMING_2027_NOTICE_URL,
  LYCOMING_2027_PRIMARY_DATE,
  LYCOMING_TOWNSHIPS,
  PA_2027_NAMES_ALARM_DATE,
  PA_2027_OFFICES_ALARM_DATE,
  evaluatePaCountyNoticeAlarms,
  parsePaLycomingOfficesNoticePages,
} from './pa-lycoming-offices-notice.ts';

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, width: str.length * 5, str };
}

describe('parsePaLycomingOfficesNoticePages', () => {
  it('parses multi-column borough and township offices, applies statutory general rules, and flags 2-year tax collectors', () => {
    const page1: PdfItem[] = [
      item(72, 740, 'Official Notice of Election for Military and Overseas Voters'),
      item(72, 720, 'Lycoming County'),
      item(72, 700, 'May 18, 2027 Municipal Primary'),
    ];
    const page2: PdfItem[] = [
      item(72, 700, 'Judicial Offices'),
      item(72, 680, '1 Justice of the Supreme Court All 80 precincts in Lycoming County'),
      item(
        72,
        660,
        '3 Magisterial District Judges Magisterial Districts 29-1-01, 29-3-01, 29-3-04',
      ),
      item(72, 630, 'County Offices'),
      item(72, 610, '3 County Commissioners All 80 precincts in Lycoming County'),
      item(72, 590, '1 County Controller All 80 precincts in Lycoming County'),
      item(72, 560, 'City of Williamsport Offices'),
      item(72, 540, '1 Mayor All 13 wards in the City of Williamsport'),
      item(72, 520, '4 City Council All 13 wards in the City of Williamsport'),
      item(72, 500, '13 Constables 1 Constable elected per ward'),
    ];
    const page3: PdfItem[] = [
      item(72, 720, 'School Director Offices'),
      item(72, 690, 'East Lycoming Region 1'),
      item(72, 675, 'Picture Rocks Borough; and Mill Creek, Shrewsbury, and Wolf Townships'),
      item(72, 660, '1 School Director (4 year term)'),
      item(72, 630, 'Jersey Shore Area Region 3'),
      item(72, 615, 'Bastress, Limestone, Nippenose, and Piatt Townships'),
      item(72, 600, '1 School Director (4 year term)'),
      item(72, 585, '1 School Director (2 year term)'),
    ];
    // Two-column Borough Offices page (col 1 x=72, col 2 x=324)
    const page5: PdfItem[] = [
      item(72, 738, 'Borough Offices'),
      item(
        72,
        696,
        'Additionally, each at-large borough will nominate candidates for one (1) Constable 6 year term, while boroughs with wards will nominate candidates for one (1) Constable 6 year term per ward.',
      ),
      item(72, 643, 'Duboistown'),
      item(72, 629, '3 Council (At Large) – 4 year term'),
      item(72, 616, '1 Council (At Large) – 2 year term'),
      item(72, 602, '1 Tax Collector – 2 year term'),
      item(72, 575, 'Hughesville'),
      item(72, 562, '1 Council (1st Ward) – 4 year term'),
      item(72, 549, '2 Council (2nd Ward) – 4 year term'),
      item(72, 535, 'Tax Collector – 2 year term'),
      item(324, 643, 'Picture Rocks'),
      item(324, 629, '3 Council (At Large) – 4 year term'),
      item(324, 616, '1 Auditor – 6 year term'),
      item(324, 602, '1 Tax Collector – 2 year term'),
    ];
    // Three-column Township Offices page (col 1 x=72, col 2 x=240, col 3 x=408)
    const page6: PdfItem[] = [
      item(72, 738, 'Township Offices'),
      item(
        72,
        710,
        'The townships of Lycoming County will nominate candidates for one (1) Supervisor 6 year term, one (1) Auditor 6 year term, and one (1) Constable 6 year term. Loyalsock and Wolf Townships will nominate candidates for two (2) Supervisor 6 year terms. In addition, some townships will nominate candidates for additional offices and terms as specified below.',
      ),
      item(72, 643, 'Anthony'),
      item(72, 631, '1 Auditor – 4 year term'),
      item(72, 619, '1 Auditor – 2 year term'),
      item(240, 643, 'Gamble'),
      item(240, 631, '1 Tax Collector – 2 year term'),
      item(408, 643, 'Wolf'),
      item(408, 631, '1 Supervisor – 4 year term'),
      item(408, 619, '1 Tax Collector – 2 year term'),
    ];

    const summary = parsePaLycomingOfficesNoticePages(
      [page1, page2, page3, page5, page6],
      LYCOMING_2027_NOTICE_URL,
    );

    expect(summary.county).toBe('Lycoming');
    expect(summary.election_date).toBe(LYCOMING_2027_PRIMARY_DATE);

    // Borough column parsing + implicit 1 on Hughesville Tax Collector + Constable rule (1 + 2 + 1 = 4)
    const duboistown = summary.offices.filter((o) => o.place === 'Duboistown borough');
    expect(duboistown.reduce((s, o) => s + o.ballot_seats, 0)).toBe(6);
    const hughesvilleTc = summary.offices.find(
      (o) => o.place === 'Hughesville borough' && o.office_title === 'Tax Collector',
    );
    expect(hughesvilleTc?.ballot_seats).toBe(1);
    expect(hughesvilleTc?.tax_collector_two_year_remainder).toBe(true);
    const hughesvilleConstable = summary.offices.find(
      (o) => o.place === 'Hughesville borough' && o.office_title === 'Constable',
    );
    expect(hughesvilleConstable?.ballot_seats).toBe(2);
    expect(hughesvilleConstable?.from_general_rule).toBe(true);

    // Township general rule: 42 townships * 3 + 2 extra supervisors (Loyalsock & Wolf) = 128 base seats
    const townshipBaseSeats = summary.offices
      .filter((o) => o.scope === 'township' && o.from_general_rule)
      .reduce((s, o) => s + o.ballot_seats, 0);
    expect(LYCOMING_TOWNSHIPS.length).toBe(42);
    expect(townshipBaseSeats).toBe(128);

    // Extra 3-column township rows (Anthony 2 + Gamble 1 + Wolf 2 = 5)
    const townshipExtraSeats = summary.offices
      .filter((o) => o.scope === 'township' && !o.from_general_rule)
      .reduce((s, o) => s + o.ballot_seats, 0);
    expect(townshipExtraSeats).toBe(5);

    // Flagged 2-year tax collectors: Duboistown, Hughesville, Picture Rocks, Gamble, Wolf = 5
    expect(summary.tax_collector_two_year_seats).toBe(5);
  });
});

describe('evaluatePaCountyNoticeAlarms', () => {
  const sampleCounties = [
    {
      authority_key: 'pa-lycoming-county-elections',
      county: 'Lycoming County',
      has_offices_notice: true,
      has_candidate_names: false,
    },
    {
      authority_key: 'pa-butler-county-elections',
      county: 'Butler County',
      has_offices_notice: false,
      has_candidate_names: false,
    },
  ];

  it('emits no alarms before February 18, 2027', () => {
    expect(evaluatePaCountyNoticeAlarms({ today: '2027-02-17', counties: sampleCounties })).toEqual(
      [],
    );
  });

  it('emits missing_offices alarms on February 18, 2027 for counties without notices', () => {
    expect(
      evaluatePaCountyNoticeAlarms({ today: PA_2027_OFFICES_ALARM_DATE, counties: sampleCounties }),
    ).toEqual([
      {
        authority_key: 'pa-butler-county-elections',
        county: 'Butler County',
        alarm_kind: 'missing_offices',
        due_date: '2027-02-18',
      },
    ]);
  });

  it('emits missing_names alarms on March 25, 2027 for counties without candidate lists', () => {
    const alarms = evaluatePaCountyNoticeAlarms({
      today: PA_2027_NAMES_ALARM_DATE,
      counties: sampleCounties,
    });
    expect(alarms).toEqual([
      {
        authority_key: 'pa-lycoming-county-elections',
        county: 'Lycoming County',
        alarm_kind: 'missing_names',
        due_date: '2027-03-25',
      },
      {
        authority_key: 'pa-butler-county-elections',
        county: 'Butler County',
        alarm_kind: 'missing_offices',
        due_date: '2027-02-18',
      },
      {
        authority_key: 'pa-butler-county-elections',
        county: 'Butler County',
        alarm_kind: 'missing_names',
        due_date: '2027-03-25',
      },
    ]);
  });
});
