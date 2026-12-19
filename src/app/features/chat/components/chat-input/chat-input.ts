import { ChangeDetectorRef, Component, ElementRef, EventEmitter, Input, OnChanges, OnDestroy, Output, ViewChild, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IconComponent } from '../../../../shared/icon/icon';
import { ChatMode, PreferencesService } from '../../../../core/services/preferences-service';
import { NotificationService } from '../../../../core/services/notification-service';
import { ComposerSubmission, MessageImage } from '../../../../core/services/interfaces/chat.interface';

interface RecognitionResultEvent { results: ArrayLike<ArrayLike<{ transcript: string }>>; }
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: RecognitionResultEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type SpeechWindow = Window & { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const MAX_IMAGES = 4;
const MAX_IMAGE_FILE_BYTES = 12 * 1024 * 1024;
const MAX_IMAGE_DIMENSION = 1024;
const IMAGE_QUALITY = 0.8;

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('No se pudo leer la imagen.'));
    reader.onerror = () => reject(reader.error || new Error('No se pudo leer la imagen.'));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('No se pudo abrir la imagen.'));
    image.src = source;
  });
}

async function prepareImage(file: File): Promise<MessageImage> {
  const source = await fileToDataUrl(file);
  const image = await loadImageElement(source);
  const sourceWidth = image.naturalWidth || image.width;
  const sourceHeight = image.naturalHeight || image.height;
  if (!sourceWidth || !sourceHeight) throw new Error('No se pudo abrir la imagen.');
  const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(sourceWidth, sourceHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(sourceWidth * scale));
  canvas.height = Math.max(1, Math.round(sourceHeight * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No se pudo procesar la imagen.');
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  let output = canvas.toDataURL('image/webp', IMAGE_QUALITY);
  if (!output.startsWith('data:image/webp')) {
    context.globalCompositeOperation = 'destination-over';
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    output = canvas.toDataURL('image/jpeg', IMAGE_QUALITY);
  }
  const data = output.slice(output.indexOf(',') + 1);
  if (!data) throw new Error('No se pudo procesar la imagen.');
  return {
    data,
    mimeType: output.startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg',
    ...(file.name ? { name: file.name.slice(0, 120) } : {}),
  };
}

@Component({
  selector: 'app-chat-input',
  imports: [FormsModule, IconComponent],
  templateUrl: './chat-input.html',
  styleUrl: './chat-input.css',
})
export class ChatInputComponent implements OnChanges, OnDestroy {
  @Input() busy = false;
  @Input() offline = false;
  @Input() mode: ChatMode = 'general';
  @Input() hasContext = false;
  @Output() send = new EventEmitter<ComposerSubmission>();
  @Output() stop = new EventEmitter<void>();
  @Output() modeChanged = new EventEmitter<ChatMode>();
  @ViewChild('messageInput') messageInput?: ElementRef<HTMLTextAreaElement>;
  @ViewChild('imageInput') imageInput?: ElementRef<HTMLInputElement>;
  readonly preferences = inject(PreferencesService);
  private readonly notices = inject(NotificationService);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly Recognition = (window as SpeechWindow).SpeechRecognition || (window as SpeechWindow).webkitSpeechRecognition;
  readonly voiceSupported = Boolean(this.Recognition);
  readonly listening = signal(false);
  readonly images = signal<MessageImage[]>([]);
  readonly processingImages = signal(false);
  readonly dragging = signal(false);
  readonly maxImages = MAX_IMAGES;
  private recognition?: Recognition;
  message = '';
  focused = false;
  private voiceDraft = '';

  ngOnChanges() { if (this.busy || this.offline) { this.recognition?.stop(); this.dragging.set(false); } }

  onEnter(inputEvent: Event) {
    const event = inputEvent as KeyboardEvent;
    if (event.isComposing || event.shiftKey) return;
    if (this.preferences.enterToSend() || event.ctrlKey || event.metaKey) {
      event.preventDefault();
      this.sendMessage();
    }
  }

  sendMessage() {
    const content = this.message.trim();
    const images = this.images();
    if ((!content && !images.length) || this.busy || this.offline || this.processingImages() || content.length > 12000) return;
    this.endDictation();
    this.message = '';
    this.images.set([]);
    this.autoResize();
    this.send.emit({ content, images });
  }

  imageSrc(image: MessageImage) {
    return `data:${image.mimeType};base64,${image.data}`;
  }

  pickImages() {
    if (this.busy || this.offline || this.processingImages()) return;
    if (this.images().length >= MAX_IMAGES) {
      this.notices.show('Puedes adjuntar hasta 4 imágenes.', 'info');
      return;
    }
    this.imageInput?.nativeElement.click();
  }

  onImageSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files || []);
    input.value = '';
    if (files.length) void this.addFiles(files);
  }

  onPaste(event: ClipboardEvent) {
    if (this.busy || this.offline || this.processingImages()) return;
    const files = Array.from(event.clipboardData?.items || [])
      .filter(item => item.kind === 'file' && item.type.startsWith('image/'))
      .map(item => item.getAsFile())
      .filter((file): file is File => Boolean(file));
    if (!files.length) return;
    event.preventDefault();
    void this.addFiles(files);
  }

  onDragOver(event: DragEvent) {
    if (this.busy || this.offline || this.processingImages()) return;
    const types = Array.from(event.dataTransfer?.types || []);
    if (!types.includes('Files')) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    this.dragging.set(true);
  }

  onDragLeave(event: DragEvent) {
    const root = event.currentTarget as HTMLElement | null;
    if (!root?.contains(event.relatedTarget as Node | null)) this.dragging.set(false);
  }

  onDrop(event: DragEvent) {
    const files = Array.from(event.dataTransfer?.files || []);
    if (!files.length) return;
    event.preventDefault();
    this.dragging.set(false);
    if (this.busy || this.offline || this.processingImages()) return;
    void this.addFiles(files);
  }

  removeImage(index: number) {
    this.images.update(list => list.filter((_, current) => current !== index));
  }

  clearAttachments() {
    this.images.set([]);
    this.processingImages.set(false);
    this.dragging.set(false);
  }

  async addFiles(fileList: File[]) {
    if (this.busy || this.offline || this.processingImages()) return;
    const imageFiles = fileList.filter(file => file.type.startsWith('image/'));
    if (!imageFiles.length) {
      this.notices.show('Formato no compatible. Usa JPG, PNG, WebP o GIF.', 'info');
      return;
    }
    if (imageFiles.some(file => !ALLOWED_IMAGE_TYPES.has(file.type))) {
      this.notices.show('Formato no compatible. Usa JPG, PNG, WebP o GIF.', 'info');
    }
    const validFiles = imageFiles.filter(file => ALLOWED_IMAGE_TYPES.has(file.type));
    if (!validFiles.length) return;
    const available = MAX_IMAGES - this.images().length;
    if (available <= 0) {
      this.notices.show('Puedes adjuntar hasta 4 imágenes.', 'info');
      return;
    }
    if (validFiles.length > available) this.notices.show('Puedes adjuntar hasta 4 imágenes.', 'info');
    const batch = validFiles.slice(0, available);
    this.processingImages.set(true);
    try {
      let tooLarge = false;
      const results = await Promise.all(batch.map(async file => {
        if (file.size > MAX_IMAGE_FILE_BYTES) { tooLarge = true; return null; }
        try { return await prepareImage(file); }
        catch { return null; }
      }));
      if (tooLarge) this.notices.show('Cada imagen debe pesar menos de 12 MB.', 'info');
      const prepared = results.filter((image): image is MessageImage => image !== null);
      if (prepared.length < batch.length - (tooLarge ? 1 : 0)) this.notices.show('No se pudo leer alguna imagen.', 'info');
      if (prepared.length) this.images.update(current => [...current, ...prepared].slice(0, MAX_IMAGES));
    } finally {
      this.processingImages.set(false);
      this.cdr.markForCheck();
    }
  }

  setDraft(value: string) { this.message = value; this.autoResize(); this.focus(); }
  focus() { this.messageInput?.nativeElement.focus({ preventScroll: true }); }
  autoResize() {
    const element = this.messageInput?.nativeElement;
    if (element) { element.style.height = 'auto'; element.style.height = `${Math.min(element.scrollHeight, 160)}px`; }
  }

  toggleVoice() {
    if (this.listening()) { this.recognition?.stop(); return; }
    if (!this.Recognition || this.busy || this.offline) return;
    this.voiceDraft = this.message;
    const recognition = new this.Recognition();
    this.recognition = recognition;
    recognition.lang = 'es-ES';
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.onresult = event => {
      const transcript = Array.from(event.results).map(result => result[0].transcript).join(' ');
      this.message = `${this.voiceDraft}${this.voiceDraft ? ' ' : ''}${transcript}`.slice(0, 12000);
      this.listening.set(true);
      this.autoResize();
      this.cdr.markForCheck();
    };
    recognition.onerror = event => {
      this.listening.set(false);
      if (event.error !== 'aborted') this.notices.show(event.error === 'not-allowed' ? 'Permite el acceso al micrófono para dictar tu mensaje.' : 'No se pudo reconocer tu voz. Puedes volver a intentarlo.', 'info');
    };
    recognition.onend = () => this.listening.set(false);
    try { recognition.start(); this.listening.set(true); }
    catch { this.listening.set(false); this.notices.show('El micrófono no está disponible ahora.', 'info'); }
  }

  ngOnDestroy() {
    this.endDictation();
  }

  private endDictation() {
    if (this.recognition) {
      this.recognition.onresult = null; this.recognition.onerror = null; this.recognition.onend = null;
      this.recognition.abort();
      this.recognition = undefined;
    }
    this.listening.set(false);
  }
}
