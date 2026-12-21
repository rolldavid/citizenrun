import { describe, it, expect } from 'vitest';
import { channelsForSource, sourceChannels } from './source-routing.ts';
import { playbook, strategyFields } from './playbook.ts';

describe('source channels', () => {
  it('routes every strategy through replay before public documents, rendering and scanned copies', () => {
    for (const field of strategyFields) {
      const { methods } = playbook({
        state: 'IA',
        unit: 'census:111111',
        district: null,
        type: 'mayor',
        field,
      });
      const channels = sourceChannels(field, methods);
      expect(channels[0]).toBe('replay');
      expect(channels.indexOf('public-html')).toBeLessThan(channels.indexOf('public-chromium'));
      expect(channels.indexOf('pdf-text')).toBeLessThan(channels.indexOf('scan-ocr'));
      expect(channels.at(-1)).toBe('owner-review');
      expect(channels).not.toContain('paid-discovery-review');
      expect(new Set(channels).size).toBe(channels.length);
    }
  });
  it('starts with the most relevant official format and keeps map or rule prerequisites', () => {
    expect(sourceChannels('fundingCycle', ['finance-report'])[1]).toBe('official-bulk');
    expect(sourceChannels('yesNo', ['roll-call'])[1]).toBe('official-api');
    expect(sourceChannels('paySignal', ['pay-schedule'])[1]).toBe('pdf-text');
    expect(sourceChannels('sourcedRoster', ['roster-page'])[1]).toBe('public-html');
    expect(sourceChannels('sourcedRoster', ['precinct-map'])[1]).toBe('official-bulk');
    expect(sourceChannels('certifiedOutcome', ['party-rules'])[1]).toBe('pdf-text');
  });
  it('does not escalate a refusal, a deferral or a broken parser', () => {
    const list = sourceChannels('sourcedRoster', ['body-page'], true);
    expect(channelsForSource(list, 'owner-review')).toEqual(['owner-review']);
    for (const access of ['terms-stop', 'retry', 'reader-repair'] as const)
      expect(channelsForSource(list, access)).toEqual([]);
  });
});
