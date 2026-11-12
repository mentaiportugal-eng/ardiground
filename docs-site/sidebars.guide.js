// The user guide, in the order someone meets Ardiground.

/** @type {import('@docusaurus/plugin-content-docs').SidebarsConfig} */
const sidebars = {
  guide: [
    'index',
    'accounts',
    {
      type: 'category',
      label: 'Building a project',
      collapsed: false,
      items: ['ai-project-creator', 'projects', 'circuit', 'code', 'playground', 'multiple-boards', 'enclosure', 'documentation-tab'],
    },
    'hardware-library',
    'ai-usage',
    'keyboard-shortcuts',
    'desktop-app',
  ],
};

export default sidebars;
