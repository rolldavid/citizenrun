import 'react-native-get-random-values';
import '@formatjs/intl-pluralrules/polyfill.js';
import '@formatjs/intl-pluralrules/locale-data/en.js';
import './src/lib/zod-config';
import 'expo-router/entry';
// Every page draws the root layout first. Read from here, the web build holds it in the first file and
// not in some sixty small ones, which were asked for only once the first had run.
import './app/_layout';
