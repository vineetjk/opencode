// Imported first by process entry points, so the guard is in place before any module can open a connection.
import "./env-alias.js"
import { Egress } from "./egress.js"

Egress.install()
