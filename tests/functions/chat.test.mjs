import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { handler } from '../../netlify/functions/chat.js';

const originalFetch = globalThis.fetch;
const originalKey = process.env.GEMINI_API_KEY;
afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = originalKey;
});
const event = body => ({ httpMethod: 'POST', body: JSON.stringify(body) });

test('forwards conversational context, mode and style while excluding thought parts', async () => {
  process.env.GEMINI_API_KEY = 'test-key';
  let request;
  globalThis.fetch = async (_url, options) => {
    request = JSON.parse(options.body);
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ thought: true, text: 'internal' }, { text: 'Hola, ' }, { text: 'Ana.' }] } }] }));
  };
  const result = await handler(event({ message: '¿Cómo me llamo?', history: [{ role: 'user', content: 'Me llamo Ana' }, { role: 'ai', content: 'Hola' }], mode: 'code', style: 'concise' }));
  assert.equal(result.statusCode, 200);
  assert.equal(JSON.parse(result.body).text, 'Hola, Ana.');
  assert.deepEqual(request.contents.map(turn => turn.role), ['user', 'model', 'user']);
  assert.equal(request.contents[0].parts[0].text, 'Me llamo Ana');
  assert.match(request.systemInstruction.parts[0].text, /programar/);
  assert.match(request.systemInstruction.parts[0].text, /breve/);
});

test('returns a real retryable error for provider rate limits', async () => {
  process.env.GEMINI_API_KEY = 'test-key';
  globalThis.fetch = async () => new Response('{}', { status: 429 });
  const result = await handler(event({ message: 'Hola' }));
  assert.equal(result.statusCode, 429);
  assert.ok(JSON.parse(result.body).error);
  assert.equal(JSON.parse(result.body).text, undefined);
});

test('rejects invalid input before making a provider request', async () => {
  globalThis.fetch = async () => { throw new Error('Should not be called'); };
  assert.equal((await handler({ httpMethod: 'GET' })).statusCode, 405);
  assert.equal((await handler({ httpMethod: 'POST', body: '{invalid' })).statusCode, 400);
  for (const message of ['', ' ', 123, 'x'.repeat(12001)]) assert.equal((await handler(event({ message }))).statusCode, 400);
});

test('forwards attached images to Gemini as inline data in current and recent turns', async () => {
  process.env.GEMINI_API_KEY = 'test-key';
  let request;
  globalThis.fetch = async (_url, options) => {
    request = JSON.parse(options.body);
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Veo una imagen.' }] } }] }));
  };
  const result = await handler(event({
    message: '¿Qué hay aquí?',
    images: [{ mimeType: 'image/png', data: 'aGVsbG8=' }],
    history: [
      { role: 'user', content: 'Mira esto', images: [{ mimeType: 'image/jpeg', data: 'd29ybGQ=' }] },
      { role: 'ai', content: 'Lo veo.' },
    ],
  }));
  assert.equal(result.statusCode, 200);
  const historyUser = request.contents[0];
  assert.deepEqual(historyUser.parts[0], { inline_data: { mime_type: 'image/jpeg', data: 'd29ybGQ=' } });
  assert.equal(historyUser.parts[1].text, 'Mira esto');
  const currentUser = request.contents.at(-1);
  assert.deepEqual(currentUser.parts[0], { inline_data: { mime_type: 'image/png', data: 'aGVsbG8=' } });
  assert.equal(currentUser.parts[1].text, '¿Qué hay aquí?');
  assert.match(request.systemInstruction.parts[0].text, /imágenes/);
});

test('accepts image-only messages and rejects invalid or excessive images', async () => {
  process.env.GEMINI_API_KEY = 'test-key';
  globalThis.fetch = async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Es una imagen de prueba.' }] } }] }));
  const imageOnly = await handler(event({ message: '', images: [{ mimeType: 'image/webp', data: 'aGVsbG8=' }] }));
  assert.equal(imageOnly.statusCode, 200);
  assert.equal((await handler(event({ message: '', images: [{ mimeType: 'image/svg+xml', data: 'aGVsbG8=' }] }))).statusCode, 400);
  assert.equal((await handler(event({ message: 'Hola', images: [{ mimeType: 'image/png', data: 'no valido!' }] }))).statusCode, 400);
  assert.equal((await handler(event({ message: 'Hola', images: Array.from({ length: 5 }, () => ({ mimeType: 'image/png', data: 'aGVsbG8=' })) }))).statusCode, 400);
  assert.equal((await handler(event({ message: 'Hola', images: [{ mimeType: 'image/png', data: 'a'.repeat(2_000_001) }] }))).statusCode, 400);
});

