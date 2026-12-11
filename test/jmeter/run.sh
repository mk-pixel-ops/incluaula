#!/usr/bin/env bash
# Ejecuta el plan de carga y genera el informe HTML en test/jmeter/informe/
#   ./run.sh                                  contra http://localhost:3000 (20 usuarios, 10 vueltas)
#   HOST=incluaula.onrender.com PORT=443 PROTOCOL=https USUARIOS=50 ./run.sh
set -euo pipefail
cd "$(dirname "$0")"
rm -rf informe resultado.jtl
jmeter -n -t incluaula.jmx \
  -Jhost="${HOST:-localhost}" -Jport="${PORT:-3000}" -Jprotocol="${PROTOCOL:-http}" \
  -Jusuarios="${USUARIOS:-20}" -Jsubida_s="${SUBIDA_S:-10}" -Jvueltas="${VUELTAS:-10}" \
  -l resultado.jtl -e -o informe
echo "Listo: abre test/jmeter/informe/index.html"
