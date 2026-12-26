import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { zzStatewideRef } from '../../__fixtures__/s09/zz-s09.ts';
import { ConflictRowSchema } from '../../lib/conflicts.ts';
import { loadParties } from '../../lib/data-files.ts';
import { parseYaml } from '../../lib/yaml.ts';
import { defaultTemplatesDir, readTemplateFolder } from '../../templates/load.ts';
import { TemplateOutputSchema } from '../../templates/output.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { buildHolders } from './holders.ts';
import {
  contestDigest,
  currentMayor,
  mayorReturn,
  readCurrentMayor,
  reviewedTerm,
  termsForMayor,
} from './nyc-mayor.ts';

const now = new Date('2026-12-22T01:02:03.000Z');
const slug = 'ny-new-york-city-mayor';
const sourceUrl =
  'https://vote.nyc/sites/default/files/pdf/election_results/2025/20251104General%20Election/00000100000Citywide%20Mayor%20Citywide%20Recap.csv';
const result: BResult = {
  source_key: slug + '|2025-11-04|general|',
  office_key: slug,
  election_date: '2025-11-04',
  election_key: null,
  source_url: sourceUrl,
  checked_at: now.toISOString(),
  kind: 'general',
  certified: true,
  party: null,
  contested: true,
  turnout_class: 'odd_year_general',
  yes_votes: null,
  no_votes: null,
  retained: null,
  takes_office_on: null,
  takes_office_basis: null,
  total_votes: 100,
  winner_votes: 60,
  margin_votes: 20,
  candidates: [
    { name: 'Taylor Frances Example', party: null, votes: 60, winner: true },
    { name: 'Jordan Sample', party: null, votes: 40, winner: false },
  ],
};
const ref: OfficeRefRow = {
  ...zzStatewideRef('nyc-mayor', 'mayor'),
  slug,
  identity: 'census:194805|nyc-mayor|tiger:place:3651000',
  district_key: 'tiger:place:3651000',
  jurisdiction_key: 'census:194805',
  jurisdiction_kind: 'city',
  schedule: 'ny_muni_nyc',
  derived_cycle: {
    first: 2025,
    every: 4,
    result_key: result.source_key,
    basis: 'result',
    checked_at: result.checked_at,
    citation: {
      sourceUrl,
      quote: 'Fixture',
      citation: 'Fixture',
      validFrom: result.election_date,
      validTo: null,
    },
  },
};
const html =
  '<div class="_item-and-desc"><div class="portlet-body"><div class="row"><div><table><tr><td>Mayor Taylor F. Example , Mayor of the City of New York. The 112th Mayor of the City of New York. Elected at the general election held November 4, 2029, for a term of four years, expiring December 31, 2029. Party Affiliation (ZZ)</td></tr></table></div></div></div></div>';

async function localTemplate() {
  const merged = await readTemplateFolder(join(defaultTemplatesDir(), 'ny'));
  if (!merged.ok) throw Error('NY template');
  const out = TemplateOutputSchema.parse({
    schema_version: 1,
    state: 'NY',
    checked_at: now.toISOString(),
    grounded: {},
    template: parseYaml(merged.text, 'ny'),
  });
  const i = out.template.government_types.findIndex((t) => t.key === 'city');
  const j = out.template.government_types[i]?.offices.findIndex((o) => o.key === 'nyc-mayor');
  const path = 'government_types.' + String(i) + '.offices.' + String(j);
  for (const field of ['term_start', 'term_years'])
    out.grounded[path + '.' + field] = {
      reason: 'refused',
      grounded: false,
      text_sha256: null,
      checked_at: null,
    };
  return { out, path };
}

