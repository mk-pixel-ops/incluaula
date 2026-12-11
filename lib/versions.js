'use strict';
// Historial de versiones del sistema. Cada entrega nueva agrega una entrada arriba.
// Las fechas son las de cada entrega; «tipo» es nuevo, mejora o correccion.
const pkg = require('../package.json');

const HISTORY = [
  { version: '1.6.0', fecha: '2026-12-06', titulo: 'Seguridad de accesos, monitoreo y soporte', cambios: [
    ['nuevo', 'Las cuentas se bloquean a los 3 intentos fallidos y solo el administrador puede desbloquearlas.'],
    ['nuevo', 'Registro de inicios de sesión (éxitos y fallos, con fecha, origen y navegador) con búsqueda y descarga en CSV.'],
    ['nuevo', 'Métricas para Prometheus en /metrics y reglas de alerta; plan de pruebas de carga para JMeter.'],
    ['nuevo', 'Vigilancia de SLA con aviso por webhook cuando un indicador se sale de su meta.'],
    ['nuevo', 'Soporte: formulario que crea la incidencia en Jira y enlace al portal de soporte.'],
    ['nuevo', 'Historial de versiones dentro del sistema.'],
    ['nuevo', 'Respaldo cifrado también en Google Drive, con copia manual desde el panel.'],
  ] },
  { version: '1.5.0', fecha: '2026-11-21', titulo: 'Que los datos no se pierdan en el hosting gratuito', cambios: [
    ['nuevo', 'Respaldo cifrado de la base de datos en un repositorio privado de GitHub y restauración automática al arrancar.'],
    ['nuevo', 'Acción programada para que Render gratuito no se duerma.'],
    ['mejora', 'Pantalla de inicio con textos más claros y sin promesas que el sistema no cumple.'],
  ] },
  { version: '1.4.0', fecha: '2026-11-15', titulo: 'Uso desde el celular', cambios: [
    ['mejora', 'Diseño adaptable a celulares de distintos tamaños; botón de cerrar sesión en la barra superior.'],
    ['mejora', 'Botones y tablas más cómodos de tocar y desplazar en pantallas pequeñas.'],
    ['correccion', 'Se quitó texto que aparecía como «null» en algunas pantallas.'],
  ] },
  { version: '1.0 – 1.3', fecha: '2026-11-07', titulo: 'Primeras versiones', cambios: [
    ['nuevo', 'Primeras versiones del sistema, trabajadas con el nombre provisional Rimay: clases en vivo, transcripción, preguntas y repaso.'],
  ] },
];

function runtime() {
  return {
    version: pkg.version, node: process.version,
    commit: (process.env.RENDER_GIT_COMMIT || process.env.GIT_COMMIT || '').slice(0, 7) || null,
    started_at: new Date(Date.now() - process.uptime() * 1000).toISOString(),
    env: process.env.NODE_ENV || 'development',
  };
}
module.exports = { HISTORY, runtime };
