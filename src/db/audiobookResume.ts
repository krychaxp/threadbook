import { getAccountSession } from './sessionStore';

export type ListeningPoint = {
  position: number;
  offset: number;
  continuous: boolean;
};

export function listeningKey(bookId: string) {
  return `threadbook:listening:v1:${getAccountSession()?.userId ?? 'guest'}:${bookId}`;
}

export function readListeningPoint(
  key: string,
  total: number
): ListeningPoint | null {
  try {
    const point = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (
      Number.isSafeInteger(point?.position) &&
      point.position >= 1 &&
      point.position <= total &&
      Number.isSafeInteger(point.offset) &&
      point.offset >= 0 &&
      typeof point.continuous === 'boolean'
    )
      return point;
  } catch {
    // Private browsing may disable storage.
  }
  return null;
}

export function saveListeningPoint(key: string, point: ListeningPoint | null) {
  try {
    if (point) localStorage.setItem(key, JSON.stringify(point));
    else localStorage.removeItem(key);
  } catch {
    // Keep playback available when persistence is unavailable.
  }
}
