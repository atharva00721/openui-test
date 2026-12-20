# Third-party source and dependency notices

The Spectre / OpenUI Device Kit source in this snapshot carries its included
MIT license. It is an independent project, not an official OpenUI or LVGL release.

The release fetches, but does not bundle, these dependencies:

- [LVGL 9.4.0, MIT](https://github.com/lvgl/lvgl/blob/c016f72d4c125098287be5e83c0f1abed4706ee5/LICENCE.txt),
  pinned to `c016f72d4c125098287be5e83c0f1abed4706ee5` by the Make target.
- [`@openuidev/lang-core` 1.3.0, MIT](https://www.npmjs.com/package/@openuidev/lang-core/v/1.3.0),
  installed from the root lockfile.
- [Zod 4.6.7, MIT](https://www.npmjs.com/package/zod/v/4.6.7),
  installed from that same lockfile.

The four lines in `examples/ship-it.oui` reproduce the
[Burn The Chat Organizer's published Renderer example](https://www.burnthechat.com/#renderer)
for compatibility. No contest branding assets are included.