describe('Citywide mayor service corroboration', () => {
  it('requires a unique full certified return for this exact office and cycle', () => {
    const digest = contestDigest(result);
    expect(mayorReturn(ref, [result], now, digest)).toBe('Taylor Frances Example');
    expect(
      mayorReturn(
        ref,
        [{ ...result, checked_at: '2026-11-01T00:00:00.000Z', election_key: 'normalized' }],
        now,
        digest,
      ),
    ).toBeTruthy();
    for (const edits of [
      { district_key: 'tiger:place:3651001' },
      { seats: 2 },
      { template_key: 'mayor' },
      { derived_cycle: null },
      { identity: 'other' },
      { schedule: 'other' },
      { term_years: 5 },
    ]) {
      expect(mayorReturn({ ...ref, ...edits }, [result], now, digest)).toBeNull();
    }
    for (const edits of [
      { certified: false },
      { election_date: '2026-01-01' },
      { party: 'democratic' },
      { source_url: 'https://example.org' },
      { checked_at: null },
      {
        candidates: [
          ...(result.candidates ?? []),
          { name: 'Taylor L. Example', votes: 1, party: null, winner: false },
        ],
      },
    ]) {
      const changed = { ...result, ...edits };
      expect(mayorReturn(ref, [changed], now, contestDigest(changed))).toBeNull();
    }
    expect(mayorReturn(ref, [result, result], now, digest)).toBeNull();
    expect(
      mayorReturn(ref, [result, { ...result, election_date: '2026-11-03' }], now, digest),
    ).toBeNull();
    expect(mayorReturn(ref, [{ ...result, total_votes: 101 }], now, digest)).toBeNull();
  });

  it('rejects a changed or duplicated role, namesake, expiration drift and non-directory text', () => {
    for (const invalid of [
      html + html,
      html.replace('Taylor F.', 'Taylor S.'),
      html.replace('Mayor Taylor', 'Acting Mayor Taylor'),
      html.replace('December 31, 2029', 'December 31, 2030'),
      html.replace('November 4, 2029', 'November 4, 2027'),
      html.replace('_item-and-desc', 'footer'),
      html.replace('Taylor F.', 'Taylor'),
    ]) {
      expect(currentMayor(invalid, 'Taylor Frances Example', now)).toBeNull();
    }
    expect(
      currentMayor(
        html.replace('November 4, 2029', 'November 4, 2025'),
        'Taylor Frances Example',
        now,
      )?.directoryElectionYear,
    ).toBe('2025');
  });

  it('streams only the approved directory and drops policy holds, redirects and wrong content', async () => {
    const read = (type: string, redirect: boolean) =>
      readCurrentMayor(
        {
          async stream(req, consume) {
            expect(req.transientStream).toBe(true);
            expect(req.class).toBe('adapter');
            expect(req.url).toBe(
              'https://a856-gbol.nyc.gov/GBOLWebsite/GreenBook/Details?orgId=3079',
            );
            const finalUrl = redirect ? 'https://example.org/other' : req.url;
            const status = 200;
            const outcome = await consume(Readable.from([Buffer.from(html)]), {
              status,
              contentType: type,
              etag: null,
              lastModified: null,
              contentLength: null,
              contentRange: null,
            });
            return {
              kind: 'streamed',
              status,
              bytes: html.length,
              finalUrl,
              aborted: outcome === 'abort',
            };
          },
        },
        'Taylor Frances Example',
        now,
      );
    expect(await read('text/html; charset=utf-8', false)).not.toBeNull();
    expect(await read('text/html', true)).toBeNull();
    expect(await read('text/plain', false)).toBeNull();
    expect(
      await readCurrentMayor(
        { stream: () => Promise.resolve({ kind: 'challenge', status: 403 }) },
        'Taylor Frances Example',
        now,
      ),
    ).toBeNull();
  });

  it('vetoes a changed charter or quote mismatch and never turns a refusal into grounding', async () => {
    const { out, path } = await localTemplate();
    expect(reviewedTerm(out, now)?.source_url).toContain('/investorrelations/');
    expect(out.grounded[path + '.term_start']?.grounded).toBe(false);
    expect(reviewedTerm(out, new Date('2026-12-20'))).toBeNull();
    const years = out.grounded[path + '.term_years'];
    if (!years) throw Error('missing fixture');
    out.grounded[path + '.term_years'] = { ...years, reason: 'not_found' };
    expect(reviewedTerm(out, now)).toBeNull();
    out.grounded[path + '.term_years'] = years;
    const start = out.template.government_types
      .find((t) => t.key === 'city')
      ?.offices.find((o) => o.key === 'nyc-mayor')?.term_start;
    if (!start || 'kind' in start.value) throw Error('no term start');
    start.value.day = 2;
    expect(reviewedTerm(out, now)).toBeNull();
  });

  it('preserves the dissent, dates the start only from the oath, and produces no party or new person', async () => {
    const { out } = await localTemplate();
    const rule = reviewedTerm(out, now);
    const found = currentMayor(html, 'Taylor Frances Example', now);
    if (!rule || !found) throw Error('missing review');
    const proof = {
      name: found.name,
      directoryElectionYear: found.directoryElectionYear,
      since: {
        kind: 'page' as const,
        value: '2026-01-01',
        source_url: 'https://example.org/oath',
        quote: 'sworn in on January 1, 2026',
        checked_at: '2026-12-21T01:00:00.000Z',
        rule_citation: null,
      },
      termEnd: [found.end, rule],
    };
    expect(found.directoryElectionYear).toBe('2029');
    expect(termsForMayor(proof, ref, 'Other Official', null, null, '2026-12-22')).toBeNull();
    expect(termsForMayor(proof, ref, proof.name, '2026-02-01', null, '2026-12-22')).toBeNull();
    expect(termsForMayor(proof, ref, proof.name, null, '2028-01-01', '2026-12-22')).toBeNull();
    expect(termsForMayor(proof, ref, proof.name, null, null, '2026-12-23')).toBeNull();
    expect(termsForMayor(proof, ref, proof.name, null, null, '2030-01-01')).toBeNull();
    const input = {
      state: 'NY',
      today: '2026-12-22',
      now,
      parties: await loadParties(),
      template: out,
      officeRefs: [ref],
      knownPeople: [],
      knownSources: [],
      coopPeople: [],
      executives: [],
      wikidata: new Map<string, never>(),
      holderRows: [],
      photoTerms: [],
      municipalOffices: [{ ...ref, placeholder: false }],
      jurisdictions: [
        {
          source_key: ref.jurisdiction_key,
          kind: 'city' as const,
          name: 'New York city',
          state: 'NY',
          census_id: null,
          parent_key: 'state:NY',
          population: null,
          website: null,
          timezone: null,
          budget_cents: null,
          budget_year: null,
          census_active: null,
          label_lng: null,
          label_lat: null,
          field_meta: {},
        },
      ],
      municipalities: [
        {
          name: found.name,
          state: 'NY',
          givenName: 'Taylor',
          familyName: 'Example',
          id: 'ocd-person/00000000-0000-4000-8000-000000000055',
          party: null,
          links: [],
          sources: [],
          otherNames: [],
          roles: [
            {
              type: 'mayor' as const,
              jurisdictionId: 'ocd-jurisdiction/country:us/state:ny/place:new_york/government',
              placeSlug: 'new_york',
              placeName: 'New York',
              startDate: null,
              endDate: '2030-12-31',
            },
          ],
        },
      ],
    };
    const plain = buildHolders(input);
    const actual = buildHolders({ ...input, nycMayorTerm: proof });
    expect(actual.people).toEqual(plain.people);
    expect(actual.partyEvidence.size).toBe(0);
    expect(plain.officeholders).toMatchObject([{ since: null, term_end: '2030-12-31' }]);
    expect(actual.officeholders).toMatchObject([
      {
        since: '2026-01-01',
        term_end: '2029-12-31',
        field_meta: {
          since: { source_url: proof.since.source_url, checked_at: proof.since.checked_at },
          term_end: {
            confidence: 'medium',
            source_url: found.end.source_url,
            conflict: [{ value: '2030-12-31' }],
          },
        },
      },
    ]);
    expect(ConflictRowSchema.parse(actual.conflicts[0])).toMatchObject({
      row_key: actual.officeholders[0]?.source_key,
      chosen: { value: '2029-12-31' },
      others: [{ value: '2030-12-31' }],
    });
    expect(
      buildHolders({ ...input, nycMayorTerm: proof, municipalities: [] }).officeholders,
    ).toEqual([]);
    expect(
      buildHolders({
        ...input,
        nycMayorTerm: proof,
        municipalOffices: [{ ...ref, placeholder: true }],
      }).officeholders,
    ).toEqual([]);
  });
});
