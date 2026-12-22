# Arquitectura — Aviva Paydesk

Ver el requerimiento original en `docs/requerimiento.md` para el contexto de negocio completo. Este documento cubre las decisiones de implementación tomadas al construir el scaffold inicial.

## Marca

El frontend sigue los lineamientos de marca de Aviva (`web/src/styles/global.css`, tokens `:root`):

- **Tipografía:** Fustat (Google Fonts) como tipografía principal — 500/Medium en párrafos, 700+/Bold en títulos, botones y destacados. El wordmark "Aviva Paydesk" combina "Aviva" en Fustat Bold con "Paydesk" en Satisfy (sustituto de Simple Cakes, que no está disponible como web font), sizeado a Fustat × 1.5 según la proporción de la guía de marca.
- **Color:** Verde Aviva (`#16B877`) como acento primario (botones, enlaces), Verde Esmeralda (`#B0F5CD`) + Verde Musgo (`#026149`) para estados "completado", Gris Frío (`#F0F5FA`) como fondo de página, Negro Off (`#1E2024`) como color de texto base.

## Quién ve qué

El usuario de Aviva Paydesk es el **concesionario**: la tienda/sucursal de Construrama. Cada tienda tiene una página donde ve a **sus clientes** (una fila por solicitud de crédito) y ejecuta las acciones que le tocan: subir la cotización y subir el comprobante de entrega firmado.

El cliente final no usa la tabla de solicitudes, pero **sí tiene una pantalla propia**: `/vale/:token`, el vale que presenta en el mostrador y que le llega por WhatsApp. Es la única superficie de Paydesk sin sesión, y lo único que ve ahí es su propio vale — ver "Vale de un solo uso" más abajo.

## Página por concesionario, no por deal

El requerimiento (sección 2) dice "una página web... por cada solicitud de crédito", lo que en una primera versión se implementó literal: una URL por deal. El mockup de referencia mostró algo distinto: **una sola página por concesionario, con una tabla que lista todos sus clientes** (una fila por deal). Esta es la versión que se implementó — confirmado con el negocio.

- La tienda sale de la propiedad **"Kiosco"** del deal (`HUBSPOT_DEAL_PROPERTIES.kiosco`). No se usa el objeto Company de HubSpot ni ningún otro objeto — confirmado con el negocio: el concesionario se identifica con un campo en el deal, y cada tienda tiene un concesionario distinto (el corte es 1 tienda = 1 página).
- Cada deal sincronizado guarda su `concesionarioId` en `paydesk_deals/{dealId}` para poder hacer la query "todos los deals de esta tienda".
- `paydesk_concesionarios/{concesionarioId}` guarda el nombre visible de la tienda y la lista de correos invitados a entrar a ella (`usuarios`).

## Acceso: cuentas de correo + contraseña, muchas-a-muchas con tiendas

**El requerimiento (secciones 3.2 y 8) descartaba el login y apostaba a que la URL no fuera adivinable.** Ese modelo se abandonó primero por un código de tienda + NIP, y ese a su vez se reemplazó por completo: un NIP compartido no escala cuando una tienda tiene varias personas o una persona atiende varias tiendas. El modelo actual:

- Todas las tiendas entran por la **misma URL**. Reenviar el link no expone nada.
- Un concesionario es una cuenta real de **Firebase Auth (correo + contraseña)**, nunca un secreto compartido por tienda. Una tienda puede tener más de un correo invitado, y el mismo correo puede estar invitado a más de una tienda — quien entra ve la **lista combinada** de todos sus clientes, de todas sus tiendas, en una sola tabla.
- El alta ocurre desde `/admin/tiendas`: un admin agrega uno o más correos a `usuarios` en el documento de la tienda. Eso crea (si no existía) una cuenta de Firebase Auth **sin contraseña utilizable** para ese correo — ver `concesionario/userSync.ts` — y dispara `sendPasswordResetEmail` desde el cliente, que es lo que convierte esa cuenta en una que la persona puede usar. No hay servicio de correo propio: las tiendas usan dominios y proveedores distintos entre sí, así que se apoya en el envío nativo de Firebase, que no depende del proveedor del destinatario.
- Cuando ese correo no le llega a alguien (filtro del proveedor, spam), en Editar tienda hay dos salidas por persona ya guardada: **Reenviar correo** (repite `sendPasswordResetEmail`) y **Copiar liga**, que llama a `adminLigaContrasena`: genera una liga sin mandar correo, para pasarla por WhatsApp. No es la de Firebase (esas vencen en 1 hora y Firebase no deja cambiarlo; a la de su correo le sigue aplicando): es una liga de Paydesk (`/restablecer?liga=…`) que **dura 24 horas**, sirve una vez, y deja sin efecto las que se sacaron antes para la misma cuenta. En `paydesk_ligas_contrasena` solo se guarda el hash del token (256 bits). La pantalla `/restablecer` la revisa con `verLigaContrasena` y guarda la contraseña en el servidor con `crearContrasenaConLiga` (Admin SDK `updateUser`, y cierra las sesiones abiertas, como el restablecimiento de Firebase); las dos son sin sesión, protegidas por el token y App Check, como `getVale`. Solo funciona para correos guardados en esa tienda, y si la cuenta de Firebase Auth ya no existe la vuelve a crear con las tiendas que le da el catálogo — en ese caso el correo nunca llegaba y Firebase no lo avisaba.
- **Correo de Paydesk** (`/admin/correo`, super admins): un super admin conecta **una** cuenta de Google (OAuth, permiso `gmail.send` solamente; Paydesk no puede leer el buzón) y desde ahí salen la invitación al guardar una tienda, "Reenviar correo" (`adminEnviarCorreoContrasena`) y "¿Olvidaste tu contraseña?" (`pedirLigaContrasena`, sin sesión, misma respuesta exista o no la cuenta, máximo 5 por correo por hora). Esos correos llevan la liga de Paydesk de 24 horas, salen con nombre "Aviva Paydesk" y la dirección de la cuenta conectada, y quedan en sus "Enviados". El permiso permanente (refresh token) se guarda cifrado con AES-256-GCM en `paydesk_correo_token/remitente`, con llave derivada del secreto del cliente de OAuth; lo visible (qué cuenta, quién la conectó, último envío, error) vive en `paydesk_config/correo` con bitácora. **Sin cuenta conectada, o si Google deja de aceptar el permiso**, todo cae solo al correo de Firebase de antes (liga de 1 hora): el error se guarda, se avisa una vez a Slack y el Inicio lo marca hasta reconectar. Configuración: un cliente de OAuth tipo "Aplicación web" en el mismo proyecto de Google Cloud con `https://<dominio de Paydesk>/admin/correo` como URI de redireccionamiento, la API de Gmail activada, `GOOGLE_OAUTH_CLIENT_ID` en `functions/.env` y `GOOGLE_OAUTH_CLIENT_SECRET` como secreto (tiene que existir antes de desplegar).
- "Olvidé mi contraseña" en el login es exactamente el mismo mecanismo (`enviarRestablecerContrasena`), y siempre muestra el mismo mensaje exista o no la cuenta — evita que la pantalla sirva para sondear qué correos están dados de alta.
- El acceso de cada cuenta vive en `paydesk_concesionario_users/{uid}` (índice inverso uid → lista de `concesionarioId`), mantenido en sync con el `usuarios` de cada tienda por `syncConcesionarioUsuarios`. De ahí se recalcula el custom claim `concesionarioIds: string[]` en el token — la lista completa de tiendas que esa cuenta puede ver.
- El cliente abre un listener `onSnapshot` sobre `paydesk_deals` filtrado con `where("concesionarioId", "in", ids)` (troceado de 30 en 30, el límite de Firestore para `in`).
- Las reglas de Firestore (`firestore.rules`) solo permiten `get`/`list` cuando `resource.data.concesionarioId` está en `request.auth.token.concesionarioIds`. Firestore rechaza cualquier query que no incluya ese filtro exacto, así que el cliente no puede pedir un listado más amplio que sus propias tiendas.
- La sesión siempre se guarda en el equipo (`browserLocalPersistence`), igual que la del admin: la comparten todas las pestañas y ventanas y sobrevive a cerrar el navegador, hasta "Salir". Antes había una casilla "Mantener sesión iniciada"; desmarcada, Firebase guardaba la sesión por pestaña y cada ventana nueva pedía entrar otra vez, lo que se leía como que Paydesk sacaba a la tienda. Por lo mismo, `/` y `/admin` mandan directo a su vista a quien ya tiene sesión (`destinoDeSesionAbierta`).

Esto también resuelve el pendiente que traía la sección 8: el control de acceso ya no depende de que una URL no se adivine.

Los endpoints de subida (`uploadCotizacion`, `uploadComprobante`) también verifican el token y que el deal pertenezca a una de las tiendas de `concesionarioIds` que llama — antes dependían de que la URL fuera secreta.

## Asesores de ventas: solo consulta

Un asesor de ventas es personal de la tienda que solo vende: no hace labores administrativas. (En la pantalla se llama "asesor de ventas"; en el código el perfil sigue llamándose `vendedor`: `vendedorIds`, `vendedores`, `VendedorPage`.) Ve los clientes aprobados de su tienda, su monto aprobado y en qué etapa va cada uno, para darles seguimiento y cerrar la venta, y nada más: no sube cotizaciones ni comprobantes, no usa la caja y no abre archivos. Se da de alta en `/admin/tiendas` → "Editar" → "Asesores de ventas (solo consulta)", con la misma invitación por correo que el resto del personal. En HubSpot no hay un dato que ligue cada crédito con su vendedor, así que ve a todos los clientes aprobados de su tienda, no solo los que él atendió.

- **Claim aparte, no una marca.** El vendedor recibe `vendedorIds`, nunca `concesionarioIds`. Las funciones que escriben o entregan datos sensibles (`uploadCotizacion`, `uploadComprobante`, `validarVale`, `confirmarDisposicion`, `getArchivoUrl`, `getConcesionarioDeals`) ya exigen `concesionarioIds`, así que lo rechazan sin saber que existe; una función nueva de escritura queda cerrada para él por defecto. Las reglas de Firestore tampoco le dejan leer `paydesk_deals`.
- **Proyección en el servidor.** Lee por `getVendedorClientes`, que pasa cada deal por `vendedor/proyeccion.ts`: una lista cerrada de campos (cliente, fecha de solicitud, monto aprobado y lo necesario para calcular las etapas). Quedan fuera archivos y rutas, datos y montos capturados por la tienda (como el total de la cotización), lo dispuesto en caja, revisiones y comentarios, el vale y la verificación. Los cancelados no se envían. Por eso no hay listener en vivo: la pantalla recarga cada 5 minutos y con "Actualizar".
- **Un solo perfil por persona, en todo Paydesk.** Acceso completo o vendedor: un correo que es vendedor en cualquier tienda no puede tener acceso completo en ninguna, y al revés (`conflictosDeRol` en `vendedor/proyeccion.ts`, revisado en `adminUpdateConcesionario` contra todas las tiendas y repetido en el formulario del panel). Por eso no hay vista mixta: la tienda entra a `/solicitudes` y el vendedor a `/consulta`.
- `/consulta` muestra cliente, etapa actual (la última alcanzada; `etapaActual` en `lib/dealScope.ts`), la siguiente, monto aprobado, avance y fecha, con filtros por tienda y por etapa.

## Vale de un solo uso

La tienda tenía que creerle a un WhatsApp que el cliente estaba aprobado y por cuánto. Un mensaje así se fabrica con un screenshot, así que la validación del saldo autorizado pasa a ser un **vale**: un código de 10 dígitos, impreso como código de barras, que el cliente presenta en el mostrador y que la caja valida contra Paydesk.

### Por qué un código corto

El código **no es un secreto criptográfico, y no necesita serlo**: validarlo exige una sesión de tienda ya autenticada, así que nadie puede ir probando números sin ser antes una tienda dada de alta, y cada intento fallido queda registrado con su tienda. Eso permite que sea corto y tecleable, que es el requisito real del mostrador: cuando la pistola falla o el cliente solo trae el número apuntado, alguien lo escribe a mano.

Son 10 dígitos y no otra cantidad porque tienen que ser **pares**: el vale se imprime como Code 128 en subset C, que codifica los dígitos de dos en dos. Y es Code 128 1D, no QR, porque es lo que leen las pistolas láser que las tiendas ya tienen en la caja — una pistola se comporta como teclado, así que escanear es teclear el número en el campo, sin integración con su hardware.

El **token de la URL** (`/vale/:token`) es harina de otro costal: ese sí es lo único que protege la página del cliente, que se abre sin sesión desde un link de WhatsApp, y por eso son 128 bits no enumerables. Código y token son cosas distintas a propósito.

### Leer no es usar

Son dos operaciones separadas, y de ahí sale la señal antifraude:

- **`validarVale`** dice si el código sirve y por cuánto, sin consumirlo. La tienda puede consultarlo las veces que necesite.
- **`confirmarDisposicion`** es el paso que lo quema, y pide el **monto total de la venta** — que puede ser mayor al autorizado (el cliente se lleva más material del que cubre su crédito), nunca menor. Ese dato es el que hoy no existe: cuándo se gastó el crédito y cuánto.

