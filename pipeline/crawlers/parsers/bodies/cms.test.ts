import { describe, expect, it } from 'vitest';
import {
  CMS_FAMILIES,
  cmsFamilyFromToken,
  cmsFamilyToken,
  detectCmsFamily,
  readBodyPage,
} from './index.ts';

const TODAY = '2026-12-22';

describe('CMS family detection and root-cause failure counters', () => {
  it.each([
    [
      'CivicPlus URL path',
      { url: 'https://www.fixturecity.example.gov/Directory.aspx?did=14', html: '<main></main>' },
      'CivicPlus',
    ],
    [
      'CivicPlus HTML marker',
      {
        url: 'https://www.fixturecity.example.gov/council',
        html: '<div class="cp-component">City Council</div>',
      },
      'CivicPlus',
    ],
    [
      'CivicPlus DID+EID directory link and fr-view',
      {
        url: 'https://www.fixturecity.example.gov/council',
        html: '<div class="fr-view"><a href="/Directory.aspx?DID=4&amp;EID=12">Member</a></div>',
      },
      'CivicPlus',
    ],
    [
      'Revize footer credit',
      {
        url: 'https://www.fixturecity.example.gov/council',
        html: '<footer>Website by Revize</footer>',
      },
      'Revize',
    ],
    [
      'Granicus OpenCities HTML marker',
      {
        url: 'https://www.fixturecity.example.gov/council',
        html: '<div class="oc-list"><div class="oc-list-item">Council</div></div>',
      },
      'Granicus',
    ],
    [
      'Granicus Legistar host',
      { url: 'https://fixturecity.legistar.com/DepartmentDetail.aspx?ID=1', html: '<main></main>' },
      'Granicus',
    ],
    [
      'BoardDocs host',
      { url: 'https://go.boarddocs.com/zz/fixture/Board.nsf/Public', html: '<main></main>' },
      'BoardDocs',
    ],
    [
      'Simbli host',
      { url: 'https://simbli.eboardsolutions.com/Index.aspx?S=1234', html: '<main></main>' },
      'Simbli',
    ],
    [
      'WordPress HTML marker',
      {
        url: 'https://www.fixturetown.example.gov/board',
        html: '<meta name="generator" content="WordPress 6.8"><div class="wp-block-columns"></div>',
      },
      'WordPress',
    ],
    [
      'TownWeb credit',
      {
        url: 'https://www.fixturetown.example.gov/board',
        html: '<footer>Powered by Town Web</footer>',
      },
      'TownWeb',
    ],
    [
      'Finalsite constituent class',
      {
        url: 'https://www.fixtureschools.example.org/board',
        html: '<div class="fsConstituentItem"></div>',
      },
      'Finalsite',
    ],
    [
      'ParentSquare SmartSites card',
      {
        url: 'https://www.fixtureschools.example.org/board',
        html: '<div class="ps-staff-card" data-ps-staff-id="1"></div>',
      },
      'ParentSquare',
    ],
    [
      'RuralWaterImpact footer credit',
      {
        url: 'https://www.fixturewater.example.org/board-of-directors',
        html: '<footer>Powered by Rural Water Impact</footer>',
      },
      'RuralWaterImpact',
    ],
    [
      'WebsiteBuilder wzukusers script src',
      {
        url: 'https://www.fixturetown.example.gov/council',
        html: '<head><script src="https://storage.googleapis.com/wzukusers/user-123/documents/page.js"></script></head><main></main>',
      },
      'WebsiteBuilder',
    ],
    [
      'Explicit platform override',
      { url: 'https://www.fixturetown.example.gov/board', platform: 'legistar' },
      'Granicus',
    ],
    [
      'Fallback Other',
      { url: 'https://www.fixturetown.example.gov/board', html: '<main><p>Board</p></main>' },
      'Other',
    ],
  ] as const)('detects %s cleanly', (_label, input, expected) => {
    expect(detectCmsFamily(input)).toBe(expected);
  });

  it('round-trips every canonical CMS family token deterministically', () => {
    for (const family of CMS_FAMILIES) {
      const tok = cmsFamilyToken(family);
      expect(tok).toMatch(/^[a-z]+$/u);
      expect(cmsFamilyFromToken(tok)).toBe(family);
    }
    expect(cmsFamilyFromToken('legistar')).toBe('Granicus');
    expect(cmsFamilyFromToken('unknown_cms')).toBeNull();
  });

  it('records CMS-scoped body_no_members and meeting_no_time failure counters on readBodyPage', () => {
    const revizeNoMembers = readBodyPage({
      url: 'https://www.fixturecity.example.gov/council',
      html: `<html><body><main><h1>City Council</h1><p>Meetings are held monthly.</p></main><footer>Website by Revize</footer></body></html>`,
      role: 'members',
      today: TODAY,
    });
    expect(revizeNoMembers.cmsFamily).toBe('Revize');
    expect(revizeNoMembers.members).toEqual([]);
    expect(revizeNoMembers.counts['body_no_members']).toBe(1);
    expect(revizeNoMembers.counts['cms_revize_body_no_members']).toBe(1);
    expect(revizeNoMembers.counts['meeting_no_time']).toBe(1);
    expect(revizeNoMembers.counts['cms_revize_meeting_no_time']).toBe(1);

    const wpWithMembers = readBodyPage({
      url: 'https://www.fixturetown.example.gov/council',
      html: `<html><head><meta name="generator" content="WordPress 6.8"></head><body><main><h1>Town Council</h1><ul><li>Avery Quill, Mayor</li><li>Blake Marrow, Council Member - Ward 1</li></ul></main></body></html>`,
      role: 'members',
      today: TODAY,
    });
    expect(wpWithMembers.cmsFamily).toBe('WordPress');
    expect(wpWithMembers.members).toHaveLength(2);
    expect(wpWithMembers.counts['body_no_members']).toBeUndefined();
    expect(wpWithMembers.counts['cms_wordpress_body_no_members']).toBeUndefined();
  });
});
