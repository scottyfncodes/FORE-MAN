//! Bakes the broken faces of MapSynth's solid materials into one grey sheet for FORE MAN.
//! Rows: brick, concrete, plaster, wood. Left half: relief. Right half: tone (brightness round its mean).
use mapsynth::solid::{At, Face, Matter, look};
const N: usize = 128;

fn main() {
    let out = std::env::args().nth(1).expect("OUT.png");
    // What it is, and how many metres of the real material one tile holds (the game's bricks are
    // three times life size and seen from twenty metres, so a tile is spread over 1.2 m of house).
    let rows = [(Matter::Brick, 0.17f32), (Matter::Concrete, 0.17), (Matter::Drywall, 0.09), (Matter::Pine, 0.075)];
    let mut sheet = image::GrayImage::new(2 * N as u32, (rows.len() * N) as u32);
    for (r, (m, wide)) in rows.into_iter().enumerate() {
        let step = wide / N as f32;
        let at = |x: f32, y: f32| {
            let l = look(m, &At { p: [0.0, x * step, y * step], n: [1.0, 0.0, 0.0], half: [9.0, 9.0, 9.0], seed: 11, px: step, face: Face::Broken, ..At::default() });
            [l.height, 0.2126 * l.albedo[0] + 0.7152 * l.albedo[1] + 0.0722 * l.albedo[2]]
        };
        // Tiling: the last quarter fades into what lies before the start.
        let fade = |i: usize| ((i as f32 - 0.75 * N as f32) / (0.25 * N as f32)).clamp(0.0, 1.0);
        let mut px = vec![[0.0f32; 2]; N * N];
        for y in 0..N {
            for x in 0..N {
                let (fx, fy, n) = (fade(x), fade(y), N as f32);
                for (w, dx, dy) in [((1.0 - fx) * (1.0 - fy), 0.0, 0.0), (fx * (1.0 - fy), n, 0.0), ((1.0 - fx) * fy, 0.0, n), (fx * fy, n, n)] {
                    if w > 0.0 {
                        let v = at(x as f32 - dx, y as f32 - dy);
                        for k in 0..2 { px[y * N + x][k] += w * v[k]; }
                    }
                }
            }
        }
        for k in 0..2 {
            let mean = px.iter().map(|p| p[k]).sum::<f32>() / px.len() as f32;
            let dev = (px.iter().map(|p| (p[k] - mean).powi(2)).sum::<f32>() / px.len() as f32).sqrt();
            eprintln!("{} {}: mean {mean:.5} dev {dev:.5} rel {:.3}", m.name(), ["height", "tone"][k], dev / mean);
            for y in 0..N {
                for x in 0..N {
                    // 128 is the mean; 2.6 deviations fill the range.
                    let v = 128.0 + (px[y * N + x][k] - mean) / dev * 127.0 / 2.6;
                    sheet.put_pixel((x + k * N) as u32, (r * N + y) as u32, image::Luma([v.round().clamp(0.0, 255.0) as u8]));
                }
            }
        }
    }
    sheet.save(&out).expect("save");
}