Toda lectura queda en la bitácora (`paydesk_vales/{codigo}/lecturas`), incluidas las fallidas. Por eso la caja ve "ya se leyó 2 veces": si alguien fabricó una captura del vale y la pasea por varias tiendas, la segunda caja lo nota antes de entregar material. Un intento contra un código que no existe no tiene vale al que colgarse, así que va a `paydesk_vale_intentos`.

El consumo va en transacción de Firestore porque dos cajas de la misma tienda pueden confirmar el mismo vale a la vez, y solo una debe ganar.

### Tres maneras de meter el código, porque no todas las tiendas tienen el mismo equipo

| Entrada | Cómo | Cuándo sirve |
|---|---|---|
| **Lector de la caja** | Se comporta como teclado (HID): teclea los dígitos en el campo. Cero integración con su hardware. El campo se reenfoca solo después de cada validación, y se valida solo al completar los diez dígitos en ráfaga — no todos los lectores mandan Enter al final, algunos mandan Tab y otros nada, según cómo estén configurados. | Siempre sobre papel. **Sobre la pantalla del cliente, solo si el lector es de imagen** (imager 2D o CCD, incluidos los de presentación con base); **una pistola láser no.** |
| **Cámara del celular o la tablet** de la tienda | `BarcodeDetector` nativo (Chrome/Edge) y ZXing como respaldo para Safari en iOS, cargado con `import()` dinámico para que su peso solo baje cuando alguien abre la cámara. | Es la salida para las tiendas con **pistola láser**, que no puede leer pantallas. |
| **Tecleado a mano** | 10 dígitos en dos grupos de cinco. | Siempre, con cualquier equipo y sin ninguno. Es la ruta que nunca falla. |

Una **pistola láser no lee la pantalla de un celular**: el láser mide luz reflejada de una superficie mate, y una pantalla emite luz propia y refleja el ambiente. No es un defecto del código — el Code 128 es correcto — sino del lector. Por eso la cámara no es un adorno: es lo que permite que una tienda con equipo viejo no tenga que cambiarlo.

El escaneo por cámara solo acepta resultados de 10 dígitos, así que una etiqueta cualquiera del mostrador no dispara nada, y valida solo al leer, sin pedir otro toque.

**Los lectores de presentación repiten.** Los de base, siempre encendidos, vuelven a decodificar el mismo código cada fracción de segundo mientras el celular siga enfrente. Eso es un acto físico, no diez, así que `registrarLectura` colapsa en una sola lectura todo lo que la misma cuenta pase con el mismo código dentro de un minuto (`MS_MISMA_LECTURA`). Sin eso, dejar el teléfono apoyado cinco segundos inflaría el contador y la próxima caja vería una alarma de fraude que nadie disparó — el contador antifraude solo sirve si cuenta ocasiones, no fotogramas. La marca que sostiene esa ventana (`ultimoAccesoEn`/`ultimoAccesoUid`) es aparte de `ultimaLecturaEn`, que es lo que ve la tienda dueña y no debe moverse porque otra tienda intentara leer un vale ajeno.

### Qué NO se le dice a la tienda

Cuando el código es de otra tienda, la respuesta no trae nada del vale — ni cliente, ni monto, ni de qué tienda es. Si lo dijera, cualquier tienda podría teclear códigos y mapear clientes y montos de la competencia. Es la misma regla que ya siguen los endpoints de subida, donde un deal inexistente y un deal ajeno responden idéntico.

El costo es que el cajero se queda sin saber a dónde mandar al cliente; se compensa con la salida "el cliente pide a Aviva que lo reasignen". Es un intercambio deliberado entre privacidad entre tiendas y comodidad en el mostrador.

### Cuándo muere

Un crédito cancelado tiene que llevarse su vale por delante, y ese era un hueco abierto: el vale guarda su propia copia del monto y nunca vuelve a consultar el deal, así que sin nadie que lo apague, Aviva cancelaba un crédito y la caja seguía validando el vale como bueno. La tienda entregaba material contra un crédito que ya no existía.

La señal es la **etapa de HubSpot** — confirmado con el negocio: no hay cancelación sin movimiento de etapa, e incluye la expiración a 30 días de la aprobación. La lista de etapas (`Precancelación` y `Cancelado` del pipeline actual, más la equivalente del viejo) vive en Firestore y se edita desde `/admin/reporte-vales`.

**Precancelación cuenta como cancelación**, aunque sea un paso previo, porque los costos no son simétricos: matar un vale de más se arregla reemitiéndolo; dejarlo vivo de más es material entregado contra un crédito que Aviva ya está retirando, y eso no se deshace.

Hay dos capas, a propósito:

1. **El sync** (`cancelarValeSiElDealSeCancelo`) apaga el vale en cuanto el deal entra a una de esas etapas. Va **antes** de emitir en `syncDealWebhook`: si un deal llegara con etapa cancelada y fecha de crédito liberado a la vez, emitir primero crearía un vale vivo para un crédito muerto.
2. **La caja** vuelve a revisar la etapa del deal al validar y al confirmar (`dealEstaCancelado`), y apaga el vale ahí mismo si hace falta. Esto depende de que el workflow de HubSpot dispare en las etapas de cancelación; si algún día se desconfigura, el hueco se reabriría en silencio y la primera señal sería una tienda entregando material. Cuesta una lectura de Firestore en una operación que ocurre pocas veces al día, y es el camino por el que se entrega dinero.

El deal también guarda `cancelado` ya resuelto, para que la tabla de la tienda —que se alimenta de un listener directo a Firestore— no necesite conocer los ids de etapa.

### Canceladas y expiradas: por qué no se dice el motivo

Las solicitudes muertas salen de todas las listas vivas y viven en su propia pestaña (`/solicitudes/canceladas`), con su propia tabla. No es un filtro más: una solicitud muerta no comparte columnas con una viva — no tiene barra de avance ni documentos por subir, y enseñárselos le sugiere a la tienda trabajo que ya no existe. Pero tampoco desaparece sin más, porque una fila que se esfuma se lee como un error del sistema y termina en una llamada a soporte.

**Paydesk no distingue "cancelado" de "expirado", a propósito.** La expiración a 30 días no tiene etapa propia en HubSpot — confirmado con el negocio — así que ambas caen en la misma etapa y el motivo no es un dato que exista. Derivarlo de la fecha metería la regla de los 30 días en un segundo lugar que puede discrepar del primero.

En su lugar se reporta un hecho que sí consta: **qué alcanzó a pasar con el vale antes de morir** (`valeResumen`, resuelto al cancelar y ya inmutable, porque un vale cancelado no se puede usar).

| Valor | Qué significa en el mostrador |
|---|---|
| `nunca-leido` | Nadie escaneó el código. El cliente no llegó — que es lo que "expirado" significa en la práctica. |
| `leido-sin-usar` | Llegó y algo falló en la caja. **Este caso no lo capturaba ninguna de las dos etiquetas** y es el más revelador. |
| `utilizado` | Se entregó material antes de la cancelación. Va en ámbar, no en verde: es el único de la lista donde hay material fuera y el crédito que lo respaldaba se canceló después. |
| `sin-vale` | El crédito murió antes de liberarse. |

El reporte de Aviva corta por lo mismo — cuántos murieron sin que el cliente llegara contra cuántos llegaron y no se completó. Son problemas distintos: el primero se ataca antes de la tienda, con recordatorios; el segundo, en la caja.

La fecha de muerte viene de HubSpot como una sexta fecha de etapa (`canceladoFecha`), con Precancelación de respaldo, editable en `/admin/etapas-fecha` igual que las otras cinco.

### Reporte de vales e intentos sospechosos

`/admin/reporte-vales` responde dos preguntas y muestra una bitácora:

- **Cuánto crédito liberado nunca se gastó** — vales vencidos o cancelados sin usarse. Es la lista para adelantar cancelaciones en vez de esperar a que el plazo corra solo. Un vale cancelado *por reemisión* no cuenta como perdido: lo reemplazó otro, que aparece con su propio estado.
- **Crédito contra venta**: en los vales usados, cuánto se vendió por encima del crédito autorizado. Ese número solo existe en Paydesk: el monto de la venta confirmado en caja no se escribe a HubSpot porque pisaría el de la cotización.
- **Intentos sospechosos**: códigos que no existen y códigos de otra tienda. Los dos van a `paydesk_vale_intentos` —una colección plana— en vez de dejar el segundo escondido en la subcolección del vale ajeno, que es justo el documento que esa tienda no puede ver. Recolectar esto sin que nadie lo mire no servía de nada; esta es la pantalla que lo hace mirable.

Son conteos actuales y una tabla, no series en el tiempo, así que la forma correcta son mosaicos de cifra y tabla — no hay nada que graficar. Reutiliza el `StatTiles` del portal para que las cifras se lean igual en los dos lados.

### Cuándo nace y cuándo se reemite

El vale se emite en `syncDealWebhook`, en cuanto el deal trae **fecha de crédito liberado**. Se dispara por esa fecha y no por un id de etapa cableado porque `creditoLiberadoFecha` ya sabe leerse desde varias propiedades de HubSpot a la vez (ver `STAGE_DATE_EXTRA_PROPERTIES_DEFAULT` y `stageDate()`), así que un deal que llega a la etapa por otro camino — o que vive en el pipeline viejo — también dispara el vale, sin mantener una lista de ids en dos lugares.

`emitirValeParaDeal` es idempotente: el workflow puede volver a disparar todas las veces que quiera sin generar un segundo vale. Solo un admin puede **reemitir** (`/admin/vales`), y emitir el nuevo cancela el anterior en el mismo paso, así que un vale viejo que ande circulando deja de servir de inmediato. Deliberadamente la tienda no puede reemitir: si pudiera, podría generarse un vale sin el cliente presente, que es justo el fraude que esto cierra.

Un vale ya utilizado no se reemite — el crédito de ese deal ya se dispuso, y emitir otro sería emitir un vale por dinero ya entregado.

La **vigencia** (72 horas por defecto) se edita desde `/admin/vales`, mismo patrón de caché-por-instancia que el diccionario de campos.

### Cómo le llega al cliente

`syncDealWebhook` escribe el código y la URL del vale de vuelta en el deal (`codigo_paydesk`, `link_codigo_paydesk`, `id_codigo_paydesk`), y un workflow de HubSpot manda esa liga **por WhatsApp**. El mensaje es un template con botón, y el botón de URL de WhatsApp solo acepta una URL base fija con una parte variable al final: el template lleva `https://<paydesk>/vale/{{1}}` y el workflow llena `{{1}}` con `id_codigo_paydesk`. Paydesk no manda el mensaje: HubSpot ya tiene ese canal.

### Qué escribe Paydesk en HubSpot, y qué NO

Son cuatro propiedades, y la lista corta es deliberada.

| Propiedad | Cuándo |
|---|---|
| `codigo_paydesk` | Al emitir. Los 10 dígitos con su espacio, para que soporte los vea sin abrir Paydesk. |
| `link_codigo_paydesk` | Al emitir. La liga completa, para abrirla desde el CRM. |
| `id_codigo_paydesk` | Al emitir. Solo el id de la liga (lo que va después de `/vale/`), texto. Es lo que el botón del template de WhatsApp pone al final de su URL base. |
| `codigo_paydesk_estatus` | `Emitido` al emitir, `Utilizado` al confirmar. |

Los valores del desplegable viven en `VALE_ESTADO_HUBSPOT` y tienen que coincidir **exactamente** con los valores internos de las opciones en HubSpot. La opción `Error` existe en el desplegable pero Paydesk nunca la escribe: está reservada para marcar a mano un caso atorado.

Dos cosas que Paydesk **no** escribe, y por qué:

- **La fecha de disposición.** En HubSpot la estampa la etapa de disposición (`disposicionCreditoFecha` → `hs_v2_date_entered_1341580183`). Esas propiedades son calculadas y rechazan escrituras; intentarlo no solo fallaría, tumbaría la llamada entera — `updateDealProperties` manda todas las propiedades de una confirmación en un solo `update`. El camino es al revés: Paydesk escribe `Utilizado`, un workflow reacciona y mueve la etapa, y HubSpot pone la fecha. Lo que ve la tienda en Paydesk ya no depende de eso: ver "Fecha de disposición" abajo.
- **El monto dispuesto.** El monto de la compra ya vive en `monto_de_compra_construrama`, que la tienda captura con la cotización, y **no es el mismo número**: la cotización puede ser mayor que el crédito. Escribir encima lo corrompería. El monto realmente dispuesto se guarda en el vale y se ve en `/admin/vales`; si algún día hace falta en el CRM, va en una propiedad nueva y dedicada.

### Fecha de disposición: la confirmación en caja, no la etapa

La disposición es posterior a la validación del código, por definición: es el momento en que la caja confirma la venta (`confirmarDisposicion`). Antes la columna "Disposición del crédito" salía de la etapa de HubSpot, y eso dejaba ver créditos "dispuestos" el mismo día en que se liberaron sin que el cliente hubiera pasado nunca a la caja — basta con que alguien mueva la etapa.

Ahora el deal guarda las dos fechas crudas y una resuelta:

