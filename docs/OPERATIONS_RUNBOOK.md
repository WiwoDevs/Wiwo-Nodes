# Runbook de operación SAC Flow

## Alcance

Este runbook cubre señales locales de cola, jobs durables y respuestas automáticas. No autoriza envíos externos, cambios en Metricool ni activación de `live`. Los cortacorrientes del entorno prevalecen sobre cualquier reintento.

La conexión de los libros de registros y QA por marca es de solo lectura: la API descarga una copia XLSX desde `docs.google.com`, valida su contrato y nunca escribe en Google. Si `/api/brands/:brandId/workbook/export` devuelve `WORKBOOK_EXPORT_FAILED`, no fuerce la descarga ni edite el hash persistido; compare pestañas/encabezados con el libro fuente y revalide mediante la UI con rol administrador. Los enlaces del centro documental se guardan como metadatos locales; eliminarlos no borra el archivo original.

## Señales mínimas

`GET /api/metrics` requiere rol `supervisor` y expone agregados sin texto de conversaciones, nombres, handles, IDs de cuenta, claves ni errores completos.

| Alerta sugerida | PromQL base | Espera | Severidad | Interpretación |
| --- | --- | --- | --- | --- |
| Jobs agotados | `sac_flow_jobs_total{status="dead"} > 0` | 5 min | warning | Existe trabajo que agotó sus intentos y requiere diagnóstico |
| Job agotado envejecido | `sac_flow_oldest_job_state_age_seconds{status="dead"} > 900` | 5 min | critical | Un fallo terminal lleva más de 15 minutos sin resolverse |
| Procesamiento detenido | `sum(sac_flow_jobs_overdue_total) > 0` | 5 min | critical | Hay jobs `queued` o `retry` cuyo próximo intento ya venció |
| Cola de respuestas alta | `sac_flow_auto_reply_queue_pending_total / sac_flow_auto_reply_queue_max_pending > 0.8` | 10 min | warning | El outbox superó 80% de su capacidad configurada |
| Cola saturada | `sac_flow_auto_reply_queue_saturated == 1` | 1 min | critical | Nuevas candidatas automáticas están siendo retenidas |
| Envío incierto | `sac_flow_reply_deliveries_total{status="uncertain"} > 0` | 1 min | critical | Se desconoce si el proveedor recibió una respuesta; no reintentar a ciegas |
| Límite agotado | `sac_flow_reply_rate_limit_exhausted_total > 0` | 5 min | warning | Una entrega consumió todos sus reintentos por rate limit |

Los umbrales son una base de staging. Techlab debe ajustarlos con el volumen real, el intervalo del worker y los SLO aprobados. No convertir una alerta en reintento automático.

## Diagnóstico seguro

1. Confirmar `/api/health`, `/api/ready` y salud del worker antes de tocar un job.
2. Abrir `Automation Studio > Ejecuciones > Cola operativa` con rol supervisor.
3. Registrar ID del job, estado, número de intentos, hora de actualización y `X-Request-Id`; no copiar texto de clientes ni secretos al ticket.
4. Para `retry` vencido, revisar worker, conexión PostgreSQL y lease. No reiniciar masivamente si hay un despliegue o migración activa.
5. Para `dead`, corregir primero la causa. Solo un administrador puede confirmar `Reintentar ahora`.
6. Para `401/403`, revisar configuración o autorización del proveedor. No aumentar intentos.
7. Para `429`, conservar `Retry-After` y el cooldown por cuenta. No reencolar en lote.
8. Para `uncertain`, usar conciliación explícita. Nunca asumir que el envío falló.
9. Si cambiar una marca, el workflow o una cuenta de Metricool devuelve 500/502 o tarda, revisar primero la conexión PostgreSQL y locks (`pg_stat_activity`): estas rutas ya no reescriben el store y en condiciones normales emiten solo uno o dos `UPDATE`. Una espera larga indica otra transacción reteniendo el lock de escritura de la organización (p. ej. un `postgres:import-json` o una sincronización), no volumen de interacciones.
10. Si falla solo una superficie, identificar plataforma y capacidad antes de reintentar: conversaciones (Instagram/Facebook/X), comentarios (Instagram/Facebook/TikTok/YouTube/LinkedIn) o reseñas (Google Business). El aislamiento por superficie permite que las demás continúen.

