# Set up

RockyCode needs at least one model endpoint: an OpenAI-compatible server on your network, such as vLLM, llama.cpp,
LiteLLM or a company gateway. You need its base URL (for example `http://10.0.0.21:8000/v1`) and, if it has one, an API
key.

You can set it up in two ways. Both save the same settings.

## The setup app

The installer includes **RockyCode Setup**, a desktop app for your endpoints, keys and settings. It opens at the end of
the installation, and you can open it again from the Start menu or your applications list whenever you want to change
something.

<!-- setup-app screenshot: ![RockyCode Setup: adding a model endpoint](/screenshots/setup/wizard-endpoint.png) -->

The wizard walks through:

1. **Model endpoints.** A name, the base URL and the API key for each server. The app checks the endpoint and shows the
   models it found.
2. **Default model.** The model new sessions use.
3. **Network access.** Company DNS names your servers use, which the [network guard](/admin/network-guard) would
   otherwise block.

<!-- setup-app screenshot: ![RockyCode Setup: choosing the default model](/screenshots/setup/wizard-models.png) -->

## In the terminal

```bash
rockycode setup
```

This opens a menu:

![rockycode setup in a terminal](/screenshots/tui/setup.png)

- **Add a model endpoint** asks for a name (`LLM`, `Vision`, `Coder`, ...), the base URL and the API key. A bare host
  gets `/v1` added. RockyCode asks the server for its model list, so a wrong URL or key shows up before anything is
  saved, and then lists the models it found.
- **Edit** changes an endpoint's URL or key. Leave the key empty to keep the saved one.
- **Choose the default model**, **Show available models** and **Remove an endpoint** are in the same menu.

### What setup saves

- The endpoint goes into your global `rockycode.json` as the provider `company-<name>`.
- The API key goes into RockyCode's credential store, not into the file.
- The key is sent as `Authorization: Bearer <key>`. If the server refuses that, setup tries the `api-key`, `x-api-key`
  and `apikey` headers, keeps the one that works and saves it as `settings.apiKeyHeader`.
- If the server's address is not private, setup asks before allowing it and adds it to `egress-allow.txt` in your
  config folder. The running service picks that up without a restart.

## Start coding

```bash
cd your-project
rockycode
```

See [In the terminal](/guide/terminal) for how to work with it, and [Your models](/guide/models) for how models are
found and how to change their settings.
