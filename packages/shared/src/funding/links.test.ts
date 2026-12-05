import { describe, expect, it } from 'vitest';
import { line } from '../record/templates.ts';
import type { MoneyChannel, RecipientKind } from '../schemas/funding.ts';
import { ReceiptLinkSchema } from '../schemas/record.ts';
import { WORKED_EXAMPLES } from './__fixtures__/worked-examples.ts';
import { hasRowLine } from './lines.ts';
import {
  FEC_CANDIDATE_ID,
  FEC_ID,
  committeeLink,
  invalidLinkParts,
  rowLinks,
  type FilingRef,
} from './links.ts';
import { isListed } from './row-order.ts';
import type { MoneyRowInput } from './types.ts';

const GIVER_ID = 'C99000301';
const RECIPIENT_ID = 'C99000401';
const CANDIDATE_ID = 'H9ZZ00301';

function row(
  channel: MoneyChannel,
  recipientKind: RecipientKind | null,
  over: Partial<MoneyRowInput> = {},
): MoneyRowInput {
  const spending = recipientKind === null;
  return {
    key: 'fixture-row',
    entityKey: `fec:${GIVER_ID}`,
    financeLinkKey: 'fixture-link',
    channel,
    recipientKind,
    cycle: 2026,
    election: spending ? 'general' : null,
    electionYear: spending ? 2026 : null,
    committee: {
      key: `fec:${GIVER_ID}`,
      fecId: GIVER_ID,
      name: 'Fixture Giver PAC',
      nameAsFiled: 'FIXTURE GIVER PAC',
      fecKind: 'Q',
      designation: null,
      hasPage: false,
    },
    recipientCommittee: spending
      ? null
      : { fecId: RECIPIENT_ID, name: 'Fixture Campaign Committee' },
    viaCommitteeName: channel === 'via_jfc' ? 'Fixture Victory Fund' : null,
    candidateFecId: spending ? CANDIDATE_ID : null,
    amountNetCents: 2_000_000,
    count: null,
    countKind: 'none',
    smallGroup: false,
    voidsUnloadedCents: null,
    refundsCents: null,
    refundSource: null,
    builtFrom: 'raw_filing',
    sourceFiles: [9_900_301],
    through: '2026-09-30',
    filerStatus: 'reconciled',
    electionsInCycle: 2,
    ...over,
  };
}

const GIVER_FILE: FilingRef = {
  fileNumber: 9_900_301,
  filerFecId: GIVER_ID,
  filerName: 'Fixture Giver PAC',
  reportName: 'Fixture report',
  coverageFrom: '2026-07-01',
  coverageThrough: '2026-09-30',
};

const RECIPIENT_FILE: FilingRef = {
  fileNumber: 9_900_302,
  filerFecId: RECIPIENT_ID,
  filerName: 'Fixture Campaign Committee',
  reportName: 'Fixture report',
  coverageFrom: '2026-07-01',
  coverageThrough: '2026-09-30',
};

const CTX = {
  files: [GIVER_FILE],
  candidateFecId: CANDIDATE_ID,
  itemisedThrough: '2026-10-14',
  builtFromNotices: false,
  personName: 'Fixture Person',
};

const giverReport = line('money.link_report', {
  committee: 'Fixture Giver PAC',
  report: 'Fixture report',
  coverageFrom: '2026-07-01',
  coverageThrough: '2026-09-30',
});

const disbursements = {
  label: line('money.link_disbursements', {
    committee: 'Fixture Giver PAC',
    cycle: 2026,
    date: '2026-10-14',
  }),
  url: `https://www.fec.gov/data/disbursements/?committee_id=${GIVER_ID}&two_year_transaction_period=2026&data_type=processed`,
  host: 'www.fec.gov',
};