| Campo | Qué es |
|---|---|
| `disposicionPaydeskFecha` | Cuándo la tienda confirmó la venta con el código. La escribe `confirmarDisposicion`; la sincronización no la toca. |
| `disposicionHubspotFecha` | Cuándo el deal entró a la etapa de disposición en HubSpot (la de siempre, con sus propiedades de respaldo de `/admin/etapas-fecha`). |
| `disposicionCreditoFecha` | La que muestra la tabla y marca la etapa "Disposición" del avance, según el origen configurado. |

El origen se elige en `/admin/etapas` → "Fecha de disposición del crédito" (`paydesk_config/disposicion`, solo super admin): **Paydesk** (por defecto; sin confirmación en caja la disposición sigue pendiente, diga lo que diga la etapa) o **HubSpot** (como era antes). Guardar recalcula todos los deals (`adminSetDisposicion`), así que el cambio se ve de inmediato; de paso rellena la fecha de Paydesk de los vales confirmados antes de este ajuste, leyéndola de `consumidoEn` del vale. Guardar dos veces no hace nada nuevo.

Las pantallas lo dicen según cómo esté configurado, no con una regla condicional: en el diccionario de campos y en Fechas de etapa, la propiedad de disposición lleva "No se usa en la tabla" o "En uso"; y en la tabla de la tienda, con origen Paydesk, el "Pendiente" de esa columna explica al pasar el cursor que se marca al confirmar la venta con el código. `getConcesionarioDeals` y `adminListSolicitudes` mandan el origen junto con las etiquetas, porque la tienda no puede leer `paydesk_config`.

### Rutas y colecciones nuevas

| Ruta | Quién |
|---|---|
| `/vale/:token` | El cliente final, sin sesión. La única pantalla de Paydesk sin login. |
| `/solicitudes/validar` | La caja de la tienda, para validar suelto. El mismo panel se abre en una ventana desde la columna "Crédito liberado" de la tabla, que es donde el cajero ya está viendo a su cliente. Cuando se abre desde una fila y el código escaneado resulta ser de otro cliente de la misma tienda, avisa — sin bloquear, porque el vale sí sirve: lo que evita es entregar el material equivocado. |
| `/admin/vales` | Aviva: consultar, reemitir y fijar la vigencia. |

`paydesk_vales/{codigo}` (el código es el id del documento, así que la búsqueda de la caja es un `get` directo), su subcolección `lecturas`, y `paydesk_vale_intentos`. Ninguna se lee desde el cliente: todo pasa por Cloud Functions — si la colección fuera legible, una tienda podría enumerar los vales de otras.

## Lo que le toca a la tienda

"Te toca a ti" y el aviso de arriba de su lista salen de una sola regla, `documentoQueFalta` (`web/src/lib/dealScope.ts`): la **cotización** desde que el crédito se aprueba, y el **comprobante de entrega solo después de la venta** (código validado en caja, disposición según el origen configurado, o el deal en la etapa de HubSpot `1341580184`). Antes el comprobante se pedía desde el principio y la lista se llenaba de clientes que ni habían comprado; subirlo antes sigue permitido, solo no se reclama. Un documento en revisión espera a Aviva; lo desembolsado y lo anterior al arranque de la tienda no deben nada.

Para que se sienta urgente (`web/src/lib/urgencia.ts`, `components/AvisoPendientes.tsx`):
- El aviso dice **cuánto dinero está detenido** por cada documento (suma del monto aprobado): "$X en ventas detenidas hasta que subas el comprobante de entrega" y "$Y en créditos aprobados que no avanzan sin tu cotización", y cuántos días lleva el más atrasado. Se pone rojo cuando alguno pasa de 7 días.
- Bajo cada cliente: "Falta comprobante · hace 12 días", en ámbar desde los 3 días y en rojo desde los 7. Se cuenta desde la venta (comprobante) o desde la solicitud (cotización).
- En "Te toca a ti", mientras la tienda no elija otro orden, primero el que más lleva esperando.

La tienda de práctica de la capacitación usa los mismos componentes.

## Panel de administración

En `/admin`, con cuentas de **Firebase Auth (Google)** que llevan un custom claim `admin: true`. Cada endpoint admin verifica el claim vía `assertAdmin()`. El login de admin siempre persiste la sesión entre reinicios del navegador (`browserLocalPersistence`), igual que el de las tiendas.

### Alta de administradores

El claim se otorga **fuera de la aplicación** solo para el *primer* admin — si la app pudiera otorgarlo sin que nadie con el claim lo pidiera, cualquiera que se registrara (con correo o con Google) podría promoverse. Para dar de alta a ese primer admin: crear el usuario en Firebase Console (Authentication → Users; si va a entrar con Google, basta con que inicie sesión una vez para que su cuenta exista) y luego, una sola vez, desde un entorno con credenciales de Admin SDK:

```js
await getAuth().setCustomUserClaims(uid, { admin: true, adminRol: "super" });
```

La persona debe volver a iniciar sesión para que el claim entre en su token.

A partir de ahí, cualquier super admin puede dar de alta a los siguientes desde `/admin/administradores` (ver abajo) — ya no hace falta tocar la consola ni el Admin SDK a mano.

### Roles de administrador

Hay dos, en el claim `adminRol` junto a `admin: true` (ver `functions/src/auth/adminGuard.ts`):

| Rol | Puede |
|---|---|
| `super` | Todo: configuración (diccionario, etapas, fechas de etapa, etiquetas, verificación de documentos, notificaciones, vigencia de vales, etapas de cancelación, fecha de arranque general y por tienda, sincronización con HubSpot) y alta, baja y rol de administradores. |
| `operador` | El día a día: tiendas (renombrar e invitar o quitar usuarios), vista de cada tienda y reemplazo de documentos, revisión de documentos, vales (consultar y reemitir) y reportes. |

Una cuenta con `admin: true` y **sin** `adminRol` cuenta como `super`: son las de antes de los roles, y así nadie perdió acceso al desplegar. Cualquier otro valor que no sea exactamente `"super"` (un error de dedo al darlo de alta a mano) cuenta como `operador`. Nadie cambia su propio rol, y ni el cambio de rol ni la baja pueden dejar el panel sin super admins. Los admins nuevos se crean como `operador` salvo que se elija otra cosa. Cada función del backend revisa el rol (`assertAdmin` / `assertSuperAdmin`); el panel solo oculta lo que el rol no puede usar. Un cambio de rol entra al token la próxima vez que la persona abre o recarga el panel, que fuerza un token fresco.

### Qué administra

| Pantalla | Para qué |
|---|---|
| **Solicitudes** (`/admin/solicitudes`) | Todas las solicitudes vivas de todas las tiendas en una lista (`adminListSolicitudes`), para dar seguimiento puntual. Arriba, los pendientes que se persiguen, con su conteo (`web/src/lib/seguimiento.ts`): esperando validar código (crédito liberado, venta sin confirmar), esperando comprobante (sin comprobante, y la tienda ya validó el código o el deal está en la etapa de HubSpot `1341580184`, que cuenta aunque la solicitud sea anterior al arranque de su tienda; `ETAPAS_ESPERANDO_COMPROBANTE`), listas para desembolso (comprobante verificado) y esperando cotización. Al elegir uno, la lista sale de la que más lleva esperando a la más reciente, y bajo cada cliente se ve su número de solicitud y cuántos días lleva detenida. Filtros por tienda, fecha y búsqueda (cliente, número o tienda), guardados en la URL para que el Inicio y una liga compartida abran la lista exacta. Cada cotización y comprobante tiene su botón "Ver documento" (`verDocumentos` en `DealsTable`), y si hay uno en revisión o rechazado, "Ver el que está en revisión" / "Ver el rechazado" (liga temporal de `getArchivoUrl` con `revision`, solo admins); la tienda abre el suyo tocando la píldora de fecha y nunca ve el rechazado. Filtrada a una tienda es la vista de esa tienda (`/admin/tiendas/:concesionarioId` redirige aquí): un admin puede reemplazar la **cotización** si la tienda subió la incorrecta (`adminUploadCotizacion` — mismo write-back que usa la tienda, gateado por el claim `admin` en vez de por `concesionarioIds`), y reenviar a Slack el aviso de listo para desembolso. La verificación de cada documento se pide solo para las filas en pantalla (`adminVerificacionesSolicitudes`). |
| **Tiendas** (`/admin/tiendas`) | Catálogo de las ~481 tiendas, que aparecen solas conforme llegan deals. Renombrar (de `#0046 - TEQ CR` al nombre real), invitar o quitar correos con acceso, y fijar su fecha de arranque individual. "Ver solicitudes" lleva a Solicitudes filtrada a esa tienda. Un super admin puede marcarla como **tienda de prueba** (`prueba: true`, para un kiosco de pruebas): opera igual, pero sus datos no cuentan en Métricas, Documentos por tienda, Reporte de vales, Uso del portal (salvo que se filtre por ella o se busque a una persona por correo), ni en los pendientes de Solicitudes e Inicio ni en las cifras de Tiendas; sus avisos de Slack salen con la marca PRUEBA ("No desembolsar" en el de desembolso), y en Revisión llevan la etiqueta. La regla vive en `concesionario/prueba.ts`. |
| **Diccionario de campos** (`/admin/diccionario`) | Mapeo de cada dato de Paydesk a su propiedad interna de HubSpot, editable sin desplegar. |
| **Fechas de etapa** (`/admin/etapas-fecha`) | Para cada una de las cinco fechas de hito (`fechaSolicitud`, `estatusKyc`, `creditoLiberadoFecha`, `disposicionCreditoFecha`, `desembolsoFecha`), lista editable de propiedades adicionales de HubSpot donde esa fecha pudiera vivir, más allá de la propiedad del diccionario de campos — un deal puede alcanzar la misma etapa por más de un camino en HubSpot. Se revisan en orden, la primera con valor gana (ver `hubspot/deals.ts`, `stageDate()`). Vive en Firestore (`paydesk_config/stage_date_properties`), mismo patrón de caché-por-instancia que el diccionario de campos. |
| **Administradores** (`/admin/administradores`) | Otorgar o revocar el acceso al panel, cambiar el rol de cada administrador, y ver el historial de quién se lo dio a quién y cuándo. Solo super admins. |

### Gestión de administradores (`/admin/administradores`)

Otorgar acceso (`adminCreateAdmin`) busca la cuenta de Firebase Auth por correo y, si no existe, la crea sin contraseña — la persona entra después con "Continuar con Google" usando ese mismo correo, que Firebase enlaza automáticamente porque la cuenta recién creada no tiene ningún proveedor de inicio de sesión todavía. Luego pone el claim `admin: true`.

Cambiar el rol (`adminSetAdminRol`) actualiza `adminRol`; nadie puede cambiar el suyo, así que siempre queda al menos un super admin (quien hizo el cambio).

Revocar acceso (`adminRevokeAdmin`) pone el claim en `false` y quita `adminRol`. Un admin no puede revocarse a sí mismo — es la manera de evitar que alguien se quede sin poder entrar por error; si de verdad hace falta quitarle el acceso al último admin activo, hay que hacerlo con el mismo comando de Admin SDK que se usa para dar de alta al primero.

Dos colecciones de Firestore respaldan esta pantalla, ambas de solo lectura/escritura desde las Cloud Functions (igual que el resto — ver `firestore.rules`):

- `paydesk_admins/{uid}` — el roster actual: correo, nombre, quién lo otorgó y cuándo, y `revokedAt` (null mientras está activo).
- `paydesk_admin_audit/{id}` — bitácora de auditoría, un documento por cada alta o baja, nunca se edita ni se borra.

Ninguna de las dos es la fuente de verdad de quién es admin — esa sigue siendo el custom claim en el token de Firebase Auth, que es lo único que valida `assertAdmin()`. Son el registro de lectura para la UI y el historial; si alguna vez quedaran desincronizadas del claim (por ejemplo, alguien corrió `setCustomUserClaims` a mano sin pasar por estas funciones), lo que manda para efectos de acceso sigue siendo el claim.

El diccionario vive en `paydesk_config/field_dictionary` y `config/fields.ts` queda como **valores por defecto**: cualquier campo que el documento no defina cae al valor del código, así que agregar un campo nuevo en código no rompe un deployment cuyo documento es anterior. Se cachea por instancia de Cloud Function (cada sync lo necesita y cambia dos veces al año), pero **con caducidad de un minuto** (`TTL_CONFIG_MS`), y las pantallas de admin leen siempre fresco, saltándose el caché.

Las dos cosas juntas arreglan algo que parecía un bug de guardado. En Cloud Functions v2 **cada función es su propio servicio**, con su propio proceso: cuando `adminSetFieldDictionary` limpiaba su caché, lo limpiaba en un proceso que no es el que atiende `adminGetFieldDictionary`. El admin guardaba, recargaba la pantalla, y le seguían saliendo los valores viejos —a veces por horas, hasta que esa instancia se reciclara— aunque el dato sí estuviera guardado en Firestore. Lo que mentía era la lectura, no la escritura. Mismo patrón y misma corrección en etiquetas, fechas de etapa, rollout y vigencia del vale.

