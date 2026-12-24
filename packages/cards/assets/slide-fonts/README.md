# Slide fonts

These five faces are for the text a person puts on a slide of a post, and for the font picker. The
interface and the card canvases never use them. Each is a static TTF file, for iOS and Android, and
a WOFF2 file, for the web. The web loads one only when a slide is edited.

## The faces

| Face                      | SHA-256 of the TTF                                                 | SHA-256 of the WOFF2                                               |
| ------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `InstrumentSerif-Regular` | `0c15858f5f7e29e72f74c458c4a70fcae21120d6a39efd2c057dafe766c1c345` | `d0f9d7be5a7158021045c46b31410219f242308c1fe38780e7836c0c5d9a911f` |
| `Anton-Regular`           | `a436434ae5f20a1094e6cfd29d59f34c457c36a67c2d172e74558bea477f73a9` | `a545760ebe6c05b2080081012a0e29e8dc30209a1b5f2140548f037dde857e23` |
| `SpaceMono-Bold`          | `2a43199979a05bf9ace10071844466ab70885e542a611c526f957082b77d7208` | `31c9ca6017f98430e8e2c54f2222cea694e71d15b94f167326505f8dd9e3f15b` |
| `CaveatBrush-Regular`     | `6d12a2facce866fe6c443c53ef683bc8f9c4d1b56f1879a9f2437eee16e32b23` | `f5ef5a79927bdab526999705b2925e12da7cec0a9cbe6e5425590ac6ae3430c8` |
| `ZillaSlab-Bold`          | `bb3da3f0b8b26133a66f5299867b55ea348830e50cab5f1cca9bf68d9a3977fe` | `1f5317a103cae0ee6eaf7715a9abdb53666511d3e4ab9623ee86dd3261675bdb` |

`SHA256SUMS` lists every font file and licence text of this folder, and is the check:
`shasum -a 256 -c SHA256SUMS` prints `OK` for each of them. The unit tests run the same check. The
files are never rebuilt or edited in place: a changed file needs a new `SLIDE_FONT_VERSION`.

## How they were made

Each face was made from its static source file with fontTools 4.68.0. It was subset to the
characters of the interface's own faces that it has, with its hinting and its layout tables left
out, so no engine kerns it or joins its letters and the same line has the same width everywhere.
Anton was scaled from 2048 to 1000 units per em. Then each glyph's overlapping contours were merged
with `removeOverlaps` (on skia-pathops 0.9.2) and the overlap flags were cleared. Each WOFF2 file was
written from its TTF. The build writes no timestamps, so it gives the same bytes on every run.

Instrument Serif, Caveat Brush and Zilla Slab have no Vietnamese letters. A device draws a character
that a face lacks in another font.

## The sources

All five come from https://github.com/google/fonts at commit
`ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9`. The checksum is the pin.

| Source file                   | Folder                | Version | SHA-256                                                            |
| ----------------------------- | --------------------- | ------- | ------------------------------------------------------------------ |
| `InstrumentSerif-Regular.ttf` | `ofl/instrumentserif` | 1.000   | `498efd461f6ddfcb7a111bf9a565709d2085d48201d501ead960d93e84ffbb88` |
| `Anton-Regular.ttf`           | `ofl/anton`           | 2.116   | `a4ba3a92350ebb031da0cb47630ac49eb265082ca1bc0450442f4a83ab947cab` |
| `SpaceMono-Bold.ttf`          | `ofl/spacemono`       | 1.003   | `405e73d41afb7e5906efce206a326af5c956f38e255f35421c260e861e599c59` |
| `CaveatBrush-Regular.ttf`     | `ofl/caveatbrush`     | 1.096   | `e565bd7bffd895ca64f8d1cb77c816b9b38d9c010246386a07c9648592f6f282` |
| `ZillaSlab-Bold.ttf`          | `ofl/zillaslab`       | 1.1     | `4ec3a04a4eef37074b42ef542e4d874e13646668cfe65256e0bf100441cf8719` |

## Licences

Each face is licensed under the SIL Open Font License 1.1. No licence text and no font file declares
a Reserved Font Name, so the modified files keep their names. Each licence text is copied unchanged
from its source folder's `OFL.txt`.
