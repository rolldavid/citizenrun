import { describe, expect, it } from 'vitest';

import {
  DOCUMENT_PAGE_CSS,
  EMAIL_STYLES,
  EXPLORE_HERO_CSS,
  LANDING_HERO_CSS,
  LIST_HERO_CSS,
  OFFICE_HERO_CSS,
  PAGE_HERO_CSS,
  FONT_FACE_CSS,
  NO_SCROLLBAR_CSS,
  PUBLIC_HERO_CSS,
  SIGN_IN_HERO_CSS,
  SHELL_CSS,
  tokensCss,
} from './css.ts';
import { appBarRules } from './css-frame.ts';
import { px } from './css-values.ts';
import { issue } from './issues.ts';
import { landingNight } from './landing.ts';
import { level } from './levels.ts';
import {
  color,
  elevation,
  fixed,
  glow,
  gradient,
  gutter,
  radius,
  rule,
  shadow,
  size,
  space,
  wordsFrom,
} from './tokens.ts';
import type { ThemeName } from './tokens.ts';
import { FONT_STACKS } from './type.ts';

const FONT_FACE_LINES = [
  '@font-face{font-family:"Plus Jakarta Sans";src:url(/fonts/3/PlusJakartaSans-Regular.woff2) format("woff2");font-weight:400;font-style:normal;font-display:swap}',
  '@font-face{font-family:"Plus Jakarta Sans";src:url(/fonts/3/PlusJakartaSans-SemiBold.woff2) format("woff2");font-weight:600;font-style:normal;font-display:swap}',
  '@font-face{font-family:"Plus Jakarta Sans";src:url(/fonts/3/PlusJakartaSans-Bold.woff2) format("woff2");font-weight:700;font-style:normal;font-display:swap}',
  '@font-face{font-family:"Plus Jakarta Sans";src:url(/fonts/3/PlusJakartaSans-ExtraBold.woff2) format("woff2");font-weight:800;font-style:normal;font-display:swap}',
  '@font-face{font-family:"Plus Jakarta Sans Fallback";src:local("Arial");font-weight:400;size-adjust:105%;ascent-override:98.8%;descent-override:21.1%}',
  '@font-face{font-family:"Plus Jakarta Sans Fallback";src:local("Arial Bold"),local("Arial");font-weight:600;size-adjust:102.2%;ascent-override:101.6%;descent-override:21.7%}',
  '@font-face{font-family:"Plus Jakarta Sans Fallback";src:local("Arial Bold"),local("Arial");font-weight:700;size-adjust:103.3%;ascent-override:100.5%;descent-override:21.5%}',
  '@font-face{font-family:"Plus Jakarta Sans Fallback";src:local("Arial Bold"),local("Arial");font-weight:800;size-adjust:102.4%;ascent-override:101.4%;descent-override:21.7%}',
  '@font-face{font-family:"PlusJakartaSans-Regular";src:url(/fonts/3/PlusJakartaSans-Regular.woff2) format("woff2"),local("Helvetica Neue"),local("Arial");font-display:block}',
  '@font-face{font-family:"PlusJakartaSans-SemiBold";src:url(/fonts/3/PlusJakartaSans-SemiBold.woff2) format("woff2"),local("Helvetica Neue Medium"),local("Arial");font-display:block}',
  '@font-face{font-family:"PlusJakartaSans-Bold";src:url(/fonts/3/PlusJakartaSans-Bold.woff2) format("woff2"),local("Helvetica Neue Bold"),local("Arial Bold"),local("Arial");font-display:block}',
  '@font-face{font-family:"PlusJakartaSans-ExtraBold";src:url(/fonts/3/PlusJakartaSans-ExtraBold.woff2) format("woff2"),local("Helvetica Neue Bold"),local("Arial Bold"),local("Arial");font-display:block}',
];

const TOKENS_CSS_LINES = [
  ':root{color-scheme:light;--bg:#F6F7FC;--surface:#FFFFFF;--well:#E4E8F6;--track:#E4E8F6;--text:#111433;--text-secondary:#565B7A;--rule:#747BA0;--rule-soft:#E0E4F0;--brand:#2747F5;--brand-hover:#1E3AD6;--on-brand:#FFFFFF;--brand-text:#2747F5;--accent:#D92D3A;--accent-hover:#C42532;--on-accent:#FFFFFF;--highlight:#FF6A5C;--on-highlight:#111433;--success:#0B7A4B;--danger:#AA1466;--focus-ring:#7A3FF2;--inverse-bg:#111433;--inverse-text:#F2F4FF;--inverse-hover:#23274D;--tint-blue:#E6EBFF;--on-tint-blue:#2747F5;--on-hero:#FFFFFF;--on-hero-secondary:#E4E8FF;--hero-ink:#1D2FBF;--gradient-hero:linear-gradient(120deg,#1E44F0 0%,#6B3DF2 50%,#2A49F3 100%);--gradient-featured:linear-gradient(120deg,#1E44F0 0%,#6B3DF2 50%,#2A49F3 100%);--gradient-ring:linear-gradient(135deg,#2747F5 0%,#E24A3E 100%);--gradient-progress-card:linear-gradient(135deg,#FFFFFF 40%,#E6EBFF 100%);--gradient-mark-start:#2747F5;--gradient-mark-end:#7A3FF2;--shadow-row:0 1px 2px 0 rgba(17,20,51,0.05),0 10px 22px -16px rgba(17,20,51,0.30);--shadow-card:0 1px 2px 0 rgba(17,20,51,0.05),0 14px 30px -14px rgba(39,71,245,0.28);--shadow-overlay:0 2px 6px 0 rgba(17,20,51,0.08),0 24px 48px -16px rgba(17,20,51,0.35);--shadow-brand:0 12px 24px -12px rgba(39,71,245,0.80);--shadow-run:0 14px 26px -12px rgba(217,45,58,0.60);--shadow-featured:0 20px 36px -20px rgba(39,71,245,0.75);--elevation-flat:none;--elevation-raised:var(--shadow-row);--elevation-card:var(--shadow-card);--elevation-overlay:var(--shadow-overlay);--glow-coral:radial-gradient(circle,rgba(255,106,92,0.9) 0%,rgba(255,106,92,0) 68%);--glow-sky:radial-gradient(circle,rgba(110,215,255,0.45) 0%,rgba(110,215,255,0) 70%);--font-sans:"Plus Jakarta Sans","Plus Jakarta Sans Fallback","Helvetica Neue",Arial,sans-serif;--radius-small:8px;--radius-tile:14px;--radius-control:16px;--radius-row:20px;--radius-card:28px;--radius-hero:36px;--radius-full:9999px}',
  '@media (prefers-color-scheme:dark){:root{color-scheme:dark;--bg:#0C0F24;--surface:#171B38;--well:#272C52;--track:#1F2447;--text:#F2F4FF;--text-secondary:#A9AFD0;--rule:#737BAB;--rule-soft:#2B3058;--brand:#3F5BFF;--brand-hover:#4A64FF;--on-brand:#FFFFFF;--brand-text:#9CACFF;--accent:#D92D3A;--accent-hover:#CB2734;--on-accent:#FFFFFF;--highlight:#FF6A5C;--on-highlight:#111433;--success:#5FD6A2;--danger:#F68CBC;--focus-ring:#A48BFF;--inverse-bg:#F2F4FF;--inverse-text:#111433;--inverse-hover:#E0E4F0;--tint-blue:#1E2757;--on-tint-blue:#9CACFF;--on-hero:#FFFFFF;--on-hero-secondary:#E4E8FF;--hero-ink:#1D2FBF;--gradient-hero:linear-gradient(120deg,#1E44F0 0%,#6B3DF2 50%,#2A49F3 100%);--gradient-featured:linear-gradient(120deg,#1E44F0 0%,#6B3DF2 50%,#2A49F3 100%);--gradient-ring:linear-gradient(135deg,#6F86FF 0%,#FF6A5C 100%);--gradient-progress-card:linear-gradient(135deg,#171B38 40%,#1E2757 100%);--gradient-mark-start:#6F86FF;--gradient-mark-end:#A48BFF;--shadow-row:0 10px 22px -16px rgba(0,0,0,0.80);--shadow-card:0 14px 30px -14px rgba(0,0,0,0.70);--shadow-overlay:0 24px 48px -16px rgba(0,0,0,0.85);--shadow-brand:0 12px 24px -12px rgba(63,91,255,0.70);--shadow-run:0 14px 26px -12px rgba(217,45,58,0.60);--shadow-featured:0 20px 36px -20px rgba(39,71,245,0.75)}}',
];

