/**
 * "Save a passkey?" is offered once, right after a password sign-in, to a person who has none. The sign-in screen sets this flag for the tab; the offer clears it
 * (and the person's own "don't ask again" lives in the browser's local storage, per person).
 */
const FLAG = 'mt.offerPasskey';
const NEVER = (personId: string): string => `mt.passkeyOffer.never.${personId}`;

export function markPasskeyOffer(): void {
  try {
    sessionStorage.setItem(FLAG, '1');
  } catch {
    /* storage is off: no offer, nothing else changes */
  }
}

export function takePasskeyOffer(personId: string): boolean {
  try {
    if (sessionStorage.getItem(FLAG) !== '1') return false;
    sessionStorage.removeItem(FLAG);
    return localStorage.getItem(NEVER(personId)) !== '1';
  } catch {
    return false;
  }
}

export function neverOfferPasskey(personId: string): void {
  try {
    localStorage.setItem(NEVER(personId), '1');
  } catch {
    /* ignore */
  }
}
