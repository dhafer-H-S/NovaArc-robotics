import { atom } from 'nanostores';

export type AttachmentKind = 'text' | 'image' | 'pdf' | 'video';

export interface PendingAttachment {
  name: string;
  kind: AttachmentKind;
  /** Populated for text/code files */
  content?: string;
  /** Populated for images: full data URI (data:image/png;base64,...) used for Claude vision */
  dataUrl?: string;
  /** MIME type, e.g. image/png, application/pdf, video/mp4 */
  mimeType?: string;
  /**
   * The raw File — kept for image/video/pdf so they can be uploaded to the project
   * as real assets (source 'user_upload') that show in the Media panel and are
   * embedded in the build. Only lives client-side for the session.
   */
  file?: File;
  /** Object URL for in-composer preview of images/videos. */
  previewUrl?: string;
}

export const pendingAttachments = atom<PendingAttachment[]>([]);