const DOCUMENT_PAGE_RULE_LINES = [
  '*,*::before,*::after{box-sizing:border-box}',
  '*{scrollbar-width:none}',
  '*::-webkit-scrollbar{display:none}',
  'html{-webkit-text-size-adjust:100%}',
  'body{margin:0;background:var(--bg);color:var(--text);font:400 16px/22px var(--font-sans);overflow-wrap:anywhere}',
  'header,main,footer{max-width:688px;margin:0 auto;padding:0 16px}',
  '@media (min-width:380px){header,main,footer{padding:0 24px}}',
  'header{display:flex;align-items:center;min-height:48px;border-bottom:1px solid var(--rule-soft)}',
  'header a{font:700 16px/22px var(--font-sans);color:var(--text);text-decoration:none;min-height:44px;display:inline-flex;align-items:center;gap:8px}',
  'header svg{flex:none}',
  'header stop{stop-color:var(--gradient-mark-start)}',
  'header stop+stop{stop-color:var(--gradient-mark-end)}',
  '@media (forced-colors:active){header path{fill:currentColor}}',
  'header a:hover,header a:focus-visible{text-decoration-line:underline}',
  'main{padding-top:32px;padding-bottom:48px}',
  'main>div{margin-top:24px}',
  'article>div+div{margin-top:24px}',
  ':target{scroll-margin-top:24px}',
  'h1{font:700 28px/32px var(--font-sans);letter-spacing:-0.025em;margin:0 0 24px}',
  'h2{font:700 20px/26px var(--font-sans);letter-spacing:-0.02em;margin:32px 0 12px}',
  'h3{font:700 16px/22px var(--font-sans);margin:24px 0 8px}',
  'p{margin:0 0 12px}',
  'ul,ol{margin:0 0 12px;padding-left:24px}',
  'ul{list-style:none}',
  'ul>li{position:relative}',
  'ul>li::before{content:"";position:absolute;left:-16px;top:8px;width:6px;height:6px;border-radius:50%;background:var(--brand)}',
  'li{margin:0 0 4px}',
  'strong{font-weight:700}',
  'a{color:var(--brand-text);text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:0.18em}',
  'a:hover,a:focus-visible{text-decoration-thickness:2px}',
  ':focus-visible{outline:3px solid var(--focus-ring);outline-offset:2px}',
  'footer{padding-top:16px;padding-bottom:32px;border-top:1px solid var(--rule-soft);display:flex;flex-wrap:wrap;gap:8px 24px;font:400 13px/18px var(--font-sans);color:var(--text-secondary)}',
  'footer a{color:var(--text-secondary);min-height:44px;display:inline-flex;align-items:center}',
  'form{display:grid;gap:16px;margin:24px 0}',
  'label{display:grid;gap:8px;font:600 14px/18px var(--font-sans)}',
  'label[for]{margin-bottom:-8px}',
  '[role=radiogroup]>p{margin:0 0 4px;font:600 14px/18px var(--font-sans)}',
  'input,textarea,select{width:100%;min-height:52px;padding:12px 16px;border:1.5px solid var(--rule);border-radius:var(--radius-control);background:var(--surface);color:var(--text);font:400 16px/22px var(--font-sans)}',
  'textarea{min-height:144px;resize:vertical}',
  'input[type=checkbox],input[type=radio]{appearance:none;display:grid;place-content:center;width:20px;min-height:20px;height:20px;margin:0;padding:0;accent-color:var(--brand)}',
  'input[type=checkbox]{border-radius:var(--radius-small)}',
  'input[type=radio]{border-radius:50%}',
  'input[type=checkbox]:checked{border-color:var(--brand);background:var(--brand)}',
  'input[type=radio]:checked{border-color:var(--brand)}',
  'input[type=checkbox]:checked::before{content:"";width:12px;height:12px;background:var(--on-brand);clip-path:polygon(14% 44%,0 60%,38% 94%,100% 24%,84% 10%,37% 64%)}',
  'input[type=radio]:checked::before{content:"";width:10px;height:10px;border-radius:50%;background:var(--brand)}',
  '@media (forced-colors:active){input[type=checkbox],input[type=radio]{appearance:auto}input:checked::before{content:none}}',
  'label:has(input[type=checkbox]),label:has(input[type=radio]){grid-template-columns:20px 1fr;gap:12px;align-items:center;min-height:44px;padding:8px 0;font:400 16px/22px var(--font-sans)}',
  'button{min-height:44px;padding:8px 16px;border:0;border-radius:var(--radius-control);background:var(--brand);color:var(--on-brand);box-shadow:var(--shadow-brand);font:700 16px/22px var(--font-sans);cursor:pointer;justify-self:start}',
  'button:hover{background:var(--brand-hover)}',
  'button:active{transform:scale(0.96)}',
  'input[aria-invalid=true],textarea[aria-invalid=true]{border:2px solid var(--danger)}',
  '[role=radiogroup][aria-invalid=true] input{border-color:var(--danger)}',
  '[role=alert]{margin:-8px 0 0;color:var(--danger);font:400 13px/18px var(--font-sans)}',
  '[role=status]{background:var(--well);border-radius:var(--radius-control);padding:12px}',
  'input[name=website],label:has(input[name=website]){display:none}',
  '[hidden]{display:none}',
];

