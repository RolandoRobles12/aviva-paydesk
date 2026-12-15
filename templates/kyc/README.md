# Plantillas del convenio para ZapSign

Dos plantillas DOCX, generadas a partir de «Convenio Aviva Construrama NDA y Anexos MODELO2.0 (equipo tablet)» (Drive, versión del 17 nov 2026):

| Archivo | Modelo | Diferencia |
|---|---|---|
| `convenio-estandar.docx` | Estándar | Sin la cláusula de la tableta ni el programa Merchand Fee. Título «AVIVA TU CASA». |
| `convenio-tablet.docx` | MODELO 2.0 (equipo tablet) | Igual al documento de Drive. |

La Declaratoria de Integridad y Licitud de Recursos ya viene al final del convenio, así que se firma en el mismo sobre.

**Antes de subirlas a ZapSign, el Head de Legal debe revisarlas.** Solo se cambiaron los datos que se llenaban a mano; el texto legal es el de Drive.

## Variables

ZapSign reemplaza cada `{{VARIABLE}}` con el valor que manda el sistema (`functions/src/kyc/convenio/variables.ts`). Legal ve y puede corregir todos los valores en la pestaña **Convenio** del expediente antes de enviar.

| Variable | Dónde aparece | De dónde sale |
|---|---|---|
| `{{NOMBRE_CONCESIONARIO}}` | Carátula 1, Declaratoria | Razón social (persona moral) o nombre del titular |
| `{{REPRESENTANTES}}` | Carátula 2 | Representantes capturados («A y B» si son mancomunados) |
| `{{DATOS_CONSTITUCION}}` | Carátula 3 | Leído del acta: escritura, fecha, notario, notaría e inscripción en el RPP |
| `{{DATOS_PODER}}` | Carátula 4 | Leído del poder: escritura, apoderados y facultades |
| `{{RFC}}` | Carátula 5, Declaratoria | RFC capturado (validado contra la constancia y la opinión) |
| `{{DOMICILIO_CORREO}}` | Carátula 6 | Domicilio fiscal y correo de notificaciones |
| `{{ESTABLECIMIENTOS}}` | Carátula 7 | Tienda y dirección, más la licencia de funcionamiento si se subió |
| `{{CUENTA_DISPERSION}}` | Carátula 8 | Banco, CLABE y titular |
| `{{FECHA_ALTA}}` | Carátula 9, Declaratoria | Fecha de envío a firma |
| `{{FIRMANTES}}` | Bloque de firmas, Declaratoria | Nombres de quienes firman por el concesionario |
| `{{CARACTER_PROPIO}}` / `{{CARACTER_REPRESENTANTE}}` | Declaratoria | «X» en la casilla que corresponde |
| `{{LUGAR_FIRMA}}` | Declaratoria | Municipio y estado del concesionario |

## Cómo subirlas a ZapSign

1. En ZapSign: **Modelos → Crear modelo → DOCX** y sube cada archivo.
2. ZapSign detecta las variables. Configura el primer firmante (correo y autenticación). Los demás firmantes los agrega el sistema.
3. Copia el ID (token) de cada modelo en **Configuración → Expedientes KYC → Convenio y firmantes** del panel.

ZapSign recomienda evitar tablas en las plantillas DOCX. La Carátula es una tabla: revisa en el modo sandbox que el PDF generado se vea bien antes de pasar a producción.

## Regenerarlas

Si Legal cambia el convenio en Drive, se puede regenerar con `scripts/generar-plantillas-kyc.py`, o editar el DOCX a mano y dejar las variables tal cual (mayúsculas, sin espacios dentro de las llaves).

El renglón de la cuenta para pagar la tableta («…mismos que serán pagados a través de la cuenta:») se dejó como está en el modelo tablet. Se resolverá en la siguiente etapa.
