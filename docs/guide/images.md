# Images and vision models

Many company LLMs read only text. RockyCode can still use screenshots with them: add a vision model (VLM) as a second
endpoint, and when the chat model can't read an image, RockyCode sends the image to the vision model, asks it to
describe it (all visible text exactly, plus layout, values, charts and diagrams), and gives the chat model that
description in the image's place.

Each image is described once. Later steps reuse the description while the program runs.

## Which model describes the image

RockyCode picks one by itself: a model that reads images on the chat model's own endpoint first, then your
`company-...` endpoints, then any other. If one fails, it tries the next.

To choose the model, or to turn this off:

```jsonc
{
  "experimental": {
    "image_describe": { "model": "company-vlm/Qwen2.5-VL-72B-Instruct" } // or false to turn it off
  }
}
```

With it off, a text-only model is told that it can't read the image. You can always switch the chat to the vision
model with `/models` when you want it to look at images directly.
