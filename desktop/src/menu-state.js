'use strict';
// Plain helpers for the app menu, kept apart from Electron so they can be tested.

const RECENT_LIMIT = 8;

/** What the menu may ask the workspace to do. Anything else is never sent. */
const WEB_COMMANDS = new Set([
  'new-project',
  'export',
  'settings',
  'shortcuts',
  'sign-out',
  'go-home',
  'go-create',
  'go-projects',
  'go-hardware',
  'go-examples',
  'go-community',
  'toggle-sidebar',
  'tab-overview',
  'tab-circuit',
  'tab-code',
  'tab-model',
  'tab-playground',
  'tab-documentation',
  'compile',
  'run',
]);

/** The workspace shortcuts the Project menu shows. */
const SHOWN_SHORTCUTS = [
  'workspace.run',
  'workspace.overview',
  'workspace.circuit',
  'workspace.code',
  'workspace.model',
  'workspace.playground',
  'workspace.documentation',
];

const DEFAULT_SHORTCUTS = {
  'workspace.run': 'F5',
  'workspace.overview': 'Alt+1',
  'workspace.circuit': 'Alt+2',
  'workspace.code': 'Alt+3',
  'workspace.model': 'Alt+4',
  'workspace.playground': 'Alt+5',
  'workspace.documentation': 'Alt+6',
};

/** A combination as the workspace writes it: optional modifiers, then one key ("Mod+Shift+Z", "F5", "="). */
const COMBO = /^(?:(?:Mod|Alt|Shift)\+){0,3}(?:[A-Z0-9]|F(?:[1-9]|1[0-9]|2[0-4])|[=\-]|Delete|Backspace|Enter|Tab|Home|End|PageUp|PageDown|Insert|Arrow(?:Up|Down|Left|Right))$/;

/** The workspace's report, checked: anything unexpected falls back to the defaults. */
function menuState(value) {
  const reported = value && typeof value === 'object' ? value : {};
  const given = reported.shortcuts && typeof reported.shortcuts === 'object' ? reported.shortcuts : {};
  const shortcuts = {};
  for (const id of SHOWN_SHORTCUTS) {
    const combo = given[id];
    // An empty string means the person turned that shortcut off.
    shortcuts[id] = typeof combo === 'string' && (combo === '' || COMBO.test(combo)) ? combo : DEFAULT_SHORTCUTS[id];
  }
  return { project: reported.project === true, shortcuts };
}

/** Electron's spelling of a workspace combination, or null when there is none. */
function acceleratorFor(combo) {
  if (!combo || !COMBO.test(combo)) return null;
  return combo
    .split('+')
    .map((part) => (part === 'Mod' ? 'CmdOrCtrl' : part.startsWith('Arrow') ? part.slice(5) : part))
    .join('+');
}

/** The recent list with one file moved to the top. */
function addRecent(list, filePath) {
  const same = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
  return [filePath, ...list.filter((item) => !same(item, filePath))].slice(0, RECENT_LIMIT);
}

module.exports = { RECENT_LIMIT, WEB_COMMANDS, SHOWN_SHORTCUTS, menuState, acceleratorFor, addRecent };
