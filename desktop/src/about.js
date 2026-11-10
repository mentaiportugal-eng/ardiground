'use strict';
// The About window. Everything it shows arrives in the address, already translated.

const query = new URLSearchParams(location.search);
const set = (id, value) => {
  if (value) document.getElementById(id).textContent = value;
};
document.documentElement.lang = query.get('lang') || 'en';
set('version', query.get('version'));
set('version-label', query.get('versionLabel'));
set('server-label', query.get('serverLabel'));
set('server', query.get('server'));
set('ok', query.get('ok'));
document.getElementById('close').setAttribute('aria-label', query.get('close') || 'Close');

const close = () => window.close();
document.getElementById('ok').addEventListener('click', close);
document.getElementById('close').addEventListener('click', close);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' || event.key === 'Enter') close();
});
document.getElementById('ok').focus();
