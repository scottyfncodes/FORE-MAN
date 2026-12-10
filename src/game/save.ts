/**
 * The device settings (sound, vibration, reduced motion), stored in localStorage and validated
 * field by field on load, so a bad or old save never stops the game from starting.
 *
 * The key dates from an earlier version of the game that kept its progress here too. Anything
 * else stored under it is written back untouched.
 */

export const SAVE_KEY = 'demo-day:save';

export interface Settings {
  sound: boolean;
  haptics: boolean;
  reducedMotion: boolean;
}

export interface SaveData {
  settings: Settings;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function defaultSettings(): Settings {
  return { sound: true, haptics: true, reducedMotion: false };
}

/** The settings in a parsed save; anything missing or malformed falls back to its default. */
export function normalizeSettings(raw: unknown): Settings {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = defaultSettings();
  return {
    sound: typeof s.sound === 'boolean' ? s.sound : d.sound,
    haptics: typeof s.haptics === 'boolean' ? s.haptics : d.haptics,
    reducedMotion: typeof s.reducedMotion === 'boolean' ? s.reducedMotion : d.reducedMotion,
  };
}

class MemoryStorage implements StorageLike {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

/**
 * Picks localStorage when it works (Safari private mode can throw). 'session' picks this tab's
 * sessionStorage instead: it lasts through reloads of the tab and goes when the tab closes.
 */
export function pickStorage(kind: 'local' | 'session' = 'local'): StorageLike {
  try {
    const ls = kind === 'session' ? globalThis.sessionStorage : globalThis.localStorage;
    if (!ls) return new MemoryStorage();
    const probe = `${SAVE_KEY}:probe`;
    ls.setItem(probe, '1');
    ls.removeItem(probe);
    return ls;
  } catch {
    return new MemoryStorage();
  }
}

export class SaveStore {
  data: SaveData;
  private storage: StorageLike;
  /** What else was stored under the key, kept as found. */
  private rest: Record<string, unknown> = {};

  constructor(storage: StorageLike = pickStorage()) {
    this.storage = storage;
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(storage.getItem(SAVE_KEY) ?? 'null');
    } catch {
      parsed = null;
    }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) this.rest = parsed as Record<string, unknown>;
    this.data = { settings: normalizeSettings(this.rest.settings) };
  }

  save(): void {
    try {
      this.storage.setItem(SAVE_KEY, JSON.stringify({ ...this.rest, settings: this.data.settings }));
    } catch {
      // Storage full or unavailable: the settings stay in memory for this session.
    }
  }
}
