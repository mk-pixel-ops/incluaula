'use strict';
// Centro de eventos en tiempo real (Server-Sent Events) con reenvío ante reconexión.
// Cada sala (clase) guarda un búfer corto de eventos para que un cliente que vuelve
// a conectarse reciba lo que se perdió sin duplicados (RF-11).

const BUFFER = 400;

class Hub {
  constructor() { this.rooms = new Map(); }
  room(id) {
    let r = this.rooms.get(id);
    if (!r) { r = { clients: new Set(), buf: [], next: 1 }; this.rooms.set(id, r); }
    return r;
  }
  canSee(client, aud) {
    if (aud === 'all') return client.admitted || client.teacher;
    if (aud === 'teacher') return client.teacher;
    if (aud === 'students') return client.admitted && !client.teacher;
    if (aud && aud.user != null) return client.userId === aud.user || (aud.alsoTeacher && client.teacher);
    return false;
  }
  write(client, ev) {
    try { client.res.write(`id: ${ev.id}\nevent: ${ev.type}\ndata: ${JSON.stringify(ev.data)}\n\n`); } catch { /* conexión cerrada */ }
  }
  join(classId, client, lastId) {
    const r = this.room(classId);
    r.clients.add(client);
    if (lastId > 0) for (const ev of r.buf) if (ev.id > lastId && this.canSee(client, ev.aud)) this.write(client, ev);
    return r.next - 1;
  }
  leave(classId, client) {
    const r = this.rooms.get(classId);
    if (!r) return;
    r.clients.delete(client);
    if (!r.clients.size && !r.buf.length) this.rooms.delete(classId);
  }
  emit(classId, type, data, aud = 'all') {
    const r = this.room(classId);
    const ev = { id: r.next++, type, data, aud };
    r.buf.push(ev);
    if (r.buf.length > BUFFER) r.buf.shift();
    for (const c of r.clients) if (this.canSee(c, aud)) this.write(c, ev);
    return ev.id;
  }
  setAdmitted(classId, userId, admitted) {
    const r = this.rooms.get(classId);
    if (r) for (const c of r.clients) if (c.userId === userId) c.admitted = admitted;
  }
  kick(classId, userId) {
    const r = this.rooms.get(classId);
    if (r) for (const c of r.clients) if (c.userId === userId) { try { c.res.end(); } catch {} }
  }
  count(classId) {
    const r = this.rooms.get(classId);
    return r ? new Set([...r.clients].map((c) => c.userId)).size : 0;
  }
  online(classId) {
    const r = this.rooms.get(classId);
    return r ? [...new Set([...r.clients].map((c) => c.userId))] : [];
  }
  heartbeat() {
    for (const r of this.rooms.values()) for (const c of r.clients) { try { c.res.write(': ping\n\n'); } catch {} }
  }
}
const hub = new Hub();
setInterval(() => hub.heartbeat(), 20000).unref();
module.exports = { hub };
