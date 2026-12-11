'use strict';
// Observabilidad: métricas en formato Prometheus (/metrics) y vigilancia de SLA.
//
// Prometheus consulta /metrics cada pocos segundos (ver ops/prometheus.yml).
// El vigilante de SLA revisa cada minuto los últimos 5 minutos de tráfico y, si un indicador
// se sale de su meta, deja un evento, lo registra en la auditoría y avisa por webhook
// (SLA_WEBHOOK_URL: sirve con Slack, Discord, Microsoft Teams o cualquier receptor JSON).
const fs = require('node:fs');
const { run, get, all, audit, DB_PATH } = require('./db');

const E = process.env;
const BUCKETS = [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5];
const counters = new Map();      // clave → valor
const hist = { buckets: BUCKETS.map(() => 0), inf: 0, sum: 0, count: 0 };
const recent = [];               // {t, ms, status} para el SLA
const WINDOW_MS = 5 * 60e3;
const startedAt = Date.now();
let lagMs = 0, cpuPrev = process.cpuUsage(), cpuPrevT = Date.now(), cpuPct = 0;
const gaugesExtra = new Map();   // nombre → () => valor (los registran otros módulos)

const esc = (v) => String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
function inc(name, labels = {}, by = 1) {
  const k = name + '|' + JSON.stringify(labels);
  counters.set(k, (counters.get(k) || 0) + by);
}
function observeRequest(method, route, status, ms) {
  inc('incluaula_http_requests_total', { method, route, status: String(status) });
  const s = ms / 1000;
  hist.count++; hist.sum += s; hist.inf++;
  BUCKETS.forEach((b, i) => { if (s <= b) hist.buckets[i]++; });
  recent.push({ t: Date.now(), ms, status }); while (recent.length && Date.now() - recent[0].t > WINDOW_MS) recent.shift();
}
const loginResult = (result) => inc('incluaula_login_total', { result });
const registerGauge = (name, help, fn) => gaugesExtra.set(name, { help, fn });

// Retraso del bucle de eventos (indica saturación del servidor)
let last = Date.now();
setInterval(() => {
  const now = Date.now(); lagMs = Math.max(0, now - last - 1000); last = now;
  const c = process.cpuUsage(cpuPrev), dt = now - cpuPrevT;
  cpuPct = dt > 0 ? Math.min(100, ((c.user + c.system) / 1000) / dt * 100) : 0; cpuPrev = process.cpuUsage(); cpuPrevT = now;
}, 1000).unref();

function metricsText(hub) {
  const out = [];
  const line = (n, help, type, rows) => { out.push(`# HELP ${n} ${help}`, `# TYPE ${n} ${type}`); for (const [l, v] of rows) out.push(`${n}${l ? '{' + l + '}' : ''} ${v}`); };
  const grouped = new Map();
  for (const [k, v] of counters) { const [n, l] = k.split('|'); const labels = Object.entries(JSON.parse(l)).map(([a, b]) => `${a}="${esc(b)}"`).join(','); if (!grouped.has(n)) grouped.set(n, []); grouped.get(n).push([labels, v]); }
  line('incluaula_http_requests_total', 'Peticiones HTTP de la API', 'counter', grouped.get('incluaula_http_requests_total') || []);
  out.push('# HELP incluaula_http_request_duration_seconds Duración de las peticiones de la API', '# TYPE incluaula_http_request_duration_seconds histogram');
  BUCKETS.forEach((b, i) => out.push(`incluaula_http_request_duration_seconds_bucket{le="${b}"} ${hist.buckets[i]}`));
  out.push(`incluaula_http_request_duration_seconds_bucket{le="+Inf"} ${hist.inf}`, `incluaula_http_request_duration_seconds_sum ${hist.sum.toFixed(6)}`, `incluaula_http_request_duration_seconds_count ${hist.count}`);
  line('incluaula_login_total', 'Intentos de inicio de sesión por resultado', 'counter', grouped.get('incluaula_login_total') || []);
  const rooms = hub ? [...hub.rooms.values()] : [];
  line('incluaula_sse_connections', 'Conexiones en tiempo real abiertas', 'gauge', [['', rooms.reduce((a, r) => a + r.clients.size, 0)]]);
  line('incluaula_live_rooms', 'Salas con al menos una conexión', 'gauge', [['', rooms.filter((r) => r.clients.size).length]]);
  line('incluaula_accounts_locked', 'Cuentas bloqueadas por intentos fallidos', 'gauge', [['', get('SELECT COUNT(*) n FROM users WHERE locked_at IS NOT NULL').n]]);
  line('incluaula_live_classes', 'Clases en vivo', 'gauge', [['', get("SELECT COUNT(*) n FROM classes WHERE status='en_vivo'").n]]);
  let dbSize = 0; try { dbSize = fs.statSync(DB_PATH).size; } catch { /* aún no existe */ }
  line('incluaula_db_size_bytes', 'Tamaño del archivo de base de datos', 'gauge', [['', dbSize]]);
  const m = process.memoryUsage();
  line('process_resident_memory_bytes', 'Memoria residente del proceso', 'gauge', [['', m.rss]]);
  line('nodejs_heap_used_bytes', 'Memoria de heap usada', 'gauge', [['', m.heapUsed]]);
  line('process_cpu_percent', 'Uso de CPU del proceso (último segundo)', 'gauge', [['', cpuPct.toFixed(2)]]);
  line('nodejs_eventloop_lag_seconds', 'Retraso del bucle de eventos', 'gauge', [['', (lagMs / 1000).toFixed(4)]]);
  line('process_uptime_seconds', 'Segundos desde que arrancó el servidor', 'gauge', [['', Math.round(process.uptime())]]);
  const s = slaStatus();
  line('incluaula_sla_ok', '1 si el indicador cumple su meta, 0 si no', 'gauge', s.indicators.map((i) => [`indicator="${i.id}"`, i.ok ? 1 : 0]));
  line('incluaula_sla_value', 'Valor medido del indicador en la ventana de 5 minutos', 'gauge', s.indicators.map((i) => [`indicator="${i.id}"`, i.value == null ? 'NaN' : i.value]));
  for (const [name, g] of gaugesExtra) { let v; try { v = g.fn(); } catch { v = null; } if (v != null) line(name, g.help, 'gauge', [['', v]]); }
  return out.join('\n') + '\n';
}

