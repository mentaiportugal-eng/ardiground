import { describe, expect, it } from 'vitest';
import { CHALLENGES, initialValues, markDone } from './challenge-data';

const byId = (id: string) => CHALLENGES.find((c) => c.id === id)!;

describe('challenges', () => {
  it('every mission can be completed with the controls given', () => {
    // A brute-force search over each challenge's controls finds a setting for every mission.
    for (const challenge of CHALLENGES) {
      const choices = challenge.params.map((p) =>
        p.options ? [...p.options] : Array.from({ length: Math.floor((p.range!.max - p.range!.min) / p.range!.step) + 1 }, (_, i) => p.range!.min + i * p.range!.step),
      );
      const solved = new Set<number>();
      const walk = (i: number, values: Record<string, number>): void => {
        if (solved.size === challenge.missions.length) return;
        if (i === challenge.params.length) {
          const readings = challenge.compute(values);
          challenge.missions.forEach((m, k) => m.done(readings, values) && solved.add(k));
          return;
        }
        for (const c of choices[i]) walk(i + 1, { ...values, [challenge.params[i].id]: c });
      };
      walk(0, {});
      expect([...solved].sort(), challenge.id).toEqual(challenge.missions.map((_, k) => k));
    }
  });

  it('no mission is already done at the start', () => {
    for (const challenge of CHALLENGES) {
      const values = initialValues(challenge);
      const readings = challenge.compute(values);
      expect(challenge.missions.filter((m) => m.done(readings, values)).length, challenge.id).toBe(0);
    }
  });

  it('works out an LED resistor like the circuit checks do', () => {
    const r = byId('led-resistor').compute({ ohms: 220, pin: 5 });
    expect(r['current'].value).toBeCloseTo(14.55, 1);
    expect(byId('led-resistor').compute({ ohms: 100, pin: 5 })['current'].danger).toBe(true);
  });

  it('keeps a mission done once it was', () => {
    const challenge = byId('voltage-divider');
    let progress = markDone({}, challenge, { r1: 1000, r2: 1000 });
    expect(progress['voltage-divider']).toEqual([2]);
    progress = markDone(progress, challenge, { r1: 1000, r2: 1800 });
    expect(progress['voltage-divider']).toEqual([0, 2]);
  });
});