describe('rowLinks, one case per row of the table', () => {
  it('a small group has exactly one link, to the committee page', () => {
    const r = row('earmarked_through', 'campaign', {
      smallGroup: true,
      amountNetCents: null,
      sourceFiles: null,
    });
    expect(rowLinks(r, CTX)).toEqual([
      {
        label: line('money.link_committee', { committee: 'Fixture Giver PAC' }),
        url: `https://www.fec.gov/data/committee/${GIVER_ID}/?cycle=2026`,
        host: 'www.fec.gov',
      },
    ]);
  });

  it('a direct or earmarked row links each report, then the disbursements table', () => {
    for (const channel of ['direct', 'earmarked_through'] as const) {
      expect(rowLinks(row(channel, 'campaign'), CTX)).toEqual([
        {
          label: giverReport,
          url: `https://docquery.fec.gov/cgi-bin/forms/${GIVER_ID}/9900301/`,
          host: 'docquery.fec.gov',
        },
        disbursements,
      ]);
    }
  });

  it('the recipient own report is labelled as its receipts', () => {
    const links = rowLinks(row('direct', 'campaign'), {
      ...CTX,
      files: [GIVER_FILE, RECIPIENT_FILE],
    });
    expect(links.map((l) => l.label.template)).toEqual([
      'money.link_report',
      'money.link_report_receipts',
      'money.link_disbursements',
    ]);
    expect(links[1]?.label).toEqual(
      line('money.link_report_receipts', {
        committee: 'Fixture Campaign Committee',
        report: 'Fixture report',
        coverageFrom: '2026-07-01',
        coverageThrough: '2026-09-30',
      }),
    );
    expect(links[1]?.url).toBe(`https://docquery.fec.gov/cgi-bin/forms/${RECIPIENT_ID}/9900302/`);
  });

  it('a bulk-built row report link carries its filer, report and coverage', () => {
    const bulkFile: FilingRef = {
      fileNumber: 9_900_399,
      filerFecId: GIVER_ID,
      filerName: 'Fixture Giver PAC',
      reportName: 'Fixture year-end report',
      coverageFrom: '2025-07-01',
      coverageThrough: '2025-12-31',
    };
    const links = rowLinks(row('direct', 'campaign', { builtFrom: 'bulk_pas2' }), {
      ...CTX,
      files: [bulkFile],
    });
    expect(links[0]).toEqual({
      label: line('money.link_report', {
        committee: 'Fixture Giver PAC',
        report: 'Fixture year-end report',
        coverageFrom: '2025-07-01',
        coverageThrough: '2025-12-31',
      }),
      url: `https://docquery.fec.gov/cgi-bin/forms/${GIVER_ID}/9900399/`,
      host: 'docquery.fec.gov',
    });
  });

  it('joint fundraising rows link each report that holds them', () => {
    for (const channel of ['via_jfc', 'jfc_transfer'] as const) {
      const links = rowLinks(row(channel, 'campaign'), { ...CTX, files: [RECIPIENT_FILE] });
      expect(links).toEqual([
        {
          label: line('money.link_report_receipts', {
            committee: 'Fixture Campaign Committee',
            report: 'Fixture report',
            coverageFrom: '2026-07-01',
            coverageThrough: '2026-09-30',
          }),
          url: `https://docquery.fec.gov/cgi-bin/forms/${RECIPIENT_ID}/9900302/`,
          host: 'docquery.fec.gov',
        },
      ]);
    }
  });

  it('independent spending links the spending table, then each report', () => {
    for (const channel of ['ie_support', 'ie_oppose'] as const) {
      expect(rowLinks(row(channel, null), CTX)).toEqual([
        {
          label: line('money.link_spending', {
            committee: 'Fixture Giver PAC',
            name: 'Fixture Person',
          }),
          url: `https://www.fec.gov/data/independent-expenditures/?committee_id=${GIVER_ID}&candidate_id=${CANDIDATE_ID}&cycle=2026&data_type=processed`,
          host: 'www.fec.gov',
        },
        {
          label: giverReport,
          url: `https://docquery.fec.gov/cgi-bin/forms/${GIVER_ID}/9900301/`,
          host: 'docquery.fec.gov',
        },
      ]);
    }
  });

  it('a notice-built spending row asks for notices', () => {
    const links = rowLinks(row('ie_oppose', null), { ...CTX, builtFromNotices: true });
    expect(links[0]?.url).toBe(
      `https://www.fec.gov/data/independent-expenditures/?committee_id=${GIVER_ID}&candidate_id=${CANDIDATE_ID}&cycle=2026&data_type=processed&is_notice=true`,
    );
  });

  it('communication costs and electioneering communications link their forms', () => {
    expect(rowLinks(row('comm_cost_support', null), CTX)).toEqual([
      {
        label: line('money.link_form7', { organization: 'Fixture Giver PAC' }),
        url: `https://docquery.fec.gov/cgi-bin/forms/${GIVER_ID}/9900301/`,
        host: 'docquery.fec.gov',
      },
    ]);
    expect(rowLinks(row('ec', null), CTX).map((l) => l.label)).toEqual([
      line('money.link_form9', { organization: 'Fixture Giver PAC' }),
    ]);
  });

  it('a communication cost with no filing links the committee page', () => {
    for (const channel of ['comm_cost_oppose', 'ec'] as const) {
      expect(rowLinks(row(channel, null), { ...CTX, files: [] })).toEqual([
        committeeLink(GIVER_ID, 2026, 'Fixture Giver PAC'),
      ]);
    }
  });

  it('the channels of later milestones have no links yet', () => {
    expect(() => rowLinks(row('bundled_3l', 'campaign'), CTX)).toThrow(RangeError);
  });
});

