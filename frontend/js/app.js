import {DeviceControl} from './device-control.js';
import {rows,labels,vehicle,unit,wsUrl,STOP} from './config.js';
import {Api} from './api-client.js';
import {monitor} from './ws-client.js';
import {interpret} from './ai-client.js';
import {AudioManager} from './audio-manager.js';
import {Controller,checkProposal,classify,invoked} from './command-controller.js';
import {el,log,wave} from './ui.js';

import {DialogMic} from './dialog-mic.js';
import {ListenSession,voiceIntent} from './conversation.js';
let dialog=null;
const isDialog=()=>el('activation').value==='dialog';
const api=new Api(), mic=new AudioManager(wave), pending=new Map();
let connected=false, restOK=false, remote=false, request=null, loggingIn=false, audioUrl=null;
const provider=()=>el('provider').value;
let physical=false;
const device=new DeviceControl(api,unit,wsUrl.replace('/ws/vehiculos/', '/ws/control/'),message=>{
  el('device').textContent=message;log(message);update(controller.state,'');
},message=>{
  el('device').textContent=message;
  controller.stop(message,false,true);
});
function connectChannels(){
  ws.start();
  if(physical){el('device').textContent='Buscando la ESP8266…';device.connect();}
}
const allowed=()=>physical ? new Set([...api.catalog.keys()].filter(code=>device.codes.has(code))) : remote || provider()!=='local' ? api.catalog : labels;
const ready=()=>!loggingIn && (!remote || (connected && restOK && api.token && (!physical || device.ready))) &&
  (provider()==='local' ? !remote : Boolean(api.token));
const controller=new Controller({send,update,ready,canStop:()=>!remote || Boolean(api.token && restOK && (!physical || device.ready)),
  cancelCapture:()=>{mic.cancel();request?.abort();},validate:p=>checkProposal(p,rows,allowed())});

