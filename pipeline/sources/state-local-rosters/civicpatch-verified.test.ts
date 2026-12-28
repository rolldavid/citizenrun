import { join } from 'node:path';
import { Readable } from 'node:stream';
import { BOfficeholderSchema, BPersonSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { Fetcher, FetchRequest, StreamMeta, StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { mergeRosterHolders } from '../../stages/s09-local.ts';
import { parseCivicPatchPeopleYaml } from '../civicpatch.ts';
import type { CivicPatchLead } from '../civicpatch.ts';
import {
  civicPatchVerifiedKey,
  extractPrintedTermEnd,
  isCivicPatchVerifiedDirectory,
  readCivicPatchVerifiedState,
  verifyCivicPatchLeadsOnPage,
} from './civicpatch-verified.ts';
import { rowCarriesContact } from './types.ts';

const FIXTURES_DIR = join(import.meta.dirname, '__fixtures__/civicpatch-verified');

function makeLead(overrides: Partial<CivicPatchLead>): CivicPatchLead {
  return {
    state: 'MI',
    jurisdictionId: 'ocd-jurisdiction/country:us/state:mi/place:example/government',
    jurisdictionName: 'Example village',
    unitName: 'Example',
    unitKind: 'village',
    personName: 'Ann Example',
    roleName: 'Trustee',
    roleId: 'member',
    seat: null,
    divisionOcdid: 'ocd-division/country:us/state:mi/place:example',
    leadEndDate: null,
    leadEndYear: null,
    sourceUrls: ['https://examplevillage.gov/council'],
    unitSite: 'https://examplevillage.gov/',
    uniqueContactUrl: null,
    updatedAt: '2026-10-22T00:00:00+00:00',
    ...overrides,
  };
}

describe('CivicPatch official-page verification and proof rules', () => {
  it('matches official-page proof semantics: verifies sitting members, rejects former and absent names', () => {
    const html = `
      <!doctype html><html><body>
      <h1>Village Council</h1>
      <div><h3>Ann B. Example</h3><p>Trustee</p><p>Term ends 2028</p></div>
      <p>Former trustee: Carl Sample</p>
      <p>Additional public notice text for village council meetings every second Tuesday.</p>
      </body></html>
    `;
    const leads = [
      makeLead({
        personName: 'Ann Example',
        leadEndDate: '2028-12-31',
        leadEndYear: 2028,
        uniqueContactUrl: 'https://examplevillage.gov/council/ann-example',
      }),
      makeLead({ personName: 'Carl Sample' }),
      makeLead({ personName: 'Dee Nobody' }),
    ];
    const result = verifyCivicPatchLeadsOnPage(html, leads, {
      sourceUrl: 'https://examplevillage.gov/council',
      directoryKey: civicPatchVerifiedKey('MI'),
      readOn: '2026-12-27',
    });

    expect(result.verified).toHaveLength(1);
    expect(result.rejectedPast).toBe(1);
    expect(result.rejectedNotFound).toBe(1);
    const verified = result.verified[0];
    expect(verified).toBeDefined();
    if (verified === undefined) return;
    expect(verified.termEndVerified).toBe(true);
    expect(verified.contactUrlAttached).toBe(true);
    expect(verified.row.holder?.full).toBe('Ann Example');
    // Official page printed only the year "2028", never fabricating "-12-31" from the archive lead.
    expect(verified.row.termEnd).toBe('2028');
    expect(verified.row.sourceUrl).toBe('https://examplevillage.gov/council');
    expect(verified.row.personWebsite).toBe('https://examplevillage.gov/council/ann-example');
    expect(verified.row.quote).toContain('Ann B. Example');
    expect(rowCarriesContact(verified.row)).toBe(false);
  });

  it('never attaches termEnd from CivicPatch alone when the official page omits the year', () => {
    const html = `
      <!doctype html><html><body>
      <h1>City Council</h1>
      <ul>
        <li>Jane Rivera - Council Member, Ward 2</li>
        <li>Marcus Chen - Mayor, Elected 2024</li>
        <li>Hannah Brooks - Council Member, Term expires December 31, 2028</li>
        <li>Old Member - Council Member, Term ends 2024</li>
      </ul>
      </body></html>
    `;
    const leads = [
      makeLead({
        personName: 'Jane Rivera',
        roleName: 'Council Member, Ward 2',
        seat: 'Ward 2',
        leadEndDate: '2029-12-31',
        leadEndYear: 2029,
      }),
      makeLead({
        personName: 'Marcus Chen',
        roleName: 'Mayor',
        roleId: 'mayor',
        leadEndDate: '2028-12-31',
        leadEndYear: 2028,
      }),
      makeLead({
        personName: 'Hannah Brooks',
        roleName: 'Council Member',
        leadEndDate: '2028-12-31',
        leadEndYear: 2028,
      }),
      makeLead({
        personName: 'Old Member',
        roleName: 'Council Member',
        leadEndDate: '2024-12-31',
        leadEndYear: 2024,
      }),
    ];

    const result = verifyCivicPatchLeadsOnPage(html, leads, {
      sourceUrl: 'https://examplecity.gov/council',
      directoryKey: civicPatchVerifiedKey('MI'),
      readOn: '2026-12-27',
    });

    const byName = new Map(result.verified.map((v) => [v.row.holder?.full, v.row]));
    expect(byName.get('Jane Rivera')?.termEnd).toBeNull();
    // "Elected 2024" is a start cue, not a term end.
    expect(byName.get('Marcus Chen')?.termEnd).toBeNull();
    // Full date printed on official page is preserved as YYYY-MM-DD.
    expect(byName.get('Hannah Brooks')?.termEnd).toBe('2028-12-31');
    // Expired term end printed on page is excluded.
    expect(byName.has('Old Member')).toBe(false);
    expect(result.rejectedExpired).toBe(1);
  });

  it('rejects committee false positives and Mayor Pro Tem mismatches on strict Mayor leads', () => {
    const html = `
      <!doctype html><html><body>
      <h1>City Government</h1>
      <section>
        <h2>Planning Commission</h2>
        <ul><li>Taylor Committee - Member</li></ul>
      </section>
      <section>
        <h2>City Council</h2>
        <ul>
          <li>Jordan Deputy - Mayor Pro Tem</li>
          <li>Morgan Chief - Mayor</li>
        </ul>
      </section>
      </body></html>
    `;
    const leads = [
      makeLead({ personName: 'Taylor Committee', roleName: 'City Council Member' }),
      makeLead({ personName: 'Jordan Deputy', roleName: 'Mayor', roleId: 'mayor' }),
      makeLead({ personName: 'Morgan Chief', roleName: 'Mayor', roleId: 'mayor' }),
    ];
    const result = verifyCivicPatchLeadsOnPage(html, leads, {
      sourceUrl: 'https://examplecity.gov/government',
      directoryKey: civicPatchVerifiedKey('MI'),
      readOn: '2026-12-27',
    });
    expect(result.verified.map((v) => v.row.holder?.full)).toEqual(['Morgan Chief']);
  });

  it('strips inline personal phones, emails, and street addresses from official-page quotes', () => {
    const html = `
      <!doctype html><html><body>
      <h1>Town Select Board</h1>
      <table>
        <tr>
          <td>Pat Green</td>
          <td>Select Board Member</td>
          <td>Term ends 2028</td>
          <td>123 Main Street</td>
          <td>pat.green@town.gov</td>
          <td>(802) 555-0199</td>
        </tr>
      </table>
      </body></html>
    `;
    const result = verifyCivicPatchLeadsOnPage(
      html,
      [makeLead({ state: 'VT', personName: 'Pat Green', roleName: 'Select Board Member' })],
      {
        sourceUrl: 'https://examplevt.gov/selectboard',
        directoryKey: civicPatchVerifiedKey('VT'),
        readOn: '2026-12-27',
      },
    );
    expect(result.verified).toHaveLength(1);
    const row = result.verified[0]?.row;
    expect(row).toBeDefined();
    if (row === undefined) return;
    expect(row.termEnd).toBe('2028');
    expect(row.quote).toContain('Pat Green');
    expect(row.quote).not.toContain('pat.green@town.gov');
    expect(row.quote).not.toContain('555-0199');
    expect(row.quote).not.toContain('123 Main Street');
    expect(rowCarriesContact(row)).toBe(false);
  });

  it('verifies real PII-redacted Addison, VT CivicPatch leads against the live Addison, VT official page fixture', async () => {
    const ymlSample = await readSavedSample(join(FIXTURES_DIR, 'addison-vt-leads.yml'));
    const htmlSample = await readSavedSample(join(FIXTURES_DIR, 'addison-vt-officers.html'));
    const leads = parseCivicPatchPeopleYaml(
      Buffer.from(ymlSample.bytes).toString('utf8'),
      'VT',
      'place_addison',
    );
    expect(leads.length).toBeGreaterThanOrEqual(5);
    // All Addison leads share the same officers page URL in `urls`, so none gets a unique contact URL.
    expect(leads.every((l) => l.uniqueContactUrl === null)).toBe(true);

    const out = verifyCivicPatchLeadsOnPage(Buffer.from(htmlSample.bytes).toString('utf8'), leads, {
      sourceUrl: htmlSample.meta.url,
      directoryKey: civicPatchVerifiedKey('VT'),
      readOn: '2026-12-27',
    });
    expect(out.verified.length).toBeGreaterThanOrEqual(5);
    const terms = new Map(out.verified.map((v) => [v.row.holder?.full, v.row.termEnd]));
    expect(terms.get('Christopher Carella')).toBe('2029-12-31');
    expect(terms.get('Geoffrey Grant')).toBe('2028-12-31');
    expect(terms.get('Jeffrey Kauffman Sr.')).toBe('2027-12-31');
    expect(terms.get('Peter Briggs')).toBe('2027-12-31');
    expect(terms.get('Roger Waterman')).toBe('2028-12-31');
    for (const v of out.verified) {
      expect(v.row.sourceUrl).toBe(htmlSample.meta.url);
      expect(rowCarriesContact(v.row)).toBe(false);
    }
  });

  it('verifies real PII-redacted Albany, NH official Select Board fixture with distinct per-person term ends', async () => {
    const htmlSample = await readSavedSample(join(FIXTURES_DIR, 'albany-nh-selectboard.html'));
    const leads = [
      makeLead({
        state: 'NH',
        unitName: 'Albany',
        unitKind: 'town',
        personName: 'Rick Hiland',
        roleName: 'Select Board Member',
        leadEndYear: 2028,
        sourceUrls: [htmlSample.meta.url],
      }),
      makeLead({
        state: 'NH',
        unitName: 'Albany',
        unitKind: 'town',
        personName: 'Kelly Robitaille',
        roleName: 'Select Board Member',
        leadEndYear: 2029,
        sourceUrls: [htmlSample.meta.url],
      }),
      makeLead({
        state: 'NH',
        unitName: 'Albany',
        unitKind: 'town',
        personName: 'James Drouin',
        roleName: 'Select Board Member',
        leadEndYear: 2027,
        sourceUrls: [htmlSample.meta.url],
      }),
    ];
    const out = verifyCivicPatchLeadsOnPage(Buffer.from(htmlSample.bytes).toString('utf8'), leads, {
      sourceUrl: htmlSample.meta.url,
      directoryKey: civicPatchVerifiedKey('NH'),
      readOn: '2026-12-27',
    });
    expect(out.verified).toHaveLength(3);
    const terms = new Map(out.verified.map((v) => [v.row.holder?.full, v.row.termEnd]));
    expect(terms.get('Rick Hiland')).toBe('2028');
    expect(terms.get('Kelly Robitaille')).toBe('2029');
    expect(terms.get('James Drouin')).toBe('2027');
  });

  it('streams official pages transiently, respects robots/refused hosts, and records diagnostics', async () => {
    const requests: FetchRequest[] = [];
    const html = `
      <!doctype html><html><body>
      <h1>City Council</h1>
      <div><h3>Sam Verified</h3><p>Council Member</p><p>Term expires 2028-12-31</p></div>
      <p>Official roster published by the City Clerk of Example City.</p>
      </body></html>
    `;
    const fetcher: Fetcher = {
      fetch: () => Promise.resolve({ kind: 'error', status: 500, reason: 'http_status' }),
      download: () => Promise.resolve({ kind: 'error', status: 500, reason: 'http_status' }),
      stream: async (req, consume): Promise<StreamResult> => {
        requests.push(req);
        if (req.url.includes('robots-blocked')) {
          return { kind: 'disallowed', reason: 'blocked_host' };
        }
        const meta: StreamMeta = {
          status: 200,
          contentType: 'text/html; charset=utf-8',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: Buffer.byteLength(html),
        };
        await consume(Readable.from([Buffer.from(html, 'utf8')]), meta);
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          bytes: Buffer.byteLength(html),
          aborted: false,
        };
      },
    };
    const ctx: RunContext = {
      runId: 'test-run',
      today: '2026-12-27',
      now: new Date('2026-12-27T12:00:00.000Z'),
      isCi: false,
      bucket: createMemoryBucket(),
      fetcher,
      log: {
        info: () => {},
        warn: () => {},
        error: () => {},
        debug: () => {},
      } as RunContext['log'],
    };

    let capturedDiag: unknown = null;
    const read = await readCivicPatchVerifiedState(ctx, 'ID', {
      leads: [
        makeLead({
          state: 'ID',
          unitName: 'Example',
          unitKind: 'city',
          personName: 'Sam Verified',
          roleName: 'Council Member',
          leadEndYear: 2028,
          sourceUrls: ['https://exampleid.gov/council'],
          uniqueContactUrl: 'https://exampleid.gov/council/sam-verified',
        }),
        makeLead({
          state: 'ID',
          unitName: 'Blocked',
          unitKind: 'city',
          personName: 'Robin Blocked',
          roleName: 'Mayor',
          sourceUrls: ['https://robots-blocked.gov/council'],
        }),
      ],
      onDiagnostics: (d) => {
        capturedDiag = d;
      },
    });

    expect(requests.every((r) => r.transientStream === true)).toBe(true);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(1);
    expect(read.rows[0]?.holder?.full).toBe('Sam Verified');
    expect(read.rows[0]?.termEnd).toBe('2028-12-31');
    expect(read.rows[0]?.personWebsite).toBe('https://exampleid.gov/council/sam-verified');
    expect(read.refused).toEqual(['https://robots-blocked.gov/council']);
    expect(capturedDiag).toMatchObject({
      state: 'ID',
      pagesAttempted: 2,
      pagesOk: 1,
      pagesRobotsOrRefused: 1,
      namesVerified: 1,
      termEndsVerified: 1,
      contactUrlsAttached: 1,
    });
  });

  it('acts strictly as fallback in mergeRosterHolders: never overrides primary readers, yet attaches verified term ends and contact URLs', () => {
    expect(isCivicPatchVerifiedDirectory('civicpatch-verified-mi')).toBe(true);
    expect(isCivicPatchVerifiedDirectory('mi-sos')).toBe(false);

    const existingPerson = BPersonSchema.parse({
      source_key: 'roster:mi-example-council:jane-doe',
      slug: 'jane-doe-1',
      name: 'Jane Doe',
      first_name: 'Jane',
      middle_name: null,
      last_name: 'Doe',
      suffix: null,
      party: null,
      photo: null,
      website: null,
      roster_only: false,
      origin: {
        created_by: 'bundle',
        key: 'roster:mi-example-council:jane-doe',
        datasets: ['crawl'],
      },
    });
    const existingHolder = BOfficeholderSchema.parse({
      source_key: 'mi-example-council|roster:mi-example-council:jane-doe|',
      office_key: 'mi-example-council',
      person_key: existingPerson.source_key,
      seat_label: null,
      since: null,
      until: null,
      term_end: null,
      seat_up_next: null,
      term_limited: null,
      not_running: null,
      cash_on_hand_cents: null,
      cash_as_of: null,
      cash_source_url: null,
      field_meta: {
        person: {
          source_url: 'https://state-primary.mi.gov/roster',
          quote: 'Jane Doe, Council Member',
          confidence: 'medium',
          checked_at: '2026-12-20T00:00:00.000Z',
        },
      },
    });

    const merged = mergeRosterHolders({
      people: [existingPerson],
      aliases: [],
      officeholders: [existingHolder],
      derived: [],
      seats: new Map([
        ['mi-example-council', 1],
        ['nh-empty-selectboard', 3],
      ]),
      holdings: [
        // Matching name on an already-filled primary office -> corroborates & attaches term_end + website.
        {
          kind: 'directory',
          directory: 'civicpatch-verified-mi',
          officeKey: 'mi-example-council',
          name: 'Jane Doe',
          first: 'Jane',
          middle: null,
          last: 'Doe',
          suffix: null,
          seatLabel: null,
          since: null,
          termEnd: '2028-12-31',
          proof: {
            source_url: 'https://examplemi.gov/council',
            quote: 'Jane Doe - Council Member - Term expires 2028-12-31',
            confidence: 'medium',
            checked_at: '2026-12-27T00:00:00.000Z',
          },
          sinceProof: null,
          termEndProof: {
            source_url: 'https://examplemi.gov/council',
            quote: 'Jane Doe - Council Member - Term expires 2028-12-31',
            confidence: 'medium',
            checked_at: '2026-12-27T00:00:00.000Z',
          },
          website: 'https://examplemi.gov/council/jane-doe',
        },
        // Different name on the already-filled primary office -> MUST be superseded, never wipe Jane Doe!
        {
          kind: 'directory',
          directory: 'civicpatch-verified-mi',
          officeKey: 'mi-example-council',
          name: 'Other Person',
          first: 'Other',
          middle: null,
          last: 'Person',
          suffix: null,
          seatLabel: null,
          since: null,
          termEnd: null,
          proof: {
            source_url: 'https://examplemi.gov/council',
            quote: 'Other Person - Council Member',
            confidence: 'medium',
            checked_at: '2026-12-27T00:00:00.000Z',
          },
          sinceProof: null,
          termEndProof: null,
          website: null,
        },
        // Empty town board office -> placed cleanly with verified term_end and contact website!
        {
          kind: 'directory',
          directory: 'civicpatch-verified-nh',
          officeKey: 'nh-empty-selectboard',
          name: 'Rick Hiland',
          first: 'Rick',
          middle: null,
          last: 'Hiland',
          suffix: null,
          seatLabel: null,
          since: null,
          termEnd: '2028-03-31',
          proof: {
            source_url: 'https://albanynh.org/selectmen-2/',
            quote: 'Rick Hiland - Term ends March 31, 2028',
            confidence: 'medium',
            checked_at: '2026-12-27T00:00:00.000Z',
          },
          sinceProof: null,
          termEndProof: {
            source_url: 'https://albanynh.org/selectmen-2/',
            quote: 'Rick Hiland - Term ends March 31, 2028',
            confidence: 'medium',
            checked_at: '2026-12-27T00:00:00.000Z',
          },
          website: 'https://albanynh.org/selectmen/rick-hiland',
        },
      ],
      today: '2026-12-27',
    });

    const miHolders = merged.officeholders.filter((h) => h.office_key === 'mi-example-council');
    expect(miHolders).toHaveLength(1);
    expect(miHolders[0]?.person_key).toBe(existingPerson.source_key);
    expect(miHolders[0]?.term_end).toBe('2028-12-31');
    const jane = merged.people.find((p) => p.source_key === existingPerson.source_key);
    expect(jane?.website).toBe('https://examplemi.gov/council/jane-doe');

    const nhHolders = merged.officeholders.filter((h) => h.office_key === 'nh-empty-selectboard');
    expect(nhHolders).toHaveLength(1);
    expect(nhHolders[0]?.term_end).toBe('2028-03-31');
    const rick = merged.people.find((p) => p.source_key === nhHolders[0]?.person_key);
    expect(rick?.website).toBe('https://albanynh.org/selectmen/rick-hiland');
  });

  it('extractPrintedTermEnd stops at segment delimiters and respects start-date cues', () => {
    const line = 'Rick Hiland - Term ends 2028 | Kelly Robitaille - Term ends 2029';
    const kellyIdx = line.indexOf('Kelly Robitaille');
    expect(extractPrintedTermEnd(line, kellyIdx, kellyIdx + 'Kelly Robitaille'.length, 2029)).toBe(
      '2029',
    );
    const started = 'Jane Doe - Elected 2024, Council Member';
    expect(extractPrintedTermEnd(started, 0, 8, 2024)).toBeNull();
  });
});
