import { ChangeDetectorRef, Component, ElementRef, EventEmitter, Input, OnChanges, OnDestroy, Output, ViewChild, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IconComponent } from '../../../../shared/icon/icon';
import { ChatMode, PreferencesService } from '../../../../core/services/preferences-service';
import { NotificationService } from '../../../../core/services/notification-service';
import { ComposerSubmission, MessageFile, MessageImage } from '../../../../core/services/interfaces/chat.interface';
import { DOCUMENT_ACCEPT, MAX_FILES, formatFileSize, isSupportedImage, prepareDocument } from '../../../../core/services/file-extractor';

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
  @ViewChild('fileInput') fileInput?: ElementRef<HTMLInputElement>;
  readonly preferences = inject(PreferencesService);
  private readonly notices = inject(NotificationService);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly Recognition = (window as SpeechWindow).SpeechRecognition || (window as SpeechWindow).webkitSpeechRecognition;
  readonly voiceSupported = Boolean(this.Recognition);
  readonly listening = signal(false);
  readonly images = signal<MessageImage[]>([]);
  readonly files = signal<MessageFile[]>([]);
  readonly processing = signal(false);
  readonly dragging = signal(false);
  readonly hasAttachments = computed(() => this.images().length > 0 || this.files().length > 0);
  readonly formatFileSize = formatFileSize;
  readonly documentAccept = DOCUMENT_ACCEPT;
  readonly maxImages = MAX_IMAGES;
  readonly maxFiles = MAX_FILES;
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
    const files = this.files();
    if ((!content && !images.length && !files.length) || this.busy || this.offline || this.processing() || content.length > 12000) return;
    this.endDictation();
    this.message = '';
    this.images.set([]);
    this.files.set([]);
    this.autoResize();
    this.send.emit({ content, images, files });
  }

  imageSrc(image: MessageImage) {
    return `data:${image.mimeType};base64,${image.data}`;
  }

  pickImages() {
    if (this.busy || this.offline || this.processing()) return;
    if (this.images().length >= MAX_IMAGES) {
      this.notices.show('Puedes adjuntar hasta 4 imágenes.', 'info');
      return;
    }
    this.imageInput?.nativeElement.click();
  }

  pickFiles() {
    if (this.busy || this.offline || this.processing()) return;
    if (this.files().length >= MAX_FILES) {
      this.notices.show('Puedes adjuntar hasta 4 archivos.', 'info');
      return;
    }
    this.fileInput?.nativeElement.click();
  }

  onImageSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files || []);
    input.value = '';
    if (files.length) void this.addFiles(files);
  }

  onFileSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files || []);
    input.value = '';
    if (files.length) void this.addFiles(files);
  }

  onPaste(event: ClipboardEvent) {
    if (this.busy || this.offline || this.processing()) return;
    const files = Array.from(event.clipboardData?.items || [])
      .filter(item => item.kind === 'file')
      .map(item => item.getAsFile())
      .filter((file): file is File => Boolean(file));
    if (!files.length) return;
    event.preventDefault();
    void this.addFiles(files);
  }

  onDragOver(event: DragEvent) {
    if (this.busy || this.offline || this.processing()) return;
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
    if (this.busy || this.offline || this.processing()) return;
    void this.addFiles(files);
  }

  removeImage(index: number) {
    this.images.update(list => list.filter((_, current) => current !== index));
  }

  removeFile(index: number) {
    this.files.update(list => list.filter((_, current) => current !== index));
  }

  clearAttachments() {
    this.images.set([]);
    this.files.set([]);
    this.processing.set(false);
    this.dragging.set(false);
  }

  async addFiles(fileList: File[]) {
    if (this.busy || this.offline || this.processing() || !fileList.length) return;
    const imageFiles: File[] = [];
    const documentFiles: File[] = [];
    for (const file of fileList) {
      if (isSupportedImage(file)) imageFiles.push(file);
      else documentFiles.push(file);
    }

    const imageSlots = Math.max(0, MAX_IMAGES - this.images().length);
    const fileSlots = Math.max(0, MAX_FILES - this.files().length);
    if (imageFiles.length > imageSlots) this.notices.show('Puedes adjuntar hasta 4 imágenes.', 'info');
    if (documentFiles.length > fileSlots) this.notices.show('Puedes adjuntar hasta 4 archivos.', 'info');
    const imageBatch = imageFiles.slice(0, imageSlots);
    const fileBatch = documentFiles.slice(0, fileSlots);
    if (!imageBatch.length && !fileBatch.length) return;

    this.processing.set(true);
    try {
      const jobs = [
        ...imageBatch.map(async file => {
          if (file.size > MAX_IMAGE_FILE_BYTES) throw new Error('Cada imagen debe pesar menos de 12 MB.');
          return { kind: 'image' as const, value: await prepareImage(file) };
        }),
        ...fileBatch.map(async file => ({ kind: 'file' as const, value: await prepareDocument(file) })),
      ];
      const results = await Promise.allSettled(jobs);
      const preparedImages: MessageImage[] = [];
      const preparedFiles: MessageFile[] = [];
      const errors = new Set<string>();
      for (const result of results) {
        if (result.status === 'fulfilled') {
          if (result.value.kind === 'image') preparedImages.push(result.value.value as MessageImage);
          else preparedFiles.push(result.value.value as MessageFile);
        } else {
          errors.add(result.reason instanceof Error && result.reason.message ? result.reason.message : 'No se pudo leer algún archivo.');
        }
      }
      if (preparedImages.length) this.images.update(current => [...current, ...preparedImages].slice(0, MAX_IMAGES));
      if (preparedFiles.length) this.files.update(current => [...current, ...preparedFiles].slice(0, MAX_FILES));
      if (preparedFiles.some(file => file.truncated)) {
        this.notices.show('Algunos archivos eran muy largos; se recortó su texto para analizarlos.', 'info');
      }
      for (const error of [...errors].slice(0, 2)) this.notices.show(error, 'info');
    } finally {
      this.processing.set(false);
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
