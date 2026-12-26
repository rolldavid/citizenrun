import type { HostInstance, ScrollViewInstance } from 'react-native';

/** Where a control stands on the glass, and what a scroll area shows of its content there. */
type Place = {
  /** How far down the content is scrolled, and how much of it is in view. */
  offset: number;
  height: number;
  /** The control's upper edge over the area's, negative above it, and its height. */
  top: number;
  tall: number;
};

/** Measures `control` in `area`. It answers nothing while one of them is not on the glass. */
export function placeInScroll(
  control: HostInstance,
  area: ScrollViewInstance,
  then: (place: Place) => void,
): void {
  const inner = area.getInnerViewRef();
  const outer = area.getNativeScrollRef();
  if (inner === null || outer === null) return;
  outer.measureInWindow((_x, areaTop, _width, height) => {
    inner.measureInWindow((_innerX, start) => {
      control.measureInWindow((_controlX, y, _controlWidth, tall) => {
        if (tall > 0) then({ offset: areaTop - start, height, top: y - areaTop, tall });
      });
    });
  });
}
