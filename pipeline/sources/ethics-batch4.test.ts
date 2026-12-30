import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../lib/runner.ts';
import {
  DOCUMENT_SCOPES,
  SCOPE_STATES,
  STATE_READERS,
  isDocumentScope,
} from '../records/documents.ts';
import {
  BATCH4_STATES,
  CA_FPPC_FORM700_URL,
  ETHICS_BATCH4_STATEMENT_READERS,
  FL_ETHICS_SEI_URL,
  MA_ETHICS_SFI_URL,
  NJ_ELEC_PFDS_URL,
  OH_ETHICS_FDS_URL,
  PA_ETHICS_SFI_URL,
  SOURCE_IDS,
  VA_COIA_SEI_URL,
  normalizeSeiFilingStatus,
  parseCaFppcForm700,
  parseFlEthicsSei,
  parseMaEthicsSfi,
  parseNjElecPfds,
  parseOhEthicsFds,
  parsePaEthicsSfi,
  parseVaCoiaSei,
  readCaFppcForm700,
  readFlEthicsSei,
  readMaEthicsSfi,
  readNjElecPfds,
  readOhEthicsFds,
  readPaEthicsSfi,
  readVaCoiaSei,
} from './ethics-batch4.ts';

function mockStreamCtx(body: string, url: string): RunContext {
  const bytes = Buffer.from(body, 'utf8');
  return {
    today: '2026-12-30',
    now: new Date('2026-12-30T12:00:00Z'),
    fetcher: {
      stream: async (
        req: { readonly transientStream?: boolean },
        consume: (body: AsyncIterable<Uint8Array>) => Promise<unknown>,
      ) => {
        expect(req.transientStream).toBe(true);
        await consume(Readable.from([bytes]));
        return { kind: 'streamed', status: 200, finalUrl: url, aborted: false };
      },
    },
  } as unknown as RunContext;
}

