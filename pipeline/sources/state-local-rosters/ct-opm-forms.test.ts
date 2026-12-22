import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  CT_MUNICIPALITY_COUNT,
  CT_OPM_DATASET_ID,
  CT_OPM_FORMS,
  CT_OPM_METADATA_URL,
  CT_OPM_PAGE_URL,
  CT_OPM_RESOURCE_URL,
  normalizeCtMunicipality,
  parseCtOpmForms,
  readCtOpmForms,
} from './ct-opm-forms.ts';

function syntheticTowns(count = CT_MUNICIPALITY_COUNT) {
  return Array.from({ length: count }, (_, index) => {
    const suffix =
      String.fromCharCode(65 + Math.floor(index / 26)) + String.fromCharCode(65 + (index % 26));
    return {
      municipality: `FIXTURE TOWN ${suffix}`,
      term_of_ceo_years: index % 2 === 0 ? '2' : '4',
      form_of_government: index % 3 === 0 ? 'MAYOR - COUNCIL' : 'SELECTMAN - TOWN MEETING',
    };
  });
}

function jsonStreamFetcher(
  bucket: ReturnType<typeof createMemoryBucket>,
  responses: Readonly<Record<string, { status?: number; contentType?: string; body: string }>>,
): Fetcher & { readonly urls: string[] } {
  const urls: string[] = [];
  return {
    ...fakeFetcher(bucket, {}),
    urls,
    async stream(req, consume) {
      expect(req.transientStream).toBe(true);
      expect(req.followRedirect?.('https://example.test/')).toBe(false);
      urls.push(req.url);
      const entry = responses[req.url];
      if (entry === undefined) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      const bytes = Buffer.from(entry.body, 'utf8');
      const verdict = await consume(Readable.from([bytes]), {
        status: entry.status ?? 200,
        contentType: entry.contentType ?? 'application/json; charset=utf-8',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.length,
      });
      return {
        kind: 'streamed',
        status: entry.status ?? 200,
        finalUrl: req.url,
        bytes: bytes.length,
        aborted: verdict === 'abort',
      };
    },
  };
}

