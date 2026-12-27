export const ADMIN_KEY_STORAGE = 'aboud-admin-key';
export const STAFF_TOKEN_STORAGE = 'aboud-staff-token';
const LEGACY_KITCHEN_TOKEN_STORAGE = 'aboud-kitchen-token';

export const RESTAURANT_TIMEZONE = 'Asia/Aden';

export function getAdminKey(): string {
  try {
    return window.sessionStorage.getItem(ADMIN_KEY_STORAGE) || '';
  } catch {
    return '';
  }
}

export function setAdminKey(key: string): void {
  try {
    window.sessionStorage.setItem(ADMIN_KEY_STORAGE, key);
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

export function clearAdminKey(): void {
  try {
    window.sessionStorage.removeItem(ADMIN_KEY_STORAGE);
  } catch {
    // Ignore storage errors.
  }
}

/**
 * Unified staff session token helper used by Kitchen, Delivery, and Staff Portal.
 * Uses sessionStorage as the primary store and migrates any legacy token keys safely.
 */
export function getStaffToken(): string {
  try {
    const current = window.sessionStorage.getItem(STAFF_TOKEN_STORAGE);
    if (current) return current;

    const legacyKitchen = window.sessionStorage.getItem(LEGACY_KITCHEN_TOKEN_STORAGE);
    if (legacyKitchen) {
      window.sessionStorage.setItem(STAFF_TOKEN_STORAGE, legacyKitchen);
      window.sessionStorage.removeItem(LEGACY_KITCHEN_TOKEN_STORAGE);
      return legacyKitchen;
    }

    const legacyLocal = window.localStorage.getItem(STAFF_TOKEN_STORAGE);
    if (legacyLocal) {
      window.sessionStorage.setItem(STAFF_TOKEN_STORAGE, legacyLocal);
      window.localStorage.removeItem(STAFF_TOKEN_STORAGE);
      return legacyLocal;
    }
  } catch {
    return '';
  }
  return '';
}

export function setStaffToken(token: string): void {
  try {
    window.sessionStorage.setItem(STAFF_TOKEN_STORAGE, token);
    window.sessionStorage.removeItem(LEGACY_KITCHEN_TOKEN_STORAGE);
    window.localStorage.removeItem(STAFF_TOKEN_STORAGE);
  } catch {
    // Ignore storage errors.
  }
}

export function clearStaffToken(): void {
  try {
    window.sessionStorage.removeItem(STAFF_TOKEN_STORAGE);
    window.sessionStorage.removeItem(LEGACY_KITCHEN_TOKEN_STORAGE);
    window.localStorage.removeItem(STAFF_TOKEN_STORAGE);
  } catch {
    // Ignore storage errors.
  }
}

export function getYemenToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: RESTAURANT_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function getYemenMonth(): string {
  return getYemenToday().slice(0, 7);
}

export function formatMoney(value: number): string {
  return `${new Intl.NumberFormat('ar-YE').format(Math.round(value))} ر.ي`;
}

export function buildGoogleMapsUrl(latitude?: number | null, longitude?: number | null): string | null {
  if (
    typeof latitude !== 'number' ||
    typeof longitude !== 'number' ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude)
  ) {
    return null;
  }
  return `https://www.google.com/maps?q=${latitude},${longitude}`;
}
