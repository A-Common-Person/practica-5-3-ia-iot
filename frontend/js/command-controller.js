export function normalize(text) {
  return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
    .replace(/[.,!¡]+/g,' ').trim().replace(/\s+/g,' ').replace(/^por favor | por favor$/g,'').trim();
}
const invocation = /^\s*[¡!]?alexa(?:[\s,.:;!¡-]+|$)/iu;
export function invoked(text) {
  return typeof text==='string' && invocation.test(text) && Boolean(text.replace(invocation,'').trim());
}
export function classify(text, rows) {
  const query = normalize(text.replace(invocation,''));
  const match = rows.find(r => r.frases.some(phrase => normalize(phrase) === query));
  return {valido:!!match, transcripcion:text, codigo:match ? String(match.codigo) : null, duracion_ms:match ? 500 : 0};
}
export function checkProposal(p, rows, allowed) {
  return p && Object.keys(p).sort().join() === 'codigo,duracion_ms,transcripcion,valido'
    && p.valido === true && typeof p.transcripcion === 'string' && p.transcripcion.length<=400
    && typeof p.codigo === 'string' && allowed.has(Number(p.codigo))
    && p.transcripcion.trim().length>0 && rows.some(row=>String(row.codigo)===p.codigo)
    && !/\b(no|nunca|tampoco)\b/.test(normalize(p.transcripcion))
    && Number.isInteger(p.duracion_ms) && p.duracion_ms >= 500 && p.duracion_ms <= 1000;
}

export class Controller {
  constructor({send, update, ready, canStop, cancelCapture, validate}) {
    Object.assign(this,{send,update,ready,canStop,cancelCapture,validate});
    this.epoch=0; this.state='DESARMADO'; this.armed=false; this.active=false; this.activeCode=null;
  }
  show(state, message='') { this.state=state; this.update(state,message); }
  clear() {
    this.epoch++; this.armed=false; this.proposal=null; this.active=false; this.activeCode=null;
    clearTimeout(this.expire); clearTimeout(this.pulse); this.cancelCapture();
  }
  arm() {
    if (this.stopping || !this.ready()) return;
    this.clear(); this.armed=true; this.show('HABILITADO');
  }
  async stop(message='DETENER', force=true, error=false) {
    const needed=force || this.active;
    this.clear(); this.show(error?'ERROR':'DESARMADO',message);
    if (this.stopping) return this.stopping;
    if (!needed || !this.canStop()) return;
    this.stopping=Promise.resolve().then(()=>this.send(9)).catch(e=>this.show('ERROR',e.message));
    this.update(this.state,'');
    try { await this.stopping; } finally { this.stopping=null; this.update(this.state,''); }
  }
  async interpret(getProposal) {
    if (!this.armed || !['HABILITADO','GRABANDO'].includes(this.state)) return;
    const ticket=this.epoch; this.show('INTERPRETANDO');
    try {
      const p=await getProposal();
      if (ticket!==this.epoch) return;
      if (!this.validate(p)) {
        const unclear=p?.valido===false && p.transcripcion==='';
        await this.stop(unclear?'No se distinguió la voz. Espera a ver GRABANDO y repite la orden.':
          'Instrucción rechazada. Comprueba la transcripción y los mandos activos de la unidad.',false,true);
        return;
      }
      this.proposal=Object.freeze({...p}); this.show('PROPUESTA');
      this.expire=setTimeout(()=>this.stop('La propuesta venció.',false),15000);
    } catch(e) { if(ticket===this.epoch) await this.stop(e.message,true,true); }
  }
  async halt() {
    if(this.stopping || this.state==='PARANDO')return false;
    this.clear();
    const ticket=this.epoch;
    this.show('PARANDO','Solicitando parada…');
    try{
      if(!this.canStop())throw Error('No se pudo enviar DETENER.');
      await this.send(9);
      if(this.epoch!==ticket)return false;
      if(!this.ready())throw Error('Conexión interrumpida después de DETENER.');
      this.armed=true;
      this.show('HABILITADO');
      return true;
    }catch(error){
      if(this.epoch===ticket)this.show('ERROR',error.message);
      return false;
    }
  }
  async sustain(p) {
    if(!this.armed || this.state!=='HABILITADO' || !this.ready() || !this.validate(p)) return false;
    const code=Number(p.codigo);
    if(code===9){await this.stop();return false;}
    const ticket=this.epoch;
    this.active=true;
    this.show('ENVIANDO');
    try {
      await this.send(code);
      if(ticket!==this.epoch)return false;
      this.activeCode=code;
      this.show('HABILITADO');
      return true;
    } catch(error) {
      if(ticket===this.epoch)await this.stop(error.message,true,true);
      return false;
    }
  }
  async confirm() {
    if (!this.armed || this.state!=='PROPUESTA' || !this.proposal || !this.ready()) return;
    const {codigo,duracion_ms}=this.proposal;
    if (codigo==='9') return this.stop();
    clearTimeout(this.expire); this.proposal=null; this.active=true; this.armed=false;
    const ticket=this.epoch; this.show('CONFIRMADO');
    this.pulse=setTimeout(()=>this.stop('Fin del pulso · DETENER'),duracion_ms);
    try { await this.send(Number(codigo)); }
    catch(e) { if(ticket===this.epoch) await this.stop(e.message,true,true); }
  }
}
