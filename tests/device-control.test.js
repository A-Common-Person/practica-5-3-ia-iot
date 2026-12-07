import test from 'node:test';
import assert from 'node:assert/strict';
import {DeviceControl} from '../frontend/js/device-control.js';

test('El control físico autentica, cambia el gesto y espera la parada de la ESP', async t=>{
  const frames=[];
  class Socket {
    send(raw){frames.push(JSON.parse(raw));}
    close(){}
    receive(data){this.onmessage({data:JSON.stringify(data)});}
  }
  const original=globalThis.WebSocket;
  globalThis.WebSocket=Socket;
  t.after(()=>{globalThis.WebSocket=original;});
  const status={dispositivo_en_linea:true,id_enlace:'link',mantenido:true,codigos_habilitados:[1,2,9,13]};
  const api={token:'test',request:async()=>({data:status})};
  const dev=new DeviceControl(api,'/unit','wss://example.invalid',()=>{},assert.fail);
  await dev.connect();
  const socket=dev.socket;
  socket.onopen();
  assert.equal(frames.pop().tipo,'autenticar');
  assert.equal(dev.ready,false);
  socket.receive({tipo:'listo'});
  const start=dev.send(1);
  const gesture=frames.pop();
  assert.equal(gesture.tipo,'iniciar');
  assert.equal(gesture.id_enlace,'link');
  const id_gesto=gesture.id_gesto;
  socket.receive({tipo:'movimiento_aplicado',id_gesto,codigo:1});
  await start;
  await dev.send(1);
  assert.equal(frames.length,0);
  const turn=dev.send(2);
  assert.deepEqual(frames.pop(),{tipo:'cambiar',id_gesto,codigo:2});
  socket.receive({tipo:'movimiento_aplicado',id_gesto,codigo:2});
  await turn;
  const stop=dev.send(9);
  assert.deepEqual(frames.pop(),{tipo:'soltar',id_gesto});
  socket.receive({tipo:'detencion_aplicada',id_gesto,codigo:9});
  socket.receive({tipo:'fin',id_gesto});
  await stop;
  assert.equal(dev.gesture,null);
  await assert.rejects(dev.send(20));
  dev.close();
});

test('Una unidad apagada no habilita el destino físico',async()=>{
  let problem;
  const dev=new DeviceControl({request:async()=>({data:{dispositivo_en_linea:false}})},'/unit','',()=>{},msg=>problem=msg);
  await dev.connect();
  assert.match(problem,/desconectada/);
  await assert.rejects(dev.send(1));
});
