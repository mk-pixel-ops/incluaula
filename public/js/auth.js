// Páginas públicas: portada, inicio de sesión, registro, ingreso por código y recuperación.
import { S, h, icon, logoSvg, api, go, toast, fail, route, $, clear, savePrefs, prefs } from './core.js';
import { unshelled } from './shell.js';

const afterLogin = (user) => {
  S.user = user;
  const ret = sessionStorage.getItem('incluaula_return'); sessionStorage.removeItem('incluaula_return');
  go(ret && ret !== '#/ingresar' ? ret : user.role === 'admin' ? '#/admin' : '#/inicio');
};

function passwordField(id, label, { autocomplete = 'current-password', hint } = {}) {
  const input = h('input', { class: 'input', id, type: 'password', autocomplete, required: true, placeholder: '••••••••' });
  const btn = h('button', { type: 'button', class: 'btn ghost icon sm reveal', 'aria-label': 'Mostrar u ocultar la contraseña', onclick: () => { const show = input.type === 'password'; input.type = show ? 'text' : 'password'; clear(btn).append(icon(show ? 'eye-off' : 'eye')); } }, icon('eye'));
  return h('div', { class: 'field' }, h('label', { for: id }, label), h('div', { class: 'input-wrap has-reveal' }, icon('lock'), input, btn), hint ? h('span', { class: 'hint' }, hint) : null);
}
const emailField = (id = 'email') => h('div', { class: 'field' }, h('label', { for: id }, 'Correo institucional'), h('div', { class: 'input-wrap' }, icon('user'), h('input', { class: 'input', id, type: 'email', autocomplete: 'username', required: true, placeholder: 'nombre@universidad.edu.pe', inputmode: 'email' })));
const errBox = () => h('div', { class: 'err', role: 'alert', hidden: true });
const showErr = (box, m) => { clear(box).append(icon('alert'), m); box.hidden = false; };

function authLayout(formContent, { title = 'Educación sin barreras, más personas', text = 'Subtítulos en vivo, alertas personales y participación sin voz para que nadie se quede fuera de la explicación.' } = {}) {
  const bars = Array.from({ length: 28 }, (_, i) => h('i', { style: { animationDelay: `${(i * 0.09).toFixed(2)}s`, animationDuration: `${1 + ((i * 37) % 7) / 10}s` } }));
  unshelled(h('div', { class: 'auth' },
    h('section', { class: 'auth-art', 'aria-label': 'Presentación de IncluAula' },
      h('a', { class: 'logo', href: '#/', style: { color: '#fff', position: 'relative' } }, logoSvg(), 'IncluAula'),
      h('div', {}, h('h2', {}, title), h('p', {}, text),
        h('div', { class: 'values' }, h('span', {}, 'Más inclusión'), h('span', {}, 'Más oportunidades'), h('span', {}, 'Más personas')),
        h('div', { class: 'wave', 'aria-hidden': 'true' }, bars)),
      h('p', { class: 'tiny', style: { opacity: .7 } }, 'Proyecto Integrador II · Universidad Tecnológica del Perú, Ica')),
    h('section', { class: 'auth-form' }, h('div', { class: 'auth-box' }, formContent))));
}