> **Nota:** el diccionario editable es un arma de doble filo: un nombre de propiedad mal capturado rompe la sincronización de todas las tiendas sin pasar por revisión de código. La pantalla valida que las llaves sean conocidas y los valores no vayan vacíos, y ofrece "Restaurar" por campo, pero el riesgo operativo sigue ahí.

## El valor de "Kiosco" y cómo se muestra

La propiedad Kiosco es de tipo **multiple checkboxes**, con ~481 opciones cuyo texto es nomenclatura interna: `#0046 - TEQ CR` (número de tienda, abreviatura, `CR` = Construrama).

- **Como identificador interno**: `concesionarioId` es el slug del valor (`0046-teq-cr`). Determinístico, así que dos deals de una tienda nueva sincronizando a la vez convergen al mismo documento sin tabla de lookup ni condición de carrera. No aparece en ninguna URL pública, así que no necesita ser secreto — y siendo legible, el catálogo y los logs se leen mejor.
- **Como nombre visible**: `#0046 - TEQ CR` no le dice nada a un concesionario. Se muestra `Construrama TEQ` con `Tienda 0046` como dato secundario, **y el panel permite reemplazarlo por el nombre real de la tienda**. El valor crudo se guarda para trazabilidad pero nunca se le muestra a la tienda.
- Como es *multi-checkbox*, HubSpot puede devolver varios valores separados por `;`. Una solicitud pertenece a una sola tienda, así que se toma el primero y se deja un `logger.warn` cuando llegan varios — pendiente confirmar con el admin de HubSpot si eso puede pasar legítimamente.

## Capacitación de tiendas (onboarding autónomo)

El objetivo es que una tienda nueva arranque sin llamadas ni WhatsApps a Aviva: que sepa qué le toca, cómo se hace y qué hacer cuando algo sale distinto. Vive en el mismo portal, no en un PDF aparte, para que lo que aprende se vea idéntico a lo que después usa.

| Pieza | Dónde | Qué hace |
|---|---|---|
| Pestaña **Aprende** | `/solicitudes/aprende` | 4 lecciones (~14 min), solo lo de todos los días: "Paydesk en 3 minutos" (recorrido, tareas, regla de oro, cuenta), la lista de clientes, subir documentos (cotización y comprobante juntos, y qué hacer si no se aceptan) y cobrar con el vale. Lo que se consulta cuando pasa (canceladas, reporte, contraseña, rechazos repetidos) vive en las preguntas frecuentes. **No hay exámenes**: las tres últimas cierran con su simulador ("Ahora hazlo tú", `#practica`) y se dan por pasadas al cumplir sus misiones; la primera, con "Entendido". |
| **Tienda de práctica** | Lecciones de lista y de documentos | La lista, los filtros y las ventanas de subida reales (`DealsTable`, `DealFilters`, `CotizacionUploadForm`, `ComprobanteUploadForm`) sobre siete clientes inventados (`capacitacion/datosTiendaPractica.ts`), uno por situación: pendientes, del mes pasado, en revisión, anterior, terminado. Las subidas las resuelve `subirPractica` en el navegador (el archivo no sale de él): Rosa Díaz siempre se rechaza, para quien quiera ver el rechazo y la verificación manual (no es misión obligatoria). Cada lección define sus misiones; quedan cumplidas aunque después cambien los filtros. |
| **Simulador de caja** | Lección "Validar el código" (`#practica`) | La pantalla real de resultados (`ResultadoValidacion`) con códigos de práctica (`capacitacion/simulador.ts`). Nunca llama a `validarVale` ni a `confirmarDisposicion`: no deja lecturas ni intentos sospechosos. Aplica la misma regla de monto que el backend. Se completa al probar los 7 casos y confirmar una venta. |
| **Guía rápida** | `/solicitudes/aprende/guia-rapida` | Una hoja para imprimir y pegar en la caja. |
| **Preguntas frecuentes** y **¿Lo resuelvo yo o llamo a Aviva?** | Inicio de Aprende | Salen de lo que hoy termina en llamada. Separan lo que resuelve la tienda, lo que tiene que hacer el cliente con Aviva y lo que sí necesita al ejecutivo. |
| **Bienvenida** | Primer ingreso | Invita a la capacitación; "Ahora no" la cierra. Se muestra una vez por persona. La pestaña sigue marcando cuántas lecciones faltan. |
| **Ayudas en contexto** | Formularios de cotización y comprobante, caja, aviso de "En revisión" | "¿Cómo se hace?" abre la lección en `/ayuda` en otra pestaña, para no perder lo capturado. |
| **Versión abierta** | `/ayuda` | La misma capacitación sin sesión (nombres de columna por defecto, sin guardar avance). Se liga desde `/admin/tiendas`. El login liga a `/conoce`, que pregunta "¿Cómo vas a usar Paydesk?" y manda a la guía del personal (`/ayuda`) o a la del asesor de ventas (`/ayuda/asesores`; `/ayuda/vendedores` redirige ahí). |

**Curso del asesor de ventas.** Tiene su propio curso (`capacitacion/leccionesVendedor.tsx`), en `/consulta/aprende` y abierto en `/ayuda/asesores`: qué ve en Paydesk, qué seguimiento dar en cada etapa del crédito y cómo encontrar a sus clientes. Las dos últimas cierran con un simulador sobre su misma lista (`VendedorLista`, compartida con `/consulta`) y clientes inventados, uno por etapa. Tiene sus preguntas frecuentes, su bienvenida y su contador en la pestaña. La pantalla de lecciones es la misma para los dos cursos (`capacitacion/cursos.tsx` define cada uno). En el servidor, el curso sale del perfil del token (`concesionarioIds` → tienda, `vendedorIds` → vendedor), así que nadie puede anotarse lecciones del otro; `LECCIONES_VENDEDOR` y `ORDEN_VENDEDOR` deben coincidir, y una prueba lo revisa.

**Avance.** Por persona (uid), no por tienda: quien atiende la caja es una persona. `guardarCapacitacion` solo agrega lecciones (lista cerrada en `functions/src/capacitacion/lecciones.ts`) y `bienvenidaVista`; el uid sale del token. Vive en `paydesk_capacitacion/{uid}` con el correo copiado, sin acceso desde el cliente. `getConcesionarioDeals` devuelve el avance propio; `adminListConcesionarios` devuelve `capacitacionPorCorreo`, y `/admin/tiendas` lo muestra por tienda y por correo, con filtro "Solo con capacitación pendiente" y la liga de `/ayuda` para copiar.

**Reglas del contenido** (`web/src/capacitacion/lecciones.tsx`):

- Describe lo que la app hace hoy, con los mismos textos de botones y mensajes. Si cambia uno, cambia ahí.
- Nunca explica qué revisa la verificación automática de documentos (ver "Qué ve la tienda"): dice qué debe tener un buen documento, no qué se detecta.
- No promete plazos ni políticas que no estén en la app.
- Usa los nombres de columna que Aviva configuró (`labels`) y las etapas configuradas; la explicación de la disposición cambia según su origen.
- Las respuestas de la práctica copian las del servidor (mensaje de rechazo, dos rechazos para la verificación manual, regla del monto). Si cambian allá, cambian en `datosTiendaPractica.ts` y `simulador.ts`.
- Agregar o quitar una lección: `ORDEN_LECCIONES` (web) y `LECCIONES_CAPACITACION` (functions). Una prueba revisa que coincidan. Agregar una deja a quien había terminado en "8 de 9", que es lo correcto.

## Componentes

| Componente | Rol |
|---|---|
| HubSpot CRM | Fuente de verdad. Deals (solicitudes de crédito de los clientes), cada uno con la tienda de Construrama a la que pertenece. |
| Workflow de HubSpot | Dispara `syncDealWebhook` en creación de deal / cambio de stage o propiedad relevante (pipeline de Solicitudes). |
| Cloud Functions (`functions/`) | Sincroniza HubSpot → Firestore, autentica tiendas y admins, expone el API de lectura, y escribe de vuelta hacia HubSpot (propiedades y archivos del deal). |
| Firestore (`paydesk_deals`, `paydesk_concesionarios`, `paydesk_concesionario_users`, `paydesk_config`) | Mirror operativo, catálogo de tiendas con sus correos invitados, índice inverso uid → tiendas, y diccionario de campos. |
| Firebase Auth | Correo/contraseña con claim `concesionarioIds: string[]` para concesionarios; correo/contraseña o Google con claim `admin` para el equipo de Aviva. |
| Firebase Storage | Copia canónica de cada archivo subido (cotización/comprobante). "Ver archivo" la abre con una liga de 15 minutos que emite `getArchivoUrl`. Ver `storage/dealFiles.ts` y la nota en `storage.rules`. |
| Claude (API de Anthropic) | Lee cada cotización y comprobante al subirse y reporta sus datos; las reglas que deciden viven en el código. Ver "Documentos". |
| Slack | Avisos al equipo de Aviva (documentos en revisión, revisiones atrasadas, solicitudes listas para desembolso, errores). Ver "Operación". |
| Aviva Paydesk (`web/`) | React + Firebase Hosting. `/` login de tienda, `/solicitudes` tabla de clientes, `/admin/*` panel interno. |

## Flujo de sincronización (HubSpot → Firestore)

1. Un workflow de HubSpot (pipeline de Solicitudes) se dispara en creación de deal o cambio de stage/propiedad.
2. El paso de Custom Code llama a `syncDealWebhook` (HTTPS) con `{ dealId }` y un header `Authorization: <HUBSPOT_WEBHOOK_SECRET>` — el secreto tal cual, sin `Bearer`.
3. La función trae el deal de HubSpot (las propiedades del diccionario, incluida la tienda) y hace upsert en `paydesk_deals/{dealId}`.
4. Si es la primera vez que se ve a esa tienda, se crea su documento en `paydesk_concesionarios` (sin usuarios invitados todavía). Invitar a alguien de esa tienda es un paso aparte, manual, desde `/admin/tiendas`, y esa invitación ya le manda su correo para crear contraseña. Por eso la "Notificación" de la sección 9 del requerimiento (escribir la liga de Paydesk en el deal para que un workflow se la mande a la tienda) se quitó: la liga era la misma para todas las tiendas y no daba acceso por sí sola. Deals posteriores de la misma tienda solo agregan una fila.
5. Si el deal todavía no trae la tienda capturada, el sync se omite (queda pendiente hasta el próximo disparo del workflow, cuando se espera que el campo ya esté lleno).

La respuesta trae, además del resultado (`valeEmitido`, `motivoVale` cuando no se emitió, `valesCancelados`), lo que Paydesk **leyó** del deal y a qué hora (`leido`: etapa y fechas de etapa). Un "success" en el historial del workflow solo dice que la llamada salió bien; si un deal se queda atrasado, `leido` dice si se leyó antes de que HubSpot calculara la fecha de la etapa (la etapa nueva sin su fecha) o si el deal cambió otra vez después (la etapa leída ya no es la actual). Lo mismo queda en los logs de `syncDealWebhook`.

## Flujo de escritura (concesionario → HubSpot)

1. El concesionario llena el módulo de "Nueva cotización" o "Comprobante de entrega" para una fila (deal) específica de su tabla.
2. El frontend hace `POST multipart/form-data` a `uploadCotizacion` / `uploadComprobante` con ese `dealId`. El documento puede ir en hasta 5 archivos (las dos caras de una hoja, varias hojas fotografiadas): el servidor los une en un solo PDF, en ese orden (`http/unirArchivos.ts`), y de ahí en adelante todo trabaja con ese PDF. Una factura XML solo se acepta sola.
3. La función valida la sesión, App Check y el límite de subidas, y que el deal exista **y pertenezca a la tienda que llama**. Un documento ya verificado (paso en "completado") no se puede reemplazar desde la tienda (409): lo sostiene el desembolso, y si hay que corregirlo lo hace un administrador desde la vista de la tienda en el panel.
4. Claude verifica el documento (ver "Documentos"). Si claramente no sirve, se rechaza ahí y no se guarda nada.
5. El archivo se guarda en Cloud Storage (solo la ruta queda en el deal). Si la verificación salió limpia, se aplica: copia en HubSpot Files (su liga va a la propiedad del deal, para el equipo que trabaja en HubSpot), casilla en HubSpot y paso en "completado". Si algo no cuadró, queda **en revisión** sin tocar HubSpot hasta que un administrador lo apruebe.

Un admin puede reemplazar la cotización de una tienda desde `/admin/solicitudes` con el mismo flujo (`adminUploadCotizacion`); sus subidas se verifican y registran, pero se aplican directo. **El comprobante de entrega no**: es lo que respalda el desembolso, así que solo lo sube personal de la tienda (riesgo operativo). No hay endpoint de admin para él, y `subirDocumento` rechaza un comprobante marcado como de admin.

## Documentos: verificación, revisión y ligas

**IA en un solo lugar** (`ia/config.ts`, `http/admin/ia.ts`, Configuración → IA). Todo lo que usa Claude comparte una conexión (`claude()`, llave `ANTHROPIC_API_KEY`) y se configura en una pantalla: probar la conexión, y de cada uso si está prendido y con qué modelo, solo Sonnet 5.5 o Haiku 5.5: la verificación de cotizaciones y comprobantes (interruptor en `paydesk_config/ocr`), la lectura de documentos de expedientes KYC (modelo y esfuerzo) y el asistente de WhatsApp (interruptor en `paydesk_config/bandeja`). Los modelos viven en `paydesk_config/ia`; lo que no se ha guardado ahí se toma de donde vivía antes (Opus pasa a Sonnet). Con Sonnet, si los filtros de seguridad de la API rechazan una petición, la API la repite con otro modelo (`respaldo()`); Haiku no tiene ese respaldo.

