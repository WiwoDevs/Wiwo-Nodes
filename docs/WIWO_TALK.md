# WiWO Talk en wiwo.sac

WiWO Talk es HighLevel (GoHighLevel) con marca blanca. Los clientes que tienen su WhatsApp en una subcuenta de WiWO Talk se pueden atender desde **DM WhatsApp** en wiwo.sac. Sus chats se leen por la API v2 de HighLevel, con el token de integración privada (PIT) de esa subcuenta.

## Claves por conexión, en la base

- Cada subcuenta es una **conexión** (`wiwo_talk_connections`, migración `0028_wiwo_talk_connections.sql`) con su propia cuenta en wiwo.sac. Al conectar, wiwo.sac crea esa cuenta con el **nombre de la conexión** que se escribe. No se elige un cliente existente, y puede haber varias conectadas a la vez. En Postgres, la cuenta lleva el canal `whatsapp`, permitido desde la migración `0030_social_accounts_whatsapp.sql`.
- **No hay variables de entorno con tokens.** El token `pit-…` y el secreto del webhook se guardan cifrados en `encrypted_secrets` con `CredentialVault` (AES-256-GCM). La clave de cifrado es la de credenciales de la API (`SAC_FLOW_CREDENTIALS_ENCRYPTION_KEY`), la misma de las demás credenciales.
- El token nunca vuelve al navegador ni a los registros: la web solo ve sus últimos 4 caracteres.
- Cualquier **admin** (principal o asignado desde la app) administra conexiones: el token da acceso a todos los chats y contactos de la subcuenta.

## Cómo llegan y salen los mensajes

```
Cliente ──WhatsApp── WiWO Talk (subcuenta) ──workflow "Customer Replied" → webhook── API wiwo.sac
                                         ◄──── API v2 de HighLevel (lee conversaciones, envía) ────┘
```

- **Webhook (tiempo real).** Un workflow de la subcuenta avisa a `POST /api/webhooks/wiwo-talk/<id>?key=<secreto>`. Basta con que el aviso traiga el id del contacto (`contact_id`, `contactId` o `contact.id`). La API responde 200 de inmediato y, tras una pausa de 1,5 s que junta avisos seguidos, lee esa conversación por la API. Así no depende de cómo venga armado el aviso.
- **Conciliación.** Cada `SAC_FLOW_WIWO_TALK_SYNC_MINUTES` minutos (10 por defecto; `0` la apaga) se leen las conversaciones con actividad reciente de cada conexión activa. Recupera avisos perdidos y trae también las respuestas del bot y de las personas en WiWO Talk.
- **Solo WhatsApp.** Se piden los mensajes `TYPE_WHATSAPP`; los SMS, correos o llamadas de la misma conversación no entran.
- **Sin duplicados.** Cada mensaje entra como interacción `whatsapp` con `externalId` `wa:<idConexión>:<idMensaje>` y `metricoolRef.whatsapp.provider: "wiwo_talk"`. Leer dos veces no duplica nada.
- **Primera lectura.** Al conectar, los chats recientes (hasta 60 conversaciones, 50 mensajes cada una) llegan como **historial**, sin contar como casos. Se exceptúa el último mensaje del cliente de cada chat si es de los últimos 7 días, que queda como caso para responder.
- **Respuestas de la cuenta.** Un mensaje saliente posterior (de una persona en WiWO Talk o del bot) cierra el caso como "Respondido por el equipo", igual que en Metricool. En la conversación se ve quién lo envió: "Equipo en WiWO Talk" o "Bot o automatización de WiWO Talk".
- **Responder.** Se usa `POST /api/interactions/:id/reply` como cualquier WhatsApp:
  - La API envía `POST /conversations/messages` con `type: "WhatsApp"`, el contacto y el texto, en la misma solicitud. El mensaje queda en la conversación con quién lo envió.
  - Solo se responde con texto: adjuntos y citas responden `422 WIWO_TALK_TEXT_ONLY`.
  - Un rechazo explícito de HighLevel (4xx, por ejemplo fuera de la ventana de 24 h de Meta) deja la entrega `failed` con su código.
  - Sin respuesta clara, la entrega queda `uncertain` y se concilia a mano; nunca se reenvía sola.
