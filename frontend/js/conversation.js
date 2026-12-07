export function voiceIntent(raw, awake) {
  const text=raw.trim();
  const wake=/^[¡!\s]*alexa(?=$|[\s,:;.!¡-])[\s,:;.!¡-]*/iu;
  const addressed=wake.test(text), command=text.replace(wake,'').trim();
  const normalized=command.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
    .replace(/[.,!¡]/g,'').trim();
  if(/^(?:por favor )?(?:deja de escuchar|termina la conversacion)(?: por favor)?$/.test(normalized))return {kind:'end'};
  if(/^(?:por favor )?(?:detente|detener|alto|para|parate|deten todo|deten todos los movimientos|deten (?:el carrito|la excavadora|el movimiento)|deja de moverte|quiero que te detengas)(?: por favor)?$/.test(normalized))
    return {kind:'stop'};
  if(!awake && !addressed)return {kind:'ignore'};
  return command ? {kind:'turn',text:command} : {kind:'wake'};
}

export class ListenSession {
  start(receive,fail){
    const Recognition=window.SpeechRecognition || window.webkitSpeechRecognition;
    if(!Recognition)throw Error('Reconocimiento no disponible');
    const rec=this.rec=new Recognition();
    rec.lang='es-MX';rec.continuous=true;rec.interimResults=false;
    rec.onresult=e=>{
      if(this.rec!==rec)return;
      const parts=[];
      for(let i=e.resultIndex;i<e.results.length;i++){
        if(e.results[i].isFinal)parts.push(e.results[i][0].transcript.trim());
      }
      const stop=parts.find(part=>voiceIntent(part,true).kind==='end') || parts.find(part=>voiceIntent(part,true).kind==='stop');
      if(parts.length)receive(stop || parts.join(' '));
    };
    rec.onerror=e=>{
      if(this.rec===rec && e.error!=='no-speech')fail('Reconocimiento de voz: '+e.error);
    };
    rec.onend=()=>{
      if(this.rec!==rec)return;
      this.retry=setTimeout(()=>{
        if(this.rec!==rec)return;
        try{rec.start();}catch{fail('La escucha se interrumpió. Vuelve a habilitarla.');}
      },300);
    };
    rec.start();
  }
  close(){
    const rec=this.rec;this.rec=null;
    clearTimeout(this.retry);
    if(rec){rec.onend=null;rec.onerror=null;rec.onresult=null;rec.abort();}
  }
}
