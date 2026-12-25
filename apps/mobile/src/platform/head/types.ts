import type { ComponentType } from 'react';

export type ThemeColorProps = {
  /** The ground of the current theme (`color.bg`). */
  color: string;
};

export type TitleProps = {
  /** The whole document title, already translated (`common:documentTitle` or a page meta builder's title). */
  children: string;
};

export type ModalLayerProps = {
  /** The ref given to the overlay's React Native `Modal`. */
  target: { readonly current: unknown };
  /** True while the `Modal` is shown (its `visible` prop). */
  visible: boolean;
};

export interface HeadModule {
  /** Exclude a fully covered, non-modal view from web focus until it is visible again. */
  CoveredView: ComponentType<Pick<ModalLayerProps, 'target'>>;
  /**
   * Web: while it is mounted, the open modal that holds `target` is out of the page, with the hold
   * the library has on the focus; then it is back as it was, and the focus is where it had it.
   * Phones: renders nothing.
   */
  HiddenLayer: ComponentType<Pick<ModalLayerProps, 'target'>>;
  /** Web: keeps the document's `theme-color` meta tag equal to `color`. Phones: renders nothing (D-820). */
  ThemeColor: ComponentType<ThemeColorProps>;
  /** Web: keeps the document's title equal to `children`. Phones: renders nothing (D-821). */
  Title: ComponentType<TitleProps>;
  /**
   * Web: the box the library draws around an open modal is no dialog, so the overlay's own frame is
   * the only one, and a modal another modal covers is `inert` until it is on top again. Phones:
   * renders nothing; the system's modal stack does this.
   */
  ModalLayer: ComponentType<ModalLayerProps>;
  /**
   * Web: true, for a page draws the letters that reach below the box of their text, and gives a line
   * the height of the tallest text in it. Phones: false: every line is as tall as the text's first
   * words ask, and the box cuts what is drawn outside it unless its text says otherwise.
   */
  readonly pageLines: boolean;
}
