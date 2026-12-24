import { HOUSES } from '../../golf/game/houses';

/**
 * The light on the range. It is always late in the day out here, and it gets later down the
 * street: clear afternoon at the cottage, gold, a dust haze when the wind picks up, a red sunset,
 * and the last of the light on the biggest houses, with the lamps on inside. Colours only: nothing
 * here touches how a shot flies or how a house stands.
 */
export interface Mood {
  /** Sky: overhead, half way down, and at the horizon. */
  top: number;
  mid: number;
  low: number;
  /** The glow round the sun, and how strong it is. */
  glow: number;
  glowK: number;
  /** Where the sun hangs in the sky dome. */
  sky: [number, number, number];
  /** Cloud: the lit side, the shaded side, and how much of it (0..1). */
  cloudLit: number;
  cloudShade: number;
  cloud: number;
  /** The key light, from the front left over the tee, so the facade and the lawn stay readable. */
  sun: number;
  sunK: number;
  sunAt: [number, number, number];
  /** Fill: sky from above, bounce from the ground. */
  fillSky: number;
  fillGround: number;
  fillK: number;
  /** Haze: colour, where it starts and where it has swallowed everything (m). */
  haze: number;
  near: number;
  far: number;
  exposure: number;
  /** Lamps on inside the house, 0..1. */
  lamps: number;
}

export type MoodId = 'afternoon' | 'gold' | 'dust' | 'sunset' | 'dusk';

export const MOODS: Record<MoodId, Mood> = {
  afternoon: {
    top: 0x2f78b8, mid: 0x8fc0dc, low: 0xf7dcae, glow: 0xffe2a4, glowK: 0.55, sky: [-0.86, 0.2, -0.47],
    cloudLit: 0xfff6e6, cloudShade: 0xa9b9cc, cloud: 0.5,
    sun: 0xffdcac, sunK: 3.3, sunAt: [-23, 18, 16], fillSky: 0xbcd8f2, fillGround: 0xb98a5c, fillK: 1.25,
    haze: 0xeccfa6, near: 90, far: 640, exposure: 1.04, lamps: 0.12,
  },
  gold: {
    top: 0x3b7199, mid: 0xb9c4b4, low: 0xffc87c, glow: 0xffc468, glowK: 0.85, sky: [-0.84, 0.15, -0.52],
    cloudLit: 0xffe7b8, cloudShade: 0xb09a97, cloud: 0.62,
    sun: 0xffc983, sunK: 3.5, sunAt: [-25, 14, 16], fillSky: 0xb2cbe6, fillGround: 0xbd8450, fillK: 1.15,
    haze: 0xf2c48a, near: 80, far: 600, exposure: 1.02, lamps: 0.25,
  },
  dust: {
    top: 0x8a8f86, mid: 0xd3b88e, low: 0xeebb7c, glow: 0xffdf9c, glowK: 0.7, sky: [-0.8, 0.26, -0.54],
    cloudLit: 0xf3d6a4, cloudShade: 0xb58f68, cloud: 0.8,
    sun: 0xffe3c0, sunK: 2.8, sunAt: [-22, 17, 17], fillSky: 0xd9d2c8, fillGround: 0xb98352, fillK: 1.35,
    haze: 0xe3b67d, near: 34, far: 330, exposure: 1.04, lamps: 0.3,
  },
  sunset: {
    top: 0x3c4f86, mid: 0xc98a8c, low: 0xff9d5c, glow: 0xff9148, glowK: 1.0, sky: [-0.8, 0.09, -0.59],
    cloudLit: 0xffb27a, cloudShade: 0x80627f, cloud: 0.72,
    sun: 0xffba85, sunK: 3.3, sunAt: [-25, 12, 17], fillSky: 0xb2b6e4, fillGround: 0xa07a5c, fillK: 1.35,
    haze: 0xd59a80, near: 70, far: 540, exposure: 1.06, lamps: 0.6,
  },
  dusk: {
    top: 0x1c2a55, mid: 0x5b6a9a, low: 0xf08a5e, glow: 0xff7f4a, glowK: 0.8, sky: [-0.78, 0.03, -0.62],
    cloudLit: 0xe58a78, cloudShade: 0x3f436b, cloud: 0.66,
    sun: 0xffb486, sunK: 2.5, sunAt: [-23, 15, 18], fillSky: 0x8c9fe0, fillGround: 0x8a6464, fillK: 1.5,
    haze: 0x9c7486, near: 60, far: 500, exposure: 1.1, lamps: 1,
  },
};

const STREET: MoodId[] = ['afternoon', 'gold', 'gold', 'dust', 'dust', 'gold', 'sunset', 'sunset', 'dusk', 'dusk'];

/** The light for a level: houses run from afternoon to dusk down the street, the rest play in the gold. */
export function moodFor(id: string | undefined): MoodId {
  const i = HOUSES.findIndex((h) => h.id === id);
  return i < 0 ? 'gold' : (STREET[i] ?? 'gold');
}
