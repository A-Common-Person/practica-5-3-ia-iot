import {voiceUrl} from './config.js';
export async function interpret({provider,blob,text,token,signal,history,transcribe}) {
  const data=new FormData(); data.append('proveedor',provider);
  if(transcribe)data.append('solo_transcribir','true');
  if(history) data.append('historial',JSON.stringify(history));
  if(blob) data.append('audio',blob,'voz'); else data.append('texto',text);
  const response=await fetch(voiceUrl,{method:'POST',headers:{Authorization:'Bearer '+token},
    body:data,signal:AbortSignal.any([signal,AbortSignal.timeout(35000)]),redirect:'error',cache:'no-store'});
  if (!response.ok) {
    const detail=await response.json().catch(()=>({}));
    throw Error('IA HTTP '+response.status+' · '+(typeof detail.detail==='string'?detail.detail:'Error de interpretación'));
  }
  return response.json();
}
