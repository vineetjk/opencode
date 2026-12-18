---
layout: home

hero:
  name: RockyCode
  text: A coding agent that stays inside your company
  tagline: Reads your project, edits files and runs commands, on the models your company hosts. No telemetry, no self-update, and nothing leaves your network.
  image:
    src: /logo.svg
    alt: RockyCode
  actions:
    - theme: brand
      text: Get started
      link: /guide/install
    - theme: alt
      text: What is RockyCode?
      link: /guide/what-is-rockycode

features:
  - icon: 🏠
    title: Your models
    details: Point it at any OpenAI-compatible server (vLLM, llama.cpp, LiteLLM or an internal gateway). It finds the models by itself.
  - icon: 🔒
    title: Nothing leaves the network
    details: Telemetry and self-update are gone, and a network guard inside the program refuses connections to public hosts.
  - icon: 🖼️
    title: Screenshots with a text-only model
    details: Add a vision model and RockyCode has it describe each image, so your main model can still use what is in it.
  - icon: 🧩
    title: Terminal and VS Code
    details: A full terminal UI and a VS Code chat panel that share the same endpoints, keys and network guard.
---
