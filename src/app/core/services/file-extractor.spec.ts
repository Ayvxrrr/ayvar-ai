import { strToU8, zipSync } from 'fflate';
import { MAX_FILE_TEXT_CHARS, formatFileSize, isSupportedImage, prepareDocument } from './file-extractor';

function fileFromBytes(bytes: Uint8Array, name: string, type: string): File {
  const buffer = new ArrayBuffer(bytes.length);
  new Uint8Array(buffer).set(bytes);
  return new File([buffer], name, { type });
}

function textFile(content: string, name: string, type: string): File {
  return new File([content], name, { type });
}

describe('Document extraction', () => {
  it('extracts plain text and normalizes line endings', async () => {
    const result = await prepareDocument(textFile('  Hola\r\nmundo  ', 'notas.txt', 'text/plain'));
    expect(result).toMatchObject({ name: 'notas.txt', mimeType: 'text/plain', text: 'Hola\nmundo' });
    expect(result.data).toBeUndefined();
    expect(result.truncated).toBeUndefined();
  });

  it('truncates very long text files and marks them as truncated', async () => {
    const result = await prepareDocument(textFile('a'.repeat(MAX_FILE_TEXT_CHARS + 50), 'libro.md', 'text/markdown'));
    expect(result.truncated).toBe(true);
    expect(result.text).toHaveLength(MAX_FILE_TEXT_CHARS);
    expect(result.text).toContain('recortado');
  });

  it('keeps valid PDFs as base64 and rejects invalid PDFs', async () => {
    const pdf = '%PDF-1.4\n1 0 obj\n<<>>\nendobj\n';
    const result = await prepareDocument(textFile(pdf, 'informe.pdf', 'application/pdf'));
    expect(result.mimeType).toBe('application/pdf');
    expect(result.text).toBeUndefined();
    expect(atob(result.data!)).toBe(pdf);
    await expect(prepareDocument(textFile('no es un pdf', 'falso.pdf', 'application/pdf'))).rejects.toThrow('no es un PDF válido');
  });

  it('extracts paragraphs and tables from Word documents', async () => {
    const docx = zipSync({
      'word/document.xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
        <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
          <w:p><w:r><w:t>Hola</w:t></w:r><w:r><w:t xml:space="preserve"> mundo</w:t></w:r></w:p>
          <w:p><w:r><w:t>Segunda línea</w:t></w:r></w:p>
          <w:tbl><w:tr><w:tc><w:p><w:r><w:t>Celda A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Celda B</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
        </w:body></w:document>`),
    });
    const result = await prepareDocument(fileFromBytes(docx, 'acta.docx', ''));
    expect(result.name).toBe('acta.docx');
    expect(result.mimeType).toContain('wordprocessingml.document');
    expect(result.text).toContain('Hola mundo');
    expect(result.text).toContain('Segunda línea');
    expect(result.text).toContain('Celda A');
    expect(result.text).toContain('Celda B');
  });

  it('extracts named sheets, shared strings and cell coordinates from Excel files', async () => {
    const xlsx = zipSync({
      'xl/workbook.xml': strToU8(`<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Ventas" sheetId="1" r:id="rId1"/></sheets></workbook>`),
      'xl/_rels/workbook.xml.rels': strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
      'xl/sharedStrings.xml': strToU8(`<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>Producto</t></si><si><t>Importe</t></si><si><t>Manzana</t></si></sst>`),
      'xl/worksheets/sheet1.xml': strToU8(`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
        <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
        <row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>3.5</v></c></row>
        <row r="3"><c r="A3" t="inlineStr"><is><t>Pera</t></is></c><c r="C3"><v>7</v></c></row>
      </sheetData></worksheet>`),
    });
    const result = await prepareDocument(fileFromBytes(xlsx, 'ventas.xlsx', ''));
    expect(result.text).toContain('## Hoja: Ventas');
    expect(result.text).toContain('Producto\tImporte');
    expect(result.text).toContain('Manzana\t3.5');
    expect(result.text).toContain('Pera\t\t7');
  });

  it('extracts slide text in slide order from PowerPoint files', async () => {
    const slide = (text: string) => strToU8(`<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:bodyPr/><a:p><a:r><a:t>${text}</a:t></a:r></a:p><a:p><a:r><a:t>Segunda línea</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`);
    const pptx = zipSync({ 'ppt/slides/slide2.xml': slide('Final'), 'ppt/slides/slide1.xml': slide('Portada') });
    const result = await prepareDocument(fileFromBytes(pptx, 'charla.pptx', ''));
    expect(result.text!.indexOf('## Diapositiva 1')).toBeLessThan(result.text!.indexOf('## Diapositiva 2'));
    expect(result.text).toContain('Portada');
    expect(result.text).toContain('Final');
  });

  it('extracts text from OpenDocument files and ignores binary content disguised as text', async () => {
    const odt = zipSync({
      'content.xml': strToU8(`<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0">
        <office:body><office:text><text:p>Hola<text:s text:c="2"/>mundo</text:p>
        <table:table><table:table-row><table:table-cell><text:p>Celda A</text:p></table:table-cell><table:table-cell><text:p>Celda B</text:p></table:table-cell></table:table-row></table:table>
        </office:text></office:body></office:document-content>`),
    });
    const result = await prepareDocument(fileFromBytes(odt, 'carta.odt', ''));
    expect(result.text).toContain('Hola  mundo');
    expect(result.text).toContain('Celda A');
    expect(result.text).toContain('Celda B');

    const binary = new Uint8Array(64).fill(0);
    await expect(prepareDocument(fileFromBytes(binary, 'binario.txt', 'text/plain'))).rejects.toThrow('no parece un archivo de texto legible');
  });

  it('rejects unsupported binary formats with a helpful message', async () => {
    await expect(prepareDocument(textFile('MZ', 'programa.exe', 'application/octet-stream'))).rejects.toThrow('Formato no compatible');
  });

  it('recognizes image files by MIME type or extension and formats sizes', () => {
    expect(isSupportedImage(textFile('x', 'foto.png', ''))).toBe(true);
    expect(isSupportedImage(textFile('x', 'foto.webp', 'application/octet-stream'))).toBe(true);
    expect(isSupportedImage(textFile('x', 'documento.pdf', 'application/pdf'))).toBe(false);
    expect(formatFileSize(2048)).toBe('2 KB');
    expect(formatFileSize(1_572_864)).toBe('1,5 MB');
  });
});
