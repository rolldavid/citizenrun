import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  PA_CLERKS_OF_COURTS_URL,
  PA_PACOURTS_CLERKS,
  PA_PROTHONOTARIES_URL,
  PA_REGISTERS_OF_WILLS_URL,
  buildPaPacourtsClerkRows,
  paPacourtsClerkTitle,
  parsePaCourtsTableHtml,
  readPaPacourtsClerks,
} from './pa-pacourts-clerks.ts';

function mockContext(map: Readonly<Record<string, string>>): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: { getBytes: (k: string) => Promise.resolve(bytesByKey.get(k) ?? null) },
    fetcher: {
      fetch: (req: { url: string }) => {
        const body = map[req.url];
        if (body === undefined) return Promise.resolve({ kind: 'error', status: 404 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'text/html',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Pennsylvania Unified Judicial System court clerks adapter', () => {
  it('maps county-class titles to exact Pennsylvania template titles', () => {
    expect(paPacourtsClerkTitle('Chester County', 'Prothonotary')).toBe(
      'Chester County Prothonotary',
    );
    expect(paPacourtsClerkTitle('Armstrong County', 'Prothonotary and Clerk of Courts')).toBe(
      'Armstrong County Prothonotary and Clerk of Courts',
    );
    expect(paPacourtsClerkTitle('Philadelphia', 'Register of Wills')).toBe(
      'Philadelphia Register of Wills',
    );
    expect(
      paPacourtsClerkTitle(
        'Mercer County',
        "Clerk of Courts, Register of Wills and Clerk of Orphans' Court",
      ),
    ).toBe("Mercer County Clerk of Courts, Register of Wills and Clerk of Orphans' Court");
    expect(paPacourtsClerkTitle('Chester County', 'Director of Court Records')).toBeNull();
  });

  it('emits separate and renamed titles for all nine Pennsylvania local-law split counties', () => {
    const protoHtml = `
      <table><tbody>
        <tr><td headers="county">Adams County</td><td headers="name_address"><strong>Beverly Boyd</strong></td></tr>
        <tr><td headers="county">Carbon County</td><td headers="name_address"><strong>Kayla Semmel</strong></td></tr>
        <tr><td headers="county">Crawford County</td><td headers="name_address"><strong>Emmy Arnett</strong></td></tr>
        <tr><td headers="county">Greene County</td><td headers="name_address"><strong>Jennifer Maas</strong></td></tr>
        <tr><td headers="county">McKean County</td><td headers="name_address"><strong>Vicky Madine</strong></td></tr>
        <tr><td headers="county">Mercer County</td><td headers="name_address"><strong>Tanya Williams</strong></td></tr>
        <tr><td headers="county">Montour County</td><td headers="name_address"><strong>Susan M. Kauwell</strong></td></tr>
        <tr><td headers="county">Potter County</td><td headers="name_address"><strong>Ashley Gledhill</strong></td></tr>
        <tr><td headers="county">Somerset County</td><td headers="name_address"><strong>C. Jeannie Custer</strong></td></tr>
      </tbody></table>
    `;
    const clerkHtml = `
      <table><tbody>
        <tr><td headers="county">Adams County</td><td headers="name_address"><strong>Kelly A. Lawver</strong></td></tr>
        <tr><td headers="county">Carbon County</td><td headers="name_address"><strong>Tyra Boni</strong></td></tr>
        <tr><td headers="county">Crawford County</td><td headers="name_address"><strong>Patricia A. Wetherbee</strong></td></tr>
        <tr><td headers="county">Greene County</td><td headers="name_address"><strong>Crystal Walters</strong></td></tr>
        <tr><td headers="county">McKean County</td><td headers="name_address"><strong>Vicky Madine</strong></td></tr>
        <tr><td headers="county">Mercer County</td><td headers="name_address"><strong>Mary Jo DePreta</strong></td></tr>
        <tr><td headers="county">Montour County</td><td headers="name_address"><strong>Susan M. Kauwell</strong></td></tr>
        <tr><td headers="county">Potter County</td><td headers="name_address"><strong>Ashley Gledhill</strong></td></tr>
        <tr><td headers="county">Somerset County</td><td headers="name_address"><strong>Rose Svonavec</strong></td></tr>
      </tbody></table>
    `;
    const regHtml = `
      <table><tbody>
        <tr><td headers="county">Adams County</td><td headers="name_address"><strong>Karen Heflin</strong></td></tr>
        <tr><td headers="county">Carbon County</td><td headers="name_address"><strong>Jean Papay</strong></td></tr>
        <tr><td headers="county">Crawford County</td><td headers="name_address"><strong>Beth M. Forbes</strong></td></tr>
        <tr><td headers="county">Greene County</td><td headers="name_address"><strong>Tammy Brookover</strong></td></tr>
        <tr><td headers="county">McKean County</td><td headers="name_address"><strong>Wendy Yaros</strong></td></tr>
        <tr><td headers="county">Mercer County</td><td headers="name_address"><strong>Mary Jo DePreta</strong></td></tr>
        <tr><td headers="county">Montour County</td><td headers="name_address"><strong>Michelle Hunsinger</strong></td></tr>
        <tr><td headers="county">Potter County</td><td headers="name_address"><strong>Nicole Larsen</strong></td></tr>
        <tr><td headers="county">Somerset County</td><td headers="name_address"><strong>Sharon Ackerman</strong></td></tr>
      </tbody></table>
    `;

    const p = parsePaCourtsTableHtml(protoHtml, PA_PROTHONOTARIES_URL);
    const c = parsePaCourtsTableHtml(clerkHtml, PA_CLERKS_OF_COURTS_URL);
    const r = parsePaCourtsTableHtml(regHtml, PA_REGISTERS_OF_WILLS_URL);
    const built = buildPaPacourtsClerkRows(
      {
        prothonotaries: p?.entries ?? [],
        clerksOfCourts: c?.entries ?? [],
        registersOfWills: r?.entries ?? [],
      },
      '2026-12-27',
      null,
    );
    expect(built).not.toBeNull();
    expect(built?.rows.map((row) => [row.unit.name, row.officeTitle, row.holder?.full])).toEqual([
      ['Adams County', 'Clerk of Courts', 'Kelly A. Lawver'],
      ['Adams County', 'Prothonotary', 'Beverly Boyd'],
      ['Adams County', "Register of Wills and Clerk of Orphans' Court", 'Karen Heflin'],
      ['Carbon County', 'Clerk of Courts', 'Tyra Boni'],
      ['Carbon County', 'Prothonotary', 'Kayla Semmel'],
      ['Carbon County', "Register of Wills and Clerk of Orphans' Court", 'Jean Papay'],
      ['Crawford County', 'Clerk of Courts', 'Patricia A. Wetherbee'],
      ['Crawford County', 'Prothonotary', 'Emmy Arnett'],
      [
        'Crawford County',
        "Register of Wills, Recorder of Deeds and Clerk of Orphans' Court",
        'Beth M. Forbes',
      ],
      ['Greene County', 'Clerk of Courts', 'Crystal Walters'],
      ['Greene County', 'Prothonotary', 'Jennifer Maas'],
      [
        'Greene County',
        "Register of Wills, Recorder of Deeds and Clerk of Orphans' Court",
        'Tammy Brookover',
      ],
      ['McKean County', 'Prothonotary and Clerk of Courts', 'Vicky Madine'],
      ['McKean County', "Register of Wills and Clerk of Orphans' Court", 'Wendy Yaros'],
      [
        'Mercer County',
        "Clerk of Courts, Register of Wills and Clerk of Orphans' Court",
        'Mary Jo DePreta',
      ],
      ['Mercer County', 'Prothonotary', 'Tanya Williams'],
      ['Montour County', 'Prothonotary and Clerk of Courts', 'Susan M. Kauwell'],
      [
        'Montour County',
        "Register of Wills, Recorder of Deeds and Clerk of Orphans' Court",
        'Michelle Hunsinger',
      ],
      ['Potter County', 'Prothonotary and Clerk of Courts', 'Ashley Gledhill'],
      [
        'Potter County',
        "Register of Wills, Recorder of Deeds and Clerk of Orphans' Court",
        'Nicole Larsen',
      ],
      ['Somerset County', 'Clerk of Courts', 'Rose Svonavec'],
      ['Somerset County', 'Prothonotary', 'C. Jeannie Custer'],
      ['Somerset County', "Register of Wills and Clerk of Orphans' Court", 'Sharon Ackerman'],
    ]);
  });

  it('parses all three tables, applies statutory county-class titles, and drops contact fields', () => {
    const protoHtml = `
      <table><tbody>
        <tr><td headers="county">Chester County</td><td headers="name_address"><strong>Jordan Mercer</strong><br/>100 Main St, West Chester, PA 19380</td><td headers="contact">610-555-0100</td></tr>
        <tr><td headers="county">Armstrong County</td><td headers="name_address"><strong>Taylor A. Brooks</strong><br/>500 Market St</td></tr>
        <tr><td headers="county">Cameron County</td><td headers="name_address"><strong>Casey Quinn</strong><br/>20 E 5th St</td></tr>
        <tr><td headers="county">Allegheny County</td><td headers="name_address"><strong>Alex Morgan</strong><br/>436 Grant St</td></tr>
      </tbody></table>
    `;
    const clerkHtml = `
      <table><tbody>
        <tr><td headers="county">Chester County</td><td headers="name_address"><strong>Riley Parker</strong><br/>100 Main St</td></tr>
        <tr><td headers="county">Armstrong County</td><td headers="name_address"><strong>Taylor Brooks</strong><br/>500 Market St</td></tr>
        <tr><td headers="county">Cameron County</td><td headers="name_address"><strong>Casey Quinn</strong><br/>20 E 5th St</td></tr>
      </tbody></table>
    `;
    const regHtml = `
      <table><tbody>
        <tr><td headers="county">Chester County</td><td headers="name_address"><strong>Morgan Avery</strong><br/>100 Main St</td></tr>
        <tr><td headers="county">Armstrong County</td><td headers="name_address"><strong>Devon Lane</strong><br/>500 Market St</td></tr>
        <tr><td headers="county">Philadelphia County</td><td headers="name_address"><strong>Jamie Carter</strong><br/>City Hall</td></tr>
      </tbody></table>
    `;

    const p = parsePaCourtsTableHtml(protoHtml, PA_PROTHONOTARIES_URL);
    const c = parsePaCourtsTableHtml(clerkHtml, PA_CLERKS_OF_COURTS_URL);
    const r = parsePaCourtsTableHtml(regHtml, PA_REGISTERS_OF_WILLS_URL);
    expect(p && c && r).toBeTruthy();

    const built = buildPaPacourtsClerkRows(
      {
        prothonotaries: p?.entries ?? [],
        clerksOfCourts: c?.entries ?? [],
        registersOfWills: r?.entries ?? [],
      },
      '2026-12-23',
      null,
    );
    expect(built).not.toBeNull();
    expect(built?.droppedContact).toBe(0);
    expect(built?.rows.map((row) => [row.unit.name, row.officeTitle, row.holder?.full])).toEqual([
      ['Armstrong County', 'Prothonotary and Clerk of Courts', 'Taylor A. Brooks'],
      [
        'Armstrong County',
        "Register of Wills, Recorder of Deeds and Clerk of Orphans' Court",
        'Devon Lane',
      ],
      [
        'Cameron County',
        "Prothonotary, Clerk of Courts, Clerk of Orphans' Court, Register of Wills and Recorder of Deeds",
        'Casey Quinn',
      ],
      ['Chester County', 'Clerk of Courts', 'Riley Parker'],
      ['Chester County', 'Prothonotary', 'Jordan Mercer'],
      ['Chester County', "Register of Wills and Clerk of Orphans' Court", 'Morgan Avery'],
      ['Philadelphia', 'Register of Wills', 'Jamie Carter'],
    ]);
    for (const row of built?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
      expect(row.quote).not.toContain('Main St');
    }
  });

  it('fails closed when fewer than minimum expected rows are returned', async () => {
    const tiny = `<table><tbody><tr><td headers="county">Chester County</td><td headers="name_address"><strong>Jordan Mercer</strong></td></tr></tbody></table>`;
    const res = await readPaPacourtsClerks(
      mockContext({
        [PA_PROTHONOTARIES_URL]: tiny,
        [PA_CLERKS_OF_COURTS_URL]: tiny,
        [PA_REGISTERS_OF_WILLS_URL]: tiny,
      }),
    );
    expect(res).toEqual({
      kind: 'format',
      directory: PA_PACOURTS_CLERKS.key,
      url: PA_PROTHONOTARIES_URL,
    });
  });

  it('includes Lackawanna County Clerk of Judicial Records and Register of Wills', () => {
    const built = buildPaPacourtsClerkRows(
      {
        prothonotaries: [
          {
            county: 'Lackawanna County',
            name: 'Pat Sample',
            sourceUrl: PA_PROTHONOTARIES_URL,
          },
        ],
        clerksOfCourts: [
          {
            county: 'Lackawanna County',
            name: 'Pat Sample',
            sourceUrl: PA_CLERKS_OF_COURTS_URL,
          },
        ],
        registersOfWills: [
          {
            county: 'Lackawanna County',
            name: 'Robin Example',
            sourceUrl: PA_REGISTERS_OF_WILLS_URL,
          },
        ],
      },
      '2026-12-29',
      null,
    );
    expect(built).not.toBeNull();
    expect(built?.rows.map((row) => [row.unit.name, row.officeTitle, row.holder?.full])).toEqual([
      ['Lackawanna County', 'Clerk of Judicial Records', 'Pat Sample'],
      ['Lackawanna County', "Register of Wills and Clerk of Orphans' Court", 'Robin Example'],
    ]);
  });
});
