import {apiBase, unit, vehicle, labels, STOP} from './config.js';
export class Api {
  constructor(fetcher=(url,options)=>fetch(url,options)) { this.fetcher=fetcher; this.clear(); }
  clear() { this.token=null; this.catalog=new Map(); }
  async request(path, {method='GET', body, token=this.token}={}) {
    const headers = {};
    if (body) headers['Content-Type']='application/json';
    if (token) headers.Authorization='Bearer '+token;
    const response = await this.fetcher(apiBase+path,{method,headers,redirect:'error',cache:'no-store',
      body:body ? JSON.stringify(body) : undefined, signal:AbortSignal.timeout(7500)});
    if (!response.ok) {
      const info = await response.json().catch(()=>({}));
      throw Error('HTTP '+response.status+(typeof info.detail==='string' ? ' · '+info.detail : ''));
    }
    let data;
    try { data=await response.json(); } catch { throw Error('HTTP '+response.status+' · JSON inválido'); }
    return {data,status:response.status};
  }
  async login(correo,password) {
    const {data} = await this.request('/auth/login',{method:'POST',body:{correo,password},token:null});
    const token=data?.access_token;
    if (typeof token !== 'string' || !token) throw Error('Respuesta de sesión incompleta.');
    const [{data:detail},{data:rows}] = await Promise.all([
      this.request(unit,{token}),this.request(unit+'/comandos',{token})]);
    if (detail?.id_vehiculo!==vehicle || detail.activo!==true || !Array.isArray(rows)) throw Error('Unidad o catálogo inválido.');
    const catalog=new Map(rows.filter(r=>r.id_vehiculo===vehicle && r.activo===true && labels.has(r.codigo)).map(r=>[r.codigo,r.nombre]));
    if (!catalog.has(STOP)) throw Error('El catálogo de la unidad carece de DETENER.');
    this.token=token; this.catalog=catalog;
    return detail.nombre;
  }
  async publish(codigo,id_evento) {
    if (!this.token || !labels.has(codigo)) throw Error('Código o sesión de laboratorio inválidos.');
    const result = await this.request(unit+'/sensores/movimientos',{method:'POST',body:{codigo,id_evento}});
    const e=result.data;
    if (result.status!==201 || e?.id_vehiculo!==vehicle || e.evento!=='movimiento' || e.codigo!==codigo || e.id_evento!==id_evento)
      throw Error('Acuse HTTP inesperado para el código '+codigo);
    return result;
  }
}
