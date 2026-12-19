import { unzipSync } from 'fflate';
import { MessageFile } from './interfaces/chat.interface';

export const MAX_FILES = 4;
export const MAX_FILE_TEXT_CHARS = 120_000;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_PDF_BYTES = 2_500_000;
const MAX_TEXT_SOURCE_BYTES = 6 * 1024 * 1024;
const MAX_UNZIPPED_BYTES = 40 * 1024 * 1024;
const MAX_FILE_NAME_CHARS = 180;
const MAX_UNZIPPED_ENTRY_BYTES = 25 * 1024 * 1024;

const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif']);
const WORD_EXTENSIONS = new Set(['docx', 'docm', 'dotx', 'dotm']);
const SHEET_EXTENSIONS = new Set(['xlsx', 'xlsm', 'xltx', 'xltm']);
const SLIDE_EXTENSIONS = new Set(['pptx', 'ppsm', 'ppsx', 'potx', 'potm']);
const ODF_EXTENSIONS = new Set(['odt', 'ods', 'odp']);
const TEXT_EXTENSIONS = new Set([
  'txt', 'text', 'md', 'markdown', 'mdx', 'csv', 'tsv', 'json', 'jsonl', 'ndjson', 'xml', 'yaml', 'yml',
  'toml', 'ini', 'cfg', 'conf', 'properties', 'log', 'html', 'htm', 'xhtml', 'css', 'scss', 'sass', 'less',
  'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'vue', 'svelte', 'py', 'pyw', 'java', 'c', 'h', 'cc', 'cpp', 'cxx',
  'hpp', 'hh', 'cs', 'go', 'rs', 'rb', 'php', 'swift', 'kt', 'kts', 'scala', 'dart', 'lua', 'pl', 'r', 'sh',
  'bash', 'zsh', 'fish', 'ps1', 'bat', 'cmd', 'sql', 'graphql', 'gql', 'tex', 'srt', 'vtt', 'svg', 'asm',
]);
const SPECIAL_TEXT_NAMES = new Set(['dockerfile', 'makefile', 'readme', 'license', 'licence', 'procfile', '.gitignore', '.editorconfig', '.npmrc']);
const TEXT_MIME_BY_EXTENSION: Record<string, string> = {
  txt: 'text/plain', text: 'text/plain', md: 'text/markdown', markdown: 'text/markdown', mdx: 'text/markdown',
  csv: 'text/csv', tsv: 'text/tab-separated-values', json: 'application/json', jsonl: 'application/x-ndjson',
  ndjson: 'application/x-ndjson', xml: 'application/xml', yaml: 'application/yaml', yml: 'application/yaml',
  toml: 'application/toml', html: 'text/html', htm: 'text/html', xhtml: 'application/xhtml+xml', css: 'text/css',
  scss: 'text/x-scss', sass: 'text/x-sass', less: 'text/x-less', js: 'text/javascript', mjs: 'text/javascript',
  cjs: 'text/javascript', jsx: 'text/jsx', ts: 'text/typescript', tsx: 'text/tsx', vue: 'text/x-vue', svelte: 'text/x-svelte',
  py: 'text/x-python', pyw: 'text/x-python', java: 'text/x-java-source', c: 'text/x-c', h: 'text/x-c',
  cc: 'text/x-c++', cpp: 'text/x-c++', cxx: 'text/x-c++', hpp: 'text/x-c++', hh: 'text/x-c++', cs: 'text/x-csharp',
  go: 'text/x-go', rs: 'text/x-rust', rb: 'text/x-ruby', php: 'application/x-httpd-php', swift: 'text/x-swift',
  kt: 'text/x-kotlin', kts: 'text/x-kotlin', scala: 'text/x-scala', dart: 'application/vnd.dart', lua: 'text/x-lua',
  pl: 'text/x-perl', r: 'text/x-r', sh: 'application/x-sh', bash: 'application/x-sh', zsh: 'application/x-sh',
  fish: 'application/x-sh', ps1: 'text/x-powershell', bat: 'text/x-bat', cmd: 'text/x-bat', sql: 'application/sql',
  graphql: 'application/graphql', gql: 'application/graphql', tex: 'text/x-tex', svg: 'image/svg+xml',
};
const DOCUMENT_MIMES: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  docm: 'application/vnd.ms-word.document.macroEnabled.12',
  dotx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.template',
  dotm: 'application/vnd.ms-word.template.macroEnabled.12',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.12',
  xltx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.template',
  xltm: 'application/vnd.ms-excel.template.macroEnabled.12',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ppsm: 'application/vnd.ms-powerpoint.slideshow.macroEnabled.12',
  ppsx: 'application/vnd.openxmlformats-officedocument.presentationml.slideshow',
  potx: 'application/vnd.openxmlformats-officedocument.presentationml.template',
  potm: 'application/vnd.ms-powerpoint.template.macroEnabled.12',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
};
const MIME_PATTERN = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i;

