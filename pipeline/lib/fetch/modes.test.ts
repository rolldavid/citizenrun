import { describe, expect, it } from 'vitest';
import {
  BROWSER_LOCAL_PROBE_MS,
  NO_MODE_RULES,
  compileModeRules,
  effectiveMode,
  isBrowserLocalProbeDue,
  isHostModeProbeDue,
  nextHostMode,
  stricterMode,
  templatePattern,
} from './modes.ts';
import type { HostModeEntry, HostModes, ModeRule } from './modes.ts';

const T0 = '2026-12-01T10:00:00.000Z';
const T1 = '2026-12-02T10:00:00.000Z';
const T2 = '2026-12-03T10:00:00.000Z';
const T3 = '2026-12-04T10:00:00.000Z';

function rule(overrides: Partial<ModeRule> & Pick<ModeRule, 'sourceId' | 'url'>): ModeRule {
  return {
    mode: 'http',
    reason: null,
    checkedOn: null,
    urlTemplate: null,
    hosts: [],
    ...overrides,
  };
}

const HOST_ROW = rule({
  sourceId: 'zz-host',
  url: 'https://www.example.gov/',
  hosts: ['www.example.gov', 'files.example.gov'],
  mode: 'browser',
  reason: 'script_rendered',
  checkedOn: '2026-11-30',
});

