# Genera templates/convenio-estandar.docx y convenio-tablet.docx a partir del DOCX
# "Convenio Aviva Construrama NDA y Anexos MODELO2.0 (equipo tablet)" ya llenado de ejemplo:
# reemplaza la Carátula y los datos de la Declaratoria por {{VARIABLES}} y, para el estándar,
# quita la cláusula de la tableta. Uso: python3 scripts/generar-plantillas.py modelo2.docx templates
# Requiere python-docx. Si el ejemplo de Drive cambia de tienda, ajusta NOMBRE y RAZON.
import sys, re, copy
from docx import Document

src, out_dir = sys.argv[1], sys.argv[2]
CARATULA = {1: 'NOMBRE_CONCESIONARIO', 2: 'REPRESENTANTES', 3: 'DATOS_CONSTITUCION', 4: 'DATOS_PODER', 5: 'RFC', 6: 'DOMICILIO_CORREO', 7: 'ESTABLECIMIENTOS', 8: 'CUENTA_DISPERSION', 9: 'FECHA_ALTA'}
NOMBRE = 'María Isabel Godínez Pineda'
RAZON = 'CORPORATIVO COMERCIAL DE CEMENTOS Y DERIVADOS TEOTIHUACAN, S. DE R.L. DE C.V.'

def set_text(par, text):
    runs = par.runs
    if not runs:
        par.add_run(text); return
    runs[0].text = text
    for r in runs[1:]:
        r.text = ''

def all_paragraphs(doc):
    for p in doc.paragraphs: yield p
    for t in doc.tables:
        for row in t.rows:
            for cell in row.cells:
                for p in cell.paragraphs: yield p

def build(tablet):
    doc = Document(src)
    log = []
    # 1. Carátula
    tabla = next(t for t in doc.tables if any('Concepto' in c.text for c in t.rows[0].cells))
    for row in tabla.rows[1:]:
        num = row.cells[0].text.strip()
        if num.isdigit() and int(num) in CARATULA:
            cell = row.cells[2]
            ps = cell.paragraphs
            set_text(ps[0], '{{%s}}' % CARATULA[int(num)])
            for p in ps[1:]: set_text(p, '')
            log.append('caratula %s' % num)
    # 2. Paragraph replacements
    for p in all_paragraphs(doc):
        t = p.text
        n = t
        if 'Quien suscribe,' in t and NOMBRE in t:
            n = n.replace(NOMBRE, '{{FIRMANTES}}').replace(RAZON, '{{NOMBRE_CONCESIONARIO}}')
        elif t.strip().startswith('Lugar y fecha:'):
            n = 'Lugar y fecha: {{LUGAR_FIRMA}}, {{FECHA_ALTA}}'
        elif t.strip().startswith('Nombre / Razón Social:'):
            n = 'Nombre / Razón Social: {{NOMBRE_CONCESIONARIO}}'
        elif t.strip().startswith('RFC:'):
            n = 'RFC: {{RFC}}'
        elif t.strip().startswith('Nombre del firmante:'):
            n = 'Nombre del firmante: {{FIRMANTES}}'
        elif 'Persona física por propio derecho' in t and 'Representante legal' in t:
            n = re.sub(r'\[\s*X?\s*\]\s*Persona física', '[ {{CARACTER_PROPIO}} ] Persona física', n)
            n = re.sub(r'\[\s*X?\s*\]\s*Representante legal', '[ {{CARACTER_REPRESENTANTE}} ] Representante legal', n)
        elif re.match(r'^\[\s*X?\s*\]\s*Persona física', t.strip()):
            n = '[ {{CARACTER_PROPIO}} ] Persona física por propio derecho'
        elif re.match(r'^\[\s*X?\s*\]\s*Representante legal', t.strip()):
            n = '[ {{CARACTER_REPRESENTANTE}} ] Representante legal'
        elif t.strip() == NOMBRE:
            n = '{{FIRMANTES}}'
        elif NOMBRE in t:
            n = n.replace(NOMBRE, '{{FIRMANTES}}')
        if RAZON in n:
            n = n.replace(RAZON, '{{NOMBRE_CONCESIONARIO}}')
        if n != t:
            set_text(p, n)
            log.append('par: %s' % n[:70])
    # 3. Standard model: drop the tablet / Merchand Fee block and the title suffix.
    if not tablet:
        body = list(doc.paragraphs)
        start = next(i for i, p in enumerate(body) if p.text.startswith('Es su voluntad colaborar bajo el esquema de adquisición de tableta'))
        end = next(i for i, p in enumerate(body) if 'podrá retirar al promotor dedicado' in p.text)
        for p in body[start:end + 1]:
            p._element.getparent().remove(p._element)
        log.append('removed %d tablet paragraphs' % (end - start + 1))
        for p in doc.paragraphs:
            if p.text.strip() == 'AVIVA TU CASA (MARCHAND LED)':
                set_text(p, 'AVIVA TU CASA')
                log.append('title')
    # 4. Leftovers that look like store data
    for p in all_paragraphs(doc):
        if re.search(r'Godínez|TEOTIHUACAN|CCC120607193', p.text, re.I):
            log.append('LEFTOVER: ' + p.text[:100])
    name = 'convenio-tablet.docx' if tablet else 'convenio-estandar.docx'
    doc.save(f'{out_dir}/{name}')
    return log

for tablet in (True, False):
    print('==', 'tablet' if tablet else 'estandar')
    for l in build(tablet): print(' ', l)
