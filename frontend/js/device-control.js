// Protocol shared with the joystick on /ws/control/{unidad}.
const heldCodes = new Set([1, 2, 3, 4, 5, 6, 10, 11]);

export class DeviceControl {
  constructor(api, unit, url, changed, lost) {
    Object.assign(this, {api, unit, url, changed, lost});
    this.close();
  }

  close() {
    const socket = this.socket;
    this.socket = null;
    socket?.close();
    clearTimeout(this.timer);
    this.pending?.reject(Error('Canal de control cerrado'));
    this.pending = null;
    this.gesture = null;
    this.applied = null;
    this.link = null;
    this.order = 0;
    this.ready = false;
    this.codes = new Set();
    this.generation = (this.generation || 0) + 1;
  }

  async connect() {
    this.close();
    const generation = this.generation;
    const fail = message => {
      if (generation !== this.generation) return;
      this.close();
      this.lost(message);
    };
    try {
      const {data} = await this.api.request(this.unit + '/control/prueba');
      if (generation !== this.generation) return;
      if (!data.dispositivo_en_linea || !data.id_enlace) throw Error('ESP8266 desconectada');
      this.link = data.id_enlace;
      this.continuous = data.mantenido === true;
      this.codes = new Set(data.codigos_habilitados);
      if (!this.codes.has(9)) throw Error('DETENER no está disponible en la unidad');
      const socket = this.socket = new WebSocket(this.url);
      this.timer = setTimeout(() => fail('Sin respuesta del canal de control'), 9000);
      socket.onopen = () => {
        if (socket === this.socket) socket.send(JSON.stringify({tipo:'autenticar', token:this.api.token}));
      };
      socket.onclose = event => fail(event.reason || 'Cierre WSS ' + event.code);
      socket.onmessage = event => {
        if (socket !== this.socket) return;
        let msg;
        try { msg = JSON.parse(event.data); } catch { return fail('Mensaje WSS inválido'); }
        if (msg.tipo === 'listo') {
          clearTimeout(this.timer);
          this.ready = true;
          this.changed('ESP8266 conectada');
          return;
        }
        if (!this.gesture || msg.id_gesto !== this.gesture) return;
        if (msg.tipo === 'error') return fail(msg.mensaje || 'Error de la ESP8266');
        if (msg.tipo === 'detencion_aplicada' && msg.codigo === 9) this.stopped = true;
        if (msg.tipo === 'fin') {
          this.gesture = this.applied = null;
          if (!this.stopped || this.pending?.code !== 9) return fail('Control finalizado por el servidor');
          this.ack(9);
        }
        if (msg.tipo === 'movimiento_aplicado' && this.pending?.code === msg.codigo) {
          this.applied = msg.codigo;
          this.ack(msg.codigo);
        }
      };
    } catch (error) { fail(error.message); }
  }

  ack(code) {
    const pending = this.pending;
    clearTimeout(this.timer);
    this.pending = null;
    pending.resolve();
    this.changed('ESP8266 confirmó código ' + code);
  }

  frame(code, frame) {
    if (this.pending) {
      if (code === 9 && this.pending.code === 9) return this.pending.promise;
      this.pending.reject(Error('Orden interrumpida'));
    }
    clearTimeout(this.timer);
    const promise = new Promise((resolve, reject) => { this.pending = {code, resolve, reject}; });
    this.pending.promise = promise;
    this.timer = setTimeout(() => {
      this.close();
      this.lost('Sin confirmación del dispositivo');
    }, 8000);
    this.socket.send(JSON.stringify(frame));
    return promise;
  }

  async send(code) {
    if (!this.ready || !this.codes.has(code)) throw Error('Mando no disponible en la ESP8266');
    const generation = this.generation;
    const sequence = ++this.order;
    if (this.gesture && (code === 9 || !heldCodes.has(code))) {
      await this.frame(9, {tipo:'soltar', id_gesto:this.gesture});
      if (code === 9) return;
      if (generation !== this.generation || this.order !== sequence) throw Error('Orden cancelada');
    }
    if (code !== 9 && this.continuous && heldCodes.has(code)) {
      if (this.gesture && this.applied === code) return;
      if (this.gesture) return this.frame(code, {tipo:'cambiar', id_gesto:this.gesture, codigo:code});
      this.gesture = crypto.randomUUID();
      this.stopped = false;
      return this.frame(code, {tipo:'iniciar', id_gesto:this.gesture, id_enlace:this.link, codigo:code});
    }
    const body = {codigo:code, id_enlace:this.link};
    if (code !== 9) body.id_movimiento = crypto.randomUUID();
    const {data} = await this.api.request(this.unit + '/control/orden', {method:'POST', body});
    if (!data.orden_confirmada || !data.detencion_confirmada) throw Error('Pulso sin confirmar en la ESP8266');
    if (generation === this.generation) this.changed('ESP8266 confirmó código ' + code + ' y parada');
  }
}
