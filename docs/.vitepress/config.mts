import { defineConfig } from "vitepress"

const sidebar = [
  {
    text: "Getting started",
    items: [
      { text: "Introduction", link: "/" },
      { text: "Installation", link: "/guide/install" },
      { text: "Setup", link: "/guide/setup" },
    ],
  },
  {
    text: "Using RockyCode",
    items: [
      { text: "Desktop app", link: "/guide/desktop" },
      { text: "Terminal UI", link: "/guide/terminal" },
      { text: "VS Code extension", link: "/guide/vscode" },
      { text: "Models", link: "/guide/models" },
      { text: "Images and vision models", link: "/guide/images" },
      { text: "Web mode", link: "/guide/web-mode" },
    ],
  },
  {
    text: "Administration",
    items: [
      { text: "Network guard", link: "/admin/network-guard" },
      { text: "Managed policy", link: "/admin/policy" },
      { text: "Privacy", link: "/admin/privacy" },
      { text: "Building and releasing", link: "/admin/release" },
      { text: "Syncing with upstream", link: "/admin/upstream" },
    ],
  },
  {
    text: "Reference",
    items: [
      { text: "CLI commands", link: "/reference/commands" },
      { text: "Configuration", link: "/reference/config" },
      { text: "Keyboard shortcuts", link: "/reference/keys" },
    ],
  },
]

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
      { text: "Guide", link: "/", activeMatch: "^/($|guide/)" },
      { text: "Administration", link: "/admin/network-guard", activeMatch: "^/admin/" },
      { text: "Reference", link: "/reference/commands", activeMatch: "^/reference/" },
    ],
    // One sidebar on every page, so the whole table of contents is always visible.
    sidebar,
    search: { provider: "local" },
    outline: { level: [2, 3], label: "On this page" },
    docFooter: { prev: "Previous", next: "Next" },
    footer: {
      message: "Built on OpenCode, released under the MIT license.",
    },
  },
})
