export type MessageStatus = 'pending' | 'approved' | 'hidden' | 'rejected';
export interface GuestbookMessage {
  id: string;
  nickname: string;
  body: string;
  createdAt: string;
  publishedAt: string | null;
  likeCount: number;
  viewerLiked: boolean;
  reply: { body: string; updatedAt: string } | null;
  status?: MessageStatus;
  version?: number;
}
export interface MessagePage { messages: GuestbookMessage[]; nextCursor: string | null }
export interface GuestbookSession { enabled: boolean; siteKey: string; csrf?: string }
