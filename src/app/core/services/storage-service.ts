import { Injectable, inject } from '@angular/core';
import { Message, MessageImage } from './interfaces/chat.interface';
import { NotificationService } from './notification-service';

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const IMAGE_DATA_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

export function restoreImages(value: unknown): MessageImage[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 4).map(image => {
    if (!image || typeof image !== 'object') return null;
    const candidate = image as Partial<MessageImage>;
    if (typeof candidate.data !== 'string' || typeof candidate.mimeType !== 'string') return null;
    const mimeType = candidate.mimeType.toLowerCase();
    if (!IMAGE_TYPES.has(mimeType) || !candidate.data || candidate.data.length > 2_000_000 || !IMAGE_DATA_PATTERN.test(candidate.data)) return null;
    return {
      data: candidate.data,
      mimeType,
      ...(typeof candidate.name === 'string' && candidate.name.trim() ? { name: candidate.name.slice(0, 120) } : {}),
    };
  }).filter((image): image is MessageImage => image !== null);
}

export function restoreMessages(value: unknown): Message[] {
  if (!Array.isArray(value)) return [];
  return value.filter(message => message && typeof message.id === 'string' && typeof message.content === 'string' && ['user', 'ai'].includes(message.role))
    .map(message => {
      const images = message.role === 'user' ? restoreImages(message.images) : [];
      return {
        ...message,
        images,
        timestamp: Number.isNaN(new Date(message.timestamp).getTime()) ? new Date() : new Date(message.timestamp),
        status: message.status === 'sending' || message.status === 'streaming' ? 'stopped' : message.status,
      };
    });
}

@Injectable({ providedIn: 'root' })
export class StorageService {
  private readonly notices = inject(NotificationService);
  private warned = false;

  read(key: string): string | null {
    try { return localStorage.getItem(key); } catch { return null; }
  }

  write(key: string, value: string | null): void {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
      this.warned = false;
    } catch {
      if (!this.warned) this.notices.show('No se pudo guardar el historial en este dispositivo. Exporta tu conversación para conservarla.', 'info');
      this.warned = true;
    }
  }

  saveMessages(messages: Message[]): void { this.write('ayvar_chats', JSON.stringify(messages)); }
  loadMessages(): Message[] {
    try { return restoreMessages(JSON.parse(this.read('ayvar_chats') || '[]')); } catch { return []; }
  }
  clearMessages(): void { this.write('ayvar_chats', null); }
  getActiveId(): string | null { return this.read('ayvar_active_conversation'); }
  setActiveId(id: string | null): void { this.write('ayvar_active_conversation', id); }
}
