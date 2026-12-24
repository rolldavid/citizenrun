import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const ArrowLeftIcon: IconComponent = (props) =>
  drawIcon({ d: 'M11 6l-6 6 6 6M5 12h14', filled: false }, props);