// ------------------------------------------------------------------ Portada
export function landing() {
  const lines = [['Camila, recuerda que el examen es el lunes.', 'Camila'], ['Un requisito debe ser claro, medible y verificable.', null], ['Mateo, ¿puedes comentar el criterio de aceptación?', 'Mateo'], ['La trazabilidad une cada requisito con su prueba.', null]];
  const body = h('div', { class: 'demo-body', 'aria-hidden': 'true' });
  const chips = h('div', { class: 'demo-chips' }, h('span', { class: 'chip' }, '# requisitos'), h('span', { class: 'chip' }, '# trazabilidad'), h('span', { class: 'chip' }, '# examen'));
  const alertSlot = h('div', {});
  let i = 0, timers = [];
  const type = (text, name, el, done) => {
    let k = 0; const tick = () => {
      k++; clear(el);
      const t = text.slice(0, k);
      if (name && t.includes(name)) { const j = t.indexOf(name); el.append(t.slice(0, j), h('mark', {}, name), t.slice(j + name.length)); } else el.append(t);
      if (k < text.length) timers.push(setTimeout(tick, 32)); else done();
    }; tick();
  };
  const cycle = () => {
    const [text, name] = lines[i % lines.length]; i++;
    const prev = [...body.querySelectorAll('.demo-line')]; prev.slice(0, -1).forEach((n) => n.remove());
    prev.slice(-1).forEach((n) => n.classList.add('demo-line'));
    const cur = h('div', { class: 'demo-cur' }); body.append(cur);
    clear(alertSlot);
    type(text, name, cur, () => {
      cur.className = 'demo-line';
      if (name) alertSlot.append(h('div', { class: 'demo-alert' }, icon('bell'), `Posible mención: «${name}»`, icon('vibrate')));
      timers.push(setTimeout(cycle, 2600));
    });
  };
  cycle();
  const feats = [
    ['mic', 'Subtítulos en vivo', 'Lo que dice el docente aparece como texto en tu celular, con tamaño y contraste a tu medida.'],
    ['bell', 'Alertas personales', 'IncluAula te avisa si mencionan tu nombre o una palabra clave, aunque estés tomando apuntes.'],
    ['hand', 'Participa sin voz', 'Pregunta en privado, pide la palabra o escribe un aporte. Tú decides cuándo y cómo.'],
    ['target', 'Pulso de Comprensión', 'Un toque anónimo dice «me perdí». El docente lo ve al instante y tú recibes un repaso hecho a tu medida.'],
  ];
  const free = [
    ['bulb', 'Repasa a tu ritmo', 'Al terminar la clase tienes el resumen, las ideas principales y la transcripción para buscar y exportar en Word o PDF.'],
    ['headset', 'Accesible para todos', 'Tamaño de letra, contraste, tema oscuro y avisos con vibración, sin tener que explicar por qué los necesitas.'],
    ['users', 'Desde cualquier dispositivo', 'Entras desde el navegador del celular, la tablet o la computadora. No hay nada que instalar.'],
    ['shield', 'No guarda audio', 'Solo se conserva el texto y el docente decide qué publica al terminar.'],
  ];
  unshelled(h('div', { class: 'landing' },
    h('header', { class: 'l-nav' }, h('a', { class: 'logo', href: '#/' }, logoSvg(), 'IncluAula'),
      h('div', { class: 'row' }, h('a', { class: 'btn ghost', href: '#/unirse' }, h('span', { class: 'lbl-full' }, 'Unirme con código'), h('span', { class: 'lbl-short' }, 'Unirme')), h('a', { class: 'btn', href: '#/ingresar' }, h('span', { class: 'lbl-full' }, 'Iniciar sesión'), h('span', { class: 'lbl-short' }, 'Entrar')))),
    h('main', { id: 'view' },
      h('section', { class: 'hero' },
        h('div', {}, h('span', { class: 'chip amber', style: { marginBottom: '16px' } }, icon('zap'), 'Sin grabar audio · sin instalar nada'),
          h('h1', {}, 'Que ninguna palabra ', h('em', {}, 'se pierda'), ' en el aula'),
          h('p', { class: 'lead' }, 'IncluAula convierte la clase presencial en texto claro, te avisa cuando te nombran y deja que todos participen, sin tener que explicar por qué lo necesitan.'),
          h('div', { class: 'row wrap' }, h('a', { class: 'btn lg', href: '#/unirse' }, icon('qr'), 'Entrar con código de clase'), h('a', { class: 'btn lg ghost', href: '#/ingresar' }, 'Tengo una cuenta'))),
        h('div', { class: 'demo-win', role: 'img', 'aria-label': 'Ejemplo de subtítulos en vivo con una alerta por mención del nombre' },
          h('div', { class: 'demo-bar' }, h('span', { class: 'pill live' }, h('span', { class: 'dot' }), 'En vivo'), 'Ingeniería de Software II'), body, alertSlot, chips)),
      h('section', { class: 'features', 'aria-label': 'Funciones' }, feats.map(([ic, t, p], n) => h('article', { class: `card feat${n === 3 ? ' plus' : ''}` }, h('div', { class: 'ib' }, icon(ic)), h('h3', {}, t), h('p', {}, p), null))),
      h('section', { class: 'features', 'aria-label': 'Características' }, free.map(([ic, t, p]) => h('article', { class: 'card feat flat' }, h('div', { class: 'ib' }, icon(ic)), h('h3', {}, t), h('p', {}, p)))))));
  return { cleanup: () => timers.forEach(clearTimeout) };
}