describe('ct-opm-municipal-forms', () => {
  it('normalizes ALL-CAPS Connecticut municipality names cleanly', () => {
    expect(normalizeCtMunicipality('ANDOVER')).toBe('Andover');
    expect(normalizeCtMunicipality('WEST HARTFORD')).toBe('West Hartford');
    expect(normalizeCtMunicipality("ST. GEORGE'S-TOWN")).toBe("St. George's-Town");
    expect(normalizeCtMunicipality('123 BAD')).toBeNull();
    expect(normalizeCtMunicipality('')).toBeNull();
  });

  it('parses unit-level municipal governance facts with zero officeholders or contact fields', () => {
    const parsed = parseCtOpmForms(
      [
        {
          municipality: 'FIXTURE NORTH',
          term_of_ceo_years: '4',
          form_of_government: 'COUNCIL - MANAGER',
        },
        {
          municipality: 'FIXTURE SOUTH',
          term_of_ceo_years: '2',
          form_of_government: 'SELECTMAN - TOWN MEETING',
        },
      ],
      '2026-12-21',
      '2024-10-18',
      null,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.droppedContact).toBe(0);
    expect(parsed?.rows).toHaveLength(2);
    expect(parsed?.rows[0]).toMatchObject({
      directory: CT_OPM_FORMS.key,
      unit: { state: 'CT', name: 'Fixture North', kind: 'municipality', county: null },
      officeTitle: null,
      holder: null,
      formOfGovernment: 'COUNCIL - MANAGER',
      termYears: 4,
      sourceUrl: CT_OPM_PAGE_URL,
      readOn: '2026-12-21',
      asOf: '2024-10-18',
      quote: 'FIXTURE NORTH | COUNCIL - MANAGER | 4 yr CEO term',
    });
  });

  it('rejects malformed rows, extra columns, duplicate municipalities, bad dates, and drops contact PII', () => {
    const valid = [
      {
        municipality: 'FIXTURE ALPHA',
        term_of_ceo_years: '2',
        form_of_government: 'MAYOR - COUNCIL',
      },
    ];
    expect(parseCtOpmForms(valid, 'not-a-date', null, null)).toBeNull();
    expect(parseCtOpmForms(valid, '2026-12-21', 'bad-as-of', null)).toBeNull();
    expect(parseCtOpmForms([...valid, ...valid], '2026-12-21', null, null)).toBeNull();
    expect(
      parseCtOpmForms([{ ...valid[0], email: 'person@example.test' }], '2026-12-21', null, null),
    ).toBeNull();
    expect(
      parseCtOpmForms(
        [{ municipality: 'FIXTURE BETA', term_of_ceo_years: '25', form_of_government: 'MAYOR' }],
        '2026-12-21',
        null,
        null,
      ),
    ).toBeNull();
    const withPii = parseCtOpmForms(
      [
        ...valid,
        {
          municipality: 'FIXTURE GAMMA',
          term_of_ceo_years: '2',
          form_of_government: 'Contact clerk@example.test',
        },
      ],
      '2026-12-21',
      null,
      null,
    );
    expect(withPii?.rows).toHaveLength(1);
    expect(withPii?.droppedContact).toBe(1);
  });

  it('streams metadata and all 169 municipalities via $select without contact columns', async () => {
    const bucket = createMemoryBucket();
    const fetcher = jsonStreamFetcher(bucket, {
      [CT_OPM_METADATA_URL]: {
        body: JSON.stringify({
          id: CT_OPM_DATASET_ID,
          attribution: 'Office of Policy and Management',
          licenseId: 'PUBLIC_DOMAIN',
          rowsUpdatedAt: 1729265471,
        }),
      },
      [CT_OPM_RESOURCE_URL]: {
        body: JSON.stringify(syntheticTowns()),
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-21T12:00:00.000Z') });
    const outcome = await readCtOpmForms(ctx);
    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;
    expect(outcome.rows).toHaveLength(CT_MUNICIPALITY_COUNT);
    expect(outcome.counts).toEqual({
      documents: 1,
      rows: CT_MUNICIPALITY_COUNT,
      holders: 0,
      droppedContact: 0,
      unread: 0,
    });
    expect(outcome.rows[0]?.asOf).toBe('2024-10-18');
    expect(fetcher.urls).toEqual([CT_OPM_METADATA_URL, CT_OPM_RESOURCE_URL]);
    expect(CT_OPM_RESOURCE_URL).not.toMatch(/email|phone|address|fax|zip/iu);
  });

  it('fails closed on non-Public-Domain license, truncated responses, non-JSON content, or blocked host', async () => {
    const bucket = createMemoryBucket();
    // 1. License changed away from PUBLIC_DOMAIN stops before requesting the dataset.
    const changedLicense = jsonStreamFetcher(bucket, {
      [CT_OPM_METADATA_URL]: {
        body: JSON.stringify({
          id: CT_OPM_DATASET_ID,
          attribution: 'Office of Policy and Management',
          licenseId: 'SEE_TERMS_OF_USE',
          rowsUpdatedAt: 1729265471,
        }),
      },
    });
    expect(
      await readCtOpmForms(
        fixtureContext({
          bucket,
          fetcher: changedLicense,
          now: new Date('2026-12-21T12:00:00.000Z'),
        }),
      ),
    ).toEqual({ kind: 'format', directory: CT_OPM_FORMS.key, url: CT_OPM_PAGE_URL });
    expect(changedLicense.urls).toEqual([CT_OPM_METADATA_URL]);

    // 2. Truncated dataset (< 169 towns) fails closed as format.
    const truncated = jsonStreamFetcher(bucket, {
      [CT_OPM_METADATA_URL]: {
        body: JSON.stringify({
          id: CT_OPM_DATASET_ID,
          attribution: 'Office of Policy and Management',
          licenseId: 'PUBLIC_DOMAIN',
          rowsUpdatedAt: 1729265471,
        }),
      },
      [CT_OPM_RESOURCE_URL]: {
        body: JSON.stringify(syntheticTowns(10)),
      },
    });
    expect(
      await readCtOpmForms(
        fixtureContext({ bucket, fetcher: truncated, now: new Date('2026-12-21T12:00:00.000Z') }),
      ),
    ).toEqual({ kind: 'format', directory: CT_OPM_FORMS.key, url: CT_OPM_PAGE_URL });

    // 3. Non-JSON content type aborts stream.
    const htmlReply = jsonStreamFetcher(bucket, {
      [CT_OPM_METADATA_URL]: { contentType: 'text/html', body: '<html>error</html>' },
    });
    expect(
      await readCtOpmForms(
        fixtureContext({ bucket, fetcher: htmlReply, now: new Date('2026-12-21T12:00:00.000Z') }),
      ),
    ).toEqual({ kind: 'fetch_error', directory: CT_OPM_FORMS.key, url: CT_OPM_METADATA_URL });

    // 4. Blocked host surfaces as refused.
    const blockedFetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      stream: () => Promise.resolve({ kind: 'disallowed', reason: 'blocked_host' }),
    };
    expect(
      await readCtOpmForms(
        fixtureContext({
          bucket,
          fetcher: blockedFetcher,
          now: new Date('2026-12-21T12:00:00.000Z'),
        }),
      ),
    ).toEqual({
      kind: 'refused',
      directory: CT_OPM_FORMS.key,
      url: CT_OPM_METADATA_URL,
      status: null,
    });
  });

  it('is registered in data/sources.yaml for CT on data.ct.gov', async () => {
    const entry = (await loadSources()).find((source) => source.id === CT_OPM_FORMS.key);
    expect(entry).toMatchObject({ state: 'CT', kind: 'adapter' });
    expect(entry?.hosts).toContain('data.ct.gov');
  });
});
