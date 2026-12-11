// Estructura general de la aplicación: menú lateral (escritorio), barra inferior (móvil) y cabecera.
import { S, h, $, $$, clear, icon, logoSvg, api, go, here, initials, prefs, savePrefs, toast } from './core.js';

export const NAV = {
  estudiante: [['#/inicio', 'home', 'Inicio'], ['#/clases', 'users', 'Mis clases'], ['#/historial', 'book', 'Historial'], ['#/alertas', 'bell', 'Mis alertas'], ['#/notas', 'pencil', 'Notas'], ['#/accesibilidad', 'eye', 'Accesibilidad'], ['#/config', 'cog', 'Configuración'], ['#/soporte', 'help', 'Soporte'], ['#/versiones', 'list', 'Versiones']],
  invitado: [['#/inicio', 'home', 'Inicio'], ['#/alertas', 'bell', 'Mis alertas'], ['#/accesibilidad', 'eye', 'Accesibilidad'], ['#/config', 'cog', 'Configuración'], ['#/soporte', 'help', 'Soporte'], ['#/versiones', 'list', 'Versiones']],
  docente: [['#/inicio', 'home', 'Inicio'], ['#/clases', 'mic', 'Mis clases'], ['#/historial', 'book', 'Historial'], ['#/accesibilidad', 'eye', 'Accesibilidad'], ['#/config', 'cog', 'Configuración'], ['#/soporte', 'help', 'Soporte'], ['#/versiones', 'list', 'Versiones']],
  admin: [['#/admin', 'chart', 'Panel'], ['#/admin/usuarios', 'users', 'Usuarios'], ['#/admin/clases', 'book', 'Clases'], ['#/admin/accesos', 'lock', 'Accesos'], ['#/admin/auditoria', 'shield', 'Auditoría'], ['#/admin/servicio', 'zap', 'Servicio'], ['#/admin/config', 'cog', 'Institución'], ['#/accesibilidad', 'eye', 'Accesibilidad'], ['#/soporte', 'help', 'Soporte'], ['#/versiones', 'list', 'Versiones']],
};
const ROLE = { estudiante: 'Estudiante', docente: 'Docente', admin: 'Administrador', invitado: 'Invitado' };
let built = false;

function navLinks(cls) {
  const cur = here().split('?')[0];
  return (NAV[S.user.role] || []).map(([href, ic, label]) => {
    const path = href.slice(1);
    const active = cur === path || (path !== '/admin' && path !== '/inicio' && cur.startsWith(path)) || (path === '/clases' && cur.startsWith('/clase/'));
    return h('a', { href, 'aria-current': active ? 'page' : null }, icon(ic), cls === 'bottom' ? h('span', {}, label.split(' ').pop()) : label,
      label === 'Mis alertas' && S.alerts ? h('span', { class: 'badge', 'aria-label': `${S.alerts} sin leer` }, S.alerts) : null);
  });
}

// Barra inferior del celular: 4 accesos y «Más» con el resto del menú.
function bottomLinks() {
  const all = navLinks('bottom'), items = NAV[S.user.role] || [];
  if (items.length <= 5) return all;
  const cur = here().split('?')[0];
  return [...all.slice(0, 4), h('a', { href: '#/mas', 'aria-current': cur === '/mas' || items.slice(4).some(([hf]) => cur.startsWith(hf.slice(1))) ? 'page' : null }, icon('menu'), h('span', {}, 'Más'))];
}

export function unshelled(node) { built = false; clear($('#app')).append(node); }

function build() {
  const root = clear($('#app'));
  const dark = () => prefs().theme === 'oscuro' || (prefs().theme === 'sistema' && matchMedia('(prefers-color-scheme: dark)').matches);
  const themeBtn = h('button', { class: 'btn ghost icon', id: 'themeBtn', title: 'Cambiar entre tema claro y oscuro', 'aria-label': 'Cambiar tema', onclick: () => { savePrefs({ theme: dark() ? 'claro' : 'oscuro' }); upd(); } });
  const contrastBtn = h('button', { class: 'btn ghost icon', title: 'Alto contraste', 'aria-label': 'Activar o desactivar alto contraste', onclick: () => savePrefs({ contrast: prefs().contrast === 'alto' ? 'normal' : 'alto' }) }, icon('target'));
  const upd = () => { clear(themeBtn).append(icon(dark() ? 'sun' : 'moon')); };
  upd();
  root.append(h('div', { class: 'shell' },
    h('aside', { class: 'side', 'aria-label': 'Menú principal' },
      h('a', { class: 'logo', href: '#/inicio' }, logoSvg(), 'IncluAula'),
      h('nav', { class: 'nav', id: 'nav' }),
      h('div', { class: 'me' }, h('div', { class: 'avatar', 'aria-hidden': 'true' }, initials(S.user.alias || S.user.name)),
        h('div', { style: { minWidth: 0, flex: 1 } }, h('div', { class: 'nm' }, S.user.alias || S.user.name), h('div', { class: 'rl' }, ROLE[S.user.role])),
        h('button', { class: 'btn ghost icon sm', style: { color: '#fff', borderColor: 'rgba(255,255,255,.3)' }, title: 'Cerrar sesión', 'aria-label': 'Cerrar sesión', onclick: logout }, icon('out')))),
    h('div', { class: 'main' },
      h('header', { class: 'top' }, h('a', { class: 'logo no-print', href: '#/inicio', style: { color: 'var(--brand)', display: 'none' }, id: 'mlogo' }, logoSvg()), h('div', { class: 'grow' }, h('h1', { id: 'ptitle' }), h('span', { id: 'ptools', class: 'row' })), contrastBtn, themeBtn, h('button', { class: 'btn ghost icon mob-only', title: 'Cerrar sesión', 'aria-label': 'Cerrar sesión', onclick: logout }, icon('out'))),
      h('main', { id: 'view', tabindex: '-1' })),
    h('nav', { class: 'bottom', id: 'bnav', 'aria-label': 'Navegación móvil' })));
  if (matchMedia('(max-width: 860px)').matches) $('#mlogo').style.display = 'flex';
  built = true;
}

export async function logout() { try { await api.post('/api/auth/logout'); } catch { /* */ } S.user = null; built = false; go('#/'); toast('Sesión cerrada. ¡Hasta pronto!'); }

export async function refreshAlerts() {
  if (!S.user || !['estudiante', 'invitado'].includes(S.user.role)) { S.alerts = 0; return; }
  try { S.alerts = (await api.get('/api/alerts?unread=1')).alerts.length; } catch { /* */ }
  const n = $('#nav'); if (n) { clear(n).append(...navLinks()); }
  const b = $('#bnav'); if (b) { clear(b).append(...bottomLinks()); }
}

// Monta (o reutiliza) la estructura y coloca el contenido
export function page(title, ...content) {
  if (!built || !$('#view')) build();
  $('#ptitle').textContent = title; document.title = `${title} · IncluAula`;
  clear($('#nav')).append(...navLinks());
  clear($('#bnav')).append(...bottomLinks());
  const v = clear($('#view')); v.append(...content.flat(Infinity).filter((x) => x != null && x !== false));
  return v;
}
export const tools = (...n) => { const t = $('#ptools'); if (t) clear(t).append(...n); };
export const loading = () => h('div', { class: 'loading' }, h('span', { class: 'spinner', role: 'status', 'aria-label': 'Cargando' }));
export const empty = (ic, title, text, action) => h('div', { class: 'empty' }, icon(ic), h('h3', {}, title), text ? h('p', { class: 'small', style: { marginTop: '4px' } }, text) : null, action ? h('div', { class: 'mt' }, action) : null);
