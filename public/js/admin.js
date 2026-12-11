// Administración institucional: usuarios, clases (solo metadatos), auditoría, métricas y políticas.
import { S, h, icon, api, route, toast, fail, modal, confirmBox, fmtDate, fmtDateTime, ago, statusPill, copy, debounce, clear, download } from './core.js';
import { page, loading, empty } from './shell.js';

const ACCIONES = {
  'auth.login': 'Inicio de sesión', 'auth.logout': 'Cierre de sesión', 'auth.login_fallido': 'Intento de ingreso fallido', 'auth.registro': 'Registro de estudiante', 'auth.invitado': 'Ingreso de invitado', 'auth.cuenta_bloqueada': 'Cuenta bloqueada por intentos fallidos', 'admin.cuenta_desbloqueada': 'Cuenta desbloqueada por el administrador', 'admin.registro_accesos_exportado': 'Registro de accesos exportado', 'admin.respaldo_manual': 'Respaldo manual', 'soporte.solicitud': 'Solicitud de soporte', 'sla.incumplido': 'SLA incumplido', 'sla.recuperado': 'SLA recuperado',
  'auth.contrasena_cambiada': 'Cambio de contraseña', 'auth.contrasena_restablecida': 'Contraseña restablecida con enlace', 'auth.recuperacion_solicitada': 'Solicitud de recuperación de contraseña',
  'admin.usuario_creado': 'Cuenta creada', 'admin.usuario_modificado': 'Cuenta modificada', 'admin.clave_restablecida': 'Clave temporal generada', 'admin.enlace_recuperacion': 'Enlace de recuperación generado', 'admin.configuracion': 'Cambio de configuración',
  'clase.creada': 'Clase creada', 'clase.estado': 'Cambio de estado de la clase', 'clase.publicada': 'Contenido de la clase publicado', 'clase.exportada': 'Clase exportada', 'clase.eliminacion_rechazada': 'Intento de eliminar una clase rechazado', 'clase.archivada': 'Clase archivada', 'clase.restaurada': 'Clase restaurada',
  'clase.eliminada': 'Clase eliminada definitivamente', 'clase.suspendida': 'Clase suspendida por el administrador', 'clase.reactivada': 'Clase reactivada por el administrador', 'segmento.editado': 'Texto de la transcripción corregido', 'material.agregado': 'Material agregado',
  'privacidad.borrado_personal': 'Borrado de datos personales', 'retencion.ejecutada': 'Limpieza por política de conservación', 'sistema.seed': 'Datos de demostración creados', 'auth.google': 'Ingreso con Google', 'auth.microsoft': 'Ingreso con Microsoft',
  'participante.admit': 'Alumno admitido a la clase', 'participante.reject': 'Alumno rechazado', 'participante.remove': 'Alumno retirado de la clase', 'participante.captioner_on': 'Apoyo de transcripción asignado', 'participante.captioner_off': 'Apoyo de transcripción retirado',
};
const ESTADOS = { programada: 'programada', en_espera: 'sala abierta', en_vivo: 'en vivo', pausada: 'en pausa', finalizada: 'finalizada', cerrada: 'cerrada' };
const accion = (a) => ACCIONES[a] || a;
const detalle = (a, d) => (a === 'clase.estado' ? String(d).replace(/→/g, ' → ').replace(/[a-z_]+/g, (w) => ESTADOS[w] || w) : d);
const ROLES = { admin: 'Administrador', docente: 'Docente', estudiante: 'Estudiante' };