## Frescura de la bandeja

- `/api/ready` informa `checks.inboxSync.enabled`, `intervalMinutes`, `lastRunStatus` y `lastRunAt`. La hora corresponde a un run persistido de sincronización; no es la hora en que el navegador leyó la tabla.
- `SAC_FLOW_INBOX_SYNC_ENABLED=true` autoriza únicamente la ingesta periódica de lectura. No habilita respuestas manuales, autoenvío, mutaciones generales ni nodos externos.
- Inicio y la Bandeja priorizan por plazo de respuesta (7 d DMs, 24 h comentarios). Para limpiar el histórico vencido, un supervisor filtra **Plazo → Solo fuera de plazo** y usa **Archivar fuera de plazo** (vista previa y confirmación; los casos sensibles no se archivan y nada se envía a Metricool).
- Trabajo diario en la Bandeja: **Tomar siguiente** asigna a la persona en sesión el caso en plazo sin asignar que vence antes (según los filtros activos) y lo abre; el filtro **Asignación → Mis casos** muestra solo lo propio. Supervisor y Admin (*Ver métricas y cola* o *Asignar a otras personas*) tienen además **Asignación → Responsable** para ver los casos de otra persona; un clic en una fila del panel **Equipo** del Inicio abre la Bandeja con esa persona (o *Sin asignar*) y el plazo **Por atender en plazo**, con los mismos conteos del panel, y el filtro se quita con la ✕ junto al total o con **Limpiar**. Los agentes no ven ese filtro. En el detalle, **J/K** pasan al caso siguiente/anterior, **R** lleva a la respuesta y **E** abre el escalamiento (los atajos no actúan mientras se escribe); al resolver o escalar aparece **Siguiente caso**. El filtro de cuenta permite buscar por nombre o usuario y muestra los casos en plazo de cada cuenta. Los filtros (no la búsqueda) se recuerdan por navegador en `localStorage`, y la pestaña muestra `(N)` con los casos nuevos en plazo llegados mientras no se miraba una bandeja. En celular la bandeja se ve como tarjetas y los filtros se pliegan tras el botón **Filtros**.
- La bandeja es **en vivo** en todas las vistas (Inicio incluido): la API avisa cada cambio por `GET /api/inbox/stream` (Server-Sent Events) y el navegador pide solo los contactos que cambiaron a `GET /api/inbox/changes`, así los contadores (por ejemplo "Por atender en plazo") cambian en un segundo para todas las personas conectadas, sin recargar la página. Los plazos que vencen solos se recalculan cada minuto. Si el proxy retiene el stream, la UI pregunta cada 10 s; además descarga la bandeja completa cada 10 minutos. Con la pestaña oculta se cierra la conexión y al volver se pone al día. Si una consulta falla, conserva los datos ya cargados.
- Apache debe dejar pasar el stream sin acumularlo: no aplicar compresión (`mod_deflate`) a `text/event-stream` y mantener un tiempo de espera del proxy mayor a 25 s (el latido). Si no, todo sigue funcionando con la consulta cada 10 s.
- La lista se obtiene desde `/api/inbox/contacts`: cada fila representa una persona dentro de una cuenta y plataforma, pero las acciones usan el `replyTarget` exacto. Si el recuento de pendientes es mayor que uno, responder uno no debe cerrar los demás; la fila permanece y selecciona el siguiente caso pendiente tras actualizarse.
- En comentarios, el contexto del post solo aparece si la sincronización recibió `root.element`. La ausencia de miniatura o enlace no debe remediarse fabricando una URL desde `postId`; verificar primero una sincronización reciente y luego el payload/permiso del proveedor.
- **Mensajes directos y Comentarios en vivo:** mientras la vista está abierta y la pestaña visible, la cuenta abierta se lee en Metricool cada 15 s (`POST /api/sync/live`, solo esa superficie, unos segundos). Lo nuevo aparece solo en la lista y en el chat abierto, (el encabezado ya no muestra la hora de la última lectura; solo avisa si falla). El servidor lee cada cuenta como mucho cada 10 s aunque la miren varias personas. El resto del portafolio sigue con la sincronización completa del worker cada 5 min. El retraso que queda es el de Metricool en recibir el mensaje desde Meta: wiwo.sac no puede mostrar algo antes de que Metricool lo tenga.
- `Actualizar ahora` exige rol agente, ejecuta una sincronización de lectura y después relee la bandeja. Un `409 SYNC_IN_PROGRESS` indica que el worker u otro operador ya inició una; esperar a que termine en vez de disparar múltiples reintentos.
- El worker espera hasta 290 s la respuesta de cada sincronización programada (una del portafolio completo tarda ~2-3 min). Si al llegar su turno ya hay otra en curso (`409 SYNC_IN_PROGRESS`), la programada se da por cubierta: el job queda completado sin run propio y el log del worker registra `sync_job_skipped`. Por eso un choque de horarios ya no aparece como "trabajo fallido"; los `dead` de tipo `sync` que queden son fallos reales. Las sincronizaciones pedidas para cuentas puntuales siguen reintentándose.
- Investigar una última sincronización `partial` o `failed` por cuenta y superficie. No borrar el histórico ni habilitar salidas para corregir un problema de lectura.

