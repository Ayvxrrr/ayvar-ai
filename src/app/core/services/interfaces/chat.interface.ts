export interface MessageImage {
  data: string;
  mimeType: string;
  name?: string;
}

export interface MessageFile {
  name: string;
  mimeType: string;
  size: number;
  data?: string;
  text?: string;
  truncated?: boolean;
}

export interface ComposerSubmission {
  content: string;
  images: MessageImage[];
  files: MessageFile[];
}

export interface Message {
  id: string;
  content: string;
  role: 'user' | 'ai';
  timestamp: Date;
  status?: 'sending' | 'streaming' | 'sent' | 'error' | 'stopped';
  responseTime?: number;
  images?: MessageImage[];
  files?: MessageFile[];
}

export interface ChatSession {
  id: string;
  title: string;
  messages: Message[];
  createdAt: Date;
  updatedAt: Date;
}

export interface Conversation {
  id: string;
  title: string;
  date: Date;
  messages: Message[];
  preview?: string;
}
