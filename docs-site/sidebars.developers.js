// The developer docs, from the repository's docs folder. Ids are the file names.

/** @type {import('@docusaurus/plugin-content-docs').SidebarsConfig} */
const sidebars = {
  developers: [
    {
      type: 'category',
      label: 'Product and design',
      collapsed: false,
      items: ['PRD', 'ARCHITECTURE', 'DECISIONS', 'IMPLEMENTATION_ROADMAP', 'UI_REDESIGN'],
    },
    {
      type: 'category',
      label: 'How it works',
      collapsed: false,
      items: ['AI_PROJECT_CREATOR', 'HARDWARE_CATALOGUE', 'CIRCUIT_FIRMWARE_PIPELINE', '3D_MODEL_EDITOR', 'PROJECT_FILE_FORMAT', 'INTEGRATIONS'],
    },
    {
      type: 'category',
      label: 'Running it',
      collapsed: false,
      items: ['DEPLOY_VERCEL', 'SECURITY'],
    },
  ],
};

export default sidebars;
