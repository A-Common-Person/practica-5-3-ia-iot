export const apiBase = 'https://vehiculo-iot-erik.duckdns.org';
export const vehicle = 1, STOP = 9;
export const unit = '/vehiculos/' + vehicle;
export const wsUrl = apiBase.replace('https:', 'wss:') + '/ws' + unit;
export const voiceUrl = ['127.0.0.1','localhost'].includes(location.hostname)
  ? 'http://127.0.0.1:8001/voice/interpret' : apiBase+'/voice/interpret';
const response = await fetch(new URL('../catalogo.json', import.meta.url));
if (!response.ok) throw Error('No se pudo cargar el catálogo de laboratorio.');
export const rows = await response.json();
export const labels = new Map(rows.map(row => [row.codigo,row.nombre]));
