import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { cleanRows, rowCarriesContact } from './types.ts';
import {
  IL_DUAL_CLERK_RECORDER_COUNTIES,
  IL_IACCR_POST_URL,
  KS_KCDAA_POST_URL,
  parseIlIaccrClerks,
  parseKsKcdaaAttorneys,
  parseWildApricotLoadMembers,
  readIlIaccrClerks,
  readKsKcdaaAttorneys,
} from './wild-apricot-county-rosters.ts';

const SAMPLE_IL_IACCR_RESPONSE = `while(1);{"JsonStructure":"[{c1:[{v:'Adams'}],c2:[{v:'Ryan Niekamp'}],c3:[{v:'217-555-0100'},{v:'clerk@adams.example'}]},{c1:[{v:'DuPage'}],c2:[{v:'Elizabeth Chaplin'}],c3:[{v:'630-555-0101'}]},{c1:[{v:'DuPage'}],c2:[{v:'Jean Kaczmarek'}],c3:[{v:'630-555-0102'}]},{c1:[{v:'Sangamon'}],c2:[{v:'Frank Lesko'}]},{c1:[{v:'Sangamon'}],c2:[{v:'Don Gray'}]},{c1:[{v:'Chicago Board of Election Commissioners'}],c2:[{v:'Marisel Hernandez'}]},{c1:[{v:'Kane'}],c2:[{v:'Sandy Wegman'}]},{c1:[{v:'Kane'}],c2:[{v:'John Cunningham'}]}]"}`;

const SAMPLE_KS_KCDAA_RESPONSE = `while(1);{"JsonStructure":"[{c1:[{v:'Riley County'}],c2:[{v:'Barry Wilkerson'}],c3:[{v:'County Attorney'},{v:'785-555-0199'}]},{c1:[{v:'Barton County'}],c2:[{v:'Sarah Staff'}],c3:[{v:'Assistant County Attorney'}]},{c1:[{v:'Saline County'}],c2:[{v:'Jeff Ebel'}],c3:[{v:'County Attorney'}]},{c1:[{v:'Finney County'}],c2:[{v:'Patty Desk'}],c3:[{v:'Legal Secretary'}]}]"}`;

describe('Wild Apricot public member directory county readers (IL clerks & KS attorneys)', () => {
  it('strips while(1); prefix, parses JsonStructure, and holds all 11 dual clerk/recorder counties unless disambiguated', () => {
    expect(IL_DUAL_CLERK_RECORDER_COUNTIES.size).toBe(11);

    // Without disambiguation: Adams emits; DuPage, Sangamon, and Kane are HELD (never blindly take row 1!);
    // Chicago Election Commission is filtered out.
    const held = parseIlIaccrClerks(SAMPLE_IL_IACCR_RESPONSE, '2026-12-24');
    expect(held.kind).toBe('ok');
    if (held.kind !== 'ok') return;
    expect(held.rows.map((r) => [r.unit.name, r.holder?.full])).toEqual([
      ['Adams County', 'Ryan Niekamp'],
    ]);
    expect(held.heldCounties).toEqual(['DuPage County', 'Kane County', 'Sangamon County']);

    // With winner/recorder disambiguation: DuPage matches clerk winner Jean Kaczmarek (NOT row 1 recorder!);
    // Sangamon eliminates known recorder Frank Lesko to select Don Gray; Kane stays held.
    const disambiguated = parseIlIaccrClerks(SAMPLE_IL_IACCR_RESPONSE, '2026-12-24', {
      clerkWinnersByCounty: { 'DuPage County': 'Jean Kaczmarek' },
      recordersByCounty: { 'Sangamon County': 'Frank Lesko' },
    });
    expect(disambiguated.kind).toBe('ok');
    if (disambiguated.kind !== 'ok') return;
    expect(disambiguated.rows.map((r) => [r.unit.name, r.holder?.full])).toEqual([
      ['Adams County', 'Ryan Niekamp'],
      ['DuPage County', 'Jean Kaczmarek'],
      ['Sangamon County', 'Don Gray'],
    ]);
    expect(disambiguated.heldCounties).toEqual(['Kane County']);
  });

  it('parses Kansas KCDAA county attorneys while excluding assistants and secretaries', () => {
    const parsed = parseKsKcdaaAttorneys(SAMPLE_KS_KCDAA_RESPONSE, '2026-12-24');
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;
    expect(parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Riley County', 'County Attorney', 'Barry Wilkerson'],
      ['Saline County', 'County Attorney', 'Jeff Ebel'],
    ]);
  });

  it('refuses and strips all phone numbers, emails, and street addresses from Wild Apricot payloads', () => {
    const piiPayload = `while(1);{"JsonStructure":"[{c1:[{v:'McLean'}],c2:[{v:'Kathy Michael'}],c3:[{v:'115 E Washington St, Bloomington, IL 61701'},{v:'kathy@mclean.example'},{v:'(309) 555-0144'}]},{c1:[{v:'Peoria'}],c2:[{v:'clerk@peoria.example'}]}]"}`;
    const raw = parseWildApricotLoadMembers(piiPayload);
    expect(raw?.rows).toHaveLength(1);

    const parsed = parseIlIaccrClerks(piiPayload, '2026-12-24');
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.unit.name).toBe('McLean County');
    expect(parsed.rows[0]?.holder?.full).toBe('Kathy Michael');

    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toMatch(
      /555-0144|mclean\.example|peoria\.example|Washington St|61701/iu,
    );
    expect(cleanRows(parsed.rows).droppedContact).toBe(0);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('fetches via POST, tracks SHA-256 change state, and preserves last-good rows on failure', async () => {
    const bucket = createMemoryBucket();
    const ctxOk = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {
        [IL_IACCR_POST_URL]: { body: SAMPLE_IL_IACCR_RESPONSE, contentType: 'application/json' },
        [KS_KCDAA_POST_URL]: { body: SAMPLE_KS_KCDAA_RESPONSE, contentType: 'application/json' },
      }),
      now: new Date('2026-12-24T12:00:00Z'),
    });

    const ilFirst = await readIlIaccrClerks(ctxOk);
    expect(ilFirst.kind).toBe('ok');
    if (ilFirst.kind !== 'ok') return;
    expect(ilFirst.changed).toBe(true);

    const ilUnchanged = await readIlIaccrClerks(ctxOk, {
      previousRows: ilFirst.rows,
      previousHash: ilFirst.contentHash ?? null,
    });
    expect(ilUnchanged.kind).toBe('ok');
    if (ilUnchanged.kind === 'ok') expect(ilUnchanged.changed).toBe(false);

    const ksOk = await readKsKcdaaAttorneys(ctxOk);
    expect(ksOk.kind).toBe('ok');
    if (ksOk.kind === 'ok') expect(ksOk.rows).toHaveLength(2);

    const ctxFail = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {
        [IL_IACCR_POST_URL]: { kind: 'error', status: 503, reason: 'http_status' },
      }),
      now: new Date('2026-12-24T12:00:00Z'),
    });
    const fallback = await readIlIaccrClerks(ctxFail, {
      previousRows: ilFirst.rows,
      previousHash: ilFirst.contentHash ?? null,
    });
    expect(fallback.kind).toBe('ok');
    if (fallback.kind === 'ok') {
      expect(fallback.preservedLastGood).toBe(true);
      expect(fallback.rows).toEqual(ilFirst.rows);
    }
  });
});
