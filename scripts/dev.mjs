import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const functionsDirectory = path.join(root, 'netlify', 'functions');
const apiPort = 8888;
const maxBodyBytes = 12 * 1024 * 1024;

function loadEnv(filename) {
  if (!existsSync(filename)) return;
  for (const line of readFileSync(filename, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const separator = trimmed.indexOf('=');
    if (separator <= 0) continue;
    const key = trimmed.slice(0, separator).trim();
    let value = trimmed.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

function sendJson(response, statusCode, body) {
  response.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(body));
}

loadEnv(path.join(root, '.env'));

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    const match = url.pathname.match(/^\/\.netlify\/functions\/([A-Za-z0-9_-]+)$/);
    if (!match) {
      sendJson(response, 404, { error: 'Función no encontrada.' });
      return;
    }
    const file = path.join(functionsDirectory, `${match[1]}.js`);
    if (!file.startsWith(functionsDirectory + path.sep) || !existsSync(file)) {
      sendJson(response, 404, { error: 'Función no encontrada.' });
      return;
    }

    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > maxBodyBytes) {
        sendJson(response, 413, { error: 'La solicitud es demasiado grande.' });
        request.destroy();
        return;
      }
      chunks.push(chunk);
    }

    const module = await import(pathToFileURL(file).href);
    const handler = typeof module.default === 'function' ? module.default : module.handler || module.default?.handler;
    if (typeof handler !== 'function') {
      sendJson(response, 500, { error: 'La función no exporta un handler válido.' });
      return;
    }

    const result = await handler({
      httpMethod: request.method || 'GET',
      headers: request.headers,
      body: Buffer.concat(chunks).toString('utf8'),
      path: url.pathname,
      rawUrl: url.href,
      queryStringParameters: Object.fromEntries(url.searchParams),
    });

    const headers = result?.headers || {};
    response.writeHead(result?.statusCode || 200, headers);
    response.end(result?.body ?? '');
  } catch (error) {
    console.error('Error en la función local:', error);
    if (!response.headersSent) sendJson(response, 500, { error: 'Error interno del servidor local.' });
    else response.end();
  }
});

let angular;
let shuttingDown = false;

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (angular && !angular.killed) angular.kill();
  server.close(() => process.exit(code));
  setTimeout(() => process.exit(code), 500).unref();
}

server.once('error', error => {
  if (error.code === 'EADDRINUSE') {
    console.error(`El puerto ${apiPort} ya está en uso. Cierra el proceso que lo ocupa y vuelve a ejecutar npm start.`);
  } else {
    console.error('No se pudo iniciar la API local:', error.message);
  }
  process.exit(1);
});

server.listen(apiPort, '127.0.0.1', () => {
  console.log(`API local de Ayvar: http://127.0.0.1:${apiPort}/.netlify/functions/chat`);
  if (!process.env.GEMINI_API_KEY) {
    console.warn('Aviso: falta GEMINI_API_KEY. Crea un archivo .env con tu clave de Gemini para recibir respuestas.');
  }

  const cli = path.join(root, 'node_modules', '@angular', 'cli', 'bin', 'ng.js');
  angular = spawn(process.execPath, [cli, 'serve', ...process.argv.slice(2)], {
    cwd: root,
    env: process.env,
    stdio: 'inherit',
  });
  angular.on('exit', code => shutdown(code ?? 0));
});

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
