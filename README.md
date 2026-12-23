# wiwo.sac

Plataforma de atención al cliente (SAC) multicuenta de WIWO. Reúne en un solo lugar los mensajes directos, comentarios y reseñas de las marcas que se gestionan en **Metricool** (Instagram, Facebook, X, TikTok Business, YouTube, LinkedIn y Google Business). Desde ahí el equipo responde, coordina quién atiende cada caso y saca las métricas del **reporte mensual**. Incluye además un módulo de automatización general (Automation Studio).

- **Producción:** https://sac.wiwo.me. Cada push a `main` se despliega solo (ver [Despliegue](#despliegue)).
- **Inicio de sesión:** Google, contra una lista de personas autorizadas. No hay usuario y contraseña en producción.
- **Datos:** PostgreSQL en producción y JSON local en desarrollo. Metricool solo se lee, salvo las respuestas que una persona confirma.
- **Aspecto:** el sistema visual del ecosistema WiWO (el Neo Design System de **WiwoMetriQ**, con el wordmark y los tokens de **WiWo for Creators** y la barra superior de **WiwoLab**): menú lateral desplegable con secciones que se contrae a un riel de íconos, logo azul en claro y crema en oscuro, tarjetas neutras y botones píldora. Modo oscuro por defecto y modo claro desde la barra superior. Mientras algo carga se ve el **orb de WIWO** con "Cargando…".
- **Sonido:** el soundbranding WiWO (`public/sonidos/`, `src/lib/sonidos-wiwo.ts`): la firma de marca al entrar, un sonido de éxito al terminar procesos lentos (sincronizar, exportar, importar, acciones en lote) y uno de error cuando falla algo que pidió la persona. Se silencia con el botón de parlante de la barra superior; la preferencia (`localStorage["wiwo-sonidos"]`) es la misma en todas las plataformas WiWO.

---

## Qué llega de cada red

Todo llega a través de **Metricool**. Para que una red aparezca, basta con conectarla en Metricool a la misma marca que está vinculada en wiwo.sac; wiwo.sac detecta sola las redes nuevas en la siguiente actualización.

| Red | Comentarios | Mensajes directos (DM) | Reseñas |
| --- | --- | --- | --- |
| Instagram | Sí | Sí | — |
| Facebook | Sí | Sí | — |
| TikTok | Sí (solo cuentas **Business**) | No | — |
| LinkedIn | Sí | No | — |
| YouTube | Sí | — | — |
| X | — | Sí | — |
| Google Business | — | — | Sí |

- Lo que llega se ve en la **Bandeja SAC**, en **Mensajes directos / Comentarios** (una pestaña por red), en **Reportes**, en el **Excel** y en **MetriQ**.
- Los **DMs de TikTok y LinkedIn** no los ofrece Metricool: se suben a mano con el Excel de la planilla (**Reportes → Cargar TikTok/LinkedIn**).
- **WhatsApp** no pasa por Metricool: el WhatsApp de cada cliente se conecta por **WiWO Talk** (Boost) y sus chats llegan a **DM WhatsApp**. Ver [docs/WIWO_TALK.md](docs/WIWO_TALK.md). La conexión directa por QR (Baileys, [docs/WHATSAPP.md](docs/WHATSAPP.md)) sigue en el servidor, pero ya no aparece en la web.
- **Menciones y etiquetas en fotos** (quién menciona a la marca en un comentario o la etiqueta en una publicación): **por ahora no**. Metricool no las entrega; solo se pueden obtener conectando wiwo.sac directamente con Meta, un proceso más largo que requiere la aprobación de Meta y la autorización de cada marca.

Explicación sin tecnicismos, para el equipo: [docs/GUIA_COMENTARIOS_Y_MENCIONES.md](docs/GUIA_COMENTARIOS_Y_MENCIONES.md).

---

## Qué hay en la web

