# Expedientes KYC en Firestore

Cómo están guardados los expedientes y qué responde cada campo. Nadie escribe aquí a mano: el concesionario pasa por las funciones públicas con su enlace y Legal por el panel. Todo lo derivado (checks, resumen, `valido`) lo recalcula `reevaluarExpediente` en cada cambio.

```
paydesk_kyc_expedientes/{expedienteId}        ← un expediente por tienda
└── documentos/{slotId}                       ← un documento por archivo requerido
paydesk_kyc_bitacora/{id}                     ← qué pasó y quién lo hizo (campo expedienteId)
paydesk_config/kyc_catalogo, kyc_reglas…      ← lo que Legal configura (preguntas, documentos, reglas)
```

## El expediente (`paydesk_kyc_expedientes/{id}`)

| Pregunta | Campos |
|---|---|
| ¿En qué etapa va? | `estado`: `invitado` → `en_captura` → `en_revision` → `observado` / `aprobado` → `contrato_enviado` → `firmado` (o `contrato_rechazado`, `cancelado`) |
| ¿Es válido hoy? | `valido` (true/false) y `motivosInvalido` (por qué no, en palabras) |
| ¿Cómo va, en números? | `resumen`: obligatorios listos de cuántos, documentos y datos que faltan, errores, avisos, en lectura, y `semaforo` (rojo: errores o rechazos; amarillo: falta algo o hay avisos; verde: todo) |
| ¿Quién es? | `tipoPersona` (PF, PFAE, PM), `contacto` (quien recibe el enlace), `nombreTienda`, `numeroTienda` (folio), `concesionarioId` (la tienda en Paydesk, al darla de alta), `hubspotContactoId` |
| ¿Qué capturó? | `respuestas`: los datos del formulario, por id de pregunta (rfc, razon_social, clabe, propietarios_reales…) |
| ¿Qué se llenó solo? | `autollenado`: por pregunta, el valor que se tomó de un documento, de cuál (`documento`, `slotId`) y con qué prioridad. Si el concesionario lo cambia, manda lo de `respuestas` |
| ¿Qué dicen las reglas de sus datos? | `checks`: reglas sobre las respuestas (RFC con formato válido, CLABE válida…), cada una con `nivel` (`error`, `aviso`, `ok`, `info`) y si la ve el concesionario (`paraConcesionario`) |
| ¿Su enlace sirve? | `formToken` (el enlace es `/expediente/{formToken}`) y `tokenVenceEl` (la fecha límite del correo de invitación) |
| ¿Qué dijo Legal? | `comentarioLegal`, `slotsObservados` (los documentos que devolvió) |
| ¿Algo por vencer? | `vencimientos` (documentos que vencen dentro del plazo de aviso), `avisosVigencia` (avisos ya mandados) |
| ¿Y el convenio? | `modelo` (estándar o tablet), `contrato` (variables, ZapSign, fechas de envío y firma) |
| Fechas | `creadoEl`, `creadoPor`, `actualizadoEl` |

## Cada documento (`…/documentos/{slotId}`)

El `slotId` es el id del documento del catálogo (`acta_constitutiva`, `comprobante_bancario`…). En los documentos de varias personas lleva además el número de persona: `ine_propietario__0`, `ine_propietario__1`…

| Pregunta | Campos |
|---|---|
| ¿Qué documento es? | `documentoId` (del catálogo), `personaNombre` si es de una persona |
| ¿Es válido? | `valido` (true/false) y `motivosInvalido`. Es válido si Legal lo aprobó, o si se leyó y ninguna regla marcó error. Los avisos no lo invalidan |
| ¿En qué va? | `estado`: `procesando` (se está leyendo) → `leido`, o `lectura_manual` (no se pudo leer en automático: lo revisa Legal); después `aprobado` o `rechazado` por Legal |
| ¿Qué se leyó? | `ocr.extraido`: los datos que Claude leyó del archivo; `ocr.error` si no se pudo leer |
| ¿Qué dicen las reglas? | `checks`: cada regla con su `nivel` y `mensaje` (por ejemplo `opinion_cumplimiento.antiguedad`) |
| ¿Qué decidió Legal? | `revision`: decisión, motivo, quién y cuándo |
| El archivo | `archivo` (ruta en Storage, nombre, tamaño, cuándo se subió), `archivosAnteriores` (los reemplazados), `driveArchivoId` (copia en Drive al aprobar) |

## Válido vs. semáforo

- `valido` es la respuesta de sí o no: ¿se puede dar por bueno hoy, sin que nadie revise nada más?
- `semaforo` es más fino: un expediente amarillo puede ser válido (solo tiene avisos para Legal) o no (le falta algo).
- Un expediente es válido cuando todos sus documentos aplicables son válidos, no falta ningún documento obligatorio ni dato, y sus propias reglas no marcan errores.
