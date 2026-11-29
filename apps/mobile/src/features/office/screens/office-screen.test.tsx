import { createI18n, typeRoles } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/office/view-models/office.fixtures';
import type {
  OfficeFieldReport,
  OfficeReadyData,
  OfficeViewModel,
} from '@/features/office/view-models/office.types';
import { NowOverrideContext } from '@/lib/now';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, size } from '@/ui/tokens';

import { OfficeScreenView } from './office-screen';

// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// A drawing of the app loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const FIXTURES: Readonly<Record<string, OfficeViewModel>> = fixtures;
/** Noon on Sunday, November 15 in New York: the time the fixtures are written for. */
const NOW = new Date('2026-11-15T17:00:00.000Z');
const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;
const CAUTION = 'Confirm with your election office.';
// The typed t accepts catalog keys of one namespace; the sentences read here are in several.
const english = createI18n().getFixedT('en') as unknown as TFunction;

/** Renders the screen from one view-model, in place of whatever was drawn before. */
function draw(vm: OfficeViewModel, options: RenderWithProvidersOptions = {}): void {
  cleanup();
  renderWithProviders(
    <NowOverrideContext.Provider value={NOW}>
      <OfficeScreenView vm={vm} />
    </NowOverrideContext.Provider>,
    options,
  );
}