**Verificación** (`ocr/analizar.ts`, `ocr/validate.ts`, `ocr/validarDocumento.ts`). Claude (Sonnet por defecto, Haiku como alternativa, elegible en Configuración → IA, `/admin/ia`) lee el documento y devuelve solo hechos: tipo de documento, cliente, total e importes, fechas, firma, señales de alteración. Las decisiones las toma el código:

| Resultado | Cuándo | Qué pasa |
|---|---|---|
| Aceptado | Todo cuadra | Se aplica solo |
| Rechazado | Ilegible, o no es el tipo de documento | La tienda ve un mensaje genérico y lo vuelve a subir; no se guarda nada. Después de 2 rechazos seguidos puede pedir la verificación manual (abajo) |
| En revisión | Monto, fecha, cliente o firma no cuadran; el comprobante dice que falta material por entregar; archivo repetido de otra solicitud; señales de alteración; o la verificación falló (incluidos archivos demasiado grandes para mandarlos: más de 3.5 MB en imagen o 22 MB en PDF) | Se guarda, la tienda lo ve "En revisión", y espera a un administrador en `/admin/revision` |

Qué cuenta como cada documento: la cotización puede ser cotización, factura o nota de venta. El comprobante, un comprobante de entrega o nota de remisión, **o** la nota de venta (o factura) cuando muestra la entrega: sello o leyenda de "Entregado", firma de recibido o el pagaré firmado por el cliente (`evidenciaEntrega`). Muchas tiendas no tienen otro formato de entrega. Una cotización **sin** nombre de cliente no va a revisión (los puntos de venta suelen imprimirla así, y la hace la propia tienda); sí va si trae el nombre de otra persona. "Público en general", "Mostrador", "Clientes varios", "Consumidor final" y la cuenta con que algunas tiendas registran las ventas de Aviva ("PROYECTOS AVIVA", "Crédito Aviva") cuentan como sin nombre, aunque traigan la clave del cliente o el RFC genérico (`esNombreGenerico`). El comprobante debe traer el nombre del cliente o el de quien recibió junto a su firma (`nombreRecibe`); si no trae ninguno (el punto de venta no imprime el nombre, como en "público en general"), basta con que esté firmado de recibido. Va a revisión si es a nombre de otra persona, si lo recibió otra persona, o si no tiene nombre ni firma.

**Tickets de envío.** Varias tiendas Construrama reparten con tickets de "ENVIOS" (ruta origen → destino, recepción, cliente, domicilio, partidas, emisor) y suben como comprobante varios tickets de la misma compra en una sola foto. Claude los lee como nota de remisión, reporta el total de cada ticket (`totalesTickets`) y el código los suma. El archivo puede juntar además el ticket o la remisión de otro departamento de la tienda (pisos y azulejos), con otro emisor y otra fecha: es normal. Las anotaciones del repartidor (partidas palomeadas o tachadas, nombre y fecha de quien entregó cada una, "E. Completa", "C. Aviva", el teléfono o el domicilio del cliente) son evidencia de entrega, no alteración. Alteración es una cifra impresa sobrescrita o reemplazada, otra tipografía, un parche. Lo que dice que falta material ("Falta pintura", "Pendiente entregar…") va en `pendientesEntrega` y manda a revisión con su propio motivo, no como alteración.

Cómo se compara cada dato, porque los documentos reales casi nunca traen las cosas completas:
- **Nombre** (`nombreCoincide`): basta con dos palabras del nombre del cliente (todas, si el deal trae una), siempre que la mayor parte de lo escrito sea suyo. No cuentan el teléfono, el número de cliente, el RFC genérico ni "Aviva" pegados al nombre. Acepta el nombre corto ("MARCO LOPEZ" por Marcos López Apolonio), abreviaturas comunes ("Mtnez Hdez", "Ma.", "Fco") y un error de una letra.
- **Monto** (`montoCuadra`): al peso (las tiendas capturan el total redondeado), contra el total, la suma de los tickets (`totalesTickets`), cualquier renglón o el total escrito con letra (`montoEnLetra`). Contra el total, la tienda puede capturar hasta 1% de menos (15,000 por 15,002.01: redondeo a la baja). También puede capturar exactamente el crédito aprobado del deal si el documento es por más (20,000 por una cotización de 22,000: el cliente pone la diferencia, y Aviva no financia de más). Capturar de más, o mucho de menos sin que sea el crédito, sí va a revisión. Claude busca el total en todas las páginas.
- **Partidas** (`sumaPartidas`, `subtotal`): Claude reporta la suma de las partidas y el subtotal impreso, y el código compara la suma con el subtotal (si el IVA va aparte) o con el total. Solo va a revisión si el total se pasa más de 5% de lo que suman las partidas: lo de menos es redondeo de precios con IVA, un flete sin desglosar o un dígito mal leído, y quien infla un total lo cambia mucho más. Si las partidas suman más que el total (un descuento), no se revisa: no le cuesta nada a Aviva. Con varios tickets no se compara. Las cuentas son del código: si Claude reporta como alteración algo que es solo aritmética (partidas, subtotal o IVA que no cuadran) sin nada visible en el papel, se descarta (`esSoloCuentas`).
- **Fecha de entrega** (`revisarFechaEntrega`): casi ninguna nota trae impresa la fecha de entrega; trae la de la venta o el pedido, y la entrega va a mano junto a la firma. Si el documento dice cuándo se entregó (`fechaEntrega`), debe coincidir con un día de margen; si no, basta con que la capturada sea posterior a la del documento y no esté en el futuro. Va a revisión una entrega anterior a la venta, en el futuro, o un documento sin ninguna fecha. Una fecha de entrega de más de un mes antes que las demás fechas del documento no se toma en cuenta: es un sello mal leído ("22/DIC/26" como 22/01/2026) o un fechador sin cambiar de año.

Los motivos de revisión llevan las cifras ("capturado $15,302 · documento $15,301.81", "el documento dice 09/11/2026") para quien revisa; la tienda nunca los ve.

**Verificación manual a petición de la tienda.** Si la verificación rechaza el mismo documento de la misma solicitud 2 veces seguidas (`RECHAZOS_PARA_REVISION_MANUAL`), el formulario ofrece "¿Crees que es un error? Solicitar verificación manual". El contador vive en el deal (`cotizacionRechazosAuto` / `comprobanteRechazosAuto`) para que cerrar la ventana no lo reinicie, y vuelve a 0 en cuanto un documento se acepta o queda en revisión. Al pedirla, el archivo se sube con `verificacionManual=true`: se verifica igual (para que el administrador vea qué encontró Claude), pero un rechazo ya no lo rebota — queda en revisión con `solicitudManual: true`, marcado como "Verificación manual" en `/admin/revision` y en el aviso de Slack. Si la verificación esta vez lo da por bueno, se aplica como cualquier otro. El backend no acepta la petición antes de los 2 rechazos: no es un atajo para saltarse la verificación.

**Resolver una revisión** es atómico: el administrador "toma" la revisión en una transacción (pasa a `aprobando` o `rechazado`), así que dos administradores no la pueden resolver a la vez. Si mientras se aprueba la tienda sube otro documento, el nuevo se queda en revisión y no se pierde. Si la aprobación falla a medio camino, la revisión regresa a la bandeja; si la función se cae, a los 10 minutos vuelve a estar disponible.

**Qué ve la tienda.** Nunca qué se detectó: solo que hubo un problema y que vuelva a subir el documento (o, si un administrador lo rechazó, su comentario). Explicarle a quien falsificó un documento qué se notó es enseñarle a hacerlo mejor. Por lo mismo, el resultado completo de la verificación vive en `paydesk_verificaciones` (sin reglas de lectura), **no** en el deal: la tienda lee su deal directo de Firestore, así que cualquier cosa guardada ahí la puede ver con las herramientas del navegador.

**Ligas de archivos.** El deal guarda la ruta en Storage (`cotizacionPath`/`comprobantePath`), no una liga. "Ver archivo" llama a `getArchivoUrl`, que comprueba que quien pide sea la tienda dueña del deal o un administrador y devuelve una liga firmada de 15 minutos. Antes se guardaban ligas firmadas que vencían en el año 2500: funcionaban como llaves permanentes. `/admin/estado` → "Migrar ligas y verificaciones" (`adminMigrarLigasArchivos`) las quita de los deals existentes. Las ligas viejas que ya se compartieron (correos, capturas) **siguen siendo válidas** hasta que se invalide la llave con la que se firmaron; si eso preocupa, hay que rotar la cuenta de servicio con la que las funciones firman.

**Calibración.** `functions/scripts/calibrar.ts` corre la verificación sobre una carpeta de documentos reales con el resultado esperado de cada uno y reporta aciertos, para ajustar reglas o elegir modelo con datos. Instrucciones en el propio archivo. Los documentos traen datos de clientes: no se suben al repositorio.

## Operación: sincronización periódica, alertas y estado

- **`sincronizacionPeriodica`** (cada 30 min): trae de HubSpot los deals de Construrama modificados desde la última corrida exitosa (con 10 min de traslape), **incluidos los cancelados**, y los procesa igual que el webhook (`sync/procesarDeal.ts`). Es la red de seguridad si un aviso del workflow se pierde. La marca de tiempo siempre avanza; un deal que falla se guarda aparte y se vuelve a pedir en las siguientes corridas, hasta 5 veces (después se avisa a Slack). Si la sincronización estuvo detenida más de 3 días, avisa del hueco para correr la sincronización completa. La sincronización completa (`/admin/tiendas` → "Sincronizar ahora") sigue existiendo para el backfill inicial.
- **Alertas** (`notificaciones/alertas.ts`): las fallas que antes solo quedaban en los logs (verificación caída, subidas, webhook, sincronización, campos del diccionario sin mapear) llegan a Slack como `error_sistema`, agrupadas: un aviso por tipo cada 30 min, con el conteo de las omitidas.
- **Listo para desembolso** (`comprobante_listo_desembolso`): cada vez que un comprobante de entrega queda aplicado — pasó la verificación automática, un administrador lo aprobó en revisión o lo subió desde el panel — se avisa a quien siga con el desembolso, con cliente, tienda, monto aprobado, compra en tienda, fecha de entrega, cómo se verificó y un botón "Abrir solicitud en HubSpot" al deal. Si el deal ya tenía fecha de desembolso, el aviso lo advierte. El portal de HubSpot y su dominio se piden a la API (`account-info`) una vez por instancia (`hubspot/ligas.ts`); `HUBSPOT_PORTAL_ID` los fija si hiciera falta. Se suscribe en `/admin/notificaciones` como cualquier otro evento.
- **`recordatorioRevisiones`** (cada hora): un documento con más de N horas en revisión (4 por defecto, configurable en `/admin/notificaciones`; 0 lo apaga) se avisa como `revision_atrasada`, una sola vez por subida.
- **`revisionDiaria`** (9:00): avisa si el diccionario tiene campos sin propiedad de HubSpot.
- **`/admin/estado`**: todo lo anterior de un vistazo — campos sin mapear, última sincronización, bandeja de revisión, notificaciones y verificación.
- **`/admin/bitacora`**: cada cambio a `paydesk_config` con quién, cuándo, el valor anterior y el nuevo (`firestore/bitacoraConfig.ts`).
- **`limpiarAnalitica`** (3:30): borra eventos de uso y grabaciones vencidos (ver "Uso del portal").
- **`/admin/revision/tiendas`** (pestaña "Por tienda" de Revisión de documentos): por tienda, cuántos documentos sube, tasa de documentos en revisión y rechazados, y tiempo de atención de Aviva, con las tiendas fuera de lo normal primero. Sale de `paydesk_eventos_documento`, que registra qué pasó con cada subida. La sirve `adminMetricas` (`metricas/calcular.ts`), que conserva ese nombre porque ya estaba desplegada.
- **`/admin/metricas`** ("Métricas", cualquier admin): lo que Paydesk le cambia al negocio, para admins y stakeholders, en cuatro preguntas y cada número contra el periodo anterior de la misma duración (7, 15, 30, 90, 180 o 365 días). Cálculo puro en `metricas/negocio.ts`, servido por `adminMetricasNegocio`. Se arma con fechas que ya guardan deals, vales y eventos, así que funciona hacia atrás sin fotos diarias.
  1. **¿Cuánto crédito se desembolsa?** Monto desembolsado de todos los créditos, incluidos los anteriores al arranque (el monto aprobado del deal; si falta, el del vale) y número de créditos, ticket promedio, venta confirmada en caja y la parte de esa venta arriba del crédito; serie de 12 meses en hora de la Ciudad de México.
  2. **¿Cumple su objetivo de control?** % del monto desembolsado con **control completo = vale validado en caja + comprobante de entrega**, solo sobre créditos aprobados desde el arranque de su tienda (misma regla que `web/src/lib/dealScope.ts`); qué le faltó al resto; documentos rechazados, vales de otra tienda y códigos que no existen.
  3. **¿Los clientes usan su crédito?** Solo créditos aprobados desde el arranque, como el control. Un crédito se usó si se desembolsó o validó su vale en caja; no se usó si se canceló sin nada de eso (separado en "no fueron a la tienda" y "fueron y no compraron", según si alguien escaneó su vale). Un vale vencido con el crédito vivo no cuenta como crédito sin usar: el cliente pudo comprar sin que escanearan el vale, y eso es falta de control. También la mediana de días de aprobación a desembolso de esos créditos, contra la de los créditos anteriores al arranque (todo el historial).
  4. **¿Las tiendas lo usan?** Tiendas activas (subieron un documento o validaron un vale) entre las que tienen usuarios invitados, cuáles no tuvieron actividad, % de créditos liberados con cotización y personas que usaron el portal (de la medición de uso; sin comparación si el periodo anterior ya se borró).

