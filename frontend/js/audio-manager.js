const formats=['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus'];
export class AudioManager {
  constructor(wave) { this.wave=wave; this.generation=0; }
  cancel() {
    this.generation++; clearTimeout(this.timer); cancelAnimationFrame(this.frame);
    if (this.rec?.state==='recording') this.rec.stop();
    this.stream?.getTracks().forEach(t=>t.stop()); this.stream=null;
    this.context?.close().catch(()=>{}); this.context=null;
    this.rec=null; this.wave(null);
  }
  finish() { if(this.rec?.state==='recording') this.rec.stop(); }
  async start(done,fail) {
    this.cancel();
    const gen=this.generation;
    const mime=formats.find(type=>globalThis.MediaRecorder?.isTypeSupported(type));
    if(!mime || !navigator.mediaDevices?.getUserMedia) throw Error('Micrófono no disponible. Usa el texto de prueba.');
    const stream=await navigator.mediaDevices.getUserMedia({audio:true});
    if(gen!==this.generation) { stream.getTracks().forEach(t=>t.stop()); return; }
    this.stream=stream;
    try {
      const rec=this.rec=new MediaRecorder(stream,{mimeType:mime,audioBitsPerSecond:64000});
      const chunks=[]; let bytes=0;
      rec.ondataavailable=e=>{
        if(gen!==this.generation) return;
        bytes+=e.data.size;
        if(bytes>2000000){this.cancel(); fail(Error('Grabación mayor a 2 MB')); return;}
        if(e.data.size) chunks.push(e.data);
      };
      rec.onerror=()=>{if(gen===this.generation){this.cancel(); fail(Error('Falló la grabación'));}};
      rec.onstop=()=>{
        if(gen!==this.generation) return;
        const blob=new Blob(chunks,{type:rec.mimeType}); this.cancel();
        if (blob.size) done(blob); else fail(Error('Grabación vacía'));
      };
      this.context=new AudioContext();
      const analyser=this.context.createAnalyser(); analyser.fftSize=256;
      this.context.createMediaStreamSource(stream).connect(analyser);
      const samples=new Uint8Array(analyser.fftSize);
      const draw=()=>{ analyser.getByteTimeDomainData(samples); this.wave(samples); this.frame=requestAnimationFrame(draw); };
      draw(); rec.start(200); this.timer=setTimeout(()=>{
        if(gen!==this.generation || rec.state!=='recording') return;
        this.cancel(); fail(Error('Límite de 60 segundos. Vuelve a grabar y pulsa Finalizar.'));
      },60000);
    } catch(e) {this.cancel(); throw e;}
  }
}