// ------------------------------------------------------------------ Inicio de sesión
export function login() {
  const err = errBox();
  const email = emailField(), pw = passwordField('pw', 'Contraseña');
  const remember = h('input', { type: 'checkbox', id: 'rem' });
  const btn = h('button', { class: 'btn lg block', type: 'submit' }, 'Ingresar');
  const submit = async (e, creds) => {
    e && e.preventDefault(); err.hidden = true;
    const body = creds || { email: $('#email').value, password: $('#pw').value, remember: remember.checked };
    btn.disabled = true; btn.textContent = 'Ingresando…';
    try { const r = await api.post('/api/auth/login', body); afterLogin(r.user); }
    catch (x) { showErr(err, x.message); btn.disabled = false; btn.textContent = 'Ingresar'; }
  };
  const demo = S.settings.demo_accounts ? h('div', { class: 'demo-accts' }, h('div', { class: 'small strong' }, 'Cuentas de demostración'),
    [['Docente', 'docente@incluaula.edu.pe', 'Docente123!', 'mic'], ['Estudiante', 'estudiante@incluaula.edu.pe', 'Estudiante123!', 'users'], ['Administrador', 'admin@incluaula.edu.pe', 'Admin123!', 'shield']]
      .map(([l, e, p, ic]) => h('button', { type: 'button', class: 'btn ghost sm', onclick: () => submit(null, { email: e, password: p }) }, icon(ic), `Entrar como ${l.toLowerCase()}`))) : null;
  const o = S.settings.oauth || {};
  const oerr = new URLSearchParams(location.hash.split('?')[1] || '').get('oauth_error'); if (oerr) setTimeout(() => showErr(err, oerr), 0);
  const oauth = o.google || o.microsoft ? h('div', { class: 'col', style: { gap: '8px' } },
    o.google ? h('a', { class: 'btn ghost block', href: '/api/auth/oauth/google/start' }, h('span', { 'aria-hidden': 'true', style: { fontWeight: 800, color: '#4285F4' } }, 'G'), 'Entrar con Google') : null,
    o.microsoft ? h('a', { class: 'btn ghost block', href: '/api/auth/oauth/microsoft/start' }, h('span', { 'aria-hidden': 'true', style: { fontWeight: 800, color: '#F25022' } }, '▦'), 'Entrar con Microsoft') : null,
    h('p', { class: 'tiny muted center' }, 'Si es tu primera vez se crea una cuenta de estudiante. Los docentes los crea el administrador.')) : null;
  authLayout(h('div', { class: 'col' },
    h('div', { style: { textAlign: 'center' } }, h('img', { src: '/img/logo-login.png', alt: 'IncluAula', style: { width: '168px', height: '168px', mixBlendMode: 'multiply' } })), h('div', {}, h('h1', {}, 'Bienvenido de nuevo'), h('p', { class: 'muted', style: { marginTop: '6px' } }, 'Ingresa con tu cuenta institucional.')),
    h('form', { class: 'col', onsubmit: submit, novalidate: true }, email, pw,
      h('div', { class: 'row between wrap' }, h('label', { class: 'check', for: 'rem' }, remember, 'Recordarme'), h('a', { href: '#/olvide' }, '¿Olvidaste tu contraseña?')), err, btn),
    oauth, h('div', { class: 'divider' }, 'o'),
    h('a', { class: 'btn ghost block', href: '#/unirse' }, icon('qr'), 'Entrar a una clase con código'),
    S.settings.allow_signup ? h('p', { class: 'center small muted' }, '¿Eres estudiante y aún no tienes cuenta? ', h('a', { href: '#/registro' }, 'Créala aquí')) : null, demo));
}

export function register() {
  const err = errBox(); const btn = h('button', { class: 'btn lg block', type: 'submit' }, 'Crear mi cuenta');
  authLayout(h('div', { class: 'col' }, h('div', {}, h('h1', {}, 'Crea tu cuenta'), h('p', { class: 'muted', style: { marginTop: '6px' } }, 'Para estudiantes. Tus notas y alertas solo las ves tú.')),
    h('form', { class: 'col', onsubmit: async (e) => {
      e.preventDefault(); err.hidden = true; btn.disabled = true;
      try { const r = await api.post('/api/auth/register', { name: $('#nm').value, email: $('#email').value, password: $('#pw').value }); toast('¡Cuenta creada! Bienvenido a IncluAula.', 'ok'); afterLogin(r.user); }
      catch (x) { showErr(err, x.message); btn.disabled = false; }
    } },
      h('div', { class: 'field' }, h('label', { for: 'nm' }, 'Nombre completo'), h('div', { class: 'input-wrap' }, icon('user'), h('input', { class: 'input', id: 'nm', required: true, autocomplete: 'name', placeholder: 'Nombres y apellidos' }))),
      emailField(), passwordField('pw', 'Contraseña', { autocomplete: 'new-password', hint: 'Mínimo 8 caracteres, con letras y números.' }), err, btn),
    h('p', { class: 'center small muted' }, '¿Ya tienes cuenta? ', h('a', { href: '#/ingresar' }, 'Inicia sesión'))));
}

