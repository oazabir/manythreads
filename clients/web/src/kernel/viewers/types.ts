import type { ComponentType } from 'react';

/** Who is looking and where; viewers use it for copy ("Saving creates a commit by Tariq") and the embedded-app bridge. */
export type ViewerContext = {
  teamSlug: string;
  teamName: string;
  /** The person who will be the commit's author. */
  authorName: string;
  /** `personal` for a file in someone's own Personal space: saving keeps a version (not a commit) and there is no live editing. */
  store?: 'personal';
};

/**
 * The one props contract of every viewer. The host gives exactly what the contribution's `input` asks for:
 * `text`, `bytes` or `url` (a viewer never fetches the file itself, except pdf.js reading `url` with the session cookie).
 */
export type ViewerProps = {
  /** Repo-relative path, or the folder for an embedded app. */
  path: string;
  /** Lowercase mime type; always set (the host falls back to `application/octet-stream`). */
  mime: string;
  text?: string;
  bytes?: Uint8Array;
  url?: string;
  /** `text` is only the start of the file; `size` is the whole file's size in bytes when it is known. */
  truncated?: { size: number | null };
  /** The person cannot write here (or the store is read-only): no editing controls. */
  readOnly: boolean;
  /** Persist new text; rejects with the reason (conflict, forbidden). Absent when the viewer cannot save. */
  onSave?: (text: string) => Promise<void>;
  /** The viewer changed the file by a route other than `onSave` (live editing): the host's idea of the file's version is out of date. */
  onFileChanged?: () => void;
  context: ViewerContext;
  /** Open another file of the same space, named by its path (a link in a page). Absent where there is nowhere to open it. */
  onOpenPath?: (path: string) => void;
  /** An Office file's PDF rendition when the optional worker made one. */
  renditionUrl?: string;
};

export type ViewerModule = { default: ComponentType<ViewerProps> };
