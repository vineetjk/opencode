export * as ConfigWeb from "./web.js"

import { Schema } from "effect"
import { optional } from "../schema.js"

export class Info extends Schema.Class<Info>("Config.Web")({
  enabled: Schema.Boolean.pipe(optional).annotate({
    description:
      "Let agents search the web through your SearXNG instance and read the sites listed in web-allow.txt (default: false)",
  }),
  searxng: Schema.String.pipe(optional).annotate({
    description:
      "Base URL of a self-hosted SearXNG instance with JSON output turned on, such as http://searxng.internal:8080",
  }),
}) {}
