# Operación de IncluAula (v1.6)

Todo lo de esta guía se configura con variables de entorno en Render (servicio → *Environment*). Ninguna clave va en el código.

## 1. Bloqueo de cuentas y registro de accesos
- A los **3 intentos fallidos** la cuenta queda bloqueada. Solo el administrador la desbloquea: *Administración → Accesos → Desbloquear* (también en *Usuarios*). Restablecer la contraseña de la persona también la desbloquea.
- Las cuentas de **administrador** se bloquean solo 15 minutos, para que un tercero no pueda dejar al sistema sin administrador.
- *Administración → Accesos* muestra cada intento (correcto o fallido) con fecha, correo, motivo, IP y navegador; se puede buscar, filtrar y **descargar en CSV**. Además queda en la auditoría.
- Los mensajes de error no dicen si el correo existe; solo al bloquearse se avisa a la persona.

## 2. Métricas para Prometheus
- Dirección: `https://TU-SISTEMA/metrics` (formato Prometheus).
- En producción queda **cerrada** hasta definir `METRICS_TOKEN` (cualquier texto largo y secreto). Con token se pide `Authorization: Bearer <token>`.
- Qué expone: peticiones por ruta y código, histograma de tiempos de respuesta, conexiones en tiempo real, salas, clases en vivo, cuentas bloqueadas, intentos de ingreso por resultado, tamaño de la base, memoria, CPU, retraso del servidor, tiempo encendido, indicadores de SLA y momento del último respaldo.

### Ponerlo a funcionar (en tu computadora, con Docker)
1. En Render agrega `METRICS_TOKEN`.
2. En la carpeta `ops/` crea el archivo `metrics_token` con el mismo valor (una línea, sin espacios).
3. En `ops/prometheus.yml` cambia `incluaula.onrender.com` si tu dirección es otra. En `ops/alertmanager.yml` pon tu webhook.
4. `cd ops && docker compose up -d`
5. Prometheus: http://localhost:9090 (Status → Targets debe mostrar *UP*). Grafana: http://localhost:3001 (admin/admin; fuente de datos ya configurada).
- Prometheus no puede vivir en el plan gratuito de Render; por eso corre aparte y consulta al sistema publicado.
- Consultas útiles: `process_resident_memory_bytes`, `process_cpu_percent`, `rate(incluaula_http_requests_total[1m])`, `histogram_quantile(0.95, sum(rate(incluaula_http_request_duration_seconds_bucket[5m])) by (le))`.

## 3. SLA y avisos
| Indicador | Meta | Cómo se vigila |
|---|---|---|
| Disponibilidad | 99 % en 7 días | Prometheus + blackbox (`ops/alerts.yml`), desde fuera |
| Respuestas 5xx | < 1 % | Dentro del sistema y en Prometheus |
| Tiempo de respuesta p95 | < 2 s | Dentro del sistema y en Prometheus |
| Retraso del servidor | < 200 ms | Dentro del sistema |
| Memoria | < 450 MB | Dentro del sistema y en Prometheus |

- El sistema revisa los últimos 5 minutos cada minuto. Si un indicador se sale de su meta (o se recupera) crea un **evento** (se ve en *Administración → Servicio*), lo anota en la auditoría y **envía un aviso al webhook** `SLA_WEBHOOK_URL` (Slack, Discord, Teams o similar; el mensaje va en los campos `text` y `content`).
- Metas ajustables con `SLA_ERROR_RATE_PCT`, `SLA_P95_MS`, `SLA_EVENTLOOP_MS`, `SLA_MEMORY_MB`.
- Con menos de 20 peticiones en la ventana no se evalúan errores ni latencia (no hay datos suficientes).
- Para avisos por **correo**, usa Alertmanager (`ops/alertmanager.yml`, bloque `email_configs`).

## 4. Pruebas de carga con JMeter
Ver `test/jmeter/README.md`. Resumen: `HOST=incluaula.onrender.com PORT=443 PROTOCOL=https USUARIOS=30 test/jmeter/run.sh`.

