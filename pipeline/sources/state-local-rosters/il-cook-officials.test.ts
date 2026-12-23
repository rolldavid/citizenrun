import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  IL_COOK_OFFICIALS,
  IL_COOK_OFFICIALS_URL,
  ilCookOfficialTitle,
  parseIlCookOfficialsHtml,
  readIlCookOfficials,
} from './il-cook-officials.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const match = responses[req.url];
        if (match === undefined) return Promise.resolve({ kind: 'error', status: 404 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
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

function card(name: string, agency: string, title: string): string {
  return `
    <div class="profile-item">
      <div class="profile-name"><a href="https://www.cookcountyil.gov/all-people/fixture">${name}</a></div>
      <div class="profile-info">
        <div class="profile-agency"><a href="/fixture">${agency}</a></div>
        <div class="profile-job-title">${title}</div>
      </div>
    </div>
  `;
}

describe('Cook County, Illinois Elected Officials adapter', () => {
  it('maps Cook County offices and districts to canonical IL county template titles', () => {
    expect(ilCookOfficialTitle('Cook County', 'County Board President', null)).toBe(
      'President of the Cook County Board of Commissioners',
    );
    expect(ilCookOfficialTitle('Cook County', 'Commissioner', '1')).toBe(
      'Cook County Board of Commissioners, District 1',
    );
    expect(ilCookOfficialTitle('Cook County', 'Commissioner', '17')).toBe(
      'Cook County Board of Commissioners, District 17',
    );
    expect(ilCookOfficialTitle('Cook County', 'Commissioner', '18')).toBeNull();
    expect(ilCookOfficialTitle('Cook County', 'Board of Review Commissioner', 'District 2')).toBe(
      'Cook County Board of Review, District 2',
    );
    expect(ilCookOfficialTitle('Cook County', 'Assessor', null)).toBe('Cook County Assessor');
    expect(ilCookOfficialTitle('Cook County', 'County Clerk', null)).toBe('Cook County Clerk');
    expect(ilCookOfficialTitle('Cook County', 'Clerk of the Circuit Court', null)).toBe(
      'Cook County Clerk of the Circuit Court',
    );
    expect(ilCookOfficialTitle('Cook County', 'Sheriff', null)).toBe('Cook County Sheriff');
    expect(ilCookOfficialTitle('Cook County', "State's Attorney", null)).toBe(
      "Cook County State's Attorney",
    );
    expect(ilCookOfficialTitle('Cook County', 'Treasurer', null)).toBe('Cook County Treasurer');
    expect(ilCookOfficialTitle('DuPage County', 'Sheriff', null)).toBeNull();
  });

  it('parses all 27 elected Cook County seats, strips honorifics, and skips Chief Judge cleanly', async () => {
    const ordinals = [
      '1st',
      '2ND',
      '3RD',
      '4TH',
      '5th',
      '6TH',
      '7TH',
      '8th',
      '9th',
      '10th',
      '11TH',
      '12TH',
      '13TH',
      '14TH',
      '15TH',
      '16TH',
      '17th',
    ];
    const html = [
      card('Alex Mercer', 'Office of the President', 'County Board President'),
      card('Jordan Vance', 'Chief Judge', 'Chief Judge'),
      ...ordinals.map((ord, idx) =>
        card(
          idx === 4 ? 'Dr. Morgan Ellis' : `Casey Brooks ${String.fromCharCode(65 + idx)}.`,
          'Board of Commissioners',
          idx === 9 || idx === 16
            ? `Cook County Commissioner, ${ord} District`
            : `COUNTY BOARD COMMISSIONER, ${ord} DISTRICT`,
        ),
      ),
      card('Riley Shaw', 'Board of Review', 'Board of Review Commissioner: 1st District'),
      card('Taylor Quinn', 'Board of Review', 'Board of Review Commissioner: 2nd District'),
      card('Avery Stone', 'Board of Review', 'Board of Review Commissioner: 3rd District'),
      card('Jamie Parker', 'Assessor', 'Cook County Assessor'),
      card('Devon Carter', 'County Clerk', 'County Clerk'),
      card('Skyler Grant', 'Clerk of the Circuit Court', 'Clerk of the Circuit Court'),
      card('Rowan Hayes', 'Sheriff', 'Sheriff'),
      card('Finley Reed', 'States Attorney', "State's Attorney"),
      card('Quinn Walsh', 'Treasurer', 'Treasurer'),
    ].join('\n');

    const parsed = parseIlCookOfficialsHtml(html, {
      sourceUrl: IL_COOK_OFFICIALS_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows).toHaveLength(27);

    const dist5 = parsed?.rows.find((r) => r.officeTitle === 'Commissioner' && r.seat === '5');
    expect(dist5?.holder?.full).toBe('Morgan Ellis');
    expect(
      parsed?.rows.every(
        (r) => ilCookOfficialTitle('Cook County', r.officeTitle ?? '', r.seat) !== null,
      ),
    ).toBe(true);

    const ctx = mockContext({ [IL_COOK_OFFICIALS_URL]: { status: 200, body: html } });
    const read = await readIlCookOfficials(ctx);
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(IL_COOK_OFFICIALS.key);
      expect(read.counts.holders).toBe(27);
      expect(read.counts.droppedContact).toBe(0);
    }
  });

  it('skips vacant seats and fails closed on duplicate seats or missing cards', () => {
    const withVacant = [
      card('Vacant Seat', 'Sheriff', 'Sheriff'),
      card('Alex Mercer', 'Treasurer', 'Treasurer'),
    ].join('\n');
    const parsed = parseIlCookOfficialsHtml(withVacant, {
      sourceUrl: IL_COOK_OFFICIALS_URL,
      readOn: '2026-12-23',
    });
    expect(parsed?.rows).toHaveLength(1);
    expect(parsed?.unread).toHaveLength(1);

    const duplicate = [
      card('Alex Mercer', 'Board of Commissioners', 'COUNTY BOARD COMMISSIONER, 1ST DISTRICT'),
      card('Jordan Vance', 'Board of Commissioners', 'Cook County Commissioner, 1st District'),
    ].join('\n');
    expect(
      parseIlCookOfficialsHtml(duplicate, {
        sourceUrl: IL_COOK_OFFICIALS_URL,
        readOn: '2026-12-23',
      }),
    ).toBeNull();

    expect(
      parseIlCookOfficialsHtml('<html><body>no cards</body></html>', {
        sourceUrl: IL_COOK_OFFICIALS_URL,
        readOn: '2026-12-23',
      }),
    ).toBeNull();
  });
});
