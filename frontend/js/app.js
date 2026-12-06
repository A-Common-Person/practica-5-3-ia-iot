import {rows,labels,vehicle,STOP} from './config.js';
import {Api} from './api-client.js';
import {monitor} from './ws-client.js';
import {interpret} from './ai-client.js';
import {AudioManager} from './audio-manager.js';
import {Controller,checkProposal,classify,invoked} from './command-controller.js';
import {el,log,wave} from './ui.js';

const api=new Api(), mic=new AudioManager(wave), pending=new Map();
let connected=false, restOK=false, remote=false, request=null, loggingIn=false, audioUrl=null;
const provider=()=>el('provider').value;
const allowed=()=>remote || provider()!=='local' ? api.catalog : labels;
const ready=()=>!loggingIn && (!remote || (connected && restOK && api.token)) &&
  (provider()==='local' ? !remote : Boolean(api.token));
const controller=new Controller({send,update,ready,canStop:()=>!remote || Boolean(api.token && restOK),
  cancelCapture:()=>{mic.cancel();request?.abort();},validate:p=>checkProposal(p,rows,allowed())});

function update(state,message) {
  el('state').textContent=state;
  if(message) {el('hint').textContent=message;log(message);}
  const idle=state==='HABILITADO';
  el('arm').disabled=controller.armed || controller.active || !!controller.stopping || !ready();
  el('record').disabled=!idle;
  el('try').disabled=!idle; el('finish').disabled=state!=='GRABANDO';
  el('confirm').disabled=state!=='PROPUESTA';
  for(const id of ['provider','mode','signin','activation']) el(id).disabled=controller.active || !!controller.stopping || loggingIn;
  if(state==='PROPUESTA') {
    const p=controller.proposal;
    el('json').textContent=JSON.stringify(p,null,2);
    el('intent').textContent=labels.get(Number(p.codigo))+' · '+p.codigo;
    el('hint').textContent='Revisa la transcripción y confirma antes de 15 segundos.';
  }
  if(state==='HABILITADO') {
    el('intent').textContent='—'; el('json').textContent='Sin propuesta'; el('transcript').textContent='—';
    el('latency').textContent='—'; el('hint').textContent=provider()==='local'?'Escribe una frase para ensayar o graba para escuchar tu micrófono.':'Graba una instrucción o escribe una frase de prueba.';
  }
  if(state==='GRABANDO') el('hint').textContent=el('activation').value==='alexa'?
    'Di «Alexa» y la orden en una sola frase. Pulsa Finalizar cuando termines.':
    'Grabando. Pulsa Finalizar al terminar de hablar.';
  if(state==='INTERPRETANDO') el('hint').textContent='Interpretando la instrucción…';
}
function match(e) {
  const item=pending.get(e.id_evento);
  const own=item && e.evento==='movimiento' && e.id_vehiculo===vehicle && item.code===e.codigo;
  const status=[e.evento,e.codigo,e.id_evento,e.timestamp,own?'Coincide con el envío':''].filter(v=>v!=null && v!=='').join(' · ');
  el('event').textContent=status; log('WSS · '+status);
  if(own) item.resolve();
}
const ws=monitor((message,ok)=>{
  connected=ok; el('ws').textContent=message; update(controller.state,'');
},match,reason=>{
  connected=false;
  if (remote) controller.stop(reason,controller.armed || controller.active,true);
},()=>api.token);

