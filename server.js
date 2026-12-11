'use strict';
/*
 * IncluAula · Plataforma de comunicación educativa accesible
 * Servidor sin dependencias externas: Node.js 22+ (http, SQLite integrado, SSE).
 *   npm start        → http://localhost:3000
 *   PORT=8080 npm start
 */
const backup = require('./lib/backup');

// Si hay respaldo configurado, primero se recupera la base y recién entonces se arranca.
backup.restore().then(main);

function main() {
require('./lib/db');
const { createServer } = require('./lib/app');
require('./routes/auth');
require('./routes/oauth');
require('./routes/classes');
require('./routes/participation');
require('./routes/learn');
require('./routes/plus');
require('./routes/admin');
require('./routes/ops');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const server = createServer();
server.keepAliveTimeout = 65e3;
function lanUrls() {
  const out = [];
  for (const list of Object.values(require('node:os').networkInterfaces())) for (const i of list || []) if (i.family === 'IPv4' && !i.internal) out.push(`http://${i.address}:${PORT}`);
  return out;
}
server.listen(PORT, HOST, () => {
  console.log('\n  ┌──────────────────────────────────────────────┐');
  console.log('  │  IncluAula · que ninguna palabra se pierda       │');
  console.log(`  │  Abre  http://localhost:${String(PORT).padEnd(21)}│`);
  console.log('  └──────────────────────────────────────────────┘');
  const lan = lanUrls();
  if (lan.length) console.log('  Para tu clase en red local (sin internet), los estudiantes entran a:\n    ' + lan.join('\n    ') + '\n');
});

const { db } = require('./lib/db');
backup.start(db);
require('./lib/obs').startSla();
// Al apagarse (por ejemplo cuando el hosting lo duerme) se hace un último respaldo.
async function shutdown() {
  console.log('Cerrando IncluAula…');
  const hard = setTimeout(() => process.exit(0), backup.enabled ? 10000 : 2000); hard.unref();
  if (backup.enabled) await backup.backupNow(db, { force: true });
  server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
}
