# Third-party notices

This file lists third-party material in this repository that is not an npm dependency. The licences of npm dependencies are checked by `pnpm check:licenses`.

## Fonts

The font files in `packages/cards/assets/fonts/` are instanced and subset copies of one font family. It is licensed under the SIL Open Font License 1.1 with no Reserved Font Name, so the modified files keep their family name.

### Plus Jakarta Sans

- Author: Tokotype
- Source: https://github.com/tokotype/PlusJakartaSans, as distributed in https://github.com/google/fonts (`ofl/plusjakartasans`)
- Licence: SIL Open Font License 1.1, text in `packages/cards/assets/fonts/OFL-PlusJakartaSans.txt`
- Files: `PlusJakartaSans-Regular.ttf`, `PlusJakartaSans-SemiBold.ttf`, `PlusJakartaSans-Bold.ttf`, `PlusJakartaSans-ExtraBold.ttf` and their `.woff2` copies

### Slide fonts

The font files in `packages/cards/assets/slide-fonts/` are subset copies of five faces, used for the text a person puts on a slide of a post. Each is licensed under the SIL Open Font License 1.1 with no Reserved Font Name, so the modified files keep their names. They come from https://github.com/google/fonts at commit `ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9`.

- Instrument Serif: The Instrument Serif Project Authors; `ofl/instrumentserif`; text in `packages/cards/assets/slide-fonts/OFL-InstrumentSerif.txt`
- Anton: The Anton Project Authors; `ofl/anton`; text in `packages/cards/assets/slide-fonts/OFL-Anton.txt`
- Space Mono: The Space Mono Project Authors; `ofl/spacemono`; text in `packages/cards/assets/slide-fonts/OFL-SpaceMono.txt`
- Caveat Brush: Google Inc.; `ofl/caveatbrush`; text in `packages/cards/assets/slide-fonts/OFL-CaveatBrush.txt`
- Zilla Slab: The Mozilla Foundation; `ofl/zillaslab`; text in `packages/cards/assets/slide-fonts/OFL-ZillaSlab.txt`

### Noto Sans Regular

- Author: The Noto Project Authors
- Source: https://github.com/notofonts/latin-greek-cyrillic, release NotoSans-v2.015, the static unhinted `NotoSans-Regular.ttf`, unmodified
- Licence: SIL Open Font License 1.1, text in `packages/shared/src/forms/OFL-NotoSans.txt`
- Files: `packages/shared/src/forms/noto-sans.ts`, which holds the font's bytes as base64; used to fill official forms with names outside WinAnsi

## Encryption of private chats

The files that encrypt private chats are compiled from Rust. They contain libraries of other people, among them OpenMLS, `hpke-rs` and `akd`.

- Files: `vendor/protected-core-web/`, which the website serves, and the packages `citizenrun-messaging-checks` and `citizenrun-key-log` in `vendor/`, which run on the server
- Every library with its version, licence and source: text in `vendor/messaging-notices.txt`
- Three of them, `hpke-rs`, `hpke-rs-crypto` and `hpke-rs-rust-crypto`, are under the Mozilla Public License 2.0. They are used as published, with no change. The same text says where anybody gets the source of exactly these versions.

## Passkeys in the Android app

Two parts of the Android app, `apps/mobile/modules/restore-credentials/` and the one that encrypts private chats, take a library through Gradle that is no npm dependency.

- Libraries: `androidx.credentials:credentials` and `androidx.credentials:credentials-play-services-auth`, version 1.6.0
- Author: The Android Open Source Project
- Source: https://developer.android.com/jetpack/androidx/releases/credentials
- Licence: Apache License 2.0, text in `licenses/Apache-2.0.txt`
- They bring along, under the same licence, `androidx.annotation`, `androidx.biometric`, `androidx.core`, JSpecify, the Kotlin standard library and Kotlin coroutines
- The second one also brings Google's `play-services-auth`, `play-services-auth-blockstore`, `play-services-fido`, `play-services-identity-credentials` and `googleid`, which are under the terms of the Android Software Development Kit (https://developer.android.com/studio/terms.html)

## Base map

The app draws its base map from vector tiles and label glyphs that it fetches at run time from OpenFreeMap (https://openfreemap.org). It does not redistribute them: no tile, glyph or OpenStreetMap data is stored in this repository, the database or the data bundles.

- Tiles: they follow the OpenMapTiles schema (© OpenMapTiles, https://openmaptiles.org) and are built from OpenStreetMap data (© OpenStreetMap contributors, Open Database License, https://www.openstreetmap.org/copyright)
- Label glyphs: Noto Sans, under the SIL Open Font License 1.1
- Credit shown: the map's attribution control shows the line "OpenFreeMap © OpenMapTiles Data from OpenStreetMap" on phones and on the web

## Data

### Nickname data

- carltonnorthern/nicknames, names.csv, Apache License 2.0; read by the data pipeline at a pinned commit to build the given-name alias list
- Source: https://github.com/carltonnorthern/nicknames

## Worker image

The worker image carries the two programs and the two model files below. The image is built for this project's own deployment and is not published.

### FFmpeg

- Version: `7.1.6-0+deb13u1`, as `ffmpeg -version` prints it in the worker image
- Source: Debian trixie's `ffmpeg` package, installed with `apt-get`; source at https://sources.debian.org/src/ffmpeg/
- Licence: GNU General Public License, version 2 or later, as Debian builds it
- Use: `ffmpeg` and `ffprobe` run as separate programs inside the worker image; they are not linked into this project's code

### Image classifier models

The two ONNX files are fetched at image build time from the pinned revisions in `apps/worker/models/models.json` and checked by SHA-256. They are not in this repository.

#### OwenElliott/image-safety-classifier-l

- Repository: https://huggingface.co/OwenElliott/image-safety-classifier-l
- Revision: `a45ace3b3c9ab19aa8c777377c00c3c8a88fc92a`
- File: `onnx/image-safety-classifier-l.onnx`
- Licence: MIT, from the repository's `LICENSE` file at that revision:

```text
Copyright (c) 2026 Owen Elliott

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

- The repository's model card states that the model is a fine-tuned version of `timm/swiftformer_l3.dist_in1k`, licensed under the Apache License 2.0, and the repository publishes that licence as `LICENSE-APACHE-SwiftFormer`, whose text is the Apache License 2.0 below.

#### onnx-community/nsfw_image_detection-ONNX

- Repository: https://huggingface.co/onnx-community/nsfw_image_detection-ONNX
- Revision: `1ceb3c7fe1e9f3f2507e6df577437f23a9149fd5`
- File: `onnx/model_int8.onnx`
- Converted to ONNX from Falconsai/nsfw_image_detection
- Licence: Apache License 2.0, the licence of Falconsai/nsfw_image_detection. The repository has no `LICENSE` or `NOTICE` file at that revision.
- Copyright the authors of onnx-community/nsfw_image_detection-ONNX

#### Apache License 2.0

```text
                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright [yyyy] [name of copyright owner]

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
```