| Sección | Para qué sirve | Quién la ve (permisos por defecto) |
| --- | --- | --- |
| **Inicio** | Lo que necesita atención primero: tarjetas de conteo en plazo y la cola priorizada a todo el ancho. El Agente ve *sus* casos primero y **Tomar siguiente**. La carga por persona está en la Bandeja (filtro **Asignación → Responsable**) y el estado de sincronizaciones y trabajos en **Ejecuciones**. | Todos |
| **Foto y perfil de la persona** | En Instagram, el nombre abre su perfil en otra pestaña y se ve su foto (viene de WiWO Talk, en las marcas con *Instagram · Respuesta privada* conectada y solo de quien escribió por DM). | Todos |
| **Bandeja SAC** | Una fila por persona y cuenta, ordenada por lo que vence antes. Quien solo mandó menciones en historias, reacciones, mensajes que después borró o archivos sin escribir nada no aparece (se ve en *Mensajes directos* → *Todos*). Tiene filtros que se recuerdan, buscador de cuentas, **Mis casos**, filtro por responsable para Supervisor y Admin, plazo *Por atender en plazo*, **Tomar siguiente**, atajos `J`/`K`/`R`/`E` (la tecla `?` o **Atajos de teclado** en el menú de perfil muestra la lista), archivado de casos vencidos y exportación a Excel. El filtro **Spam** oculta por defecto lo que las reglas detectan como spam o ruido (el mismo texto repetido por una cuenta, el mismo texto desde varias cuentas, comentarios que solo etiquetan, spam promocional o de estafas); lo que solo sugiere la IA queda visible con su aviso, y Supervisor y Admin pueden **Descartar spam** en lote tras confirmar (nunca toca Metricool ni casos sensibles). Al abrir una fila, **Responder** lleva al mensaje en su chat (como la cola del Inicio) y **Ver caso** abre el detalle; cada fila muestra a lo más dos etiquetas y el resto en «+N». El detalle se abre a la derecha con el resto de la pantalla difuminado; un clic fuera lo cierra (si hay una respuesta sin guardar, primero pregunta). | Todos |
| **Mensajes directos** / **Comentarios** | Trabajo por cuenta, como un chat: cola y conversación lado a lado, actualizadas en vivo. Junto al buscador, el botón **Filtros** abre un menú con estado (**Solo pendientes** por defecto, Todos, No leídos en WhatsApp), red y orden (más reciente, prioridad, más antiguo o plazo que vence antes), recordado por navegador. En Comentarios, los de una publicación se separan por persona, con quien tiene un crítico primero; al llegar desde un crítico se abre ese comentario exacto. Muestra **quién tiene a cargo** el chat o el post abierto ("A cargo: …", o "Tú"), y el campo de respuesta tiene un **botón de emojis** y un botón de **respuestas aprobadas** (el QA vigente de la marca para ese canal, con buscador, sin IA; se inserta con el nombre del cliente para revisarlo antes de enviar). Abajo quedan a la vista **Enviar** y **Resolver**; **Más** guarda Escalar, Guardar borrador, **Nota interna** (notas que solo ve el equipo), las etiquetas del reporte y el Nivel. En la cabecera del chat, estado, responsable y Asignarme van juntos. **Resumen IA**, en la cabecera del chat (y en el panel del caso), resume la conversación solo cuando se pide (qué quiere el cliente, qué se le respondió, datos útiles y qué falta), con el mismo proveedor y enmascarado que el resto de la IA y sin escribir en el caso; con la IA apagada o la marca sin autorizar dice que no está disponible. Atajos `J`/`K` (conversación siguiente o anterior) y `R` (ir a la respuesta). Los comentarios se agrupan por publicación, con una pestaña por red (Instagram, Facebook, TikTok, LinkedIn y YouTube); cada publicación dice cuántos comentarios parecen spam, esos van al final de la fila con su aviso, y Supervisor y Admin pueden descartarlos de una vez. | Todos |
| **DM WhatsApp** | Los chats de WhatsApp de los clientes conectados por **WiWO Talk** (Boost), por contacto; Mensajes directos no los muestra. Los mensajes llegan por el webhook de la subcuenta y cada 10 minutos. Se responde con texto, sin envío automático. Abrir un chat lo marca leído (contador y opción **No leídos** del botón **Filtros**). Los admins conectan clientes en **Configuración → WhatsApp · WiWO Talk** (Administrar): una subcuenta escribiendo el nombre de la conexión, su Location ID y su token (cada conexión crea su propia cuenta); con un token de la agencia de solo lectura, **Subcuentas de la agencia** lista todas con su Location ID para conectarlas sin buscarlo, guardado cifrado en la base (ver [docs/WIWO_TALK.md](docs/WIWO_TALK.md)). La conexión directa por QR (Baileys) ya no aparece en la web. | Todos |
| **Dashboard** | Pensado para una pantalla: rota cada 20 s, con un fundido, entre **SAC en vivo** (Smart Display: mensajes respondidos del período, mensajes del período —hoy, 24 h o 7 días— agrupados por tema y los **casos críticos** abiertos por cuenta, con un aviso que parpadea), **Mensajes recibidos** (el tablero de Clientes) y **Rendimiento por marca** (por cliente y sobre todo el historial: mensajes, pendientes, respondidas por el equipo y tiempo de respuesta). Pestañas, pausa, pantalla completa y En SAC/Todas para las tres. Reemplaza a Resumen SAC, que se quitó del menú. | Supervisor, Admin |
| **Asistente IA** | La **personalidad de cada marca** (nombre, tono, tú/usted, emojis, saludo, despedida, lo que puede contar y lo que nunca dice), que se puede **ajustar con IA** (lee cómo responde el equipo a esa marca y sus publicaciones, y propone tono, claridad, trato, emojis, saludo y despedida para revisar y guardar), sus **mensajes por defecto** (se pueden mejorar con IA), **«Leer el sitio con IA»** (lee las páginas públicas de la marca: tiendas físicas con dirección y horario, despacho, cambios, preguntas frecuentes, y deja el resumen para revisar) y si la IA **responde sola** los DMs de Instagram y Facebook. Responde hasta que el caso necesita a una persona (lo pide el cliente, es delicado, no sabe o ya respondió varias veces) y entonces lo pasa al equipo como «Escalado». Se prueba con un mensaje de ejemplo antes de encenderlo. Si el servidor no permite envíos automáticos, queda en **modo práctica** y solo deja escrito en cada chat lo que habría respondido. **Cuándo responde:** lo urgente (reclamos, pedidos que no llegan, reembolsos, temas delicados) casi al instante y lo demás tras 4 a 8 minutos (ajustable), con respaldo opcional para casos asignados sin respuesta. **Casos delicados:** pide al cliente nombre, correo, teléfono, RUT o número de pedido con un texto fijo y deja el caso para una persona. **Plazo prometido:** si la IA le dice al cliente un plazo concreto («te contactaremos en 30 minutos», «en 2 horas», «en 1 día hábil», «mañana»), el caso vuelve al equipo con ese plazo; la Bandeja y los chats muestran cuánto queda y, si vence sin respuesta, la campana avisa al responsable y a supervisores y admins, y llega un correo al responsable y a los supervisores (si hay SMTP: `SAC_FLOW_SMTP_URL`, `SAC_FLOW_MAIL_FROM`). **Horario de atención:** días y horas por marca (hora de Chile, sin feriados); lo que llega fuera de horario se marca «Fuera de horario» y, con la IA encendida, recibe una vez por conversación y por cierre un aviso fijo de la marca (el caso sigue pendiente para el equipo y no cuenta como respondido), o la IA responde como siempre si la marca lo elige. El Dashboard muestra el tiempo de respuesta real y el contado solo en horario. La respuesta privada a comentarios usa esta personalidad y vive en su propia sección (abajo). | Supervisor, Admin |
| **Comentarios a DM** (Operación SAC) | Reemplaza a Vistasocial: la IA responde **por mensaje privado** a quien comenta, mediante el workflow de WiWO Talk de la marca (ver `docs/WIWO_TALK.md`). Por marca (selector arriba): un interruptor principal, un aviso con «Ir a Configuración» solo si falta o falló la conexión, **«Solo las elegidas»** o **«Todas»** (con palabras clave generales opcionales) con una galería de miniaturas con filtro por red y buscador, la **oferta de cada publicación elegida** en acordeón (enlaces, palabras clave, vigencia, pausa y «Sugerir con IA») y una **vista de ejemplo en un teléfono** (publicación, comentario y DM en una sola pantalla). Se responde de 360 px a 1920 px. La conexión de cada marca se administra solo en **Configuración → Integraciones → Instagram · Respuesta privada**. | Supervisor, Admin (conectar WiWO Talk: Admin) |
| **Reportes** | Cifras del **informe SAC** por marca, del mes o de un rango **desde–hasta** de hasta un año (*Período → Elegir fechas…*): casos, respondidos, cobertura, variación contra el período anterior, motivos, tono y canales. Muestra avisos de datos antes de presentar y descarga el Excel del mismo período. La pestaña **Menciones** muestra quién mencionó a cada marca en historias, con la marca manual de influencer y su Excel. **Cargar TikTok/LinkedIn** sube el Excel BD SAC con lo que Metricool no trae de esas redes, como sus DMs (permiso *Cargar registros manuales*). | Supervisor, Admin |
| **Clientes** (antes Cuentas) | Tablero de **mensajes recibidos** (por defecto el mes en curso; también por día o por un período de hasta un año) con el desglose por cliente y por red, filtros **En SAC / Todas** y **Cuenta de Metricool**, y debajo el estado de marcas y cuentas con su centro documental. Cuenta los mensajes entrantes sincronizados desde Metricool, por día de Chile como Reportes, sin los registros cargados a mano (`source: "planilla"`); incluye spam (los casos SAC están en Reportes). **En SAC** marca qué redes de cada cuenta atiende hoy el equipo: solo etiqueta y filtra, no oculta ni deja de sincronizar; la edita un **admin** o un **supervisor** (lápiz, o **Pasar a En SAC** en una cuenta sin marcar, y la casilla **Agregar a «En SAC»** al importar marcas de Metricool o conectar WiWO Talk) y se precargó una vez desde la lista del equipo (por nombre y red). Los **agentes** solo ven las cuentas En SAC (si no hay ninguna marcada, ven todas). Solo Admin puede crear, editar o conectar marcas con Metricool. Solo un **admin** puede **ocultar** un cliente (deja de sincronizar y desaparece de la bandeja, Reportes y MetriQ, sin borrar nada) y volver a mostrarlo desde el filtro **Ocultos**. | Supervisor (lectura), Admin |
| **Ejecuciones** (grupo Sistema) | Trabajos de sincronización y envío, y su historial. | Admin |
| **Usuarios** | Personas, roles y permisos. Un admin puede además ocultarle clientes a una persona (**Clientes que ve**): deja de verlos en toda la web, sin borrar nada; la sincronización sigue y sus datos cuentan igual en los reportes. Un supervisor abre aquí solo **Clientes por persona**, para hacer lo mismo con agentes y lectores (y solo con los clientes que él ve). | Admin (Clientes por persona: Supervisor) |
| **Estilo Navidad** (WiwoLab + WiWO Ops) | Del 29/11 al 25/12 (hora de Santiago) aparece el aviso **Feliz Navidad**: cada persona activa el estilo navideño o sigue con el predeterminado; se recuerda en su navegador y se cambia con el **árbol** de la barra superior. Activo, la escena de WiWO Ops (cielo según la hora, nieve, guirnalda, pueblito, pino con regalos, muñeco de nieve, pingüino, zorrito y campanillas que respetan «Silenciar sonidos») queda detrás de la interfaz, con la paleta verde pino, rojo y dorado. | Todos |
| **Notas de voz** | Las notas de voz de WhatsApp, Instagram y Facebook se transcriben con **Whisper en el propio servidor** (el audio no sale del VPS): el texto aparece bajo el audio en los chats y en las listas como «Nota de voz: …», y las alertas de críticos, los temas y la IA (DeepSeek) lo leen. Ver [docs/TRANSCRIPCION_VOZ.md](docs/TRANSCRIPCION_VOZ.md). | Todos |
| **wiwo.me · Live** | Una vez al día, wiwo.sac le envía a wiwo.me cuántos mensajes se respondieron (mueve las metas de empresa vinculadas a wiwo.sac) y cuántos respondió cada persona. Solo conteos y correos del equipo. Se conecta en Configuración → Integraciones → «wiwo.me · Live», pegando la llave creada en wiwo.me. Ver [docs/WIWO_ME_LIVE.md](docs/WIWO_ME_LIVE.md). | Admin |
| **Correo de alertas** | Con SMTP configurado (`SAC_FLOW_SMTP_URL`, puede ser el de Ops): supervisores y admins reciben un correo cuando entra un **caso crítico** nuevo (marca, red, palabra gatillo y hora, sin texto del cliente), y el responsable y los supervisores cuando vence un **plazo prometido** por la IA. Ver [docs/OPERATIONS_RUNBOOK.md](docs/OPERATIONS_RUNBOOK.md). | Supervisor, Admin |
| **Notificaciones** (campana de la barra superior) | Lo nuevo de clientes en el mismo alcance del Inicio: mensajes, comentarios y reseñas, y WhatsApp para quien lo tiene activado, con un contador verde de no leídas. Un clic abre el caso; **Marcar todo como leído** lo guarda para esa persona en la base (vale en cualquier computador). No muestra lo resuelto, lo que respondió el equipo ni el spam detectado por reglas. | Todos |
| **Asistente** (orbe flotante abajo a la derecha) | Responde cómo se usa wiwo.sac y qué permite el rol de cada persona, con preguntas sugeridas y la sección abierta como contexto. No ejecuta acciones ni ve casos, salvo una: con un chat abierto en Mensajes directos, Comentarios o DM WhatsApp **escribe la respuesta que le pidas** («respóndele que el envío llega el jueves», «hazla más formal», o con el botón «Escribir en el chat con …»). Usa la recomendación con IA del caso con tu indicación, la deja en el campo de respuesta con «Deshacer» y **nunca la envía**. Con la IA apagada responde las preguntas sugeridas con la guía. | Todos |
| **Configuración** | Estado de la conexión con Metricool y la exportación Excel, **WhatsApp · WiWO Talk** (solo admins: cuántos clientes hay conectados y **Administrar** para conectar subcuentas), estado del servidor y la base de datos, **Sincronización y respuestas** (frecuencia de sincronización; lo del envío automático va plegado mientras está apagado), los límites de cada red y **Sincronizar ahora**. | Supervisor, Admin |

