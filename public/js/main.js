// Arranque de IncluAula: sesión, rutas y registro del service worker (instalable como app).
import { S, api, route, render, go, applyPrefs, h, toast, here } from './core.js';
import { refreshAlerts, page } from './shell.js';
import { initAuthRoutes } from './auth.js';
import { initPageRoutes } from './pages.js';
import { initAdminRoutes } from './admin.js';
import { initOpsRoutes } from './ops.js';
import { waitingRoom, studentLive } from './student.js';
import { teacherRoom } from './teacher.js';
import { reviewView } from './review.js';

initAuthRoutes(); initPageRoutes(); initAdminRoutes(); initOpsRoutes();

// Un solo enlace /clase/:id: según el rol y el estado se muestra la vista adecuada
route('/clase/:id', async ({ id }) => {
  const info = await api.get(`/api/classes/${id}`);
  const c = info.class;
  if (info.mode === 'teacher') return c.status === 'finalizada' ? reviewView(info) : teacherRoom(info);
  if (info.mode === 'waiting') return waitingRoom(info);
  if (info.mode === 'live') return studentLive(info);
  if (info.mode === 'history') return reviewView(info);
  if (info.mode === 'closed') { page(c.course, h('div', { class: 'wait-room' }, h('h1', {}, 'La clase terminó'), h('p', { class: 'muted' }, 'El docente todavía no publicó el contenido de esta clase. Cuando lo haga, te llegará un aviso y lo verás en tu historial.'), h('a', { class: 'btn', href: '#/inicio' }, 'Volver al inicio'))); return; }
  go('#/inicio');
}, { auth: true });

async function boot() {
  applyPrefs();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyPrefs());
  try { const me = await api.get('/api/auth/me'); S.user = me.user; S.settings = me.settings; } catch { S.settings = {}; }
  if (S.user) applyPrefs();
  window.addEventListener('hashchange', render);
  if (S.user) refreshAlerts();
  await render();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('/sw.js').catch(() => {});
  window.addEventListener('offline', () => toast('Sin conexión. IncluAula intentará reconectarse solo.', 'err'));
  window.addEventListener('online', () => toast('Conexión recuperada', 'ok'));
}
boot();