## Uso del portal: medición y grabación de sesiones

Para saber cómo usan Paydesk las tiendas y los asesores y arreglar lo que se les complica sin tener que preguntarles: dónde se atoran al subir un documento o al validar un código en caja, qué pantallas usan y cuánto, qué tocan esperando que pase algo, qué errores ven en sus equipos y cuánto tiempo pasan sin señal. Es como Microsoft Clarity, pero dentro de Paydesk: los datos se quedan en su Firestore y la medición conoce sus flujos. Se ve en `/admin/uso` ("Uso del portal", cualquier admin).

Solo se mide el portal con sesión de tienda o de asesor (`/solicitudes/*` y `/consulta/*`, vía `useMedicionUso` en sus layouts). El panel, el login, `/ayuda` y la página del vale del cliente no se miden. Lo que pasa en los simuladores de "Aprende" tampoco cuenta como intento real.

**1. Medición ligera, siempre activa** (`web/src/lib/analitica.ts`):

- Pantallas y tiempo en cada una. Cuenta solo con la pestaña a la vista y hasta 2 min después del último toque o tecla — la tablet de caja que se queda todo el día en "Validar código" no suma horas —, y un rato continuo se parte cada 10 min. Las ventanas cuentan como pantalla propia ("Mis clientes › Subir cotización").
- Cada toque (posición en la página y qué se tocó), los de frustración (3 o más en 1 s a menos de 40 px) y los que caen en algo que no es botón.
- Errores de la página y los que la persona ve al subir o validar; cortes de señal y su duración.
- Los pasos de tres trabajos, para los embudos: **subir cotización** y **subir comprobante** (abrir → elegir archivo → enviar → guardado / en revisión / rechazado por la verificación / error, con el motivo: sin señal, sesión vencida, foto que no se pudo preparar, límite, servidor) y **validar el código en caja** (captura con pistola, cámara o tecleado → resultado de la validación → venta confirmada, o monto no aceptado). También la cámara: si la abrieron, si leyó, si no hubo permiso.
- Sin datos personales en las etiquetas: de un campo solo se guarda cuál es ("Campo · Monto total de la compra"), nunca lo escrito; lo marcado `data-privado` (nombre del cliente en la ventana del vale, el archivo elegido) nunca es etiqueta; los toques fuera de un botón se nombran por zona ("Sin botón · Tabla de clientes"), y a todo texto se le quitan números y correos (en el navegador y otra vez en el servidor).
- Cómo viaja un evento: se junta en memoria; cada 5 s, al ocultar la pestaña y al cerrarla pasa a la cola en `localStorage`, donde sobrevive sin señal; cada minuto (y al volver la señal, al ocultar y al "Salir") se arman lotes y se mandan por `registrarInteracciones`. Cada evento guardado lleva el uid de quien lo generó: en una caja compartida no se mandan a nombre de quien entre después.
- Sin duplicados: cada lote recibe un id al armarse y ese id se guarda en la cola *antes* de mandarlo (`web/src/lib/colaUso.ts`). Si la respuesta se pierde, el reintento manda el mismo lote con el mismo id, y el servidor lo guarda como `{uid}_{loteId}` con `create()`, que no deja crearlo dos veces. Con varias pestañas, solo una manda a la vez (Web Locks).
- Un solo catálogo: los flujos, sus pasos y la versión del esquema viven en `functions/src/uso/catalogo.ts` y su copia `web/src/lib/catalogoUso.ts`; una prueba exige que sean iguales y `paso()` no compila con un paso que no esté ahí. Cada lote guarda la versión con que se mandó y cuántos eventos no se reconocieron; si hay alguno, el panel lo avisa en vez de perderlos en silencio. Al cambiar la forma de los eventos, se sube `VERSION_ESQUEMA` en los dos.

**2. Grabación de sesiones, solo algunas** (`web/src/lib/grabacion.ts`, con rrweb):

- No es video: rrweb guarda la estructura de la pantalla y cada cambio, y el panel la reconstruye.
- Qué se graba: un porcentaje al azar (10 % por defecto) y todas las sesiones de una persona elegida por 1, 3 o 7 días. Lo decide el servidor (`uso/grabacion.ts`) con un hash del id de sesión, así que la misma sesión siempre recibe la misma respuesta y `subirGrabacion` rechaza pedazos de sesiones a las que no les tocaba.
- Privacidad: lo escrito sale como `****`; nombres de clientes, motivos de rechazo, montos y datos del vale (`.cell-cliente`, `dd`, `[data-privado]`…) salen tapados por completo, y en el resto de los textos se tapan los números; la cámara del escáner y los `<canvas>` no se graban.
- Cómo se guarda: pedazos de ~1 minuto, comprimidos con gzip en el navegador. Cada pedazo empieza con la pantalla completa, así que si se pierde uno el resto se sigue viendo. Se suben solo con internet y nunca en modo de ahorro de datos; mientras tanto esperan en el equipo (hasta ~3 MB).
- Inactividad: hay tiendas con Paydesk abierto horas (sesiones de 5 h). Si nadie toca la pantalla en 2 minutos, o la pestaña queda oculta, se deja de grabar; al primer toque, tecla, scroll o movimiento se reanuda con una pantalla completa nueva, en la misma sesión. Cada sesión guarda su tiempo grabado (`activoMs`, suma de lo que dura cada pedazo), que la lista de Grabaciones muestra como duración ("12 min · abierta 5 h"). Al reproducir, `comprimirInactividad` (`web/src/lib/reproductor.ts`) quita de la línea de tiempo los huecos de más de 1 minuto entre acciones de la persona (mouse, toques, scroll, escribir; no los cambios que la página hace sola ni las pantallas completas de cada minuto), deja 2 s a cada lado y los marca en gris con cuánto duraron. Sirve también para las grabaciones de antes de este cambio, que grababan todo el tiempo.
- Peso: la librería (~90 KB comprimida) se descarga solo en las sesiones que se graban.

**3. Servidor** (`functions/src/http/uso.ts`, `http/admin/uso.ts`, `firestore/usoRepository.ts`, `uso/calcular.ts`):

- `registrarInteracciones` recibe los lotes (la identidad sale del token) y responde si la sesión se graba; `subirGrabacion` recibe los pedazos. Ambas con límite por persona y App Check.
- `adminUsoResumen` arma los indicadores; `adminUsoMapa` los puntos del mapa de toques y la grabación que sirve de fondo; `adminListGrabaciones`, `adminGetGrabacion` (con los momentos clave), `adminGetFragmentos` y `adminBorrarGrabacion` (super admin) para las grabaciones; `adminGetUsoConfig` / `adminSetUsoConfig` (super admin, con bitácora) para el % y a quién grabar.
- Todo en Firestore: `paydesk_interacciones` (un documento por lote, no por evento), `paydesk_grabaciones/{sesión}` con sus pedazos en la subcolección `fragmentos`, y la configuración en `paydesk_config/uso`. Las grabaciones van en Firestore y no en Storage porque un pedazo comprimido cabe de sobra en un documento y así se leen y borran con los mismos permisos que lo demás. `firestore.indexes.json` excluye de índices los arreglos de eventos y los bytes de los pedazos.
- Limpieza diaria (`limpiarAnalitica`, 3:30): borra lo que pasa del plazo, 365 días para ambos por defecto (configurable en "Grabaciones").

**4. Panel `/admin/uso`:**

- Resumen: tiempo, sesiones, personas, frustración, toques sin botón, errores y cortes de señal; embudos de cotización, comprobante y código en caja, con por qué no se guardó un documento o no terminó en venta un código, y con qué capturan el código; uso por día y por hora; tiempo por pantalla; mapa de toques sobre la pantalla real, tomada de una grabación; frustración y toques sin botón por elemento; tabla por persona y lista de errores. Filtros por periodo, tienda y perfil.
- Grabaciones (`/admin/uso/grabaciones`): lista de sesiones, qué se graba, y el reproductor con los momentos clave (frustración, errores, documentos guardados o rechazados, ventas con código) para saltar a ellos.

## Expedientes KYC de concesionarios

Antes de operar con Aviva, cada tienda Construrama integra un expediente de "conoce a tu cliente" (KYC) y firma el Convenio de Colaboración. Antes era un Google Form, una carpeta de Drive por tienda acomodada a mano y un DOCX copiado y llenado a mano por cada tienda. Ahora vive en Paydesk, en `functions/src/kyc/` (lógica), `functions/src/http/kyc/` y `functions/src/http/admin/kyc*.ts` (funciones), y `web/src/kyc/`, `web/src/pages/kyc/` y `web/src/pages/admin/kyc/` (pantallas).

**Un expediente por tienda** (`paydesk_kyc_expedientes/{id}`, con `documentos/{slotId}`). El KYC es el paso **previo** al alta: la tienda todavía no existe en ninguna herramienta, así que el expediente nace **sin folio** y la tienda se nombra solo por su nombre («Tequila»). El folio lo asigna AOS al dar de alta la tienda y se lo comunica a HubSpot; entonces se asigna en el expediente («Asignar folio»), escribiéndolo o eligiendo la tienda de `paydesk_concesionarios` (aparece con su primer crédito sincronizado y trae el folio), que además queda ligada. Desde ahí se nombra como las tiendas actuales («0046 Tequila»). Las reglas están en `kyc/expedientes/folio.ts`. No puede haber dos expedientes activos con el mismo folio ni, sin folio, con el mismo nombre (compartirían carpeta en Drive).

**Cómo nace.** «Nuevo expediente» pide solo el contacto del concesionario: nombre, correo y teléfono de WhatsApp (obligatorio, se guarda como `+52…`; `kyc/expedientes/contacto.ts`). El nombre de la tienda, el tipo de persona y lo demás los captura el concesionario en su formulario: al guardar la pregunta «Nombre de la tienda» (`tienda_nombre`) se copia al expediente. Aviva puede corregirlo desde «Editar» (cambia las dos cosas). Hasta que lo escribe, la tienda se ve en el panel como «Tienda de Juan Pérez» y en los correos al concesionario como «tu tienda». La revisión de nombre repetido entre expedientes sin folio solo se hace cuando Aviva pone o cambia el nombre.

**Los avisos al concesionario salen por correo y por WhatsApp** (`kyc/whatsapp.ts`): la invitación (al crear y en «Reenviar invitación»), los recordatorios (el botón y los automáticos de `kycDiario`), el expediente devuelto por Legal, el convenio listo para firmar (con la liga de firma si el contacto es firmante; si no, la de su formulario), el convenio firmado y los documentos por vencer. WhatsApp solo deja mandar texto libre dentro de las 24 h siguientes al último mensaje de la tienda; fuera de esa ventana, solo una plantilla aprobada por Meta, y la API de HubSpot no manda plantillas. Por eso hay **una sola plantilla, la de invitación**:

- **Ventana abierta** (la tienda escribió en las últimas 24 h): cualquier aviso, también la invitación, sale como mensaje normal en su conversación de la bandeja, con un texto fijo (`textoAviso`) y a nombre de «Asistente de Aviva».
- **Ventana cerrada, invitación**: Paydesk busca el contacto de HubSpot por correo (o lo crea con nombre, correo y teléfono), escribe la liga completa en `paydesk_kyc_enlace`, solo su token (lo que va después de `/expediente/`) en `paydesk_kyc_token` y la fecha en `paydesk_kyc_invitacion` (la que dispara el workflow), y un **workflow de HubSpot** manda la plantilla. El teléfono va en `phone` y en la propiedad nativa «WhatsApp Phone Number» (`hs_whatsapp_phone_number`), que es la que usa la acción de WhatsApp del workflow; se escribe antes del disparo. A un contacto que ya existe no se le cambian nombre ni números: si su WhatsApp es otro, el panel lo avisa. El id del contacto queda en el expediente (`hubspotContactoId`).
- **Ventana cerrada, cualquier otro aviso**: queda en espera en el expediente (`avisosPendientes`) y sale en cuanto la tienda escriba (lo entrega `bandejaBot`, cada minuto, con o sin asistente). Si cuando escribe el aviso ya no aplica (el expediente cambió de estado) o tiene más de 15 días, no se manda. El correo sale siempre al momento, así que el aviso no se pierde; el panel dice «el WhatsApp está en espera».

