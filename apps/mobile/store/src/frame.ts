// DS-store-assets: one capture framed for a store. The page's ground, one title line, then the
// capture at the frame's width less the gutters, running off the bottom edge where it is taller
// than the room left. No bezel, no rounding, no shadow, no second line, no logo.
import { gutter, rule, space } from '@citizenrun/shared';

/**
 * How many of a capture's own pixels the frame leaves out at its top, left and right. A simulator
 * screenshot carries a few pixels of its display's corner, which are no part of the screen.
 */
export const CAPTURE_TRIM = 4;

const px = (n: number): string => `${String(n)}px`;

function layoutCss(): string {
  return [
    'body{overflow:hidden;height:100vh}',
    `header{padding:${px(space.x12)} ${px(gutter.regular)} ${px(space.x6)}}`,
    // The keyline stands in the gutter, so the capture itself is as wide as the room between the gutters.
    `.shot{margin:0 ${px(gutter.regular - rule.hairline)};width:calc(100vw - ${px(2 * gutter.regular)});height:auto;object-view-box:inset(${px(CAPTURE_TRIM)} ${px(CAPTURE_TRIM)} 0 ${px(CAPTURE_TRIM)})}`,
  ].join('\n');
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * The frame follows the color scheme of the browser context that draws it: `theme` names the
 * scheme the capture was taken in, and the context must be set to the same one.
 */
export function frameHtml(input: {
  css: string;
  platform: 'ios' | 'android';
  theme: 'light' | 'dark';
  title: string;
  captureUrl: string;
}): string {
  return [
    '<!doctype html>',
    `<html lang="en" data-platform="${input.platform}" data-theme="${input.theme}"><head><meta charset="utf-8">`,
    `<style>${input.css}\n${layoutCss()}</style>`,
    '</head><body>',
    `<header><p class="title" data-testid="title">${escapeHtml(input.title)}</p></header>`,
    `<img class="shot" data-testid="shot" src="${escapeHtml(input.captureUrl)}" alt="">`,
    '</body></html>',
  ].join('\n');
}