// ------------------------------------------------------------------ Ingreso por código (cuenta o invitado)
export function joinView({ code = '' } = {}) {
  const err = errBox();
  const codeIn = h('input', { class: 'input', id: 'code', value: code.toUpperCase(), placeholder: 'ABC-234', maxlength: 10, autocomplete: 'off', style: { fontFamily: 'var(--mono)', fontSize: '1.3rem', letterSpacing: '.12em', textTransform: 'uppercase' }, required: true });
  const nameIn = h('input', { class: 'input', id: 'gname', placeholder: 'Cómo quieres que te vea el docente', maxlength: 40, value: S.user?.name || '' });
  const registered = S.user && ['estudiante', 'invitado'].includes(S.user.role);
  const btn = h('button', { class: 'btn lg block', type: 'submit' }, registered ? 'Unirme a la clase' : 'Entrar como invitado');
  authLayout(h('div', { class: 'col' },
    h('div', {}, h('h1', {}, 'Entrar a una clase'), h('p', { class: 'muted', style: { marginTop: '6px' } }, 'Escribe el código que el docente muestra en la pizarra o escanea su QR.')),
    h('form', { class: 'col', onsubmit: async (e) => {
      e.preventDefault(); err.hidden = true; btn.disabled = true;
      try {
        let r;
        if (registered) r = await api.post('/api/classes/join', { code: codeIn.value });
        else { r = await api.post('/api/auth/guest', { code: codeIn.value, name: nameIn.value }); S.user = (await api.get('/api/auth/me')).user; }
        go(`#/clase/${r.class?.id ?? r.class_id}`);
      } catch (x) { showErr(err, x.message); btn.disabled = false; }
    } },
      h('div', { class: 'field' }, h('label', { for: 'code' }, 'Código de la clase'), codeIn),
      registered ? h('p', { class: 'small muted' }, `Entrarás como ${S.user.alias || S.user.name}.`) : h('div', { class: 'field' }, h('label', { for: 'gname' }, 'Tu nombre'), nameIn, h('span', { class: 'hint' }, 'Entras como invitado: el docente puede pedirte que esperes en una sala hasta admitirte.')),
      err, btn),
    registered ? null : h('div', { class: 'divider' }, 'o'),
    registered ? null : h('a', { class: 'btn ghost block', href: '#/ingresar' }, 'Prefiero iniciar sesión'),
    registered ? h('a', { class: 'btn ghost block', href: '#/inicio' }, 'Volver al inicio') : null));
  setTimeout(() => (code ? nameIn : codeIn).focus(), 50);
}

export function forgot() {
  const err = errBox(); const out = h('div', { hidden: true });
  authLayout(h('div', { class: 'col' }, h('div', {}, h('h1', {}, 'Recupera tu acceso'), h('p', { class: 'muted', style: { marginTop: '6px' } }, 'Escribe tu correo. Por seguridad, la respuesta es la misma exista o no la cuenta.')),
    h('form', { class: 'col', onsubmit: async (e) => {
      e.preventDefault(); err.hidden = true;
      try { const r = await api.post('/api/auth/forgot', { email: $('#email').value }); clear(out).append(h('div', { class: 'notice info' }, icon('check'), h('div', {}, r.message, h('p', { class: 'small', style: { marginTop: '6px' } }, 'Esta versión no envía correos: el administrador de tu institución te entregará un enlace temporal o una clave nueva.'))));  out.hidden = false; }
      catch (x) { showErr(err, x.message); }
    } }, emailField(), err, h('button', { class: 'btn lg block', type: 'submit' }, 'Solicitar enlace')), out,
    h('a', { class: 'btn ghost block', href: '#/ingresar' }, 'Volver a iniciar sesión')));
}

export function reset({ token }) {
  const err = errBox();
  authLayout(h('div', { class: 'col' }, h('div', {}, h('h1', {}, 'Nueva contraseña'), h('p', { class: 'muted', style: { marginTop: '6px' } }, 'Elige una contraseña que no uses en otros sitios.')),
    h('form', { class: 'col', onsubmit: async (e) => {
      e.preventDefault(); err.hidden = true;
      try { await api.post('/api/auth/reset', { token, password: $('#pw').value }); toast('Contraseña actualizada. Ya puedes ingresar.', 'ok'); go('#/ingresar'); }
      catch (x) { showErr(err, x.message); }
    } }, passwordField('pw', 'Nueva contraseña', { autocomplete: 'new-password', hint: 'Mínimo 8 caracteres, con letras y números.' }), err, h('button', { class: 'btn lg block', type: 'submit' }, 'Guardar contraseña'))));
}

export function initAuthRoutes() {
  route('/', () => (S.user ? go('#/inicio') : landing()));
  route('/ingresar', () => (S.user ? go('#/inicio') : login()));
  route('/registro', () => (S.user ? go('#/inicio') : register()));
  route('/unirse', () => joinView());
  route('/unirse/:code', (p) => joinView(p));
  route('/olvide', () => forgot());
  route('/restablecer/:token', (p) => reset(p));
}
