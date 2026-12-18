# Your models

RockyCode reads each endpoint's `/models` list and refreshes it every five minutes, so new models show up by themselves
and you never type model names.

## What RockyCode works out for each model

| Setting      | Where it comes from                                                                                                       |
| ------------ | ------------------------------------------------------------------------------------------------------------------------- |
| Context size | What the server reports (`max_model_len` from vLLM, `context_length`, `n_ctx_train` from llama.cpp, ...), otherwise 32k |
| Image input  | The server says so, the model or endpoint name looks like vision (`VL`, `company-vlm`), or the built-in catalog says so   |
| Tool calling | On. vLLM needs `--enable-auto-tool-choice --tool-call-parser <parser>` for it                                             |
| Skipped      | Embedding, reranking, speech and image-generation models                                                                  |

## Change a model's settings

Add the model under `models` in the endpoint's entry in `rockycode.json`. Your values win over what RockyCode found:

```jsonc
{
  "providers": {
    "company-llm": {
      // name, package and settings.baseURL as setup wrote them
      "models": {
        "Qwen3.5-122B-A10B": { "name": "Coder", "limit": { "context": 131072 } },
        "some-model": { "capabilities": { "tools": false, "input": ["text", "image"] } }
      }
    }
  }
}
```

If a vision model shows up as text-only, set `"input": ["text", "image"]` for it as above.

## Set endpoints up by hand

`deploy/private/rockycode.jsonc` in the repository is a hand-edited alternative to the setup menu, with keys read from
environment variables. To turn discovery off, add `"plugins": ["-opencode.provider.endpoints"]` and list the models
yourself.

## Model catalog

RockyCode uses the catalog of model details built into the program. It never downloads one from the internet. To
refresh it from an internal mirror, set `ROCKYCODE_MODELS_URL`.
