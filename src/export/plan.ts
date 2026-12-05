// The timeline of an exported video: which scene comes up when. Pure: no DOM, no encoder.
import type { TrackAnalysis } from '../audio/offline';
import { pickPreset, type TransitionStyle } from '../director/director';
import type { Library } from '../director/library';

export interface PlanEntry {
  t: number; // when the blend starts
  idx: number;
  blend: number;
  reason: string;
}

function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Song-level director: one look per section, phrase changes inside long sections, hard cuts on drops. */
export function planTimeline(an: TrackAnalysis, lib: Library, o: { style: TransitionStyle; pace: number; hardCuts: boolean; favoritesOnly: boolean; seed: number }): PlanEntry[] {
  const rnd = mulberry32(o.seed);
  const beat = an.bpm > 0 ? 60 / an.bpm : 0.5;
  const downbeats: number[] = [];
  for (const t of an.bars) downbeats.push(t);
  const chosen: number[] = [];
  const plan: PlanEntry[] = [];
  const blendBeats = (energy: number) => {
    if (o.style === 'classic') return 2.7 / beat;
    if (o.style === 'punchy') return energy > 0.6 ? 1 : energy > 0.35 ? 2 : 4;
    return energy > 0.7 ? 4 : energy > 0.4 ? 8 : 16;
  };
  const choose = (energy: number, brightness: number, relation: 'variation' | 'contrast' | 'any' = 'any') => {
    const cur = chosen.length ? lib.info[chosen[chosen.length - 1]] : undefined;
    const idx = pickPreset(lib, { energy, brightness, percussive: an.bpm > 0 ? 0.35 + 0.55 * energy : 0.15 }, {
      recent: chosen.slice(-60),
      random: rnd,
      favoritesOnly: o.favoritesOnly,
      temperature: 0.8,
      near: cur,
      nearWeight: relation === 'variation' ? 0.3 : relation === 'contrast' ? -0.12 : 0,
    });
    chosen.push(idx);
    return idx;
  };

  // The same rules as the live director: scenes belong to sections (when the chorus comes back, so does what it
  // looked like); a scene stays for a long phrase; a change between parts of the same weight waits until the scene
  // has had its time, a real change of character goes through.
  const scenes = new Map<string, number[]>();
  let lastT = -1e9; // when the scene on screen came up
  let last = { energy: 0.5, brightness: 0.5 }; // …and what the music was like then
  an.sections.forEach((s, si) => {
    if (s.role === 'silence') return; // the picture runs on through a silence
    const mine = scenes.get(s.label) ?? [];
    scenes.set(s.label, mine);
    let slot = 0;
    const sceneFor = (relation: 'variation' | 'contrast') => {
      if (slot < mine.length) {
        chosen.push(mine[slot]);
        return mine[slot++];
      }
      const idx = choose(s.energy, s.brightness, relation);
      mine.push(idx);
      slot++;
      return idx;
    };
    const longHold = (o.style === 'classic' ? 14 : 40 - 14 * s.energy) / o.pace;
    // section boundary
    if (!plan.length) {
      plan.push({ t: 0, idx: sceneFor('contrast'), blend: 0, reason: 'start' });
      lastT = 0;
      last = s;
    } else {
      // a jump in energy gets a cut; a chorus needs less of a jump than anything else
      const drop = o.hardCuts && s.jump > (s.role === 'chorus' ? 0.18 : 0.28);
      const change = Math.abs(s.energy - last.energy) + 0.6 * Math.abs(s.brightness - last.brightness);
      const hold = ((o.style === 'classic' ? 12 : 30 - 8 * s.energy) / o.pace) * (change > 0.25 ? 0.45 : 1);
      // too short to carry a scene of its own (a fill, a pickup): let the picture run through it
      const passing = s.t1 - s.t0 < 6 && !drop;
      // a drop outranks a quieter change made just before it
      const prev = plan[plan.length - 1];
      if (drop && s.t0 - lastT <= 6 && plan.length > 1 && prev.reason !== 'drop' && prev.reason !== 'phrase') {
        plan.pop();
        lastT = -1e9;
      }
      if (!passing && (s.t0 - lastT >= hold || (drop && s.t0 - lastT > 6))) {
        const blend = drop ? (o.style === 'smooth' ? 0.25 : 0.15) : Math.min(10, blendBeats(s.energy) * beat);
        // centre smooth blends on the bar line so the new scene "arrives" on the downbeat
        plan.push({ t: Math.max(0, s.t0 - (drop ? 0 : blend * 0.5)), idx: sceneFor('contrast'), blend, reason: drop ? 'drop' : s.jump < -0.28 ? 'break' : s.repeat > 0 ? 'return' : 'section' });
        lastT = s.t0;
        last = s;
      }
    }
    // inside a long section: a variation once the scene has had a long phrase
    const phraseBars = s.energy > 0.55 ? 8 : 16;
    const bars = downbeats.filter((d) => d > s.t0 + 0.5 && d < s.t1 - 8);
    for (let b = phraseBars; b < bars.length; b += phraseBars) {
      if (bars[b] - lastT < longHold) continue;
      const blend = Math.min(10, blendBeats(s.energy) * beat);
      plan.push({ t: Math.max(0, bars[b] - blend * 0.5), idx: sceneFor('variation'), blend, reason: 'phrase' });
      lastT = bars[b];
      last = s;
    }
  });
  // no beat grid (ambient / speech): change every ~30 s with long blends
  if (an.beats.length < 8) {
    for (let t = 30 / o.pace; t < an.duration - 10; t += 30 / o.pace) plan.push({ t, idx: choose(0.3, 0.5), blend: 6, reason: 'time' });
  }
  plan.sort((a, b) => a.t - b.t);
  // drop overlaps: a blend must finish before the next one starts
  const out: PlanEntry[] = [];
  for (const e of plan) {
    const prev = out[out.length - 1];
    if (prev && e.t < prev.t + prev.blend + 2 && e.reason === 'phrase') continue;
    if (prev && prev.idx === e.idx) continue;
    out.push(e);
  }
  return out;
}