### Cifras que se repiten en varias secciones

Las mismas cifras salen de una sola regla, para que coincidan donde aparezcan (`server/figures.ts`, `src/lib/work-counts.ts`, pruebas en `tests/server/figures-consistency.test.ts`):

| Cifra | Dónde aparece | Regla |
| --- | --- | --- |
| **Mensajes recibidos** | Dashboard (SAC en vivo y Mensajes recibidos), tablero y columna «30 días» de Clientes, Rendimiento por marca | Mensajes entrantes de clientes (DMs, comentarios y reseñas), con spam incluido; nunca lo que envió la cuenta, lo cargado a mano desde el Excel ni el historial importado de WhatsApp. Con **En SAC**, solo las redes marcadas. **Reportes** suma además lo cargado a mano (TikTok/LinkedIn) y lo dice en su guía. |
| **Período** | — | SAC en vivo: *Hoy* desde la medianoche de Chile, 24 h o 7 días. Mensajes recibidos, Reportes, su Excel y las rutas de METRIQ: días de Chile (America/Santiago). Clientes «30 días»: últimos 30 días corridos. |
| **Respondidos** | Dashboard, Rendimiento por marca | Recibidos que ya tienen respuesta; el porcentaje es sobre los recibidos. Reportes cuenta solo los **casos SAC** respondidos (sin ruido). |
| **Por responder (en plazo)** | Inicio, contador de Bandeja SAC en el menú, pestaña *Por responder*, números verdes del selector de cuentas, «N por responder» de Clientes, pie de la campana | Una por persona y cuenta, sin responder o en revisión humana, dentro del plazo de Meta (7 días DMs, 24 h comentarios; en las demás redes y WhatsApp, un plazo de gestión de 7 días), sin el spam detectado por reglas ni las menciones en historias, reacciones y DMs sin contenido (no son trabajo, `server/low-value.ts`). *Vencidos*, *Sin asignar* y *Mis casos* salen de la misma regla. |
| **Sin responder (todo el historial)** | Columna de Rendimiento por marca (Dashboard) | Mensajes (no personas) sin responder ni resolver de cualquier fecha, también fuera de plazo y en revisión humana: por eso es mayor que *Por responder*. Tampoco cuenta menciones en historias, reacciones ni DMs sin contenido. |
| **Críticos** | Alerta roja de la barra, SAC en vivo, pestaña *Críticos*, etiquetas `Crítico` | Mensaje del cliente sin responder con una palabra de `server/critical-triggers.ts`, sin límite de antigüedad. La alerta cuenta todas las cuentas que la persona ve; SAC en vivo y la Bandeja siguen el filtro *En SAC / Todas*. |

