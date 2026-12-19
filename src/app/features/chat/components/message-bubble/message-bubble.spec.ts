import { TestBed } from '@angular/core/testing';
import { MessageBubbleComponent } from './message-bubble';

describe('AI response rendering', () => {
  it('formats Markdown while rendering raw HTML as text and rejecting unsafe links', async () => {
    await TestBed.configureTestingModule({ imports: [MessageBubbleComponent] }).compileComponents();
    const fixture = TestBed.createComponent(MessageBubbleComponent);
    fixture.componentRef.setInput('message', {
      id: 'answer', role: 'ai', timestamp: new Date(), status: 'sent',
      content: '**Respuesta**\n\n```js\nconst x = 1;\n```\n\n<img src=x onerror="alert(1)">\n\n[enlace](javascript:alert%281%29)',
    });
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('.markdown strong')?.textContent).toBe('Respuesta');
    expect(element.querySelector('pre code')?.textContent).toContain('const x = 1;');
    expect(element.querySelector('img')).toBeNull();
    expect(element.querySelector('a')?.getAttribute('href')).not.toMatch(/^javascript:/i);
  });

  it('shows attached images in a user message', async () => {
    await TestBed.configureTestingModule({ imports: [MessageBubbleComponent] }).compileComponents();
    const fixture = TestBed.createComponent(MessageBubbleComponent);
    fixture.componentRef.setInput('message', {
      id: 'user-1', role: 'user', timestamp: new Date(), status: 'sent', content: 'Mira esta foto',
      images: [{ data: 'aGVsbG8=', mimeType: 'image/webp', name: 'foto.webp' }],
    });
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    const image = element.querySelector('.message-images img');
    expect(image?.getAttribute('src')).toBe('data:image/webp;base64,aGVsbG8=');
    expect(image?.getAttribute('alt')).toBe('foto.webp');
    expect(element.querySelector('.user-content')?.textContent).toContain('Mira esta foto');
  });

  it('shows attached documents as safe file cards', async () => {
    await TestBed.configureTestingModule({ imports: [MessageBubbleComponent] }).compileComponents();
    const fixture = TestBed.createComponent(MessageBubbleComponent);
    fixture.componentRef.setInput('message', {
      id: 'user-2', role: 'user', timestamp: new Date(), status: 'sent', content: 'Analiza esto',
      files: [{ name: 'informe<final>.pdf', mimeType: 'application/pdf', size: 2400, data: 'JVBERi0xLjQ=' }],
    });
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('.message-file-name')?.textContent).toBe('informe<final>.pdf');
    expect(element.querySelector('.message-file-meta')?.textContent).toContain('2 KB');
    expect(element.querySelector('script')).toBeNull();
  });
});