test('forwards PDFs and extracted documents to Gemini and keeps file context in history', async () => {
  process.env.GEMINI_API_KEY = 'test-key';
  let request;
  globalThis.fetch = async (_url, options) => {
    request = JSON.parse(options.body);
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'He revisado los documentos.' }] } }] }));
  };
  const result = await handler(event({
    message: 'Resume los documentos',
    files: [
      { name: 'informe.pdf', mimeType: 'application/pdf', size: 120, data: 'JVBERi0xLjQ=' },
      { name: 'notas.txt', mimeType: 'text/plain', size: 20, text: 'Hola desde notas' },
    ],
    history: [
      { role: 'user', content: 'Mira el acta', files: [{ name: 'acta.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 300, text: 'Acta anterior' }] },
      { role: 'ai', content: 'La revisé.' },
    ],
  }));
  assert.equal(result.statusCode, 200);
  const historyParts = request.contents[0].parts;
  assert.match(historyParts[0].text, /acta\.docx/);
  assert.match(historyParts[0].text, /Acta anterior/);
  assert.equal(historyParts[1].text, 'Mira el acta');
  const currentParts = request.contents.at(-1).parts;
  assert.equal(currentParts[0].text, 'Archivo adjunto PDF «informe.pdf».');
  assert.deepEqual(currentParts[1], { inline_data: { mime_type: 'application/pdf', data: 'JVBERi0xLjQ=' } });
  assert.match(currentParts[2].text, /notas\.txt/);
  assert.match(currentParts[2].text, /Hola desde notas/);
  assert.equal(currentParts[3].text, 'Resume los documentos');
  assert.match(request.systemInstruction.parts[0].text, /archivos/);
  assert.match(request.systemInstruction.parts[0].text, /PDF/);
});

test('accepts file-only messages and rejects invalid or excessive files before calling Gemini', async () => {
  process.env.GEMINI_API_KEY = 'test-key';
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Datos leídos.' }] } }] }));
  };
  const fileOnly = await handler(event({ message: '', files: [{ name: 'datos.csv', mimeType: 'text/csv', size: 12, text: 'a,b\n1,2' }] }));
  assert.equal(fileOnly.statusCode, 200);
  assert.equal(calls, 1);

  const invalid = [
    { message: 'Hola', files: 'no-es-una-lista' },
    { message: 'Hola', files: Array.from({ length: 5 }, (_, index) => ({ name: `f${index}.txt`, mimeType: 'text/plain', text: 'hola' })) },
    { message: 'Hola', files: [{ name: 'mal.pdf', mimeType: 'application/pdf', text: 'no es pdf' }] },
    { message: 'Hola', files: [{ name: 'falso.pdf', mimeType: 'application/pdf', data: 'aGVsbG8=' }] },
    { message: 'Hola', files: [{ name: 'vacio.txt', mimeType: 'text/plain', text: '   ' }] },
    { message: 'Hola', files: [{ name: 'largo.txt', mimeType: 'text/plain', text: 'a'.repeat(120_001) }] },
    { message: 'Hola', files: [{ name: 'raro.bin', mimeType: 'not-a-mime', text: 'hola' }] },
    { message: 'Hola', files: [{ name: 'bin.txt', mimeType: 'text/plain', text: 'a\u0000b' }] },
  ];
  for (const body of invalid) assert.equal((await handler(event(body))).statusCode, 400);
  const tooLargeInline = await handler(event({
    message: 'Hola',
    files: Array.from({ length: 2 }, (_, index) => ({ name: `parte-${index}.pdf`, mimeType: 'application/pdf', data: `JVBERi${'A'.repeat(1_800_000)}` })),
  }));
  assert.equal(tooLargeInline.statusCode, 413);
  assert.equal(calls, 1);
});

test('does not report a successful response when the provider returns no text', async () => {
  process.env.GEMINI_API_KEY = 'test-key';
  globalThis.fetch = async () => new Response(JSON.stringify({ candidates: [] }));
  assert.equal((await handler(event({ message: 'Hola' }))).statusCode, 502);
});