describe('malformed parts', () => {
  it('a malformed committee id drops its link and is reported', () => {
    const r = row('direct', 'campaign', {
      committee: { ...row('direct', 'campaign').committee, fecId: 'C123' },
    });
    expect(rowLinks(r, CTX).map((l) => l.label.template)).toEqual(['money.link_report']);
    expect(invalidLinkParts(r, CTX)).toEqual(['committee:C123']);
    const noId = row('ie_support', null, { committee: { ...r.committee, fecId: null } });
    expect(invalidLinkParts(noId, CTX)).toEqual(['committee:null']);
    expect(rowLinks(noId, CTX).map((l) => l.label.template)).toEqual(['money.link_report']);
  });

  it('a malformed filer, file number, candidate or period drops its link', () => {
    const files: FilingRef[] = [
      { ...GIVER_FILE, filerFecId: 'C9900030' },
      { ...GIVER_FILE, fileNumber: 0 },
      { ...GIVER_FILE, fileNumber: 1.5 },
    ];
    const r = row('ie_oppose', null);
    expect(rowLinks(r, { ...CTX, files, candidateFecId: 'X1' })).toEqual([]);
    expect(invalidLinkParts(r, { files, candidateFecId: 'X1' })).toEqual([
      'candidate:X1',
      'filer:C9900030',
      'file:0',
      'file:1.5',
    ]);
    const odd = row('direct', 'campaign', { cycle: 2025 });
    expect(invalidLinkParts(odd, { files: [GIVER_FILE], candidateFecId: null })).toEqual([
      'cycle:2025',
    ]);
    expect(
      invalidLinkParts(row('direct', 'campaign'), { files: [GIVER_FILE], candidateFecId: null }),
    ).toEqual([]);
  });

  it('committeeLink refuses a malformed id or period', () => {
    expect(() => committeeLink('C1', 2026, 'x')).toThrow(RangeError);
    expect(() => committeeLink(GIVER_ID, 2027, 'x')).toThrow(RangeError);
  });

  it('the id patterns', () => {
    expect(FEC_ID.test('C00000001')).toBe(true);
    expect(FEC_ID.test('c00000001')).toBe(false);
    expect(FEC_ID.test('C0000001')).toBe(false);
    expect(FEC_CANDIDATE_ID.test('H8NJ05052')).toBe(true);
    expect(FEC_CANDIDATE_ID.test('S6ME00159')).toBe(true);
    expect(FEC_CANDIDATE_ID.test('X8NJ05052')).toBe(false);
  });
});

describe('the links themselves', () => {
  const everyRow = [
    row('direct', 'campaign'),
    row('earmarked_through', 'campaign'),
    row('earmarked_through', 'jfc'),
    row('direct', 'leadership_pac'),
    row('via_jfc', 'campaign'),
    row('jfc_transfer', 'campaign'),
    row('ie_support', null),
    row('ie_oppose', null),
    row('comm_cost_support', null),
    row('comm_cost_oppose', null),
    row('ec', null),
    row('earmarked_through', 'campaign', { smallGroup: true, amountNetCents: null }),
  ];

  it('no link filters by recipient name', () => {
    for (const r of everyRow) {
      for (const l of rowLinks(r, {
        ...CTX,
        files: [GIVER_FILE, RECIPIENT_FILE],
        builtFromNotices: true,
      })) {
        expect(l.url).not.toContain('recipient_name');
      }
    }
  });

  it('every link is https on its stated host and matches the response schema', () => {
    for (const r of everyRow) {
      for (const l of rowLinks(r, { ...CTX, files: [GIVER_FILE, RECIPIENT_FILE] })) {
        expect(l.url.startsWith(`https://${l.host}/`)).toBe(true);
        expect(new URL(l.url).host).toBe(l.host);
        expect(ReceiptLinkSchema.safeParse(l).success).toBe(true);
      }
    }
  });

  it('every listed row has at least one link', () => {
    const fromWorkedExamples = Object.values(WORKED_EXAMPLES).map((w) => ({
      r: w.row,
      ctx: {
        files: w.files,
        candidateFecId: w.candidateFecId,
        itemisedThrough: w.itemisedThrough,
        builtFromNotices: false,
        personName: w.ctx.personName,
      },
    }));
    const fromTable = everyRow.map((r) => ({ r, ctx: CTX }));
    const listed = [...fromWorkedExamples, ...fromTable].filter(
      ({ r }) => isListed(r) && hasRowLine(r),
    );
    expect(listed.length).toBeGreaterThan(15);
    for (const { r, ctx } of listed) {
      expect(rowLinks(r, ctx).length, r.key).toBeGreaterThan(0);
    }
  });
});