- **Envío automático solo del Asistente IA.** Lo envía una persona (respetando su ajuste individual de WhatsApp) o, si la cuenta tiene el Asistente IA encendido con WhatsApp marcado (pedido del usuario, diciembre 2026), la IA con sus mismas reglas de traspaso a una persona. Ningún otro proceso responde solo (`WHATSAPP_HUMAN_ONLY`). La IA queda en modo práctica solo con `SAC_FLOW_DISABLE_OUTBOUND_SENDS`; el número vinculado directo (Baileys) nunca envía solo.
- **Leído.** Abrir el chat lo marca leído en wiwo.sac y deja la conversación en 0 no leídos en WiWO Talk (`PUT /conversations/:id`).

## Conectar una subcuenta

En WiWO Talk (lo hace WiWO, como administrador de la subcuenta):

1. Settings → Private Integrations → **Create new Integration** con los scopes mínimos:
   - `contacts.readonly`
   - `conversations.readonly` y `conversations.write`
   - `conversations/message.readonly` y `conversations/message.write`
   - `locations.readonly`, para comprobar la subcuenta.
2. Copia el token `pit-…` (se muestra una sola vez) y el **Location ID** (Settings → Business Profile, o la URL `…/location/<id>/…`).

En wiwo.sac (admin):

3. **Configuración → WhatsApp · WiWO Talk → Administrar → Conectar subcuenta.** Escribe el **Nombre de la conexión** (así se llamará la cuenta en DM WhatsApp) y pega el **Location ID de la subcuenta** y el **Token de integración privada**. wiwo.sac lo comprueba contra HighLevel antes de guardarlo; un token inválido o sin permisos no se guarda.
4. Copia la **URL del webhook** (botón **Ver webhook**). Lleva la clave propia de la conexión, así que compártela solo por un canal seguro.

De vuelta en WiWO Talk:

5. Crea un workflow con disparador **Customer Replied** (canal WhatsApp) y la acción **Webhook** (POST) a esa URL.
6. Si la subcuenta tiene un bot (Conversation AI), excluye con una condición los contactos que atiende el bot (por etiqueta), o haz que el bot no responda a los que atiende wiwo.sac. Si no, cada mensaje puede recibir dos respuestas. Mientras no esté la URL definitiva, deja el workflow en borrador.

## Conectar varias subcuentas sin buscar cada Location ID

HighLevel no permite leer las conversaciones de todas las subcuentas con un solo token: el token privado de la agencia no tiene permisos de conversaciones. La conexión sigue siendo por subcuenta, pero wiwo.sac evita buscar cada Location ID:

1. En la vista de agencia de Boost, entra a Settings → Private Integrations y crea un token marcando solo **View Locations** (`locations.readonly`).
2. En wiwo.sac, entra a Configuración → WhatsApp · WiWO Talk → Administrar → **Subcuentas de la agencia** y pega ese token; se guarda cifrado (`wiwo_talk_agency`, migración `0029`). El **Company ID** es opcional: Boost no lo muestra en pantalla, así que wiwo.sac lo detecta de una subcuenta ya conectada. Por eso conviene conectar primero una, por ejemplo MG Motor.
3. La lista muestra todas las subcuentas con su Location ID y si ya están conectadas. **Conectar** abre el formulario con el nombre y el Location ID ya puestos; solo falta pegar el token privado de esa subcuenta.

## Operación

| Señal en el panel | Qué hacer |
| --- | --- |
| "WiWO Talk rechazó el token" | Crea un token nuevo en la subcuenta y usa **Cambiar token**. La URL del webhook no cambia. |
| "Al token le falta un permiso (scope)" | Agrega el scope en la integración privada. El token no cambia; luego usa **Sincronizar ahora**. |
| "El webhook aún no avisa nada" | Revisa que el workflow esté publicado y apunte a la URL actual. Mientras tanto, la conciliación trae los mensajes cada 10 minutos. |
| URL del webhook filtrada | **Nueva clave de webhook**: la anterior deja de funcionar de inmediato. Pega la nueva en el workflow. |
| Pausar | **Pausar** detiene la lectura y los envíos de esa subcuenta sin borrar nada. |
| Quitar | **Quitar** borra el token y la conexión. Las conversaciones ya traídas se conservan. Desactiva también el workflow en WiWO Talk. |

**Límites de HighLevel:** unas 100 solicitudes cada 10 s por token y subcuenta, y 200.000 al día por subcuenta. Ante un 429 el cliente espera y reintenta hasta 3 veces. Si se acabó el cupo diario no insiste (`WIWO_TALK_DAILY_LIMIT`).