function dataOf(vm: OfficeViewModel): OfficeReadyData {
  if (vm.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return vm.data;
}

/** A ready fixture with its field report's callbacks replaced. */
function withReport(vm: OfficeViewModel, over: Partial<OfficeFieldReport>): OfficeViewModel {
  const data = dataOf(vm);
  if (vm.status !== 'ready' || data.fieldReport === null) {
    throw new Error('the fixture has no field report');
  }
  return { ...vm, data: { ...data, fieldReport: { ...data.fieldReport, ...over } } };
}

/** What a screen reader calls an element: its label, or the words in it. */
function nameOf(element: Element): string {
  return (element.getAttribute('aria-label') ?? element.textContent).trim();
}

/** The block of the page that holds an element: a direct child of the scroll area's content. */
function sectionOf(element: HTMLElement): HTMLElement {
  const first = screen.getByTestId('office.hero').parentElement;
  const content = first?.parentElement ?? null;
  let block: HTMLElement | null = element;
  while (block !== null && block.parentElement !== content) {
    block = block.parentElement;
  }
  if (block === null) {
    throw new Error('the element is in no block of the page');
  }
  return block;
}

/** True when `later` comes after `earlier` in the document. */
function follows(earlier: Element, later: Element): boolean {
  return (earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

describe('OfficeScreenView', () => {
  /** Draws every fixture at one window size and checks what holds for each of them. */
  function drawsEveryFixture(viewport: readonly [number, number], theme: 'light' | 'dark'): void {
    setViewport(...viewport);
    for (const [name, vm] of Object.entries(FIXTURES)) {
      draw(vm, { theme });
      const root =
        vm.status === 'loading'
          ? screen.getByTestId('office.loading')
          : screen.getByTestId('office.screen');
      expect(root.textContent, name).not.toContain('{{');
      expect(root.textContent, name).not.toContain('office:');
      // Every control has a role, a name and an id a test can find it by.
      const controls = [
        ...screen.queryAllByRole('button'),
        ...screen.queryAllByRole('link'),
        ...screen.queryAllByRole('textbox'),
      ];
      for (const control of controls) {
        expect(nameOf(control), name).not.toBe('');
        expect(control.getAttribute('data-testid') ?? '', `${name}: ${nameOf(control)}`).not.toBe(
          '',
        );
      }
      if (vm.status === 'ready') {
        // The hero's title is the page's one level 1 heading (C-Hero); the bar on it draws none.
        expect(
          screen.getByRole('heading', { level: 1, name: vm.data.office.title }),
          name,
        ).toBeTruthy();
        expect(screen.getByTestId('office.deal-line'), name).toBeTruthy();
      }
    }
    setViewport(...COMPACT);
  }

  it('renders every fixture', { timeout: 30_000 }, () => {
    expect(Object.keys(FIXTURES).length).toBeGreaterThanOrEqual(32);
    drawsEveryFixture(COMPACT, 'light');
  });

  it('renders every fixture beside the action card', { timeout: 30_000 }, () => {
    drawsEveryFixture(EXPANDED, 'dark');
  });

  it('run is hidden', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeReady);
    expect(screen.queryByTestId('office.run-button')).toBeNull();
    expect(screen.queryByText(/^Run/u)).toBeNull();
    expect(nameOf(screen.getByTestId('office.follow-button'))).toBe('Follow');
    expect(nameOf(screen.getByTestId('office.bookmark-button'))).toBe('Bookmark');

    draw(fixtures.officeTwoActions);
    expect(screen.queryByTestId('office.run-button')).toBeNull();
    expect(nameOf(screen.getByTestId('office.follow-button'))).toBe('Following');
    expect(nameOf(screen.getByTestId('office.bookmark-button'))).toBe('Bookmarked');
  });

  it('the two actions call the view-model', () => {
    setViewport(...COMPACT);
    const onToggleFollow = vi.fn();
    const onToggleBookmark = vi.fn();
    const data = dataOf(fixtures.officeReady);
    draw({
      ...fixtures.officeReady,
      status: 'ready',
      refreshing: false,
      stale: false,
      data: { ...data, actions: { ...data.actions, onToggleFollow, onToggleBookmark } },
    });
    fireEvent.click(screen.getByTestId('office.follow-button'));
    fireEvent.click(screen.getByTestId('office.bookmark-button'));
    expect(onToggleFollow).toHaveBeenCalledTimes(1);
    expect(onToggleBookmark).toHaveBeenCalledTimes(1);
  });

  it('later sections are absent', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeReady);
    for (const name of ['Results', 'How the district votes', 'How hard, how much', 'Posts']) {
      expect(screen.queryByRole('heading', { name }), name).toBeNull();
    }
    expect(screen.queryByTestId('office.share')).toBeNull();
    // The sections of this page, in their order.
    expect(screen.getAllByRole('heading', { level: 2 }).map((each) => each.textContent)).toEqual([
      'The deal',
      'Where it is',
      'Pay and time',
      'What it controls',
      'Budget',
      'Who holds it',
      'Filing',
      'Sources',
      'Who is running',
    ]);
    // The board's section is drawn for a board alone.
    draw(fixtures.officeBoard);
    expect(screen.getByRole('heading', { name: 'Board control' })).toBeTruthy();
    expect(screen.getByTestId('office.field-seatsUpNext').textContent).toContain(
      '3 of 7 seats are up',
    );
  });

  it('every act-on field shows its footing', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeReady);
    // The pay: a source row in its section.
    const pay = screen.getByTestId('office.field-payAmountCents');
    expect(nameOf(pay)).toBe('Pays $52,900 a year.');
    expect(within(sectionOf(pay)).getByTestId('office.source-link-pay-1')).toBeTruthy();
    // The fee and the place: each row is a button that opens its source.
    for (const field of ['filingFeeCents', 'whereToFile']) {
      const row = screen.getByTestId(`office.field-${field}`);
      expect(row.getAttribute('role'), field).toBe('button');
    }
    // The deadline: its own source row inside the block.
    const deadline = screen.getByTestId('office.field-filingDeadline');
    expect(within(deadline).getByTestId('office.source-link-deadline')).toBeTruthy();

    fireEvent.click(screen.getByTestId('office.field-filingFeeCents'));
    const sheet = screen.getByTestId('office.sources-sheet');
    expect(within(sheet).getByRole('heading', { name: 'Filing fee' })).toBeTruthy();
    expect(within(sheet).getAllByRole('link')).toHaveLength(1);

    draw(fixtures.officeAllUnknown);
    for (const field of ['payAmountCents', 'filingFeeCents', 'whereToFile', 'filingDeadline']) {
      const shown = screen.getByTestId(`office.field-${field}`);
      const words = `${shown.getAttribute('aria-label') ?? ''} ${shown.textContent}`;
      expect(words, field).toMatch(/not known yet/iu);
    }
    // An unknown is said once: no section of an office with no proof draws a source row.
    expect(screen.queryByTestId('office.source-link-pay-1')).toBeNull();
    expect(screen.queryByTestId('office.source-link-deadline')).toBeNull();
    expect(screen.queryByTestId('office.sources-open-1')).toBeNull();
  });

  it('the deadline has its four parts', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeReady);
    const block = screen.getByTestId('office.field-filingDeadline');
    expect(block.textContent).toContain('Closes Fri, Nov 27 at 5:00 pm Eastern.');
    const source = within(block).getByTestId('office.source-link-deadline');
    expect(nameOf(source)).toMatch(/(High|Medium|Low) confidence/u);
    const filing = sectionOf(block);
    expect(filing.textContent.split(CAUTION)).toHaveLength(2);
    // The block's wrapper is what a journey's screenshot masks.
    expect(screen.getByTestId('office.deadline-live').contains(block)).toBe(true);
  });

  it('deadline conflict', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeDeadlineConflict);
    const filing = sectionOf(screen.getByTestId('office.field-filingDeadline'));
    // A warning that names both dates, above the block, which shows the earlier one.
    const warning = within(filing).getByText(/^Two sources give different dates/u);
    expect(warning.textContent).toContain('Fri, Nov 27');
    expect(warning.textContent).toContain('Mon, Nov 30');
    expect(screen.getByTestId('office.field-filingDeadline').textContent).toContain(
      'Closes Fri, Nov 27',
    );
  });

  it('seven days', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeDeadlineSoon);
    const block = screen.getByTestId('office.field-filingDeadline');
    expect(block.textContent).toContain('5 days to file');
    // Never a day count without its date.
    expect(block.textContent).toMatch(/Closes \w{3}, Nov 20/u);
  });

  it('opening the sources sheet', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeReady);
    expect(screen.queryByTestId('office.sources-sheet')).toBeNull();
    const rows = screen.getAllByTestId(/^office\.sources-open-\d+$/u);
    fireEvent.click(screen.getByTestId('office.sources-open-1'));
    const sheet = screen.getByTestId('office.sources-sheet');
    expect(within(sheet).getByRole('heading', { name: 'Sources' })).toBeTruthy();
    expect(sheet.textContent.split(CAUTION)).toHaveLength(2);
    // One external link per source, and the app fetches none of them.
    const links = within(sheet).getAllByRole('link');
    expect(links).toHaveLength(rows.length);
    for (const link of links) {
      expect(link.getAttribute('href')).toMatch(/^https:\/\/wrencounty\.example\//u);
    }
    // A signed-in person can report a mistake from the sheet.
    fireEvent.click(within(sheet).getByTestId('office.sources-sheet-report'));
    expect(screen.getByTestId('office.report-sheet')).toBeTruthy();
  });

  it('a power opens its own source', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeReady);
    const [power] = dataOf(fixtures.officeReady).office.powers;
    if (power === undefined) {
      throw new Error('the ready office has a power');
    }
    const row = screen.getByTestId(`office.power-${power.powerId}`);
    expect(nameOf(row)).toContain(power.name);
    expect(nameOf(row)).toContain(power.description);
    fireEvent.click(row);
    const sheet = screen.getByTestId('office.sources-sheet');
    expect(within(sheet).getByRole('heading', { name: power.name })).toBeTruthy();
  });

  it('tracks sheet', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeReady);
    fireEvent.click(screen.getByTestId('office.steps-open'));
    const sheet = screen.getByTestId('office.steps-sheet');
    expect(within(sheet).getByRole('heading', { name: 'How to file' })).toBeTruthy();
    expect(within(sheet).getByRole('heading', { name: 'Nonpartisan' })).toBeTruthy();
    expect(within(sheet).getByText('Opens')).toBeTruthy();
    expect(within(sheet).getByText('Closes')).toBeTruthy();
    expect(sheet.textContent.split(CAUTION)).toHaveLength(2);
    // The track's source opens the sources sheet in this one's place.
    fireEvent.click(within(sheet).getByTestId('office.source-link-track-1'));
    expect(screen.getByTestId('office.sources-sheet')).toBeTruthy();

    // No election: no way to the steps.
    draw(fixtures.officeNoElection);
    expect(screen.queryByTestId('office.steps-open')).toBeNull();
  });

  it('field report', () => {
    setViewport(...COMPACT);
    const onSubmit = vi.fn();
    const onReset = vi.fn();
    draw(withReport(fixtures.officeReady, { onSubmit, onReset }));
    fireEvent.click(screen.getByTestId('office.report-open'));
    const sheet = screen.getByTestId('office.report-sheet');
    expect(within(sheet).getByRole('heading', { name: 'Report a mistake' })).toBeTruthy();
    // Something else about the office, then the 24 fields.
    expect(within(sheet).getAllByRole('radio')).toHaveLength(25);

    const send = screen.getByTestId('office.report-send');
    expect(nameOf(send)).toBe('Add a note or a link');
    expect(send.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(send);
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId('office.report-message'), {
      target: { value: '  The fee went up this year.  ' },
    });
    expect(nameOf(screen.getByTestId('office.report-send'))).toBe('Send');
    expect(screen.getByTestId('office.report-send').getAttribute('aria-disabled')).not.toBe('true');
    fireEvent.click(screen.getByTestId('office.report-send'));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenLastCalledWith({
      field: null,
      message: 'The fee went up this year.',
      sourceUrl: null,
    });

    // A field and a link: the field goes by its stored name, and a link alone is enough.
    fireEvent.click(screen.getByTestId('office.report-field-filing_fee_cents'));
    fireEvent.change(screen.getByTestId('office.report-message'), { target: { value: '' } });
    fireEvent.change(screen.getByTestId('office.report-link'), {
      target: { value: 'https://wrencounty.example/fees' },
    });
    fireEvent.click(screen.getByTestId('office.report-send'));
    expect(onSubmit).toHaveBeenLastCalledWith({
      field: 'filing_fee_cents',
      message: null,
      sourceUrl: 'https://wrencounty.example/fees',
    });
    // The whole office is no field.
    fireEvent.click(screen.getByTestId('office.report-field-whole'));
    fireEvent.click(screen.getByTestId('office.report-send'));
    expect(onSubmit).toHaveBeenLastCalledWith({
      field: null,
      message: null,
      sourceUrl: 'https://wrencounty.example/fees',
    });

    // Closing puts the report back and drops what was typed.
    expect(onReset).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('office.report-sheet-grabber'));
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it('the report sheet starts its focus on the first option, not on its scroll area', () => {
    setViewport(...EXPANDED);
    draw(fixtures.officeReady);
    fireEvent.click(screen.getByTestId('office.report-open'));
    const first = screen.getByTestId('office.report-field-whole');
    expect(first.getAttribute('role')).toBe('radio');
    // The form's scroll area: the box round the options that scrolls.
    let area: HTMLElement | null = screen.getByTestId('office.report-field');
    while (area !== null && window.getComputedStyle(area).overflowY !== 'auto') {
      area = area.parentElement;
    }
    if (area === null) {
      throw new Error('the form stands in no scroll area');
    }
    expect(screen.getByTestId('office.report-sheet').contains(area)).toBe(true);
    // A browser lets a script focus an area that scrolls; this document does not, so the test
    // says it for the browser.
    area.setAttribute('tabindex', '-1');
    area.focus();
    expect(document.activeElement).not.toBe(area);

    // Focus that leaves the sheet is brought back to the first thing in it that takes one: the
    // first option, which is the group's one stop, and never the scroll area before it.
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    expect(document.activeElement).toBe(first);
    outside.remove();
    setViewport(...COMPACT);
  });

  it('field report states', () => {
    setViewport(...COMPACT);
    const onReset = vi.fn();
    draw(withReport(fixtures.officeReportSent, { onReset }));
    fireEvent.click(screen.getByTestId('office.report-open'));
    let sheet = screen.getByTestId('office.report-sheet');
    expect(sheet.textContent).toContain('Thanks. We check reports against official sources.');
    expect(screen.queryByTestId('office.report-send')).toBeNull();
    expect(nameOf(screen.getByTestId('office.report-close'))).toBe('Close');
    fireEvent.click(screen.getByTestId('office.report-close'));
    expect(onReset).toHaveBeenCalledTimes(1);

    draw(fixtures.officeReportLinkInvalid);
    fireEvent.click(screen.getByTestId('office.report-open'));
    sheet = screen.getByTestId('office.report-sheet');
    // The refusal of the link is said at the link's field, and nowhere else.
    const alerts = within(sheet).getAllByRole('alert');
    expect(alerts.map((alert) => alert.textContent)).toEqual([english('errors:link_invalid')]);

    draw(fixtures.officeReportError);
    fireEvent.click(screen.getByTestId('office.report-open'));
    sheet = screen.getByTestId('office.report-sheet');
    expect(sheet.textContent).toContain(english('errors:account_too_new'));
    expect(sheet.textContent).not.toContain(english('errors:link_invalid'));

    draw(fixtures.officeReportSending);
    fireEvent.click(screen.getByTestId('office.report-open'));
    expect(screen.getByTestId('office.report-send').getAttribute('aria-busy')).toBe('true');
  });

  it('signed out has no report button', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeSignedOut);
    expect(screen.queryByTestId('office.report-open')).toBeNull();
    fireEvent.click(screen.getByTestId('office.sources-open-1'));
    expect(screen.queryByTestId('office.sources-sheet-report')).toBeNull();
  });

  it('a report waits for a connection', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeStale);
    const report = screen.getByTestId('office.report-open');
    expect(nameOf(report)).toBe('Needs a connection');
    expect(report.getAttribute('aria-disabled')).toBe('true');
    // The two actions are drawn as usual.
    expect(nameOf(screen.getByTestId('office.follow-button'))).toBe('Follow');
  });

  it('expanded layout', () => {
    setViewport(...EXPANDED);
    draw(fixtures.officeReady);
    const card = screen.getByTestId('office.action-card');
    // The stacked row is the page's only action row: no bar stands under the content.
    expect(screen.getAllByTestId('office.actions')).toHaveLength(1);
    expect(within(card).getByTestId('office.actions')).toBeTruthy();
    expect(within(card).getByTestId('office.follow-button')).toBeTruthy();
    expect(within(card).queryByTestId('office.run-button')).toBeNull();
    const days = within(card).getByTestId('office.action-card-days-live');
    expect(within(days).getByLabelText('12 days left to file').textContent).toBe('12');
    expect(days.textContent).toContain('Nov 27');
    for (const meter of ['office.action-card-ease', 'office.action-card-impact']) {
      expect(nameOf(within(card).getByTestId(meter)), meter).toMatch(/not known yet/iu);
    }

    // Where filing is not open the closing line stands alone.
    draw(fixtures.officeNoElection);
    expect(screen.queryByTestId('office.action-card-days-live')).toBeNull();
    expect(screen.getByTestId('office.action-card').textContent).not.toBe('');

    setViewport(...COMPACT);
    draw(fixtures.officeReady);
    expect(screen.queryByTestId('office.action-card')).toBeNull();
    expect(screen.getAllByTestId('office.actions')).toHaveLength(1);
  });

  it('the hero is text, read in the order it is drawn', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeReady);
    const hero = screen.getByTestId('office.hero');
    // The office is the page's heading, on the hero; the bar on it keeps its way back.
    const heading = within(hero).getByRole('heading', { level: 1 });
    expect(heading.textContent).toBe('County Treasurer');
    expect(within(hero).getByTestId('shell.app-bar-back')).toBeTruthy();
    expect(hero.getAttribute('role')).toBeNull();
    expect(hero.textContent).toContain('Property taxes');
    expect(hero.textContent).toContain('Fixture Wren County, ZZ');
    expect(hero.textContent).toContain('Election Apr 6, 2027');
    // The drawing beside the title is skipped by a screen reader: the words say the office.
    const drawing = heading.parentElement?.parentElement?.querySelector('svg');
    expect(drawing?.closest('[aria-hidden="true"]')).not.toBeNull();

    // The three facts a person asks first, then the holder, then the facts' sources.
    const deadline = within(hero).getByTestId('office.hero-deadline-live');
    expect(deadline.textContent).toContain('Filing deadline');
    expect(deadline.textContent).toContain('Fri, Nov 27');
    expect(deadline.textContent).toContain('12');
    expect(deadline.textContent).toContain('Days to file');
    // A deadline's date never stands without the caution.
    expect(deadline.textContent).toContain(CAUTION);
    const text = hero.textContent;
    const order = ['County Treasurer', 'Pay', '$52,900', 'Votes to win', 'Filing deadline'];
    expect(order.map((word) => text.indexOf(word))).toEqual(
      [...order.map((word) => text.indexOf(word))].sort((one, other) => one - other),
    );
    expect(order.every((word) => text.includes(word))).toBe(true);
    const holder = within(hero).getByTestId('office.hero-holder');
    expect(nameOf(holder)).toContain('Carol Wynn');
    expect(follows(deadline, holder)).toBe(true);
    const source = within(hero).getByTestId('office.source-link-hero-1');
    expect(nameOf(source)).toMatch(/(High|Medium|Low) confidence/u);
    expect(follows(holder, source)).toBe(true);
    fireEvent.click(source);
    expect(
      within(screen.getByTestId('office.sources-sheet')).getByRole('heading', { name: 'Sources' }),
    ).toBeTruthy();

    // Nothing known: each tile says so, no count stands in the hero, and no source row is drawn.
    draw(fixtures.officeAllUnknown);
    const unknown = screen.getByTestId('office.hero');
    expect(unknown.textContent.match(/not known yet/giu)).toHaveLength(3);
    expect(unknown.textContent).not.toContain('Days to file');
    expect(within(unknown).queryByTestId('office.source-link-hero-1')).toBeNull();
    expect(within(unknown).queryByTestId('office.hero-holder')).toBeNull();
  });

  it('the hero grows with its text at 130%, and its tiles move down with it', () => {
    setViewport(360, 740);
    draw(fixtures.officeTextScale, { textScale: 1.3 });
    const hero = screen.getByTestId('office.hero');
    const [surface, overlap] = [hero.children[0], hero.children[1]];
    if (!(surface instanceof HTMLElement) || !(overlap instanceof HTMLElement)) {
      throw new Error('the hero has a surface and what rides over its edge');
    }
    // The title is drawn at 130%, whole: nothing holds the hero to a height or cuts a line.
    const heading = within(surface).getByRole('heading', { level: 1 });
    expect(Number.parseFloat(heading.style.fontSize)).toBeCloseTo(typeRoles.title.size * 1.3, 5);
    for (let box: HTMLElement | null = heading; box !== null && box !== hero;) {
      expect(box.style.height).toBe('');
      expect(box.style.maxHeight).toBe('');
      box = box.parentElement;
    }
    // At large text the drawing's plate stands above the title, which has the whole measure.
    const stack = heading.parentElement?.parentElement;
    expect(stack?.style.flexDirection).toBe('column-reverse');
    expect(stack?.querySelector('svg')).not.toBeNull();
    // The tiles follow the gradient in the page's flow and ride up over its edge by the overlap:
    // as the hero grows, they move down with it.
    expect(overlap.style.position).not.toBe('absolute');
    expect(overlap.style.marginTop).toBe(`-${String(size.heroOverlap)}px`);
    expect(within(overlap).getByTestId('office.hero-deadline-live')).toBeTruthy();
    expect(surface.contains(screen.getByTestId('office.hero-deadline-live'))).toBe(false);
    // And at large text each tile takes a whole row.
    expect(screen.getByTestId('office.hero-deadline-live').style.flexBasis).toBe('100%');
  });

  it('the holder on the hero is whole: its name and its line wrap, and its tag goes under them where the row is narrow', () => {
    const name = 'Carolina Wynn-Abernathy Featherstonehaugh de las Montgomerie';
    const cases = [
      { viewport: [360, 740], textScale: 1 },
      { viewport: [360, 740], textScale: 1.3 },
      { viewport: [430, 932], textScale: 1.3 },
      { viewport: EXPANDED, textScale: 1 },
    ] as const;
    for (const { viewport, textScale } of cases) {
      const where = `${String(viewport[0])} at ${String(textScale)}`;
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.officeLongName, { textScale });
      const holder = within(screen.getByTestId('office.hero')).getByTestId('office.hero-holder');
      // One link to the person, which says what the row prints in the order it is drawn.
      expect(holder.getAttribute('role'), where).toBe('link');
      expect(holder.getAttribute('href'), where).toMatch(/^\/c\//u);
      expect(nameOf(holder), where).toBe(`${name}. Holder since 2019. Democratic`);
      const [title, line, tag] = [name, 'Holder since 2019', 'Democratic'].map((words) =>
        within(holder).getByText(words),
      );
      if (title === undefined || line === undefined || tag === undefined) {
        throw new Error('the holder row prints its name, its line and its tag');
      }
      // Neither the name nor the line is held to a number of lines or cut with an ellipsis.
      for (const words of [title, line]) {
        const drawn = window.getComputedStyle(words);
        expect(drawn.webkitLineClamp, where).toBeFalsy();
        expect(drawn.textOverflow, where).not.toBe('ellipsis');
        expect(drawn.whiteSpace, where).not.toBe('nowrap');
        expect(drawn.overflow, where).not.toBe('hidden');
      }
      // The words and the tag stand in one row that wraps: the words give way and take the whole
      // measure, and the tag goes under them when both do not fit on a line.
      const words = title.parentElement;
      const parts = words?.parentElement;
      expect(line.parentElement, where).toBe(words);
      expect(parts?.contains(tag), where).toBe(true);
      expect(words?.contains(tag), where).toBe(false);
      expect(parts?.style.flexDirection, where).toBe('row');
      expect(parts?.style.flexWrap, where).toBe('wrap');
      expect(words?.style.flexShrink, where).toBe('1');
      expect(words?.style.minWidth, where).toBe('0px');
      // Nothing holds the card to a height: it grows with its words.
      for (let box: HTMLElement | null = title; box !== null && box !== holder.parentElement;) {
        expect(box.style.height, where).toBe('');
        expect(box.style.maxHeight, where).toBe('');
        box = box.parentElement;
      }
      // The name is read before the line, and the line before the tag.
      expect(follows(title, line), where).toBe(true);
      expect(follows(line, tag), where).toBe(true);
    }

    // A holder the page has no person row for is the same card with no avatar and no link, and its
    // words wrap too.
    setViewport(360, 740);
    draw(
      {
        status: 'ready',
        refreshing: false,
        stale: false,
        data: { ...dataOf(fixtures.officeLongName), officeholders: [] },
      },
      { textScale: 1.3 },
    );
    const plain = within(screen.getByTestId('office.hero')).getByTestId('office.hero-holder');
    expect(plain.getAttribute('role')).toBeNull();
    expect(plain.getAttribute('href')).toBeNull();
    for (const words of [name, 'Holder since 2019'].map((each) => within(plain).getByText(each))) {
      const drawn = window.getComputedStyle(words);
      expect(drawn.webkitLineClamp).toBeFalsy();
      expect(drawn.textOverflow).not.toBe('ellipsis');
      expect(drawn.whiteSpace).not.toBe('nowrap');
    }
  });

  it('the pay figure steps down a size at large text, so it stands whole in its panel on a narrow phone', () => {
    setViewport(360, 740);
    const figure = (): HTMLElement =>
      within(screen.getByTestId('office.field-payAmountCents')).getByText('$52,900');
    draw(fixtures.officeTextScale);
    expect(Number.parseFloat(figure().style.fontSize)).toBe(typeRoles.numeralHero.size);
    draw(fixtures.officeTextScale, { textScale: 1.3 });
    const large = Number.parseFloat(figure().style.fontSize);
    expect(large).toBeCloseTo(typeRoles.numeralDisplay.size * 1.3, 5);
    // No larger than the figure at the default size, which the panel holds at this width.
    expect(large).toBeLessThanOrEqual(typeRoles.numeralHero.size);
    // The sentence a screen reader hears does not change with the size.
    expect(nameOf(screen.getByTestId('office.field-payAmountCents'))).toBe('Pays $52,900 a year.');
  });

  it('the notices stand under the hero', () => {
    setViewport(...COMPACT);
    const onOpenSource = vi.fn();
    const data = dataOf(fixtures.officePlaceholder);
    draw({ status: 'ready', refreshing: false, stale: false, data: { ...data, onOpenSource } });
    expect(screen.getByTestId('office.notice-placeholder').textContent).toContain(
      'We know this office exists, but not its details yet.',
    );
    fireEvent.click(screen.getByTestId('office.notice-clerk'));
    expect(onOpenSource).toHaveBeenCalledWith(data.office.jurisdiction.website);

    draw(fixtures.officeRetired);
    expect(screen.getByTestId('office.notice-retired')).toBeTruthy();
    draw(fixtures.officeMinimal);
    expect(screen.getByTestId('office.notice-minimal').textContent).toContain(
      'Not known yet: pay, filing fee, and where to file.',
    );
    draw(fixtures.officeReady);
    expect(screen.queryByTestId(/^office\.notice-/u)).toBeNull();
  });

  it('a party seat filled at a caucus has no deadline', () => {
    setViewport(...COMPACT);
    draw(fixtures.officePartySelection);
    expect(screen.getByText('Filled at a party caucus, not by filing.')).toBeTruthy();
    expect(screen.queryByTestId('office.field-filingDeadline')).toBeNull();
    expect(screen.queryByTestId('office.deadline-live')).toBeNull();
    expect(screen.getByTestId('office.source-link-filing-1')).toBeTruthy();
  });

  it('single-issue mode makes the chips a choice', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeReady);
    expect(screen.getByTestId('office.issue-property-taxes').getAttribute('role')).not.toBe(
      'button',
    );
    const onSelect = vi.fn();
    const data = dataOf(fixtures.officeSingleIssue);
    draw({
      status: 'ready',
      refreshing: false,
      stale: false,
      data: { ...data, singleIssue: { issueId: 'property-taxes', onSelect } },
    });
    fireEvent.click(screen.getByTestId('office.issue-public-money'));
    expect(onSelect).toHaveBeenCalledWith('public-money');
  });

  it('not found', () => {
    setViewport(...COMPACT);
    draw(fixtures.officeNotFound);
    expect(
      screen.getByRole('heading', { level: 1, name: "We can't find that office." }),
    ).toBeTruthy();
    const home = screen.getByTestId('office.not-found-action');
    expect(home.getAttribute('role') ?? home.tagName.toLowerCase()).toMatch(/^(link|a)$/u);
    expect(home.getAttribute('href')).toBe('/');
    expect(nameOf(home)).toBe('See your offices');
    // The one button of an empty state is a primary one.
    const brand = document.createElement('span');
    brand.style.color = color.light.brand;
    expect(home.querySelector<HTMLElement>('[style*="min-height"]')?.style.backgroundColor).toBe(
      brand.style.color,
    );
    expect(screen.queryByTestId('office.actions')).toBeNull();
  });

  it('error and offline', () => {
    setViewport(...COMPACT);
    const onRetry = vi.fn();
    draw({ status: 'error', code: 'internal', onRetry });
    expect(screen.getByRole('heading', { level: 1, name: "This didn't load." })).toBeTruthy();
    expect(screen.getByTestId('office.screen').textContent).toContain(english('errors:internal'));
    fireEvent.click(screen.getByTestId('office.screen-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    draw({ status: 'offline', onRetry });
    expect(screen.getByRole('heading', { level: 1, name: 'No connection.' })).toBeTruthy();
    fireEvent.click(screen.getByTestId('office.screen-retry'));
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it('loading', () => {
    for (const [width, height] of [COMPACT, EXPANDED]) {
      setViewport(width, height);
      draw(fixtures.officeLoading);
      const loading = screen.getByTestId('office.loading');
      // One busy bar to a screen reader, whatever the number of blocks.
      expect(within(loading).getAllByRole('progressbar')).toHaveLength(1);
      expect(screen.queryByTestId('office.follow-button')).toBeNull();
      expect(screen.queryByTestId('office.bookmark-button')).toBeNull();
      expect(screen.queryByTestId('office.hero')).toBeNull();
    }
    setViewport(...COMPACT);
  });
});
