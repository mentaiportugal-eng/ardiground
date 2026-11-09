'use strict';

const form = document.getElementById('form');
const input = document.getElementById('server');
const error = document.getElementById('error');

document.getElementById('local').addEventListener('click', () => {
  input.value = 'http://localhost:4200';
  input.focus();
});

window.ardigroundDesktop.info().then((info) => {
  if (info.server) input.value = info.server;
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  error.hidden = true;
  const result = await window.ardigroundSetup.setServer(input.value);
  if (!result.ok) {
    error.textContent = result.message;
    error.hidden = false;
  }
});
