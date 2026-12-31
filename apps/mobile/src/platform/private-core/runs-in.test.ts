import { expect, it } from 'vitest';

import { runsInOf } from './runs-in';

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';
const KIT = 'AppleWebKit/537.36 (KHTML, like Gecko)';

it.each([
  [`${MAC} ${KIT} Chrome/143.0.0.0 Safari/537.36`, 0, 'Chrome', 'Mac'],
  [`${MAC} ${KIT} Version/19.1 Safari/605.1.15`, 0, 'Safari', 'Mac'],
  [`${MAC} ${KIT} Version/19.1 Safari/605.1.15`, 5, 'Safari', 'iPad'],
  [
    `Mozilla/5.0 (Windows NT 10.0) ${KIT} Chrome/143.0 Safari/537.36 Edg/143.0`,
    0,
    'Edge',
    'Windows',
  ],
  ['Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0', 0, 'Firefox', 'Linux'],
  [
    `Mozilla/5.0 (Linux; Android 16; K) ${KIT} Chrome/143.0 Mobile Safari/537.36`,
    5,
    'Chrome',
    'Android',
  ],
  [
    `Mozilla/5.0 (iPhone; CPU iPhone OS 26_1) ${KIT} CriOS/143.0 Safari/604.1`,
    5,
    'Chrome',
    'iPhone',
  ],
])('names the browser and what it runs on: %s', (userAgent, touches, browser, system) => {
  expect(runsInOf(userAgent, touches)).toEqual({ browser, system });
});

it('says nothing of a browser it does not know', () => {
  expect(runsInOf('Reader/1.0 (Linux)', 0)).toBeNull();
  expect(runsInOf('', 0)).toBeNull();
});