export const DOCUMENT_ACCEPT = [
  ...Object.keys(DOCUMENT_MIMES),
  ...TEXT_EXTENSIONS,
  ...Array.from(SPECIAL_TEXT_NAMES).filter(name => name.startsWith('.')),
].map(ext => ext.startsWith('.') ? ext : `.${ext}`).join(',');

export function isSupportedImage(file: File): boolean {
  const mimeType = (file.type || '').toLowerCase();
  return ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(mimeType) || IMAGE_EXTENSIONS.has(extensionOf(file.name));
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return 'Archivo';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

export async function prepareDocument(file: File): Promise<MessageFile> {
  const name = cleanFileName(file.name);
  const ext = extensionOf(name);
  const mimeType = (file.type || '').toLowerCase().split(';')[0].trim();

  if (ext === 'pdf' || mimeType === 'application/pdf') {
    if (file.size === 0) throw new Error(`"${name}" está vacío.`);
    if (file.size > MAX_PDF_BYTES) throw new Error(`"${name}" supera el tamaño máximo de 2,5 MB para PDF.`);
    const bytes = await readFileBytes(file);
    if (!isPdf(bytes)) throw new Error(`"${name}" no es un PDF válido.`);
    return { name, mimeType: 'application/pdf', size: file.size, data: bytesToBase64(bytes) };
  }

  if (WORD_EXTENSIONS.has(ext) || SHEET_EXTENSIONS.has(ext) || SLIDE_EXTENSIONS.has(ext) || ODF_EXTENSIONS.has(ext)) {
    if (file.size === 0) throw new Error(`"${name}" está vacío.`);
    if (file.size > MAX_FILE_BYTES) throw new Error(`"${name}" supera el tamaño máximo de 10 MB.`);
    const bytes = await readFileBytes(file);
    let extracted = '';
    try {
      if (WORD_EXTENSIONS.has(ext)) extracted = extractWord(bytes);
      else if (SHEET_EXTENSIONS.has(ext)) extracted = extractSpreadsheet(bytes);
      else if (SLIDE_EXTENSIONS.has(ext)) extracted = extractSlides(bytes);
      else extracted = extractOpenDocument(bytes);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('No se pudo')) throw error;
      throw new Error(`No se pudo leer "${name}". Comprueba que el documento no esté dañado.`);
    }
    return textFile(name, DOCUMENT_MIMES[ext], file.size, extracted);
  }

  const isText = TEXT_EXTENSIONS.has(ext)
    || SPECIAL_TEXT_NAMES.has(name.toLowerCase())
    || mimeType.startsWith('text/')
    || ['application/json', 'application/xml', 'application/javascript', 'application/x-javascript', 'application/yaml', 'application/x-yaml', 'image/svg+xml'].includes(mimeType);
  if (isText) {
    if (file.size === 0) throw new Error(`"${name}" está vacío.`);
    if (file.size > MAX_TEXT_SOURCE_BYTES) throw new Error(`"${name}" supera el tamaño máximo de 6 MB para archivos de texto.`);
    const bytes = await readFileBytes(file);
    const decoded = decodeText(bytes);
    if (decoded === null) throw new Error(`"${name}" no parece un archivo de texto legible.`);
    const resolvedMime = TEXT_MIME_BY_EXTENSION[ext] || (MIME_PATTERN.test(mimeType) ? mimeType : 'text/plain');
    return textFile(name, resolvedMime, file.size, decoded);
  }

  throw new Error(`Formato no compatible con "${name}". Usa PDF, Word (.docx), Excel (.xlsx), PowerPoint (.pptx), OpenDocument, texto o código.`);
}

function readFileBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === 'function') {
    return file.arrayBuffer().then(buffer => new Uint8Array(buffer));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error || new Error('No se pudo leer el archivo.'));
    reader.readAsArrayBuffer(file);
  });
}