async function overview() {
  page('Panel', loading());
  const [o, m] = await Promise.all([api.get('/api/admin/overview'), api.get('/api/admin/metrics')]);
  const stat = (l, v, ic, sub) => h('div', { class: 'card pad-sm stat' }, h('span', { class: 'row', style: { gap: '6px' } }, icon(ic), l), h('b', {}, v), sub ? h('span', { class: 'tiny' }, sub) : null);
  const kpi = (name, val, target, unit = 'ms') => h('div', { class: 'item' }, h('div', { class: 'meta' }, h('span', {}, name), h('span', { class: `chip ${val == null ? 'line' : val <= target ? '' : 'danger'}` }, val == null ? 'sin datos' : val <= target ? 'Cumple' : 'Fuera de meta')), h('div', { class: 'row between' }, h('b', { style: { fontSize: '1.4rem' } }, val == null ? '—' : `${Math.round(val)} ${unit}`), h('span', { class: 'tiny muted' }, `meta p95 < ${target} ${unit}`)));
  page('Panel', h('div', { class: 'page-h' }, h('div', {}, h('h1', {}, 'Panel de administración'), h('p', {}, S.settings.institution))),
    h('div', { class: 'grid g4 mb' }, stat('Usuarios', (o.users.admin || 0) + (o.users.docente || 0) + (o.users.estudiante || 0), 'users', `${o.users.docente || 0} docentes · ${o.users.estudiante || 0} estudiantes`), stat('Clases', o.classes.total, 'book', `${o.classes.live} en vivo · ${o.classes.published} publicadas`), stat('Fragmentos de texto', o.content.segments, 'text', 'No se guarda audio'), stat('Inicios de sesión (24 h)', o.today.logins, 'shield', `${o.today.failed} intentos fallidos`)),
    h('div', { class: 'grid g2' },
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', {}, icon('zap'), 'Rendimiento frente a las metas')), h('div', { class: 'list' }, kpi('Entrega de alertas (p95)', m.alert_ms.p95, m.targets.alert_p95_ms), kpi('Reconocimiento de voz a texto (p95)', m.asr_ms.p95, m.targets.asr_p95_ms), kpi('Respuesta de la API (p95)', m.api.p95, m.targets.api_p95_ms)),
        h('p', { class: 'tiny muted mt' }, `Servidor activo hace ${Math.round(m.process.uptime_s / 60)} min · ${m.process.rss_mb} MB de memoria · ${m.realtime.connections} conexiones en tiempo real · Node ${m.process.node}`)),
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', {}, icon('target'), 'Uso del Pulso de Comprensión')), h('div', { class: 'grid g2' }, stat('Señales enviadas', o.content.pulses, 'hand'), stat('Momentos de confusión', o.content.confusion, 'target'), stat('Preguntas privadas', o.content.questions, 'help'), stat('Alertas entregadas', o.content.alerts, 'bell'))),
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', {}, icon('lock'), 'Recuperaciones solicitadas')), o.recent_resets.length ? h('div', { class: 'list' }, o.recent_resets.map((r) => h('div', { class: 'item row between' }, h('div', {}, h('div', { class: 'small strong' }, r.name), h('div', { class: 'tiny muted' }, `${r.email} · ${ago(r.created_at)}`)), h('button', { class: 'btn sm', onclick: async () => { try { const l = await api.post(`/api/admin/users/${r.user_id}/reset-link`); const m = modal('Enlace de recuperación', h('div', { class: 'col' }, h('p', { class: 'small' }, `Entrégalo a ${r.name}. Vence en ${l.expires_min} minutos y solo sirve una vez.`), h('code', { class: 'kbd', style: { wordBreak: 'break-all' } }, l.link), h('button', { class: 'btn soft', onclick: () => copy(l.link, 'Enlace copiado') }, icon('copy'), 'Copiar enlace'))); } catch (x) { fail(x); } } }, 'Generar enlace')))) : h('p', { class: 'small muted' }, 'No hay solicitudes pendientes.')),
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', {}, icon('shield'), 'Privacidad por diseño')), h('ul', { class: 'small', style: { margin: 0, paddingLeft: '18px', display: 'grid', gap: '6px' } }, h('li', {}, 'No se graba ni almacena audio de clase.'), h('li', {}, 'El administrador no puede leer transcripciones, preguntas ni notas.'), h('li', {}, 'Todo cambio de seguridad queda en la auditoría.'), h('li', {}, 'Las clases se eliminan según la política de conservación.')))));
}

async function users() {
  page('Usuarios', loading());
  const box = h('div', {}); const q = h('input', { class: 'input', type: 'search', placeholder: 'Buscar por nombre o correo…', 'aria-label': 'Buscar usuarios', style: { paddingLeft: '44px' } });
  const load = async () => {
    const { users: list, guests } = await api.get(`/api/admin/users?q=${encodeURIComponent(q.value)}`);
    clear(box).append(h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, ['Nombre', 'Correo', 'Rol', 'Estado', 'Último ingreso', ''].map((x) => h('th', {}, x)))),
      h('tbody', {}, list.map((u) => h('tr', {}, h('td', {}, h('b', {}, u.name)), h('td', { class: 'muted' }, u.email), h('td', {}, h('select', { class: 'input', style: { minHeight: '34px', padding: '4px 8px', width: 'auto' }, 'aria-label': `Rol de ${u.name}`, disabled: u.id === S.user.id, onchange: async (e) => { try { await api.patch(`/api/admin/users/${u.id}`, { role: e.target.value }); toast('Rol actualizado', 'ok'); } catch (x) { fail(x); load(); } } }, Object.entries(ROLES).map(([v, l]) => h('option', { value: v, selected: v === u.role }, l)))),
        h('td', {}, u.locked ? h('span', { class: 'pill off' }, 'Bloqueada') : h('span', { class: `pill ${u.active ? 'ok' : 'off'}` }, u.active ? 'Activa' : 'Desactivada')), h('td', { class: 'small muted' }, u.last_login ? ago(u.last_login) : 'Nunca'),
        h('td', {}, h('div', { class: 'row', style: { gap: '4px', justifyContent: 'flex-end' } }, u.locked ? h('button', { class: 'btn sm', onclick: async () => { try { await api.post(`/api/admin/users/${u.id}/unlock`); toast('Cuenta desbloqueada', 'ok'); load(); } catch (x) { fail(x); } } }, icon('check'), 'Desbloquear') : null, h('button', { class: 'btn ghost sm', onclick: async () => { if (await confirmBox('¿Restablecer la contraseña?', `Se generará una clave temporal para ${u.name} y se cerrarán sus sesiones.`, 'Restablecer')) { const r = await api.patch(`/api/admin/users/${u.id}`, { reset: true }); tempModal([{ name: u.name, email: u.email, temp_password: r.temp_password }]); } } }, icon('lock'), 'Clave'),
          u.id !== S.user.id ? h('button', { class: 'btn ghost sm', onclick: async () => { try { await api.patch(`/api/admin/users/${u.id}`, { active: !u.active }); toast(u.active ? 'Cuenta desactivada' : 'Cuenta activada', 'ok'); load(); } catch (x) { fail(x); } } }, u.active ? 'Desactivar' : 'Activar') : null))))))),
      h('p', { class: 'tiny muted mt' }, `${list.length} cuentas · ${guests} invitados temporales registrados (se limpian con la política de conservación).`));
  };
  q.addEventListener('input', debounce(load, 250));
  page('Usuarios', h('div', { class: 'page-h' }, h('div', {}, h('h1', {}, 'Usuarios'), h('p', {}, 'Cuentas y roles de la institución. El rol lo decide solo el servidor.')),
    h('div', { class: 'row' }, h('button', { class: 'btn ghost', onclick: importModal }, icon('upload'), 'Carga masiva (CSV)'), h('button', { class: 'btn', onclick: createModal }, icon('plus'), 'Nueva cuenta'))), h('div', { class: 'input-wrap mb' }, icon('search'), q), box);
  await load();

  function tempModal(rows) {
    const url = location.origin;
    const msg = (r) => `Hola ${r.name}, ya tienes tu cuenta en ${S.settings.institution || 'IncluAula'}.\n\nPágina: ${url}\nUsuario (tu correo): ${r.email}\nContraseña temporal: ${r.temp_password}\n\nAl entrar por primera vez, cambia tu contraseña en Configuración.`;
    const field = (label, hint, value, mono) => h('div', { class: 'item' }, h('div', { class: 'tiny muted strong' }, label), h('div', { style: { fontSize: '1.15rem', fontWeight: 700, fontFamily: mono ? 'var(--mono)' : 'inherit', wordBreak: 'break-all', margin: '2px 0' } }, value), h('div', { class: 'tiny muted' }, hint));
    const body = rows.length === 1
      ? h('div', { class: 'col' }, h('div', { class: 'notice' }, icon('alert'), 'Esta contraseña se muestra una sola vez. Entrégala de forma segura.'),
          field('Nombre de la persona', 'Para identificar la cuenta.', rows[0].name),
          field('Usuario para ingresar', 'Es el correo. Se escribe en el campo «Correo institucional» del inicio de sesión.', rows[0].email),
          field('Contraseña temporal', 'Se escribe en el campo «Contraseña». Se recomienda cambiarla al primer ingreso.', rows[0].temp_password, true),
          h('div', { class: 'item' }, h('div', { class: 'tiny muted strong' }, 'Mensaje listo para enviar'), h('pre', { style: { whiteSpace: 'pre-wrap', margin: '6px 0 0', font: 'inherit', fontSize: '.9rem' } }, msg(rows[0]))))
      : h('div', { class: 'col' }, h('div', { class: 'notice' }, icon('alert'), 'Las contraseñas se muestran una sola vez. Entrégalas de forma segura.'),
          h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, ['Nombre', 'Usuario para ingresar (correo)', 'Contraseña temporal'].map((x) => h('th', {}, x)))), h('tbody', {}, rows.map((r) => h('tr', {}, h('td', {}, r.name), h('td', {}, r.email), h('td', {}, h('code', { class: 'kbd' }, r.temp_password))))))));
    const all = rows.map(msg).join('\n\n-----\n\n');
    modal(rows.length === 1 ? 'Cuenta creada' : 'Cuentas creadas', body, { wide: true, actions: [h('button', { class: 'btn ghost', onclick: () => copy(all, 'Instrucciones copiadas') }, icon('copy'), rows.length === 1 ? 'Copiar mensaje' : 'Copiar mensajes'), h('button', { class: 'btn ghost', onclick: () => download('cuentas-incluaula.txt', all) }, icon('download'), 'Descargar')] });
  }
  function createModal() {
    const name = h('input', { class: 'input', id: 'u-n', required: true }), email = h('input', { class: 'input', id: 'u-e', type: 'email', required: true }), role = h('select', { class: 'input', id: 'u-r' }, Object.entries(ROLES).map(([v, l]) => h('option', { value: v, selected: v === 'estudiante' }, l)));
    const m = modal('Nueva cuenta', h('form', { class: 'col', id: 'uf', onsubmit: async (e) => { e.preventDefault(); try { const r = await api.post('/api/admin/users', { name: name.value, email: email.value, role: role.value }); m.close(); tempModal([{ name: r.user.name, email: r.user.email, temp_password: r.temp_password }]); load(); } catch (x) { fail(x); } } },
      h('div', { class: 'field' }, h('label', { for: 'u-n' }, 'Nombre completo'), name), h('div', { class: 'field' }, h('label', { for: 'u-e' }, 'Correo institucional'), email), h('div', { class: 'field' }, h('label', { for: 'u-r' }, 'Rol'), role)), { actions: [h('button', { class: 'btn ghost', onclick: () => m.close() }, 'Cancelar'), h('button', { class: 'btn', type: 'submit', form: 'uf' }, 'Crear cuenta')] });
  }
  function importModal() {
    const ta = h('textarea', { class: 'input', style: { minHeight: '180px', fontFamily: 'var(--mono)', fontSize: '.88rem' }, placeholder: 'nombre, correo, rol\nLucía Prado, lucia@universidad.edu.pe, estudiante\nCarlos Vega, cvega@universidad.edu.pe, docente' });
    const file = h('input', { type: 'file', accept: '.csv,.txt', class: 'input', onchange: async (e) => { if (e.target.files[0]) ta.value = await e.target.files[0].text(); } });
    const m = modal('Carga masiva por CSV', h('div', { class: 'col' }, h('p', { class: 'small muted' }, 'Una persona por línea: nombre, correo, rol (estudiante, docente o admin). Hasta 300 filas.'), file, ta), { wide: true, actions: [h('button', { class: 'btn ghost', onclick: () => m.close() }, 'Cancelar'), h('button', { class: 'btn', onclick: async () => {
      try { const r = await api.post('/api/admin/users/import', { csv: ta.value }); m.close(); toast(`${r.created} cuentas creadas${r.failed ? `, ${r.failed} con error` : ''}`, r.failed ? '' : 'ok');
        const bad = r.report.filter((x) => !x.ok); if (bad.length) modal('Filas con error', h('div', { class: 'list' }, bad.map((b) => h('div', { class: 'item' }, h('b', {}, `Línea ${b.line}: `), b.error, h('div', { class: 'tiny muted' }, b.raw)))));
        if (r.created) tempModal(r.report.filter((x) => x.ok)); load(); } catch (x) { fail(x); } } }, 'Importar')] });
  }
}

