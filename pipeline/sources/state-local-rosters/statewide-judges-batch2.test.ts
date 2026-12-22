import { describe, expect, it } from 'vitest';
import { cleanRows } from './types.ts';
import { AK_JUDGES_URL, parseAkJudgesHtml } from './ak-judges.ts';
import { AL_APPELLATE_PAGES, parseAlAppellatePage } from './al-appellate-judges.ts';
import {
  AR_COA_URL,
  AR_SUPREME_URL,
  parseArCoaHtml,
  parseArSupremeHtml,
} from './ar-appellate-judges.ts';
import { CO_APPEALS_URL, CO_SUPREME_URL, parseCoAppellatePage } from './co-appellate-judges.ts';
import { IA_SUPREME_URL, parseIaAppellatePage } from './ia-appellate-judges.ts';
import { ID_COA_URL, ID_SUPREME_URL, parseIdAppellatePage } from './id-appellate-judges.ts';
import { MO_APPELLATE_PAGES, parseMoAppellatePage } from './mo-appellate-judges.ts';
import { NM_COA_URL, NM_SUPREME_URL, parseNmAppellatePage } from './nm-appellate-judges.ts';
import { WV_ICA_URL, WV_SUPREME_URL, parseWvAppellatePage } from './wv-appellate-judges.ts';

const READ_ON = '2026-12-22';

