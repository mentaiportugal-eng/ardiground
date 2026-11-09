'use strict';

const query = new URLSearchParams(location.search);
document.getElementById('server').textContent = query.get('server') || 'the server';
const reason = query.get('reason');
if (reason) document.getElementById('reason').textContent = `Details: ${reason}`;
document.getElementById('retry').addEventListener('click', () => window.ardigroundSetup.retry());