// ------------------------------------------------------------------ SLA
const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
const TARGETS = () => ({
  error_rate_pct: num(E.SLA_ERROR_RATE_PCT, 1),     // máximo de respuestas 5xx
  p95_ms: num(E.SLA_P95_MS, 2000),                   // p95 de la API
  eventloop_ms: num(E.SLA_EVENTLOOP_MS, 200),        // retraso del bucle de eventos
  memory_mb: num(E.SLA_MEMORY_MB, 450),              // Render gratuito ofrece 512 MB
});
const pct = (arr, p) => { if (!arr.length) return null; const a = [...arr].sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.ceil(p / 100 * a.length) - 1)]; };
function slaStatus(samples = recent) {
  const t = TARGETS(); const w = samples.filter((x) => Date.now() - x.t <= WINDOW_MS);
  const errs = w.filter((x) => x.status >= 500).length;
  const errRate = w.length >= 20 ? +(errs / w.length * 100).toFixed(2) : null;  // con muy pocas peticiones no se evalúa
  const p95 = w.length >= 20 ? Math.round(pct(w.map((x) => x.ms), 95)) : null;
  const mem = Math.round(process.memoryUsage().rss / 1048576);
  const ind = [
    { id: 'tasa_errores', name: 'Respuestas con error del servidor (5xx)', unit: '%', value: errRate, target: t.error_rate_pct },
    { id: 'latencia_p95', name: 'Tiempo de respuesta de la API (p95)', unit: 'ms', value: p95, target: t.p95_ms },
    { id: 'bucle_eventos', name: 'Retraso del servidor', unit: 'ms', value: Math.round(lagMs), target: t.eventloop_ms },
    { id: 'memoria', name: 'Memoria usada', unit: 'MB', value: mem, target: t.memory_mb },
  ].map((i) => ({ ...i, ok: i.value == null || i.value <= i.target }));
  return { window_s: WINDOW_MS / 1000, requests: w.length, indicators: ind, ok: ind.every((i) => i.ok) };
}

const state = new Map(); // indicador → ok anterior
async function notify(text) {
  const url = E.SLA_WEBHOOK_URL; if (!url) return 'sin webhook';
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, content: text }), signal: AbortSignal.timeout(8000) });
    return r.ok ? 'webhook enviado' : `webhook respondió ${r.status}`;
  } catch (e) { return `webhook falló: ${e.message}`; }
}
async function checkSla() {
  const s = slaStatus();
  for (const i of s.indicators) {
    const before = state.has(i.id) ? state.get(i.id) : true;
    if (before !== i.ok) {
      const kind = i.ok ? 'recuperado' : 'incumplido';
      const detail = `${i.name}: ${i.value}${i.unit} (meta ≤ ${i.target}${i.unit})`;
      const text = `${i.ok ? '✅ SLA recuperado' : '🚨 SLA incumplido'} · IncluAula · ${detail}`;
      const how = await notify(text);
      run('INSERT INTO sla_events(kind,indicator,value,target,detail,notified,created_at) VALUES(?,?,?,?,?,?,?)', kind, i.id, i.value, i.target, detail, how, Date.now());
      audit(null, `sla.${kind}`, detail);
      console.log(`  [sla] ${text} (${how})`);
    }
    state.set(i.id, i.ok);
  }
  return s;
}
function startSla() { setInterval(() => { checkSla().catch((e) => console.error('[sla]', e.message)); }, Number(E.SLA_CHECK_S || 60) * 1000).unref(); }
const slaEvents = (n = 30) => all('SELECT * FROM sla_events ORDER BY id DESC LIMIT ?', n);

module.exports = { inc, observeRequest, loginResult, metricsText, slaStatus, checkSla, startSla, slaEvents, registerGauge, startedAt, _recent: recent };
