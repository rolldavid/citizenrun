import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { load } from 'cheerio';
import { beforeAll, describe, expect, it } from 'vitest';
import { extractHtmlText } from './text-html.ts';

// A hand-written statute section page in the ZZ fixture world (D-876).
const FIXTURES = join(import.meta.dirname, '..', '__fixtures__', 's03');
const QUOTE = 'beginning the first Monday in May and ending the following Friday';

let page: string;

beforeAll(async () => {
  page = await readFile(join(FIXTURES, 'zz-statute-section.html'), 'utf8');
});

/** The text of every element of the page matching `selector`, whitespace collapsed. */
function textsOf(html: string, selector: string): string[] {
  const $ = load(html);
  return $(selector)
    .toArray()
    .map((element) => $(element).text().replace(/\s+/g, ' ').trim())
    .filter((text) => text !== '');
}

describe('extractHtmlText', () => {
  it('the fixture statute page gives the section text and no navigation, script or form', () => {
    const text = extractHtmlText(page);
    expect(text.replace(/\s+/g, ' ')).toContain(QUOTE);
    expect(text).toContain('ZZ Fixture Code 24.050');
    expect(text).toContain('Fixture county office | Fixture county auditor');
    for (const outside of ['Fixture search', 'Fixture footer', 'Fixture hidden note']) {
      expect(text).not.toContain(outside);
    }
    const scripts = textsOf(page, 'script').filter((script) => script.length >= 20);
    expect(scripts.length).toBeGreaterThan(0);
    for (const script of scripts) {
      expect(text).not.toContain(script.slice(0, 40));
    }
    const navs = textsOf(page, 'nav, [role=navigation]');
    expect(navs.length).toBe(2);
    for (const nav of navs) {
      expect(text.replace(/\s+/g, ' ')).not.toContain(nav);
    }
    expect(text.split('\n').every((line) => line.trim() !== '' && line === line.trim())).toBe(true);
    expect(text).toBe(text.normalize('NFC'));
  });

  it('joins the cells of a table row with a bar', () => {
    expect(extractHtmlText('<table><tr><td>a</td><td>b</td></tr></table>')).toBe('a | b');
  });

  it('puts a line break after each block and drops empty lines', () => {
    const html =
      '<body><header>Site</header><main><h1>Title</h1><p>One   two</p><div></div><p>three<br>four</p><ul><li>five</li></ul></main><footer>Foot</footer></body>';
    expect(extractHtmlText(html)).toBe('Title\nOne two\nthree\nfour\nfive');
  });

  it('takes the article when there is no main, and skips hidden text and form controls', () => {
    const html =
      '<body><nav>Menu</nav><article><p>Kept</p><span aria-hidden="true">Hidden</span><form><input name="q" value="Typed"><button>Search</button></form></article><p>Outside</p></body>';
    expect(extractHtmlText(html)).toBe('Kept');
  });

  it('reads the role=main region, not the first of many article cards', () => {
    // The shape of a city's department page: twelve contact cards, each its own article, and the
    // page's own text in a role=main region outside all of them.
    const cards = Array.from(
      { length: 12 },
      (_, i) =>
        `<article class="contact-card"><h3>Fixture Office ${String(i + 1)}</h3><p>Phone: (555) 010-${String(i).padStart(4, '0')}</p></article>`,
    ).join('\n');
    const html = `<!doctype html><html><body>
      <header><nav>Fixture City menu</nav></header>
      <div class="layout">
        <div role="main" id="main-content">
          <h1>City Council</h1>
          <p>Councilmembers are elected by district to four-year terms, and the at-large member is elected citywide.</p>
        </div>
        <aside><h2>Contacts</h2></aside>
        <div class="cards">${cards}</div>
      </div>
      <footer>Fixture City footer</footer></body></html>`;
    const text = extractHtmlText(html);
    expect(text).toBe(
      'City Council\nCouncilmembers are elected by district to four-year terms, and the at-large member is elected citywide.',
    );
  });

  it('takes a lone article over a role=main widget that holds less text', () => {
    // The shape of a county news page: a chat overlay carries role=main, and the story is the one
    // article on the page.
    const html =
      '<body><article><h1>Board pay</h1><p>Beginning next year, board members will receive a raise.</p></article><div role="main"><a href="#">Live chat</a></div></body>';
    expect(extractHtmlText(html)).toBe(
      'Board pay\nBeginning next year, board members will receive a raise.',
    );
  });

  it('prefers main over role=main and over an article', () => {
    const html =
      '<body><article><p>Card</p></article><div role="main"><p>Region</p></div><main><p>Main</p></main></body>';
    expect(extractHtmlText(html)).toBe('Main');
  });

  it('reads the body, after the removals, when several articles stand with no main', () => {
    const html =
      '<body><nav>Menu</nav><p>Lead paragraph</p><article><p>First card</p></article><article><p>Second card</p></article><footer>Foot</footer></body>';
    expect(extractHtmlText(html)).toBe('Lead paragraph\nFirst card\nSecond card');
  });

  it('keeps the text of a form that wraps the whole page, without its controls', () => {
    // The shape of an ASP.NET Web Forms page: one server form holds the body, with hidden state
    // fields, a search box, a drop-down and a button beside the page's own text.
    const html = `<!doctype html><html><head><title>Fixture City Council</title></head>
      <body><form method="post" action="./council.aspx" id="form1">
        <div class="aspNetHidden">
          <input type="hidden" name="__VIEWSTATE" id="__VIEWSTATE" value="FixtureViewState==">
          <input type="hidden" name="__EVENTVALIDATION" value="FixtureValidation==">
        </div>
        <a href="#main">Skip to main content</a>
        <div id="search"><input type="text" name="q" placeholder="Search"><input type="submit" value="Go"></div>
        <select name="lang"><option>English</option><option>Español</option></select>
        <div id="main">
          <h1>Fixture City Council</h1>
          <p>Council members are elected by district to staggered four-year terms.</p>
          <textarea name="comment">Fixture comment</textarea>
          <button type="submit">Subscribe</button>
        </div>
      </form></body></html>`;
    const text = extractHtmlText(html);
    expect(text).toContain('Council members are elected by district to staggered four-year terms.');
    expect(text).toContain('Fixture City Council');
    for (const control of [
      'FixtureViewState',
      'English',
      'Español',
      'Fixture comment',
      'Subscribe',
      'Go',
    ]) {
      expect(text).not.toContain(control);
    }
  });

  it('a malformed fragment still returns its text', () => {
    expect(extractHtmlText('<p>unclosed')).toBe('unclosed');
  });

  it('applies NFC', () => {
    expect(extractHtmlText('<p>Cafe\u0301</p>')).toBe('Caf\u00e9');
  });

  it('preserves header elements inside article cards while still removing page chrome headers', () => {
    const html = `<!doctype html><html><body>
      <header class="site-header"><h1>Fixture Special District</h1><nav>Home | Meetings</nav></header>
      <main>
        <h2>Board of Directors</h2>
        <article class="person-card">
          <header><h3>Avery Quill</h3></header>
          <p>Board President</p>
        </article>
        <article class="person-card">
          <header>Jordan Cedar</header>
          <p>Vice President</p>
        </article>
      </main>
      <footer>District Footer</footer>
    </body></html>`;
    const text = extractHtmlText(html);
    expect(text).toBe(
      'Board of Directors\nAvery Quill\nBoard President\nJordan Cedar\nVice President',
    );
    expect(text).not.toContain('Fixture Special District');
    expect(text).not.toContain('Home | Meetings');
    expect(text).not.toContain('District Footer');
  });
});