**Cabecera `Version`:** `2021-04-15` para conversaciones y `2021-07-28` para subcuentas, como en la guía de integración. Si HighLevel exigiera otra, se cambia en `server/wiwo-talk/client.ts`.

**Demo** (`METRICOOL_MODE=demo`): el token no se verifica, no hay red, y **Simular mensaje** deja un mensaje ficticio por el mismo camino que uno real.

## Respuesta privada a comentarios (diciembre 2026)

Reemplaza a Vistasocial: en los posts elegidos, la IA responde por mensaje privado (DM) a quien comenta. Ni Metricool ni la API de HighLevel envían la respuesta privada directamente. Por eso la envía un **workflow de la subcuenta**, que **sí** puede, y wiwo.sac decide qué decir. Se probó con Umbro Chile el 1/12/2026: el DM llegó en un segundo como "te ha enviado un mensaje sobre un comentario".

**Qué verificamos en HighLevel:**
- El disparador **Instagram - Comment(s) on a post** permite elegir página, posts, frase exacta o "contiene", y solo comentarios principales.
- Ese disparador entrega el texto del comentario ("Comment body"), pero no el ID del post ni el del comentario.
- La acción **Instagram interactive messenger** con *Reply to comment via DM* acepta campos del contacto en el mensaje.
- La API v3 de workflows responde `403` para Umbro, así que wiwo.sac no puede crear un workflow por post. Por eso hay un solo workflow fijo por marca y wiwo.sac elige los posts.
- El Social Planner de Umbro no tiene cuentas conectadas, así que la lista de posts sale de Metricool.

**Conexión (separada de la de WhatsApp: no trae chats).**
- Se hace en **Configuración → Integraciones → Instagram · Respuesta privada (WiWO Talk) → Administrar** o en **Operación SAC → Comentarios a DM → marca** (solo admins), con el **Location ID** y un token de integración privada.
- La subcuenta debe tener **Instagram conectado en Boost** (Settings → Integrations → Instagram muestra el nombre de la cuenta y «Manage»). Si dice «Connect», el disparador no ofrece la página y el workflow no puede funcionar.
- Copiar el workflow con *Copy to sub-account* deja el disparador sin página y con un filtro vacío que impide guardarlo: hay que borrar el disparador y crearlo de nuevo (página de la marca, *Post type: Published post*, *Track first level comments only*). El campo `respuesta_ia` se crea solo al copiar.
- Qué publicaciones responde (todas o solo las elegidas en la galería), la oferta de cada una y el encendido se configuran en **Comentarios a DM**.
- El token necesita estos permisos:
  - `contacts.readonly` y `contacts.write`
  - `locations/customFields.readonly` y `locations/customFields.write`
  - `locations.readonly`
- Opcionales:
  - `conversations/message.readonly`, **necesario en la práctica para la foto de perfil de Instagram**: WiWO Talk guarda el nombre visible y Metricool el usuario, así que a la persona se la reconoce por el texto y la hora de sus mensajes (las menciones en historias y publicaciones compartidas no traen texto: solo por la hora casi exacta y si hay una sola persona posible). El enlace de la foto vence a los 4 o 5 días, así que las anteriores a la conexión no se recuperan. Sin él casi todos quedan con iniciales, y Configuración lo avisa al abrir la marca. Se agrega editando la integración privada en Boost. La subcuenta también debe tener Instagram conectado en Settings → Integrations (Facebook no alcanza);
  - `workflows.readonly`, `workflows.write`, `workflows.publish` y `workflows.logs`, por si HighLevel habilita la API v3 de workflows;
  - `socialplanner/post.readonly` y `socialplanner/account.readonly`.
- Al conectar, wiwo.sac:
  - comprueba el token;
  - crea (o reutiliza) el campo de contacto `respuesta_ia`;
  - guarda token y secreto cifrados en `comment_dm_connections` (migración `0032`).

**Workflow de la subcuenta.** Se arma una vez por marca; la pantalla muestra estos pasos y la dirección del aviso:
1. Disparador **Instagram - Comment(s) on a post**, con la página de la marca y sin elegir post.
2. **Update contact field**: `respuesta_ia` vacío.
3. **Webhook** (POST) a `https://<wiwo.sac>/api/webhooks/comment-dm/<brandId>?key=<secreto>`, con el dato personalizado `comment` = *Comment body*.
4. **Wait** → *Specific conditions*: `respuesta_ia` no está vacío, con máximo 30 minutos.
5. **If/Else**:
   - si `respuesta_ia` es `-`, termina;
   - si no, **Instagram interactive messenger** → *Reply to comment via DM* con `{{contact.respuesta_ia}}`, y después vacía el campo.

