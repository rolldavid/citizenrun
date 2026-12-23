import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const TurnLeftIcon: IconComponent = (props) =>
  drawIcon({ d: 'M5.5 12a6.5 6.5 0 1 0 2-4.7M7 3.5v4h4', filled: false }, props);
