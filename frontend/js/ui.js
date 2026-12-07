export const el=id=>document.getElementById(id);
export function log(message) {
  const item=document.createElement('li');
  const time=document.createElement('time');
  time.textContent=new Date().toLocaleTimeString('es-MX',{hour12:false});
  item.append(time,document.createTextNode(' '+message)); el('log').prepend(item);
  while(el('log').children.length>60) el('log').lastChild.remove();
}
export function wave(samples) {
  const canvas=el('wave'), ctx=canvas.getContext('2d'), {width:w,height:h}=canvas;
  ctx.clearRect(0,0,w,h); ctx.beginPath(); ctx.strokeStyle='#ffc20e'; ctx.lineWidth=2.5;
  const data=samples??[128,128];
  data.forEach((v,i)=>{const x=i*w/(data.length-1),y=h*v/256; if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y);});
  ctx.stroke();
}
