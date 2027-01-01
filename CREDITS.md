# Credits

The code of Photo Physics is MIT licensed, see [LICENSE](LICENSE). The licence section of the README names the sources of the example photos, the models, the trust lists and the two libraries. This page lists the code compiled into the two WebAssembly files, and two more notes.

## ONNX Runtime Web 1.31.1 (`vendor/onnxruntime-web/`)

ONNX Runtime is MIT licensed by Microsoft ([LICENSE](vendor/onnxruntime-web/LICENSE)). Its WebAssembly file also contains code from other projects, among them protobuf, Abseil, RE2, ONNX, Eigen, FlatBuffers and nlohmann/json. Their licences are in [ThirdPartyNotices.txt](vendor/onnxruntime-web/ThirdPartyNotices.txt), Microsoft's own list, which also names projects that are not in this file.

Eigen is under the Mozilla Public License 2.0. Its source, at the version used here, is listed under `eigen` in [ONNX Runtime's deps.txt](https://github.com/microsoft/onnxruntime/blob/v1.31.1/cmake/deps.txt).

The file was built with Emscripten, which adds parts of its own and of the C library musl. Both are MIT licensed: [emscripten.txt](vendor/onnxruntime-web/emscripten.txt), [musl.txt](vendor/onnxruntime-web/musl.txt).

## c2pa-web 0.17.5 (`vendor/c2pa-web/`)

c2pa-web and the small library highgain are covered by [LICENSE](vendor/c2pa-web/LICENSE). The WebAssembly file is built from c2pa-rs 0.92.9, copyright 2020 Adobe, MIT or Apache 2.0, used here under MIT: [c2pa-rs.txt](vendor/c2pa-web/c2pa-rs.txt). The same licence covers the test image `test/fixtures/c2pa/C.jpg`.

The file also contains more than a hundred other Rust packages. Their licences are in [THIRD-PARTY-NOTICES.txt](vendor/c2pa-web/THIRD-PARTY-NOTICES.txt), as far as the file shows which packages it contains.

## Community Forensics (`models/commfor-384-probe/`)

The code of Community Forensics can start from the ViT-S/16 model `vit_small_patch16_384.augreg_in21k_ft_in1k` of timm, by Google Research, under Apache 2.0. Whether the released weights did is not stated. The text of that licence is in [models/siglip2-b16-probe/LICENSE](models/siglip2-b16-probe/LICENSE).
