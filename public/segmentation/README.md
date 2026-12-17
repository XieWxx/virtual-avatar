人物抠图在浏览器本地使用 MediaPipe Image Segmenter。

- `vision_wasm_internal.js`、`vision_wasm_internal.wasm` 来自 `@mediapipe/tasks-vision@1.4.0`。
- `selfie_segmenter.tflite` 来自 Google MediaPipe Selfie Segmenter：
  https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite
- 代码、运行时和模型依据 Apache License 2.0 分发；协议及声明见本目录的 `LICENSE` 和 `NOTICE`。

用户图片只在浏览器本地参与抠图；透明 PNG 按现有封面上传流程保存。