describe('ethics-batch4 open public SEI / FDS index readers', () => {
  it('registers all 7 batch4 SEI portals in SOURCE_IDS, DOCUMENT_SCOPES, SCOPE_STATES, and STATE_READERS', () => {
    expect([...SOURCE_IDS]).toEqual([
      'ca-fppc-form700',
      'fl-ethics-sei',
      'oh-ethics-fds',
      'pa-ethics-sfi',
      'ma-ethics-sfi',
      'nj-elec-pfds',
      'va-coia-sei',
    ]);
    for (const state of BATCH4_STATES) {
      expect(isDocumentScope(state), state).toBe(true);
      expect(DOCUMENT_SCOPES, state).toContain(state);
      expect(SCOPE_STATES[state], state).toContain(ETHICS_BATCH4_STATEMENT_READERS[state].id);
    }
    expect(STATE_READERS.CA.statements?.id).toBe('ca-fppc-form700');
    expect(STATE_READERS.FL.statements?.id).toBe('fl-ethics-sei');
    expect(STATE_READERS.OH.statements?.id).toBe('oh-ethics-fds');
    expect(STATE_READERS.PA.statements?.id).toBe('pa-ethics-sfi');
    expect(STATE_READERS.MA.statements?.id).toBe('ma-ethics-sfi');
    expect(STATE_READERS.NJ.extraStatements?.map((r) => r.id)).toContain('nj-elec-pfds');
    expect(STATE_READERS.VA.statements?.id).toBe('va-coia-sei');
  });

  it('normalizes filing statuses and rejects unfiled, draft, or delinquent rows', () => {
    expect(normalizeSeiFilingStatus('Filed')).toBe('Filed');
    expect(normalizeSeiFilingStatus('Amended')).toBe('Amended');
    expect(normalizeSeiFilingStatus('Filed Late')).toBe('Filed Late');
    expect(normalizeSeiFilingStatus('Unfiled')).toBeNull();
    expect(normalizeSeiFilingStatus('Draft')).toBeNull();
    expect(normalizeSeiFilingStatus('Delinquent')).toBeNull();
    expect(normalizeSeiFilingStatus('Not Required')).toBeNull();
  });

  it('parses CA FPPC Form 700 CSV index, strips home addresses/emails/phones/SSNs/family names/assets, and skips unfiled rows', () => {
    const csv = [
      'FilerName,FilingStatus,FilingYear,FiledDate,FormType,OfficeHeld,Jurisdiction,DisclosureUrl,HomeAddress,Email,Phone,SSN,SpouseName,Assets',
      'Avery Sample,Filed,2026,2026-03-15,Form 700 Annual,Mayor,City of Oakridge,https://efiling.fppc.ca.gov/filing/700-1001,100 Secret Ln,avery@example.invalid,916-555-0101,000-00-0001,Pat Spouse,$500000',
      'Jordan Example,Unfiled,2026,,Form 700 Annual,City Council Member,City of Oakridge,https://efiling.fppc.ca.gov/filing/700-1002,200 Hidden Dr,jordan@example.invalid,916-555-0102,000-00-0002,Sam Spouse,$100000',
      'Casey Fixture,Amended,2026,2026-04-02,Form 700 Candidate,County Supervisor,Placer County,https://public.netfile.com/pub2/f700-2002,300 Private Way,casey@example.invalid,916-555-0103,000-00-0003,Lee Family,$250000',
    ].join('\n');

    const parsed = parseCaFppcForm700(csv);
    expect(parsed.statements).toHaveLength(2);
    expect(parsed.skippedUnfiled).toBe(1);
    expect(parsed.records[0]).toMatchObject({
      publisher: 'ca-fppc-form700',
      filingStatus: 'Filed',
      filingYear: 2026,
      filedOn: '2026-03-15',
      officeTitle: 'Mayor',
      disclosureUrl: 'https://efiling.fppc.ca.gov/filing/700-1001',
    });
    expect(parsed.statements[0]?.seats).toEqual([
      {
        state: 'CA',
        officeTypeId: 'mayor',
        officeTitle: 'Mayor',
        jurisdictionName: 'City of Oakridge',
      },
    ]);

    const serialized = JSON.stringify(parsed);
    expect(serialized).not.toContain('100 Secret Ln');
    expect(serialized).not.toContain('example.invalid');
    expect(serialized).not.toContain('555-0101');
    expect(serialized).not.toContain('000-00-0001');
    expect(serialized).not.toContain('Pat Spouse');
    expect(serialized).not.toContain('500000');
  });

  it('parses FL Form 1 / Form 6 JSON index and rejects off-host disclosure URLs', () => {
    const json = JSON.stringify({
      filings: [
        {
          filing_id: 'FL-6-9001',
          filer_name: 'Morgan Demo',
          filing_status: 'Filed',
          form_type: 'Form 6',
          filing_year: 2026,
          filed_date: '06/12/2026',
          office_held: 'County Commissioner',
          jurisdiction: 'Orange County',
          disclosure_url: 'https://disclosure.floridaethics.gov/PublicSearch/View/9001',
          home_address: '100 Private Blvd',
          spouse: 'Alex Dependent',
        },
        {
          filing_id: 'FL-1-9002',
          filer_name: 'Riley Testperson',
          filing_status: 'Submitted',
          form_type: 'Form 1',
          filing_year: 2026,
          filed_date: '2026-06-20',
          office_held: 'Mayor',
          jurisdiction: 'City of Brookside',
          disclosure_url: 'https://disclosure.floridaethics.gov/PublicSearch/View/9002',
        },
        {
          filing_id: 'FL-BAD-9003',
          filer_name: 'Taylor Offhost',
          filing_status: 'Filed',
          form_type: 'Form 1',
          filing_year: 2026,
          disclosure_url: 'https://evil.example.invalid/phish.pdf',
        },
      ],
    });

    const parsed = parseFlEthicsSei(json);
    expect(parsed.statements).toHaveLength(2);
    expect(parsed.skippedInvalid).toBe(1);
    expect(parsed.statements[0]?.title).toBe(
      'Form 6 Full and Public Disclosure of Financial Interests',
    );
    expect(parsed.statements[1]?.title).toBe('Form 1 Statement of Financial Interests');
    expect(JSON.stringify(parsed)).not.toContain('100 Private Blvd');
    expect(JSON.stringify(parsed)).not.toContain('Alex Dependent');
  });

  it('parses OH, PA, MA, NJ ELEC PFDS, and VA COIA HTML/CSV/JSON indexes and streams cleanly', async () => {
    const ohHtml = `
      <table>
        <thead><tr><th>Filer</th><th>Status</th><th>Year</th><th>Date Filed</th><th>Office</th><th>Disclosure</th><th>Email</th></tr></thead>
        <tbody>
          <tr><td>Avery Sample</td><td>Filed</td><td>2026</td><td>2026-05-01</td><td>State Senator</td><td><a href="/filing/oh-101">View</a></td><td>oh@example.invalid</td></tr>
        </tbody>
      </table>`;
    const paCsv = [
      'FilerName,Status,Year,FiledDate,Office,Jurisdiction,Url,SpouseName',
      'Jordan Example,Filed,2026,2026-04-20,State Representative,Commonwealth of Pennsylvania,https://www.ethics.pa.gov/Public-Disclosures/sfi-2026-1,Chris Family',
    ].join('\n');
    const maJson = JSON.stringify({
      filers: [
        {
          filer_name: 'Casey Fixture',
          status: 'Filed',
          year: 2026,
          filed_date: '2026-05-15',
          office: 'State Senator',
          url: 'https://www.mass.gov/orgs/state-ethics-commission/sfi/301',
          phone: '617-555-0199',
        },
      ],
    });
    const njHtml = `
      <table>
        <thead><tr><th>Candidate Name</th><th>Status</th><th>Year</th><th>Office</th><th>Document</th><th>Home Address</th></tr></thead>
        <tbody>
          <tr><td>Morgan Demo</td><td>Filed</td><td>2026</td><td>State Senator</td><td><a href="/publicinformation/pfds/2026-401.pdf">PFDS</a></td><td>12 Secret St</td></tr>
        </tbody>
      </table>`;
    const vaCsv = [
      'FilerName,FilingStatus,FilingYear,FiledDate,OfficeHeld,DisclosureUrl,HomeAddress',
      'Taylor Mockton,Filed,2026,2026-01-31,Delegate,https://ethicssearch.dls.virginia.gov/filing/501,100 Hidden Rd',
    ].join('\n');

    expect(parseOhEthicsFds(ohHtml).statements).toHaveLength(1);
    expect(parsePaEthicsSfi(paCsv).statements).toHaveLength(1);
    expect(parseMaEthicsSfi(maJson).statements).toHaveLength(1);
    expect(parseNjElecPfds(njHtml).statements).toHaveLength(1);
    expect(parseVaCoiaSei(vaCsv).statements).toHaveLength(1);

    const [caRes, flRes, ohRes, paRes, maRes, njRes, vaRes] = await Promise.all([
      readCaFppcForm700(
        mockStreamCtx(
          'FilerName,Status,Year,Url\nAvery Sample,Filed,2026,https://efiling.fppc.ca.gov/f/1',
          CA_FPPC_FORM700_URL,
        ),
      ),
      readFlEthicsSei(
        mockStreamCtx(
          JSON.stringify({
            filings: [
              {
                filer_name: 'Jordan Example',
                status: 'Filed',
                year: 2026,
                form_type: 'Form 6',
                url: 'https://disclosure.floridaethics.gov/PublicSearch/View/1',
              },
            ],
          }),
          FL_ETHICS_SEI_URL,
        ),
      ),
      readOhEthicsFds(mockStreamCtx(ohHtml, OH_ETHICS_FDS_URL)),
      readPaEthicsSfi(mockStreamCtx(paCsv, PA_ETHICS_SFI_URL)),
      readMaEthicsSfi(mockStreamCtx(maJson, MA_ETHICS_SFI_URL)),
      readNjElecPfds(mockStreamCtx(njHtml, NJ_ELEC_PFDS_URL)),
      readVaCoiaSei(mockStreamCtx(vaCsv, VA_COIA_SEI_URL)),
    ]);

    for (const res of [caRes, flRes, ohRes, paRes, maRes, njRes, vaRes]) {
      expect(res.faults).toEqual([]);
      expect(res.statements).toHaveLength(1);
      expect(res.listings).toHaveLength(1);
    }
    expect(JSON.stringify([ohRes, paRes, maRes, njRes, vaRes])).not.toContain('example.invalid');
    expect(JSON.stringify([ohRes, paRes, maRes, njRes, vaRes])).not.toContain('Chris Family');
    expect(JSON.stringify([ohRes, paRes, maRes, njRes, vaRes])).not.toContain('12 Secret St');
    expect(JSON.stringify([ohRes, paRes, maRes, njRes, vaRes])).not.toContain('100 Hidden Rd');
  });
});
