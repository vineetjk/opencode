# Network guard

`packages/util/src/egress.ts` is installed as the first import of the CLI (and so of the background service the CLI
starts, and the server the desktop app runs). From then on every `fetch`, `WebSocket` and TCP/TLS socket the process
opens must go to:

- the machine itself (`localhost`, `127.0.0.0/8`, `::1`);
- a private address: `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `100.64.0.0/10`, `fc00::/7`,
  `fe80::/10`;
- an internal-only DNS name ending in `.local`, `.internal`, `.lan`, `.localhost` or `.home.arpa`;
- or a host listed in an allowlist: the `ROCKYCODE_EGRESS_ALLOW` environment variable, `egress-allow.txt` in your
  config folder (`rockycode setup` adds hosts there), or `egress-allow.txt` in the system config folder (`/etc/rockycode`,
  `/Library/Application Support/rockycode`, `C:\ProgramData\rockycode`) for administrators.

Anything else fails before a byte is sent, with an error naming the host:

```text
EGRESS_BLOCKED: Blocked outbound fetch connection to api.openai.com: this build only reaches private networks.
To allow it, run rockycode setup, or add the host to egress-allow.txt in your config folder.
```

If your model servers have company DNS names, `rockycode setup` offers to allow them. To do it by hand, put one host
per line in `egress-allow.txt` in your config folder (`~/.config/rockycode/`, or `%USERPROFILE%\.config\rockycode\` on
Windows). Exact names and `*.` wildcards are supported:

```text
llm.example.corp
*.ai.example.corp
```

The files are read again whenever a connection would be blocked, so changes apply without restarting anything.

The allowlist only comes from the environment and those files. A provider's `baseURL` in an `rockycode.json` never opens
a route by itself, so a repository's config cannot send code to a host you did not approve.

## What the guard does not cover

The guard runs inside the RockyCode process. These have their own network stack:

- commands the agent runs in the shell tool (`curl`, `git push`, `npm install`, ...), language servers, formatters and
  stdio MCP servers;
- the desktop app (see below).

For a hard guarantee, also block outbound traffic at the network: run RockyCode on machines whose firewall or egress
proxy only reaches your internal ranges. The policies below stop agents from using the browser and `webfetch`.

Syntax highlighting for some languages in the terminal UI downloads tree-sitter grammars from GitHub the first time a
file of that language is shown. With the guard on those downloads are refused and the file is shown without
highlighting. Allow `github.com,raw.githubusercontent.com,objects.githubusercontent.com` if you are happy for those
downloads (which carry no project data) to happen.
