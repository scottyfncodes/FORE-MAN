import { audio, type Cue, type Variant } from './audio/audio';
import { pickStorage, SaveStore, type SaveData } from './game/save';
import { GolfStore } from './golf/save';
import { PLAYTEST_HOUSES, playtestFlags } from './golf/ui/playtest';
import { clear, h, haptic } from './ui/dom';

export type ScreenName = 'title' | 'courses' | 'course' | 'practice' | 'house-in-one' | 'demolition' | 'demolition-houses' | 'dynamite-golf' | 'classic-golf' | 'dynamite' | 'dynamite-street' | 'levels' | 'houses' | 'challenges' | 'golf' | 'golf-settings';

export interface ScreenInstance {
  el: HTMLElement;
  destroy?: () => void;
}

export type ScreenFactory = (app: App, params: Record<string, string>) => ScreenInstance;

/**
 * Application controller: owns the save, audio and the current screen.
 * Screens are plain factories registered by name.
 */
export class App {
  readonly root: HTMLElement;
  readonly store: SaveStore;
  readonly audio = audio;
  /** Game progress. The settings (sound, vibration, motion) live in the older save above. */
  readonly golf: GolfStore;
  private screens = new Map<ScreenName, ScreenFactory>();
  private current?: ScreenInstance;
  currentName?: ScreenName;
  private toastTimer?: number;

  constructor(root: HTMLElement, store = new SaveStore()) {
    this.root = root;
    this.store = store;
    // A ?playtest page plays on a progress of its own, kept in this tab only (it lasts through the
    // address edit that switches condition and goes when the tab closes), with the playtest houses
    // open. The browser's own golf progress (houses, records, balls found) is never read or written,
    // so a session on a participant's phone leaves their game as it was, private tab or not.
    // (Settings such as Sound stay shared, as anywhere on the site.)
    this.golf = playtestFlags(location.search).houses ? new GolfStore(pickStorage('session'), PLAYTEST_HOUSES) : new GolfStore();
    this.applySettings();
    const unlock = (): void => this.audio.unlock();
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
  }

  get save(): SaveData {
    return this.store.data;
  }

  register(name: ScreenName, factory: ScreenFactory): void {
    this.screens.set(name, factory);
  }

  go(name: ScreenName, params: Record<string, string> = {}): void {
    const factory = this.screens.get(name);
    if (!factory) throw new Error(`No screen registered for ${name}`);
    this.show(name, factory, params);
  }

  private show(name: ScreenName, factory: ScreenFactory, params: Record<string, string>): void {
    this.current?.destroy?.();
    clear(this.root);
    this.current = factory(this, params);
    this.currentName = name;
    this.root.append(this.current.el);
    this.root.scrollTop = 0;
    window.scrollTo(0, 0);
  }

  play(cue: Cue, strength = 1, variant?: Variant): void {
    this.audio.play(cue, strength, variant);
  }

  buzz(pattern: number | number[] = 12): void {
    if (this.save.settings.haptics) haptic(pattern);
  }

  persist(): void {
    this.store.save();
  }

  applySettings(): void {
    this.audio.enabled = this.save.settings.sound;
    document.documentElement.classList.toggle('reduced-motion', this.reducedMotion);
  }

  get reducedMotion(): boolean {
    const prefers = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    return this.save.settings.reducedMotion || prefers;
  }

  toast(message: string, tone: 'info' | 'good' | 'bad' = 'info'): void {
    document.querySelectorAll('.toast').forEach((t) => t.remove());
    const el = h('div', { class: `toast ${tone}`, role: 'status', text: message });
    document.body.append(el);
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => el.remove(), 2400);
  }
}
