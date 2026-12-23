import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MO_JACKSON_OFFICIALS,
  MO_JACKSON_URL,
  jacksonOfficialTitle,
  normalizeJacksonSlug,
  parseJacksonOfficials,
  readJacksonOfficials,
} from './mo-jackson-officials.ts';

const FIXTURE_HTML = `<!DOCTYPE html>
<html lang="en">
<body>
  <nav>
    <ul>
      <li><a href="https://www.jacksongov.org/Government/Elected-Officials/County-Executive">Jordan Vance</a></li>
      <li><a href="https://www.jacksongov.org/Government/Elected-Officials/1st-District-At-Large-Legislator">Avery Patel</a></li>
      <li><a href="https://www.jacksongov.org/Government/Elected-Officials/2nd-District-At-Large-Legislator">Morgan Chen</a></li>
      <li><a href="https://www.jacksongov.org/Government/Elected-Officials/3rd-District-At-Large-Legislator">Casey L. Rivera</a></li>
      <li><a href="https://www.jacksongov.org/Government/Elected-Officials/1st-District-Legislator">Taylor Brooks IV</a></li>
      <li><a href="https://www.jacksongov.org/Government/Elected-Officials/2nd-District-Legislator">Riley Quinn</a></li>
      <li><a href="https://www.jacksongov.org/Government/Elected-Officials/3rd-District-Legislator">Devon Hayes</a></li>
      <li><a href="https://www.jacksongov.org/Government/Elected-Officials/4th-District-Legislator">Skyler Morales</a></li>
      <li><a href="https://www.jacksongov.org/Government/Elected-Officials/5th-District-Legislator">Quinn Park</a></li>
      <li><a href="https://www.jacksongov.org/Government/Elected-Officials/6th-District-Legislator">Cameron E. Ellis</a></li>
      <li><a href="https://www.jacksongov.org/Government/Elected-Officials/Jackson-County-Sheriff-Reese-Kim">Reese Kim - Jackson County Sheriff</a></li>
      <li><a href="https://www.jacksongov.org/Government/Elected-Officials/Jackson-County-Prosecutor">Sage Diaz - Jackson County Prosecutor</a></li>
    </ul>
  </nav>
  <nav class="mobile">
    <a href="https://www.jacksongov.org/Government/Elected-Officials/County-Executive">Jordan Vance</a>
  </nav>
</body>
</html>`;

describe('mo-jackson-officials', () => {
  it('normalizes official slugs and maps exact county template titles', () => {
    expect(
      normalizeJacksonSlug(
        'https://www.jacksongov.org/Government/Elected-Officials/County-Executive',
      ),
    ).toBe('County Executive');
    expect(
      normalizeJacksonSlug(
        'https://www.jacksongov.org/Government/Elected-Officials/1st-District-At-Large-Legislator',
      ),
    ).toBe('Legislator, At-Large District 1');
    expect(
      normalizeJacksonSlug(
        'https://www.jacksongov.org/Government/Elected-Officials/6th-District-Legislator',
      ),
    ).toBe('Legislator, District 6');
    expect(
      normalizeJacksonSlug(
        'https://www.jacksongov.org/Government/Elected-Officials/Jackson-County-Sheriff-Reese-Kim',
      ),
    ).toBe('Sheriff');
    expect(
      normalizeJacksonSlug(
        'https://www.jacksongov.org/Government/Elected-Officials/Jackson-County-Prosecutor',
      ),
    ).toBe('Prosecuting Attorney');
    expect(normalizeJacksonSlug('https://www.jacksongov.org/Government/Departments')).toBeNull();

    expect(jacksonOfficialTitle('Jackson County', 'County Executive')).toBe(
      'Jackson County County Executive',
    );
    expect(jacksonOfficialTitle('Jackson County', 'Legislator, District 4')).toBe(
      'Jackson County Legislator, District 4',
    );
    expect(jacksonOfficialTitle('Jackson County', 'Legislator, At-Large District 2')).toBe(
      'Jackson County Legislator, At-Large District 2',
    );
    expect(jacksonOfficialTitle('Jackson County', 'Sheriff')).toBe('Jackson County Sheriff');
    expect(jacksonOfficialTitle('Jackson County', 'Prosecuting Attorney')).toBe(
      'Jackson County Prosecuting Attorney',
    );
    expect(jacksonOfficialTitle('Clay County', 'Sheriff')).toBeNull();
  });

  it('parses all twelve sitting Jackson County charter elected officials and deduplicates nav links', () => {
    const parsed = parseJacksonOfficials(FIXTURE_HTML, '2026-12-22');
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(12);
    expect(parsed?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['County Executive', 'Jordan Vance'],
      ['Legislator, At-Large District 1', 'Avery Patel'],
      ['Legislator, At-Large District 2', 'Morgan Chen'],
      ['Legislator, At-Large District 3', 'Casey L. Rivera'],
      ['Legislator, District 1', 'Taylor Brooks IV'],
      ['Legislator, District 2', 'Riley Quinn'],
      ['Legislator, District 3', 'Devon Hayes'],
      ['Legislator, District 4', 'Skyler Morales'],
      ['Legislator, District 5', 'Quinn Park'],
      ['Legislator, District 6', 'Cameron E. Ellis'],
      ['Prosecuting Attorney', 'Sage Diaz'],
      ['Sheriff', 'Reese Kim'],
    ]);
  });

  it('fails closed on conflicting names for the same office or vacant seats', () => {
    const conflictHtml = FIXTURE_HTML.replace(
      '<a href="https://www.jacksongov.org/Government/Elected-Officials/County-Executive">Jordan Vance</a>\n  </nav>',
      '<a href="https://www.jacksongov.org/Government/Elected-Officials/County-Executive">Alex Grant</a>\n  </nav>',
    );
    const parsed = parseJacksonOfficials(conflictHtml, '2026-12-22');
    expect(parsed?.rows.some((r) => r.officeTitle === 'County Executive')).toBe(false);
    expect(parsed?.rows).toHaveLength(11);

    const vacantHtml = FIXTURE_HTML.replace('Riley Quinn', 'Vacant');
    const vacant = parseJacksonOfficials(vacantHtml, '2026-12-22');
    expect(vacant?.rows.some((r) => r.officeTitle === 'Legislator, District 2')).toBe(false);
    expect(parseJacksonOfficials('<html><body>empty</body></html>', '2026-12-22')).toBeNull();
  });

  it('reads through the fetcher and returns refused on 403', async () => {
    const okCtx = {
      today: '2026-12-22',
      fetcher: {
        fetch: () =>
          Promise.resolve({
            kind: 'ok',
            status: 200,
            finalUrl: MO_JACKSON_URL,
            cacheKey: 'cache/jackson.html',
            contentType: 'text/html',
          }),
      },
      bucket: {
        getBytes: () => Promise.resolve(new TextEncoder().encode(FIXTURE_HTML)),
      },
    } as unknown as RunContext;

    const ok = await readJacksonOfficials(okCtx);
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.directory).toBe(MO_JACKSON_OFFICIALS.key);
      expect(ok.rows).toHaveLength(12);
    }

    const refusedCtx = {
      today: '2026-12-22',
      fetcher: {
        fetch: () =>
          Promise.resolve({
            kind: 'error',
            status: 403,
            code: 'http_status',
            message: 'forbidden',
          }),
      },
    } as unknown as RunContext;

    expect(await readJacksonOfficials(refusedCtx)).toEqual({
      kind: 'refused',
      directory: MO_JACKSON_OFFICIALS.key,
      url: MO_JACKSON_URL,
      status: 403,
    });
  });
});