async function send(code) {
  if(!remote) {log('Local · '+labels.get(code)+' · '+code);return;}
  if(!api.catalog.has(code)) throw Error('Código inactivo en la unidad 1');
  const id=crypto.randomUUID();
  let timer;
  const event=new Promise((resolve,reject)=>{
    pending.set(id,{code,resolve});
    timer=setTimeout(()=>reject(Error('Falta el evento WSS para '+id)),9500);
  });
  const started=performance.now(); log('Solicitud · '+code+' · '+id);
  const http=api.publish(code,id).then(()=>{
    const status='201 · '+code+' · '+id+' · '+Math.round(performance.now()-started)+' ms';
    el('http').textContent=status; log('HTTP '+status);
  }).catch(e=>{el('http').textContent=e.message;throw e;});
  try {await Promise.all([http,event]);}
  catch(e){log('Error · '+code+' · '+e.message);throw e;}
  finally {clearTimeout(timer);pending.delete(id);}
}
async function health() {
  try {
    const {data}=await api.request('/health',{token:null});
    restOK=data.api==='ok';
    el('api').textContent=restOK?'Disponible':'Sin verificar';
    el('rds').textContent=data.database==='ok'?'Disponible':data.database==='error'?'Error':'Sin verificar';
    if(!restOK || data.database==='error') throw Error('Fallo de diagnóstico API/RDS');
  } catch(e) {
    restOK=false;el('api').textContent='Revisar conexión'; if(el('rds').textContent!=='Error') el('rds').textContent='Sin verificar';
    if(remote) await controller.stop(e.message,false,true); else log(e.message);
  }
  update(controller.state,'');
}
async function propose(blob,text) {
  const ticket=controller.epoch;
  await controller.interpret(async()=>{
    const start=performance.now(), selected=provider();
    request=new AbortController();
    let p;
    try {
      p=selected==='local'?classify(text,rows):await interpret({provider:selected,blob,text,token:api.token,signal:request.signal});
    } catch(e) {
      if(ticket===controller.epoch) el('ai').textContent='Error · '+selected;
      throw e;
    }
    if(el('activation').value==='alexa' && p && !invoked(p.transcripcion)) {
      p={valido:false,transcripcion:p.transcripcion,codigo:null,duracion_ms:0};
    }
    if(ticket===controller.epoch) {
      el('latency').textContent=Math.round(performance.now()-start)+' ms';
      el('transcript').textContent=typeof p?.transcripcion==='string'?p.transcripcion:'—';
      el('ai').textContent=selected==='local'?'Ensayo local':'Respondió · '+selected;
      if(p?.valido===false) el('json').textContent=JSON.stringify(p,null,2);
    }
    return p;
  });
}
el('arm').onclick=()=>{
  controller.arm();
  if(controller.armed && el('activation').value==='alexa' && provider()!=='local') startRecording();
};
el('activation').onchange=()=>controller.stop('Cambio de activación',false);
el('cancel').onclick=()=>controller.stop('Cancelado',false);
el('stop').onclick=()=>controller.stop();
el('confirm').onclick=()=>controller.confirm();
el('record').onclick=startRecording;
async function startRecording(){
  const ticket=controller.epoch;
  controller.show('PREPARANDO','Abriendo el micrófono…');
  try {
    await mic.start(blob=>{
      if(provider()!=='local') return propose(blob,null);
      if(audioUrl) URL.revokeObjectURL(audioUrl);
      audioUrl=URL.createObjectURL(blob);el('playback').src=audioUrl;el('playback').hidden=false;
      controller.stop('Grabación local lista para escuchar. Para transcribirla elige un proveedor y graba de nuevo.',false);
    },e=>controller.stop(e.message,false,true));
    if(ticket===controller.epoch && mic.rec?.state==='recording') controller.show('GRABANDO');
  } catch(e) {
    if(ticket===controller.epoch) controller.stop('Micrófono: '+e.message+' · Habilita y usa el texto de prueba.',false,true);
  }
}
el('finish').onclick=()=>mic.finish();
el('phrase').onsubmit=e=>{e.preventDefault(); if(el('text').value.trim()) propose(null,el('text').value.trim());};
el('health').onclick=health;
el('login').onsubmit=async e=>{
  e.preventDefault(); if(loggingIn)return;
  await controller.stop('Verificando sesión',false);
  loggingIn=true;ws.close();connected=false;api.clear();el('ws').textContent='Sin sesión';
  el('session').textContent='Verificando acceso a la unidad 1…';update(controller.state,'');
  const pass=el('password').value;el('password').value='';
  try {
    const name=await api.login(el('email').value.trim(),pass);
    restOK=true; el('session').textContent='Sesión activa · '+name+' · Mandos activos: '+[...api.catalog.keys()].map(code=>labels.get(code)+' ('+code+')').join(', ');el('api').textContent='Disponible';
    if(remote)ws.start(); await health();
  } catch(e){el('session').textContent=e.message;log(e.message);}
  finally{loggingIn=false; update(controller.state,'');}
};
el('mode').onchange=async()=>{
  await controller.stop('Cambio de destino',false);
  ws.close();connected=false;remote=el('mode').value==='aws';
  el('provider').options[0].disabled=remote;
  if(remote && provider()==='local') el('provider').value='gemini';
  el('ws').textContent=remote?'Requiere sesión CONTROL':'Local';
  if(remote && api.token)ws.start();
  el('ai').textContent='Sin verificar';update(controller.state,'');
};
el('provider').onchange=()=>{controller.stop('Cambio de intérprete',false);el('ai').textContent='Sin verificar';};
document.addEventListener('keydown',e=>{if(e.key==='Escape' && !e.repeat)controller.stop();});
document.addEventListener('visibilitychange',()=>{if(document.hidden)controller.stop('Pantalla oculta',false);});
window.addEventListener('pagehide',()=>controller.stop('Página cerrada',false));
for(const r of rows) {
  const li=document.createElement('li');li.textContent=r.codigo+' · '+r.nombre+' — «'+r.frases[0]+'»';
  el('examples').append(li);
}
wave(null); update(controller.state,'');
