const esbuild = require("esbuild")

const production = process.argv.includes("--production")
const watch = process.argv.includes("--watch")

/**
 * @type {import('esbuild').Plugin}
 */
const esbuildProblemMatcherPlugin = {
  name: "esbuild-problem-matcher",

  setup(build) {
    build.onStart(() => {
      console.log("[watch] build started")
    })
    build.onEnd((result) => {
      result.errors.forEach(({ text, location }) => {
        console.error(`✘ [ERROR] ${text}`)
        console.error(`    ${location.file}:${location.line}:${location.column}:`)
      })
      console.log("[watch] build finished")
    })
  },
}

async function main() {
  const host = await esbuild.context({
    entryPoints: ["src/extension.ts"],
    bundle: true,
    format: "cjs",
    minify: production,
    sourcemap: !production,
    sourcesContent: false,
    platform: "node",
    outfile: "dist/extension.js",
    external: ["vscode"],
    logLevel: "silent",
    plugins: [
      /* add to the end of plugins array */
      esbuildProblemMatcherPlugin,
    ],
  })
  // The chat panel runs in a browser sandbox: its own bundle, with its stylesheet next to it.
  const webview = await esbuild.context({
    entryPoints: { webview: "webview/main.ts" },
    bundle: true,
    format: "iife",
    minify: production,
    sourcemap: !production,
    sourcesContent: false,
    platform: "browser",
    target: "es2022",
    outdir: "dist",
    logLevel: "silent",
    plugins: [esbuildProblemMatcherPlugin],
  })
  const css = await esbuild.context({
    entryPoints: { webview: "webview/style.css" },
    bundle: true,
    // The Codicon font ships inside the extension, next to the stylesheet.
    loader: { ".ttf": "file" },
    assetNames: "[name]",
    minify: production,
    outdir: "dist",
    logLevel: "silent",
    plugins: [esbuildProblemMatcherPlugin],
  })
  const contexts = [host, webview, css]
  if (watch) {
    await Promise.all(contexts.map((ctx) => ctx.watch()))
  } else {
    await Promise.all(contexts.map((ctx) => ctx.rebuild()))
    await Promise.all(contexts.map((ctx) => ctx.dispose()))
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