const PUBLIC_HERO_RULE_LINES = [
  '#os-hero{box-sizing:border-box;margin:0;padding:64px 16px 24px;background:var(--bg);color:var(--text);font:400 16px/22px var(--font-sans);display:flex;flex-direction:column;gap:8px;min-height:100vh}',
  '#os-hero[data-app-bar]{padding-top:108px}',
  '#os-hero *{box-sizing:border-box;margin:0}',
  '@media (min-width:380px){#os-hero{padding-left:24px;padding-right:24px}}',
  '@media (min-width:600px){#os-hero{padding-left:calc(72px + (100vw - 72px - 600px)/2);padding-right:calc((100vw - 72px - 600px)/2)}}',
  '@media (min-width:1024px){#os-hero{padding-left:calc(220px + max(24px,(100vw - 220px - 1008px)/2));padding-right:max(24px,(100vw - 220px - 1008px)/2);max-width:none}#os-hero>*{max-width:640px}}',
  '.os-hero__media{order:-1;margin:0 -16px 8px;background:var(--surface)}',
  '@media (min-width:380px){.os-hero__media{margin-left:-24px;margin-right:-24px}}',
  '@media (min-width:600px){.os-hero__media{margin-left:0;margin-right:0;border-radius:var(--radius-card);overflow:hidden;box-shadow:var(--shadow-card)}}',
  '.os-hero__media img{display:block;width:100%;height:auto}',
  '.os-hero__media--card{aspect-ratio:4/5}',
  '.os-hero__media--photo{background:none;max-width:320px;box-shadow:none}',
  '.os-hero__media--photo img{border:1px solid var(--rule-soft)}',
  '.os-hero__credit{font:600 12px/16px var(--font-sans);color:var(--text-secondary);padding-top:4px}',
  '.os-hero__photo{max-width:240px;padding-top:8px}',
  '.os-hero__photo img{display:block;width:100%;height:auto}',
  '.os-hero__avatar{order:-1;width:80px;height:80px;border-radius:50%;background:var(--well);object-fit:cover}',
  '.os-hero__title{font:700 28px/32px var(--font-sans);letter-spacing:-0.025em}',
  '.os-hero__subtitle,.os-hero__author{font:400 13px/18px var(--font-sans);color:var(--text-secondary)}',
  '.os-hero__caption{padding-top:8px}',
  '.os-hero__timeline{list-style:none;padding:8px 0 0;font:600 14px/18px var(--font-sans)}',
  '.os-hero__timeline li{padding:8px 0}',
  '.os-hero__link a,.os-hero__out{color:var(--brand-text);text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:0.18em}',
  '.os-hero__facts{margin-top:16px}',
  '.os-hero__facts dl{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.4fr);gap:0 16px}',
  '.os-hero__facts dt,.os-hero__facts dd{padding:12px 0}',
  '.os-hero__facts dt{color:var(--text-secondary)}',
  '.os-hero__facts dd{font-weight:600;text-align:right}',
  '.os-hero__out{display:block;font:600 12px/16px var(--font-sans);color:var(--text-secondary);text-align:right}',
  '.os-hero__group{display:block;font:600 12px/16px var(--font-sans);color:var(--text-secondary)}',
  '.os-hero__names{list-style:none;padding:0}',
  '.os-hero__names li{padding-top:4px}',
  '.os-hero__names+.os-hero__group,.os-hero__more>.os-hero__group{padding-top:8px}',
  '.os-hero__more summary{display:flex;align-items:center;justify-content:flex-end;min-height:44px;color:var(--brand-text);cursor:pointer}',
  '.os-hero__more summary::before{content:"+";padding-right:.35em}.os-hero__more[open] summary::before{content:"\\2212"}',
  '.os-hero__more summary:focus-visible{outline:3px solid var(--focus-ring);outline-offset:2px}',
  '.os-hero__note{padding-top:12px;font:600 14px/18px var(--font-sans)}',
  'body{margin:0}',
  '@media (scripting:none){body{overflow:auto}}',
  '#os-hero{position:relative;z-index:1}',
  '#os-hero~#root{position:absolute;top:0;left:0;width:100%;height:100%;z-index:0}',
];

/** The classes the server writes on the hero's elements. */
const PUBLIC_HERO_SELECTORS = [
  '#os-hero',
  '.os-hero__media',
  '.os-hero__media--card',
  '.os-hero__media--photo',
  '.os-hero__credit',
  '.os-hero__photo',
  '.os-hero__avatar',
  '.os-hero__title',
  '.os-hero__subtitle',
  '.os-hero__author',
  '.os-hero__caption',
  '.os-hero__timeline',
  '.os-hero__link',
  '.os-hero__out',
  '.os-hero__facts',
  '.os-hero__group',
  '.os-hero__names',
  '.os-hero__more',
  '.os-hero__note',
];

/** What stands between the custom properties and the hero's own rules: the bar over it, and the app under it. */
const OVER_PUBLIC_HERO = [...appBarRules({ states: true }), '#os-hero~#root{visibility:hidden}'];

/** The hero stylesheet after its custom properties and the bar over it. */
function publicHeroRules(): string {
  return PUBLIC_HERO_CSS.slice([tokensCss(), ...OVER_PUBLIC_HERO, ''].join('\n').length);
}

/** Every stop color of every linear gradient, in both themes. */
const GRADIENT_STOPS = (['light', 'dark'] as const).flatMap((theme) =>
  Object.values(gradient[theme]).flatMap((token) =>
    token.kind === 'linear' ? token.stops.map(([stop]) => stop) : [],
  ),
);

/** What the document page stylesheet opens with: the font faces, then the custom properties. */
const DOCUMENT_PAGE_HEAD = `${FONT_FACE_CSS}\n${tokensCss()}\n`;

/** The document page stylesheet after its font faces and custom properties. */
function documentPageRules(): string {
  return DOCUMENT_PAGE_CSS.slice(DOCUMENT_PAGE_HEAD.length);
}

/** The value of one declaration of a `selector{name:value;...}` rule, or undefined when it has none. */
function declarationValue(ruleText: string, name: string): string | undefined {
  const body = /\{(.*)\}$/.exec(ruleText)?.[1] ?? '';
  const declaration = body.split(';').find((part) => part.startsWith(`${name}:`));
  return declaration?.slice(name.length + 1);
}

/** The `--name:value` declarations of one `:root{...}` block. */
function declarations(block: string): Map<string, string> {
  const body = /:root\{([^}]*)\}/.exec(block)?.[1];
  if (body === undefined) {
    throw new Error(`no :root block in ${block}`);
  }
  const out = new Map<string, string>();
  for (const part of body.split(';')) {
    const match = /^--([a-z-]+):(.*)$/.exec(part);
    if (match?.[1] !== undefined && match[2] !== undefined) {
      out.set(match[1], match[2]);
    }
  }
  return out;
}

