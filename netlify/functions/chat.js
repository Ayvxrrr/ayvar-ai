const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
const reply = (statusCode, body) => ({ statusCode, headers, body: JSON.stringify(body) });

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const MIME_TYPE_PATTERN = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i;
const MAX_IMAGES = 4;
const MAX_FILES = 4;
const MAX_TOTAL_IMAGES = 8;
const MAX_TOTAL_FILES = 8;
const MAX_IMAGE_CHARS = 2_000_000;
const MAX_FILE_DATA_CHARS = 3_500_000;
const MAX_TOTAL_INLINE_CHARS = 3_500_000;
const MAX_FILE_TEXT_CHARS = 120_000;
const MAX_TOTAL_FILE_TEXT_CHARS = 480_000;
const MAX_FILE_NAME_CHARS = 180;

function cleanFileName(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/^.*[\\/]/, '').trim().slice(0, MAX_FILE_NAME_CHARS);
}

function cleanImage(image) {
  if (!image || typeof image !== 'object') return null;
  const mimeType = typeof image.mimeType === 'string' ? image.mimeType.toLowerCase() : '';
  const data = typeof image.data === 'string' ? image.data.trim() : '';
  if (!ALLOWED_IMAGE_TYPES.has(mimeType) || !data || data.length > MAX_IMAGE_CHARS || !BASE64_PATTERN.test(data)) return null;
  return { mimeType, data };
}

function cleanFile(file) {
  if (!file || typeof file !== 'object') return null;
  const name = cleanFileName(file.name);
  const mimeType = typeof file.mimeType === 'string' ? file.mimeType.trim().toLowerCase() : '';
  if (!name || mimeType.length > 127 || !MIME_TYPE_PATTERN.test(mimeType)) return null;
  const data = typeof file.data === 'string' ? file.data.trim() : '';
  const text = typeof file.text === 'string' ? file.text : '';
  if (data) {
    if (mimeType !== 'application/pdf' || text || data.length > MAX_FILE_DATA_CHARS || !data.startsWith('JVBERi') || !BASE64_PATTERN.test(data)) return null;
    return { name, mimeType, data };
  }
  if (mimeType === 'application/pdf' || !text.trim() || text.length > MAX_FILE_TEXT_CHARS || text.includes('\u0000')) return null;
  return { name, mimeType, text };
}

function fileParts(files) {
  return files.flatMap(file => file.data
    ? [
      { text: `Archivo adjunto PDF «${file.name}».` },
      { inline_data: { mime_type: 'application/pdf', data: file.data } },
    ]
    : [{
      text: `Archivo adjunto «${file.name}» (${file.mimeType}). Contenido:\n<<<INICIO_ARCHIVO>>>\n${file.text}\n<<<FIN_ARCHIVO>>>`,
    }]);
}

