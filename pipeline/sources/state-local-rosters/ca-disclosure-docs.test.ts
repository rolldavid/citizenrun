import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { readSavedSample } from '../../testing/saved-sample.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  CA_HUMBOLDT_DISCLOSURE_BOARDS,
  CA_SOLANO_DISCLOSURE_BOARDS,
  HUMBOLDT_DISCLOSURE_URL,
  SOLANO_DISCLOSURE_URL,
  SOURCE_IDS,
  buildDisclosurePagerCallbackParam,
  classifyDisclosureFilerRow,
  disclosureFilersToDirectoryRows,
  formatDisclosureHolderName,
  parseDisclosureDocsPage,
  readCaHumboldtDisclosureBoards,
  readCaSolanoDisclosureBoards,
  selectSolanoDisclosureAgencies,
  unwrapDevExpressCallbackHtml,
} from './ca-disclosure-docs.ts';

const FIXTURES_DIR = join(import.meta.dirname, '__fixtures__', 'ca-disclosure-docs');

describe('ca-disclosure-docs (Solano & Humboldt Form 700 registers)', () => {
  it('exports both directory sources and parses the real Solano Vacaville 7-member fixture', async () => {
    expect(SOURCE_IDS).toEqual(['ca-solano-disclosure-boards', 'ca-humboldt-disclosure-boards']);
    expect(CA_SOLANO_DISCLOSURE_BOARDS.key).toBe('ca-solano-disclosure-boards');
    expect(CA_HUMBOLDT_DISCLOSURE_BOARDS.key).toBe('ca-humboldt-disclosure-boards');

    const { bytes } = await readSavedSample(join(FIXTURES_DIR, 'solano-vacaville-results.html'));
    const html = new TextDecoder('utf-8').decode(bytes);
    const parsed = parseDisclosureDocsPage(html);

    expect(parsed.agencies.length).toBeGreaterThan(50);
    const selected = selectSolanoDisclosureAgencies(parsed.agencies);
    // Selects elected school & special districts and excludes reclamation/JPA/sewer/advisory agencies.
    expect(selected.some((a) => a.text === 'Vacaville Unified School District')).toBe(true);
    expect(selected.some((a) => a.text === 'Vallejo City Unified School District')).toBe(true);
    expect(selected.some((a) => a.text === 'Solano Irrigation District')).toBe(true);
    expect(selected.some((a) => /Reclamation District/iu.test(a.text))).toBe(false);
    expect(selected.some((a) => /Fairfield-Suisun Sewer/iu.test(a.text))).toBe(false);
    expect(selected.some((a) => /Solano Water Authority/iu.test(a.text))).toBe(false);

    // Vacaville Unified has 10 currently-held filers: 7 Board Members + 3 Superintendents.
    expect(parsed.rows).toHaveLength(10);
    const converted = disclosureFilersToDirectoryRows({
      directory: CA_SOLANO_DISCLOSURE_BOARDS.key,
      county: 'Solano',
      sourceUrl: SOLANO_DISCLOSURE_URL,
      readOn: '2026-12-27',
      filers: parsed.rows,
    });
    expect(converted.rows).toHaveLength(7);
    expect(converted.skipped).toBe(3);
    expect(converted.rows.every((r) => r.unit.name === 'Vacaville Unified School District')).toBe(
      true,
    );
    expect(converted.rows.every((r) => r.officeTitle === 'Governing Board Member')).toBe(true);
  });

  it('parses Solano County Office of Education page 1 of 3 and strictly skips administrative Director staff', async () => {
    const { bytes } = await readSavedSample(join(FIXTURES_DIR, 'solano-scoe-page1.html'));
    const html = new TextDecoder('utf-8').decode(bytes);
    const parsed = parseDisclosureDocsPage(html);

    expect(parsed.currentPage).toBe(1);
    expect(parsed.totalPages).toBe(3);
    expect(parsed.totalItems).toBe(26);
    expect(parsed.rows).toHaveLength(10);

    const converted = disclosureFilersToDirectoryRows({
      directory: CA_SOLANO_DISCLOSURE_BOARDS.key,
      county: 'Solano',
      sourceUrl: SOLANO_DISCLOSURE_URL,
      readOn: '2026-12-27',
      filers: parsed.rows,
    });
    // Plain `Director` / `Senior Director` / `Deputy Superintendent` in County Office of Education are staff!
    expect(converted.rows.every((r) => r.officeTitle === 'County Board of Education Member')).toBe(
      true,
    );
    expect(converted.rows.length).toBeGreaterThan(0);
    expect(converted.skipped).toBeGreaterThan(0);
  });

  it('parses real Humboldt School Districts and Special Districts fixtures and skips Candidate rows', async () => {
    const { bytes: schBytes } = await readSavedSample(
      join(FIXTURES_DIR, 'humboldt-schools-page1.html'),
    );
    const schParsed = parseDisclosureDocsPage(new TextDecoder('utf-8').decode(schBytes));
    expect(schParsed.entities.map((e) => e.text)).toContain('School Districts');
    expect(schParsed.entities.map((e) => e.text)).toContain('Special Districts');
    expect(schParsed.totalPages).toBeGreaterThanOrEqual(10);
    expect(schParsed.rows).toHaveLength(10);

    const { bytes: distBytes } = await readSavedSample(
      join(FIXTURES_DIR, 'humboldt-special-districts-page1.html'),
    );
    const distParsed = parseDisclosureDocsPage(new TextDecoder('utf-8').decode(distBytes));
    expect(distParsed.totalPages).toBeGreaterThanOrEqual(15);
    expect(distParsed.rows).toHaveLength(10);

    // Inject a `(Candidate)` row and staff row alongside the real rows to verify strict filtering.
    const combined = [
      ...schParsed.rows,
      ...distParsed.rows,
      {
        lastName: 'Doe',
        firstName: 'Jordan',
        middleName: '',
        positionTitle: 'Governing Board Member (Candidate)',
        agencyName: 'Arcata School District',
        entityName: 'School Districts',
      },
      {
        lastName: 'Smith',
        firstName: 'Casey',
        middleName: '',
        positionTitle: 'Director (Candidate)',
        agencyName: 'Arcata Fire Protection District',
        entityName: 'Special Districts',
      },
      {
        lastName: 'Reyes',
        firstName: 'Alex',
        middleName: '',
        positionTitle: 'General Manager',
        agencyName: 'Humboldt Community Services District',
        entityName: 'Special Districts',
      },
    ];

    const converted = disclosureFilersToDirectoryRows({
      directory: CA_HUMBOLDT_DISCLOSURE_BOARDS.key,
      county: 'Humboldt',
      sourceUrl: HUMBOLDT_DISCLOSURE_URL,
      readOn: '2026-12-27',
      filers: combined,
    });
    expect(converted.skipped).toBeGreaterThanOrEqual(3);
    expect(converted.rows.some((r) => r.holder?.full === 'Jordan Doe')).toBe(false);
    expect(converted.rows.some((r) => r.holder?.full === 'Casey Smith')).toBe(false);
    expect(converted.rows.some((r) => r.holder?.full === 'Alex Reyes')).toBe(false);
    expect(converted.rows.some((r) => r.unit.kind === 'school_district')).toBe(true);
    expect(converted.rows.some((r) => r.unit.kind === 'special_district')).toBe(true);
  });

  it('unwraps DevExpress GridView callback payloads and paginates pages of 10 cleanly', () => {
    expect(buildDisclosurePagerCallbackParam(1)).toBe('c0:GB|20;12|PAGERONCLICK3|PN1;');
    expect(buildDisclosurePagerCallbackParam(12)).toBe('c0:GB|21;12|PAGERONCLICK4|PN12;');

    const page2Callback =
      `0|/*DX*/({'result':{'stateObject':{'callbackState':'CB_NEXT'},'html':'<table>` +
      `<tr id="ctl00_DefaultContent_gridFilers_DXDataRow10"><td>fox</td><td>john</td><td>&nbsp;</td>` +
      `<td>Governing Board Member</td><td>Vallejo City Unified School District</td><td>Solano County</td><td>View</td></tr>` +
      `</table><div>Page 2 of 2 (11 items)</div>'}})`;

    expect(unwrapDevExpressCallbackHtml(page2Callback)).toContain(
      'Vallejo City Unified School District',
    );
    const parsed = parseDisclosureDocsPage(page2Callback);
    expect(parsed.callbackState).toBe('CB_NEXT');
    expect(parsed.currentPage).toBe(2);
    expect(parsed.totalPages).toBe(2);
    expect(parsed.rows).toHaveLength(1);
    const firstRow = parsed.rows[0];
    expect(firstRow).toBeDefined();
    expect(firstRow ? formatDisclosureHolderName(firstRow)?.full : null).toBe('John Fox');

    // Verify PII in agency/position/name is strictly rejected.
    expect(
      classifyDisclosureFilerRow(
        {
          lastName: 'Adams',
          firstName: 'Sam',
          middleName: '',
          positionTitle: 'Board Member sam@example.com',
          agencyName: 'Vacaville Unified School District',
          entityName: 'Solano County',
        },
        'Solano',
      ),
    ).toBeNull();
  });

  it('executes multi-page Solano and Humboldt reader sessions with anonymousSession enabled', async () => {
    const initialHtml = `<!DOCTYPE html><html><body><form>
      <input type="hidden" name="__VIEWSTATE" value="VS0" />
      <input type="hidden" name="__VIEWSTATEGENERATOR" value="GEN0" />
      <input type="hidden" name="__EVENTVALIDATION" value="EV0" />
      <script>ASPx.createControl(ASPxClientListBox,'ctl00_ASPxDDL_Entity_DDD_L','',{'itemsInfo':[{'value':'0','text':'(all)'},{'value':'3','text':'School Districts'}]});</script>
      <script>ASPx.createControl(ASPxClientListBox,'ctl00_ASPxDDL_Agency_DDD_L','',{'itemsInfo':[{'value':'0','text':'(all)'},{'value':'32','text':'Vacaville Unified School District'}]});</script>
    </form></body></html>`;

    const page1Html = `<!DOCTYPE html><html><body><form>
      <input type="hidden" name="__VIEWSTATE" value="VS1" />
      <table>
        <tr id="ctl00_DefaultContent_gridFilers_DXDataRow0"><td>Dunn</td><td>Nancy</td><td></td><td>Board Member</td><td>Vacaville Unified School District</td><td>Solano County</td><td>View</td></tr>
        <tr id="ctl00_DefaultContent_gridFilers_DXDataRow1"><td>Garcia</td><td>Daniel</td><td></td><td>Board Member</td><td>Vacaville Unified School District</td><td>Solano County</td><td>View</td></tr>
      </table>
      <div>Page 1 of 2 (3 items)</div>
      <script>ASPx.createControl(ASPxClientGridView,'ctl00_DefaultContent_gridFilers','gridFilers',{'stateObject':{'callbackState':'CB1'}});</script>
    </form></body></html>`;

    const page2Callback =
      `0|/*DX*/({'result':{'stateObject':{'callbackState':'CB2'},'html':'<table>` +
      `<tr id="ctl00_DefaultContent_gridFilers_DXDataRow2"><td>Jansen</td><td>John</td><td></td>` +
      `<td>Board Member</td><td>Vacaville Unified School District</td><td>Solano County</td><td>View</td></tr>` +
      `</table><div>Page 2 of 2 (3 items)</div>'}})`;

    const seenReqs: {
      readonly method?: string | undefined;
      readonly anonymousSession?: boolean | undefined;
      readonly body?: string | undefined;
    }[] = [];
    const makeCtx = (responses: readonly string[]): RunContext => {
      let idx = 0;
      return {
        today: '2026-12-27',
        fetcher: {
          stream: async (
            req: {
              readonly url: string;
              readonly method?: string;
              readonly anonymousSession?: boolean;
              readonly body?: Buffer;
            },
            onBody: (iter: AsyncIterable<Uint8Array>) => Promise<'done' | 'abort'>,
          ) => {
            seenReqs.push({
              method: req.method,
              anonymousSession: req.anonymousSession,
              body: req.body?.toString('utf8'),
            });
            const payload = responses[idx] ?? '';
            idx += 1;
            const buf = Buffer.from(payload, 'utf8');
            await onBody(Readable.from([buf]) as AsyncIterable<Uint8Array>);
            return { kind: 'streamed', status: 200, finalUrl: req.url, aborted: false };
          },
        },
      } as unknown as RunContext;
    };

    const solRead = await readCaSolanoDisclosureBoards(
      makeCtx([initialHtml, page1Html, page2Callback]),
    );
    expect(solRead.kind).toBe('ok');
    if (solRead.kind === 'ok') {
      expect(solRead.rows.map((r) => r.holder?.full)).toEqual([
        'Nancy Dunn',
        'Daniel Garcia',
        'John Jansen',
      ]);
      expect(solRead.counts.documents).toBe(3);
    }
    expect(seenReqs.every((r) => r.anonymousSession === true)).toBe(true);
    expect(seenReqs[1]?.body).toContain('chbActivesOnly=C');
    expect(seenReqs[2]?.body).toContain('PAGERONCLICK3%7CPN1');

    const humRead = await readCaHumboldtDisclosureBoards(
      makeCtx([initialHtml, page1Html, page2Callback]),
    );
    expect(humRead.kind).toBe('ok');
    if (humRead.kind === 'ok') {
      expect(humRead.directory).toBe('ca-humboldt-disclosure-boards');
      expect(humRead.rows).toHaveLength(3);
    }
  });
});
