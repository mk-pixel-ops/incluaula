# Pruebas de carga con Apache JMeter

`incluaula.jmx` simula estudiantes que inician sesión, consultan su sesión, sus clases y el historial de versiones,
con una pausa de 0,5 s entre acciones. Cada petición valida que la respuesta sea 200.

## Cómo ejecutarlo
1. Instala JMeter 5.6 o superior (requiere Java 8+): https://jmeter.apache.org/download_jmeter.cgi
2. Con el sistema encendido, desde esta carpeta:
   - Local: `./run.sh`
   - Render: `HOST=incluaula.onrender.com PORT=443 PROTOCOL=https USUARIOS=30 ./run.sh`
   - En Windows: `jmeter -n -t incluaula.jmx -Jhost=incluaula.onrender.com -Jport=443 -Jprotocol=https -l resultado.jtl -e -o informe`
3. Abre `informe/index.html` (tiempos de respuesta, percentiles, errores por segundo, rendimiento).
4. También puedes abrir `incluaula.jmx` en la interfaz gráfica de JMeter para ver y editar el plan.

## Parámetros
| Parámetro | Por defecto | Significado |
|---|---|---|
| `host`, `port`, `protocol` | localhost, 3000, http | Dónde está el sistema |
| `usuarios` | 20 | Usuarios simultáneos |
| `subida_s` | 10 | Segundos en que entran todos los usuarios |
| `vueltas` | 10 | Veces que repite cada usuario |
| `correo`, `clave` | estudiante@incluaula.edu.pe / Estudiante123! | Cuenta de prueba |
| `pausa_ms` | 500 | Pausa entre acciones |

## Metas (SLA)
- Respuestas con error: menos de 1 %.
- Tiempo de respuesta p95 de la API: menos de 2 s.

## Importante
- En Render gratuito la primera petición tras un reposo puede tardar cerca de 1 minuto: despierta el sistema antes de medir.
- No pruebes con cientos de usuarios contra Render gratuito: tiene recursos compartidos y limitados.
- Mientras corre la prueba, mira Prometheus (carpeta `ops/`) para ver cómo responden la memoria y la CPU.
- Este plan se escribió sin tener JMeter instalado en el entorno de desarrollo; si al abrirlo JMeter marca algún aviso, dímelo para ajustarlo.