function camelCase(name: string): string {
  return name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

function count(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

/** Declarations of `color-scheme`, not the media feature `prefers-color-scheme` that contains the same text. */
function declarationsOf(text: string, declaration: string): number {
  return text
    .split(declaration)
    .filter((_, index, parts) => index > 0 && !(parts[index - 1] ?? '').endsWith('-')).length;
}

/** The properties that do not change with the theme, written once in the light block. */
const THEME_FREE = /^(font-|radius-|elevation-|glow-)/;

describe('server CSS from tokens', () => {
  it('FONT_FACE_CSS is the twelve rules: four faces, four fallback faces, four per-file names', () => {
    expect(FONT_FACE_CSS.split('\n')).toEqual(FONT_FACE_LINES);
  });

  it('SHELL_CSS is the fonts, the ground, the focus rule, the filled-in field and the scrollbar rules', () => {
    expect(SHELL_CSS.startsWith(FONT_FACE_CSS)).toBe(true);
    expect(SHELL_CSS.slice(FONT_FACE_CSS.length).trim().split('\n')).toEqual([
      'html,body{background-color:#F6F7FC}',
      '@media (prefers-color-scheme:dark){html,body{background-color:#0C0F24}}',
      ':focus:not(:focus-visible){outline:none!important}',
      'html[data-focus=pointer] :focus{outline:none!important}',
      ':where(:autofill){transition:background-color 86400s,color 86400s;-webkit-text-fill-color:var(--field-text);caret-color:var(--field-text)}',
      '*{scrollbar-width:none}',
      '*::-webkit-scrollbar{display:none}',
    ]);
  });

  it('no scroller of the app or of a server page shows a scrollbar', () => {
    // Every element, by the standard property and by the pseudo-element an older WebKit reads.
    expect(NO_SCROLLBAR_CSS.split('\n')).toEqual([
      '*{scrollbar-width:none}',
      '*::-webkit-scrollbar{display:none}',
    ]);
    // The app's shell, which the public pages are written into, and the document pages.
    for (const css of [SHELL_CSS, DOCUMENT_PAGE_CSS]) {
      const lines = css.split('\n');
      for (const rule of NO_SCROLLBAR_CSS.split('\n')) {
        expect(lines.filter((line) => line === rule)).toHaveLength(1);
      }
      // Nothing after them gives a scrollbar back.
      expect(css).not.toMatch(/scrollbar-width:(?!none)/);
      expect(css).not.toMatch(/scrollbar-gutter/);
    }
  });

  it("the shell's ground is each theme's bg token", () => {
    expect(SHELL_CSS).toContain(`html,body{background-color:${color.light.bg}}`);
    expect(SHELL_CSS).toContain(
      `@media (prefers-color-scheme:dark){html,body{background-color:${color.dark.bg}}}`,
    );
  });

  it('tokensCss matches its published output', () => {
    expect(tokensCss()).toBe(TOKENS_CSS_LINES.join('\n'));
  });

  it('tokensCss round-trips the tokens', () => {
    const [lightLine, darkLine] = tokensCss().split('\n');
    const blocks: [ThemeName, string | undefined][] = [
      ['light', lightLine],
      ['dark', darkLine],
    ];
    for (const [theme, line] of blocks) {
      const parsed = declarations(line ?? '');
      const colorNames = [...parsed.keys()].filter(
        (name) => !THEME_FREE.test(name) && !/^(gradient|shadow)-/.test(name),
      );
      expect(colorNames.length).toBe(28);
      for (const name of colorNames) {
        const key = camelCase(name);
        expect(Object.hasOwn(color[theme], key), `${theme} --${name}`).toBe(true);
        expect(parsed.get(name), `${theme} --${name}`).toBe(
          color[theme][key as keyof (typeof color)[ThemeName]], // checked by hasOwn just above
        );
      }
    }
    const light = declarations(lightLine ?? '');
    // The CSS stack is the token's stack with the spaces after its commas removed.
    expect(light.get('font-sans')?.split(',')).toEqual(FONT_STACKS.sans.split(', '));
    expect(light.has('font-mono')).toBe(false);
    for (const name of ['small', 'tile', 'control', 'row', 'card', 'hero', 'full'] as const) {
      expect(light.get(`radius-${name}`), name).toBe(`${String(radius[name])}px`);
    }
  });

  it('tokensCss emits the gradient, glow, shadow and elevation variables for both themes', () => {
    const [lightLine, darkLine] = tokensCss().split('\n');
    const blocks: [ThemeName, string | undefined][] = [
      ['light', lightLine],
      ['dark', darkLine],
    ];
    for (const [theme, line] of blocks) {
      const parsed = declarations(line ?? '');
      for (const name of ['hero', 'featured', 'ring', 'progress-card']) {
        expect(parsed.get(`gradient-${name}`), `${theme} gradient-${name}`).toMatch(
          /^linear-gradient\(\d+deg,#[0-9A-F]{6} \d+%(,#[0-9A-F]{6} \d+%)+\)$/,
        );
      }
      for (const name of ['row', 'card', 'overlay', 'brand', 'run', 'featured'] as const) {
        const layers = shadow[theme][name];
        expect(parsed.get(`shadow-${name}`), `${theme} shadow-${name}`).toBe(
          layers
            .map((layer) =>
              layer
                .map((part) =>
                  typeof part === 'number' ? (part === 0 ? '0' : `${String(part)}px`) : part,
                )
                .join(' '),
            )
            .join(','),
        );
      }
    }
    // Elevation and the glows do not change with the theme: the light block holds them for both.
    const light = declarations(lightLine ?? '');
    const dark = declarations(darkLine ?? '');
    for (const [step, name] of Object.entries(elevation)) {
      expect(light.get(`elevation-${step}`), step).toBe(
        name === 'none' ? 'none' : `var(--shadow-${name})`,
      );
      expect(dark.has(`elevation-${step}`), step).toBe(false);
    }
    expect(light.get('glow-coral')).toBe(
      'radial-gradient(circle,rgba(255,106,92,0.9) 0%,rgba(255,106,92,0) 68%)',
    );
    expect(light.get('glow-sky')).toBe(
      'radial-gradient(circle,rgba(110,215,255,0.45) 0%,rgba(110,215,255,0) 70%)',
    );
    expect(light.get('glow-coral')).toContain(String(glow.coral.peak));
    expect(dark.has('glow-coral')).toBe(false);
  });

  it('both themes are present', () => {
    for (const css of [tokensCss(), DOCUMENT_PAGE_CSS]) {
      expect(declarationsOf(css, 'color-scheme:light')).toBe(1);
      expect(declarationsOf(css, 'color-scheme:dark')).toBe(1);
      expect(count(css, '@media (prefers-color-scheme:dark)')).toBe(1);
    }
    expect(DOCUMENT_PAGE_CSS).toContain(':root{color-scheme:light;');
    expect(DOCUMENT_PAGE_CSS).toContain('@media (prefers-color-scheme:dark)');
  });

  it('every hex color is a token value', () => {
    const tokenValues = new Set([
      ...Object.values(color.light),
      ...Object.values(color.dark),
      ...Object.values(fixed).flat(),
      ...GRADIENT_STOPS,
      ...Object.values(issue).flatMap((one) => Object.values(one)),
      ...Object.values(level).flatMap((one) => Object.values(one)),
      ...landingNight.stops.map(([ink]) => ink),
    ]);
    const sources = [
      tokensCss(),
      DOCUMENT_PAGE_CSS,
      PUBLIC_HERO_CSS,
      EXPLORE_HERO_CSS,
      LANDING_HERO_CSS,
      LIST_HERO_CSS,
      SIGN_IN_HERO_CSS,
      OFFICE_HERO_CSS,
      PAGE_HERO_CSS,
      ...Object.values(EMAIL_STYLES),
    ];
    let seen = 0;
    for (const source of sources) {
      for (const match of source.matchAll(/#[0-9A-Fa-f]{6}\b/g)) {
        seen += 1;
        expect(tokenValues.has(match[0]), match[0]).toBe(true);
      }
    }
    expect(seen).toBeGreaterThan(0);
  });

  it('document page stylesheet starts with the fonts and the tokens', () => {
    expect(DOCUMENT_PAGE_CSS.startsWith(DOCUMENT_PAGE_HEAD)).toBe(true);
    const headLines = [...FONT_FACE_LINES, ...TOKENS_CSS_LINES];
    expect(DOCUMENT_PAGE_CSS.split('\n').slice(0, headLines.length)).toEqual(headLines);
  });

  it('document page rules equal the contract text', () => {
    expect(DOCUMENT_PAGE_RULE_LINES.length).toBe(57);
    expect(DOCUMENT_PAGE_CSS.startsWith(DOCUMENT_PAGE_HEAD)).toBe(true);
    expect(documentPageRules().split('\n')).toEqual(DOCUMENT_PAGE_RULE_LINES);
    expect(documentPageRules()).toBe(DOCUMENT_PAGE_RULE_LINES.join('\n'));
  });

  it('document page stylesheet has no stray hex color', () => {
    const themeValues = new Set([
      ...Object.values(color.light),
      ...Object.values(color.dark),
      ...GRADIENT_STOPS,
    ]);
    const found = [...DOCUMENT_PAGE_CSS.matchAll(/#[0-9A-Za-z]+/g)].map((match) => match[0]);
    expect(found.length).toBeGreaterThan(0);
    for (const value of found) {
      expect(themeValues.has(value), value).toBe(true);
    }
    // The rules name colors only through the custom properties.
    expect(documentPageRules()).not.toMatch(/#|rgba?\(|hsla?\(/);
  });

  it('document page rules use only declared custom properties', () => {
    const [lightLine, darkLine] = tokensCss().split('\n');
    const light = declarations(lightLine ?? '');
    const dark = declarations(darkLine ?? '');
    const used = new Set(
      [...documentPageRules().matchAll(/var\(--([a-z-]+)\)/g)].map((match) => match[1] ?? ''),
    );
    expect(used.size).toBeGreaterThan(0);
    expect(count(documentPageRules(), 'var(')).toBe(count(documentPageRules(), 'var(--'));
    for (const name of used) {
      expect(light.has(name), `--${name}`).toBe(true);
      if (!THEME_FREE.test(name)) {
        expect(dark.has(name), `dark --${name}`).toBe(true);
      }
    }
  });

  it('PUBLIC_HERO_CSS hex colors are tokens', () => {
    const themeValues = new Set([
      ...Object.values(color.light),
      ...Object.values(color.dark),
      ...GRADIENT_STOPS,
    ]);
    const found = [...PUBLIC_HERO_CSS.matchAll(/#[0-9A-Fa-f]{6}\b/g)].map((match) => match[0]);
    expect(found.length).toBeGreaterThan(0);
    for (const value of found) {
      expect(themeValues.has(value), value).toBe(true);
    }
    // The rules name colors only through the custom properties.
    expect(publicHeroRules()).not.toMatch(/#[0-9A-Fa-f]{3,8}\b|rgba?\(|hsla?\(/);
  });

  it('EXPLORE_HERO_CSS hides the app beneath the view, and draws its controls as ones that answer', () => {
    const ruleOf = (selector: string): string => {
      const line = EXPLORE_HERO_CSS.split('\n').find((one) => one.startsWith(`${selector}{`));
      return line ?? '';
    };
    expect(EXPLORE_HERO_CSS).toContain('#os-hero~#root{visibility:hidden}');
    for (const selector of ['.os-explore__field', '.os-explore__button', '.os-explore__zip']) {
      expect(ruleOf(selector), selector).toContain('background:var(--surface)');
      expect(ruleOf(selector), selector).not.toContain('cursor:default');
    }
    expect(ruleOf('.os-explore__go')).toContain('background:var(--brand)');
    // Each has the look of a press while it waits for the app.
    const pressed = EXPLORE_HERO_CSS.split('\n').filter((one) =>
      one.includes('[data-os-pressed]){'),
    );
    for (const block of ['button', 'near', 'view', 'issues-all', 'go']) {
      expect(
        pressed.some((line) => line.includes(`.os-explore__${block}`)),
        block,
      ).toBe(true);
    }
  });

  it('EXPLORE_HERO_CSS has the heading of the topics and All topics on one row, as the app does', () => {
    const rules = EXPLORE_HERO_CSS.slice(tokensCss().length + 1);
    // Its place in the text is after the topics: without one of its own it would take a third row.
    expect(rules).toMatch(/\.os-explore__issues-all\{[^}]*grid-area:1\/2[;}]/);
    expect(rules).toMatch(/\.os-explore__topics\{[^}]*grid-column:1\/-1/);
  });

  it('sets each row of tiles on the whole pixel the app sets it on', () => {
    const gaps = [
      ...EXPLORE_HERO_CSS.matchAll(
        /row-gap:calc\(round\(62\.5vw - ([\d.]+)px \+ (\d+)px,1px\) - 62\.5vw \+ \1px\)/g,
      ),
    ].map(([, taken, between]) => [Number(taken), Number(between)] as const);
    expect(gaps).toHaveLength(2);
    // Edge to edge two pixels apart, then in the gutters.
    for (const [index, [side, between]] of (
      [
        [0, space.pip],
        [gutter.regular, space.x2],
      ] as const
    ).entries()) {
      for (const width of [360, 375, 390, 393, 412, 430, 599]) {
        const tile = ((width - 2 * side - between) / 2) * (5 / 4);
        const [taken = NaN, gap = NaN] = gaps[index] ?? [];
        expect(gap).toBe(between);
        expect(0.625 * width - taken, String(width)).toBeCloseTo(tile, 6);
      }
    }
  });

  it('has no more words side by side on a phone than the app has in the same window', () => {
    const under = (width: number, rules: string): string =>
      `@media not all and (min-width:${px(width)}){${rules}`;
    expect(EXPLORE_HERO_CSS).toContain(
      under(wordsFrom.visitorName, '.os-frame__bar .os-frame__name{display:none}'),
    );
    expect(EXPLORE_HERO_CSS).toContain(
      under(wordsFrom.exploreModes, '.os-explore__view span{display:none}'),
    );
    expect(EXPLORE_HERO_CSS).toContain(
      under(wordsFrom.exploreHeading, '.os-explore__issues-name{position:absolute;'),
    );
    // The bar over the page keeps its line for readers, and its tabs take the smaller step of their words.
    for (const sheet of [EXPLORE_HERO_CSS, PAGE_HERO_CSS, OFFICE_HERO_CSS]) {
      expect(sheet).toContain(
        under(
          wordsFrom.appBarLine,
          `.os-app-bar__line{position:absolute;width:${px(rule.hairline)};`,
        ),
      );
    }
    expect(EXPLORE_HERO_CSS).toContain(
      under(wordsFrom.tabWords, '.os-frame__tabs{padding-left:0;'),
    );
    // Why nobody can run, then Run itself, stand over the other two buttons of an office's bar.
    expect(OFFICE_HERO_CSS).toMatch(
      new RegExp(
        `min-width:${px(wordsFrom.wholeLabels)}\\)\\{[^\n]*bar3--line\\{flex-wrap:wrap\\}`,
      ),
    );
    expect(OFFICE_HERO_CSS).toContain(
      under(wordsFrom.officeRun, '.os-page__bar3:has(.os-page__follow){flex-wrap:wrap}'),
    );
    // The landing's button goes under its field, and its headings step down before a word breaks.
    expect(LANDING_HERO_CSS).toContain(
      under(wordsFrom.zipButton, '.os-landing__zip{flex-direction:column;'),
    );
    for (const heading of ['.os-landing__words h1', '.os-landing__step h2']) {
      expect(LANDING_HERO_CSS).toContain(under(wordsFrom.heroHeadline, `${heading}{font:`));
    }
    // A label never breaks in two lines, and a place gives way to its neighbors.
    for (const block of ['.os-frame__ways a', '.os-explore__issues-all', '.os-frame__tabs span']) {
      const line = EXPLORE_HERO_CSS.split('\n').find((one) => one.startsWith(`${block}{`));
      expect(line, block).toContain('white-space:nowrap');
    }
    expect(EXPLORE_HERO_CSS).toMatch(/\.os-frame__tabs a\{[^}]*min-width:0;/);
  });

  it('a link over a drawing takes the whole card, and its ring is one the card does not cut off', () => {
    for (const [css, card, ring, gaps] of [
      // Inside where the cells touch the window's edges, round the cell where they have room.
      [EXPLORE_HERO_CSS, '.os-explore__cell', '--focus-ring', [-rule.focus, rule.focusGap]],
      [LANDING_HERO_CSS, '.os-landing__card', '--on-hero', [rule.focusGap]],
    ] as const) {
      const rules = css.replace(/[{}]/gu, (one) => `${one}\n`).split('\n');
      const after = (selector: string): string[] =>
        rules.flatMap((line, index) => (line === `${selector}{` ? [rules[index + 1] ?? ''] : []));
      expect(after(`${card} a`), card).toEqual(['position:absolute;inset:0}']);
      expect(after(card)[0], card).toContain('position:relative;');
      const focused = after(`#os-hero ${card}:has(a:focus-visible)`);
      expect(focused[0], card).toContain(`outline:${px(rule.focus)} solid var(${ring});`);
      expect(
        focused.map((line) => /outline-offset:([^;}]+)/u.exec(line)?.[1]),
        card,
      ).toEqual(gaps.map((gap) => px(gap)));
    }
  });

  it.each([
    ['EXPLORE_HERO_CSS', EXPLORE_HERO_CSS],
    ['LIST_HERO_CSS', LIST_HERO_CSS],
  ])('%s declares what it uses in both themes and hands over as the other heroes do', (_, css) => {
    expect(css.startsWith(tokensCss())).toBe(true);
    const rules = css.slice(tokensCss().length + 1);
    for (const [, name] of rules.matchAll(/var\((--[\w-]+)\)/g)) {
      expect(css, name).toContain(`${name ?? ''}:`);
    }
    const [light, dark] = rules.split('\n');
    const named = (line = ''): string[] =>
      [...line.matchAll(/(--[\w-]+):/g)].map(([, n]) => n ?? '');
    expect(named(light).length).toBeGreaterThan(0);
    expect(named(dark)).toEqual(named(light));
    const handOver = publicHeroRules().split('\n').slice(-4);
    expect(rules).toContain(handOver.join('\n'));
    // The bar the server may write above the app stands above this view too.
    expect(rules).toContain(`#os-hero[data-app-bar]{--bar:${String(size.getAppBar)}px}`);
  });

  it('every page that keeps the announcement bar its place draws it there, and the landing does not', () => {
    const sheets = [
      EXPLORE_HERO_CSS,
      LIST_HERO_CSS,
      SIGN_IN_HERO_CSS,
      PAGE_HERO_CSS,
      OFFICE_HERO_CSS,
      PUBLIC_HERO_CSS,
    ];
    const rules = appBarRules().join('\n');
    const bar = rules.split('\n').find((line) => line.startsWith('.os-app-bar{')) ?? '';
    expect(declarationValue(bar, 'height')).toBe(px(size.getAppBar));
    expect(declarationValue(bar, 'position')).toBe('fixed');
    for (const sheet of sheets) {
      expect(sheet).toContain('#os-hero[data-app-bar]{');
      expect(sheet).toContain(rules);
      for (const [, name] of rules.matchAll(/var\((--[\w-]+)\)/g)) {
        expect(sheet, name).toContain(`${name ?? ''}:`);
      }
      // The app's own bar is there under the view: it is read once.
      expect(sheet).toContain('#os-hero~#root{visibility:hidden}');
    }
    expect(LANDING_HERO_CSS).not.toContain('.os-app-bar');
    // Closed, and without scripts, it is not there, whatever else says how it is laid out.
    expect(rules).toContain('.os-app-bar[hidden]{display:none}');
    expect(rules).toContain('@media (scripting:none){.os-app-bar{display:none}}');
  });

  it('PUBLIC_HERO_CSS starts with the token properties', () => {
    expect(PUBLIC_HERO_CSS.startsWith(tokensCss())).toBe(true);
    expect(PUBLIC_HERO_CSS.split('\n').slice(0, TOKENS_CSS_LINES.length)).toEqual(TOKENS_CSS_LINES);
    expect(PUBLIC_HERO_CSS).toContain(':root{color-scheme:light;');
    expect(PUBLIC_HERO_CSS).toContain('@media (prefers-color-scheme:dark)');
    expect(declarationsOf(PUBLIC_HERO_CSS, 'color-scheme:light')).toBe(1);
    expect(declarationsOf(PUBLIC_HERO_CSS, 'color-scheme:dark')).toBe(1);
  });

  it('PUBLIC_HERO_CSS is the hero stylesheet, exactly', () => {
    expect(PUBLIC_HERO_RULE_LINES.length).toBe(41);
    expect(publicHeroRules().split('\n')).toEqual(PUBLIC_HERO_RULE_LINES);
    // Joined as the document page joins its parts: one line feed between the properties and each rule.
    expect(PUBLIC_HERO_CSS).toBe(
      [tokensCss(), ...OVER_PUBLIC_HERO, ...PUBLIC_HERO_RULE_LINES].join('\n'),
    );
    expect(DOCUMENT_PAGE_CSS).toBe(
      [FONT_FACE_CSS, tokensCss(), ...DOCUMENT_PAGE_RULE_LINES].join('\n'),
    );
  });

  it('PUBLIC_HERO_CSS styles every hero class', () => {
    for (const selector of PUBLIC_HERO_SELECTORS) {
      const styled = publicHeroRules()
        .split('\n')
        .some((line) => new RegExp(`(^|[{,])${selector.replace('.', '\\.')}[ ,{>:]`).test(line));
      expect(styled, selector).toBe(true);
    }
    // Every class the stylesheet names is one of the hero's.
    const named = new Set(
      [...publicHeroRules().matchAll(/\.os-hero__[a-z-]+/g)].map((match) => match[0]),
    );
    for (const name of named) {
      expect(PUBLIC_HERO_SELECTORS, name).toContain(name);
    }
  });

  it('PUBLIC_HERO_CSS loads nothing', () => {
    expect(PUBLIC_HERO_CSS).not.toContain('@import');
    expect(PUBLIC_HERO_CSS).not.toContain('url(');
    expect(PUBLIC_HERO_CSS).not.toContain('@font-face');
  });

  it('PUBLIC_HERO_CSS uses only declared custom properties', () => {
    const [lightLine, darkLine] = tokensCss().split('\n');
    const light = declarations(lightLine ?? '');
    const dark = declarations(darkLine ?? '');
    const used = new Set(
      [...publicHeroRules().matchAll(/var\(--([a-z-]+)\)/g)].map((match) => match[1] ?? ''),
    );
    expect(used.size).toBeGreaterThan(0);
    expect(count(publicHeroRules(), 'var(')).toBe(count(publicHeroRules(), 'var(--'));
    for (const name of used) {
      expect(light.has(name), `--${name}`).toBe(true);
      if (!THEME_FREE.test(name)) {
        expect(dark.has(name), `dark --${name}`).toBe(true);
      }
    }
    // Run red is the Run control's alone: nothing of the hero takes it.
    expect(publicHeroRules()).not.toContain('var(--accent)');
  });

  it('the hero stays in the flow, over the app root in the box the root keeps after it', () => {
    const rules = publicHeroRules().split('\n');
    // The hero is never taken out of the page's flow: without the app it is the page.
    const hero = rules.filter((line) => line.startsWith('#os-hero{'));
    for (const line of hero) {
      expect(declarationValue(line, 'position') ?? 'static', line).not.toMatch(/absolute|fixed/);
    }
    expect(rules).toContain('#os-hero{position:relative;z-index:1}');
    // While the hero is there the app root sits under it, at the viewport's top left corner and
    // the viewport's size: the box it has in the flow once the hero is gone and the body has no margin.
    const root = rules.find((line) => line.startsWith('#os-hero~#root{'));
    expect(root).toBeDefined();
    expect(declarationValue(root ?? '', 'position')).toBe('absolute');
    expect(declarationValue(root ?? '', 'top')).toBe('0');
    expect(declarationValue(root ?? '', 'left')).toBe('0');
    expect(declarationValue(root ?? '', 'width')).toBe('100%');
    expect(declarationValue(root ?? '', 'height')).toBe('100%');
    expect(Number(declarationValue(root ?? '', 'z-index'))).toBeLessThan(1);
    expect(rules).toContain('body{margin:0}');
    // With scripting off nothing removes the hero, so the page scrolls to show all of it.
    expect(rules).toContain('@media (scripting:none){body{overflow:auto}}');
  });

  it('the hero band is the app bar, under the announcement bar where the page has one', () => {
    const band = size.appBar + space.x4;
    expect(band).toBe(64);
    expect(PUBLIC_HERO_CSS).toContain(
      `padding:${String(band)}px ${String(gutter.narrow)}px ${String(space.x6)}px`,
    );
    expect(publicHeroRules().split('\n')).toContain(
      `#os-hero[data-app-bar]{padding-top:${String(size.getAppBar + band)}px}`,
    );
    // The column at expanded starts where the app's page block does: right of the rail, centered in the rest.
    expect(PUBLIC_HERO_CSS).toContain(
      `padding-left:calc(${String(size.rail)}px + max(${String(gutter.regular)}px,(100vw - ${String(size.rail)}px - ${String(size.pageBlock)}px)/2))`,
    );
  });

  it('the submit button is cobalt with a white label, never Run red', () => {
    const button = DOCUMENT_PAGE_CSS.split('\n').find((line) => line.startsWith('button{'));
    expect(button).toBeDefined();
    expect(declarationValue(button ?? '', 'background')).toBe('var(--brand)');
    expect(declarationValue(button ?? '', 'color')).toBe('var(--on-brand)');
    expect(DOCUMENT_PAGE_CSS).not.toContain('var(--accent)');
  });

  it("EMAIL_STYLES has the layout's members", () => {
    expect(Object.keys(EMAIL_STYLES).sort()).toEqual(
      [
        'body',
        'button',
        'code',
        'container',
        'footer',
        'heading',
        'link',
        'lockup',
        'markDisc',
        'markDot',
        'markInnerDisc',
        'markInnerRing',
        'markRing',
        'name',
        'paragraph',
        'rule',
      ].sort(),
    );
    expect(EMAIL_STYLES.body).toContain(fixed.emailBg);
    expect(EMAIL_STYLES.body).toContain(fixed.ink);
    // The logo's mark: cobalt circles, parted by rings in the email's own ground.
    for (const disc of ['markDisc', 'markInnerDisc', 'markDot'] as const) {
      expect(EMAIL_STYLES[disc]).toContain(`background:${fixed.cobalt}`);
    }
    for (const ring of ['markRing', 'markInnerRing'] as const) {
      expect(EMAIL_STYLES[ring]).toContain(`background:${fixed.emailBg}`);
    }
    // One cobalt button with a white label; no mono anywhere.
    expect(EMAIL_STYLES.button).toContain(`background:${color.light.brand}`);
    expect(EMAIL_STYLES.button).toContain(`color:${color.light.onBrand}`);
    expect(Object.values(EMAIL_STYLES).join(';')).not.toMatch(/monospace|Menlo/);
    expect(EMAIL_STYLES.code).toContain('font-variant-numeric:tabular-nums');
  });

  it('FONT_FACE_CSS declares four faces with their fallback faces', () => {
    const lines = FONT_FACE_CSS.split('\n');
    expect(lines.filter((line) => line.includes('font-family:"Plus Jakarta Sans";'))).toHaveLength(
      4,
    );
    expect(
      lines.filter((line) => line.includes('font-family:"Plus Jakarta Sans Fallback";')),
    ).toHaveLength(4);
    expect(
      lines.filter((line) => /font-family:"PlusJakartaSans-[A-Za-z]+";/.test(line)),
    ).toHaveLength(4);
  });

  it('document pages keep 44-point targets', () => {
    expect(size.target).toBe(44);
    const rules = documentPageRules();
    expect(rules).toContain('footer a{color:var(--text-secondary);min-height:44px');
    expect(rules).toContain('button{min-height:44px');
    // The header's link home and a radio's or a checkbox's row are targets too.
    const home = rules.split('\n').find((line) => line.startsWith('header a{'));
    expect(declarationValue(home ?? '', 'min-height')).toBe(`${String(size.target)}px`);
    const choice = rules
      .split('\n')
      .find((line) => line.startsWith('label:has(input[type=checkbox])'));
    expect(declarationValue(choice ?? '', 'min-height')).toBe(`${String(size.target)}px`);
  });

  it('document pages draw a checkbox and a radio from the tokens, not as the browser does', () => {
    const lines = documentPageRules().split('\n');
    const box = lines.find((line) => line.startsWith('input[type=checkbox],input[type=radio]{'));
    expect(declarationValue(box ?? '', 'appearance')).toBe('none');
    // The browser's own margin would set the control off the column's edge.
    expect(declarationValue(box ?? '', 'margin')).toBe('0');
    const dot = lines.find((line) => line.startsWith('input[type=radio]:checked::before{'));
    expect(declarationValue(dot ?? '', 'width')).toBe(`${String(size.radioDot)}px`);
    // A forced palette drops the fills, so the browser draws the controls there.
    expect(documentPageRules()).toContain('@media (forced-colors:active)');
  });

  it('a choice with no answer marks its radios and draws no box around them', () => {
    const lines = documentPageRules().split('\n');
    expect(lines).toContain(
      '[role=radiogroup][aria-invalid=true] input{border-color:var(--danger)}',
    );
    expect(lines.some((line) => line.startsWith('[aria-invalid=true]{'))).toBe(false);
  });

  it('document pages show the focus ring', () => {
    // The ring's width and its gap are the tokens' (06a section 2.8).
    expect(rule.focus).toBe(3);
    expect(rule.focusGap).toBe(2);
    const ring = ':focus-visible{outline:3px solid var(--focus-ring);outline-offset:2px}';
    expect(documentPageRules().split('\n')).toContain(ring);
    // No later rule takes the outline away.
    expect(documentPageRules()).not.toMatch(/outline:(0|none)/);
    expect(count(documentPageRules(), 'outline:')).toBe(1);
  });

  it('the submit button is cobalt', () => {
    const button = documentPageRules()
      .split('\n')
      .find((line) => line.startsWith('button{'));
    expect(button).toBeDefined();
    expect(declarationValue(button ?? '', 'background')).toBe('var(--brand)');
    // Run red is declared with the other properties and used by no rule of either stylesheet.
    expect(tokensCss()).toContain('--accent:');
    expect(documentPageRules()).not.toContain('--accent');
    expect(publicHeroRules()).not.toContain('--accent');
  });

  it('the views the app draws again keep the space at the end of a line, as its texts do', () => {
    for (const css of [
      EXPLORE_HERO_CSS,
      LANDING_HERO_CSS,
      LIST_HERO_CSS,
      SIGN_IN_HERO_CSS,
      OFFICE_HERO_CSS,
      PAGE_HERO_CSS,
    ]) {
      const view = css.split('\n').find((line) => line.startsWith('#os-hero{box-sizing'));
      expect(declarationValue(view ?? '', 'white-space')).toBe('pre-wrap');
    }
  });

  it('the buttons of the landing keep room over and under larger words, as the app has it', () => {
    const rules = LANDING_HERO_CSS.replace(/\}/gu, '}\n').split('\n');
    for (const [start, sides] of [
      ['.os-landing__nav a{', space.x3],
      ['.os-landing__go{', space.x6],
    ] as const) {
      const button = rules.find((line) => line.startsWith(start));
      expect(declarationValue(button ?? '', 'padding')).toBe(`${px(space.x2)} ${px(sides)}`);
    }
  });

  it('the ways in at the top of the landing have three ranks at every width', () => {
    const rules = LANDING_HERO_CSS.split('\n');
    // Before any rule for a wider window: the phone has them too.
    const narrow = rules.slice(
      0,
      rules.findIndex((line) => line.startsWith('@media (min-width')),
    );
    const ranks = narrow.find((line) => line.includes('.os-landing__nav a:first-child{')) ?? '';
    const [words, edge, filled] = ranks.replace(/\}/gu, '}\n').split('\n');
    expect(declarationValue(words ?? '', 'border')).toBe('0');
    expect(declarationValue(edge ?? '', 'border-color')).toBe('currentColor');
    expect(declarationValue(filled ?? '', 'background')).toBe('var(--on-hero)');
    const all = narrow.find((line) => line.includes('.os-landing__nav a{')) ?? '';
    expect(all).not.toContain('background');
    // What is drawn is lower than a target, which reaches over and under it.
    expect(all).toContain(`inset:${px((size.buttonSmall - size.target) / 2)} 0`);
  });

  it('the hero reserves the app bar', () => {
    expect(PUBLIC_HERO_CSS).toContain('padding:64px 16px 24px');
    expect(PUBLIC_HERO_CSS).toContain('.os-hero__media--card{aspect-ratio:4/5}');
    // The band is the hero's own top padding, so nothing of it stands under the bar.
    const hero = publicHeroRules()
      .split('\n')
      .find((line) => line.startsWith('#os-hero{box-sizing'));
    expect(declarationValue(hero ?? '', 'padding')).toBe('64px 16px 24px');
  });
});
