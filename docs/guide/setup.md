# Setup

RockyCode needs at least one model endpoint: an OpenAI-compatible server on your network, such as vLLM, llama.cpp,
LiteLLM or a company gateway. You need its base URL (for example `http://10.0.0.21:8000/v1`) and, if it has one, an API
key.

You can set it up in two ways. Both save the same settings.

## The setup app

The installer includes **RockyCode Setup**, a desktop app for your endpoints, keys and settings. On Windows the
install script opens it when it finishes. After that, open it from the Start menu or your applications list whenever
you want to change something.

The first time, it walks you through setup in a few steps:

![RockyCode Setup: welcome screen](/screenshots/setup/wizard-1-welcome.png)

1. **Model endpoints.** A name, the base URL and the API key for each server. The app checks the endpoint and shows the
   models it found. The key goes into RockyCode's credential store, never into a settings file.

   ![RockyCode Setup: adding a model endpoint](/screenshots/setup/wizard-2-add-endpoint.png)

2. **Models.** The default model for new chats, whether a vision model describes screenshots for a text-only model,
   and a table to correct the context size or image support that was detected for each model.

   ![RockyCode Setup: choosing the default model](/screenshots/setup/wizard-4-models.png)

3. **Network.** Company servers with public DNS names, which the [network guard](/admin/network-guard) would otherwise
   block. They are saved in `egress-allow.txt` in your config folder. Hosts your administrator allows are shown but
   can't be changed here.

   ![RockyCode Setup: allowed hosts](/screenshots/setup/wizard-5-network.png)

4. **Permissions.** What the assistant may do without asking: read files, edit files, run shell commands and so on,
   plus rules for single commands such as allowing `git status *` or denying `git push *`.

   ![RockyCode Setup: permissions](/screenshots/setup/wizard-6-permissions.png)

5. **Review and save.** Nothing is written until you press **Save and finish**.

![RockyCode Setup: finished](/screenshots/setup/wizard-8-done.png)

### Changing settings later

When you open the app again, it shows the same pages as settings, plus **General** (your name in chats, the shell,
the default agent, snapshots and similar), **Company policy** and **Advanced**, which edits `rockycode.jsonc` directly.
**Run setup wizard** starts the steps above again.

![RockyCode Setup settings: model endpoints](/screenshots/setup/settings-1-endpoints.png)

![RockyCode Setup settings: general](/screenshots/setup/settings-5-general.png)

![RockyCode Setup settings: the settings file](/screenshots/setup/settings-7-advanced.png)

## In the terminal

```bash
rockycode setup
```

This opens a menu:

![The rockycode setup menu](/screenshots/tui/setup-menu.png)

- **Add a model endpoint** asks for a name (`LLM`, `Vision`, `Coder`, ...), the base URL and the API key. A bare host
  gets `/v1` added. RockyCode asks the server for its model list, so a wrong URL or key shows up before anything is
  saved, and then lists the models it found.

  ![Adding a vision endpoint with rockycode setup](/screenshots/tui/setup.png)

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

See [Terminal UI](/guide/terminal) for how to work with it, and [Models](/guide/models) for how models are
found and how to change their settings.
