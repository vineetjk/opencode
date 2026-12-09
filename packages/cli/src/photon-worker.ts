// Second compile entrypoint: it lands next to index.js and the shared chunks in
// the executable, where Image.Photon resolves "./photon-worker.js".
import "@opencode/util/egress-install"
import "../../core/src/image/photon-worker"