La conversación vive en la bandeja de tiendas: aparece ligada al expediente (por contacto, correo o teléfono) y el expediente tiene «Abrir chat»; desde la bandeja, «Ver expediente» lleva de regreso. Cuando el expediente se liga a la tienda de Paydesk (al asignar el folio), la conversación pasa a mostrarse con la tienda, también si se había ligado a mano al expediente.

Lo que hay que crear en HubSpot, una sola vez:

1. Tres propiedades de contacto, texto de una línea: `paydesk_kyc_enlace` (la liga completa), `paydesk_kyc_token` (solo el token, para un botón de URL dinámica) y `paydesk_kyc_invitacion` (la fecha que dispara el workflow).
2. Una plantilla de WhatsApp aprobada por Meta, la de invitación. Con botón de URL dinámica, la URL base del botón es `{PAYDESK_BASE_URL}/expediente/` (la misma que se ve en «Copiar enlace» de un expediente, sin el token) y la variable es `paydesk_kyc_token`; también se puede poner la liga completa en el texto con `paydesk_kyc_enlace`.
3. Un workflow de contactos que se inscribe cuando `paydesk_kyc_invitacion` es conocida, con **reinscripción** al cambiar esa propiedad (para «Reenviar invitación»), y una sola acción: «Enviar mensaje de WhatsApp» con la plantilla (variable del botón = `paydesk_kyc_token`) desde el número de la bandeja de tiendas.

Las funciones de expedientes usan el secreto `HUBSPOT_PRIVATE_APP_TOKEN` (permisos `crm.objects.contacts.read` y `.write`). Si HubSpot falla, lo demás sigue: el correo sale y el panel dice que el WhatsApp no salió (detalle en la bitácora).

### El concesionario: un enlace, sin cuenta

Como el vale, el formulario (`/expediente/:token`) se abre sin sesión: lo autoriza un token de 256 bits que llega por correo y vence (30 días por defecto). Las funciones públicas (`kycObtenerFormulario`, `kycGuardarFormulario`, `kycEliminarDocumento`, `kycEnviarExpediente` y la subida `kycSubirDocumento`) piden App Check y tienen límite de solicitudes por token, como las demás. El concesionario nunca lee Firestore ni Storage: recibe solo su expediente y solo los mensajes de las reglas pensados para él.

- **El formulario es configurable.** Qué preguntas y documentos se piden, a qué tipo de persona (física, física con actividad empresarial, moral), si son obligatorios u opcionales y en qué orden: lo edita un super admin en Configuración → Expedientes KYC, sin desplegar. El catálogo de fábrica (`kyc/catalogo/defaultCatalog.ts`) sale del Google Form anterior. Las preguntas y documentos «del sistema» los leen las reglas o el convenio: se pueden volver opcionales, pero no borrar. Cada versión del catálogo se guarda.
- **Los requisitos se calculan en un solo lugar** (`kyc/catalogo/requirements.ts`), y la web los importa de ahí: el formulario pide exactamente lo que el servidor exige. Lo mismo las validaciones de RFC, CURP y CLABE (`kyc/reglas/idChecks.ts`).
- **Varios representantes (mancomunados) y propietarios reales.** Se pide una identificación por representante y por socio con 25 % o más.

### Lectura con Claude y reglas en código

Cada archivo se lee al subirlo, en la misma llamada (como las cotizaciones). Igual que la verificación de documentos: **Claude solo reporta lo que ve** (`kyc/ocr/schemas.ts`, un esquema por tipo de documento) y **las reglas deciden** (`kyc/reglas/`): fechas (opinión del SAT, constancia y comprobante de domicilio de menos de 3 meses; INE vigente), RFC cruzado entre lo capturado y los documentos, CLABE con su dígito verificador y su banco, titular de la cuenta igual a quien firma, apoderados en el poder, propietarios reales. Un documento que no se puede leer en automático no se rechaza: queda en "revisión manual". El modelo (Sonnet por defecto, o Haiku) y el esfuerzo se eligen en Configuración → IA, aparte del de la verificación de cotizaciones, porque aquí se leen escrituras de decenas de páginas.

**Lo leído llena el formulario** (`kyc/catalogo/autollenado.ts`, `kyc/expedientes/autollenar.ts`). Lo que ya está en un documento no se vuelve a escribir: la INE llena el nombre y la CURP; la Constancia de Situación Fiscal, el RFC, la razón social, el giro y el domicilio; la Opinión del SAT, el RFC si no hay Constancia; el acta constitutiva y la estructura accionaria, la fecha de constitución y los socios; el comprobante bancario, la CLABE y el banco (que sale de la CLABE). El correo y el teléfono se toman del contacto que capturó Aviva al crear el expediente. Por eso el formulario pide primero esos documentos («Empieza con tus documentos»); después, cada dato leído se muestra como dato, con un botón «Corregir». Reglas: solo se llena una pregunta vacía o una que se llenó sola y nadie cambió; entre documentos gana el de más prioridad; un RFC, CURP o CLABE que no pasa su validación no se llena (mejor vacío que inventado); al quitar un documento se borra lo que llenó. Lo mismo vale para lo que llega por el asistente de WhatsApp, que le dice a la tienda qué datos llenó. En el panel, «Datos capturados» marca de dónde salió cada dato y avisa cuando el concesionario cambió algo que se leyó de un documento.

**Giro y nacionalidad.** El giro no se escribe: es la lista completa de actividades económicas de la Constancia de Situación Fiscal, con las palabras del SAT (catálogo del Anexo 6 de la RMF) y su porcentaje, de la mayor a la menor («Comercio al por menor en ferreterías y tlapalerías (60 %); Comercio al por mayor de cemento, tabique y grava (40 %)»). Por eso la Constancia es obligatoria para PF, PFAE y PM. La regla `constancia_fiscal.giro` (`kyc/reglas/giro.ts`) avisa a Legal, sin bloquear al concesionario, cuando ninguna actividad es de comercio de materiales para la construcción (claves 540–548 y 647–651). La nacionalidad sale de la INE (solo se expide a mexicanos), del pasaporte o de la cláusula de nacionalidad del acta; si el documento no la dice, se queda vacía. Antes de enviar, «Revisa y envía» lista cada dato que se llenó solo, con el documento de donde salió y un botón «Corregir»: el concesionario confirma esos datos junto con la declaración de veracidad.

**Actas reales.** Las actas que suben los concesionarios son escaneos (a veces girados o de cabeza), de 15 a 50 páginas y hasta ~22 MB; las antiguas traen los números con letra y la inscripción por libro y sección en lugar de folio mercantil electrónico. El OCR acepta PDFs del mismo tamaño que la subida (30 MB; la API recibe hasta 128 MB). Además de leer los datos, distingue un acta constitutiva de una asamblea protocolizada (`acta_asamblea`): si en el lugar del acta se sube una asamblea, el concesionario ve un aviso, la fecha de constitución se toma de la constitutiva que la asamblea cita, y el convenio deja vacío el apartado de constitución para que Legal lo capture (las facultades sí pueden constar en la asamblea). También avisa cuando faltan páginas (saltos en la numeración), y a Legal cuando el objeto social no incluye la venta de materiales para la construcción. Los socios se calculan por acciones, partes sociales o aportación, sin contar a quien firma como apoderado de un socio, y los apoderados incluyen al administrador único o a los gerentes (S. de R.L.) con facultades.

**Esquema para la API** (`kyc/ocr/esquemaApi.ts`). Las salidas estructuradas compilan el esquema en una gramática, y cada campo con tipo unión (`anyOf` o `"type": [x, "null"]`) la hace crecer mucho. El acta tenía 24 y el poder 17. La API respondía 400 «The compiled grammar is too large» y el documento quedaba en lectura manual. Ahora `SCHEMAS` sigue siendo la fuente de los tipos y de las reglas, pero la API recibe una versión sin uniones:
- un texto que admite null va como texto, con "" para null;
- un sí/no que admite null va como "si", "no" o "sin_dato";
- un número que admite null va como número, con -1 para null;
- un objeto que admite null va como objeto, y es null si todos sus campos llegan vacíos;
- los enums van como enums de verdad, que la API respeta.

La respuesta se convierte de vuelta (`restaurar`) y se valida con el zod original. Si no pasa, la bitácora guarda el campo que falló. Una prueba vigila que ningún tipo de documento mande uniones. Plan B: si la API rechaza el esquema de todos modos (gramática o esquema demasiado grandes), `extraerDocumento` repite la petición sin formato estricto, con el esquema en las instrucciones, y valida igual.

Cambiar `defaultCatalog.ts` no cambia el catálogo guardado en producción (`config/catalogo`): Legal lo ajusta en Configuración → Expedientes KYC o con «Restaurar de fábrica».

Cada regla es `error` (rojo, se le muestra al concesionario para que corrija) o `aviso` (amarillo, para Legal); Legal puede cambiar el nivel de cada una o apagarla. El concesionario puede enviar con errores si los confirma: la revisión automática se puede equivocar, y quien decide es Legal.

### Legal revisa y aprueba

**Cómo leer un expediente en Firestore.** Cada campo responde una pregunta distinta:
- `estado` es la etapa del proceso: `invitado` → `en_captura` → `en_revision` → `observado` / `aprobado` → `contrato_enviado` → `firmado` (o `contrato_rechazado`, `cancelado`).
- `valido` (true/false) dice si hoy pasa todo. Es true cuando están todos los documentos obligatorios y todos los datos, no hay errores de las reglas y ningún documento está rechazado, en lectura o esperando revisión manual. Los avisos no lo invalidan, porque son para que Legal los vea. Un documento que Legal aprobó ya no cuenta sus errores.
- `motivosInvalido` lista, en palabras, por qué no es válido.
- `resumen` trae los conteos y el `semaforo`: rojo si hay errores o rechazos, amarillo si falta algo o hay avisos, verde si está todo.

Cada documento (`documentos/{slotId}`) también lleva `valido` y `motivosInvalido`: es válido si Legal lo aprobó, o si se leyó y ninguna regla marcó error. La guía campo por campo está en `docs/kyc-firestore.md`. `reevaluarExpediente` recalcula `valido` en cada cambio; los expedientes anteriores lo reciben en la primera vuelta de `kycDiario`.

`/admin/expedientes` (cualquier admin) muestra el semáforo de cada expediente. En el detalle se ve cada documento con lo que se leyó y lo que dijeron las reglas; se aprueba o rechaza con un motivo que el concesionario lee. "Devolver" le manda un correo con lo que hay que corregir y solo le deja reemplazar eso. Al aprobar, los documentos se guardan en la carpeta de la tienda en Drive (`KYC_DRIVE_CARPETA_RAIZ`, una carpeta por tienda con `KYC/` y `Convenio/`); la cuenta de servicio de las funciones necesita acceso de editor a esa carpeta. La carpeta se llama «Tequila» mientras la tienda no tiene folio y «0046 Tequila» con folio; una vez creada se reutiliza por su id y, al asignar el folio, se renombra (nunca se crea otra). Los archivos ya guardados conservan su nombre; los que se guarden después llevan el folio.

### Convenio en ZapSign

La Carátula del convenio se arma con lo capturado y con lo que se leyó del acta y del poder (`kyc/convenio/variables.ts`); Legal la revisa y corrige antes de enviar. Hay dos plantillas DOCX (estándar y MODELO 2.0 con tableta, en `templates/kyc/`), con la Declaratoria de Integridad al final. El documento se crea desde la plantilla con el primer firmante y los demás se agregan después (la API de ZapSign no acepta varios firmantes al crear desde plantilla); firma primero el concesionario y después Aviva. El webhook (`kycZapsignWebhook`, con `Authorization: Bearer <ZAPSIGN_WEBHOOK_SECRET>`) solo dice que algo cambió: el estado se lee siempre de la API, así que es idempotente. Al quedar firmado, el PDF se guarda en Storage y en Drive y se manda por correo. Mientras la cuenta no esté lista, el ambiente "simulado" corre todo el flujo sin llamar a ZapSign.

### Correos, avisos y vencimientos

Los correos al concesionario salen de la cuenta de Google de Paydesk (`correo/enviar.ts`; `Correo` acepta adjuntos para el convenio firmado). Si no salen, queda en la bitácora del expediente y el panel deja copiar el enlace. Los avisos internos van a Slack con tres eventos nuevos: `kyc_expediente_enviado`, `kyc_convenio_firmado` y `kyc_firma_no_completada`. `kycDiario` manda recordatorios a quien no ha terminado y, en los expedientes firmados, detecta documentos por vencer (opinión del SAT, INE) y le reabre al concesionario solo esos.

