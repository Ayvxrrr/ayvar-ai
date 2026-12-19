import { TestBed } from '@angular/core/testing';
import { ChatInputComponent } from './chat-input';

describe('Message composer', () => {
  beforeEach(() => { localStorage.clear(); TestBed.configureTestingModule({ imports: [ChatInputComponent] }); });

  it('preserves multiline input on Shift+Enter and trims the submitted message', async () => {
    const fixture = TestBed.createComponent(ChatInputComponent);
    const input = fixture.componentInstance;
    const send = vi.fn();
    input.send.subscribe(send);
    input.preferences.enterToSend.set(true);
    input.message = '  primera línea\nsegunda línea  ';
    await fixture.whenStable();
    const newline = new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, cancelable: true });
    input.onEnter(newline);
    expect(newline.defaultPrevented).toBe(false);
    expect(send).not.toHaveBeenCalled();
    input.onEnter(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    expect(send).toHaveBeenCalledWith({ content: 'primera línea\nsegunda línea', images: [], files: [] });
    expect(input.message).toBe('');
  });

  it('sends attached images even without text and clears them after sending', () => {
    const input = TestBed.createComponent(ChatInputComponent).componentInstance;
    const send = vi.fn();
    input.send.subscribe(send);
    const image = { data: 'aGVsbG8=', mimeType: 'image/png', name: 'foto.png' };
    input.images.set([image]);
    input.busy = true; input.sendMessage();
    expect(send).not.toHaveBeenCalled();
    expect(input.images()).toEqual([image]);
    input.busy = false; input.sendMessage();
    expect(send).toHaveBeenCalledWith({ content: '', images: [image], files: [] });
    expect(input.images()).toEqual([]);
  });

  it('reads text documents and sends attached files even without text', async () => {
    const input = TestBed.createComponent(ChatInputComponent).componentInstance;
    const send = vi.fn();
    const file = new File(['contenido de prueba'], 'notas.txt', { type: 'text/plain' });
    await input.addFiles([file]);
    expect(input.files()).toHaveLength(1);
    expect(input.files()[0]).toMatchObject({ name: 'notas.txt', mimeType: 'text/plain', text: 'contenido de prueba', size: file.size });
    expect(input.hasAttachments()).toBe(true);
    input.send.subscribe(send);
    input.sendMessage();
    expect(send).toHaveBeenCalledTimes(1);
    const submission = send.mock.calls[0][0];
    expect(submission.content).toBe('');
    expect(submission.images).toEqual([]);
    expect(submission.files).toHaveLength(1);
    expect(submission.files[0].text).toBe('contenido de prueba');
    expect(input.files()).toEqual([]);
    expect(input.hasAttachments()).toBe(false);
  });

  it('rejects unsupported documents without adding attachments', async () => {
    const input = TestBed.createComponent(ChatInputComponent).componentInstance;
    await input.addFiles([new File(['MZ'], 'programa.exe', { type: 'application/octet-stream' })]);
    expect(input.files()).toEqual([]);
    expect(input.hasAttachments()).toBe(false);
  });

  it('retains a draft while busy or offline and does not submit during IME composition', () => {
    const input = TestBed.createComponent(ChatInputComponent).componentInstance;
    const send = vi.fn();
    input.send.subscribe(send);
    input.message = 'Una idea';
    input.busy = true; input.sendMessage();
    input.busy = false; input.offline = true; input.sendMessage();
    input.offline = false;
    input.onEnter(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true }));
    expect(send).not.toHaveBeenCalled();
    expect(input.message).toBe('Una idea');
  });
});
