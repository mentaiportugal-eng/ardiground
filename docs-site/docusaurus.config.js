// The Ardiground documentation site.
//
// The user guide, at /guide, written here in ./guide.
//
// The look comes from the app's design system (src/css/custom.css): the same colours, fonts and
// hand-drawn shapes. The site is dark only, like the app.

import { themes as prismThemes } from 'prism-react-renderer';

const repo = 'https://github.com/mentaiportugal-eng/ardiground';

/** @type {import('@docusaurus/types').Config} */
const config = {
  title: 'Ardiground Docs',
  tagline: 'From an electronics idea to working code, circuit, simulation and enclosure.',
  favicon: 'img/favicon.ico',
  url: 'https://ardiground-docs.vercel.app',
  baseUrl: '/',
  organizationName: 'mentaiportugal-eng',
  projectName: 'ardiground',
  trailingSlash: false,

  // A broken link is reported in the build log, not fatal, so it doesn't stop the site from publishing.
  onBrokenLinks: 'warn',
  markdown: {
    // .md files are plain Markdown, .mdx files may use components.
    format: 'detect',
    hooks: { onBrokenMarkdownLinks: 'warn' },
  },

  i18n: { defaultLocale: 'en', locales: ['en'] },

  presets: [
    [
      'classic',
      /** @type {import('@docusaurus/preset-classic').Options} */
      ({
        docs: {
          id: 'guide',
          path: 'guide',
          routeBasePath: 'guide',
          sidebarPath: './sidebars.guide.js',
          editUrl: `${repo}/edit/main/docs-site/`,
        },
        blog: false,
        theme: { customCss: './src/css/custom.css' },
      }),
    ],
  ],

  themeConfig:
    /** @type {import('@docusaurus/preset-classic').ThemeConfig} */
    ({
      image: 'img/project-file.svg',
      colorMode: { defaultMode: 'dark', disableSwitch: true, respectPrefersColorScheme: false },
      navbar: {
        title: 'Ardiground',
        logo: { alt: 'Ardiground', src: 'img/logo.svg' },
        items: [
          { type: 'docSidebar', docsPluginId: 'guide', sidebarId: 'guide', position: 'left', label: 'User guide' },
          { href: 'https://ardiground-jade.vercel.app', label: 'Open Ardiground', position: 'right' },
          { href: repo, label: 'GitHub', position: 'right' },
        ],
      },
      footer: {
        links: [
          {
            title: 'Docs',
            items: [
              { label: 'User guide', to: '/guide' },
            ],
          },
          {
            title: 'Ardiground',
            items: [
              { label: 'Open the app', href: 'https://ardiground-jade.vercel.app' },
              { label: 'GitHub', href: repo },
            ],
          },
        ],
        copyright: `Ardiground · ${new Date().getFullYear()}`,
      },
      prism: {
        theme: prismThemes.vsDark,
        darkTheme: prismThemes.vsDark,
        additionalLanguages: ['bash', 'cpp', 'json', 'python'],
      },
      docs: { sidebar: { hideable: true } },
    }),
};

export default config;
