import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

test('Descarta silencio y conserva una palabra corta tras la pausa',()=>{
  const clips=[];
  let Segmenter;
  vm.runInNewContext(readFileSync(new URL('../frontend/js/speech-segments.js',import.meta.url),'utf8'),{
    sampleRate:16000, AudioWorkletProcessor:class{},
    registerProcessor:(_name,processor)=>{Segmenter=processor;}
  });
  const node=new Segmenter();
  node.port={postMessage:data=>clips.push(new Int16Array(data))};
  function feed(count,level){
    for(let i=0;i<count;i++)node.process([[new Float32Array(128).fill(level)]]);
  }
  feed(300,0);
  assert.equal(clips.length,0);
  feed(25,.1);feed(120,0);
  assert.equal(clips.length,1);
  assert.equal(clips[0].filter(v=>v!==0).length,25*128);
});
