import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { cleanRows, rowCarriesContact } from './types.ts';
import {
  VERIFIED_COUNTY_PAGE_TARGETS,
  isBlockedCountyOfficerName,
  parseVerifiedCountyPageHtml,
  readVerifiedCountyPage,
} from './county-office-pages.ts';

function targetById(id: string) {
  const found = VERIFIED_COUNTY_PAGE_TARGETS.find((t) => t.id === id);
  if (!found) throw new Error(`missing target ${id}`);
  return found;
}

describe('Verified official county officeholder page reader', () => {
  it('parses staff directories only when both title and department match, rejecting mounted patrol and advisory treasurers', () => {
    const target = targetById('il-jackson-treasurer');
    const html = `<!doctype html>
      <html><body>
        <h1>Jackson County Government Directory</h1>
        <table>
          <thead><tr><th>Department</th><th>Title</th><th>Name</th><th>Phone</th></tr></thead>
          <tbody>
            <tr><td>County Treasurer's Office</td><td>County Treasurer</td><td>Michelle Tweedy</td><td>(618) 555-0101</td></tr>
            <tr><td>Mounted Patrol</td><td>Treasurer</td><td>Pat Patrol</td><td>(618) 555-0102</td></tr>
            <tr><td>Advisory Board</td><td>Treasurer</td><td>Chris Advisor</td><td>(618) 555-0103</td></tr>
            <tr><td>County Treasurer's Office</td><td>Deputy Treasurer</td><td>Sam Deputy</td><td>(618) 555-0104</td></tr>
          </tbody>
        </table>
      </body></html>`;

    const parsed = parseVerifiedCountyPageHtml(html, target, {
      sourceUrl: target.url,
      readOn: '2026-12-25',
    });

    expect(parsed.countyVerified).toBe(true);
    expect(parsed.skippedStaff).toBe(3);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]).toMatchObject({
      unit: { state: 'IL', name: 'Jackson County', kind: 'county' },
      officeTitle: 'Jackson County Treasurer',
      holder: { full: 'Michelle Tweedy' },
    });
    expect(JSON.stringify(parsed.rows)).not.toContain('555-0101');
    expect(cleanRows(parsed.rows).droppedContact).toBe(0);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('parses board tables with party, district, and term end, skips Vacant seats, and preserves Acting qualifier', () => {
    const boardTarget = targetById('il-mcdonough-board');
    const boardHtml = `<!doctype html>
      <html><body>
        <h1>McDonough County Board Members</h1>
        <table>
          <thead><tr><th>District</th><th>Member</th><th>Party</th><th>Term Ends</th></tr></thead>
          <tbody>
            <tr><td>1</td><td>Scott Schwerer</td><td>R</td><td>2028</td></tr>
            <tr><td>2</td><td>Elena Morales</td><td>D</td><td>2026</td></tr>
            <tr><td>3</td><td>Vacant</td><td></td><td>2028</td></tr>
          </tbody>
        </table>
      </body></html>`;

    const boardParsed = parseVerifiedCountyPageHtml(boardHtml, boardTarget, {
      sourceUrl: boardTarget.url,
      readOn: '2026-12-25',
    });
    expect(boardParsed.vacant).toBe(1);
    expect(
      boardParsed.rows.map((r) => [r.officeTitle, r.seat, r.holder?.full, r.party, r.termEnd]),
    ).toEqual([
      ['McDonough County Board', 'District 1', 'Scott Schwerer', 'Republican', '2028'],
      ['McDonough County Board', 'District 2', 'Elena Morales', 'Democratic', '2026'],
    ]);

    const coronerTarget = targetById('pa-susquehanna-coroner');
    const actingHtml = `<!doctype html>
      <html><body>
        <h1>Susquehanna County Coroner</h1>
        <div class="official-card">
          <h3>Acting Coroner</h3>
          <h2>Anthony Conarton</h2>
        </div>
      </body></html>`;
    const actingParsed = parseVerifiedCountyPageHtml(actingHtml, coronerTarget, {
      sourceUrl: coronerTarget.url,
      readOn: '2026-12-25',
    });
    expect(actingParsed.rows).toHaveLength(1);
    expect(actingParsed.rows[0]).toMatchObject({
      officeTitle: 'Susquehanna County Coroner',
      holder: { full: 'Anthony Conarton' },
      role: 'Acting Coroner',
      selection: 'appointed',
    });
  });

  it('accepts 5-seat Kansas county commissions without capping at 3, rejects invalid sizes, and refuses wrong-county pages', () => {
    const ksTarget = targetById('ks-douglas-commission');
    const fiveSeatHtml = `<!doctype html>
      <html><body>
        <h1>Douglas County Board of County Commissioners</h1>
        <div class="official-card"><h3>Commissioner, District 1</h3><h2>Patrick Kelly</h2><span class="seat">District 1</span></div>
        <div class="official-card"><h3>Commissioner, District 2</h3><h2>Shannon Reid</h2><span class="seat">District 2</span></div>
        <div class="official-card"><h3>Commissioner, District 3</h3><h2>Karen Willey</h2><span class="seat">District 3</span></div>
        <div class="official-card"><h3>Commissioner, District 4</h3><h2>Gene Dorsey</h2><span class="seat">District 4</span></div>
        <div class="official-card"><h3>Commissioner, District 5</h3><h2>Erica Anderson</h2><span class="seat">District 5</span></div>
      </body></html>`;

    const fiveParsed = parseVerifiedCountyPageHtml(fiveSeatHtml, ksTarget, {
      sourceUrl: ksTarget.url,
      readOn: '2026-12-25',
    });
    expect(fiveParsed.alarm).toBeNull();
    expect(fiveParsed.rows).toHaveLength(5);

    // Unexpected 4-seat Kansas commission is rejected rather than partially published
    const fourSeatHtml = fiveSeatHtml.replace(
      '<div class="official-card"><h3>Commissioner, District 5</h3><h2>Erica Anderson</h2><span class="seat">District 5</span></div>',
      '',
    );
    const fourParsed = parseVerifiedCountyPageHtml(fourSeatHtml, ksTarget, {
      sourceUrl: ksTarget.url,
      readOn: '2026-12-25',
    });
    expect(fourParsed.rows).toEqual([]);
    expect(fourParsed.alarm).toBe('ks_commission_unexpected_size:4');

    // Swapped county domain (e.g. Jefferson County page served for Douglas County target) must fail
    const wrongCountyHtml = fiveSeatHtml.replaceAll('Douglas County', 'Jefferson County');
    const wrongCounty = parseVerifiedCountyPageHtml(wrongCountyHtml, ksTarget, {
      sourceUrl: ksTarget.url,
      readOn: '2026-12-25',
    });
    expect(wrongCounty.countyVerified).toBe(false);
    expect(wrongCounty.rows).toEqual([]);
    expect(wrongCounty.alarm).toContain('county_name_mismatch');
  });

  it('tracks ETag/Last-Modified/SHA-256 changes and retains last-good rows when a county page fails', async () => {
    const target = targetById('pa-montgomery-sheriff');
    const html = `<!doctype html>
      <html><body>
        <h1>Montgomery County Sheriff's Office</h1>
        <p>Sheriff: Sean Kilkenny</p>
        <p>Phone: (610) 555-0199</p>
      </body></html>`;

    const bucket = createMemoryBucket();
    const okCtx = fixtureContext({
      bucket,
      now: new Date('2026-12-25T12:00:00Z'),
      fetcher: fakeFetcher(bucket, {
        [target.url]: {
          body: html,
          contentType: 'text/html; charset=utf-8',
        },
      }),
    });

    const first = await readVerifiedCountyPage(okCtx, target);
    expect(first.read.kind).toBe('ok');
    expect(first.changed).toBe(true);
    expect(first.contentHash).toMatch(/^[a-f0-9]{64}$/u);
    if (first.read.kind !== 'ok') throw new Error('expected ok');
    expect(first.read.rows[0]).toMatchObject({
      unit: { state: 'PA', name: 'Montgomery County' },
      officeTitle: 'Montgomery County Sheriff',
      holder: { full: 'Sean Kilkenny' },
    });

    const failedCtx = fixtureContext({
      bucket,
      now: new Date('2026-12-26T12:00:00Z'),
      fetcher: fakeFetcher(bucket, {
        [target.url]: { kind: 'challenge', status: 403 },
      }),
    });
    const retained = await readVerifiedCountyPage(failedCtx, target, {
      previousRows: first.read.rows,
    });
    expect(retained.retainedPrevious).toBe(true);
    expect(retained.alarm).toContain('retained_last_good');
    expect(retained.read.kind === 'ok' && retained.read.rows).toHaveLength(1);
  });

  it('never parses alphabetical navigation menu items or judge labels as county officers', () => {
    // Susquehanna County Coroner menu: `County Coroner` followed by `Juvenile Probation`
    const coronerTarget = targetById('pa-susquehanna-coroner');
    const coronerMenuHtml = `<!doctype html>
      <html><body>
        <nav><ul>
          <li>County Coroner</li>
          <li>Juvenile Probation</li>
          <li>FAQ</li>
        </ul></nav>
        <main>
          <h2>County Coroner</h2>
          <p>Investigative duties of the Susquehanna County Coroner.</p>
        </main>
      </body></html>`;
    const coronerParsed = parseVerifiedCountyPageHtml(coronerMenuHtml, coronerTarget, {
      sourceUrl: coronerTarget.url,
      readOn: '2026-12-27',
    });
    expect(coronerParsed.rows).toEqual([]);

    // St. Clair County Treasurer menu: `Treasurer` followed by `Veterans Assistance`
    const stClairTarget = targetById('il-stclair-treasurer');
    const stClairMenuHtml = `<!doctype html>
      <html><body>
        <nav><ul>
          <li>Treasurer</li>
          <li>Veterans Assistance</li>
        </ul></nav>
        <main><h1>St. Clair County Treasurer</h1></main>
      </body></html>`;
    const stClairParsed = parseVerifiedCountyPageHtml(stClairMenuHtml, stClairTarget, {
      sourceUrl: stClairTarget.url,
      readOn: '2026-12-27',
    });
    expect(stClairParsed.rows).toEqual([]);

    // Winnebago County Treasurer menu: `Treasurer` followed by `Veterans Memorial Hall` and `Contact Us`
    const winnebagoTarget = targetById('il-winnebago-treasurer');
    const winnebagoMenuHtml = `<!doctype html>
      <html><body>
        <nav><ul><li>Treasurer</li><li>Veterans Memorial Hall</li></ul></nav>
        <main><h1>Winnebago County Treasurer</h1><p>Treasurer</p><h4>Contact Us</h4></main>
      </body></html>`;
    const winnebagoParsed = parseVerifiedCountyPageHtml(winnebagoMenuHtml, winnebagoTarget, {
      sourceUrl: winnebagoTarget.url,
      readOn: '2026-12-27',
    });
    expect(winnebagoParsed.rows).toEqual([]);

    // Schenectady County Clerk menu: `County Clerk` followed by `Designated Newspapers`
    const schenectadyTarget = targetById('ny-schenectady-clerk');
    const schenectadyMenuHtml = `<!doctype html>
      <html><body>
        <main>
          <h1>Schenectady County Clerk</h1>
          <h3>County Clerk</h3>
          <ul><li>Designated Newspapers</li></ul>
        </main>
      </body></html>`;
    const schenectadyParsed = parseVerifiedCountyPageHtml(schenectadyMenuHtml, schenectadyTarget, {
      sourceUrl: schenectadyTarget.url,
      readOn: '2026-12-27',
    });
    expect(schenectadyParsed.rows).toEqual([]);

    // Madison County Treasurer: ignores nav `Veterans' Assistance`, reads same-line `Michael Babcock, Treasurer`
    const madisonTarget = targetById('il-madison-treasurer');
    const madisonHtml = `<!doctype html>
      <html><body>
        <nav><ul><li>Treasurer</li><li>Veterans' Assistance</li></ul></nav>
        <main>
          <h1>Madison County Treasurer</h1>
          <h2>Michael Babcock, Treasurer</h2>
        </main>
      </body></html>`;
    const madisonParsed = parseVerifiedCountyPageHtml(madisonHtml, madisonTarget, {
      sourceUrl: madisonTarget.url,
      readOn: '2026-12-27',
    });
    expect(madisonParsed.rows.map((r) => r.holder?.full)).toEqual(['Michael Babcock']);

    // Mercer County Commissioners: reads same-line `Commissioner <Name>` headings without `About Commissioner ...`
    const mercerTarget = targetById('pa-mercer-commission');
    const mercerHtml = `<!doctype html>
      <html><body>
        <main>
          <h1>Mercer County Board of Commissioners</h1>
          <h4>Commissioner Ann Coleman</h4>
          <h4>About Commissioner Coleman</h4>
          <h4>Commissioner Bill Finley</h4>
          <h4>Commissioner Timothy McGonigle</h4>
        </main>
      </body></html>`;
    const mercerParsed = parseVerifiedCountyPageHtml(mercerHtml, mercerTarget, {
      sourceUrl: mercerTarget.url,
      readOn: '2026-12-27',
    });
    expect(mercerParsed.rows.map((r) => r.holder?.full)).toEqual([
      'Ann Coleman',
      'Bill Finley',
      'Timothy McGonigle',
    ]);

    // Menu words and `judge` are blocked, while real names pass.
    for (const bad of [
      'Veterans Assistance',
      "Veterans' Assistance",
      'Juvenile Probation',
      'Designated Newspapers',
      'Contact Us',
      'Veterans Memorial Hall',
      'Judge Robert Smith',
      'District Judge Jane Doe',
      'E-mail Gene',
    ]) {
      expect(isBlockedCountyOfficerName(bad)).toBe(true);
    }
    for (const good of [
      'Bryan Quick',
      'Bill Riphahn',
      "David O'Dell",
      'Anthony "Spike" Mersman',
      'Bob Rein, Jr.',
    ]) {
      expect(isBlockedCountyOfficerName(good)).toBe(false);
    }
  });

  it('reads Kansas boards whose name stands before, beside, or after the district and reads tables on office pages', () => {
    // 1. Same line with name before district (Douglas County layout)
    const douglasTarget = targetById('ks-douglas-commission');
    const douglasHtml = `<!doctype html>
      <html><body>
        <h1>Douglas County Commission</h1>
        <p>Patrick Kelly - 1st District</p>
        <p>Shannon Reid - 2nd District (Chair)</p>
        <p>Karen Willey - 3rd District (Vice Chair)</p>
        <p>Gene Dorsey - 4th District</p>
        <p>Erica Anderson - 5th District</p>
      </body></html>`;
    const douglasParsed = parseVerifiedCountyPageHtml(douglasHtml, douglasTarget, {
      sourceUrl: douglasTarget.url,
      readOn: '2026-12-27',
    });
    expect(douglasParsed.alarm).toBeNull();
    expect(douglasParsed.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['District 1', 'Patrick Kelly'],
      ['District 2', 'Shannon Reid'],
      ['District 3', 'Karen Willey'],
      ['District 4', 'Gene Dorsey'],
      ['District 5', 'Erica Anderson'],
    ]);

    // 2. Name on the line BEFORE the district inside `<br>`-separated table cells (Leavenworth layout)
    const leavenworthTarget = targetById('ks-leavenworth-commission');
    const leavenworthHtml = `<!doctype html>
      <html><body>
        <h1>Leavenworth County Commissioners</h1>
        <table><tbody>
          <tr>
            <td><span>Jeff Culbertson</span><br>1st District<br></td>
            <td><span>Vanessa Reid</span><br>2nd District<br></td>
          </tr>
          <tr>
            <td><span>Willie Dove</span><br>3rd District<br></td>
            <td><span>Mike Smith</span><br>4th District, Chairman<br></td>
          </tr>
          <tr>
            <td><span>Mike Stieben</span><br>5th District<br></td>
            <td>&nbsp;</td>
          </tr>
        </tbody></table>
      </body></html>`;
    const leavenworthParsed = parseVerifiedCountyPageHtml(leavenworthHtml, leavenworthTarget, {
      sourceUrl: leavenworthTarget.url,
      readOn: '2026-12-27',
    });
    expect(leavenworthParsed.alarm).toBeNull();
    expect(leavenworthParsed.rows.map((r) => [r.seat, r.holder?.full, r.role])).toEqual([
      ['District 1', 'Jeff Culbertson', null],
      ['District 2', 'Vanessa Reid', null],
      ['District 3', 'Willie Dove', null],
      ['District 4', 'Mike Smith', 'Chairman'],
      ['District 5', 'Mike Stieben', null],
    ]);

    // 3. Name BEFORE district beats line AFTER in alternating Name / District blocks (Ellsworth layout)
    const rileyTarget = targetById('ks-riley-commission');
    const alternatingHtml = `<!doctype html>
      <html><body>
        <h1>Riley County Commissioners</h1>
        <p>Dennis Rolfs</p>
        <p>Commissioner, District 1</p>
        <p>Gregory Bender</p>
        <p>Commission Chairman, District 2</p>
        <p>Shawn Thomas</p>
        <p>Commissioner, District 3</p>
      </body></html>`;
    const alternatingParsed = parseVerifiedCountyPageHtml(alternatingHtml, rileyTarget, {
      sourceUrl: rileyTarget.url,
      readOn: '2026-12-27',
    });
    expect(alternatingParsed.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['District 1', 'Dennis Rolfs'],
      ['District 2', 'Gregory Bender'],
      ['District 3', 'Shawn Thomas'],
    ]);

    // 4. Name on the line AFTER the district with party and role (Riley layout)
    const rileyHtml = `<!doctype html>
      <html><body>
        <h1>Riley County Board of County Commissioners</h1>
        <h3>District 1</h3><p>John Ford (R), Vice-Chair</p>
        <h3>District 2</h3><p>Greg McKinley (R), Member</p>
        <h3>District 3</h3><p>Kathryn Focke (D), Chairwoman</p>
      </body></html>`;
    const rileyParsed = parseVerifiedCountyPageHtml(rileyHtml, rileyTarget, {
      sourceUrl: rileyTarget.url,
      readOn: '2026-12-27',
    });
    expect(rileyParsed.rows.map((r) => [r.seat, r.holder?.full, r.party])).toEqual([
      ['District 1', 'John Ford', 'Republican'],
      ['District 2', 'Greg McKinley', 'Republican'],
      ['District 3', 'Kathryn Focke', 'Democratic'],
    ]);

    // 5. HTML `<table>` on an `office_page` with ordinal districts and `(appointed)` (Marion layout)
    const marionTarget = targetById('ks-marion-commission');
    const marionHtml = `<!doctype html>
      <html><body>
        <h1>Marion County Board of County Commissioners</h1>
        <table>
          <tr><th>Name</th><th>Position</th><th>District</th><th>Phone Number</th></tr>
          <tr><td>Kent Becker</td><td>Commissioner</td><td>1st</td><td>(620) 555-0101</td></tr>
          <tr><td>Mike Beneke</td><td>Commissioner</td><td>2nd</td><td>(620) 555-0102</td></tr>
          <tr><td>Clarke Dirks</td><td>Commissioner</td><td>3rd</td><td>(620) 555-0103</td></tr>
          <tr><td>Daniel Holub</td><td>Commissioner (appointed)</td><td>4th</td><td>(620) 555-0104</td></tr>
          <tr><td>Jonah Gehring</td><td>Commissioner</td><td>5th</td><td>(620) 555-0105</td></tr>
        </table>
      </body></html>`;
    const marionParsed = parseVerifiedCountyPageHtml(marionHtml, marionTarget, {
      sourceUrl: marionTarget.url,
      readOn: '2026-12-27',
    });
    expect(marionParsed.alarm).toBeNull();
    expect(marionParsed.rows.map((r) => [r.seat, r.holder?.full, r.selection])).toEqual([
      ['District 1', 'Kent Becker', 'elected'],
      ['District 2', 'Mike Beneke', 'elected'],
      ['District 3', 'Clarke Dirks', 'elected'],
      ['District 4', 'Daniel Holub', 'appointed'],
      ['District 5', 'Jonah Gehring', 'elected'],
    ]);
    expect(marionParsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);

    // 6. Horizontal district table on an `office_page` (Sumner layout)
    const sumnerStyleHtml = `<!doctype html>
      <html><body>
        <h1>Riley County Commissioners</h1>
        <table><tbody>
          <tr><td><strong>District 1</strong></td><td><strong>District 2</strong></td><td><strong>District 3</strong></td></tr>
          <tr><td>Steve Warner</td><td>Jim Newell</td><td>John Cooney</td></tr>
        </tbody></table>
      </body></html>`;
    const sumnerParsed = parseVerifiedCountyPageHtml(sumnerStyleHtml, rileyTarget, {
      sourceUrl: rileyTarget.url,
      readOn: '2026-12-27',
    });
    expect(sumnerParsed.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['District 1', 'Steve Warner'],
      ['District 2', 'Jim Newell'],
      ['District 3', 'John Cooney'],
    ]);

    // 7. CivicPlus `/m/directory` `.list-group-item` cards with dual title + department matching (Miami layout)
    const miamiTarget = targetById('ks-miami-commission');
    const miamiHtml = `<!doctype html>
      <html><body>
        <h1>Miami County Directory</h1>
        <ul class="list-group">
          <li class="list-group-item">
            <div><a class="fw-bold" href="/m/directory/employee?eid=1">Jene Vickrey</a><div class="d-sm-block d-none">Commissioner, District 1</div></div>
            <ul class="departments"><li><a href="/m/directory/department?did=30">Board of County Commissioners</a></li></ul>
          </li>
          <li class="list-group-item">
            <div><a class="fw-bold" href="/m/directory/employee?eid=2">Paul Scruggs</a><div class="d-sm-block d-none">Commissioner, District 2</div></div>
            <ul class="departments"><li><a href="/m/directory/department?did=30">Board of County Commissioners</a></li></ul>
          </li>
          <li class="list-group-item">
            <div><a class="fw-bold" href="/m/directory/employee?eid=3">George Pretz</a><div class="d-sm-block d-none">Commissioner, District 3</div></div>
            <ul class="departments"><li><a href="/m/directory/department?did=30">Board of County Commissioners</a></li></ul>
          </li>
          <li class="list-group-item">
            <div><a class="fw-bold" href="/m/directory/employee?eid=4">Tyler Vaughan</a><div class="d-sm-block d-none">Commissioner, District 4</div></div>
            <ul class="departments"><li><a href="/m/directory/department?did=30">Board of County Commissioners</a></li></ul>
          </li>
          <li class="list-group-item">
            <div><a class="fw-bold" href="/m/directory/employee?eid=5">Keith Diediker</a><div class="d-sm-block d-none">Commissioner, District 5</div></div>
            <ul class="departments"><li><a href="/m/directory/department?did=30">Board of County Commissioners</a></li></ul>
          </li>
          <li class="list-group-item">
            <div><a class="fw-bold" href="/m/directory/employee?eid=99">Pat Wrongdept</a><div class="d-sm-block d-none">Commissioner, District 1</div></div>
            <ul class="departments"><li><a href="/m/directory/department?did=99">Planning Advisory Board</a></li></ul>
          </li>
        </ul>
      </body></html>`;
    const miamiParsed = parseVerifiedCountyPageHtml(miamiHtml, miamiTarget, {
      sourceUrl: miamiTarget.url,
      readOn: '2026-12-27',
    });
    expect(miamiParsed.alarm).toBeNull();
    expect(miamiParsed.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['District 1', 'Jene Vickrey'],
      ['District 2', 'Paul Scruggs'],
      ['District 3', 'George Pretz'],
      ['District 4', 'Tyler Vaughan'],
      ['District 5', 'Keith Diediker'],
    ]);

    // 8. Rejects boards when a district resolves to a `Judge` label or fire-district line (incomplete board)
    const judgeHtml = `<!doctype html>
      <html><body>
        <h1>Riley County Commissioners</h1>
        <p>Judge Robert Smith</p><p>1st District</p>
        <p>Greg McKinley</p><p>2nd District</p>
        <p>Kathryn Focke</p><p>3rd District</p>
      </body></html>`;
    const judgeParsed = parseVerifiedCountyPageHtml(judgeHtml, rileyTarget, {
      sourceUrl: rileyTarget.url,
      readOn: '2026-12-27',
    });
    expect(judgeParsed.rows).toEqual([]);
  });
});