**Vencimientos antes de la firma.** La opinión de cumplimiento, la constancia y el comprobante de domicilio valen 3 meses, así que pueden vencer mientras se arma el expediente. Hay tres capas. (1) Al subirlo, si al documento le quedan 15 días o menos (`DIAS_POR_VENCER`), el concesionario ve el aviso `por_vencer` en la tarjeta. (2) `kycDiario` revisa a diario los expedientes abiertos (de `invitado` a `contrato_enviado`) con el plazo de «Avisar documentos por vencer» (`expedientes/vigencias.ts`). Lo que vence dentro del plazo queda en `vencimientos`, que el panel muestra como «Documentos por vencer», y se reevalúan los checks. Si el concesionario todavía puede editar, recibe el correo `vence_antes_de_firmar` y el WhatsApp del mismo nombre. Si no, la bitácora le pide a Legal que solicite una versión reciente. Se avisa una vez cuando el documento entra al plazo y otra si de verdad vence (`avisosVigencia`); ese día no sale el recordatorio genérico. (3) Cada documento del catálogo puede traer `comoObtener`: los pasos y un enlace https que el concesionario ve en «Cómo descargar este documento». Ese bloque se abre solo cuando el documento tiene un error, por ejemplo una opinión negativa. De fábrica, la opinión y la constancia traen los pasos del portal del SAT. Un catálogo guardado antes de este cambio los toma de fábrica (`conAyudaDeFabrica`); si Legal los borra, se quedan borrados.

Todo lo que pasa en un expediente queda en `paydesk_kyc_bitacora`; los cambios de configuración, en la bitácora de configuración de siempre.

## Bandeja de WhatsApp

La conversación del equipo de Aviva con las tiendas es por WhatsApp, en una bandeja de Conversaciones de HubSpot (la de tiendas es la `425667072`). En lugar de incrustar HubSpot, Paydesk la muestra como WhatsApp Web en `/admin/bandeja` (cualquier admin): lista de conversaciones con no leídos, chat con palomitas de enviado/entregado/leído, fotos, notas de voz y archivos. HubSpot sigue siendo la fuente de verdad. Código en `functions/src/bandeja/` y `functions/src/http/admin/bandeja.ts`; pantalla en `web/src/pages/admin/BandejaPage.tsx`.

- **Espejo en Firestore** (`paydesk_bandeja_hilos/{threadId}` con `mensajes/{id}`; nadie lo lee desde el navegador). Igual que el bot de redirección del número viejo: un cursor con 2 min de traslape, los hilos con actividad desde ahí (filtro por fecha en la API, con respaldo al listado completo) y de cada uno sus mensajes; los hilos que fallan se reintentan hasta 5 veces. Además de la tarea de cada minuto (`bandejaBot`, ver abajo), se sincroniza mientras alguien tiene la bandeja abierta (la lista pregunta cada 10 s y el chat abierto cada 4 s, solo con la pestaña visible), con un candado en `paydesk_config/bandeja_estado` para que varias personas no multipliquen las llamadas a HubSpot (como mucho una sincronización cada 8 s; un hilo, cada 3 s). La primera vez se traen los últimos 7 días y se dan por leídos.
- **Solo WhatsApp** (canal 1007). El número (cuenta del canal) es opcional: vacío, se muestran todos los de la bandeja y cada respuesta sale por el número de su hilo.
- **Fotos y documentos.** El clip del chat manda una foto (JPG/PNG, 5 MB), un video MP4 (16 MB) o un documento (PDF, Office, texto; 25 MB), con el texto como pie; también se puede pegar una captura. `adminBandejaEnviarArchivo` (onRequest, multipart) lo sube privado al administrador de archivos de HubSpot (carpeta `/paydesk-bandeja`) y lo manda como adjunto `FILE` del mensaje; las reglas están en `revisarArchivo` (bandeja/tipos.ts). Audios no: la API pública de HubSpot no manda notas de voz (sí la pantalla de HubSpot), así que se mandan desde «Abrir en HubSpot».
- **Un remitente compartido.** Todo sale a nombre de un usuario de HubSpot (`A-69489777` por defecto); Paydesk guarda quién de Aviva escribió cada mensaje (`enviadoPor`) y lo muestra en la burbuja. Opcionalmente se firma cada mensaje con «*Nombre:*». Un envío nunca se reintenta solo (podría duplicarse); límite de 60 por persona cada 10 min.
- **Ventana de 24 h.** WhatsApp solo deja mandar texto libre 24 h después del último mensaje de la tienda (Paydesk la cierra 5 min antes). Fuera de la ventana, la API de HubSpot no envía plantillas: «Enviar plantilla» escribe la fecha en una propiedad del contacto (`paydesk_reabrir_whatsapp`) y un **workflow de HubSpot** (reinscripción al cambiar la propiedad) manda la plantilla aprobada. La propiedad y el workflow se crean en HubSpot; los pasos están en Configuración → Bandeja de WhatsApp.
- **Con qué tienda se habla**: la ligada a mano (por contacto, vale para todos sus hilos), la tienda de Paydesk cuyo usuario tiene el correo del contacto, o el expediente KYC con ese correo o teléfono (tiendas que todavía no se dan de alta).
- **Leído** es del equipo, como en un WhatsApp Business compartido: al abrir una conversación queda leída para todos.
- **Cerrar** una conversación solo se puede cuando la tienda lleva 2 días sin escribir (o nunca ha escrito): `cerrarDesde` en bandeja/tipos.ts, revisado en `adminBandejaEstado`; antes, el botón sale deshabilitado y dice cuánto falta.
- **Asistente de expedientes** (`bandeja/bot.ts`; reglas e instrucciones en `botReglas.ts`, llamada a Claude en `botIA.ts`; se prende en Configuración → IA y viene apagado). Contesta con IA (Claude Sonnet o Haiku según Configuración → IA, salida estructurada) a los concesionarios con expediente en curso (conversación ligada al expediente o a la tienda de un expediente), **solo sobre su expediente**: cómo va y qué le falta, qué es cada documento, su enlace, recibir documentos por el chat y pasar con una persona. En cada turno Claude recibe el estado del expediente armado por Paydesk (`textoEstado`: lo que falta, observaciones de lectura, comentario de Legal, datos por capturar), la lista de documentos que se pueden mandar, los últimos mensajes (3 días, 30 como mucho) y las fotos o PDF sin guardar. Contra alucinaciones: las instrucciones le prohíben suponer plazos, fechas, montos o requisitos que no estén en el expediente y contestar lo que no sea del expediente (lo dice y ofrece pasar con una persona); no escribe ligas (pone `[ENLACE]` y Paydesk pone el del expediente; cualquier otra liga se quita en `revisarSalida`); solo puede guardar archivos como documentos de la lista, por número; y el resultado de guardar (si se leyó bien o tiene observaciones) lo dice Paydesk con textos fijos. Los archivos se unen en un PDF y se guardan con `procesarSubida`, igual que desde el formulario. Con Sonnet, si la API rechaza la petición por sus filtros de seguridad, la reintenta con otro modelo (`fallbacks: "default"`; Haiku no tiene ese respaldo). Si Claude falla, se reintenta cada minuto; a la tercera falla seguida se le avisa a la tienda que una persona le contestará y se pausa. Se calla 12 h cuando alguien de Aviva escribe desde Paydesk, 24 h cuando la tienda pide una persona, y cuando alguien lo pausa en la conversación («Pausar asistente»). Lo corre `bandejaBot` cada minuto (que además, con o sin asistente, sincroniza la bandeja aunque nadie la tenga abierta y entrega los avisos de expedientes en espera); el estado de cada conversación (archivos sin guardar, pausa, lo último que decidió y por qué) vive en `paydesk_bandeja_bot/{threadId}`, y solo atiende mensajes posteriores a prenderlo y de las últimas 2 h. La conversación en la bandeja dice si el asistente contesta ahí y, si no, por qué (apagado, sin expediente ligado, expediente no en curso, pausado, falla de Claude). Una conversación sin tienda ni expediente ligado vuelve a buscarlo cada 2 min (no cada 24 h), para cuando el expediente se crea después de que la conversación ya existía. Lo que contesta queda en la conversación como «Asistente de Aviva» y lo que guarda, en la bitácora del expediente.
- **Permisos** del private app (`HUBSPOT_PRIVATE_APP_TOKEN`): `conversations.read`, `conversations.write`, `crm.objects.contacts.read`, `crm.objects.contacts.write` (esta última solo para la plantilla) y `files` (para mandar fotos y documentos). El remitente necesita acceso a la bandeja.

## Seguridad: límites de solicitudes y App Check

- **Límites** (`auth/rateLimit.ts`, ventana fija en `paydesk_rate`): subidas 30/h por persona (cada una cuesta una llamada a Claude), validar vale 60 y confirmar disposición 30 cada 10 min por persona, ligas de archivos 120 cada 10 min. La página pública del vale **no** se limita por IP: detrás del balanceador de Google la IP sale de un encabezado que el cliente puede inventar. La protegen el token (128 bits, no se puede adivinar) y App Check. Los documentos traen `expira`: conviene activar una política TTL de Firestore sobre ese campo para que se borren solos.
- **App Check** (`auth/appCheck.ts`): comprueba que las llamadas de tiendas y la página del vale vienen del sitio de Paydesk. Para activarlo: (1) registrar el sitio en Firebase App Check con reCAPTCHA Enterprise; (2) desplegar el sitio con `VITE_APP_CHECK_SITE_KEY`; (3) ya con eso en producción, poner `APP_CHECK_ENFORCE=true` en `functions/.env` y desplegar funciones. Hacerlo en otro orden deja fuera a todas las tiendas.

## Pruebas y CI

`npm test` corre las pruebas de `functions/test` y `web/test` (Vitest): reglas de verificación, roles, límites, migración de ligas, avisos, recordatorios, métricas, etapas configurables, preparación de fotos y la medición de uso (eventos, qué se graba, embudos y toques de frustración). `npm run typecheck` revisa tipos de ambos. `.github/workflows/ci.yml` corre tipos, pruebas y build en cada PR y en cada push a `main`.

## Pendientes conocidos

- Diccionario de campos real — se puede capturar desde `/admin/diccionario` o en `config/fields.ts`. Incluye el nombre interno de la propiedad "Kiosco". Las cuatro del vale ya están mapeadas (`id_codigo_paydesk` hay que crearla en HubSpot como texto de una línea).
- Crear el workflow de HubSpot que manda la liga del vale por WhatsApp cuando `id_codigo_paydesk` se llena (botón con URL `…/vale/{{1}}`), y confirmar a qué teléfono del cliente le llega.
- Crear el workflow que mueve el deal a la etapa de disposición cuando `codigo_paydesk_estatus` pasa a `Utilizado`. Paydesk ya no lo necesita para su columna (ver "Fecha de disposición"), pero sin él la etapa en HubSpot queda atrás de la realidad.
- Después de desplegar la fecha de disposición de Paydesk: en `/admin/etapas` → "Fecha de disposición del crédito", elegir el origen y "Guardar y recalcular" una vez, para que los deals existentes dejen de mostrar la fecha de la etapa de HubSpot.
- Catálogo de nombres reales de tienda: se puede capturar tienda por tienda en `/admin/tiendas`. Si Aviva tiene el catálogo de códigos (`TEQ`, `TEO`, `FER`…) → nombres, vale la pena un import masivo en vez de 481 ediciones a mano.
- Confirmar con el admin de HubSpot si un deal puede tener más de un Kiosco marcado (hoy se toma el primero y se loguea el caso).
- Crear las cuentas de admin y otorgarles el claim `admin` (ver "Alta de administradores") y revisar el rol de cada una (ver "Roles de administrador").
- Habilitar el proveedor Google en Firebase Console (Authentication → Sign-in method) — el botón "Continuar con Google" no funciona hasta activarlo en el proyecto.
- **Corte operativo del reemplazo de NIP por correo/contraseña**: el acceso viejo (código + NIP) quedó retirado por completo, así que ninguna tienda puede entrar hasta que un admin le invite al menos un correo desde `/admin/tiendas`. Falta correr ese alta inicial para las tiendas que ya estaban activas.
- Revisar la plantilla del correo que envía `sendPasswordResetEmail` (Firebase Console → Authentication → Templates) — hoy es la genérica de Firebase; vale la pena personalizarla con la marca de Aviva ya que es el único correo que recibe una tienda invitada.
- Confirmar pipeline/stage IDs de HubSpot (`HUBSPOT_PIPELINE` en `fields.ts`).
- Provisionar el private app de HubSpot dedicado (scopes: lectura/escritura de deals y files).
- Secretos de funciones antes de desplegar: `ANTHROPIC_API_KEY` y `SLACK_BOT_TOKEN` (`firebase functions:secrets:set ...`). Sin ellos el despliegue falla.
- Correr una vez "Migrar ligas y verificaciones" en `/admin/estado` después de desplegar.
- Calibrar la verificación con documentos reales (`functions/scripts/calibrar.ts`) antes de confiar en ella.
- Activar App Check en el orden descrito en "Seguridad", y una política TTL sobre `paydesk_rate.expira`.
- Habilitar Cloud Scheduler en el proyecto (lo usan las tareas programadas; el primer despliegue lo pide).
- Dominio propio (`pay.avivacredito.com`) y proyecto Firebase separado del resto de Aviva. Mientras no exista, las ligas usan `https://<projectId>.web.app`, que sí resuelve; `PAYDESK_BASE_URL` lo sobrescribe el día que el dominio apunte a Hosting. **Ojo:** la liga del vale se congela en HubSpot al emitirse, así que los vales emitidos con una base vieja siguen apuntando ahí — hay que reemitirlos desde `/admin/vales`.
