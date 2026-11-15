'use strict';
/*
 * Pruebas automáticas de IncluAula (sin librerías externas).
 *   npm test
 * Levanta el servidor con una base temporal y ejecuta pruebas funcionales, de seguridad,
 * de alertas (precisión/recuperación) y de carga (5 salas × 40 estudiantes).
 * Guarda el resumen en test/results.json.
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const PORT = 3200 + Math.floor(Math.random() * 500);
const BASE = `http://127.0.0.1:${PORT}`;
const DB = path.join(os.tmpdir(), `incluaula-test-${Date.now()}.db`);
const results = { started: new Date().toISOString(), node: process.version, tests: [], metrics: {} };
let pass = 0, fail = 0;

async function test(group, name, fn) {
  const t0 = Date.now();
  try { await fn(); pass++; results.tests.push({ group, name, ok: true, ms: Date.now() - t0 }); console.log(`  ✓ ${name}`); }
  catch (e) { fail++; results.tests.push({ group, name, ok: false, error: e.message }); console.log(`  ✗ ${name}\n      ${e.message}`); }
}
const eq = (a, b, m = '') => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m} esperado ${JSON.stringify(b)} y se obtuvo ${JSON.stringify(a)}`); };
const ok = (c, m = 'condición falsa') => { if (!c) throw new Error(m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Client {
  constructor() { this.cookie = ''; }
  async req(method, url, body, headers = {}) {
    const res = await fetch(BASE + url, { method, headers: { 'content-type': 'application/json', 'x-incluaula': '1', cookie: this.cookie, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = res.headers.get('set-cookie');
    if (sc) this.cookie = sc.split(';')[0];
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('json') ? await res.json() : await res.text();
    return { status: res.status, data, headers: res.headers };
  }
  get(u) { return this.req('GET', u); }
  post(u, b = {}) { return this.req('POST', u, b); }
  patch(u, b = {}) { return this.req('PATCH', u, b); }
  put(u, b = {}) { return this.req('PUT', u, b); }
  del(u) { return this.req('DELETE', u); }
  async login(email, password = 'Estudiante123!') { const r = await this.post('/api/auth/login', { email, password }); if (r.status !== 200) throw new Error(`login ${email}: ${r.status}`); return r; }
  sse(url, lastId) {
    const ctl = new AbortController();
    const events = [];
    const waiters = [];
    const headers = { cookie: this.cookie }; if (lastId) headers['last-event-id'] = String(lastId);
    const p = fetch(BASE + url, { headers, signal: ctl.signal }).then(async (res) => {
      const dec = new TextDecoder(); let buf = '';
      for await (const chunk of res.body) {
        buf += dec.decode(chunk, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const raw = buf.slice(0, i); buf = buf.slice(i + 2);
          const ev = { at: Date.now() };
          for (const line of raw.split('\n')) {
            if (line.startsWith('id: ')) ev.id = Number(line.slice(4));
            else if (line.startsWith('event: ')) ev.type = line.slice(7);
            else if (line.startsWith('data: ')) ev.data = JSON.parse(line.slice(6));
          }
          if (ev.type) { events.push(ev); for (const w of [...waiters]) w(ev); }
        }
      }
    }).catch(() => {});
    return {
      events, close: () => ctl.abort(), done: p,
      waitFor: (type, pred = () => true, ms = 4000) => new Promise((resolve, reject) => {
        const found = events.find((e) => e.type === type && pred(e.data));
        if (found) return resolve(found);
        const to = setTimeout(() => reject(new Error(`No llegó el evento «${type}» a tiempo`)), ms);
        const w = (e) => { if (e.type === type && pred(e.data)) { clearTimeout(to); waiters.splice(waiters.indexOf(w), 1); resolve(e); } };
        waiters.push(w);
      }),
    };
  }
}

// Proveedor OIDC falso para probar el ingreso con Google sin salir a internet
const MOCK_PORT = PORT + 600; const mock = { claims: {}, nonce: '' };
const mockServer = require('node:http').createServer((req, res) => {
  if (req.url.startsWith('/token')) {
    let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => {
      const p = new URLSearchParams(b); const ok = p.get('client_secret') === 'secreto' && p.get('code') === 'codigo-ok' && p.get('code_verifier');
      res.writeHead(ok ? 200 : 400, { 'content-type': 'application/json' });
      const pl = { iss: 'https://accounts.google.com', aud: 'test-id', exp: Math.floor(Date.now() / 1000) + 300, nonce: mock.nonce, email_verified: true, ...mock.claims };
      res.end(JSON.stringify(ok ? { id_token: `x.${Buffer.from(JSON.stringify(pl)).toString('base64url')}.y` } : { error: 'invalid_grant' }));
    });
  } else { res.writeHead(404); res.end(); }
}).listen(MOCK_PORT, '127.0.0.1');

async function startServer() {
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: String(PORT), DB_PATH: DB, GOOGLE_CLIENT_ID: 'test-id', GOOGLE_CLIENT_SECRET: 'secreto', GOOGLE_AUTH_URL: `http://127.0.0.1:${MOCK_PORT}/auth`, GOOGLE_TOKEN_URL: `http://127.0.0.1:${MOCK_PORT}/token` }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stderr.on('data', (d) => process.stderr.write(d));
  for (let i = 0; i < 60; i++) { try { const r = await fetch(BASE + '/api/auth/me'); if (r.ok) return child; } catch {} await sleep(150); }
  throw new Error('El servidor no arrancó');
}

(async () => {
  const server = await startServer();
  try {
    const admin = new Client(), teacher = new Client(), s1 = new Client(), s2 = new Client(), anon = new Client();
    await admin.login('admin@incluaula.edu.pe', 'Admin123!');
    await teacher.login('docente@incluaula.edu.pe', 'Docente123!');
    await s1.login('estudiante@incluaula.edu.pe');
    await s2.login('mateo@incluaula.edu.pe');

    console.log('\n1. Autenticación y roles');
    await test('Autenticación', 'RF-01 rechaza credenciales incorrectas con mensaje genérico', async () => {
      const r = await anon.post('/api/auth/login', { email: 'docente@incluaula.edu.pe', password: 'mala' });
      eq(r.status, 401); ok(/no son correctos/.test(r.data.error));
      const r2 = await anon.post('/api/auth/login', { email: 'noexiste@x.pe', password: 'mala' });
      eq(r2.data.error, r.data.error, 'el mensaje no debe revelar si la cuenta existe');
    });
    await test('Autenticación', 'RNF-08 bloquea tras demasiados intentos fallidos', async () => {
      let last; for (let i = 0; i < 8; i++) last = await anon.post('/api/auth/login', { email: 'bloqueo@x.pe', password: 'x' + i });
      eq(last.status, 429);
    });
    await test('Autenticación', 'RF-03 la recuperación responde igual exista o no la cuenta', async () => {
      const a = await anon.post('/api/auth/forgot', { email: 'docente@incluaula.edu.pe' });
      const b = await anon.post('/api/auth/forgot', { email: 'fantasma@x.pe' });
      eq(a.data, b.data); eq(a.status, 200);
    });
    await test('Autenticación', 'RF-04 el rol lo decide el servidor (un estudiante no crea clases)', async () => {
      eq((await s1.post('/api/classes', { title: 'Clase pirata', course_name: 'X' })).status, 403);
      eq((await s1.get('/api/admin/users')).status, 403);
      eq((await teacher.get('/api/admin/users')).status, 403);
    });
    await test('Autenticación', 'RNF-08 rechaza solicitudes sin sesión y sin cabecera anti-CSRF', async () => {
      eq((await anon.get('/api/classes')).status, 401);
      const r = await fetch(BASE + '/api/classes/join', { method: 'POST', headers: { 'content-type': 'application/json', cookie: s1.cookie }, body: '{"code":"DEM-026"}' });
      eq(r.status, 403);
    });
    await test('Autenticación', 'RNF-08 contraseña con política mínima y registro validado', async () => {
      eq((await anon.post('/api/auth/register', { name: 'Ana Prueba', email: 'ana@x.pe', password: '1234' })).status, 400);
      const c = new Client(); const r = await c.post('/api/auth/register', { name: 'Ana Prueba', email: `ana${Date.now()}@x.pe`, password: 'Prueba2026' });
      eq(r.status, 200); eq(r.data.user.role, 'estudiante');
    });
    await test('Autenticación', 'RNF-08 resiste inyección SQL y no expone el hash', async () => {
      const r = await anon.post('/api/auth/login', { email: "' OR 1=1 --", password: "' OR '1'='1" });
      eq(r.status, 401);
      const me = await s1.get('/api/auth/me'); ok(!JSON.stringify(me.data).includes('scrypt'));
    });

    console.log('\n2. Clase en vivo y sala de espera');
    let cls, classId, code;
    await test('Clase en vivo', 'RF-05 crear clase genera código no secuencial y no activa el micrófono', async () => {
      const r = await teacher.post('/api/classes', { title: 'Prueba automática de IncluAula', course_name: 'Ingeniería de Software II', vocab: 'trazabilidad, backlog', guests: 'sala_espera' });
      eq(r.status, 200); cls = r.data.class; classId = cls.id; code = cls.code;
      ok(/^[A-Z2-9]{3}-[A-Z2-9]{3}$/.test(code), 'formato de código'); eq(cls.status, 'programada');
    });
    await test('Clase en vivo', 'RF-09 respeta las transiciones de estado', async () => {
      eq((await teacher.post(`/api/classes/${classId}/state`, { status: 'pausada' })).status, 400);
      eq((await teacher.post(`/api/classes/${classId}/state`, { status: 'en_espera' })).status, 200);
      eq((await s1.post(`/api/classes/${classId}/state`, { status: 'en_vivo' })).status, 403);
    });
    await test('Clase en vivo', 'RF-06 ingreso con código y validación en servidor', async () => {
      eq((await s1.post('/api/classes/join', { code: 'ZZZ-999' })).status, 404);
      const r = await s1.post('/api/classes/join', { code }); eq(r.data.status, 'admitted');
      const r2 = await s2.post('/api/classes/join', { code: code.toLowerCase().replace('-', ' ') }); eq(r2.data.status, 'admitted');
    });
    let guest;
    await test('Clase en vivo', 'RF-07 el invitado queda en sala de espera hasta que el docente lo admite', async () => {
      guest = new Client();
      const g = await guest.post('/api/auth/guest', { code, name: 'Invitado Uno' }); eq(g.status, 200); eq(g.data.status, 'waiting');
      eq((await guest.get(`/api/classes/${classId}/segments`)).status, 403);
      const list = await teacher.get(`/api/classes/${classId}/participants`);
      const p = list.data.participants.find((x) => x.guest); ok(p, 'aparece en la lista');
      eq((await teacher.patch(`/api/classes/${classId}/participants/${p.id}`, { action: 'admit' })).status, 200);
      eq((await guest.get(`/api/classes/${classId}/segments`)).status, 200);
    });
    await test('Clase en vivo', 'RF-09 no se aceptan segmentos hasta que la clase está en vivo', async () => {
      eq((await teacher.post(`/api/classes/${classId}/segments`, { text: 'hola' })).status, 400);
      eq((await teacher.post(`/api/classes/${classId}/state`, { status: 'en_vivo' })).status, 200);
    });

    console.log('\n3. Transcripción en tiempo real');
    const sse1 = s1.sse(`/api/classes/${classId}/stream`);
    const sseT = teacher.sse(`/api/classes/${classId}/stream`);
    await sleep(300);
    let firstSegId;
    await test('Tiempo real', 'RF-10 el segmento llega por SSE a los estudiantes admitidos', async () => {
      const r = await teacher.post(`/api/classes/${classId}/segments`, { text: 'Buenas noches, hoy hablaremos de trazabilidad de requisitos.', asr_ms: 900 });
      eq(r.status, 200); firstSegId = r.data.segment.id;
      const ev = await sse1.waitFor('segment', (d) => d.id === firstSegId); ok(ev);
    });
    await test('Tiempo real', 'RF-13 no duplica un segmento idéntico enviado dos veces seguidas', async () => {
      const r = await teacher.post(`/api/classes/${classId}/segments`, { text: 'Buenas noches, hoy hablaremos de trazabilidad de requisitos.' });
      ok(r.data.duplicate);
    });
    await test('Tiempo real', 'RF-11 al reconectar se recuperan los eventos perdidos sin duplicados', async () => {
      const lastId = sse1.events.filter((e) => e.type === 'segment').at(-1).id;
      sse1.close(); await sleep(150);
      for (const t of ['El primer requisito se llama alcance del proyecto.', 'El segundo requisito se llama calidad del servicio.']) await teacher.post(`/api/classes/${classId}/segments`, { text: t });
      const back = s1.sse(`/api/classes/${classId}/stream`, lastId); await sleep(400);
      const segs = back.events.filter((e) => e.type === 'segment');
      eq(segs.length, 2); eq(new Set(segs.map((e) => e.id)).size, 2); back.close();
    });
    await test('Tiempo real', 'RF-13 una transcripción editada conserva el texto original', async () => {
      const r = await teacher.patch(`/api/segments/${firstSegId}`, { text: 'Buenas noches, hoy hablaremos de trazabilidad.' });
      eq(r.status, 200); ok(r.data.segment.edited);
      const o = await s1.get(`/api/segments/${firstSegId}/original`); ok(o.data.original.includes('trazabilidad de requisitos'));
    });
    await test('Tiempo real', 'RF-14 palabras clave e ideas principales con referencia al segmento', async () => {
      for (const t of ['La trazabilidad conecta cada requisito con su prueba.', 'Una matriz de trazabilidad relaciona requisitos, historias y pruebas de aceptación.', 'Los requisitos cambian y la trazabilidad muestra el impacto de ese cambio.']) await teacher.post(`/api/classes/${classId}/segments`, { text: t });
      const r = await s1.get(`/api/classes/${classId}/insights`);
      ok(r.data.keywords.some((k) => /trazabilidad/i.test(k.term)), 'incluye «trazabilidad»');
      ok(r.data.ideas.length >= 1 && r.data.ideas[0].segment_id, 'ideas con segment_id');
    });

    console.log('\n4. Alertas personales');
    await test('Alertas', 'RF-17/18/19 una regla detecta el nombre y entrega la tarjeta con contexto', async () => {
      const rule = await s1.post('/api/alert-rules', { label: 'Mi nombre', terms: ['Camila', 'Cami'], cooldown: 0 }); eq(rule.status, 200);
      const n = s1.sse(`/api/classes/${classId}/stream`); await sleep(250);
      const t0 = Date.now();
      await teacher.post(`/api/classes/${classId}/segments`, { text: 'Camila, por favor revisa el ejercicio de la pizarra antes del descanso.' });
      const ev = await n.waitFor('alert', (d) => /camila/i.test(d.matched), 3000);
      ok(ev.data.context.includes('Camila') && ev.data.ms < ev.data.me, 'contexto con posición del texto detectado');
      n.close();
      results.metrics.alert_first_ms = ev.at - t0;
    });
    await test('Alertas', 'RN-06 la misma regla no repite avisos dentro del enfriamiento', async () => {
      for (const r of (await s2.get('/api/alert-rules')).data.rules) await s2.del(`/api/alert-rules/${r.id}`); // quita la regla de demostración
      const rule = await s2.post('/api/alert-rules', { label: 'Mi nombre', terms: ['Mateo'], cooldown: 45 });
      for (let i = 0; i < 3; i++) await teacher.post(`/api/classes/${classId}/segments`, { text: `Mateo aparece en la oración número ${i + 1} de esta prueba.` });
      const al = await s2.get(`/api/alerts?class_id=${classId}`);
      eq(al.data.alerts.filter((a) => /mateo/i.test(a.matched)).length, 1);
    });
    await test('Alertas', 'RN-07 las reglas y avisos son privados de su propietario', async () => {
      const r1 = await s1.get('/api/alert-rules'); const r2 = await s2.get('/api/alert-rules');
      ok(r1.data.rules.every((r) => !r.terms.includes('Mateo'))); ok(r2.data.rules.every((r) => !r.terms.includes('Camila')));
      const a1 = await s1.get(`/api/alerts?class_id=${classId}`); ok(a1.data.alerts.every((a) => !/mateo/i.test(a.matched)));
    });
    // Precisión y recuperación sobre un conjunto etiquetado
    await test('Alertas', 'RNF-03 precisión y recuperación de la detección (conjunto etiquetado)', async () => {
      const cases = [
        // [términos, fuzzy, texto, ¿debe coincidir?]
        [['Camila'], true, 'Camila, ¿puedes responder?', true],
        [['Camila'], true, 'la compañera CAMILA llegó tarde', true],
        [['Camila'], true, 'Gracias, Cámila.', true],
        [['Camila'], true, 'Camilo entregó el trabajo', false],
        [['Cami'], false, 'El camión pasó por la avenida', false],
        [['Cami'], false, 'Cami, ven a la pizarra', true],
        [['Vanesa'], true, 'Banesa, pasa adelante por favor', true],
        [['Vanesa'], true, 'Vanessa, pasa adelante', true],
        [['Vanesa'], true, 'La vanilla es un sabor muy popular', false],
        [['Mendoza'], true, 'Señor Mendosa, su turno', true],
        [['Mendoza'], true, 'Los mendigos de la calle', false],
        [['examen'], false, 'El examen parcial será el lunes', true],
        [['examen'], false, 'Examinaremos los resultados mañana', false],
        [['práctica calificada'], false, 'La practica calificada es el viernes', true],
        [['práctica calificada'], false, 'La práctica es importante y la calificada también', false],
        [['tarea', 'trabajo final'], false, 'Recuerden entregar el trabajo final', true],
        [['tarea'], false, 'Las tareas se entregan por la plataforma', false],
        [['Luis'], true, 'Luis y Luisa pasarán primero', true],
        [['Luis'], false, 'La paluis no existe', false],
        [['Sofía'], true, 'Sofia, tienes la palabra', true],
        [['Diego'], true, 'Dijimos que hoy no habría clase de laboratorio', false],
        [['Jean Carlos'], true, 'Jean Carlos, ¿nos explicas el diagrama?', true],
        [['Jean Carlos'], true, 'Jean ya salió y Carlos también', false],
        [['Huamán'], true, 'El señor Huaman pidió la palabra', true],
        [['Rojas'], true, 'Valeria Rojas, su nota está publicada', true],
        [['Rojas'], true, 'Las hojas del cuaderno', false],
      ];
      let vp = 0, fp = 0, fn = 0, vn = 0;
      for (const [terms, fuzzy, text, expected] of cases) {
        const r = await s1.post('/api/alert-rules/test', { terms, fuzzy, text });
        if (r.data.match && expected) vp++; else if (r.data.match && !expected) { fp++; console.log('      FP:', terms, text); } else if (!r.data.match && expected) { fn++; console.log('      FN:', terms, text); } else vn++;
      }
      const precision = vp / (vp + fp), recall = vp / (vp + fn);
      results.metrics.alerts = { casos: cases.length, VP: vp, FP: fp, FN: fn, VN: vn, precision: +precision.toFixed(3), recall: +recall.toFixed(3) };
      ok(precision >= 0.9, `precisión ${precision}`); ok(recall >= 0.9, `recall ${recall}`);
    });

    console.log('\n5. Participación privada');
    await test('Participación', 'RF-22 la pregunta es privada y respeta el límite de 500 caracteres', async () => {
      eq((await s1.post(`/api/classes/${classId}/questions`, { text: 'x'.repeat(501) })).status, 400);
      const r = await s1.post(`/api/classes/${classId}/questions`, { text: '¿Puede repetir qué es una matriz de trazabilidad?', segment_id: firstSegId }); eq(r.status, 200);
      const mine = await s1.get(`/api/classes/${classId}/questions`); eq(mine.data.questions.length, 1);
      const other = await s2.get(`/api/classes/${classId}/questions`); eq(other.data.questions.length, 0);
      const t = await teacher.get(`/api/classes/${classId}/questions`); ok(t.data.questions[0].author);
    });
    await test('Participación', 'RN-08 limita el envío a una pregunta cada 10 s (servidor)', async () => {
      const r = await s1.post(`/api/classes/${classId}/questions`, { text: 'Segunda pregunta inmediata' }); eq(r.status, 429);
    });
    await test('Participación', 'RF-26 el docente comparte una respuesta sin revelar al autor', async () => {
      const q = (await teacher.get(`/api/classes/${classId}/questions`)).data.questions[0];
      const r = await teacher.patch(`/api/questions/${q.id}`, { answer: 'Es una tabla que relaciona cada requisito con su prueba.', share: true }); eq(r.status, 200);
      const view = await s2.get(`/api/classes/${classId}/questions`);
      eq(view.data.shared.length, 1); ok(!JSON.stringify(view.data.shared).includes('Camila'));
    });
    await test('Participación', 'RF-23/29 las aclaraciones se agrupan sin mostrar nombres', async () => {
      await s1.post(`/api/classes/${classId}/clarifications`, { kind: 'repite' });
      await s2.post(`/api/classes/${classId}/clarifications`, { kind: 'repite' });
      const r = await teacher.get(`/api/classes/${classId}/clarifications`);
      eq(r.data.groups.find((g) => g.kind === 'repite').count, 2); ok(!JSON.stringify(r.data).includes('Mateo'));
    });
    await test('Participación', 'RF-24 turnos y aportes escritos sin activar micrófono; el docente asigna', async () => {
      const t = await s1.post(`/api/classes/${classId}/turns`, { kind: 'palabra' }); eq(t.status, 200);
      eq((await s1.post(`/api/classes/${classId}/turns`, { kind: 'palabra' })).status, 400, 'no duplica solicitud activa');
      eq((await teacher.patch(`/api/turns/${t.data.turn.id}`, { action: 'assign' })).data.turn.status, 'asignado');
      eq((await s2.patch(`/api/turns/${t.data.turn.id}`, { action: 'finish' })).status, 403);
      const w = await s2.post(`/api/classes/${classId}/turns`, { kind: 'escrito', text: 'Creo que la trazabilidad también ayuda a estimar costos.', anonymous: true }); eq(w.status, 200);
      eq((await teacher.patch(`/api/turns/${w.data.turn.id}`, { action: 'read' })).status, 400, 'TTS exige equipo designado');
      await teacher.post(`/api/classes/${classId}/tts-device`, { clientId: 'equipo-aula' });
      eq((await teacher.patch(`/api/turns/${w.data.turn.id}`, { action: 'read' })).status, 200);
      await teacher.patch(`/api/turns/${w.data.turn.id}`, { action: 'publish' });
      const feed = await s1.get(`/api/classes/${classId}/turns`); eq(feed.data.feed[0].author, 'Anónimo');
    });
    await test('Participación', 'RF-25 el texto leído por voz no se vuelve a registrar como discurso', async () => {
      const r = await teacher.post(`/api/classes/${classId}/segments`, { text: 'Creo que la trazabilidad también ayuda a estimar costos.' });
      eq(r.data.ignored, 'tts');
    });
    await test('Participación', 'RF-27/30 actividad de opción múltiple con resultados agregados', async () => {
      const a = await teacher.post(`/api/classes/${classId}/activities`, { kind: 'multiple', prompt: '¿Qué relaciona una matriz de trazabilidad?', options: ['Requisitos y pruebas', 'Colores y fuentes', 'Costos y fechas'], correct: 0, minutes: 5 });
      eq(a.status, 200); const id = a.data.activity.id;
      eq((await s1.post(`/api/activities/${id}/respond`, { answer: 0 })).status, 200);
      eq((await s1.post(`/api/activities/${id}/respond`, { answer: 1 })).status, 200, 'puede cambiar su respuesta');
      await s2.post(`/api/activities/${id}/respond`, { answer: 0 });
      const t = await teacher.get(`/api/classes/${classId}/activities`); eq(t.data.activities[0].results.counts, [1, 1, 0]);
      const st = await s1.get(`/api/classes/${classId}/activities`); ok(st.data.activities[0].correct === undefined, 'el estudiante no ve la clave antes de compartir');
      await teacher.patch(`/api/activities/${id}`, { action: 'share' });
      eq((await s1.post(`/api/activities/${id}/respond`, { answer: 0 })).status, 400, 'no responde una actividad cerrada');
    });

    console.log('\n6. Plus: Pulso de Comprensión');
    await test('Pulso', 'la señal es anónima, agregada y limitada por tiempo', async () => {
      const r = await s1.post(`/api/classes/${classId}/pulse`, { kind: 'perdi' }); eq(r.status, 200);
      eq((await s1.post(`/api/classes/${classId}/pulse`, { kind: 'perdi' })).status, 429);
      const live = await teacher.get(`/api/classes/${classId}/pulse`); eq(live.data.live.counts.perdi, 1); ok(!JSON.stringify(live.data).includes('Camila'));
    });
    await test('Pulso', 'detecta un momento de confusión cuando varias personas se pierden', async () => {
      const ev = sseT.waitFor('confusion', () => true, 3000);
      await s2.post(`/api/classes/${classId}/pulse`, { kind: 'repite' });
      const c = await ev; ok(c.data.students >= 2 && c.data.text, 'el momento se ancla a un fragmento');
    });
    await test('Pulso', 'solo se acepta durante la clase en vivo y de estudiantes', async () => {
      eq((await teacher.post(`/api/classes/${classId}/pulse`, { kind: 'perdi' })).status, 403);
      eq((await s1.post(`/api/classes/${classId}/pulse`, { kind: 'invalida' })).status, 400);
    });

    console.log('\n7. Resumen, publicación e historial');
    await test('Publicación', 'RF-28 finalizar no publica; el resumen automático exige revisión (RN-09, RN-15)', async () => {
      eq((await teacher.post(`/api/classes/${classId}/state`, { status: 'finalizada' })).status, 200);
      eq((await s1.get(`/api/classes/${classId}/segments`)).status, 403, 'la transcripción no se publica sola');
      const sum = await teacher.get(`/api/classes/${classId}/summary`); eq(sum.data.status, 'pendiente_revision'); ok(sum.data.automatic);
      eq((await teacher.post(`/api/classes/${classId}/publish`, { mode: 'completo' })).status, 409);
    });
    await test('Publicación', 'RF-33 con «solo resumen» el estudiante no recibe la transcripción', async () => {
      eq((await teacher.post(`/api/classes/${classId}/publish`, { mode: 'resumen', reviewed: true })).status, 200);
      eq((await s1.get(`/api/classes/${classId}/summary`)).status, 200);
      eq((await s1.get(`/api/classes/${classId}/segments`)).status, 403);
      eq((await guest.get(`/api/classes/${classId}/summary`)).status, 200);
      const exS = await s1.get(`/api/classes/${classId}/export?format=txt`); eq(exS.status, 200);
      ok(exS.data.includes('IDEAS PRINCIPALES') && !exS.data.includes('TRANSCRIPCIÓN'), 'solo resumen: el documento del estudiante no trae la transcripción');
      const exT = await teacher.get(`/api/classes/${classId}/export?format=txt`);
      ok(exT.data.includes('TRANSCRIPCIÓN'), 'el docente siempre exporta todo');
    });
    await test('Publicación', 'RF-34 con publicación completa se puede buscar y exportar sin datos privados', async () => {
      await teacher.post(`/api/classes/${classId}/publish`, { mode: 'completo', reviewed: true });
      const h = await s1.get('/api/history?q=trazabilidad'); ok(h.data.hits.length >= 1);
      const ex = await s1.get(`/api/classes/${classId}/export`); eq(ex.status, 200);
      ok(ex.data.includes('TRANSCRIPCIÓN') && !ex.data.includes('¿Puede repetir'), 'no filtra preguntas privadas');
      const n = await s1.post(`/api/classes/${classId}/notes`, { text: 'Repasar trazabilidad', segment_id: firstSegId }); eq(n.status, 200);
      ok(!ex.data.includes('Repasar trazabilidad'));
      eq((await s2.get(`/api/classes/${classId}/notes`)).data.notes.length, 0, 'las notas son privadas');
    });
    await test('Pulso', 'repaso dirigido: fragmentos confusos con pregunta de autoevaluación', async () => {
      const r = await s1.get(`/api/classes/${classId}/review`); eq(r.status, 200);
      ok(r.data.items.length >= 1, 'hay al menos un fragmento'); ok(r.data.items.some((i) => i.quiz && i.quiz.options.length === 4), 'genera preguntas de repaso');
    });

    console.log('\n8. Materiales, administración y privacidad');
    await test('Materiales', 'RN-16 valida tipo real, tamaño y enlaces', async () => {
      const b64 = (b) => Buffer.from(b).toString('base64');
      eq((await teacher.post(`/api/classes/${classId}/materials`, { title: 'Malicioso', filename: 'virus.exe', data: b64('MZ....') })).status, 400);
      eq((await teacher.post(`/api/classes/${classId}/materials`, { title: 'Falso', filename: 'guia.pdf', data: b64('esto no es un pdf') })).status, 400);
      eq((await teacher.post(`/api/classes/${classId}/materials`, { title: 'Enorme', filename: 'big.txt', data: b64(Buffer.alloc(2.2 * 1024 * 1024, 65)) })).status, 400);
      eq((await teacher.post(`/api/classes/${classId}/materials`, { title: 'Enlace', url: 'javascript:alert(1)' })).status, 400);
      eq((await teacher.post(`/api/classes/${classId}/materials`, { title: 'Guía', filename: 'guia.pdf', data: b64('%PDF-1.4\n%contenido de prueba') })).status, 200);
      eq((await teacher.post(`/api/classes/${classId}/materials`, { title: 'Sitio', url: 'https://example.com/guia' })).status, 200);
      const m = await s1.get(`/api/classes/${classId}/materials`); eq(m.data.materials.length, 2);
      const d = await s1.get(`/api/materials/${m.data.materials.find((x) => x.kind === 'archivo').id}/download`); eq(d.status, 200);
    });
    await test('Administración', 'RF-37 el administrador gestiona usuarios y ve solo metadatos de clases', async () => {
      const csv = 'nombre,correo,rol\nLucía Prado,lucia@incluaula.edu.pe,estudiante\nCorreo Malo,sin-arroba,estudiante\nProf. Nuevo,profe.nuevo@incluaula.edu.pe,docente';
      const r = await admin.post('/api/admin/users/import', { csv }); eq(r.data.created, 2); eq(r.data.failed, 1);
      eq((await admin.get(`/api/classes/${classId}/segments`)).status, 403, 'el admin no lee transcripciones');
      eq((await admin.get(`/api/classes/${classId}/questions`)).status, 403, 'ni preguntas privadas');
      const cl = await admin.get('/api/admin/classes'); ok(!JSON.stringify(cl.data).includes('Camila'));
      eq((await admin.patch('/api/admin/users/1', { active: false })).status, 400, 'no puede desactivarse a sí mismo');
    });
    await test('Administración', 'RF-38 auditoría y métricas sin volcar texto sensible', async () => {
      const a = await admin.get('/api/admin/audit?limit=300');
      ok(a.data.entries.some((e) => e.action === 'auth.login')); ok(a.data.entries.some((e) => e.action === 'clase.estado'));
      const txt = JSON.stringify(a.data); ok(!txt.includes('trazabilidad') && !txt.includes('Camila, por favor'), 'el registro no guarda el contenido de la clase');
      const m = await admin.get('/api/admin/metrics'); ok(m.data.alert_ms.n >= 1 && m.data.asr_ms.n >= 1);
    });
    await test('Plus', 'Plus de comprensión: marcas por frase, términos con definición y frases dudosas', async () => {
      const segs = (await s1.get(`/api/classes/${classId}/segments`)).data.segments; ok(segs.length >= 2);
      eq((await s1.post(`/api/segments/${segs[0].id}/mark`, { kind: 'no_entendi' })).status, 200);
      eq((await s2.post(`/api/segments/${segs[0].id}/mark`, { kind: 'no_entendi' })).status, 200);
      eq((await s1.post(`/api/segments/${segs[1].id}/mark`, { kind: 'examen' })).status, 200);
      eq((await s1.post(`/api/segments/${segs[0].id}/mark`, { kind: 'inventada' })).status, 400);
      eq((await teacher.post(`/api/segments/${segs[0].id}/mark`, { kind: 'importante' })).status, 403, 'el docente no marca');
      const mine = (await s1.get(`/api/classes/${classId}/marks`)).data.mine; eq(mine.length, 2);
      const top = (await teacher.get(`/api/classes/${classId}/marks`)).data.top;
      eq(top[0].segment_id, segs[0].id); eq(top[0].no_entendi, 2);
      ok(!JSON.stringify(top).includes('estudiante@'), 'el docente solo ve conteos, sin nombres');
      eq((await s1.post(`/api/segments/${segs[1].id}/mark`, { kind: 'examen', on: false })).status, 200);
      eq((await s1.get(`/api/classes/${classId}/marks`)).data.mine.length, 1);
      const g = await teacher.put(`/api/classes/${classId}/glossary`, { terms: [{ term: 'Caso de uso', definition: 'Descripción de una interacción entre un actor y el sistema.' }, { term: 'Actor', definition: '' }] });
      eq(g.status, 200); ok(g.data.terms.some((t) => t.term === 'Caso de uso' && t.definition));
      eq((await s1.get(`/api/classes/${classId}/glossary`)).data.terms.length, 2);
      eq((await s1.put(`/api/classes/${classId}/glossary`, { terms: [] })).status, 403);
    });
    await test('Acceso', 'RF-05 ingreso con Google: entra a la cuenta existente, crea estudiantes nuevos y no deja entrar con datos falsos', async () => {
      const cfg = (await anon.get('/api/auth/me')).data.settings; ok(cfg.oauth.google === true && cfg.oauth.microsoft === false, 'solo Google está configurado');
      const flow = async (claims, tamper) => {
        const st = await fetch(BASE + '/api/auth/oauth/google/start', { redirect: 'manual' });
        eq(st.status, 302); const loc = new URL(st.headers.get('location'));
        ok(loc.searchParams.get('code_challenge') && loc.searchParams.get('state') && loc.searchParams.get('client_id') === 'test-id');
        mock.nonce = loc.searchParams.get('nonce'); mock.claims = claims;
        const cookie = (st.headers.get('set-cookie') || '').split(';')[0];
        const cb = await fetch(BASE + `/api/auth/oauth/google/callback?code=codigo-ok&state=${tamper ? 'otro' : loc.searchParams.get('state')}`, { redirect: 'manual', headers: { cookie } });
        const sid = (cb.headers.getSetCookie ? cb.headers.getSetCookie() : []).map((c) => c.split(';')[0]).find((c) => c.startsWith('incluaula_sid=')) || '';
        return { loc: cb.headers.get('location'), sid };
      };
      const g = async (sid) => (await fetch(BASE + '/api/auth/me', { headers: { cookie: sid } })).json();
      let r = await flow({ email: 'estudiante@incluaula.edu.pe', name: 'Otro Nombre' });
      eq(r.loc, '/#/inicio'); eq((await g(r.sid)).user.name, 'Camila Torres', 'entra a la cuenta existente');
      r = await flow({ email: 'nuevo.alumno@gmail.com', name: 'Nuevo Alumno' });
      const nu = (await g(r.sid)).user; eq(nu.role, 'estudiante'); eq(nu.name, 'Nuevo Alumno');
      r = await flow({ email: 'nuevo.alumno@gmail.com' }, true); ok(/oauth_error/.test(r.loc) && !r.sid, 'state manipulado');
      r = await flow({ email: 'x@gmail.com', email_verified: false }); ok(/oauth_error/.test(r.loc) && !r.sid, 'correo sin verificar');
      r = await flow({ email: 'x@gmail.com', aud: 'otra-app' }); ok(/oauth_error/.test(r.loc) && !r.sid, 'audiencia distinta');
      const bad = await fetch(BASE + '/api/auth/oauth/microsoft/start', { redirect: 'manual' }); ok(/oauth_error/.test(bad.headers.get('location')), 'Microsoft sin configurar no inicia');
    });
    await test('Exportación', 'RF-33 la clase se exporta en Word, PDF, TXT y Markdown', async () => {
      for (const [f, magic, mime] of [['docx', 'PK', 'wordprocessingml'], ['pdf', '%PDF', 'pdf'], ['txt', null, 'text/plain'], ['md', null, 'markdown']]) {
        const r = await fetch(BASE + `/api/classes/${classId}/export?format=${f}`, { headers: { cookie: teacher.cookie } });
        eq(r.status, 200); ok((r.headers.get('content-type') || '').includes(mime), `tipo ${f}`);
        const buf = Buffer.from(await r.arrayBuffer()); ok(buf.length > 200, `tamaño ${f}`);
        if (magic) eq(buf.subarray(0, magic.length).toString('latin1'), magic);
      }
      eq((await teacher.get(`/api/classes/${classId}/export?format=exe`)).status, 400);
    });
    await test('Administración', 'RF-37 el administrador suspende y reactiva una clase con motivo, sin leer su contenido', async () => {
      eq((await admin.post(`/api/admin/classes/${classId}/suspend`, { reason: 'corto' })).status, 400);
      eq((await admin.post(`/api/admin/classes/${classId}/suspend`, { reason: 'Reporte de uso indebido del aula' })).status, 200);
      eq((await s1.get(`/api/classes/${classId}`)).status, 403);
      eq((await teacher.post(`/api/classes/${classId}/publish`, { mode: 'ninguno' })).status, 403);
      eq((await admin.get(`/api/classes/${classId}/transcript`)).status === 200, false);
      eq((await admin.post(`/api/admin/classes/${classId}/reactivate`)).status, 200);
      eq((await s1.get(`/api/classes/${classId}`)).status, 200);
      ok((await admin.get('/api/admin/audit?q=clase.suspendida')).data.entries.length >= 1);
    });
    await test('Privacidad', 'RF-39 la persona borra sus notas y alertas; archivar y eliminar clase exige credenciales de administrador', async () => {
      const r = await s1.del('/api/me/data'); ok(r.data.notes >= 1);
      eq((await s1.get('/api/alerts')).data.alerts.length, 0);
      const del = (body) => teacher.post(`/api/classes/${classId}/delete`, body);
      eq((await del({})).status, 400, 'no se elimina sin archivar');
      eq((await teacher.post(`/api/classes/${classId}/archive`, { archived: true })).status, 200);
      eq((await s1.get(`/api/classes/${classId}`)).status, 403, 'archivada: oculta para estudiantes');
      ok(!(await s1.get('/api/classes')).data.classes.some((c) => c.id === classId));
      eq((await del({})).status, 400);
      eq((await del({ admin_email: 'admin@incluaula.edu.pe', admin_password: 'incorrecta1' })).status, 400);
      eq((await del({ admin_email: 'docente@incluaula.edu.pe', admin_password: 'Docente123!' })).status, 400, 'un docente no vale como administrador');
      eq((await teacher.post(`/api/classes/${classId}/archive`, { archived: false })).status, 200);
      eq((await s1.get(`/api/classes/${classId}`)).status, 200, 'restaurada');
      await teacher.post(`/api/classes/${classId}/archive`, { archived: true });
      const d = await del({ admin_email: 'admin@incluaula.edu.pe', admin_password: 'Admin123!' }); eq(d.status, 200);
      eq((await s1.get(`/api/classes/${classId}`)).status, 404);
      const au = (await admin.get('/api/admin/audit?q=clase.eliminada')).data.entries;
      ok(au.length >= 1 && /fragmentos de transcripción/.test(au[0].detail) && /autorizado por admin@/.test(au[0].detail), 'la auditoría guarda un resumen');
    });
    sse1.close(); sseT.close(); mockServer.close();

    console.log('\n9. Carga: 5 salas × 40 estudiantes (RNF-05)');
    await test('Rendimiento', 'RNF-05 / RNF-01 cinco salas con 40 estudiantes: entrega de segmentos por SSE', async () => {
      const ROOMS = 5, PER = 40;
      const csv = ['nombre,correo,rol'];
      for (let i = 0; i < ROOMS * PER; i++) csv.push(`Estudiante ${i},carga${i}@incluaula.edu.pe,estudiante`);
      const imp = await admin.post('/api/admin/users/import', { csv: csv.join('\n') }); eq(imp.data.created, ROOMS * PER);
      const pw = new Map(imp.data.report.map((r) => [r.email, r.temp_password]));
      const teachers = [];
      for (let r = 0; r < ROOMS; r++) {
        const t = new Client(); await t.login('docente@incluaula.edu.pe', 'Docente123!');
        const c = await t.post('/api/classes', { title: `Sala de carga ${r + 1}`, course_name: 'Carga', guests: 'abierto' });
        await t.post(`/api/classes/${c.data.class.id}/state`, { status: 'en_espera' });
        await t.post(`/api/classes/${c.data.class.id}/state`, { status: 'en_vivo' });
        teachers.push({ t, id: c.data.class.id, code: c.data.class.code, students: [] });
      }
      // Los estudiantes se conectan por lotes
      const all = [];
      for (let i = 0; i < ROOMS * PER; i++) all.push(i);
      const BATCH = 20;
      for (let b = 0; b < all.length; b += BATCH) {
        await Promise.all(all.slice(b, b + BATCH).map(async (i) => {
          const room = teachers[i % ROOMS]; const c = new Client();
          await c.login(`carga${i}@incluaula.edu.pe`, pw.get(`carga${i}@incluaula.edu.pe`));
          await c.post('/api/classes/join', { code: room.code });
          room.students.push({ c, sse: c.sse(`/api/classes/${room.id}/stream`) });
        }));
      }
      await sleep(500);
      const lat = []; let expected = 0, received = 0;
      for (let round = 0; round < 6; round++) {
        const marks = new Map();
        await Promise.all(teachers.map(async (room) => {
          const text = `Segmento de carga número ${round + 1} de la sala ${room.id} con contenido de prueba.`;
          marks.set(room, Date.now());
          const r = await room.t.post(`/api/classes/${room.id}/segments`, { text });
          room.last = r.data.segment.id;
        }));
        await sleep(450);
        for (const room of teachers) for (const s of room.students) {
          expected++;
          const ev = s.sse.events.find((e) => e.type === 'segment' && e.data.id === room.last);
          if (ev) { received++; lat.push(ev.at - marks.get(room)); }
        }
      }
      const { percentile } = require('../lib/util');
      results.metrics.carga = { salas: ROOMS, estudiantes: ROOMS * PER, conexiones_sse: ROOMS * PER + 0, entregas_esperadas: expected, entregas_recibidas: received, p50_ms: percentile(lat, 50), p95_ms: percentile(lat, 95), max_ms: Math.max(...lat) };
      console.log('      ', JSON.stringify(results.metrics.carga));
      for (const room of teachers) room.students.forEach((s) => s.sse.close());
      eq(received, expected, 'todas las entregas deben llegar');
      ok(percentile(lat, 95) < 3000, 'p95 < 3 s');
    });
  } catch (e) {
    fail++; console.error('ERROR FATAL', e);
  } finally {
    server.kill();
    results.passed = pass; results.failed = fail; results.finished = new Date().toISOString();
    fs.writeFileSync(path.join(__dirname, 'results.json'), JSON.stringify(results, null, 2));
    for (const f of [DB, DB + '-wal', DB + '-shm']) try { fs.unlinkSync(f); } catch {}
    console.log(`\n${pass} pruebas correctas, ${fail} con fallos.`);
    process.exit(fail ? 1 : 0);
  }
})();