## 5. Soporte con Jira
- Menú **Soporte**: el usuario describe el problema y el sistema lo guarda y **crea la incidencia en Jira** (proyecto SCRUM, etiqueta `incluaula-soporte`). Muestra el enlace a la incidencia y el historial de sus solicitudes. El administrador las ve en *Servicio*.
- Variables en Render: `JIRA_BASE_URL` (por ejemplo `https://jmendoza150830.atlassian.net`), `JIRA_EMAIL` (correo de la cuenta de Atlassian), `JIRA_API_TOKEN` (se crea en https://id.atlassian.com/manage-profile/security/api-tokens), `JIRA_PROJECT` (SCRUM) y, si hace falta, `JIRA_ISSUE_TYPE` (por defecto «Tarea»).
- `SUPPORT_URL` (opcional): dirección del portal de soporte a la que apunta el botón «Abrir el portal de soporte en Jira». Si no se define, apunta al tablero del proyecto.
- Sin credenciales de Jira el sistema igual guarda la solicitud y avisa que quedó registrada.

## 6. Historial de versiones
- Menú **Versiones** (también `GET /api/versions`, sin iniciar sesión): versión en ejecución, cambio de Git (`RENDER_GIT_COMMIT`), hora de arranque y la lista de entregas. Para sumar una versión nueva se edita `lib/versions.js` y se sube `version` en `package.json`.

## 7. Respaldo en Google Drive
El respaldo es el mismo cifrado (AES-256-GCM con `BACKUP_KEY`) que ya se guarda en GitHub; Drive es un destino más. Se guarda cada `GDRIVE_INTERVAL_MIN` minutos (60 por defecto) solo si hubo cambios, al apagarse el servidor y al pulsar **Respaldar ahora** en *Servicio*. Se conservan las últimas `GDRIVE_KEEP` (20). Si el disco queda vacío, el sistema restaura desde GitHub y, si no hay, desde Drive.

### Obtener las credenciales (una sola vez)
1. https://console.cloud.google.com → crea un proyecto → *APIs y servicios* → habilita **Google Drive API**.
2. *Pantalla de consentimiento de OAuth*: tipo **Externo**, agrega tu correo como **usuario de prueba**. (En modo «prueba» el permiso vence a los 7 días; para que no venza, pulsa **Publicar aplicación**.)
3. *Credenciales* → **Crear credenciales → ID de cliente de OAuth** → tipo «Aplicación web» → en *URI de redireccionamiento* agrega `https://developers.google.com/oauthplayground`. Copia el **ID de cliente** y el **secreto**.
4. Abre https://developers.google.com/oauthplayground → engranaje ⚙ → marca *Use your own OAuth credentials* y pega el ID y el secreto.
5. En el paso 1 escribe el alcance `https://www.googleapis.com/auth/drive.file` → *Authorize APIs* → entra con la cuenta de Google donde quieres los respaldos.
6. En el paso 2 pulsa *Exchange authorization code for tokens* y copia el **Refresh token**.
7. En Render agrega: `GDRIVE_CLIENT_ID`, `GDRIVE_CLIENT_SECRET`, `GDRIVE_REFRESH_TOKEN` y `BACKUP_KEY` (si no la tenías). El sistema crea solo la carpeta **IncluAula-Respaldos** en tu Drive.
8. En *Administración → Servicio* debe aparecer Google Drive como **Activo**; pulsa **Respaldar ahora** y comprueba el archivo en Drive.
- El permiso `drive.file` solo deja ver lo que el propio sistema crea; no accede al resto de tu Drive.
- Los archivos están cifrados: sin `BACKUP_KEY` no se pueden abrir. Guarda esa clave aparte.

## Variables nuevas (resumen)
`METRICS_TOKEN` · `SLA_WEBHOOK_URL` · `SLA_ERROR_RATE_PCT` · `SLA_P95_MS` · `SLA_EVENTLOOP_MS` · `SLA_MEMORY_MB` · `JIRA_BASE_URL` · `JIRA_EMAIL` · `JIRA_API_TOKEN` · `JIRA_PROJECT` · `JIRA_ISSUE_TYPE` · `SUPPORT_URL` · `GDRIVE_CLIENT_ID` · `GDRIVE_CLIENT_SECRET` · `GDRIVE_REFRESH_TOKEN` · `GDRIVE_FOLDER_ID` · `GDRIVE_INTERVAL_MIN` · `GDRIVE_KEEP`
