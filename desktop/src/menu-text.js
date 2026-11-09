'use strict';
// Words in the desktop app's own menu and dialogs, in the languages the workspace offers.
// The workspace reports its language through the bridge, so both always match.

const LANGUAGES = ['en', 'pt-BR', 'pt-PT'];

const EN = {
  file: 'File',
  openFile: 'Open project file…',
  changeServer: 'Change server…',
  quit: 'Quit',
  edit: 'Edit',
  undo: 'Undo',
  redo: 'Redo',
  cut: 'Cut',
  copy: 'Copy',
  paste: 'Paste',
  selectAll: 'Select all',
  view: 'View',
  reload: 'Reload',
  devTools: 'Developer tools',
  actualSize: 'Actual size',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  fullScreen: 'Full screen',
  help: 'Help',
  about: 'About Ardiground',
  server: 'Server: {server}',
  noServer: 'No server chosen yet.',
  openTitle: 'Open project file',
  projectType: 'Ardiground project',
  cantOpen: "{name} couldn't be opened: {reason}.",
  notArdg: 'not an .ardg file',
  tooLarge: 'larger than 10 MB',
};

const PT_BR = {
  file: 'Arquivo',
  openFile: 'Abrir arquivo de projeto…',
  changeServer: 'Trocar de servidor…',
  quit: 'Sair',
  edit: 'Editar',
  undo: 'Desfazer',
  redo: 'Refazer',
  cut: 'Cortar',
  copy: 'Copiar',
  paste: 'Colar',
  selectAll: 'Selecionar tudo',
  view: 'Exibir',
  reload: 'Recarregar',
  devTools: 'Ferramentas do desenvolvedor',
  actualSize: 'Tamanho real',
  zoomIn: 'Ampliar',
  zoomOut: 'Reduzir',
  fullScreen: 'Tela cheia',
  help: 'Ajuda',
  about: 'Sobre o Ardiground',
  server: 'Servidor: {server}',
  noServer: 'Nenhum servidor escolhido ainda.',
  openTitle: 'Abrir arquivo de projeto',
  projectType: 'Projeto Ardiground',
  cantOpen: 'Não foi possível abrir {name}: {reason}.',
  notArdg: 'não é um arquivo .ardg',
  tooLarge: 'maior que 10 MB',
};

const PT_PT = {
  ...PT_BR,
  file: 'Ficheiro',
  openFile: 'Abrir ficheiro de projeto…',
  changeServer: 'Mudar de servidor…',
  view: 'Ver',
  devTools: 'Ferramentas de programador',
  fullScreen: 'Ecrã inteiro',
  about: 'Acerca do Ardiground',
  noServer: 'Ainda não foi escolhido nenhum servidor.',
  openTitle: 'Abrir ficheiro de projeto',
  notArdg: 'não é um ficheiro .ardg',
  tooLarge: 'maior do que 10 MB',
};

const TEXT = { en: EN, 'pt-BR': PT_BR, 'pt-PT': PT_PT };

/** The workspace's language for an operating-system locale, matching how the workspace picks one. */
function languageFor(locale) {
  const value = String(locale ?? '').toLowerCase();
  if (value === 'pt-pt' || value === 'pt-ao' || value === 'pt-mz') return 'pt-PT';
  return value.startsWith('pt') ? 'pt-BR' : 'en';
}

function isLanguage(value) {
  return LANGUAGES.includes(value);
}

/** The text for one key, with {placeholders} filled in. Unknown languages fall back to English. */
function text(language, key, values = {}) {
  const words = TEXT[isLanguage(language) ? language : 'en'];
  return (words[key] ?? EN[key]).replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? ''));
}

module.exports = { LANGUAGES, TEXT, languageFor, isLanguage, text };