async function adminClasses() {
  page('Clases', loading());
  const { classes } = await api.get('/api/admin/classes');
  const suspend = (c) => {
    const reason = h('textarea', { class: 'input', rows: 3, maxlength: 300, placeholder: 'Ej.: Reporte de uso indebido del aula virtual (mínimo 10 caracteres)', 'aria-label': 'Motivo de la suspensión' });
    const m = modal('Suspender la clase', h('div', { class: 'col' }, h('p', { class: 'small' }, `«${c.title}» de ${c.teacher} dejará de estar disponible para estudiantes y no se podrá seguir dictando. Tú no ves su contenido.`), h('label', { class: 'field' }, h('span', {}, 'Motivo (obligatorio, queda en la auditoría y lo ve el docente)'), reason)),
      { actions: [h('button', { class: 'btn ghost', onclick: () => m.close() }, 'Cancelar'), h('button', { class: 'btn danger', onclick: async () => { try { await api.post(`/api/admin/classes/${c.id}/suspend`, { reason: reason.value }); m.close(); toast('Clase suspendida', 'ok'); adminClasses(); } catch (x) { fail(x); } } }, 'Suspender')] });
  };
  const estado = (c) => c.suspended ? h('span', { class: 'chip danger', title: c.suspend_reason || '' }, 'Suspendida') : c.archived ? h('span', { class: 'chip line' }, 'Archivada') : statusPill(c.status);
  page('Clases', h('div', { class: 'page-h' }, h('div', {}, h('h1', {}, 'Clases de la institución'), h('p', {}, 'Solo metadatos. El administrador no puede leer transcripciones, preguntas ni notas, ni editar o finalizar clases. Sí puede suspender una clase si hay un problema.'))),
    classes.length ? h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, ['Clase', 'Curso', 'Docente', 'Estado', 'Estudiantes', 'Fragmentos', 'Publicación', 'Fecha', ''].map((x) => h('th', {}, x)))), h('tbody', {}, classes.map((c) => h('tr', {}, h('td', {}, h('b', {}, c.title)), h('td', { class: 'muted' }, c.course), h('td', {}, c.teacher), h('td', {}, estado(c)), h('td', {}, c.students), h('td', {}, c.segments), h('td', {}, c.published === 'ninguno' ? '—' : c.published), h('td', { class: 'small muted' }, fmtDate(c.started_at || c.created_at)),
      h('td', {}, c.suspended
        ? h('button', { class: 'btn ghost sm', onclick: async () => { if (await confirmBox('¿Reactivar la clase?', `«${c.title}» volverá a estar disponible.`, 'Reactivar')) { try { await api.post(`/api/admin/classes/${c.id}/reactivate`); toast('Clase reactivada', 'ok'); adminClasses(); } catch (x) { fail(x); } } } }, 'Reactivar')
        : h('button', { class: 'btn ghost sm', onclick: () => suspend(c) }, 'Suspender'))))))) : empty('book', 'Aún no hay clases'));
}

