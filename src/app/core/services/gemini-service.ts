import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, map, timeout } from 'rxjs';
import { Message, MessageFile, MessageImage } from './interfaces/chat.interface';
import { ChatMode, PreferencesService } from './preferences-service';

const MAX_TOTAL_INLINE_CHARS = 3_500_000;
const MAX_TOTAL_FILE_TEXT_CHARS = 480_000;
const MAX_TOTAL_IMAGES = 8;
const MAX_TOTAL_FILES = 8;
const MAX_IMAGE_CHARS = 2_000_000;
const MAX_FILE_DATA_CHARS = 3_500_000;
const MAX_FILE_TEXT_CHARS = 120_000;

interface SerializedImage { data: string; mimeType: string; }
interface SerializedFile { name: string; mimeType: string; data?: string; text?: string; }
interface HistoryTurn { role: 'user' | 'ai'; content: string; images: SerializedImage[]; files: SerializedFile[]; }

@Injectable({ providedIn: 'root' })
export class GeminiService {
  private readonly http = inject(HttpClient);
  private readonly preferences = inject(PreferencesService);

  sendMessage(prompt: string, history: Message[], mode: ChatMode, images: MessageImage[] = [], files: MessageFile[] = []): Observable<string> {
    return this.http.post<{ text: string }>('/.netlify/functions/chat', {
      message: prompt,
      images: images.map(image => this.serializeImage(image)),
      files: files.map(file => this.serializeFile(file)),
      history: this.buildHistory(history, images, files),
      mode,
      style: this.preferences.responseStyle(),
    }).pipe(
      timeout(90000),
      map(data => {
        if (!data.text?.trim()) throw new Error('Ayvar no recibió una respuesta. Inténtalo otra vez.');
        return data.text;
      }),
    );
  }

  private serializeImage(image: MessageImage): SerializedImage {
    return { data: image.data, mimeType: image.mimeType };
  }

  private serializeFile(file: MessageFile): SerializedFile {
    return {
      name: file.name,
      mimeType: file.mimeType,
      ...(file.data ? { data: file.data } : { text: file.text || '' }),
    };
  }

  private buildHistory(history: Message[], currentImages: MessageImage[], currentFiles: MessageFile[]) {
    const currentInlineChars = currentImages.reduce((total, image) => total + image.data.length, 0)
      + currentFiles.reduce((total, file) => total + (file.data?.length || 0), 0);
    const currentTextChars = currentFiles.reduce((total, file) => total + (file.text?.length || 0), 0);
    let remainingInline = Math.max(0, MAX_TOTAL_INLINE_CHARS - currentInlineChars);
    let remainingText = Math.max(0, MAX_TOTAL_FILE_TEXT_CHARS - currentTextChars);
    let imageCount = currentImages.length;
    let fileCount = currentFiles.length;

    const turns: HistoryTurn[] = history
      .filter(message => message.status !== 'error' && message.status !== 'sending' && message.status !== 'stopped')
      .slice(-20)
      .map(message => ({
        role: message.role,
        content: message.content,
        images: message.role === 'user' ? (message.images || []).slice(0, 4).map(image => this.serializeImage(image)) : [],
        files: message.role === 'user' ? (message.files || []).slice(0, 4).map(file => this.serializeFile(file)) : [],
      }));

    // Los adjuntos del historial se envían solo si caben en el límite de la función.
    for (let index = turns.length - 1; index >= 0; index--) {
      const turn = turns[index];
      if (turn.role !== 'user') continue;
      const keptImages: SerializedImage[] = [];
      for (const image of turn.images) {
        if (imageCount >= MAX_TOTAL_IMAGES || image.data.length > MAX_IMAGE_CHARS || image.data.length > remainingInline) continue;
        keptImages.push(image);
        imageCount++;
        remainingInline -= image.data.length;
      }
      turn.images = keptImages;
      const keptFiles: SerializedFile[] = [];
      for (const file of turn.files) {
        if (fileCount >= MAX_TOTAL_FILES) continue;
        if (file.data) {
          if (file.mimeType !== 'application/pdf' || file.data.length > MAX_FILE_DATA_CHARS || file.data.length > remainingInline) continue;
          remainingInline -= file.data.length;
        } else if (file.text) {
          if (file.text.length > MAX_FILE_TEXT_CHARS || file.text.length > remainingText) continue;
          remainingText -= file.text.length;
        } else {
          continue;
        }
        keptFiles.push(file);
        fileCount++;
      }
      turn.files = keptFiles;
    }

    return turns.map(turn => ({
      role: turn.role,
      content: turn.content,
      ...(turn.images.length ? { images: turn.images } : {}),
      ...(turn.files.length ? { files: turn.files } : {}),
    }));
  }
}
