const { protocol, hostname, port } = window.location;
const scheme = protocol.replace(':', '').toUpperCase();
const effectivePort = port || (protocol === 'https:' ? '443' : '80');
document.getElementById('connection').textContent =
  `${scheme} | Dominio: ${hostname} | Puerto: ${effectivePort}`;