async function audit() {
  page('Auditoría', loading());
  const q = h('input', { class: 'input', type: 'search', placeholder: 'Filtrar por acción, persona o detalle…', style: { paddingLeft: '44px' }, 'aria-label': 'Filtrar auditoría' }); const box = h('div', {});
  const load = async () => {
    const { entries } = await api.get(`/api/admin/audit?q=${encodeURIComponent(q.value)}&limit=200`);
    clear(box).append(entries.length ? h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, ['Fecha', 'Persona', 'Acción', 'Detalle', 'Origen'].map((x) => h('th', {}, x)))), h('tbody', {}, entries.map((e) => h('tr', {}, h('td', { class: 'small muted', style: { whiteSpace: 'nowrap' } }, fmtDateTime(e.created_at)), h('td', {}, e.name || 'Sistema'), h('td', {}, h('span', { class: `chip ${e.action.includes('fallido') || e.action.includes('eliminada') ? 'danger' : 'line'}` }, accion(e.action))), h('td', { class: 'small' }, detalle(e.action, e.detail)), h('td', { class: 'tiny muted' }, e.ip)))))) : empty('shield', 'Sin registros'));
  };
  q.addEventListener('input', debounce(load, 250));
  page('Auditoría', h('div', { class: 'page-h' }, h('div', {}, h('h1', {}, 'Registro de auditoría'), h('p', {}, 'Eventos de seguridad y administración. No contiene texto de clases ni datos sensibles.'))), h('div', { class: 'input-wrap mb' }, icon('search'), q), box);
  await load();
}

