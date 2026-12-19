import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { GeminiService } from './gemini-service';
import { Message } from './interfaces/chat.interface';

describe('GeminiService attachments', () => {
  let service: GeminiService;
  let http: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(GeminiService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    localStorage.clear();
  });

  it('sends current PDFs and drops history attachments that exceed the request budget', () => {
    const currentFile = { name: 'actual.pdf', mimeType: 'application/pdf', size: 100, data: `JVBERi${'A'.repeat(3_000_000)}` };
    const previousPdf = { name: 'anterior.pdf', mimeType: 'application/pdf', size: 100, data: `JVBERi${'B'.repeat(1_000_000)}` };
    const previousText = { name: 'notas.txt', mimeType: 'text/plain', size: 10, text: 'notas' };
    const history: Message[] = [
      {
        id: '1', role: 'user', content: 'Mira esto', timestamp: new Date(), status: 'sent',
        images: [{ data: 'aGVsbG8=', mimeType: 'image/png' }],
        files: [previousPdf, previousText],
      },
      { id: '2', role: 'ai', content: 'Listo', timestamp: new Date(), status: 'sent' },
    ];

    let reply = '';
    service.sendMessage('Nueva pregunta', history, 'general', [], [currentFile]).subscribe(text => (reply = text));
    const request = http.expectOne('/.netlify/functions/chat');
    expect(request.request.body.files).toEqual([{ name: 'actual.pdf', mimeType: 'application/pdf', data: currentFile.data }]);
    expect(request.request.body.history[0].images).toEqual([{ data: 'aGVsbG8=', mimeType: 'image/png' }]);
    expect(request.request.body.history[0].files).toEqual([{ name: 'notas.txt', mimeType: 'text/plain', text: 'notas' }]);
    expect(request.request.body.history[1]).toEqual({ role: 'ai', content: 'Listo' });
    request.flush({ text: 'Respuesta' });
    expect(reply).toBe('Respuesta');
  });

  it('drops previous document text when the current files use all of the text budget', () => {
    const text = 'a'.repeat(120_000);
    const currentFiles = Array.from({ length: 4 }, (_, index) => ({
      name: `parte-${index}.txt`, mimeType: 'text/plain', size: text.length, text,
    }));
    const history: Message[] = [
      {
        id: '1', role: 'user', content: 'Documento anterior', timestamp: new Date(), status: 'sent',
        files: [{ name: 'viejo.txt', mimeType: 'text/plain', size: 1, text: 'x' }],
      },
    ];

    service.sendMessage('Analiza todo', history, 'general', [], currentFiles).subscribe();
    const request = http.expectOne('/.netlify/functions/chat');
    expect(request.request.body.files).toHaveLength(4);
    expect(request.request.body.history[0].files).toBeUndefined();
    expect(request.request.body.history[0].content).toBe('Documento anterior');
    request.flush({ text: 'Hecho' });
  });

  it('reports an empty provider reply as an error', () => {
    let message = '';
    service.sendMessage('Hola', [], 'general').subscribe({ error: (error: Error) => (message = error.message) });
    http.expectOne('/.netlify/functions/chat').flush({ text: '   ' });
    expect(message).toBe('Ayvar no recibió una respuesta. Inténtalo otra vez.');
  });
});