Pendiente de confirmar al armarlo:
- que el paso 2 pueda dejar el campo vacío;
- que la acción Webhook normal mande el dato personalizado;
- que el paso 4 reaccione cuando wiwo.sac escribe el campo por API.

**Sugerir con IA.** En cada post elegido, el botón «Sugerir con IA» hace que la IA lea el texto del post (no la imagen) y lo que la marca puede contar. Con eso propone «Oferta o cómo responder», enlaces que estén en esas fuentes y palabras clave, para que una persona los revise y guarde. Nunca inventa precios, fechas ni códigos.

**Qué decide wiwo.sac:**
- **Calza el comentario** con el que trae Metricool: mismo texto, dentro de ±15 minutos; el nombre del contacto desempata. Pide una lectura en vivo y reintenta hasta 10 minutos; si no lo encuentra, escribe `-`.
- **Responde solo si:**
  - el post está elegido y activo;
  - está dentro de la vigencia;
  - si hay palabras clave, el comentario dice alguna;
  - el comentario es posterior a encender la opción.
- **Lo delicado** recibe el pedido de datos fijo (el mismo de los DMs) y queda para el equipo.
- **Lo demás** lo redacta la IA con la personalidad, la oferta y los enlaces del post, y espera el tiempo de lo no urgente (4 a 8 minutos por defecto).
- **Si la IA no sabe la respuesta** o mencionaría algo no aprobado, escribe `-` y el comentario queda para el equipo.
- **En modo práctica** escribe siempre `-` y guarda lo que habría enviado. Para comentarios depende solo de `SAC_FLOW_DISABLE_OUTBOUND_SENDS`: el DM sale por WiWO Talk, no por Metricool. En Comentarios se ve "IA en práctica · le escribiría por privado", "La IA le respondió por privado" o, en un post elegido, "La IA no respondió por privado: <motivo>". El último resultado se ve también en Asistente IA, bajo la conexión.
- **Si la persona contesta el DM**, la conversación entra por Metricool a Mensajes directos y la atiende el Asistente IA de siempre.

**Límites:**
- Meta permite un solo DM privado por comentario, dentro de 7 días.
- Si la misma persona comenta dos veces casi al mismo tiempo, comparte el campo del contacto.
- Los avisos pendientes viven en memoria: si la API se reinicia, el workflow espera su plazo y termina sin enviar.
- Hay que apagar el bot de la subcuenta (Conversation AI) para Instagram, o responderían dos bots.

## Código

- `server/wiwo-talk/client.ts`: cliente HTTP, con el token como Bearer, reintentos ante 429 y códigos de error legibles.
- `server/wiwo-talk/service.ts`:
  - administración de conexiones;
  - webhook con clave en tiempo constante;
  - lectura y conciliación, una por conexión a la vez;
  - copia de adjuntos desde los hosts de HighLevel (HTTPS, 16 MB, tipos de WhatsApp), incluidos los buckets privados con enlace firmado (`*.storage.googleapis.com`, p. ej. `msgsndr-private`): sigue hasta 3 redirecciones solo hacia hosts permitidos y, si el archivo llega como `application/octet-stream`, reconoce el tipo por sus bytes (JPEG, PNG, GIF, WebP, PDF, MP4, OGG, MP3). Un mensaje ya guardado no vuelve a bajar su archivo; si quedó como «[Archivo adjunto]», la conciliación vuelve a leer ese chat (hasta 5 chats por pasada y 3 intentos por chat) y le pone el archivo sin cambiar la versión del caso. Si no se puede bajar, el log `wiwo_talk_media_skipped` dice el motivo y el host (nunca la URL);
  - envío.
- `server/wiwo-talk/routes.ts`: rutas `/api/wiwo-talk/connections…` y `/api/webhooks/wiwo-talk/:id`.
- `src/components/WiwoTalkPanel.tsx`: panel de conexiones en DM WhatsApp.
- Pruebas: `tests/server/wiwo-talk.test.ts`, con HighLevel simulado.
