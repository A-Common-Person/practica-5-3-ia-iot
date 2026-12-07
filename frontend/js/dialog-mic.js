export class DialogMic {
  constructor(draw) { this.draw=draw; this.closed=false; }
  async open() {
    if (!navigator.mediaDevices?.getUserMedia) throw Error('Este navegador no permite abrir el micrófono. Abre la página por HTTPS.');
    this.context=new AudioContext();
    const resume=this.context.resume();
    const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true}});
    if(this.closed){stream.getTracks().forEach(track=>track.stop());return;}
    this.stream=stream;
    for(const track of stream.getAudioTracks()) track.enabled=!this.paused;
    await resume;
    if(this.closed)return;
    this.source=this.context.createMediaStreamSource(stream);
    const analyser=this.context.createAnalyser();analyser.fftSize=256;
    this.source.connect(analyser);
    const samples=new Uint8Array(analyser.fftSize);
    const draw=()=>{analyser.getByteTimeDomainData(samples);this.draw(samples);this.frame=requestAnimationFrame(draw);};
    draw();
  }
  async fallback(onClip) {
    await this.context.audioWorklet.addModule(new URL('./speech-segments.js',import.meta.url));
    if(this.closed)return;
    this.onClip=onClip;
    if(!this.paused)this.startSegments();
  }
  setPaused(paused){
    this.paused=paused;
    for(const track of this.stream?.getAudioTracks() || [])track.enabled=!paused;
    if(paused && this.node){
      this.source.disconnect(this.node);
      this.node.port.onmessage=null;
      this.node.port.close();
      this.node.disconnect();
      this.node=null;
    }
    if(!paused && this.onClip && !this.closed && !this.node)this.startSegments();
  }
  startSegments(){
    const node=this.node=new AudioWorkletNode(this.context,'speech-segments');
    node.port.onmessage=({data})=>{
      if(this.closed || this.paused || this.node!==node)return;
      const pcm=new Int16Array(data), header=new DataView(new ArrayBuffer(44));
      const chars=(pos,text)=>[...text].forEach((c,i)=>header.setUint8(pos+i,c.charCodeAt(0)));
      chars(0,'RIFF');header.setUint32(4,36+pcm.byteLength,true);chars(8,'WAVE');chars(12,'fmt ');
      header.setUint32(16,16,true);header.setUint16(20,1,true);header.setUint16(22,1,true);
      const rate=this.context.sampleRate;header.setUint32(24,rate,true);header.setUint32(28,rate*2,true);
      header.setUint16(32,2,true);header.setUint16(34,16,true);chars(36,'data');header.setUint32(40,pcm.byteLength,true);
      this.onClip(new Blob([header.buffer,pcm],{type:'audio/wav'}));
    };
    this.source.connect(this.node);this.node.connect(this.context.destination);
  }
  close(){
    this.closed=true;cancelAnimationFrame(this.frame);this.node?.disconnect();this.source?.disconnect();
    this.stream?.getTracks().forEach(track=>track.stop());this.context?.close().catch(()=>{});this.draw(null);
  }
}