## Gestión manual por cuenta

1. Seleccionar primero la cuenta autorizada y luego la superficie. En DMs se elige una persona; en comentarios se elige una publicación y después el comentario exacto pendiente.
2. Confirmar que las publicaciones estén ordenadas por `publishedAt` descendente. Si la tarjeta indica “Actividad”, Metricool no entregó la fecha del post y el orden usa `latestCommentAt`; no presentar ese valor como fecha de publicación.
3. Dentro del post, atender la cola inbound abierta del comentario más antiguo al más reciente. Antes de responder, verificar el usuario, texto completo, estado y resaltado “Seleccionado para responder”. El panel derecho debe corresponder siempre a la misma cuenta y publicación.
4. Revisar el contexto del post. Solo se acepta un permalink HTTPS entregado por el proveedor; si falta, operar sin inventar un enlace o timestamp.
5. Guardar borrador no envía nada. Para responder, revisar el texto y aceptar la confirmación humana; la API aplica rol, scope, ID exacto, `expectedVersion` e idempotencia.
6. Tras éxito confirmado, actualizar el contador y avanzar al siguiente pendiente. Ante `409`, recargar la versión sin perder el texto; ante `423`, revisar cortacorrientes/permisos; ante rechazo conservar el borrador; ante `uncertain`, bloquear un segundo envío y escalar a conciliación de supervisor.
7. En mensajes con adjunto o historia, revisar la vista previa o el enlace antes de responder. Si el recurso expiró, usar el contexto textual disponible o abrir la conversación en la red social; no inferir el contenido ni automatizar el caso.

El polling visible solo ejecuta lecturas GET y no activa `/sync`, el protocolo SAC ni `/reply`. Si aparecen envíos al abrir, filtrar o seleccionar, detener la prueba y revisar requests/auditoría antes de continuar.

## Seguir escribiendo en un DM (modo chat)

- En Mensajes directos y DM WhatsApp el chat está siempre abierto: un DM respondido, automático o resuelto no se bloquea ni se muestra cerrado, y cada mensaje se envía a la misma conversación (botón o Ctrl + Enter). No hace falta esperar a que el cliente escriba de nuevo.
- La confirmación aparece solo la primera vez que se envía en cada conversación durante la sesión del navegador; los mensajes siguientes a esa persona salen directo. Cada envío queda auditado igual.
- Cuando no hay nada pendiente, el chat se abre en el último mensaje del cliente, no en la última respuesta de la cuenta. Si el cliente escribe de nuevo con el chat abierto, el chat pasa a su mensaje nuevo (salvo que haya texto sin enviar), y las respuestas del chatbot de la marca aparecen solas.
- Sigue cerrado: un comentario ya respondido (una respuesta pública por comentario) y cualquier caso con una entrega en curso o incierta. **Resolver** sigue disponible para cerrar con motivo un caso que no necesita respuesta (cuenta en los Reportes); un DM resuelto sigue abierto para escribir. **Reabrir caso** ya no existe en la web (pedido del usuario, noviembre 2026).

## WhatsApp (Baileys, no oficial)

