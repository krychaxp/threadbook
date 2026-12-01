# Third-party notices

The [MIT license](LICENSE) applies to ThreadBook's original code. Dependencies and assets retain their own licenses.

## PDF viewer

ThreadBook serves the PDF.js worker from `pdfjs-dist`. It is distributed under [Apache License 2.0](public/third-party/PDF.js-LICENSE.txt).

## Offline audiobook

The Piper phonemizer includes eSpeak NG. Its WebAssembly and preloaded language data are distributed under [GPL version 3 or later](public/third-party/GPL-3.0.txt). [Source downloads and build instructions](public/third-party/piper-runtime.txt) accompany the runtime. ThreadBook's [pnpm patch](patches/@diffusionstudio__piper-wasm@1.0.0.patch) adjusts npm module resolution.

ONNX Runtime Web is copyright Microsoft Corporation and uses the [MIT License](public/third-party/ONNX-Runtime-LICENSE.txt). See [ONNX Runtime third-party notices](https://github.com/microsoft/onnxruntime/blob/main/ThirdPartyNotices.txt).

The browser downloads voice models and configuration directly from the upstream publisher. Darkman's Polish dataset and the rdh base recordings are CC0. Gosia's Polish dataset is CC0. Its `hifi_tts_92` base uses Cori Samuel's recordings (reader 92) from the [Hi-Fi Multi-Speaker English TTS Dataset](https://www.openslr.org/109/) by NVIDIA Corporation, licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The [runtime notes](public/third-party/piper-runtime.txt) link to the matching model cards.