function cleanFileName(value: string): string {
  const cleaned = (value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/^.*[\\/]/, '').trim();
  return (cleaned || 'Archivo').slice(0, MAX_FILE_NAME_CHARS);
}

function extensionOf(name: string): string {
  const index = name.lastIndexOf('.');
  return index > 0 ? name.slice(index + 1).toLowerCase() : '';
}

function textFile(name: string, mimeType: string, size: number, rawText: string): MessageFile {
  const normalized = rawText.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '').replace(/\u0000/g, '').trim();
  if (!normalized) throw new Error(`"${name}" no contiene texto legible.`);
  const suffix = '\n\n[Nota: el contenido de este archivo fue recortado porque supera el límite de 120 000 caracteres.]';
  const truncated = normalized.length > MAX_FILE_TEXT_CHARS;
  const text = truncated ? normalized.slice(0, MAX_FILE_TEXT_CHARS - suffix.length) + suffix : normalized;
  return {
    name,
    mimeType: MIME_PATTERN.test(mimeType) ? mimeType : 'text/plain',
    size,
    text,
    ...(truncated ? { truncated: true } : {}),
  };
}

function decodeText(bytes: Uint8Array): string | null {
  let text: string;
  try {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) text = new TextDecoder('utf-16le').decode(bytes.subarray(2));
    else if (bytes[0] === 0xfe && bytes[1] === 0xff) text = new TextDecoder('utf-16be').decode(bytes.subarray(2));
    else {
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
      catch { text = new TextDecoder('windows-1252').decode(bytes); }
    }
  } catch { return null; }
  const sample = text.slice(0, 4096);
  let suspicious = 0;
  for (let index = 0; index < sample.length; index++) {
    const code = sample.charCodeAt(index);
    if (code === 0 || (code < 9) || (code > 13 && code < 32)) suspicious++;
  }
  if (suspicious > Math.min(20, sample.length * 0.02)) return null;
  return text.trim() ? text : null;
}

function isPdf(bytes: Uint8Array): boolean {
  return bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return btoa(binary);
}

function openDocumentZip(bytes: Uint8Array, allowed: (path: string) => boolean): Record<string, Uint8Array> {
  let total = 0;
  return unzipSync(bytes, {
    filter: entry => {
      if (entry.name.endsWith('/') || !allowed(entry.name) || entry.originalSize > MAX_UNZIPPED_ENTRY_BYTES) return false;
      total += entry.originalSize;
      return total <= MAX_UNZIPPED_BYTES;
    },
  });
}

function findEntry(zip: Record<string, Uint8Array>, path: string): Uint8Array | undefined {
  if (zip[path]) return zip[path];
  const lower = path.toLowerCase();
  const key = Object.keys(zip).find(name => name.toLowerCase() === lower);
  return key ? zip[key] : undefined;
}

function decodeXml(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
}

function parseXml(bytes: Uint8Array): Document {
  const doc = new DOMParser().parseFromString(decodeXml(bytes), 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('No se pudo interpretar el documento.');
  return doc;
}

function cleanExtractedText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+\n/g, '\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractWord(bytes: Uint8Array): string {
  const pattern = /^word\/(document\.xml|header\d*\.xml|footer\d*\.xml|footnotes\.xml|endnotes\.xml|comments\.xml)$/i;
  const zip = openDocumentZip(bytes, path => pattern.test(path));
  const paths = Object.keys(zip).sort((a, b) => {
    const aDocument = /^word\/document\.xml$/i.test(a) ? 0 : 1;
    const bDocument = /^word\/document\.xml$/i.test(b) ? 0 : 1;
    return aDocument - bDocument || a.localeCompare(b);
  });
  if (!paths.length) throw new Error('No se encontró el contenido del documento.');
  let text = '';
  for (const path of paths) {
    const doc = parseXml(zip[path]);
    const walk = (node: Node) => {
      if (node.nodeType !== 1) return;
      const element = node as Element;
      const local = element.localName;
      if (local === 't') { text += element.textContent || ''; return; }
      if (local === 'tab') { text += '\t'; return; }
      if (local === 'br' || local === 'cr') { text += '\n'; return; }
      if (local === 'noBreakHyphen') { text += '-'; return; }
      if (local === 'delText' || local === 'instrText') return;
      for (const child of Array.from(element.childNodes)) walk(child);
      if (local === 'p') text += '\n';
      else if (local === 'tc') text += '\t';
      else if (local === 'tr') text += '\n';
    };
    walk(doc.documentElement);
    text += '\n';
  }
  return cleanExtractedText(text);
}