**Menciones en historias, reacciones y DMs sin contenido** (Instagram y Facebook) llegan, se ven en *Todos* al final de las listas y cuentan como **mensajes recibidos** y en Reportes → Menciones, pero **no son trabajo**: no están *por responder*, no suben ningún contador ni la campana, no aparecen en *Pendientes* de Mensajes directos y el Asistente IA no los contesta. No se borran ni cambian de estado y se pueden responder igual. Las respuestas a historias sí son trabajo.

Quien tiene WhatsApp apagado tampoco ve sus chats en los conteos del Inicio, el menú, la Bandeja ni la campana.

El menú y los botones se muestran según los **permisos** de cada persona, no según el nombre de su rol. Si un Admin le da a alguien un permiso extra, la sección correspondiente le aparece. El servidor vuelve a validar cada acción.

## Roles y permisos

| Rol | Qué puede hacer |
| --- | --- |
| **Lector** | Ver bandejas y conversaciones de sus marcas. |
| **Agente** | Lo anterior, más responder, tomar y soltar casos, notas internas, cambiar estados y actualizar desde Metricool. |
| **Supervisor** | Lo anterior, más asignar casos a otros, archivar vencidos, exportar, ver métricas y reportes, conciliar envíos y ajustar el flujo SAC. |
| **Admin asignado** | Rol Admin dado desde la app. Administra usuarios, credenciales y envío automático, pero **no** puede dar el rol Admin, cambiar a otro admin, editar roles ni otorgar permisos sensibles. |
| **Admin principal** | Correos en `SAC_FLOW_AUTH_ADMIN_EMAILS`. Puede todo, incluido ocultar y mostrar clientes (para todos o solo para una persona) y marcar qué cuentas se usan **En SAC**, y no se puede cambiar desde la app. |

