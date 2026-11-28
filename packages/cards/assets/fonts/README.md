# Fonts

This folder holds the four faces the product is set in, each as a static TTF file and a WOFF2 file.
The interface uses them on iOS, Android and the web, and every card canvas is drawn with them, on
phones and by the server renderer. All four are Plus Jakarta Sans.

## The faces

| Face                        | Instance   | SHA-256 of the TTF                                                 | SHA-256 of the WOFF2                                               |
| --------------------------- | ---------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `PlusJakartaSans-Regular`   | weight 400 | `ce312019f4cc35d8665e86416885ee6616580a5fc1dcd451efd4310a1f517538` | `0c72111ded160f58614d5d8b25906d78dc4485b8ba739bd481763a817ad1d00b` |
| `PlusJakartaSans-SemiBold`  | weight 600 | `754f1f5115ef75b424301cc4e3e76d65af68c7427d4868622736f10e376c0243` | `f1d6c9ca27c82f37b3f5034a79c0181526fce0189bf38d29d6ba91b60715ed86` |
| `PlusJakartaSans-Bold`      | weight 700 | `79eea4878b18940c189a6ad83533db367724f9dc8660e70c4f8e6aa7b36e6a7f` | `0bce17fe65ad38e3a7ef7bead7f4addcb51c12866ae60c5b331cd357f6b49a00` |
| `PlusJakartaSans-ExtraBold` | weight 800 | `dfa7928eda2afc7e8a9bc5f0b8bac0c675241218bd7aa0c17acb8927c47775c0` | `ad5c72abfcf62aea4020a012eef8bab911eb71a77e6cabcec04ee5df12559a1a` |

`SHA256SUMS` lists the SHA-256 of the eight font files and of the licence text, and is the check:
`shasum -a 256 -c SHA256SUMS` in this folder prints `OK` for each of them. The unit tests run the
same check, and the renderer's `assertFontFiles` checks the four TTF files it loads. A changed byte
changes every rendered card, so the files are never rebuilt or edited in place.

## How they were made

The four faces were cut from the family's variable font with fontTools 4.69.1: the variable file
was instanced at weights 400, 600, 700 and 800, each instance was renamed so that its file name is
also its PostScript name, and each was subset to the characters the product draws. Then each
glyph's overlapping contours were merged into one outline with fontTools' `removeOverlaps` (on
skia-pathops 0.9.2), and the overlap flag was cleared from every glyph, so each glyph fills the
same under the nonzero and the even-odd rule. The faces stay unhinted. Each WOFF2 file was written
from its merged TTF. The build writes no timestamps, so it gives byte-identical files on every run.

The source is the variable file `PlusJakartaSans[wght].ttf`, version 2.071, from
https://github.com/google/fonts in `ofl/plusjakartasans` at commit `25a276f3`, with the SHA-256
`89b3fb38aa0d275d7a731d0d817a4f1622b316b4d7fbdedcf02ee9099ff68bc8`. The checksum, not the commit,
is the pin. The family's upstream repository is https://github.com/tokotype/PlusJakartaSans.

## Licence

Plus Jakarta Sans is licensed under the SIL Open Font License 1.1, with no Reserved Font Name, so
the instanced and subset files keep their names. The licence text is `OFL-PlusJakartaSans.txt` in
this folder, copied unchanged from the source folder's `OFL.txt`.
