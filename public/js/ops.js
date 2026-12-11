// Operación del servicio: registro de accesos, estado del servicio (SLA y respaldos), soporte con Jira y versiones.
import { S, h, icon, api, route, toast, fail, confirmBox, fmtDateTime, ago, debounce, clear } from './core.js';
import { page, loading, empty, NAV } from './shell.js';

const MOTIVOS = { ok: 'Ingreso correcto', clave_incorrecta: 'Contraseña incorrecta', usuario_desconocido: 'Correo no registrado', bloqueada_ahora: 'Se bloqueó la cuenta (3 intentos)', cuenta_bloqueada: 'Intento con la cuenta bloqueada', cuenta_desactivada: 'Cuenta desactivada', limite_ip: 'Demasiados intentos desde este equipo' };
const stat = (l, v, ic, sub) => h('div', { class: 'card pad-sm stat' }, h('span', { class: 'row', style: { gap: '6px' } }, icon(ic), l), h('b', {}, v), sub ? h('span', { class: 'tiny' }, sub) : null);
const nav = (ua = '') => {
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /node|curl|undici/i.test(ua) ? 'Programa' : 'Navegador';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${br} · ${os}` : br;
};

// ------------------------------------------------------------------ Registro de accesos
async function accesos() {
  page('Accesos', loading());
  const q = h('input', { class: 'input', type: 'search', placeholder: 'Buscar por correo, IP o motivo…', 'aria-label': 'Buscar en el registro de accesos', style: { paddingLeft: '44px' } });
  const sel = h('select', { class: 'input', 'aria-label': 'Resultado', style: { width: 'auto' } }, [['all', 'Todos'], ['ok', 'Solo correctos'], ['fail', 'Solo fallidos']].map(([v, l]) => h('option', { value: v }, l)));
  const box = h('div', {}), sum = h('div', { class: 'grid g3 mb' }), locked = h('div', { class: 'mb' });
  const load = async () => {
    const [r, u] = await Promise.all([api.get(`/api/admin/login-log?q=${encodeURIComponent(q.value)}&result=${sel.value}&limit=300`), api.get('/api/admin/users')]);
    clear(sum).append(stat('Ingresos correctos (24 h)', r.summary.ok_24h, 'check'), stat('Intentos fallidos (24 h)', r.summary.fail_24h, 'alert'), stat('Cuentas bloqueadas', r.summary.locked, 'lock', 'Solo el administrador las desbloquea'));
    const bl = u.users.filter((x) => x.locked);
    clear(locked).append(bl.length ? h('div', { class: 'card' }, h('h3', { class: 'mb' }, icon('lock'), ' Cuentas bloqueadas'), h('div', { class: 'list' }, bl.map((x) => h('div', { class: 'item row between' }, h('div', {}, h('div', { class: 'small strong' }, x.name), h('div', { class: 'tiny muted' }, `${x.email} · bloqueada ${ago(x.locked_at)}`)), h('button', { class: 'btn sm', onclick: async () => { try { await api.post(`/api/admin/users/${x.id}/unlock`); toast('Cuenta desbloqueada', 'ok'); load(); } catch (e) { fail(e); } } }, icon('check'), 'Desbloquear'))))) : null);
    clear(box).append(r.entries.length ? h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, ['Fecha', 'Correo', 'Resultado', 'Motivo', 'Origen', 'Navegador'].map((x) => h('th', {}, x)))),
      h('tbody', {}, r.entries.map((e) => h('tr', {}, h('td', { class: 'small muted', style: { whiteSpace: 'nowrap' } }, fmtDateTime(e.created_at)), h('td', {}, e.email, e.name ? h('div', { class: 'tiny muted' }, e.name) : null), h('td', {}, h('span', { class: `chip ${e.ok ? '' : 'danger'}` }, e.ok ? 'Correcto' : 'Fallido')), h('td', { class: 'small' }, MOTIVOS[e.reason] || e.reason), h('td', { class: 'small muted' }, e.ip || '—'), h('td', { class: 'small muted' }, nav(e.agent))))))) : empty('shield', 'Todavía no hay intentos registrados'));
  };
  q.addEventListener('input', debounce(load, 250)); sel.addEventListener('change', load);
  page('Accesos', h('div', { class: 'page-h' }, h('div', {}, h('h1', {}, 'Registro de accesos'), h('p', {}, 'Cada inicio de sesión, correcto o fallido. A los 3 intentos fallidos la cuenta se bloquea hasta que el administrador la desbloquee.')),
    h('a', { class: 'btn ghost', href: `/api/admin/login-log.csv?q=${encodeURIComponent('')}`, download: 'accesos-incluaula.csv' }, icon('download'), 'Descargar CSV')), sum, locked, h('div', { class: 'row wrap mb' }, h('div', { class: 'input-wrap grow' }, icon('search'), q), sel), box);
  await load();
}

// ------------------------------------------------------------------ Estado del servicio
async function servicio() {
  page('Servicio', loading());
  const [s, b, sup] = await Promise.all([api.get('/api/admin/sla'), api.get('/api/admin/backup'), api.get('/api/admin/support')]);
  const ind = (i) => h('div', { class: 'item' }, h('div', { class: 'meta' }, h('span', {}, i.name), h('span', { class: `chip ${i.value == null ? 'line' : i.ok ? '' : 'danger'}` }, i.value == null ? 'Sin datos aún' : i.ok ? 'Cumple' : 'Incumple')), h('div', { class: 'row between' }, h('b', { style: { fontSize: '1.3rem' } }, i.value == null ? '—' : `${i.value} ${i.unit}`), h('span', { class: 'tiny muted' }, `meta ≤ ${i.target} ${i.unit}`)));
  const dest = (name, d, extra) => h('div', { class: 'item row between' }, h('div', {}, h('div', { class: 'small strong' }, name), h('div', { class: 'tiny muted' }, d.enabled ? (d.last_ok ? `Última copia: ${ago(d.last_ok)}` : 'Aún sin copias desde que arrancó el servidor') : 'No configurado'), d.error ? h('div', { class: 'tiny', style: { color: 'var(--danger, #b3261e)' } }, d.error) : null, extra), h('span', { class: `pill ${d.enabled ? 'ok' : 'off'}` }, d.enabled ? 'Activo' : 'No configurado'));
  page('Servicio', h('div', { class: 'page-h' }, h('div', {}, h('h1', {}, 'Estado del servicio'), h('p', {}, `Indicadores de SLA de los últimos ${s.status.window_s / 60} minutos (${s.status.requests} peticiones).`))),
    h('div', { class: 'grid g2' },
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', {}, icon('zap'), 'SLA'), h('span', { class: `chip ${s.status.ok ? '' : 'danger'}` }, s.status.ok ? 'Todo en orden' : 'Hay indicadores fuera de meta')), h('div', { class: 'list' }, s.status.indicators.map(ind)),
        h('p', { class: 'tiny muted mt' }, `Aviso por webhook: ${s.webhook ? 'activo' : 'no configurado (variable SLA_WEBHOOK_URL)'} · Métricas en /metrics: ${s.metrics_enabled ? 'habilitadas' : 'cerradas (falta METRICS_TOKEN)'}. ${s.commitment.nota}`)),
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', {}, icon('clock'), 'Avisos de SLA')), s.events.length ? h('div', { class: 'list' }, s.events.slice(0, 8).map((e) => h('div', { class: 'item' }, h('div', { class: 'row between' }, h('span', { class: `chip ${e.kind === 'incumplido' ? 'danger' : ''}` }, e.kind === 'incumplido' ? 'Incumplido' : 'Recuperado'), h('span', { class: 'tiny muted' }, ago(e.created_at))), h('div', { class: 'small' }, e.detail), h('div', { class: 'tiny muted' }, e.notified)))) : h('p', { class: 'small muted' }, 'No ha habido incumplimientos.')),
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', {}, icon('archive'), 'Respaldos')), h('div', { class: 'list' }, dest('GitHub (privado, cifrado)', b.github), dest('Google Drive (cifrado)', b.drive, b.drive_error ? h('div', { class: 'tiny' }, b.drive_error) : null)),
        b.drive.enabled && b.files.length ? h('div', { class: 'mt' }, h('div', { class: 'tiny muted strong' }, 'Copias en Drive'), h('ul', { class: 'small', style: { margin: '4px 0 0', paddingLeft: '18px' } }, b.files.slice(0, 6).map((f) => h('li', {}, `${f.name} · ${Math.round((f.size || 0) / 1024)} KB`)))) : null,
        h('div', { class: 'row mt' }, h('button', { class: 'btn', disabled: !b.enabled, onclick: async (e) => { e.target.disabled = true; try { const r = await api.post('/api/admin/backup/run'); toast(r.saved ? 'Respaldo guardado' : 'Sin cambios desde el último respaldo, o hubo un error (revisa el estado)', r.saved ? 'ok' : ''); servicio(); } catch (x) { fail(x); e.target.disabled = false; } } }, icon('upload'), 'Respaldar ahora'))),
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', {}, icon('headset'), 'Solicitudes de soporte')), sup.tickets.length ? h('div', { class: 'list' }, sup.tickets.slice(0, 6).map((t) => h('div', { class: 'item' }, h('div', { class: 'row between' }, h('b', { class: 'small' }, t.subject), t.jira_url ? h('a', { href: t.jira_url, target: '_blank', rel: 'noopener', class: 'chip' }, t.jira_key) : h('span', { class: 'chip line' }, t.status)), h('div', { class: 'tiny muted' }, `${t.name || 'Persona eliminada'} · ${ago(t.created_at)}`)))) : h('p', { class: 'small muted' }, 'Aún no hay solicitudes.'))));
}

// ------------------------------------------------------------------ Soporte (Jira)
async function soporte() {
  page('Soporte', loading());
  const [cfg, mine] = await Promise.all([api.get('/api/support/config'), api.get('/api/support/mine')]);
  const kind = h('select', { class: 'input', id: 'sp-k' }, [['incidente', 'Algo no funciona'], ['consulta', 'Tengo una consulta'], ['mejora', 'Sugerencia de mejora']].map(([v, l]) => h('option', { value: v }, l)));
  const subject = h('input', { class: 'input', id: 'sp-s', maxlength: 120, required: true }), detail = h('textarea', { class: 'input', id: 'sp-d', rows: 5, maxlength: 2000, required: true, placeholder: 'Cuéntanos qué pasó, en qué pantalla y qué esperabas.' });
  const form = h('form', { class: 'card col', onsubmit: async (e) => { e.preventDefault(); try { const r = await api.post('/api/support', { kind: kind.value, subject: subject.value, detail: detail.value }); toast(r.ticket.jira_key ? `Solicitud enviada (${r.ticket.jira_key})` : 'Solicitud registrada', 'ok'); if (r.jira_error) toast(r.jira_error); soporte(); } catch (x) { fail(x); } } },
    h('h3', {}, 'Contactar a soporte'), h('div', { class: 'field' }, h('label', { for: 'sp-k' }, 'Tipo'), kind), h('div', { class: 'field' }, h('label', { for: 'sp-s' }, 'Asunto'), subject), h('div', { class: 'field' }, h('label', { for: 'sp-d' }, 'Descripción'), detail),
    h('div', { class: 'row wrap' }, h('button', { class: 'btn' }, icon('send'), 'Enviar'), cfg.portal_url ? h('a', { class: 'btn ghost', href: cfg.portal_url, target: '_blank', rel: 'noopener' }, icon('link'), 'Abrir el portal de soporte en Jira') : null),
    h('p', { class: 'tiny muted' }, cfg.jira ? 'Tu solicitud se crea como una incidencia en Jira y el equipo la atiende desde allí.' : 'Tu solicitud queda registrada y el equipo la revisa.'));
  page('Soporte', h('div', { class: 'page-h' }, h('div', {}, h('h1', {}, 'Soporte'), h('p', {}, 'Reporta un problema o haz una consulta al equipo de IncluAula.'))),
    h('div', { class: 'grid g2' }, form, h('div', { class: 'card' }, h('h3', { class: 'mb' }, 'Tus solicitudes'), mine.tickets.length ? h('div', { class: 'list' }, mine.tickets.map((t) => h('div', { class: 'item' }, h('div', { class: 'row between' }, h('b', { class: 'small' }, t.subject), t.jira_url ? h('a', { href: t.jira_url, target: '_blank', rel: 'noopener', class: 'chip' }, t.jira_key) : (t.jira_key ? h('span', { class: 'chip' }, t.jira_key) : null)), h('div', { class: 'tiny muted' }, `${t.status} · ${ago(t.created_at)}`)))) : h('p', { class: 'small muted' }, 'Todavía no enviaste solicitudes.'))));
}

// ------------------------------------------------------------------ Historial de versiones
const TIPO = { nuevo: 'Nuevo', mejora: 'Mejora', correccion: 'Corrección' };
async function versiones() {
  page('Versiones', loading());
  const { current, history } = await api.get('/api/versions');
  page('Versiones', h('div', { class: 'page-h' }, h('div', {}, h('h1', {}, 'Historial de versiones'), h('p', {}, `Versión en funcionamiento: ${current.version}${current.commit ? ` (cambio ${current.commit})` : ''} · en línea desde ${fmtDateTime(Date.parse(current.started_at))}`))),
    h('div', { class: 'col' }, history.map((v, i) => h('div', { class: 'card' }, h('div', { class: 'row between' }, h('h3', {}, `Versión ${v.version}`, i === 0 ? h('span', { class: 'chip', style: { marginLeft: '8px' } }, 'Actual') : null), h('span', { class: 'small muted' }, new Date(v.fecha + 'T12:00:00').toLocaleDateString('es-PE', { day: 'numeric', month: 'long', year: 'numeric' }))), h('p', { class: 'small strong' }, v.titulo),
      h('ul', { class: 'small', style: { margin: '6px 0 0', paddingLeft: '18px', display: 'grid', gap: '6px' } }, v.cambios.map(([t, x]) => h('li', {}, h('span', { class: `chip ${t === 'correccion' ? 'line' : ''}`, style: { marginRight: '6px' } }, TIPO[t]), x)))))));
}

function mas() {
  const rest = (NAV[S.user.role] || []).slice(4);
  page('Más', h('div', { class: 'page-h' }, h('div', {}, h('h1', {}, 'Más opciones'))), h('div', { class: 'list' }, rest.map(([href, ic, label]) => h('a', { class: 'item row', href, style: { gap: '12px', alignItems: 'center' } }, icon(ic), h('span', { class: 'strong' }, label)))));
}

export function initOpsRoutes() {
  route('/mas', mas, { auth: true });
  route('/admin/accesos', accesos, { auth: true, roles: ['admin'] }); route('/admin/servicio', servicio, { auth: true, roles: ['admin'] });
  route('/soporte', soporte, { auth: true }); route('/versiones', versiones, { auth: true });
}