- Lector, Agente y Supervisor son **editables**, y se pueden crear roles propios a partir de ellos. A una persona en particular se le pueden sumar o quitar permisos.
- **Permisos sensibles** (los otorga un admin; todo admin, principal o asignado desde la app, tiene las funciones completas): *Gestionar clientes*, *Ver ejecuciones*, *Archivar vencidos en lote* y *Exportar a Excel*.
- Nadie puede cambiar su propio rol.

Detalle completo: [docs/PUESTA_EN_MARCHA_REAL.md](docs/PUESTA_EN_MARCHA_REAL.md).

## Cómo fluye un caso

1. **Lectura:** un worker lee Metricool cada cierto intervalo, solo lectura (`SAC_FLOW_INBOX_SYNC_ENABLED`). La web es **en vivo**: la API avisa cada cambio (respuestas, asignaciones, estados, sincronización) y cada navegador baja solo lo que cambió, así contadores como "Por atender en plazo" se actualizan en un segundo sin recargar. En **Mensajes directos y Comentarios**, la cuenta abierta se lee además en Metricool cada 15 segundos, así los mensajes del cliente y del chatbot aparecen solos en el chat, sin pulsar **Actualizar cuenta**. Con **Mis cuentas (N)** elegida en el selector, la lista une los chats (y en Comentarios, las publicaciones) de todas las cuentas marcadas, cada fila con su marca; para no pasar el límite del servidor (una lectura cada 10 s por cuenta), cada vuelta de 15 s lee una sola cuenta: alterna la del chat abierto con las demás, por turno. También ofrece **Actualizar ahora**.
2. **Clasificación:** el protocolo `sac-v1` clasifica intención y riesgo y propone una respuesta basada en las preguntas y respuestas aprobadas de la marca. Los casos sensibles o negativos van siempre a revisión humana.
3. **Atención:** una persona toma el caso, revisa la recomendación, redacta y **confirma** el envío. Cada envío queda auditado y se protege contra duplicados.
4. **Plazos de Meta:** 7 días para DMs y 24 horas para comentarios, contados desde el último mensaje del cliente. Fuera de plazo se puede intentar responder igual (Meta decide). Esos casos se ocultan por defecto y un Supervisor puede archivarlos como histórico sin tocar Metricool.
5. **Resolver:** cierra de una vez toda la conversación con el mismo motivo, no un mensaje a la vez: en mensajes directos (Instagram, Facebook, WhatsApp) y reseñas, todo lo abierto de esa persona; en comentarios, lo abierto de esa persona en esa publicación (las demás personas que comentaron siguen con su propio caso). Cada mensaje queda auditado. Si la persona vuelve a escribir, entra como un caso nuevo; pero un «gracias», «ok» o «👍» que llega en las 12 horas siguientes al cierre queda resuelto solo como **Agradecimiento tras resolver** (auditado y reabrible). Una pregunta, un reclamo, un caso sensible o uno con palabras de alerta siempre abre un caso. Nunca escribe en Metricool.

El **envío automático** está apagado por defecto y nunca responde casos vencidos ni sensibles.

## Reporte mensual

La sección **Reportes** calcula, por marca, las mismas cifras del informe SAC para un mes (por defecto, el mes pasado) o para un rango de fechas **desde–hasta** de hasta un año (*Período → Elegir fechas…*), siempre en días de Chile:
- Casos SAC frente a mensajes recibidos (volumen gestionado o bruto).
- Respondidos y cobertura.
- Variación contra el período anterior (el mes anterior, o con un rango los mismos días inmediatamente antes), que se marca como *no comparable* si ese período está incompleto.
- Motivos, tono y canales.

**TikTok y LinkedIn:** Metricool trae sus comentarios (TikTok solo de cuentas Business), que entran a la bandeja y a Comentarios como los de las demás redes, pero no sus DMs ni lo que el equipo lleva en la planilla. Para eso, con **Cargar TikTok/LinkedIn** se sube el Excel BD SAC de la marca (un caso por fila, como la planilla de siempre). Primero se revisa qué entra y qué se omite, y recién al confirmar se guarda. Esos casos cuentan en el reporte y llegan a MetriQ, pero no aparecen en la bandeja porque ya se atendieron fuera de wiwo.sac. Subir el mismo archivo otra vez no duplica nada.

Antes de presentar, la sección avisa de datos dudosos: mensajes sin clasificar, cuentas duplicadas (dos marcas apuntando al mismo usuario) o una sincronización detenida. El Excel del mes o del rango, de todas las marcas o de una, usa exactamente los mismos días (hora de Chile) que las cifras e incluye **todas las redes** (la columna *Canal* indica cuál: Instagram, Facebook, TikTok, LinkedIn, YouTube…). Lo cargado a mano desde la planilla aparece con *Fuente* "planilla".

**Caso o ruido:** sin IA, las reglas separan el ruido social (reacciones, menciones, emojis sueltos, textos muy cortos). El equipo corrige a mano desde el detalle de cada caso o en lote desde la Bandeja, y lo marcado a mano manda. La sección muestra cuánto del mes se decidió a mano, con IA o por reglas.

**Menciones (pestaña de Reportes):** quién mencionó a cada marca en una **historia** en el mes, cuántas veces, cuándo fue la primera y la última, y cuántas lleva en total. Metricool solo entrega las menciones en historias de Instagram y Facebook: no trae los seguidores de quien menciona ni las publicaciones donde etiquetan a la marca. Por eso quien ve Reportes (permiso *Ver métricas*) puede marcar a una persona como **influencer** y anotar a mano sus seguidores y una nota; la marca vale para esa persona en todas las marcas y la columna dice «Sin dato» cuando no hay seguidores. **Excel de menciones** (permiso *Exportar a Excel*) descarga personas, cada mención y el resumen por marca. Usa el mismo mes y las mismas cuentas elegidas, por día de Chile. Rutas en `docs/API_CONTRACT.md` (*Menciones e influencers*).

