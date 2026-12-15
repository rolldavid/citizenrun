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
  /** Web: keeps the document's `theme-color` meta tag equal to `color`. Phones: renders nothing (D-820). */
  ThemeColor: ComponentType<ThemeColorProps>;
  /** Web: keeps the document's title equal to `children`. Phones: renders nothing (D-821). */
  Title: ComponentType<TitleProps>;
  /**
   * Web: keeps only the topmost open modal marked as one. A modal another modal covers loses
   * `aria-modal` and is `inert` until it is on top again. Phones: renders nothing; the system's
   * modal stack does this.
   */
  ModalLayer: ComponentType<ModalLayerProps>;
}
