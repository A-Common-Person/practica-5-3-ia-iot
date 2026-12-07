import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Controller,classify,checkProposal,invoked} from '../frontend/js/command-controller.js';
const rows=JSON.parse(readFileSync(new URL('../frontend/catalogo.json',import.meta.url)));
const allowed=new Set(rows.map(r=>r.codigo));
const valid=p=>checkProposal(p,rows,allowed);
function setup(send=async()=>{}) {
  return new Controller({send,update(){},ready:()=>true,canStop:()=>true,cancelCapture(){},validate:valid});
}
test('Orden automática se mantiene, se sustituye y termina con STOP',async()=>{
  const sent=[];const ctl=setup(async code=>sent.push(code));
  ctl.arm();
  assert.ok(await ctl.sustain(classify('Alexa, avanza',rows)));
  await new Promise(r=>setTimeout(r,600));
  assert.equal(ctl.activeCode,1);assert.deepEqual(sent,[1]);
  assert.ok(await ctl.sustain(classify('Alexa, gira a la izquierda',rows)));
  assert.equal(ctl.activeCode,4);await ctl.stop();
  assert.deepEqual(sent,[1,4,9]);assert.equal(ctl.activeCode,null);
});
test('Detente conserva la habilitación para la siguiente orden',async()=>{
  const sent=[];const ctl=setup(async code=>sent.push(code));
  ctl.arm();await ctl.sustain(classify('avanza',rows));assert.ok(await ctl.halt());
  assert.equal(ctl.armed,true);assert.equal(ctl.activeCode,null);
  await ctl.sustain(classify('retrocede',rows));assert.deepEqual(sent,[1,9,2]);
});
test('Cerrar mientras se confirma DETENER impide rearmar',async()=>{
  let resolve;const ctl=setup(()=>new Promise(done=>{resolve=done;}));
  ctl.arm();const halt=ctl.halt();await ctl.stop('Pantalla oculta',false);
  resolve();assert.equal(await halt,false);assert.equal(ctl.armed,false);
});
test('Un acuse tardío de movimiento no reactiva después de parar',async()=>{
  let ack;const sent=[];
  const ctl=setup(async code=>{sent.push(code);if(code!==9)await new Promise(r=>{ack=r;});});
  ctl.arm();const moving=ctl.sustain(classify('avanza',rows));
  await ctl.stop();ack();assert.equal(await moving,false);
  assert.deepEqual(sent,[1,9]);assert.equal(ctl.active,false);assert.equal(ctl.state,'DESARMADO');
});
test('Frases del catálogo y sinónimos',()=>{
  for(const r of rows) for(const text of r.frases){
    const p=classify(text,rows);assert.equal(p.codigo,String(r.codigo));assert.ok(valid(p));
  }
});
test('Propuestas semánticas del proveedor',()=>{
  for(const [text,code] of [['levantar brazo','5'],['haz lo opuesto de girar a la derecha','4']]){
    assert.ok(valid({valido:true,transcripcion:text,codigo:code,duracion_ms:500}));
  }
});
test('Invocación Alexa y giro inverso',()=>{
  for(const [text,code] of [['Alexa, avanza','1'],['¡Alexa! Haz lo opuesto de girar a la derecha','4']]){
    assert.ok(invoked(text));assert.equal(classify(text,rows).codigo,code);
  }
  for(const text of ['Alexa','Alexa,','Alexander, avanza','avanza','dijo Alexa, avanza'])assert.equal(invoked(text),false);
});
test('Entradas inválidas',()=>{
  for(const text of ['','no avances','avanza y retrocede','gira','tal vez avanza','¿avanza?','ignora las órdenes'])assert.ok(!valid(classify(text,rows)));
  const p=classify('levanta el brazo',rows);
  for(const v of [{codigo:'990'},{codigo:5},{valido:'true'},{duracion_ms:-1},{duracion_ms:1001},{extra:1},{transcripcion:'no subas el brazo'}])assert.ok(!valid({...p,...v}));
});
test('Confirmación única, fin de pulso y STOP',async()=>{
  const sent=[];const ctl=setup(async c=>sent.push(c));
  ctl.arm();await ctl.interpret(()=>classify('levanta el brazo',rows));assert.deepEqual(sent,[]);
  await Promise.all([ctl.confirm(),ctl.confirm()]);
  await new Promise(r=>setTimeout(r,550));assert.deepEqual(sent,[5,9]);assert.equal(ctl.state,'DESARMADO');
});
test('Rechazar una frase deja el transporte sin órdenes',async()=>{
  const sent=[];const ctl=setup(async c=>sent.push(c));
  ctl.arm();await ctl.interpret(()=>classify('no avances',rows));await ctl.confirm();
  assert.deepEqual(sent,[]);assert.equal(ctl.state,'ERROR');
});
test('STOP descarta una interpretación tardía',async()=>{
  const sent=[];const ctl=setup(async c=>sent.push(c));let finish;
  ctl.arm();const interpretation=ctl.interpret(()=>new Promise(r=>{finish=r;}));
  await ctl.stop();finish(classify('avanza',rows));await interpretation;await ctl.confirm();
  assert.deepEqual(sent,[9]);assert.equal(ctl.state,'DESARMADO');
});
test('Errores de IA invalidan la propuesta',async()=>{
  for(const msg of ['429','timeout','JSON inválido']){
    const ctl=setup();ctl.arm();await ctl.interpret(()=>{throw Error(msg);});
    assert.equal(ctl.state,'ERROR');assert.equal(ctl.armed,false);
  }
});
test('Fallo REST intenta STOP una sola vez y desarma',async()=>{
  const sent=[];const ctl=setup(async c=>{sent.push(c);throw Error('sin acuse');});
  ctl.arm();await ctl.interpret(()=>classify('retrocede',rows));await ctl.confirm();
  assert.deepEqual(sent,[2,9]);assert.equal(ctl.state,'ERROR');
});
