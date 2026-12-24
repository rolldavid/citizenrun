import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const AlignRightIcon: IconComponent = (props) =>
  drawIcon({ d: 'M4 6h16M10 10.5h10M4 15h16M10 19.5h10', filled: false }, props);
