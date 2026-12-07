// Retain the start of short words and emit one bounded PCM clip after silence.
class SpeechSegments extends AudioWorkletProcessor {
  constructor(){super();this.reset();}
  reset(){this.blocks=[];this.length=0;this.voiced=0;this.quiet=0;}
  process(inputs){
    const frame=inputs[0]?.[0];if(!frame?.length)return true;
    let power=0;for(const v of frame)power+=v*v;
    const speech=power/frame.length>0.00006;
    this.blocks.push(frame.slice());this.length+=frame.length;
    if(speech){this.voiced+=frame.length;this.quiet=0;}else this.quiet+=frame.length;
    if(!this.voiced && this.length>sampleRate*0.25)this.length-=this.blocks.shift().length;
    if(this.voiced && (this.quiet>=sampleRate*0.85 || this.length>=Math.min(sampleRate*15,900000))){
      if(this.voiced>sampleRate*0.065){
        const pcm=new Int16Array(this.length);let i=0;
        for(const block of this.blocks)for(const v of block)pcm[i++]=Math.max(-1,Math.min(1,v))*32767;
        this.port.postMessage(pcm.buffer,[pcm.buffer]);
      }
      this.reset();
    }
    return true;
  }
}
registerProcessor('speech-segments',SpeechSegments);
