# Managed policy

`deploy/private/managed-rockycode.json` is a system policy file. Users and repositories can't override it. Copy it into
the system config folder:

| Platform | Copy it to                                            |
| -------- | ----------------------------------------------------- |
| Linux    | `/etc/rockycode/rockycode.json`                         |
| macOS    | `/Library/Application Support/rockycode/rockycode.json` |
| Windows  | `C:\ProgramData\rockycode\rockycode.json`               |

On Ubuntu, the `.deb` ships the file, so this is one command:

```bash
sudo install -Dm644 /usr/share/rockycode/config-templates/managed-rockycode.json /etc/rockycode/rockycode.json
```

On Windows, make sure ordinary users can read the folder but not change it.

The **Company policy** page in RockyCode Setup shows whether the policy is installed and gives the command to copy it:

![RockyCode Setup: company policy page](/screenshots/setup/settings-6-policy.png)

## What the policy does

```json
{
  "policies": [
    { "action": "provider.use", "resource": "*", "effect": "deny" },
    { "action": "provider.use", "resource": "company-*", "effect": "allow" },

    { "action": "tool.use", "resource": "webfetch:*", "effect": "deny" },
    { "action": "tool.use", "resource": "browser:*", "effect": "deny" },

    { "action": "experimental.server.pair", "resource": "*", "effect": "deny" },

    { "action": "plugin.use", "resource": "*", "effect": "deny" },
    { "action": "mcp.use", "resource": "*", "effect": "deny" }
  ]
}
```

- Only providers whose ID starts with `company-` work, so a personal `OPENAI_API_KEY` or AWS credentials in someone's
  environment can't switch on a cloud provider.
- Agents can't fetch web pages or use the agent browser.
- Remote pairing, npm plugins and MCP servers are off.

## Allow an MCP server or plugin

Statements are read in order and the last match wins, so add an `allow` after the `deny`:

```json
{ "action": "mcp.use", "resource": "jira", "effect": "allow" }
```

## Site-wide network allowlist

Hosts in `egress-allow.txt` in the system config folder are allowed for everyone on the machine. See
[Network guard](/admin/network-guard).
