import { ProjectValidation } from '../../core/api';

export type CheckState = 'pass' | 'warn' | 'fail' | 'unknown';

export interface CheckItem {
  text: string;
  state: CheckState;
}

export interface CheckGroup {
  title: string;
  items: CheckItem[];
}

export interface CheckSummary {
  groups: CheckGroup[];
  total: number;
  passed: number;
  /** Warnings and failures: what needs a look. */
  issues: number;
  /** Not confirmable from the catalogue's data. */
  unknown: number;
  /** Everything that is not a pass: what the person should look at. */
  attention: number;
}

const STATE = { ok: 'pass', warning: 'warn', error: 'fail', unknown: 'unknown' } as const;

/** Every deterministic check the server ran, gathered into the groups the project panel shows. */
export function summarizeChecks(validation: ProjectValidation | null): CheckSummary {
  const groups: CheckGroup[] = [];
  if (validation) {
    const add = (title: string, checks: { message: string; severity: keyof typeof STATE }[]) => {
      if (checks.length) groups.push({ title, items: checks.map((c) => ({ text: c.message, state: STATE[c.severity] })) });
    };
    add('Fit', validation.model.checks);
    add('Wiring', validation.circuit.checks);
    add('Firmware', validation.firmware.checks);
  }
  const items = groups.flatMap((g) => g.items);
  return {
    groups,
    total: items.length,
    passed: items.filter((i) => i.state === 'pass').length,
    issues: items.filter((i) => i.state === 'warn' || i.state === 'fail').length,
    unknown: items.filter((i) => i.state === 'unknown').length,
    attention: items.filter((i) => i.state !== 'pass').length,
  };
}

const BY_NAME: [RegExp, string][] = [
  [/resistor/i, 'R'],
  [/capacitor/i, 'C'],
  [/mosfet|transistor/i, 'Q'],
  [/\bled\b|diode/i, 'D'],
  [/button|switch/i, 'SW'],
  [/buzzer|speaker/i, 'BZ'],
  [/relay/i, 'K'],
  [/motor|fan|servo/i, 'M'],
  [/usb|connector|header|jack|terminal/i, 'J'],
];
const BY_CATEGORY: Record<string, string> = { board: 'U', display: 'DS', sensor: 'U', input: 'SW', actuator: 'M', power: 'PS' };

/** A schematic-style reference (R1, D2, U1) for each part, numbered per prefix in list order. */
export function referenceDesignators(
  parts: readonly { instance_id: string; name: string; category?: string | null }[],
): Map<string, string> {
  const counts = new Map<string, number>();
  const out = new Map<string, string>();
  for (const part of parts) {
    const prefix = BY_NAME.find(([pattern]) => pattern.test(part.name))?.[1] ?? BY_CATEGORY[part.category ?? ''] ?? 'P';
    const n = (counts.get(prefix) ?? 0) + 1;
    counts.set(prefix, n);
    out.set(part.instance_id, `${prefix}${n}`);
  }
  return out;
}
