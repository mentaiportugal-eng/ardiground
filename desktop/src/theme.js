// The desktop app's own windows follow Windows' light or dark setting, using the same dark
// theme as the web app (tokens.css, :root[data-theme='dark']).
(() => {
  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  const apply = () => {
    if (dark.matches) document.documentElement.dataset.theme = 'dark';
    else delete document.documentElement.dataset.theme;
  };
  apply();
  dark.addEventListener('change', apply);
})();