function elementChildren(node: Node): Element[] {
  return Array.from(node.childNodes).filter((child): child is Element => child.nodeType === 1);
}

function textRuns(node: Node, tagName: string): string {
  let text = '';
  const walk = (current: Node) => {
    if (current.nodeType !== 1) return;
    const element = current as Element;
    if (element.localName === 'rPh') return;
    if (element.localName === tagName) { text += element.textContent || ''; return; }
    for (const child of Array.from(element.childNodes)) walk(child);
  };
  walk(node);
  return text;
}

function columnIndex(reference: string | null, fallback: number): number {
  const letters = reference ? /^([A-Z]+)/i.exec(reference)?.[1]?.toUpperCase() : undefined;
  if (!letters) return fallback;
  let index = 0;
  for (const character of letters) index = index * 26 + (character.charCodeAt(0) - 64);
  return index - 1;
}

function resolveZipTarget(baseFile: string, target: string): string {
  let path = target.replace(/\\/g, '/');
  if (!path.startsWith('/')) {
    const directory = baseFile.includes('/') ? baseFile.slice(0, baseFile.lastIndexOf('/')) : '';
    path = `${directory}/${path}`;
  }
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
}

function extractSpreadsheet(bytes: Uint8Array): string {
  const allowed = (path: string) => /^xl\/(sharedStrings\.xml|workbook\.xml|_rels\/workbook\.xml\.rels|worksheets\/sheet\d+\.xml)$/i.test(path);
  const zip = openDocumentZip(bytes, allowed);
  const sharedXml = findEntry(zip, 'xl/sharedStrings.xml');
  const shared: string[] = [];
  if (sharedXml) {
    const doc = parseXml(sharedXml);
    const walk = (node: Node) => {
      if (node.nodeType !== 1) return;
      const element = node as Element;
      if (element.localName === 'si') { shared.push(textRuns(element, 't')); return; }
      for (const child of Array.from(element.childNodes)) walk(child);
    };
    walk(doc.documentElement);
  }

  const sheets: { name: string; path: string }[] = [];
  const workbook = findEntry(zip, 'xl/workbook.xml');
  const relationships = findEntry(zip, 'xl/_rels/workbook.xml.rels');
  if (workbook && relationships) {
    try {
      const targets = new Map<string, string>();
      const relDoc = parseXml(relationships);
      const collectRelations = (node: Node) => {
        if (node.nodeType !== 1) return;
        const element = node as Element;
        if (element.localName === 'Relationship') {
          const id = element.getAttribute('Id');
          const target = element.getAttribute('Target');
          if (id && target) targets.set(id, resolveZipTarget('xl/workbook.xml', target));
        }
        for (const child of Array.from(element.childNodes)) collectRelations(child);
      };
      collectRelations(relDoc.documentElement);
      const bookDoc = parseXml(workbook);
      const collectSheets = (node: Node) => {
        if (node.nodeType !== 1) return;
        const element = node as Element;
        if (element.localName === 'sheet') {
          const id = element.getAttribute('r:id') || element.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
          const target = id ? targets.get(id) : undefined;
          if (target && findEntry(zip, target)) sheets.push({ name: element.getAttribute('name') || `Hoja ${sheets.length + 1}`, path: target });
        }
        for (const child of Array.from(element.childNodes)) collectSheets(child);
      };
      collectSheets(bookDoc.documentElement);
    } catch {
      sheets.length = 0;
    }
  }
  if (!sheets.length) {
    Object.keys(zip)
      .filter(path => /^xl\/worksheets\/sheet\d+\.xml$/i.test(path))
      .sort((a, b) => Number(/(\d+)\.xml$/i.exec(a)?.[1] || 0) - Number(/(\d+)\.xml$/i.exec(b)?.[1] || 0))
      .forEach((path, index) => sheets.push({ name: `Hoja ${index + 1}`, path }));
  }
  if (!sheets.length) throw new Error('No se encontró contenido en la hoja de cálculo.');

  const sections: string[] = [];
  for (const sheet of sheets) {
    const sheetBytes = findEntry(zip, sheet.path);
    if (!sheetBytes) continue;
    const doc = parseXml(sheetBytes);
    const rows: string[] = [];
    const collectRows = (node: Node) => {
      if (node.nodeType !== 1) return;
      const element = node as Element;
      if (element.localName === 'row') {
        const values: string[] = [];
        for (const cell of elementChildren(element).filter(child => child.localName === 'c')) {
          const index = Math.max(0, columnIndex(cell.getAttribute('r'), values.length));
          while (values.length < index) values.push('');
          const type = cell.getAttribute('t');
          let value = '';
          if (type === 'inlineStr') {
            const inline = elementChildren(cell).find(child => child.localName === 'is');
            value = inline ? textRuns(inline, 't') : '';
          } else {
            const valueNode = Array.from(cell.getElementsByTagName('*')).find(child => child.localName === 'v');
            const raw = valueNode?.textContent || '';
            if (type === 's') value = shared[Number(raw)] ?? '';
            else if (type === 'b') value = raw === '1' ? 'VERDADERO' : 'FALSO';
            else value = raw;
          }
          values[index] = value.replace(/[\t\r\n]+/g, ' ');
        }
        while (values.length && !values[values.length - 1]) values.pop();
        if (values.some(value => value.trim())) rows.push(values.join('\t'));
        return;
      }
      for (const child of Array.from(element.childNodes)) collectRows(child);
    };
    collectRows(doc.documentElement);
    if (rows.length) sections.push(`## Hoja: ${sheet.name}\n${rows.join('\n')}`);
  }
  if (!sections.length) throw new Error('No se encontró contenido en la hoja de cálculo.');
  return cleanExtractedText(sections.join('\n\n'));
}

