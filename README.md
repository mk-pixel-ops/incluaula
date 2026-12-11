# IncluAula · que ninguna palabra se pierda

Plataforma de comunicación accesible para clases presenciales (Proyecto Integrador II, UTP Ica).
Subtítulos en vivo, alertas personales por nombre, participación sin voz y el **Pulso de Comprensión**.

**Costo de implementación: S/ 0.** No usa dependencias de npm, ni APIs de pago, ni base de datos externa.

## Qué necesitas
- Una laptop con **Node.js 22.5 o superior** (https://nodejs.org). Nada más.
- Para los subtítulos con micrófono: **Chrome o Edge** con internet (el reconocimiento de voz lo hace el navegador).
  Sin internet puedes usar el modo *Escribir* o un **apoyo de transcripción** (un compañero escribe).

## Ejecutar
```bash
cd incluaula
npm start            # o: node server.js
```
Abre http://localhost:3000. Por defecto el inicio de sesión no muestra cuentas de demostración
(el administrador puede mostrarlas en *Institución → Acceso*). Cuentas de prueba:

| Rol | Correo | Contraseña |
|---|---|---|
| Administrador | admin@incluaula.edu.pe | Admin123! |
| Docente (Prof. Jean Pierre) | docente@incluaula.edu.pe | Docente123! |
| Estudiante | estudiante@incluaula.edu.pe (también mateo@, valeria@, luis@, sofia@) | Estudiante123! |

Cámbialas o elimínalas antes de usar el sistema con personas reales.

Variables opcionales: `PORT` (3000), `HOST`, `DB_PATH` (ruta del archivo SQLite).

## Dar la clase sin internet (red local)
1. Conecta tu laptop y los celulares al mismo Wi-Fi (o activa el hotspot del celular del docente).
2. Al iniciar, el servidor imprime las direcciones, por ejemplo `http://192.168.1.20:3000`.
3. Los estudiantes las abren, o escanean el QR de la sala. Pueden instalar IncluAula como app (PWA).

## Pruebas
```bash
npm test             # 40 pruebas de API: seguridad, tiempo real, alertas y carga
```

## Publicarlo gratis en la web
**Opción A, Render (gratis, para demostración):**
1. Sube la carpeta a un repositorio de GitHub.
2. En render.com: *New → Blueprint*, elige el repositorio (usa `render.yaml`) y despliega.
3. El plan gratis se duerme tras 15 min sin tráfico (tarda ~1 min en despertar) y borra el disco en cada reinicio.
   Para conservar los datos configura el respaldo cifrado (secciones siguientes: `BACKUP_REPO`, `BACKUP_TOKEN`, `BACKUP_KEY`).

**Opción B, tu propia laptop o PC de la sede (gratis y con datos persistentes):** ejecuta `npm start` y, si necesitas
acceso desde fuera de la red, usa un túnel gratuito como Cloudflare Tunnel o `ngrok`.

Revisa las condiciones vigentes del plan gratuito en https://render.com/docs/free antes de depender de él.

## Privacidad
No se graba ni guarda audio, solo texto. Contraseñas con scrypt, sesiones con cookies HttpOnly, el administrador
no puede leer transcripciones ni preguntas, y las clases se eliminan según la política de conservación.

## Con Visual Studio Code
1. Instala Node.js 22.5 o superior y Visual Studio Code.
2. *Archivo → Abrir carpeta…* y elige la carpeta `incluaula`.
3. Pulsa **F5** (o ve a *Ejecutar y depurar* y elige «IncluAula: iniciar servidor»). Alternativa: *Terminal → Nueva terminal* y escribe `npm start`.
4. Abre http://localhost:3000 en Chrome o Edge. Para detener el servidor, pulsa el cuadro rojo de la barra de depuración o `Ctrl + C`.
5. Para las pruebas elige «IncluAula: ejecutar pruebas» o escribe `npm test`.

## Ingreso con Google y con Microsoft (opcional y gratuito)

Los botones **Entrar con Google / Microsoft** solo aparecen si el servidor tiene las credenciales. Sin ellas, el sistema funciona igual con correo y contraseña.
Si el correo ya existe, se entra a esa cuenta; si es nuevo, se crea una cuenta de **estudiante** (los docentes y administradores los crea el administrador). Un docente o administrador solo puede entrar por Google, o por Microsoft si la aplicación es de un solo tenant (`MS_TENANT`).

Variables de entorno (en Render/Railway → Environment, o antes de `node server.js`):

| Variable | Para qué |
|---|---|
| `PUBLIC_URL` | Dirección pública, por ejemplo `https://tu-sistema.up.railway.app` (sin barra final) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Credenciales de Google |
| `MS_CLIENT_ID`, `MS_CLIENT_SECRET`, `MS_TENANT` | Credenciales de Microsoft (`MS_TENANT` opcional: `common` por defecto) |
| `OAUTH_ALLOWED_DOMAINS` | Opcional: dominios permitidos, por ejemplo `utp.edu.pe,gmail.com` |

**Google:** console.cloud.google.com → crear proyecto → *APIs y servicios* → *Pantalla de consentimiento OAuth* (externo) → *Credenciales* → *Crear ID de cliente OAuth* (aplicación web).
URI de redireccionamiento: `PUBLIC_URL/api/auth/oauth/google/callback`.

**Microsoft:** entra.microsoft.com → *Registros de aplicaciones* → *Nuevo registro* (cuentas de cualquier directorio y personales) → URI de redirección (Web): `PUBLIC_URL/api/auth/oauth/microsoft/callback` → *Certificados y secretos* → *Nuevo secreto de cliente* (copia el **Valor**).

Para local usa `http://localhost:3000/api/auth/oauth/google/callback` (Google lo acepta).

## Que no se pierdan los datos (hosting gratuito)

Los hostings gratis (Render, etc.) borran el disco cada vez que el servicio se reinicia o se duerme. Para que **todos los datos se conserven**, IncluAula guarda una copia **cifrada** de la base de datos en un repositorio **privado** de GitHub y la recupera sola al arrancar.

1. En GitHub crea un repositorio **privado** (por ejemplo `incluaula-datos`) con un archivo cualquiera (marca "Add a README").
2. En *Settings → Developer settings → Fine-grained tokens* crea un token con acceso solo a ese repositorio y permiso **Contents: Read and write**.
3. En Render, en *Environment*, agrega:

| Variable | Valor |
|---|---|
| `BACKUP_REPO` | `tuusuario/incluaula-datos` |
| `BACKUP_TOKEN` | el token del paso 2 |
| `BACKUP_KEY` | una frase larga que inventes (¡guárdala!) |
| `BACKUP_INTERVAL_MIN` | opcional, minutos entre copias (5 por defecto) |

Cómo funciona: cada pocos minutos (solo si hubo cambios) y al apagarse el servidor se sube la copia; al encender con disco vacío se restaura. Si no puede confirmar el respaldo o la clave no coincide, el servidor **no arranca**, para no reemplazar tus datos con una base vacía. Lo máximo que se puede perder es lo ocurrido en los últimos minutos antes de una caída brusca. Si pierdes `BACKUP_KEY`, el respaldo no se puede leer.

## Que el sistema no se duerma (Render gratuito)

Render duerme el servicio tras 15 minutos sin visitas. El proyecto incluye `.github/workflows/mantener-activo.yml`, que lo visita cada 10 minutos.

1. Sube el proyecto a GitHub (el archivo ya va incluido).
2. En el repositorio: *Settings → Secrets and variables → Actions → pestaña Variables → New repository variable*.
3. Nombre `APP_URL`, valor la dirección de Render (por ejemplo `https://incluaula.onrender.com`, sin `/` al final).
4. En la pestaña *Actions* puedes pulsar *Run workflow* para probarlo. Debe salir en verde.

Notas: GitHub a veces retrasa estas tareas unos minutos, y si el repositorio pasa 60 días sin cambios las pausa. Para el día de la exposición se puede reforzar con UptimeRobot (uptimerobot.com), apuntando a `/api/auth/me` cada 5 minutos.

## Operación, monitoreo y soporte (v1.6)
Bloqueo de cuentas a los 3 intentos, registro de accesos, métricas para Prometheus, avisos de SLA, pruebas con JMeter, soporte con Jira, historial de versiones y respaldo en Google Drive: ver [`docs/OPERACION.md`](docs/OPERACION.md).