Detalle completo, riesgos y tabla de síntomas: [WHATSAPP.md](WHATSAPP.md#operación).

1. Salud: el worker de WhatsApp es un proceso aparte (`npm run start:whatsapp`, servicio `whatsapp`, que arranca con el resto del stack). `GET http://127.0.0.1:8789/health` dentro del contenedor muestra el gateway, cuántos números sigue y cuántos están conectados, sin datos de clientes. En la web, **DM WhatsApp → Números de WhatsApp** (admin principal) avisa si el worker no responde.
2. Un número **desconectado** no pierde respuestas: quedan en cola (`pending`) y salen cuando vuelve. **Desvinculado desde el teléfono** o **Requiere atención** necesitan que un admin principal vuelva a vincularlo desde el teléfono de la marca. Si WhatsApp rechazó la conexión (posible bloqueo), no vincules en bucle: revisa el teléfono primero.
3. Las entregas de WhatsApp siguen el outbox de siempre: `pending` (en cola), `sending` (lease de 2 min), `sent`, `failed` o `uncertain`. Una entrega `uncertain` se verifica en el teléfono y se concilia; nunca se reenvía sola. Una incierta de WhatsApp no frena los envíos de Metricool de la misma cuenta.
4. WhatsApp se activa **por persona** en **Usuarios y roles → WhatsApp** (activado por defecto, `user_access.whatsapp_enabled`); un admin principal lo apaga a quien no deba usarlo. Cortar `SAC_FLOW_DISABLE_OUTBOUND_SENDS` **no** detiene WhatsApp: para detenerlo en una emergencia, apaga el servicio `whatsapp` (las respuestas quedan en cola sin salir) (`docker compose -f docker-compose.production.yml stop whatsapp`). No hay envío automático por WhatsApp. `WHATSAPP_REPEATED_TEXT` significa que el mismo texto exacto ya salió a varios chats en 30 minutos: hay que personalizarlo, no subir el límite para pasar una campaña.
5. **Historial antiguo:** solo al vincular con "Traer el historial del teléfono" o con **Cargar anteriores** en cada chat, y con el teléfono conectado. Llega como historial resuelto que no cuenta en Reportes, Clientes ni METRIQ; si no aparece, WhatsApp no lo entregó (no reintentar en bucle: hay una espera de 20 s por chat).
6. Debe correr **un solo** worker de WhatsApp por servidor. "Otra conexión de wiwo.sac tomó este número" indica dos procesos con la misma sesión.
7. **Desvincular** borra las credenciales del número. Perder el volumen `sac-flow-whatsapp-auth` solo obliga a volver a vincular: no se respalda a propósito, para no multiplicar copias de credenciales.

## Casos cerrados por la cuenta

- Cuando la cuenta manda un mensaje después del del cliente, wiwo.sac marca el caso **Respondido por el equipo** y bloquea la respuesta para no contestar dos veces. Los saludos automáticos de Meta (respuesta instantánea, mensaje de ausencia, bots) no cuentan: un texto que la cuenta mandó igual en 3 o más conversaciones dentro de los 60 s del mensaje del cliente se ignora y el caso sigue pendiente.
- Si aun así un DM quedó cerrado y el cliente necesita respuesta, se le escribe igual desde el chat (siempre abierto). La API mantiene la ruta de reabrir (`status: "pending"`, motivo `reopened`), pero la web ya no tiene el botón **Reabrir caso**.
- Este cambio no reabre solo los casos que ya estaban cerrados por un saludo automático antes del despliegue; esos se reabren a mano o con una corrección de datos aprobada.

## Clientes ocultos y carga manual de TikTok/LinkedIn

- **Clientes ocultos para una persona** (Usuarios y roles → persona → **Clientes que ve**) es solo del admin principal. Requiere la migración `0022_user_hidden_brands.sql` en PostgreSQL. Rige en la siguiente acción de esa persona. Si alguien dice que "no ve" un cliente que el resto sí ve, revisar primero esa sección.
- **Fotos de perfil** (Clientes y Mensajes directos): la foto de cada cuenta sale del catálogo de marcas de Metricool y la de quien escribe del dato `imageProfileUrl` de la conversación solo si es un enlace de CDN sin credenciales; ambas se guardan como las miniaturas (misma tabla `post_thumbnails`, unos 5–20 KB cada una). Sin foto se ven las iniciales: pasa con las cuentas cuyo enlace en el catálogo de Metricool ya murió y que no tienen página de Facebook conectada (con página, se usa su foto pública de respaldo), con la silueta genérica de Metricool y, hoy, con todas las personas de DMs (Instagram no trae foto y Facebook la trae con el token de la página, que nunca se guarda).
- **Miniaturas de publicaciones** (Comentarios y detalle del caso): la API guarda una copia de cada imagen la primera vez que se ve y la sirve aunque el enlace de Meta venza. En PostgreSQL requiere la migración `0023_post_thumbnails.sql` (tabla `post_thumbnails`, entra en el respaldo diario; unos 50–150 KB por publicación); con JSON se guardan en `data/post-thumbnails/`. Si una publicación muestra el ícono en vez de la imagen, su enlace ya había vencido antes de que alguien la abriera (o es un reel sin portada): se recupera sola cuando la publicación reciba un comentario nuevo con un enlace fresco.
- **Marca «En SAC»** (Clientes → columna **En SAC** → lápiz) es solo del admin principal y solo etiqueta: filtra Clientes y su tablero, no oculta ni deja de sincronizar. En PostgreSQL requiere la migración `0021_account_sac_usage.sql` (`npm run migrate`) antes de reiniciar la API. Al primer arranque con la migración, la API la precarga una sola vez desde la lista del equipo (por nombre de cuenta y red) y deja en el registro `sac_usage_seeded` lo que no calzó; si se desmarca todo, no se vuelve a precargar.
- **Mensajes recibidos** (Clientes → tablero): cuenta los entrantes sincronizados desde Metricool por día de Chile (America/Santiago), como Reportes, sin los registros de planilla. Si no coincide con Metricool, revisar primero la última sincronización (Ejecuciones) y el filtro **En SAC** / **Todas**.
- **Ocultar un cliente** (Clientes → **Ocultar**; vuelve desde el filtro **Ocultos** → **Mostrar**) es solo del admin principal (`SAC_FLOW_AUTH_ADMIN_EMAILS`). Oculto deja de sincronizar, sale de la bandeja, Inicio, Reportes y METRIQ, y no aparece en Clientes para el resto del equipo. No borra nada; al mostrarlo vuelve con su historial y la sincronización siguiente trae lo pendiente. Si alguien dice que "desapareció" una marca, revisar primero el filtro **Ocultos** con un admin principal.
- **Carga manual** (Reportes → **Cargar TikTok/LinkedIn**, permiso *Cargar registros manuales*): se sube el Excel BD SAC de la marca (.xlsx; desde Google Sheets: Archivo → Descargar → Microsoft Excel). Primero se revisa: la ventana dice cuántos casos nuevos hay por red, cuántos ya estaban cargados, cuántos ya llegaron por Metricool, cuántas filas son de otras redes y qué filas tienen problemas (con su número). Solo al confirmar se guardan.
- Los casos cargados se guardan como `source: "planilla"` con la marca manual de caso SAC. Cuentan en Reportes, en el Excel y en METRIQ, pero no en la bandeja ni en los contadores de Inicio. Volver a subir el mismo archivo no duplica.
- Si una carga salió mal (marca equivocada), no hay botón para deshacerla: los registros llevan en la auditoría el lote, la fila, el archivo y la persona (`ingested`, `metadata.lote`), y se pueden identificar en la base por `external_id LIKE 'planilla:%'` y `source = 'planilla'`. Borrar filas de producción requiere aprobación explícita y un respaldo previo.

## IA en modo sombra

- **Qué hace:** con `SAC_FLOW_AI_ENABLED=true`, `BYTEPLUS_API_KEY` y `SAC_FLOW_AI_BRAND_IDS`, el worker clasifica cada `SAC_FLOW_AI_INTERVAL_SECONDS` (300 por defecto) hasta `SAC_FLOW_AI_MAX_PER_RUN` mensajes entrantes recientes con DeepSeek en BytePlus ModelArk (región Asia Pacífico, Johor). Guarda solo `aiTriage`; no responde, no cambia Reportes ni el estado de los casos. La señal *sensible* manda casos a revisión humana.
- **Encender:** aplicar la migración `0020_ai_triage.sql` (`npm run migrate`), definir las variables en el `.env` del servidor y reiniciar API y worker. Autorizar solo marcas cuyo cliente aceptó el tratamiento de datos (ids separados por comas; `*` = todas).
- **Apagar (cortacorriente):** `SAC_FLOW_AI_ENABLED=false` y reiniciar el worker. Para dejar fuera una marca, quitarla de `SAC_FLOW_AI_BRAND_IDS`. Lo ya clasificado queda guardado y no se usa en Reportes.
- **Señales:** el worker escribe `event: "ai_shadow_triage"` con `candidates`, `classified`, `sensitive`, `failedBatches`, `firstError` y tokens (nunca textos); su `/health` incluye `aiTriage.lastRunAt` y `lastOutcome`. `GET /api/ai/status` dice si está lista y para qué marcas; `GET /api/ai/agreement?month=AAAA-MM` mide la concordancia con las marcas manuales.
- **Errores típicos:** `auth` (clave inválida o revocada: rotarla en la consola de BytePlus y en el `.env`), `rate_limited` (se reintenta en la próxima pasada), `invalid_output` (lote descartado; sus mensajes se reintentan en la siguiente pasada). Un lote fallido nunca bloquea la sincronización.
- **Recomendación de respuesta con IA:** con la IA encendida, el detalle de cada caso abierto de una marca autorizada pide una sugerencia basada en el QA aprobado (`POST /api/interactions/:id/ai/draft`, unos 2-3 s). Se guarda en memoria del servidor 30 minutos por mensaje y QA, y se consulta antes de leer el historial, así que reabrir el caso no vuelve a cobrar ni agrega lecturas; un reinicio de la API la descarta. Con la IA apagada, la web solo hace una consulta de disponibilidad que no toca el almacén. El registro `ai_reply_draft` muestra tokens y latencia por sugerencia. Si el proveedor falla, el recuadro dice el motivo y el agente puede reintentar o escribir a mano; si la IA está apagada, muestra la sugerencia por reglas.
- **Reclasificar un mes a mano:** `npm run build:api` y `node scripts/classify-interactions.mjs --mes AAAA-MM [--maximo 2000]`. Salta lo ya clasificado y lo marcado a mano.

## Pantalla en blanco o "Algo falló al mostrar esta pantalla"

- Si una vista falla al dibujarse, wiwo.sac muestra una pantalla de recuperación (Recargar / Reintentar) en vez de dejar la página en blanco, y el navegador informa el error: buscar `event: "client_error"` en los registros de la API (mensaje, pila, sección y ruta; sin datos de clientes).
- Si el error es por un archivo de la versión anterior (alguien tenía la página abierta durante un despliegue y abrió Flujo SAC o Automatización), la web recarga sola una vez; si se repite, muestra "Hay una versión nueva de wiwo.sac" con el botón Recargar.

## Plazo prometido por la IA (correo)

- **Qué es:** si el Asistente IA le promete al cliente un plazo concreto («en 30 minutos», «en 2 horas»…), el caso guarda ese plazo y, si vence sin respuesta, avisa en la campana y la Bandeja y por correo al responsable y a los supervisores.
- **Encender el correo:** `SAC_FLOW_SMTP_URL=smtps://usuario:clave@servidor:465` y `SAC_FLOW_MAIL_FROM="wiwo.sac <avisos@dominio>"` en el archivo de entorno del servidor (nunca en archivos versionados); `SAC_FLOW_PUBLIC_URL` si la dirección pública no es el origen de `GOOGLE_OAUTH_REDIRECT_URI`. Reiniciar la API.
- **Señales:** `promised_contact_overdue` (destinatarios y enviados) y `promised_contact_email_failed` (solo el tipo de error). Nunca registra textos ni direcciones.
- **No llega el correo al responsable:** se reconoce por su nombre o correo en Usuarios y roles; si dos personas tienen el mismo nombre, solo escriben los supervisores.
- **No hay aviso:** el mensaje decía «a la brevedad» u otro plazo no concreto; revisar el mensaje de traspaso en Asistente IA.

## Casos críticos (correo)

- **Qué es:** cada minuto, los críticos abiertos (la misma regla de la alerta roja y Bandeja SAC → Críticos) que llegaron en las últimas 24 h y aún no se avisaron generan un correo por persona con la lista: marca, red, tipo, palabra gatillo y hora. Nunca el texto ni el nombre del cliente.
- **A quién:** supervisores y admins (rol en Usuarios y roles o en `SAC_FLOW_AUTH_ADMIN_EMAILS`/`SAC_FLOW_AUTH_SUPERVISOR_EMAILS`), sin los clientes ocultos para esa persona y sin WhatsApp para quien lo tiene apagado. Los agentes no reciben correo; ven la alerta roja.
- **Una vez por mensaje:** se guarda `metricoolRef.criticalEmailedAt`. Al encender el SMTP no se escribe por críticos de más de 24 h. Si el SMTP falla para todos, reintenta al minuto siguiente.
- **Encender:** el mismo `SAC_FLOW_SMTP_URL`, `SAC_FLOW_MAIL_FROM` y `SAC_FLOW_PUBLIC_URL` del plazo prometido (puede ser el SMTP que usa Ops). Reiniciar la API.
- **Señales:** `critical_email_sent` (casos y correos) y `critical_email_failed` (solo el tipo de error).

## Asistente de wiwo.sac (orbe de ayuda)

- **Qué es:** el botón redondo con el degradado de marca abajo a la derecha (o Ctrl/Cmd+J) abre un asistente que responde cómo se usa wiwo.sac según el rol de cada persona. Solo orienta: no hace cambios ni ve casos; sus botones «Ir a…» solo abren secciones que la persona ya puede ver.
- **Streaming:** la respuesta llega por `POST /api/help/stream` (Server-Sent Events). Detrás de un proxy, el stream necesita que no se acumule la respuesta: la API ya manda `X-Accel-Buffering: no` y un `: ping` cada 15 s; si las respuestas aparecen de golpe al final, revisa el buffering del proxy. Detener o cerrar el panel corta la generación.
- **Valoraciones:** cada 👍/👎 deja el registro `help_feedback` (voto, fuente, sección y versión del prompt); sirve para ver qué preguntas responde mal la guía.
- **Con IA:** usa el mismo proveedor que la clasificación (`SAC_FLOW_AI_ENABLED`, `BYTEPLUS_API_KEY`). No envía datos de clientes, así que no depende de las marcas autorizadas. Cada consulta deja el registro `help_assistant` (tokens y latencia, nunca el texto).
- **Sin IA:** responde solo las cuatro preguntas sugeridas con respuestas escritas; para el resto dice que la IA está apagada.
- **Límite:** 30 preguntas por persona cada 10 minutos (se reinicia con la API).
- **Si responde algo desactualizado:** la fuente es `SAC_GUIDE` en `server/help-assistant.ts`; actualízala cuando cambien secciones, permisos o flujos.

## Spam y ruido en la bandeja

- **Qué se detecta:** el mismo comentario repetido 3 o más veces por una cuenta, el mismo comentario desde 3 o más cuentas en 72 horas, comentarios que solo etiquetan a otras personas, spam promocional y estafas que suplantan a Meta, y lo que la IA en sombra marcó como spam o estafa. Solo se señala: nada se cierra solo.
- **Dónde se ve:** en la Bandeja, el filtro **Spam** oculta por defecto lo detectado por reglas y avisa cuántas conversaciones quedaron ocultas; **Solo posible spam** las muestra con el motivo. En Comentarios, cada publicación dice cuántos comentarios parecen spam y esos van al final de la fila.
- **Descartar:** Supervisor o Admin pulsa **Descartar spam** (Bandeja, con el filtro *Solo posible spam*, o en la publicación abierta). La ventana dice cuántos casos y por qué; al confirmar, quedan cerrados como «Spam o contenido no válido» y no cuentan en el reporte. Los sensibles quedan para revisión humana. El comentario sigue publicado en Instagram/Facebook: wiwo.sac no borra ni oculta nada en la red. El registro `noise_discarded` dice cuántos y de qué tipo.
- **Si se descartó algo real:** abrir el caso (filtro *Estado → Resuelto*); si es un DM se puede seguir escribiendo desde el chat, y si debe contar en el reporte, marcarlo como caso desde el detalle.

## Respaldos de la base

En producción, el servicio `backup` de `docker-compose.production.yml` respalda la base PostgreSQL completa con `pg_dump` (script `scripts/postgres-backup.sh`). La base guarda todo el historial: mensajes, borradores, respuestas, asignaciones, casos marcados a mano, marcas, usuarios y roles.

- **Cuándo:** al arrancar el servicio, si ese día todavía no hay respaldo, y después todos los días a las `SAC_FLOW_BACKUP_HOUR_UTC` (por defecto 06:00 UTC, 03:00 en Chile). Si falla, reintenta dos veces cada diez minutos.
- **Dónde:** en el servidor, en `SAC_FLOW_BACKUP_DIR` (por defecto `/var/backups/sac-flow`), fuera del volumen de Docker. Así, un `docker compose down -v` o un volumen dañado no se llevan los respaldos.
- **Cuántos:** se guardan `SAC_FLOW_BACKUP_RETENTION_DAYS` días (por defecto 14). Los tres más recientes no se borran nunca, y un respaldo que falla no borra los anteriores.
- **Formato:** `sac-flow-AAAA-MM-DDTHHMMSSZ.dump`, formato custom de PostgreSQL y comprimido. Antes de guardarlo se comprueba que se pueda leer.
- **Salud:** `docker compose ... ps` muestra `backup` como `unhealthy` si no hay un respaldo de las últimas 26 horas.

Desde la carpeta del despliegue, primero se define un alias para no repetir el prefijo:

```bash
alias nodes='docker compose --env-file .env.production -f docker-compose.production.yml'
nodes ps backup                                          # healthy = hay respaldo reciente
nodes logs --tail 20 backup                              # último respaldo y errores
nodes exec backup sh /usr/local/bin/sac-flow-backup list # respaldos guardados
nodes exec backup sh /usr/local/bin/sac-flow-backup once # respaldo ahora (antes de un cambio riesgoso)
```

### Restaurar

Restaurar reemplaza **toda** la base por el contenido del respaldo. Lo ocurrido después de ese respaldo se pierde de wiwo.sac, aunque la próxima sincronización vuelve a traer de Metricool los mensajes que este todavía entregue.

1. Detener la API y el worker: `nodes stop api worker`.
2. Restaurar:
   ```bash
   nodes run --rm -e SAC_FLOW_CONFIRM_RESTORE=sac_flow backup restore sac-flow-AAAA-MM-DDTHHMMSSZ.dump
   ```
   El script se niega si falta la confirmación o si la base tiene conexiones abiertas. Antes de restaurar guarda un respaldo del estado actual. La carga ocurre en una sola transacción: si falla, la base queda como estaba.
3. Levantar de nuevo: `nodes up -d api worker`. `migrate` corre antes de la API y vuelve a aplicar las migraciones posteriores al respaldo.
4. Verificar `/api/ready` y que Reportes muestre los meses esperados.

Los datos cifrados de la base (referencias de Metricool y credenciales) solo se leen con las mismas `SAC_FLOW_POSTGRES_ENCRYPTION_KEY` y `SAC_FLOW_CREDENTIALS_ENCRYPTION_KEY`. Esas claves deben guardarse aparte, en el gestor de secretos, nunca junto a los respaldos.

### Copia fuera del servidor

Estos respaldos protegen contra borrados, migraciones fallidas y volúmenes dañados, pero viven en el mismo servidor. Para sobrevivir a la pérdida del servidor, copiar `/var/backups/sac-flow` a otro lugar (otro servidor o un almacenamiento de objetos), cifrado y con acceso restringido. Contienen mensajes y datos de clientes: nunca se suben a repositorios, tickets, chats ni carpetas compartidas abiertas.

## Checkpoint y rollback local

El punto previo a la bandeja account-first es `checkpoint/before-account-manual-inbox-20260817`, commit `e9ee6301049c59e53fdf96a20dd75bfbf49197d9`. Usarlo revierte código local, no el estado externo: una respuesta ya confirmada por Metricool/Meta no se retracta al volver el repositorio. Antes de un rollback, detener nuevas respuestas, registrar entregas `sent`/`uncertain` y conciliar las ambiguas.

## Cierre del incidente

- La cola `dead` vuelve a cero o cada excepción queda aceptada con dueño y fecha.
- `sac_flow_jobs_overdue_total` permanece en cero por al menos dos intervalos del worker.
- No quedan entregas `uncertain` sin decisión documentada.
- Readiness continúa `ready` y la cola automática está bajo 80%.
- Se conserva evidencia del motivo, acción, actor y resultado sin PII.

## Escalamiento

- SAC supervisor: priorización, impacto y validación funcional.
- Administrador de plataforma: reintento manual y configuración interna.
- SRE/Backend: worker detenido, lease, PostgreSQL, migraciones o crecimiento de cola.
- Seguridad/Integraciones: autorización, credenciales, filtración potencial o comportamiento inesperado del proveedor.