function update(state,message) {
  if((state==='ERROR' || state==='DESARMADO') && dialog){
    dialog.listener.close(); dialog.meter.close();dialog.transcription.abort(); dialog=null; window.speechSynthesis?.cancel();
  }
  el('reconnect').hidden=!remote || !api.token || (connected && (!physical || device.ready)) || controller.active || loggingIn;
  el('state').textContent=state;
  el('confirm').hidden=isDialog();
  el('active-command').textContent=(state==='PARANDO' || controller.stopping)?'Solicitando parada…':
    state==='ERROR'?'Revisar consola':controller.activeCode!=null?labels.get(controller.activeCode):
    controller.active?'Orden en curso':'Sin orden activa';
  if(message) {el('hint').textContent=message;log(message);}
  const idle=state==='HABILITADO';
  el('arm').disabled=controller.armed || controller.active || !!controller.stopping || !ready();
  el('record').disabled=!idle || isDialog();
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
  if(state==='HABILITADO' && isDialog()) el('hint').textContent=dialog?.awake?'Te escucho.':'Esperando «Alexa»…';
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
  if(physical)return device.send(code);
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
// Some browsers populate the voice list asynchronously after the first request.
window.speechSynthesis?.getVoices();
function say(text) {
  if(dialog){dialog.lastReply=text;dialog.replyTime=performance.now();}
  el('hint').textContent=text; log('Asistente · '+text);
  if(window.speechSynthesis && window.SpeechSynthesisUtterance){
    window.speechSynthesis.cancel();
    const speech=new SpeechSynthesisUtterance(text);speech.lang='es-MX';
    const voices=window.speechSynthesis.getVoices().filter(v=>/^es(?:[-_]|$)/i.test(v.lang));
    const feminine=/\b(sabina|dalia|helena|elvira|paulina|m[oó]nica|laura|luciana|paloma|conchita|ximena|carlota|esperanza|salome|salomé|angelica|angélica|female|femenina)\b/i;
    const candidates=voices.filter(v=>feminine.test(v.name));
    const voice=candidates.find(v=>/^es[-_]MX$/i.test(v.lang)) || candidates[0];
    if(!voice){
      log('Audio de respuesta no disponible. Falta una voz femenina en español en este navegador.');
      return;
    }
    speech.voice=voice;
    speech.lang=voice.lang;
    window.speechSynthesis.speak(speech);
  }
}
async function startDialog(){
  const listener=new ListenSession(), meter=new DialogMic(wave);
  const session=dialog={listener,meter,transcription:new AbortController(),awake:false,history:[]};
  el('hint').textContent='Solicitando acceso al micrófono…';
  async function fallback(reason){
    if(dialog!==session || session.fallback)return;
    session.fallback=true;listener.close();
    try{
      await meter.fallback(async blob=>{
        if(dialog!==session || session.pendingClip)return;
        session.pendingClip=true;
        const generation=session.haltGeneration;
        let result;
        try{
          result=await interpret({provider:'gemini',blob,token:api.token,transcribe:true,signal:session.transcription.signal});
        }catch(e){if(dialog===session)controller.stop(e.message,controller.active,true);}
        finally{session.pendingClip=false;}
        if(dialog===session && generation===session.haltGeneration && result?.transcripcion)await hear(result.transcripcion);
      });
      if(dialog===session){log(reason);el('hint').textContent='Micrófono activo · escucha con Gemini. Di «Alexa».';}
    }catch(e){if(dialog===session)controller.stop('Error al preparar audio: '+e.message,controller.active,true);}
  }
  try{
    await meter.open();if(dialog!==session)return;
    el('hint').textContent='Micrófono activo. Di «Alexa».';
    try{listener.start(hear,fallback);}catch(e){await fallback(e.message);}
  }catch(e){
    const detail={NotAllowedError:'Permiso denegado. Permite el micrófono en los ajustes del sitio.',
      NotFoundError:'No se encontró un dispositivo de entrada.',NotReadableError:'No se pudo abrir el dispositivo de entrada.'};
    if(dialog===session)controller.stop(detail[e.name] || 'Micrófono: '+e.message,false,true);
  }
}
async function haltDialog(session){
  if(controller.state==='PARANDO')return;
  session.turn=(session.turn || 0)+1;
  session.nextCommand=null;session.nextAddressed=false;
  session.haltGeneration=(session.haltGeneration || 0)+1;
  window.speechSynthesis?.cancel();
  if(await controller.halt() && dialog===session){
    session.history.push({rol:'asistente',texto:'Movimiento detenido.'});
    session.history=session.history.slice(-8);
    const next=session.nextCommand;session.nextCommand=null;
    if(next)await hear(next);else say('Movimiento detenido. Te escucho.');
  }
}
async function hear(raw){
  const session=dialog;
  if(!session || !raw.trim()) return;
  const intent=voiceIntent(raw,session.awake);
  if(intent.kind==='end'){await controller.stop('Escucha detenida');return;}
  if(intent.kind==='stop'){await haltDialog(session);return;}
  if(controller.state==='PARANDO' && invoked(raw)){session.nextCommand=raw;return;}
  const echo=raw.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  const previous=session.lastReply?.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  if((window.speechSynthesis?.speaking && !invoked(raw)) || (echo===previous && performance.now()-session.replyTime<12000)
      || intent.kind==='ignore' || !controller.armed) return;
  if(invoked(raw) && controller.state==='ENVIANDO'){
    session.nextCommand=raw;return;
  }
  if(invoked(raw) && controller.state==='INTERPRETANDO'){
    request?.abort();
  }else if(!['HABILITADO','PROPUESTA'].includes(controller.state)) return;
  const turn=session.turn=1+(session.turn || 0);
  session.awake=true;
  if(intent.kind==='wake'){session.nextAddressed=true;say('Te escucho.');return;}
  const addressed=invoked(raw) || session.nextAddressed===true;
  session.nextAddressed=false;
  clearTimeout(controller.expire);controller.proposal=null;
  el('json').textContent='Sin propuesta';el('intent').textContent='—';
  controller.show('INTERPRETANDO');el('transcript').textContent=raw;
  const start=performance.now();
  try{
    request=new AbortController();
    const exact=addressed ? classify(intent.text,rows) : null;
    const reply=exact?.valido && checkProposal(exact,rows,allowed()) ? {propuesta:exact,respuesta:''} : await interpret({provider:'gemini',text:intent.text,history:session.history,
      token:api.token,signal:request.signal});
    if(dialog!==session || session.turn!==turn)return;
    if(typeof reply.respuesta!=='string' || !('propuesta' in reply))throw Error('Actualiza el servicio de conversación en EC2.');

    controller.show('HABILITADO');
    el('ai').textContent=reply.propuesta===exact && exact?'Catálogo local':'Respondió · Gemini';
    el('latency').textContent=Math.round(performance.now()-start)+' ms';
    el('transcript').textContent=raw;log('Tú · '+raw);
    if(reply.propuesta?.codigo==='9' && checkProposal(reply.propuesta,rows,allowed())){
      await haltDialog(session);return;
    }
    let answer=reply.respuesta;
    if(reply.propuesta){
      if(!addressed) answer='Para cambiar el movimiento, comienza la orden con Alexa.';
      else if(await controller.sustain(reply.propuesta)){
        answer=labels.get(Number(reply.propuesta.codigo))+'.';
        if(physical && !device.gesture){
          controller.active=false;controller.activeCode=null;
          controller.show('HABILITADO');
        }
        el('intent').textContent=answer;
      }else answer='No se pudo activar ese movimiento.';
    }
    if(dialog===session){
      session.history.push({rol:'usuario',texto:intent.text},{rol:'asistente',texto:answer});
      session.history=session.history.slice(-8);
      const next=session.nextCommand;
      session.nextCommand=null;
      if(next) await hear(next); else say(answer);
    }
  }catch(e){if(dialog===session && session.turn===turn) await controller.stop(e.message,controller.active,true);}
}
el('arm').onclick=()=>{
  controller.arm();
  if(controller.armed && isDialog()) startDialog();
  if(controller.armed && el('activation').value==='alexa' && provider()!=='local') startRecording();
};
el('activation').onchange=()=>{
  controller.stop('Cambio de activación',false);
  el('dialog-help').hidden=!isDialog();
  if(isDialog()) el('provider').value='gemini';
  for(const option of el('provider').options) {
    option.disabled=(isDialog() && option.value!=='gemini') || (remote && option.value==='local');
  }
  update(controller.state,'');
};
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
el('phrase').onsubmit=e=>{
  e.preventDefault();
  const text=el('text').value.trim();
  if(isDialog() && dialog) hear(text); else if(text && !isDialog()) propose(null,text);
};
el('health').onclick=health;
el('reconnect').onclick=connectChannels;
el('login').onsubmit=async e=>{
  e.preventDefault(); if(loggingIn)return;
  await controller.stop('Verificando sesión',false);
  loggingIn=true;device.close();ws.close();connected=false;api.clear();el('ws').textContent='Sin sesión';
  el('session').textContent='Verificando acceso a la unidad 1…';update(controller.state,'');
  const pass=el('password').value;el('password').value='';
  try {
    const name=await api.login(el('email').value.trim(),pass);
    restOK=true; el('session').textContent='Sesión activa · '+name+' · Mandos activos: '+[...api.catalog.keys()].map(code=>labels.get(code)+' ('+code+')').join(', ');el('api').textContent='Disponible';
    if(remote)connectChannels(); await health();
  } catch(e){el('session').textContent=e.message;log(e.message);}
  finally{loggingIn=false; update(controller.state,'');}
};
el('mode').onchange=async()=>{
  await controller.stop('Cambio de destino',false);
  device.close();ws.close();connected=false;
  physical=el('mode').value==='device';remote=el('mode').value!=='local';
  el('device-status').hidden=!physical;
  el('device').textContent='Requiere sesión CONTROL';
  el('movement-label').textContent=physical?'Movimiento del carrito':'Movimiento virtual';
  el('provider').options[0].disabled=remote || isDialog();
  if(remote && provider()==='local') el('provider').value='gemini';
  el('ws').textContent=remote?'Requiere sesión CONTROL':'Local';
  if(remote && api.token)connectChannels();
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