**Etiquetas:** el equipo puede escribir etiquetas libres en cada caso («cambio de talla», «pedido atrasado», «influencer») desde el panel del caso o la barra del compositor de Mensajes directos, Comentarios y DM WhatsApp; al escribir se sugieren las que la marca ya usa. Las pone quien puede clasificar casos (agentes incluidos) y no cambian el estado del caso. Reportes muestra cuántos mensajes y casos del mes lleva cada etiqueta, y el filtro **Etiqueta** recalcula todas las cifras solo con esos mensajes. El Excel trae la columna *Etiquetas* y la hoja *Etiquetas* con el conteo por marca.

**IA (opcional, apagada por defecto):** la clasificación con IA queda en modo sombra y todavía no cambia estas cifras; ver [Inteligencia artificial](#inteligencia-artificial).

Notas para que los números sean confiables:
- La cobertura cuenta solo casos **respondidos**: archivar casos vencidos no la infla.
- Al vincular marcas, una marca de Metricool cuyo Instagram ya está vinculado se omite, para no contar mensajes dos veces.
- Las marcas desactivadas no entran en métricas ni reportes.

## Inteligencia artificial

wiwo.sac usa IA con DeepSeek V4.1 Flash a través de BytePlus ModelArk; Claude es una alternativa que se elige por configuración (`SAC_FLOW_AI_PROVIDER=anthropic`). Está **apagada por defecto**: se enciende en el servidor con `SAC_FLOW_AI_ENABLED=true` y `BYTEPLUS_API_KEY`. La clasificación y las recomendaciones además solo funcionan para las marcas autorizadas en `SAC_FLOW_AI_BRAND_IDS`. Detalle de costos y usos en [docs/IA_GASTO_Y_USOS.md](docs/IA_GASTO_Y_USOS.md); plan y decisiones en [docs/PROPUESTA_IA.md](docs/PROPUESTA_IA.md).

### Qué hace hoy

1. **Clasifica cada mensaje que llega, en modo sombra.** Dice si es caso o ruido, la categoría, el tono, si hay que derivarlo, si es sensible y qué tipo de ruido es. Lo hace el worker cada 5 minutos y el resultado queda aparte (`aiTriage`), sin cambiar Reportes ni la Bandeja. La concordancia con lo que marca el equipo se consulta en `GET /api/ai/agreement?month=AAAA-MM`.
2. **Manda a revisión humana los casos delicados** (legal, salud, fraude, reclamos graves). Solo puede sumar revisión, nunca quitarla.
3. **Recomienda respuestas** en la Bandeja y en Mensajes directos y Comentarios, basadas en el QA aprobado de la marca. Cita sus fuentes y advierte las cifras o enlaces que no están en el QA. Pasa al campo de respuesta solo con *Usar recomendación* y nunca se envía sola. En los chats, el lápiz de la franja (**Pedir un cambio**) le pide a la IA que la ajuste («más formal», «más corta», «menciona el despacho»), partiendo de lo que ya escribiste si hay algo. Sin IA, el recuadro muestra la sugerencia por reglas, rotulada como tal.
4. **Detecta spam** (promocional, estafas, cadenas de concurso), sumado a las reglas que funcionan sin IA: comentario repetido, mismo texto desde varias cuentas, solo etiquetas. Lo que solo sugiere la IA se muestra con su aviso, pero no se oculta.
5. **Responde dudas de uso** con el **Asistente de wiwo.sac**, el orbe flotante abajo a la derecha, según el rol de cada persona. No hace cambios ni ve casos; con un chat abierto puede escribir en el campo de respuesta lo que le pidas, sin enviarlo.

### Qué podría hacer después

Ordenado de lo más listo a lo que requiere más trabajo:

- **Contar en Reportes**, cuando la concordancia con las marcas manuales lo justifique. Falta mostrar esa concordancia en pantalla (hoy solo está en la API) y decidir el umbral.
- **Redactar la lectura del mes** en Reportes: un borrador del análisis y dos próximos pasos por marca. El código ya existe (`server/sac-editorial.ts`); falta conectarlo a la pantalla.
- **Resumir conversaciones largas**, útil para traspasos entre turnos.
- **Detectar vacíos del QA:** preguntas frecuentes sin respuesta aprobada, para proponérselas a la marca.
- **Traducir** los mensajes que llegan en otro idioma.

### Limitaciones

**De funcionamiento**

- **Nunca envía ni decide por su cuenta.** Toda respuesta la envía una persona, y el envío automático es un interruptor aparte que sigue apagado.
- **La clasificación todavía no cuenta en el reporte.** Hasta medir su concordancia, el reporte sigue usando las reglas y lo marcado a mano.
- **Solo lee texto.** No ve imágenes, audios, stickers ni historias.
- **Ve un recorte de cada caso.** Clasifica hasta 600 caracteres por mensaje y mira los últimos 7 días, hasta 100 mensajes cada 5 minutos. Las recomendaciones usan los últimos 10 mensajes del hilo.

**De calidad**

- **La recomendación es tan buena como el QA de la marca.** No conoce stock, precios ni el estado de un pedido. Sin un QA que cubra la consulta, responde que el equipo lo revisará o pide el dato que falta, en vez de inventar.
- **Se puede equivocar.** DeepSeek Flash es rápido y barato, no el modelo más capaz. Por eso nada se aplica solo. Cambiar de modelo, o pasar a Claude, es solo configuración.
- **Las reglas de spam pueden marcar algo legítimo**, como un concurso real. Por eso descartar es manual y se confirma; si era un DM real, se le puede seguir escribiendo desde el chat.
- **El asistente solo sabe lo que dice su guía de uso** (`SAC_GUIDE` en `server/help-assistant.ts`). No ve datos ni el estado real de las cuentas, y hay que actualizar la guía cuando cambie una función. Sin IA responde solo sus cuatro preguntas sugeridas.

**De privacidad y costo**

- **Los textos de clientes salen a BytePlus**, que puede procesarlos en Malasia, Indonesia o la UE. Antes de autorizar cada marca hace falta su visto bueno al tratamiento de datos fuera de Chile.
- **El enmascarado no anonimiza del todo.** Quita correos, teléfonos, RUT, tarjetas, usuarios y enlaces, pero un texto libre todavía puede identificar a alguien. El asistente de ayuda no envía datos de clientes.
- **El costo es bajo pero no tiene tope automático.** Son unos USD 3 al mes con unos 5.000 mensajes y 5.000 recomendaciones. La tarifa de BytePlus hay que confirmarla en su consola, y mientras no haya tope automático de gasto conviene una alerta de facturación en BytePlus.

**Detalles técnicos**

- **Se pierde al reiniciar la API:** la caché de recomendaciones y el contador del límite del asistente (30 preguntas por persona cada 10 minutos).
- **Se pierde al recargar la página:** la conversación con el asistente.
- **Está ajustada para español de Chile.** En otros idiomas clasifica con menos confianza.

## Desarrollo local

Requisitos: Node.js 22 y npm. Docker es opcional.

```bash
cp .env.example .env        # en PowerShell: Copy-Item .env.example .env
npm ci
npm run dev:all
```

Abre http://localhost:5173. Vite reenvía `/api` a Fastify en el puerto 8787.

- **Modo demo** (`METRICOOL_MODE=demo`, por defecto): 20 marcas ficticias, sin credenciales.
- **Probar con roles** sin Google: `SAC_FLOW_AUTH_MODE=dev` usa los usuarios ficticios de `dev-users.example.json`, uno por rol. El servidor se niega a arrancar así en producción. Ver [docs/LOCAL_DEVELOPMENT.md](docs/LOCAL_DEVELOPMENT.md).
- Comprobación rápida: `curl --fail http://localhost:8787/api/health` y `.../api/ready`.

## Despliegue

- **Producción** (`docker-compose.production.yml`): PostgreSQL, migraciones (`migrate`), API, worker y respaldo diario de la base (`backup`). El worker de WhatsApp (`whatsapp`) arranca con el resto; su clave con la API se deriva de `SAC_FLOW_API_KEY` si no se define `SAC_FLOW_WHATSAPP_WORKER_KEY`. La API sirve la web compilada en el puerto 8787 y responde 404 real para `/api/*` desconocidas.
- **Respaldos:** `pg_dump` diario en `/var/backups/sac-flow` (fuera del volumen de Docker), con 14 días de retención y restauración en una sola transacción. Ver [docs/OPERATIONS_RUNBOOK.md](docs/OPERATIONS_RUNBOOK.md#respaldos-de-la-base).
- **Deploy:** el workflow [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) se ejecuta en cada push a `main` y despliega por SSH. Los cambios en los archivos de Docker Compose requieren aprobación manual en el servidor antes de aplicarse.
- **Variables:** se documentan en [`.env.example`](.env.example). Las principales:
  - `SAC_FLOW_AUTH_MODE=google` con `GOOGLE_OAUTH_CLIENT_ID`/`SECRET`.
  - `SAC_FLOW_AUTH_ADMIN_EMAILS` (admins: su rol no se cambia desde la app; un admin asignado en la app tiene las mismas funciones), `SAC_FLOW_AUTH_SUPERVISOR_EMAILS`, `SAC_FLOW_AUTH_ALLOWED_EMAILS` / `_DOMAINS`.
  - `SAC_FLOW_REPOSITORY=postgres`.
  - Los cortacorrientes `SAC_FLOW_DISABLE_OUTBOUND_SENDS` y `SAC_FLOW_DISABLE_METRICOOL_MUTATIONS`.
- **Docker local** (un solo contenedor con JSON): `docker compose up --build -d` y abrir http://localhost:8787.

Puesta en marcha real paso a paso: [docs/PUESTA_EN_MARCHA_REAL.md](docs/PUESTA_EN_MARCHA_REAL.md). Operación e incidentes: [docs/OPERATIONS_RUNBOOK.md](docs/OPERATIONS_RUNBOOK.md).

## Límites de Metricool y Meta

- La API de Metricool requiere plan **Advanced o Custom**.
- Instagram solo expone la bandeja principal: no aparecen solicitudes ni carpetas filtradas.
- Los comentarios de anuncios no se pueden responder desde el Inbox.
- TikTok: solo llegan comentarios de cuentas **Business**. TikTok y LinkedIn no traen DMs.
- Menciones y etiquetas en fotos de Instagram no llegan por Metricool (requieren una conexión directa con Meta).
- Plazos informados por Metricool: 24 h para comentarios y 7 días para DMs. Fuera de plazo se puede intentar, pero Metricool o Meta pueden rechazar la respuesta.
- El proveedor de Instagram debe coincidir con cómo se conectó la cuenta en Metricool (`INSTAGRAMBUSINESS` o `INSTAGRAM`).

Configuración: [docs/METRICOOL_SETUP.md](docs/METRICOOL_SETUP.md).

## Seguridad

- El token de Metricool, el secreto de Google y la clave del proveedor de IA (`BYTEPLUS_API_KEY`) viven solo en el `.env` del servidor o en el gestor de secretos. Nunca en el navegador, respuestas HTTP, Excel, logs, capturas ni commits.
- Las credenciales del módulo de automatización se guardan cifradas (AES-256-GCM) y nunca vuelven al navegador.
- La web aplica CSP estricta (sin estilos ni scripts en línea) y cookies de sesión `HttpOnly`.
- No se versionan datos reales: correos, teléfonos, DMs, comentarios ni IDs de Metricool. La demo usa solo datos ficticios.
- Las sesiones de WhatsApp (credenciales de cada número, con acceso a todos sus chats) viven solo en la carpeta del worker (`SAC_FLOW_WHATSAPP_AUTH_DIR`, `data/whatsapp-auth/` ignorada por git, o el volumen `sac-flow-whatsapp-auth`), cifradas con una clave derivada de `SAC_FLOW_CREDENTIALS_ENCRYPTION_KEY`; una sesión antigua en texto plano se cifra sola al primer uso. El QR y el código de vinculación solo existen en memoria y solo los ve un admin.
- Los tokens de WiWO Talk (HighLevel) no van en variables de entorno: cada conexión guarda el suyo cifrado en la base (`wiwo_talk_connections`) y nunca vuelve al navegador. Ver [docs/WIWO_TALK.md](docs/WIWO_TALK.md).

Más detalle: [docs/SECURITY.md](docs/SECURITY.md).

## Comandos

| Comando | Qué hace |
| --- | --- |
| `npm run dev:all` | Web (Vite, 5173) + API (Fastify, 8787) |
| `npm run check` | Typecheck de web y API |
| `npm run build:all` | Compila la web y la API (`dist/`, `dist-api/`) |
| `npm test` | Pruebas de API, contrato Sites y migraciones |
| `npm run test:e2e` | Pruebas Playwright de escritorio y móvil |
| `npm run verify` | `check` + `build:all` + `test` + auditoría de dependencias |
| `npm run migrate` | Aplica migraciones de PostgreSQL |
| `npm run start:worker` | Worker de sincronización y envíos (requiere PostgreSQL) |
| `npm run dev:whatsapp` / `npm run start:whatsapp` | Worker de WhatsApp (Baileys): sesiones, mensajes y envíos con ritmo humano. Usa `SAC_FLOW_WHATSAPP_WORKER_KEY` o, sin ella, una clave derivada de `SAC_FLOW_API_KEY`; quién usa WhatsApp se activa por persona en Usuarios y roles |
| `npm start` | API compilada (requiere `build:all`) |

La lista completa está en `scripts` de [`package.json`](package.json). En `scripts/` hay además herramientas de línea de comandos para importaciones, clasificación y planillas.

Antes de entregar un cambio: `npm run check`, `npm run build:all`, `npm test` y, si aplica, la prueba de salud con Docker.

## Documentación

| Documento | Contenido |
| --- | --- |
| [GUIA_COMENTARIOS_Y_MENCIONES.md](docs/GUIA_COMENTARIOS_Y_MENCIONES.md) | Para el equipo, sin tecnicismos: qué redes llegan, qué conectar en Metricool y por qué aún no hay menciones ni etiquetas |
| [WHATSAPP.md](docs/WHATSAPP.md) | WhatsApp por Baileys: riesgos, comparación con la API oficial, arquitectura, resguardos antispam, puesta en marcha y operación |
| [WIWO_TALK.md](docs/WIWO_TALK.md) | WiWO Talk (HighLevel): conectar subcuentas con su token cifrado en la base, webhook del workflow, conciliación, respuestas y operación |
| [IA_GASTO_Y_USOS.md](docs/IA_GASTO_Y_USOS.md) | Para el equipo: qué hace la IA (DeepSeek vía BytePlus), qué no hace y cuánto cuesta al mes |
| [PROPUESTA_IA.md](docs/PROPUESTA_IA.md) | Propuesta técnica de IA por fases: casos de uso, datos personales, permisos y estado de implementación |
| [PUESTA_EN_MARCHA_REAL.md](docs/PUESTA_EN_MARCHA_REAL.md) | Inicio de sesión, roles, menú por permiso, Reportes, paso a live |
| [OPERATIONS_RUNBOOK.md](docs/OPERATIONS_RUNBOOK.md) | Operación diaria, plazos, incidentes y rollback |
| [API_CONTRACT.md](docs/API_CONTRACT.md) | Contrato HTTP de la API |
| [LOCAL_DEVELOPMENT.md](docs/LOCAL_DEVELOPMENT.md) | Desarrollo local y usuarios de prueba |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | Arquitectura de web, API, worker y repositorios |
| [METRICOOL_SETUP.md](docs/METRICOOL_SETUP.md) | Configuración de Metricool |
| [POSTGRESQL_MIGRATION.md](docs/POSTGRESQL_MIGRATION.md) | Paso de JSON a PostgreSQL |
| [SECURITY.md](docs/SECURITY.md) | Seguridad y privacidad |
| [HANDOFF_TECHLAB.md](docs/HANDOFF_TECHLAB.md) | Traspaso a Techlab |
| [INTEGRACION_METRIQ.md](docs/INTEGRACION_METRIQ.md) | API de solo lectura para MetriQ: marcas, filas SAC, totales, reporte y Excel del mes |
| [N8N_PARITY_AUDIT.md](docs/N8N_PARITY_AUDIT.md) | Comparación del módulo de automatización con n8n (implementación original) |

## Estructura

```text
src/                         web React/Vite
server/                      API Fastify, worker, dominio SAC, Metricool y repositorios
db/migrations/               esquema PostgreSQL (con RLS)
tests/                       pruebas de API, migraciones y empaquetado
scripts/                     migraciones, importaciones y herramientas de línea de comandos
docs/                        contratos, operación y puesta en marcha
.github/workflows/deploy.yml despliegue a producción en cada push a main
Dockerfile                   imagen única web + API
docker-compose.yml           ejecución local persistente (JSON)
docker-compose.production.yml PostgreSQL + migraciones + API + worker
```
