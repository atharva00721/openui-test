# OpenUI Device Kit: native LVGL renderer

An independent entry for the OpenUI Buildathon Renderer track. OpenUI Lang
arrives incrementally and becomes real LVGL widgets in a C++17 renderer.
The browser is a local viewer of the native framebuffer and forwards pointer
input; it does not recreate the widgets in HTML.

## Run it

On Linux, install Node.js 22+, npm, Git, GNU Make, a C compiler, and a C++17
compiler. The first install uses the public npm registry and upstream LVGL;
neither demo uses a model, API key, cloud service, or physical device.

```sh
npm ci --ignore-scripts
make deps && make -j4
npm start -- examples/ship-it.oui
```

Open <http://127.0.0.1:4173/>. The four-line example is reproduced unchanged
from the [official Renderer track example](https://www.burnthechat.com/#renderer).
The All green heading and Tests / 188 readout build up before the Ship it
button. That real LVGL button is disabled: the source declares no action.

Stop the first server with Ctrl+C. Start the streaming recovery example:

```sh
npm start -- --fault-demo
```

1. Open the same local URL and choose **Start stream**.
2. Move the native slider from **42%** to **70%** before the chart arrives.
3. Choose **Cut stream**. The stream ends early; **Apply** stays locked.
4. Choose **Retry stream**. The source now says **15%**, but the same slider retains **70%**.
5. After completion, click **Apply** once. The terminal prints `APPLIED 70` once
   for that click. No external action is sent.

The fault drill is deterministic simulated SSE handled by the same parsing
and native rendering path. Readings are demonstration data.

## Supported native subset

| OpenUI input | Native LVGL output |
| --- | --- |
| `Stack`, `Card`, `CardHeader`, `Text`, `TextContent` | Containers and heading/body labels; either a standalone Card or bounded flex layout. |
| `Stat`, `Metric`, `Readout` | Numeric readout labels. Stat accepts finite numbers or decimal strings. |
| `ListBlock`, `ListItem` | Bounded numbered text groups and labels, without images or actions. |
| `Table`, `Col` | Bounded static scalar rows using native groups and labels, not a general table widget. |
| `History` | Native chart for 1–18 percentage samples. |
| `Level`, `Buttons`, `Button`, `Apply` | One native slider and one explicitly enabled local Apply; actionless Buttons are natively disabled. |

Forms, images, general actions, reactive bindings, queries, and mutations are
not supported. This is an offscreen 480 × 360 display with real LVGL widgets,
not an ESP32/display demo. State preservation is local to this process and the
same document/control ID; each deliberate click after completion is a separate event.

## Checks and source

```sh
npm test
node native-smoke.mjs
node native-live.mjs
node native-layout.mjs
```

The separately pinned upstream audit inventoried 59 OpenUI 1.0 cases at
`59610d094a9075381c594b40d3d3753655df537e`. Six eligible static cases rendered
unchanged and matched the expected native structure and pixels across
chunkings; 53 were explicitly excluded. This is not broad conformance. The
four-line contest example is separate from those upstream counts.

This is a curated historyless source snapshot for the desktop renderer.
It omits hardware setup, firmware, the web/WASM build, generated assets,
and dependency caches. `SOURCE.json` records the reviewed source commit
and the few packaging-only transformations; `MANIFEST.sha256` provides
per-file checksums. See `LICENSE` and `THIRD_PARTY_NOTICES.md`.

