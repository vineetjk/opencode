# Web mode

::: warning Coming soon
Web mode is built and waiting to be merged. This page describes how it will work once it is part of a release.
:::

Web mode lets agents look things up when accuracy matters: a library's current API, a datasheet, an error message. It
is **off by default**. While it is off, the `websearch` tool is hidden and no search goes anywhere.

When it is on:

- **Search** goes only to a [SearXNG](https://docs.searxng.org/) instance you host. SearXNG is an open source
  metasearch engine: RockyCode sends it the query, and it asks public search engines and returns the results. No search
  API key or outside AI service is involved.
- **Reading pages** with `webfetch` reaches only the sites you list in `web-allow.txt`, besides the private hosts the
  [network guard](/admin/network-guard) always allows.

::: info What leaves your network
The search text itself leaves your network through SearXNG, as it would from a browser. Agents may put code
identifiers or error messages in a query, so keep web mode off in projects where that matters.
:::

## 1. Run SearXNG

On a machine inside your network that can reach the internet, with Docker:

```bash
mkdir -p searxng && cat > searxng/settings.yml <<'YAML'
use_default_settings: true
server:
  secret_key: "replace-with-a-long-random-string"
  limiter: false
search:
  formats: [html, json]
YAML
docker run -d --name searxng --restart unless-stopped -p 8080:8080 \
  -v "$PWD/searxng:/etc/searxng" searxng/searxng
```

`formats` must include `json`, because RockyCode reads the JSON results. Check it with
`curl "http://<host>:8080/search?q=test&format=json"`.

If SearXNG has a private address, the guard already allows it. If it has a company DNS name, add that name to
`egress-allow.txt`.

## 2. Turn web mode on

In your config (`~/.config/rockycode/rockycode.json` for you, or a project's `rockycode.json` for one project):

```json
{
  "web": {
    "enabled": true,
    "searxng": "http://10.0.0.30:8080"
  }
}
```

Each field comes from the highest config layer that sets it. You can keep `searxng` in your own config and put just
`"web": { "enabled": true }` in the projects where you want it, or `"enabled": false` in a project to keep it off
there. Changes apply without a restart.

## 3. List the sites agents may read

Put one host per line in `web-allow.txt` in your config folder (beside `egress-allow.txt`), or in the system config
folder for everyone on the machine. Exact names and `*.` wildcards work, and `#` starts a comment:

```text
# Documentation
docs.python.org
developer.mozilla.org
# Code and Q&A
github.com
raw.githubusercontent.com
stackoverflow.com
```

The `ROCKYCODE_WEB_ALLOW` environment variable takes the same list, separated by commas. These hosts are reachable only
while web mode is on. While web mode is on in any project you have open, the whole RockyCode process can reach them,
not only `webfetch`. A host in `egress-allow.txt` stays reachable whether web mode is on or not.

## For administrators

Managed config loads last, so it decides:

- `"web": { "enabled": false }` keeps web mode off for everyone. The policy file in
  `deploy/private/managed-rockycode.json` does this.
- `"web": { "searxng": "http://..." }` points everyone at the company's SearXNG; users then turn web mode on per
  project.
- `{ "action": "websearch.use", "resource": "searxng", "effect": "deny" }` blocks search, and the `tool.use` statement
  for `webfetch:*` blocks reading pages.
- `web-allow.txt` in the system config folder is the site list for everyone on the machine.

To allow web mode under the policy file, set `"enabled": true` (or remove the `web` setting) and remove its `webfetch`
statement. See [Managed policy](/admin/policy).