async function config() {
  page('Institución', loading());
  const { settings: s, integrations, db } = await api.get('/api/admin/settings');
  const f = {}; const inp = (k, label, type = 'text', hint) => { f[k] = h('input', { class: 'input', id: `s-${k}`, type, value: s[k] }); return h('div', { class: 'field' }, h('label', { for: `s-${k}` }, label), f[k], hint ? h('span', { class: 'hint' }, hint) : null); };
  const sw = (k, label, hint) => { f[k] = h('input', { type: 'checkbox', checked: s[k] === '1' }); return h('label', { class: 'check', style: { alignItems: 'flex-start' } }, f[k], h('span', {}, h('b', {}, label), h('br'), h('span', { class: 'hint' }, hint))); };
  const guests = h('select', { class: 'input', id: 's-guest' }, [['sala_espera', 'Con sala de espera'], ['abierto', 'Entran directo'], ['cerrado', 'Solo con cuenta']].map(([v, l]) => h('option', { value: v, selected: s.guest_default === v }, l)));
  page('Institución', h('div', { class: 'page-h' }, h('div', {}, h('h1', {}, 'Institución y políticas'), h('p', {}, 'Reglas de acceso, conservación y límites de participación.'))),
    h('form', { class: 'grid g2', onsubmit: async (e) => { e.preventDefault(); try { const r = await api.put('/api/admin/settings', { institution: f.institution.value, retention_days: f.retention_days.value, question_max: f.question_max.value, question_interval_s: f.question_interval_s.value, allow_signup: f.allow_signup.checked, demo_accounts: f.demo_accounts.checked, guest_default: guests.value }); S.settings.institution = r.settings.institution; toast('Configuración guardada', 'ok'); } catch (x) { fail(x); } } },
      h('div', { class: 'card col' }, h('h3', {}, 'Acceso'), inp('institution', 'Nombre de la institución'), sw('allow_signup', 'Permitir que los estudiantes creen su cuenta', 'Si lo desactivas, solo el administrador crea cuentas.'), sw('demo_accounts', 'Mostrar cuentas de demostración en el inicio de sesión', 'Desactívalo antes de usar IncluAula con estudiantes reales.'), h('div', { class: 'field' }, h('label', { for: 's-guest' }, 'Política de invitados por defecto'), guests)),
      h('div', { class: 'card col' }, h('h3', {}, 'Participación y conservación'), inp('question_max', 'Máximo de caracteres por pregunta', 'number'), inp('question_interval_s', 'Segundos entre preguntas del mismo estudiante', 'number'), inp('retention_days', 'Días que se conserva una clase finalizada', 'number', 'Pasado ese plazo la clase y todo su contenido se eliminan automáticamente.'),
        h('div', { class: 'row wrap' }, h('button', { class: 'btn' }, 'Guardar cambios'), h('button', { type: 'button', class: 'btn ghost', onclick: async () => { if (await confirmBox('¿Aplicar la política de conservación ahora?', 'Se eliminarán las clases finalizadas que superen el plazo configurado.', 'Aplicar ahora', true)) { const r = await api.post('/api/admin/retention/run'); toast(`${r.deleted} clases eliminadas (más de ${r.days} días)`, 'ok'); } } }, icon('trash'), 'Aplicar ahora')))),
    h('div', { class: 'card mt' }, h('h3', { class: 'mb' }, 'Integraciones y servicios'), h('div', { class: 'list' }, integrations.map((i) => h('div', { class: 'item row between' }, h('div', {}, h('div', { class: 'small strong' }, i.name), i.note ? h('div', { class: 'tiny muted' }, i.note) : null), h('span', { class: `pill ${i.configured ? 'ok' : 'off'}` }, i.configured ? 'Activo' : 'No configurado')))), h('p', { class: 'tiny muted mt' }, `Base de datos: ${db.engine} · ${db.path}. Costo de servicios externos: S/ 0.`)));
}

export function initAdminRoutes() {
  const A = { auth: true, roles: ['admin'] };
  route('/admin', overview, A); route('/admin/usuarios', users, A); route('/admin/clases', adminClasses, A); route('/admin/auditoria', audit, A); route('/admin/config', config, A);
}
