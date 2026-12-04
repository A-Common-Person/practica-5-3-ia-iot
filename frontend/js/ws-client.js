import {vehicle,wsUrl} from './config.js';
const types=new Set(['estado_actual','movimiento','demo_movimiento']);
export function monitor(status,receive,lost,sessionToken) {
  let socket=null, timer, retry, attempt=0;
  function close() {
    clearTimeout(timer); clearTimeout(retry);
    const old=socket; socket=null; old?.close();
  }
  function connect() {
    close();
    const token=sessionToken();
    if (!token) { status('Requiere sesión CONTROL',false); return; }
    status('Conectando…',false);
    const ws=new WebSocket(wsUrl); socket=ws;
    function fail(reason,permanent=false) {
      if (socket!==ws) return;
      close(); lost(reason);
      if (permanent || attempt>=3) { status(reason+' · reconecta manualmente',false); return; }
      const delay=1000*2**attempt++;
      status(reason+' · reintento en '+delay/1000+' s',false);
      retry=setTimeout(connect,delay);
    }
    timer=setTimeout(()=>fail('Sin evento inicial'),9000);
    ws.onopen=()=>{
      if(socket!==ws) return;
      ws.send(JSON.stringify({tipo:'autenticar',token}));
      status('Autenticando · unidad 1',false);
    };
    ws.onerror=()=>{ if(socket===ws) lost('Error de transporte WSS'); };
    ws.onclose=e=>fail('Cierre WSS '+e.code,[1008,4401,4403,4404].includes(e.code));
    ws.onmessage=e=>{
      if (socket!==ws) return;
      let msg; try { msg=JSON.parse(e.data); } catch { return; }
      if (msg?.id_vehiculo!==vehicle || !types.has(msg.evento)) return;
      clearTimeout(timer); attempt=0; status('Conectado · unidad 1',true); receive(msg);
    };
  }
  return {start(){attempt=0; connect();},close};
}
