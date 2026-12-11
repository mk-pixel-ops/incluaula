# Publicar IncluAula en Railway con dominio propio

Lo que hace cada persona: **tú** creas las cuentas y pones las claves; el proyecto ya trae el Dockerfile y railway.json.

## 1. Subir el proyecto a GitHub
1. Crea un repositorio **privado** (por ejemplo `incluaula`) y sube el contenido de esta carpeta.
2. No subas claves ni la carpeta `data/`.

## 2. Crear el servicio en Railway
1. Entra a https://railway.com e inicia sesión con GitHub (la prueba de 30 días no pide tarjeta).
2. New Project → Deploy from GitHub repo → elige `incluaula`.
3. Railway detecta el Dockerfile solo. Espera a que el despliegue termine en verde.

## 3. Variables (pestaña Variables)
Obligatorias:
- `NODE_ENV` = production
- `BACKUP_KEY` = una clave larga y secreta (guárdala: sin ella no se pueden restaurar los respaldos)
- `GITHUB_TOKEN`, `GITHUB_REPO`, y las demás de respaldo que ya usabas en Render (mismos nombres)
Opcionales (ver docs/OPERACION.md): `METRICS_TOKEN`, `SLA_WEBHOOK_URL`, `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN`, `GDRIVE_*`.
Copia las variables que ya tienes en Render; los nombres son los mismos. No cambies `PORT`: Railway lo pone solo.

## 4. Datos que no se pierdan
- Con la prueba, el disco se borra en cada despliegue; por eso el sistema restaura la última copia cifrada (GitHub o Drive) al arrancar.
- Si quieres disco fijo: Settings → Volumes → New Volume, monta en `/data` y agrega la variable `DB_PATH` = `/data/incluaula.db`.

## 5. Dominio
1. En Railway: Settings → Networking → Custom Domain → escribe tu dominio (ej. `incluaula.me`).
2. Railway muestra un registro **CNAME** (y a veces un TXT). Cópialos tal cual.
3. En el panel del registrador del dominio (Namecheap, con el Student Pack) → DNS → agrega ese CNAME (`www` o `@`/ALIAS según indique) y el TXT.
4. Espera de 5 minutos a unas horas. Railway emite el HTTPS automáticamente.

## 6. Comprobar
- Abre `https://tu-dominio/` y `https://tu-dominio/api/versions`.
- Inicia sesión como administrador, entra a Servicio y presiona «Respaldar ahora».
- Reinicia el servicio y verifica que los datos siguen.
