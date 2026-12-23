import { describe, expect, it } from 'vitest';
import { harness } from '../../crawlers/discover.fixtures.ts';
import {
  CO_DENVER_COURTS,
  CO_DENVER_COURTS_URL,
  coDenverJudge,
  parseDenverCourtJudges,
  readDenverCourtJudges,
} from './co-denver-courts.ts';

const DAY = '2026-12-22';

const SAMPLE_HTML = `<!doctype html>
<html>
  <body>
    <main>
      <div class="entry-content">
        <h1>Judicial Officers</h1>
        <h3>Honorable Avery Fixture &#8211; Presiding Judge</h3>
        <p>Presiding Judge biography text.</p>
        <h3>Honorable Morgan Sample &#8211; Magistrate</h3>
        <p>Appointed magistrate biography text.</p>
        <h3>Honorable Jordan Placeholder &#8211; Judge</h3>
        <p>Judge biography text.</p>
        <h3>Honorable Reneé Test-Name &#8211; Judge</h3>
        <p>Another judge biography text.</p>
      </div>
    </main>
  </body>
</html>`;

describe('co-denver-courts', () => {
  it('parses sitting judges and presiding judge while excluding magistrates', () => {
    const rows = parseDenverCourtJudges(SAMPLE_HTML, DAY);
    expect(rows).not.toBeNull();
    expect(rows).toHaveLength(3);

    expect(rows?.[0]).toMatchObject({
      directory: CO_DENVER_COURTS.key,
      unit: { state: 'CO', name: 'Denver', kind: 'county', county: null },
      officeTitle: 'County Court Judge',
      bodyName: 'County Court',
      holder: { full: 'Avery Fixture', first: 'Avery', last: 'Fixture' },
      role: 'Presiding Judge',
      sourceUrl: CO_DENVER_COURTS_URL,
      quote: 'Denver County Court Judicial Officers … Avery Fixture … Presiding Judge',
      readOn: DAY,
    });
    expect(rows?.[1]).toMatchObject({
      holder: { full: 'Jordan Placeholder', first: 'Jordan', last: 'Placeholder' },
      role: null,
      quote: 'Denver County Court Judicial Officers … Jordan Placeholder … Judge',
    });
    expect(rows?.[2]?.holder?.full).toBe('Reneé Test-Name');
  });

  it('rejects magistrates, non-incumbents, turnover day, and duplicate names', () => {
    expect(coDenverJudge('Morgan Sample', 'Magistrate', DAY)).toBeNull();
    expect(coDenverJudge('Vacant Seat', 'Judge', DAY)).toBeNull();
    expect(coDenverJudge('Avery Fixture', 'Judge', '2027-01-12')).toBeNull();

    const duplicateHtml = `<main><h1>Judicial Officers</h1>
      <h3>Honorable Avery Fixture – Presiding Judge</h3>
      <h3>Honorable Avery Fixture – Judge</h3>
    </main>`;
    expect(parseDenverCourtJudges(duplicateHtml, DAY)).toBeNull();
    expect(parseDenverCourtJudges('<main><h1>Other Page</h1></main>', DAY)).toBeNull();
  });

  it('fetches and parses the judicial officers page through the fetcher', async () => {
    const h = harness(
      {
        [CO_DENVER_COURTS_URL]: { body: SAMPLE_HTML, contentType: 'text/html; charset=utf-8' },
      },
      new Date(`${DAY}T12:00:00.000Z`),
    );
    const read = await readDenverCourtJudges(h.ctx);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(CO_DENVER_COURTS.key);
    expect(read.rows).toHaveLength(3);
    expect(read.counts.documents).toBe(1);
    expect(read.counts.droppedContact).toBe(0);
  });

  it('defers reads on the retention turnover day', async () => {
    const h = harness({}, new Date('2027-01-12T12:00:00.000Z'));
    const read = await readDenverCourtJudges(h.ctx);
    expect(read).toEqual({ kind: 'deferred', directory: CO_DENVER_COURTS.key });
  });
});
