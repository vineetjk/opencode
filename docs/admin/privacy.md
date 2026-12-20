# Privacy

| What                          | OpenCode                                           | RockyCode                                                 |
| ----------------------------- | -------------------------------------------------- | --------------------------------------------------------- |
| Telemetry and crash reports   | OTLP export and Sentry when configured             | Removed. Logs stay in the local log file.                 |
| Updates                       | Checks opencode.ai and updates itself              | Never. You roll out new versions yourself.                |
| What's New                    | Downloads a changelog after an update              | Never fetched.                                            |
| Model catalog                 | Downloaded from models.opencode.ai                 | The copy built into the program, or your own mirror.      |
| OpenCode Zen / Go / free tier | Built in, works signed out                         | Not included.                                             |
| Web search                    | Works without a key, so searches leave the network | Off. Opt-in [web mode](/guide/web-mode) uses your own SearXNG. |
| Machines over Iroh            | Uses public relay and discovery servers            | Never started. Machines connect over WebSockets only.     |
| Outbound connections          | Anywhere                                           | Only this machine, private addresses and hosts you allow. |

`rockycode upgrade` explains that updates are off instead of installing anything.

## What still has its own network access

The [network guard](/admin/network-guard) covers the RockyCode program itself. Commands the agent runs in the shell
(`git push`, `npm install`, ...), language servers, formatters and MCP servers have their own network access. For a hard
guarantee, also limit outbound traffic at your firewall or proxy.
