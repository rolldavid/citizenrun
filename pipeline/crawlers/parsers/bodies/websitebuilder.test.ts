import { describe, expect, it } from 'vitest';
import { looksPersonal } from '@citizenrun/shared';
import { detectCmsFamily, readBodyPage } from './index.ts';
import {
  extractWebsiteBuilderRoster,
  extractWebsiteBuilderScriptUrls,
  parseWebsiteBuilderJsonPayload,
} from './websitebuilder.ts';

describe('WebsiteBuilder (wzukusers) static JSON roster extractor (CR-43)', () => {
  it('detects WebsiteBuilder CMS via <script src> wzukusers reference and extracts only explicit script URLs', () => {
    const html = `<!doctype html><html><head><title>Town Council | Fixture WV</title>
      <script src="https://storage.googleapis.com/wzukusers/user-100001/documents/page-data.js"></script>
      <script src="//storage.googleapis.com/wzukusers/user-100001/documents/council.json"></script>
      <script src="https://cdn.example.test/app.js"></script>
    </head><body><main><h1>Town Council</h1></main></body></html>`;

    expect(detectCmsFamily({ url: 'https://www.fixturetown.example.gov/council', html })).toBe(
      'WebsiteBuilder',
    );
    expect(
      extractWebsiteBuilderScriptUrls(html, 'https://www.fixturetown.example.gov/council'),
    ).toEqual([
      'https://storage.googleapis.com/wzukusers/user-100001/documents/page-data.js',
      'https://storage.googleapis.com/wzukusers/user-100001/documents/council.json',
    ]);
  });

  it('rejects executable or non-JSON payloads and quarantines unexpected schemas', () => {
    expect(parseWebsiteBuilderJsonPayload('(() => { window.x = 1; return {}; })();')).toEqual({
      ok: false,
      reason: 'executable_or_non_json',
    });

    expect(parseWebsiteBuilderJsonPayload('var pageData = { structures: [() => {}] };')).toEqual({
      ok: false,
      reason: 'executable_or_non_json',
    });

    expect(parseWebsiteBuilderJsonPayload('{"unrelated": 123}')).toEqual({
      ok: false,
      reason: 'unexpected_schema',
    });

    const malformedDataInfo = extractWebsiteBuilderRoster(
      JSON.stringify({
        structures: [
          {
            childElements: [
              {
                itemFields: [{ id: 'f_name', label: 'Name' }],
                dataInfo: { currentData: 'unexpected-string-instead-of-object' },
              },
            ],
          },
        ],
      }),
    );
    expect(malformedDataInfo.ok).toBe(false);
    expect(malformedDataInfo.quarantined).toBe(true);
    expect(malformedDataInfo.reason).toBe('unexpected_schema');
  });

  it('walks structures and childElements for formattedText role blocks and itemFields/currentData while preserving recordKey and repeated sortIndex', () => {
    const payload = `window.__WB_PAGE__ = ${JSON.stringify({
      structures: [
        {
          childElements: [
            {
              elementProperties: {
                formattedText: `
                  <p>Mayor: Avery Quill, 123 Example St., Flatwoods, WV 26621</p>
                  <p>Vice Mayor: Blake Marrow</p>
                  <p>Council Vice President: Casey Vale</p>
                  <p>Recorder / Treasurer: Dana North</p>
                  <p>Council Member Emery Lane - Bio coming soon.</p>
                `,
              },
            },
            {
              itemFields: [
                { id: 'f1', label: 'Name' },
                { id: 'f2', label: 'Job title' },
                { id: 'f3', label: 'Description' },
                { id: 'f4', label: 'Image' },
                { id: 'f5', label: 'Email' },
                { id: 'f6', label: 'Phone' },
              ],
              dataInfo: {
                currentData: {
                  rec_w1: {
                    sortIndex: 0,
                    f1: 'Finley Harper',
                    f2: 'Council Member, Ward 1',
                    f3: 'Long personal bio dropped in memory',
                    f4: 'https://storage.googleapis.com/wzukusers/photo1.jpg',
                    f5: 'finley@example.invalid',
                    f6: '304-555-0101',
                  },
                  rec_w2: {
                    sortIndex: 0,
                    f1: 'Gray Mercer',
                    f2: 'Council Member, Ward 2',
                    f3: 'Another dropped bio',
                    f4: 'https://storage.googleapis.com/wzukusers/photo2.jpg',
                  },
                  rec_w3: {
                    sortIndex: 1,
                    f1: 'Hayden Brooks',
                    f2: 'Council Member, Ward 3',
                  },
                  rec_w5: {
                    sortIndex: 1,
                    f1: 'Indigo Reid',
                    f2: 'Council Member, Ward 5',
                  },
                  rec_w4: {
                    sortIndex: 2,
                    f1: 'Jules Park',
                    f2: 'Council Member, Ward 4',
                  },
                },
              },
            },
          ],
        },
      ],
    })};`;

    const result = extractWebsiteBuilderRoster(payload);
    expect(result.ok).toBe(true);
    expect(result.quarantined).toBe(false);
    expect(result.droppedFields).toBeGreaterThanOrEqual(4);

    // Formatted text entries: Mayor vs Vice Mayor / Council Vice President as member,
    // combined Recorder / Treasurer, and Flatwoods prose bio-placeholder with stripped address.
    const formatted = result.members.filter((m) => m.sourceKind === 'formatted_text');
    expect(formatted.map((m) => [m.name, m.role, m.title])).toEqual([
      ['Avery Quill', 'mayor', 'Mayor'],
      ['Blake Marrow', 'member', 'Vice Mayor'],
      ['Casey Vale', 'member', 'Council Vice President'],
      ['Dana North', 'member', 'Recorder / Treasurer'],
      ['Emery Lane', 'member', 'Council Member'],
    ]);

    // Item-fields entries: preserve recordKey, never collapse repeated sortIndex (0,0 and 1,1),
    // and preserve printed out-of-order ward numbers (Ward 1, 2, 3, 5, 4).
    const items = result.members.filter((m) => m.sourceKind === 'item_fields');
    expect(items.map((m) => [m.recordKey, m.sortIndex, m.name, m.seat])).toEqual([
      ['rec_w1', 0, 'Finley Harper', 'Ward 1'],
      ['rec_w2', 0, 'Gray Mercer', 'Ward 2'],
      ['rec_w3', 1, 'Hayden Brooks', 'Ward 3'],
      ['rec_w5', 1, 'Indigo Reid', 'Ward 5'],
      ['rec_w4', 2, 'Jules Park', 'Ward 4'],
    ]);

    // Zero PII, descriptions, or image URLs retained.
    const serialized = JSON.stringify(result.members);
    expect(serialized).not.toMatch(/120 Main|26621|example\.invalid|304-555|photo1|dropped/i);
    for (const m of result.members) {
      expect(looksPersonal(m.quote)).toBe(false);
    }
  });

  it('wires inline static WebsiteBuilder payloads into readBodyPage when grounded in visible text', () => {
    const inlineData = JSON.stringify({
      structures: [
        {
          childElements: [
            {
              elementProperties: {
                formattedText: '<p>Mayor: Avery Quill</p><p>Vice Mayor: Blake Marrow</p>',
              },
            },
          ],
        },
      ],
    });
    const html = `<!doctype html><html><head>
      <script src="https://storage.googleapis.com/wzukusers/user-99/documents/site.js"></script>
      <script>var wbData = ${inlineData};</script>
    </head><body><main><p>Mayor Avery Quill</p><p>Vice Mayor Blake Marrow</p></main></body></html>`;

    const read = readBodyPage({
      url: 'https://www.fixturewv.example.gov/officials',
      html,
      role: 'members',
      today: '2026-12-30',
    });
    expect(read.cmsFamily).toBe('WebsiteBuilder');
    expect(read.family).toBe('websitebuilder');
    expect(read.members.map((m) => [m.name.full, m.role])).toEqual([
      ['Avery Quill', 'mayor'],
      ['Blake Marrow', 'member'],
    ]);
  });
});
