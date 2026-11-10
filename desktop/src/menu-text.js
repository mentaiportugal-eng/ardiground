'use strict';
// Words in the desktop app's own menu and dialogs, in the languages the workspace offers.
// The workspace reports its language through the bridge, so both always match.

const LANGUAGES = ['en', 'pt-BR', 'pt-PT'];

const EN = {
  file: 'File',
  newProject: 'New project',
  openFile: 'Open project file…',
  openRecent: 'Open recent',
  noRecent: 'No recent files',
  clearRecent: 'Clear recent files',
  exportProject: 'Export project…',
  settings: 'Settings',
  changeServer: 'Change server…',
  signOut: 'Sign out',
  quit: 'Quit',
  edit: 'Edit',
  undo: 'Undo',
  redo: 'Redo',
  cut: 'Cut',
  copy: 'Copy',
  paste: 'Paste',
  delete: 'Delete',
  selectAll: 'Select all',
  view: 'View',
  back: 'Back',
  forward: 'Forward',
  home: 'Home',
  aiCreator: 'AI Project Creator',
  myProjects: 'My Projects',
  hardware: 'Hardware Library',
  examples: 'Examples',
  community: 'Community',
  toggleSidebar: 'Show or hide the side menu',
  project: 'Project',
  overview: 'Overview',
  circuit: 'Circuit',
  code: 'Code',
  model: '3D Model',
  playground: 'Playground',
  documentation: 'Documentation',
  compile: 'Compile',
  run: 'Run',
  docs: 'Ardiground documentation',
  keyboardShortcuts: 'Keyboard shortcuts',
  reportProblem: 'Report a problem',
  reload: 'Reload',
  devTools: 'Developer tools',
  actualSize: 'Actual size',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  fullScreen: 'Full screen',
  help: 'Help',
  about: 'About Ardiground',
  version: 'Version',
  serverLabel: 'Server',
  ok: 'OK',
  close: 'Close',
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
  newProject: 'Novo projeto',
  openFile: 'Abrir arquivo de projeto…',
  openRecent: 'Abrir recente',
  noRecent: 'Nenhum arquivo recente',
  clearRecent: 'Limpar arquivos recentes',
  exportProject: 'Exportar projeto…',
  settings: 'Configurações',
  changeServer: 'Trocar de servidor…',
  signOut: 'Sair da conta',
  quit: 'Sair',
  edit: 'Editar',
  undo: 'Desfazer',
  redo: 'Refazer',
  cut: 'Cortar',
  copy: 'Copiar',
  paste: 'Colar',
  delete: 'Excluir',
  selectAll: 'Selecionar tudo',
  view: 'Exibir',
  back: 'Voltar',
  forward: 'Avançar',
  home: 'Início',
  aiCreator: 'Criador de projetos com IA',
  myProjects: 'Meus projetos',
  hardware: 'Biblioteca de hardware',
  examples: 'Exemplos',
  community: 'Comunidade',
  toggleSidebar: 'Mostrar ou ocultar o menu lateral',
  project: 'Projeto',
  overview: 'Visão geral',
  circuit: 'Circuito',
  code: 'Código',
  model: 'Modelo 3D',
  playground: 'Playground',
  documentation: 'Documentação',
  compile: 'Compilar',
  run: 'Executar',
  docs: 'Documentação do Ardiground',
  keyboardShortcuts: 'Atalhos de teclado',
  reportProblem: 'Relatar um problema',
  reload: 'Recarregar',
  devTools: 'Ferramentas do desenvolvedor',
  actualSize: 'Tamanho real',
  zoomIn: 'Ampliar',
  zoomOut: 'Reduzir',
  fullScreen: 'Tela cheia',
  help: 'Ajuda',
  about: 'Sobre o Ardiground',
  version: 'Versão',
  serverLabel: 'Servidor',
  ok: 'OK',
  close: 'Fechar',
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
  noRecent: 'Nenhum ficheiro recente',
  clearRecent: 'Limpar ficheiros recentes',
  settings: 'Definições',
  signOut: 'Terminar sessão',
  delete: 'Eliminar',
  view: 'Ver',
  myProjects: 'Os meus projetos',
  toggleSidebar: 'Mostrar ou esconder o menu lateral',
  reportProblem: 'Comunicar um problema',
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
