const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
const reply = (statusCode, body) => ({ statusCode, headers, body: JSON.stringify(body) });

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const IMAGE_DATA_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const MAX_IMAGES = 4;
const MAX_TOTAL_IMAGES = 8;
const MAX_IMAGE_CHARS = 2_000_000;
const MAX_TOTAL_IMAGE_CHARS = 4_000_000;

function cleanImage(image) {
  if (!image || typeof image !== 'object') return null;
  const mimeType = typeof image.mimeType === 'string' ? image.mimeType.toLowerCase() : '';
  const data = typeof image.data === 'string' ? image.data.trim() : '';
  if (!ALLOWED_IMAGE_TYPES.has(mimeType) || !data || data.length > MAX_IMAGE_CHARS || !IMAGE_DATA_PATTERN.test(data)) return null;
  return { mimeType, data };
}

export async function handler(event) {
  if (event.httpMethod !== 'POST') return reply(405, { error: 'Método no permitido.' });

  let payload;
  try { payload = JSON.parse(event.body || '{}'); }
  catch { return reply(400, { error: 'La solicitud no es válida.' }); }

  const { message: rawMessage, history = [], mode = 'general', style = 'balanced', images: rawImages = [] } = payload || {};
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
  const message = typeof rawMessage === 'string' ? rawMessage.trim() : '';
  if (!message && images.length === 0) {
    return reply(400, { error: 'Escribe un mensaje o adjunta una imagen.' });
  }
  const currentImageChars = images.reduce((total, image) => total + image.data.length, 0);
  if (currentImageChars > MAX_TOTAL_IMAGE_CHARS) {
    return reply(413, { error: 'Las imágenes son demasiado grandes. Prueba con archivos más ligeros.' });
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
    }))
    .filter(turn => turn.content || turn.images.length);

  // Las imágenes del historial se incluyen solo si caben en el presupuesto del request.
  let remainingImageChars = MAX_TOTAL_IMAGE_CHARS - currentImageChars;
  let totalImages = images.length;
  for (let index = historyTurns.length - 1; index >= 0; index--) {
    const turn = historyTurns[index];
    if (turn.role !== 'user' || !turn.images.length) continue;
    const selected = [];
    for (const image of turn.images) {
      if (totalImages >= MAX_TOTAL_IMAGES || image.data.length > remainingImageChars) continue;
      selected.push(image);
      totalImages++;
      remainingImageChars -= image.data.length;
    }
    turn.images = selected;
  }

  const turns = [];
  for (const turn of historyTurns) {
    if (turn.role === 'model') {
      if (turn.content) turns.push({ role: 'model', parts: [{ text: turn.content }] });
      continue;
    }
    const parts = [
      ...turn.images.map(image => ({ inline_data: { mime_type: image.mimeType, data: image.data } })),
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
          systemInstruction: { parts: [{ text: `Eres Ayvar, un asistente de inteligencia artificial cercano, capaz y honesto. Responde en el idioma del usuario, en español por defecto. Usa el contexto de la conversación para mantener continuidad. Si el usuario adjunta una o varias imágenes, examínalas con atención y responde según lo que muestran, sin inventar detalles que no se distingan. No finjas acciones, acceso a internet ni capacidades que no tienes. Usa Markdown para estructurar respuestas y bloques de código con su lenguaje. ${modes[mode] || modes.general} ${styles[style] || styles.balanced}` }] },
          contents: turns,
        }),
      },
    );
    if (!response.ok) {
      if (response.status === 400) return reply(400, { error: 'No se pudo procesar la solicitud con las imágenes adjuntas. Prueba con otro archivo o mensaje.' });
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
