import { defineConfig } from "vitepress";

export default defineConfig({
  title: "Zotero Pair",
  description:
    "Bring your own agent to Zotero. No API keys, no external apps. Install the addon, and any AI agent can see what you're reading.",
  base: "/zotero-pair/",
  head: [["link", { rel: "icon", href: "/zotero-pair/favicon.svg" }]],

  themeConfig: {
    logo: "/favicon.svg",
    siteTitle: "Zotero Pair",

    nav: [
      { text: "Guide", link: "/guide/what-is-zotero-pair" },
      { text: "Reference", link: "/reference/cli" },
    ],

    sidebar: [
      {
        text: "Guide",
        items: [
          { text: "What is Zotero Pair?", link: "/guide/what-is-zotero-pair" },
          { text: "Installation", link: "/guide/install" },
          { text: "How It Works", link: "/guide/how-it-works" },
          { text: "PDF Extraction Deep Dive", link: "/guide/pdf-extraction" },
        ],
      },
      {
        text: "Using Skills",
        items: [
          { text: "Reading Assistant", link: "/skills/reading-assistant" },
          { text: "Paper Notes", link: "/skills/paper-notes" },
          { text: "Collection Batch", link: "/skills/collection-batch" },
          { text: "Background Pairing", link: "/skills/background-pairing" },
        ],
      },
      {
        text: "Reference",
        items: [
          { text: "CLI Commands", link: "/reference/cli" },
          { text: "REST API", link: "/reference/api" },
          { text: "Skill File Format", link: "/reference/skills" },
          { text: "Troubleshooting", link: "/reference/troubleshooting" },
        ],
      },
      {
        text: "Project",
        items: [
          { text: "Roadmap", link: "/project/roadmap" },
          { text: "Customization", link: "/project/customization" },
        ],
      },
    ],

    socialLinks: [
      { icon: "github", link: "https://github.com/yuanjua/zotero-pair" },
    ],

    search: { provider: "local" },

    footer: {
      message: "Released under the AGPLv3 License.",
    },
  },
});
