import { describe, expect, it } from 'vitest';
import {
  AL_GRAPHQL_URL,
  alabamaCodeSection,
  alabamaSectionRequest,
  extractAlabamaSectionText,
} from './al-law.ts';

describe('alabamaCodeSection', () => {
  it('recognizes both alison.legislature.state.al.us and alaleg.gov code section URLs', () => {
    expect(
      alabamaCodeSection('https://alison.legislature.state.al.us/code-of-alabama?section=11-3-10'),
    ).toBe('11-3-10');
    expect(alabamaCodeSection('https://alaleg.gov/code-of-alabama?section=40-9B-5')).toBe(
      '40-9B-5',
    );
    expect(
      alabamaCodeSection(
        'https://alison.legislature.state.al.us/code-of-alabama?section=45-22-100.03',
      ),
    ).toBe('45-22-100.03');
    expect(
      alabamaCodeSection(
        'https://alison.legislature.state.al.us/code-of-alabama?section=35-9A-461',
      ),
    ).toBe('35-9A-461');
  });

  it('rejects PDFs, other hosts, missing sections, and malformed section identifiers', () => {
    expect(
      alabamaCodeSection(
        'https://alison.legislature.state.al.us/files/pdf/lsa/proposed-constitution/2022-constitution-statewide.pdf',
      ),
    ).toBeNull();
    expect(alabamaCodeSection('https://example.test/code-of-alabama?section=11-3-10')).toBeNull();
    expect(alabamaCodeSection('https://alaleg.gov/code-of-alabama')).toBeNull();
    expect(
      alabamaCodeSection('https://alaleg.gov/code-of-alabama?section=11-3-10;drop'),
    ).toBeNull();
    expect(alabamaCodeSection('http://alaleg.gov/code-of-alabama?section=11-3-10')).toBeNull();
  });
});

describe('alabamaSectionRequest', () => {
  it('builds a POST request to the public GraphQL endpoint with no redirect following', () => {
    const req = alabamaSectionRequest('11-3-10', 'AL');
    expect(req.url).toBe(AL_GRAPHQL_URL);
    expect(req.class).toBe('api');
    expect(req.method).toBe('POST');
    expect(req.state).toBe('AL');
    expect(req.headers).toEqual({
      'content-type': 'application/json',
      'x-requested-with': 'XMLHttpRequest',
    });
    expect(req.followRedirect?.('https://alaleg.gov/other')).toBe(false);
    const parsed = JSON.parse(new TextDecoder().decode(req.body)) as {
      query: string;
      variables: { displayId: string };
    };
    expect(parsed.variables).toEqual({ displayId: '11-3-10' });
    expect(parsed.query).toContain('codesOfAlabama');
  });
});

describe('extractAlabamaSectionText', () => {
  const encode = (obj: unknown) => new TextEncoder().encode(JSON.stringify(obj));

  it('extracts plain text from title, content HTML, and history for the requested section', () => {
    const body = encode({
      data: {
        codesOfAlabama: {
          data: [
            {
              displayId: '11-3-10',
              title: 'Section 11-3-10 Authority as to Roads.',
              content:
                '<p>The county commission shall possess authority in relation to roads &amp; bridges.</p>',
              history: '(Code 1940, T. 12, &sect;11.)',
            },
          ],
        },
      },
    });
    const out = extractAlabamaSectionText('11-3-10', body, 'application/json; charset=utf-8');
    expect(out.kind).toBe('text');
    if (out.kind === 'text') {
      expect(out.text).toContain('Section 11-3-10 Authority as to Roads.');
      expect(out.text).toContain(
        'The county commission shall possess authority in relation to roads & bridges.',
      );
      expect(out.text).toContain('§11.');
    }
  });

  it('rejects non-JSON content types, mismatched displayIds, and empty results', () => {
    const html = new TextEncoder().encode('<html></html>');
    expect(extractAlabamaSectionText('11-3-10', html, 'text/html')).toEqual({
      kind: 'none',
      reason: 'unsupported_type',
    });
    const wrongSection = encode({
      data: {
        codesOfAlabama: {
          data: [{ displayId: '11-3-11', title: 'Other', content: '<p>Other</p>', history: null }],
        },
      },
    });
    expect(extractAlabamaSectionText('11-3-10', wrongSection, 'application/json')).toEqual({
      kind: 'none',
      reason: 'fetch_error',
    });
    const empty = encode({ data: { codesOfAlabama: { data: [] } } });
    expect(extractAlabamaSectionText('11-3-10', empty, 'application/json')).toEqual({
      kind: 'none',
      reason: 'fetch_error',
    });
  });
});