function extractSlides(bytes: Uint8Array): string {
  const zip = openDocumentZip(bytes, path => /^ppt\/slides\/slide\d+\.xml$/i.test(path));
  const paths = Object.keys(zip)
    .filter(path => /^ppt\/slides\/slide\d+\.xml$/i.test(path))
    .sort((a, b) => Number(/(\d+)\.xml$/i.exec(a)?.[1] || 0) - Number(/(\d+)\.xml$/i.exec(b)?.[1] || 0));
  if (!paths.length) throw new Error('No se encontraron diapositivas con texto.');
  const slides = paths.map((path, index) => {
    const doc = parseXml(zip[path]);
    let text = '';
    const walk = (node: Node) => {
      if (node.nodeType !== 1) return;
      const element = node as Element;
      const local = element.localName;
      if (local === 't') { text += element.textContent || ''; return; }
      if (local === 'br') { text += '\n'; return; }
      if (local === 'tab') { text += '\t'; return; }
      for (const child of Array.from(element.childNodes)) walk(child);
      if (local === 'p') text += '\n';
    };
    walk(doc.documentElement);
    const content = cleanExtractedText(text);
    return content ? `## Diapositiva ${index + 1}\n${content}` : '';
  }).filter(Boolean);
  if (!slides.length) throw new Error('No se encontraron diapositivas con texto.');
  return cleanExtractedText(slides.join('\n\n'));
}

function extractOpenDocument(bytes: Uint8Array): string {
  const zip = openDocumentZip(bytes, path => path.toLowerCase() === 'content.xml');
  const content = findEntry(zip, 'content.xml');
  if (!content) throw new Error('No se encontró el contenido del documento.');
  const doc = parseXml(content);
  let text = '';
  const walk = (node: Node) => {
    if (node.nodeType === 3) { text += node.nodeValue || ''; return; }
    if (node.nodeType !== 1) return;
    const element = node as Element;
    const local = element.localName;
    if (local === 'annotation') return;
    if (local === 's') {
      const count = Number(element.getAttribute('text:c') || element.getAttributeNS('urn:oasis:names:tc:opendocument:xmlns:text:1.0', 'c') || 1);
      text += ' '.repeat(Number.isFinite(count) && count > 0 ? Math.min(count, 100) : 1);
      return;
    }
    if (local === 'tab') { text += '\t'; return; }
    if (local === 'line-break') { text += '\n'; return; }
    for (const child of Array.from(element.childNodes)) walk(child);
    if (local === 'p' || local === 'h') text += '\n';
    else if (local === 'table-cell') text += '\t';
    else if (local === 'table-row') text += '\n';
  };
  walk(doc.documentElement);
  return cleanExtractedText(text.replace(/\t+\n/g, '\n'));
}
