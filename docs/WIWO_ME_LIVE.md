# Live de wiwo.me

wiwo.me es el hub del ecosistema WiWO (acta del 7 de diciembre de 2026, punto 3.3). Su pestaña **Live**
sigue metas personales y de empresa, y las apps WiWO las mueven por MCP. El contrato está en
`docs/MCP_ESTANDAR.md` del repositorio de wiwo.me. Esta guía explica qué le reporta wiwo.sac.

## Qué se envía

Lo envía `server/wiwo-me-live.ts`, que corre en la API cada hora. La primera pasada es 30 s después de
arrancar. Revisa los últimos 7 días ya cerrados en hora de Santiago; ayer cuenta desde las 02:00, para dar
tiempo a que Metricool traiga las respuestas.

| Herramienta de wiwo.me | Qué lleva | `external_id` |
|---|---|---|
| `live_report_progress` | Cuántos mensajes de clientes se respondieron ese día (por el equipo o por el Asistente IA). Mueve las metas de empresa con la clave `sac.respondidos` (en su formulario: «Cómo la mides» → «Sola, con SAC») y lleva `date`, así solo cuenta en las metas cuyo período incluye ese día. | `sac:respondidos:<día>` |
| `live_log_activity` | Cuántos respondió a mano cada persona ese día. Así Live sabe que estuvo activa y no le avisa de inactividad. | `sac:actividad:<día>:<correo>` |

Cómo se cuenta:
- Un mensaje entrante cuenta el día de su `respondedAt`, en Santiago.
- No cuentan:
  - los registros de planilla (`source: "planilla"`);
  - el historial importado de WhatsApp;
  - los clientes ocultos.
- La persona se reconoce por el nombre guardado en la auditoría del envío (`reply_sent`). Ese nombre tiene
  que corresponder a una sola persona en Usuarios y roles.

Qué nunca se envía:
- textos de clientes;
- nombres o handles de clientes;
- teléfonos;
- datos de Metricool.

Los logs solo llevan conteos (`wiwo_me_live_report`) y nunca la llave.

## Idempotencia y errores

- wiwo.me aplica cada `external_id` una sola vez, así que reintentar o reiniciar la API nunca duplica.
- Si ese día no lo recibió ninguna meta (todavía no existe o su período no lo incluye), se vuelve a intentar
  en cada vuelta mientras esté entre los últimos 7 días.
- Un día ya reportado no se vuelve a mandar. Si después llegan respuestas tardías de ese día, no se suman.
- Si wiwo.me no responde (red, 5xx), ese día se reintenta en la próxima vuelta.
- Si la llave fue revocada (401), se deja de enviar en esa vuelta y Configuración avisa «Requiere atención».
- Si wiwo.me rechaza un dato no se reintenta, por ejemplo cuando la persona nunca entró a wiwo.me o es de
  otra empresa.
- Un día sin mensajes respondidos no se reporta.

## Puesta en marcha

No hace falta entrar al servidor.

1. En wiwo.me, abre **Admin → Apps conectadas (MCP)** y crea una llave para **Wiwo SAC** (empresa
   `wiwo`). La llave se muestra una sola vez.
2. En wiwo.sac, un admin abre **Configuración → Integraciones → «wiwo.me · Live» → Administrar**, pega la
   llave y toca **Conectar**. wiwo.sac la comprueba antes de guardarla.
3. En Live de wiwo.me, un admin crea una meta y en **Cómo la mides** elige **Sola, con SAC**.
4. Para que la actividad de cada persona aparezca en su Live, esa persona tiene que haber entrado al menos
   una vez a wiwo.me con el mismo correo que usa en wiwo.sac.

La llave se guarda cifrada en la base (`wiwo_me_connection`, migración `0035_wiwo_me_connection.sql`) con
`SAC_FLOW_CREDENTIALS_ENCRYPTION_KEY`; no se vuelve a mostrar ni va en variables de entorno. Para apagarlo,
toca **Desconectar** o revoca la llave en wiwo.me. En modo demo nunca se envía.

## Probar en local

1. Levanta wiwo.me en `http://127.0.0.1:8080` (ver `docs/LIVE.md` de wiwo.me) y crea la llave en su Admin.
2. Define `WIWO_ME_MCP_URL=http://127.0.0.1:8080/api/mcp` en wiwo.sac, en modo live, y pega la llave en
   Configuración.
3. Las pruebas automáticas están en `tests/server/wiwo-me-live.test.ts`.