export async function handler(event) {
  if (event.httpMethod !== 'POST') return reply(405, { error: 'Método no permitido.' });

  let payload;
  try { payload = JSON.parse(event.body || '{}'); }
  catch { return reply(400, { error: 'La solicitud no es válida.' }); }

  const { message: rawMessage, history = [], mode = 'general', style = 'balanced', images: rawImages = [], files: rawFiles = [] } = payload || {};
  if (rawMessage !== undefined && typeof rawMessage !== 'string') {
    return reply(400, { error: 'El mensaje no es válido.' });
  }
  if (typeof rawMessage === 'string' && rawMessage.length > 12000) {
    return reply(400, { error: 'El mensaje no puede superar los 12 000 caracteres.' });
  }
  if (!Array.isArray(rawImages)) return reply(400, { error: 'Las imágenes adjuntas no son válidas.' });
  if (rawImages.length > MAX_IMAGES) return reply(400, { error: 'Puedes adjuntar hasta 4 imágenes.' });
  const images = rawImages.map(cleanImage);
  if (images.some(image => !image)) return reply(400, { error: 'Formato de imagen no compatible. Usa JPG, PNG, WebP o GIF.' });
  if (!Array.isArray(rawFiles)) return reply(400, { error: 'Los archivos adjuntos no son válidos.' });
  if (rawFiles.length > MAX_FILES) return reply(400, { error: 'Puedes adjuntar hasta 4 archivos.' });
  const files = rawFiles.map(cleanFile);
  if (files.some(file => !file)) return reply(400, { error: 'Algún archivo adjunto no es válido o supera el tamaño permitido.' });
  const message = typeof rawMessage === 'string' ? rawMessage.trim() : '';
  if (!message && images.length === 0 && files.length === 0) {
    return reply(400, { error: 'Escribe un mensaje o adjunta una imagen o archivo.' });
  }
  const currentInlineChars = images.reduce((total, image) => total + image.data.length, 0)
    + files.reduce((total, file) => total + (file.data?.length || 0), 0);
  if (currentInlineChars > MAX_TOTAL_INLINE_CHARS) {
    return reply(413, { error: 'Los archivos o imágenes adjuntos son demasiado grandes. Prueba con archivos más ligeros.' });
  }
  const currentTextChars = files.reduce((total, file) => total + (file.text?.length || 0), 0);
  if (currentTextChars > MAX_TOTAL_FILE_TEXT_CHARS) {
    return reply(413, { error: 'El texto de los archivos adjuntos es demasiado extenso. Prueba con archivos más cortos.' });
  }
  if (!process.env.GEMINI_API_KEY) return reply(503, { error: 'El servicio no está disponible en este momento.' });

  const modes = {
    general: 'Ayuda con preguntas, ideas y tareas de forma natural y útil.',
    create: 'Prioriza la creatividad, la escritura y las ideas originales, adaptándote a la intención del usuario.',
    code: 'Ayuda a programar y depurar. Da ejemplos de código claros, explica las decisiones y pregunta por el contexto necesario.',
    learn: 'Enseña paso a paso, con ejemplos sencillos y preguntas útiles para entender el nivel del usuario.',
  };
  const styles = {
    balanced: 'Da respuestas claras con el detalle adecuado a la pregunta.',
    concise: 'Sé breve y directo, conservando la información esencial.',
    detailed: 'Desarrolla las respuestas con explicaciones, ejemplos y pasos cuando sea útil.',
  };

  const historyTurns = (Array.isArray(history) ? history : []).slice(-20)
    .filter(turn => turn && ['user', 'ai'].includes(turn.role))
    .map(turn => ({
      role: turn.role === 'ai' ? 'model' : 'user',
      content: typeof turn.content === 'string' ? turn.content.trim().slice(0, 16000) : '',
      images: turn.role === 'user' && Array.isArray(turn.images)
        ? turn.images.slice(0, MAX_IMAGES).map(cleanImage).filter(Boolean)
        : [],
      files: turn.role === 'user' && Array.isArray(turn.files)
        ? turn.files.slice(0, MAX_FILES).map(cleanFile).filter(Boolean)
        : [],
    }))
    .filter(turn => turn.content || turn.images.length || turn.files.length);

  // Los adjuntos del historial se incluyen solo si caben en el presupuesto del request.
  let remainingInlineChars = MAX_TOTAL_INLINE_CHARS - currentInlineChars;
  let remainingTextChars = MAX_TOTAL_FILE_TEXT_CHARS - currentTextChars;
  let totalImages = images.length;
  let totalFiles = files.length;
  for (let index = historyTurns.length - 1; index >= 0; index--) {
    const turn = historyTurns[index];
    if (turn.role !== 'user') continue;
    const selectedImages = [];
    for (const image of turn.images) {
      if (totalImages >= MAX_TOTAL_IMAGES || image.data.length > remainingInlineChars) continue;
      selectedImages.push(image);
      totalImages++;
      remainingInlineChars -= image.data.length;
    }
    turn.images = selectedImages;
    const selectedFiles = [];
    for (const file of turn.files) {
      if (totalFiles >= MAX_TOTAL_FILES) continue;
      if (file.data) {
        if (file.data.length > remainingInlineChars) continue;
        remainingInlineChars -= file.data.length;
      } else if (file.text) {
        if (file.text.length > remainingTextChars) continue;
        remainingTextChars -= file.text.length;
      } else {
        continue;
      }
      selectedFiles.push(file);
      totalFiles++;
    }
    turn.files = selectedFiles;
  }

  const turns = [];
  for (const turn of historyTurns) {
    if (turn.role === 'model') {
      if (turn.content) turns.push({ role: 'model', parts: [{ text: turn.content }] });
      continue;
    }
    const parts = [
      ...turn.images.map(image => ({ inline_data: { mime_type: image.mimeType, data: image.data } })),
      ...fileParts(turn.files),
      ...(turn.content ? [{ text: turn.content }] : []),
    ];
    if (parts.length) turns.push({ role: 'user', parts });
  }
  // Gemini exige que el usuario hable primero, incluso después de recortar el historial.
  while (turns.length && turns[0].role !== 'user') turns.shift();
  turns.push({
    role: 'user',
    parts: [
      ...images.map(image => ({ inline_data: { mime_type: image.mimeType, data: image.data } })),
      ...fileParts(files),
      ...(message ? [{ text: message }] : []),
    ],
  });

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${process.env.GEMINI_API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(55000),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: `Eres Ayvar, un asistente de inteligencia artificial cercano, capaz y honesto. Responde en el idioma del usuario, en español por defecto. Usa el contexto de la conversación para mantener continuidad. Si el usuario adjunta imágenes, PDF u otros archivos, examínalos con atención y responde según lo que contienen, sin inventar detalles que no aparezcan. Los documentos de texto se envían como texto extraído; si el contenido parece recortado, indícalo cuando afecte a la respuesta. No finjas acciones, acceso a internet ni capacidades que no tienes. Usa Markdown para estructurar respuestas y bloques de código con su lenguaje. ${modes[mode] || modes.general} ${styles[style] || styles.balanced}` }] },
          contents: turns,
        }),
      },
    );
    if (!response.ok) {
      if (response.status === 400) return reply(400, { error: 'No se pudo procesar la solicitud con los archivos adjuntos. Prueba con otro archivo o mensaje.' });
      return reply(response.status === 429 ? 429 : 502, {
        error: response.status === 429
          ? 'Ayvar está recibiendo muchas solicitudes. Espera un momento y vuelve a intentarlo.'
          : 'No se pudo conectar con la IA. Inténtalo de nuevo en un momento.',
      });
    }
    const data = await response.json();
    const text = data?.candidates?.[0]?.content?.parts
      ?.filter(part => !part.thought && typeof part.text === 'string').map(part => part.text).join('') || '';
    if (!text.trim()) return reply(502, { error: 'No se obtuvo una respuesta. Prueba reformulando tu mensaje.' });
    return reply(200, { text });
  } catch (error) {
    const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    return reply(timedOut ? 504 : 502, {
      error: timedOut ? 'La respuesta está tardando demasiado. Vuelve a intentarlo.' : 'La conexión con la IA se interrumpió. Inténtalo otra vez.',
    });
  }
}