describe('effectiveMode', () => {
  it('a URL no row matches is http', () => {
    expect(effectiveMode('https://unlisted.example.org/a', NO_MODE_RULES, {})).toEqual({
      mode: 'http',
      sourceId: null,
      reason: null,
    });
    expect(effectiveMode('not a url', NO_MODE_RULES, {}).mode).toBe('http');
  });

  it("a crawl_host row's mode covers the host", () => {
    const rules = compileModeRules([HOST_ROW]);
    for (const url of [
      'https://www.example.gov/',
      'https://www.example.gov/deep/page.aspx?id=1',
      'http://www.example.gov/upgraded',
      'https://FILES.example.gov/list.csv',
    ]) {
      expect(effectiveMode(url, rules, {})).toEqual({
        mode: 'browser',
        sourceId: 'zz-host',
        reason: 'script_rendered',
      });
    }
    expect(effectiveMode('https://other.example.gov/', rules, {}).mode).toBe('http');
    expect(effectiveMode('https://sub.www.example.gov/', rules, {}).mode).toBe('http');
  });

  it('a URL row beats the host row only when it is stricter', () => {
    const lenient = rule({
      sourceId: 'zz-page',
      url: 'https://www.example.gov/gone.html',
      mode: 'http',
      reason: 'page_missing',
    });
    const strict = rule({
      sourceId: 'zz-terms',
      url: 'https://www.example.gov/terms-gated.html',
      mode: 'manual',
      reason: 'terms_forbid',
      checkedOn: '2026-11-30',
    });
    const equal = rule({
      sourceId: 'zz-equal',
      url: 'https://www.example.gov/app.html',
      mode: 'browser',
      reason: 'json_app',
      checkedOn: '2026-11-30',
    });
    const rules = compileModeRules([HOST_ROW, lenient, strict, equal]);
    expect(effectiveMode('https://www.example.gov/gone.html', rules, {})).toEqual({
      mode: 'browser',
      sourceId: 'zz-host',
      reason: 'script_rendered',
    });
    expect(effectiveMode('https://www.example.gov/terms-gated.html', rules, {})).toEqual({
      mode: 'manual',
      sourceId: 'zz-terms',
      reason: 'terms_forbid',
    });
    // Equally strict: the URL row is the more specific match.
    expect(effectiveMode('https://www.example.gov/app.html#top', rules, {})).toEqual({
      mode: 'browser',
      sourceId: 'zz-equal',
      reason: 'json_app',
    });
  });

  it("a row's url_template covers the URLs it matches", () => {
    const templated = rule({
      sourceId: 'zz-results',
      url: 'https://results.example.gov/',
      urlTemplate: 'https://results.example.gov/r/{yyyymmdd}/export.csv?y={yyyy}',
      mode: 'browser',
      reason: 'form_export',
      checkedOn: '2026-11-30',
    });
    const rules = compileModeRules([templated]);
    expect(
      effectiveMode('https://results.example.gov/r/20281107/export.csv?y=2028', rules, {}).mode,
    ).toBe('browser');
    expect(
      effectiveMode('https://results.example.gov/r/2028110/export.csv?y=2028', rules, {}).mode,
    ).toBe('http');
    expect(
      effectiveMode('https://results.example.gov/r/20281107/exportXcsv?y=2028', rules, {}).mode,
    ).toBe('http');
    expect(effectiveMode('https://results.example.gov/', rules, {}).sourceId).toBe('zz-results');
  });

  it('templatePattern escapes the literal parts', () => {
    expect(
      templatePattern('https://a.example/{yyyy_mm_dd}/x.zip').test(
        'https://a.example/2028_11_07/x.zip',
      ),
    ).toBe(true);
    expect(templatePattern('https://a.example/{yy}.zip').test('https://a.example/28Xzip')).toBe(
      false,
    );
  });

  it('two strikes give browser-local with a 1-day next_probe_at cooldown that resets on clean ok', () => {
    expect(BROWSER_LOCAL_PROBE_MS).toBe(24 * 60 * 60 * 1000);
    const first = nextHostMode(null, 'challenge', T0);
    const second = nextHostMode(first, 'challenge', T1);
    const probeAt = new Date(Date.parse(T1) + BROWSER_LOCAL_PROBE_MS).toISOString();
    expect(second).toEqual({
      mode: 'browser-local',
      consecutive_challenges: 2,
      last_result: 'challenge',
      last_checked_at: T1,
      since: T1,
      next_probe_at: probeAt,
    });
    const modes: HostModes = { 'www.example.gov': second as HostModeEntry };
    const rules = compileModeRules([HOST_ROW]);
    expect(effectiveMode('https://www.example.gov/a', rules, modes)).toEqual({
      mode: 'browser-local',
      sourceId: 'zz-host',
      reason: 'challenge_honest_browser',
    });
    // Before 1 day elapses, effectiveMode keeps browser-local.
    const beforeProbe = Date.parse(probeAt) - 1;
    expect(isBrowserLocalProbeDue(second as HostModeEntry, beforeProbe)).toBe(false);
    expect(effectiveMode('https://www.example.gov/a', rules, modes, beforeProbe).mode).toBe(
      'browser-local',
    );
    // At 1 day, effectiveMode falls back to the register/http mode for a clean single re-probe.
    const atProbe = Date.parse(probeAt);
    expect(isBrowserLocalProbeDue(second as HostModeEntry, atProbe)).toBe(true);
    expect(effectiveMode('https://www.example.gov/a', rules, modes, atProbe)).toEqual({
      mode: 'browser',
      sourceId: 'zz-host',
      reason: 'script_rendered',
    });
    // A clean ok at or after next_probe_at resets the host completely (returns null).
    expect(nextHostMode(second, 'ok', probeAt)).toBeNull();
    // A failed re-probe extends next_probe_at by another 1 day.
    const reprobeFail = nextHostMode(second, 'challenge', probeAt);
    expect(reprobeFail).toEqual({
      mode: 'browser-local',
      consecutive_challenges: 3,
      last_result: 'challenge',
      last_checked_at: probeAt,
      since: T1,
      next_probe_at: new Date(atProbe + BROWSER_LOCAL_PROBE_MS).toISOString(),
    });
    // Legacy 14-day stored next_probe_at is capped to the 1-day cooldown so daily probing works immediately.
    const legacy14d: HostModeEntry = {
      ...(second as HostModeEntry),
      next_probe_at: new Date(Date.parse(T1) + 14 * 24 * 60 * 60 * 1000).toISOString(),
    };
    expect(isBrowserLocalProbeDue(legacy14d, atProbe)).toBe(true);
    // A browser-marked host probes back to plain http after 1 day and clears on ok.
    const browserEntry = first as HostModeEntry;
    const browserProbeAt = new Date(Date.parse(T0) + BROWSER_LOCAL_PROBE_MS).toISOString();
    expect(
      effectiveMode(
        'https://plain.example.gov/page',
        NO_MODE_RULES,
        { 'plain.example.gov': browserEntry },
        Date.parse(browserProbeAt),
      ).mode,
    ).toBe('http');
    expect(nextHostMode(browserEntry, 'ok', browserProbeAt)).toBeNull();
  });

  it('one HTTP strike on an http host gives browser', () => {
    const first = nextHostMode(null, 'challenge', T0);
    expect(first).toEqual({
      mode: 'browser',
      consecutive_challenges: 1,
      last_result: 'challenge',
      last_checked_at: T0,
      since: T0,
    });
    const modes: HostModes = { 'plain.example.gov': first as HostModeEntry };
    expect(effectiveMode('https://plain.example.gov/page', NO_MODE_RULES, modes)).toEqual({
      mode: 'browser',
      sourceId: null,
      reason: 'refused_plain_client',
    });
    // Another host keeps its own mode.
    expect(effectiveMode('https://other.example.gov/page', NO_MODE_RULES, modes).mode).toBe('http');
  });

  it('an ok before cooldown resets the strike count, and an ok after 1 day clears browser back to http', () => {
    const sameDay = '2026-12-01T12:00:00.000Z';
    const struck = nextHostMode(null, 'challenge', T0);
    const ok = nextHostMode(struck, 'ok', sameDay);
    expect(ok).toMatchObject({ mode: 'browser', consecutive_challenges: 0, last_result: 'ok' });
    const again = nextHostMode(ok, 'challenge', T2);
    expect(again).toMatchObject({ mode: 'browser', consecutive_challenges: 1, since: T0 });
    const modes: HostModes = { 'plain.example.gov': again as HostModeEntry };
    expect(effectiveMode('https://plain.example.gov/', NO_MODE_RULES, modes).mode).toBe('browser');
    expect(nextHostMode(struck, 'ok', T1)).toBeNull();
    // An ok received via plain HTTP clears a stale browser or browser-local mark immediately.
    expect(nextHostMode(struck, 'ok', sameDay, { via: 'http' })).toBeNull();
    expect(nextHostMode(ok, 'ok', sameDay, { via: 'http' })).toBeNull();
    // An ok via browser before cooldown does not push back the 1-day plain-HTTP probe deadline.
    expect(isHostModeProbeDue(ok as HostModeEntry, Date.parse(T1))).toBe(true);
    expect(
      effectiveMode(
        'https://plain.example.gov/',
        NO_MODE_RULES,
        { 'plain.example.gov': ok as HostModeEntry },
        Date.parse(T1),
      ).mode,
    ).toBe('http');
    // If a challenge returns on re-probe, the host stays marked with a fresh cooldown.
    const rechallenged = nextHostMode(ok, 'challenge', T1);
    expect(rechallenged).toMatchObject({
      mode: 'browser',
      consecutive_challenges: 1,
      last_result: 'challenge',
      last_checked_at: T1,
    });
    expect(isHostModeProbeDue(rechallenged as HostModeEntry, Date.parse(T1) + 1000)).toBe(false);
  });

  it('an error neither adds nor resets a strike, and an ok on a host with no entry records nothing', () => {
    const struck = nextHostMode(null, 'challenge', T0);
    expect(nextHostMode(struck, 'error', T1)).toMatchObject({
      consecutive_challenges: 1,
      last_result: 'error',
      last_checked_at: T1,
    });
    expect(nextHostMode(null, 'ok', T0)).toBeNull();
    expect(nextHostMode(null, 'error', T0)).toBeNull();
  });

  it('a register row checked after the host took its mode decides the host again', () => {
    const local = nextHostMode(nextHostMode(null, 'challenge', T0), 'challenge', T1);
    const modes: HostModes = { 'www.example.gov': local as HostModeEntry };
    const rechecked = rule({ ...HOST_ROW, checkedOn: T3.slice(0, 10) });
    expect(effectiveMode('https://www.example.gov/', compileModeRules([rechecked]), modes)).toEqual(
      {
        mode: 'browser',
        sourceId: 'zz-host',
        reason: 'script_rendered',
      },
    );
    const sameDay = rule({ ...HOST_ROW, checkedOn: T1.slice(0, 10) });
    expect(effectiveMode('https://www.example.gov/', compileModeRules([sameDay]), modes).mode).toBe(
      'browser-local',
    );
  });

  it('a stricter register mode is kept over a recorded one', () => {
    const manual = rule({
      sourceId: 'zz-manual',
      url: 'https://www.example.gov/',
      hosts: ['www.example.gov'],
      mode: 'manual',
      reason: 'login_or_captcha',
      checkedOn: '2026-11-01',
    });
    const local = nextHostMode(nextHostMode(null, 'challenge', T0), 'challenge', T1);
    const modes: HostModes = { 'www.example.gov': local as HostModeEntry };
    expect(effectiveMode('https://www.example.gov/x', compileModeRules([manual]), modes)).toEqual({
      mode: 'manual',
      sourceId: 'zz-manual',
      reason: 'login_or_captcha',
    });
  });

  it('a host name that is an object property is not a recorded host', () => {
    expect(effectiveMode('https://constructor/', NO_MODE_RULES, {}).mode).toBe('http');
  });

  it('stricterMode orders manual, browser-local, browser, http', () => {
    expect(stricterMode('http', 'browser')).toBe('browser');
    expect(stricterMode('browser-local', 'browser')).toBe('browser-local');
    expect(stricterMode('manual', 'browser-local')).toBe('manual');
    expect(stricterMode('http', 'http')).toBe('http');
  });
});
