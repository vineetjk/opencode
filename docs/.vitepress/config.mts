import { defineConfig } from "vitepress"

// The names users type: the command, config folder, project folder, config file and environment prefix.
// Pages use them as written; search the docs for these strings to change them.
export default defineConfig({
  title: "RockyCode",
  description: "An AI coding agent for your terminal and VS Code that runs on your company's own models.",
  // Set VITEPRESS_BASE (for example "/opencode/") when the site is served from a sub-path.
  base: process.env.VITEPRESS_BASE ?? "/",
  cleanUrls: true,
  lastUpdated: false,
  head: [["link", { rel: "icon", type: "image/svg+xml", href: "/logo.svg" }]],
  themeConfig: {
    logo: "/logo.svg",
    nav: [
      { text: "Guide", link: "/guide/what-is-rockycode", activeMatch: "/guide/" },
      { text: "Administrators", link: "/admin/network-guard", activeMatch: "/admin/" },
      { text: "Reference", link: "/reference/config", activeMatch: "/reference/" },
    ],
    sidebar: {
      "/guide/": [
        {
          text: "Getting started",
          items: [
            { text: "What is RockyCode", link: "/guide/what-is-rockycode" },
            { text: "Install", link: "/guide/install" },
            { text: "Set up", link: "/guide/setup" },
          ],
        },
        {
          text: "Using RockyCode",
          items: [
            { text: "In the terminal", link: "/guide/terminal" },
            { text: "In VS Code", link: "/guide/vscode" },
            { text: "Your models", link: "/guide/models" },
            { text: "Images and vision models", link: "/guide/images" },
            { text: "Web mode", link: "/guide/web-mode" },
          ],
        },
      ],
      "/admin/": [
        {
          text: "Administrators",
          items: [
            { text: "Network guard", link: "/admin/network-guard" },
            { text: "Lock it down", link: "/admin/policy" },
            { text: "Privacy", link: "/admin/privacy" },
            { text: "Build and release", link: "/admin/release" },
            { text: "Keeping up with OpenCode", link: "/admin/upstream" },
          ],
        },
      ],
      "/reference/": [
        {
          text: "Reference",
          items: [
            { text: "Files and settings", link: "/reference/config" },
            { text: "Commands", link: "/reference/commands" },
            { text: "Keyboard shortcuts", link: "/reference/keys" },
          ],
        },
      ],
    },
    search: { provider: "local" },
    outline: { level: [2, 3] },
    footer: {
      message: "Built on OpenCode, released under the MIT license.",
    },
  },
})
