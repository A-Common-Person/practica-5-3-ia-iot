import test from 'node:test';
import assert from 'node:assert/strict';
import {ListenSession,voiceIntent} from '../frontend/js/conversation.js';

test('Ignora conversación ambiental hasta la invocación y admite seguimiento',()=>{
  assert.equal(voiceIntent('avanza',false).kind,'ignore');
  assert.equal(voiceIntent('Alexander, avanza',false).kind,'ignore');
  assert.equal(voiceIntent('¡Alexa!',false).kind,'wake');
  assert.deepEqual(voiceIntent('Alexa, avanza',false),{kind:'turn',text:'avanza'});
  assert.deepEqual(voiceIntent('¿y hacia el otro lado?',true),{kind:'turn',text:'¿y hacia el otro lado?'});
});
test('Detener tiene prioridad aunque la conversación esté dormida',()=>{
  for(const text of ['¡Detente!','Alexa, detente','alto por favor']){
    assert.equal(voiceIntent(text,false).kind,'stop');
  }
  assert.equal(voiceIntent('Alexa, deja de escuchar',true).kind,'end');
  assert.notEqual(voiceIntent('no te detengas',true).kind,'stop');
});
test('El reconocedor prioriza la parada y descarta resultados tardíos al cerrar',()=>{
  let received=[], rec;
  globalThis.window={SpeechRecognition:class{constructor(){rec=this;} start(){} abort(){}}};
  try{
    const session=new ListenSession();
    session.start(t=>received.push(t),assert.fail);
    const result=rec.onresult;
    const results=['Alexa, avanza','detente'].map(transcript=>Object.assign([{transcript}],{isFinal:true}));
    result({resultIndex:0,results});session.close();result({resultIndex:0,results});
    assert.deepEqual(received,['detente']);
  }finally{delete globalThis.window;}
});