describe('statewide judicial roster parsers (batch 2)', () => {
  it('parses Missouri appellate courts and skips navigation/senior items', () => {
    const html = `
      <div id="mainContent">
        <a href="/a">Chief Justice Commentaries</a>
        <a href="/b">Chief Justice Alex M. Rivera</a>
        <a href="/c">Judge Jordan K. Mercer, Jr.</a>
        <a href="/d">Senior Judge Morgan Patel</a>
      </div>
    `;
    const moPage = MO_APPELLATE_PAGES[0];
    if (moPage === undefined) throw new Error('missing page');
    const parsed = parseMoAppellatePage(html, moPage, {
      sourceUrl: moPage.url,
      readOn: READ_ON,
    });
    expect(parsed.rows.map((r) => [r.role, r.holder?.full])).toEqual([
      ['Chief Justice', 'Alex M. Rivera'],
      ['Judge', 'Jordan K. Mercer, Jr.'],
    ]);
    expect(cleanRows(parsed.rows).droppedContact).toBe(0);
  });

  it('parses Colorado Supreme Court and Court of Appeals while skipping staff and senior judges', () => {
    const html = `
      <article>
        <div class="field--name-title">Alex M. Rivera</div>
        <div class="field--name-field-contact-title"><div class="field__item">Supreme Court Chief Justice</div></div>
      </article>
      <article>
        <div class="field--name-title">Jordan Mercer</div>
        <div class="field--name-field-contact-title"><div class="field__item">Clerk of the Supreme Court</div></div>
      </article>
    `;
    const parsed = parseCoAppellatePage(
      html,
      {
        kind: 'supreme',
        officeTitle: 'Justice of the Colorado Supreme Court',
        bodyName: 'Colorado Supreme Court',
      },
      { sourceUrl: CO_SUPREME_URL, readOn: READ_ON },
    );
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.holder?.full).toBe('Alex M. Rivera');
    expect(cleanRows(parsed.rows).droppedContact).toBe(0);

    const coaHtml = `
      <article>
        <div class="field--name-title">Casey L. Brooks III</div>
        <div class="field--name-field-contact-title"><div class="field__item">Court of Appeals Chief Judge</div></div>
      </article>
    `;
    const coa = parseCoAppellatePage(
      coaHtml,
      {
        kind: 'appeals',
        officeTitle: 'Judge of the Colorado Court of Appeals',
        bodyName: 'Colorado Court of Appeals',
      },
      { sourceUrl: CO_APPEALS_URL, readOn: READ_ON },
    );
    expect(coa.rows).toHaveLength(1);
    expect(coa.rows[0]?.holder?.full).toBe('Casey L. Brooks III');
  });

  it('parses Alabama Supreme Court Chief vs Associate Justice offices accurately', () => {
    const html = `
      <div class="archive_widget list_widget">
        <b>Chief Justice</b><br/>
        <a href="/CourtMemberBio/ViewBio?id=1">Alex M. Rivera</a><br/>
        <b>Associate Justices</b><br/>
        <a href="/CourtMemberBio/ViewBio?id=2">Jordan K. Mercer</a><br/>
      </div>
    `;
    const alPage = AL_APPELLATE_PAGES[0];
    if (alPage === undefined) throw new Error('missing page');
    const parsed = parseAlAppellatePage(html, alPage, {
      sourceUrl: alPage.url,
      readOn: READ_ON,
    });
    expect(parsed.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Chief Justice of the Supreme Court of Alabama', 'Alex M. Rivera'],
      ['Associate Justice of the Supreme Court of Alabama', 'Jordan K. Mercer'],
    ]);
    expect(cleanRows(parsed.rows).droppedContact).toBe(0);
  });

  it('parses Arkansas Supreme Court positions and Court of Appeals districts', () => {
    const supHtml = `
      <table><tbody>
        <tr><td></td><td class="views-field-title">Chief Justice Alex M. Rivera, Position 1</td></tr>
        <tr><td></td><td class="views-field-title">Associate Justice Jordan Mercer, Position 4</td></tr>
      </tbody></table>
    `;
    const sup = parseArSupremeHtml(supHtml, { sourceUrl: AR_SUPREME_URL, readOn: READ_ON });
    expect(sup?.rows.map((r) => [r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['Chief Justice of the Arkansas Supreme Court', 'Position 1', 'Alex M. Rivera'],
      [
        'Associate Justice of the Arkansas Supreme Court, Position 4',
        'Position 4',
        'Jordan Mercer',
      ],
    ]);

    const coaHtml = `
      <table><tbody>
        <tr>
          <td class="views-field-title-1">Morgan Patel (Chief Judge)</td>
          <td class="views-field-field-district">District 5</td>
          <td class="views-field-field-position">Position 1</td>
        </tr>
      </tbody></table>
    `;
    const coa = parseArCoaHtml(coaHtml, { sourceUrl: AR_COA_URL, readOn: READ_ON });
    expect(coa?.rows).toHaveLength(1);
    expect(coa?.rows[0]?.officeTitle).toBe('Judge of the Arkansas Court of Appeals, District 5');
    expect(coa?.rows[0]?.role).toBe('Chief Judge');
    expect(cleanRows(coa?.rows ?? []).droppedContact).toBe(0);
  });

  it('parses Iowa appellate pages and skips senior judges', () => {
    const html = `
      <div id="staffdirectory_module">
        <div class="cms_list_item">
          <h2 class="title_header">Alex M. Rivera</h2>
          <div class="cms_title">Chief Justice</div>
        </div>
        <div class="cms_list_item">
          <h2 class="title_header">Jordan Mercer</h2>
          <div class="cms_title">Senior Judge</div>
        </div>
      </div>
    `;
    const parsed = parseIaAppellatePage(
      html,
      {
        officeTitle: 'Justice of the Iowa Supreme Court',
        bodyName: 'Iowa Supreme Court',
        defaultRole: 'Justice',
      },
      { sourceUrl: IA_SUPREME_URL, readOn: READ_ON },
    );
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.holder?.full).toBe('Alex M. Rivera');
    expect(cleanRows(parsed.rows).droppedContact).toBe(0);
  });

  it('parses New Mexico Supreme Court and Court of Appeals headings', () => {
    const supHtml = `
      <h2>About the Courts</h2>
      <h2>Chief Justice Alex M. Rivera</h2>
      <h2>Justice Jordan K. Mercer</h2>
    `;
    const sup = parseNmAppellatePage(
      supHtml,
      {
        kind: 'supreme',
        officeTitle: 'Justice of the New Mexico Supreme Court',
        bodyName: 'New Mexico Supreme Court',
      },
      { sourceUrl: NM_SUPREME_URL, readOn: READ_ON },
    );
    expect(sup.rows).toHaveLength(2);

    const coaHtml = `
      <h2>Chief Judge Morgan Patel</h2>
      <h3>Chief Judge</h3>
      <h2>Casey L. Brooks</h2>
    `;
    const coa = parseNmAppellatePage(
      coaHtml,
      {
        kind: 'appeals',
        officeTitle: 'Judge of the New Mexico Court of Appeals',
        bodyName: 'New Mexico Court of Appeals',
      },
      { sourceUrl: NM_COA_URL, readOn: READ_ON },
    );
    expect(coa.rows.map((r) => r.holder?.full)).toEqual(['Casey L. Brooks', 'Morgan Patel']);
    expect(cleanRows(coa.rows).droppedContact).toBe(0);
  });

  it('parses Idaho appellate profile headings', () => {
    const html = `
      <div class="profile__info"><h2 class="text-h3">Chief Justice Alex M. Rivera</h2></div>
      <div class="profile__info"><h2 class="text-h3">Justice Jordan K. Mercer</h2></div>
    `;
    const parsed = parseIdAppellatePage(
      html,
      {
        officeTitle: 'Justice of the Idaho Supreme Court',
        bodyName: 'Idaho Supreme Court',
        defaultRole: 'Justice',
      },
      { sourceUrl: ID_SUPREME_URL, readOn: READ_ON },
    );
    expect(parsed.rows).toHaveLength(2);
    expect(cleanRows(parsed.rows).droppedContact).toBe(0);

    const coa = parseIdAppellatePage(
      `<div class="profile__info"><h2>Chief Judge Morgan Patel</h2></div>`,
      {
        officeTitle: 'Judge of the Idaho Court of Appeals',
        bodyName: 'Idaho Court of Appeals',
        defaultRole: 'Judge',
      },
      { sourceUrl: ID_COA_URL, readOn: READ_ON },
    );
    expect(coa.rows).toHaveLength(1);
  });

  it('parses Alaska current appellate tables while ignoring TOC Senior headings and trial tables', () => {
    const html = `
      <h3>Current Judges By Court</h3>
      <h3>Senior Judges by Court</h3>
      <h3>Supreme Court Justices</h3>
      <table class="judges-table"><tbody>
        <tr><td>Chief Justice Alex M. Rivera</td><td>Anchorage</td></tr>
        <tr><td>Justice Jordan Mercer</td><td>Fairbanks</td></tr>
      </tbody></table>
      <h3>Court of Appeals Judges</h3>
      <table class="judges-table"><tbody>
        <tr><td>Chief Judge Morgan Patel</td><td>Anchorage</td></tr>
      </tbody></table>
      <h3>Senior Judges</h3>
      <table class="judges-table"><tbody>
        <tr><td>Justice Riley Bennett</td><td>Juneau</td></tr>
      </tbody></table>
    `;
    const parsed = parseAkJudgesHtml(html, { sourceUrl: AK_JUDGES_URL, readOn: READ_ON });
    expect(parsed?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Judge of the Alaska Court of Appeals', 'Morgan Patel'],
      ['Justice of the Alaska Supreme Court', 'Alex M. Rivera'],
      ['Justice of the Alaska Supreme Court', 'Jordan Mercer'],
    ]);
    expect(cleanRows(parsed?.rows ?? []).droppedContact).toBe(0);
  });

  it('parses West Virginia appellate tables and strips email/bio links and staff columns', () => {
    const html = `
      <table><tbody>
        <tr>
          <td>Chief Justice Alex M. Rivera<br/><a href="mailto:alex@example.gov">Email</a> | <a href="/bio">Bio</a></td>
          <td>Staff Person, Assistant</td>
          <td>100 Capitol Way (555) 010-5000</td>
        </tr>
      </tbody></table>
    `;
    const sup = parseWvAppellatePage(
      html,
      {
        officeTitle: 'Justice of the Supreme Court of Appeals of West Virginia',
        bodyName: 'Supreme Court of Appeals of West Virginia',
        defaultRole: 'Justice',
      },
      { sourceUrl: WV_SUPREME_URL, readOn: READ_ON },
    );
    expect(sup.rows).toHaveLength(1);
    expect(sup.rows[0]?.holder?.full).toBe('Alex M. Rivera');
    expect(cleanRows(sup.rows).droppedContact).toBe(0);

    const ica = parseWvAppellatePage(
      `<table><tbody><tr><td>Chief Judge Jordan K. Mercer<br/><a href="/bio">Bio</a></td></tr></tbody></table>`,
      {
        officeTitle: 'Judge of the Intermediate Court of Appeals of West Virginia',
        bodyName: 'Intermediate Court of Appeals of West Virginia',
        defaultRole: 'Judge',
      },
      { sourceUrl: WV_ICA_URL, readOn: READ_ON },
    );
    expect(ica.rows).toHaveLength(1);
  });
});
