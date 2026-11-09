import { describe, expect, it } from 'vitest';
import { diffLines } from './diff';

describe('diffLines', () => {
  it('marks a new file as all additions', () => {
    expect(diffLines('', 'a\nb')).toEqual([
      { kind: 'add', text: 'a' },
      { kind: 'add', text: 'b' },
    ]);
  });

  it('keeps shared lines and shows the change between them', () => {
    expect(diffLines('a\nold\nc', 'a\nnew\nc')).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'add', text: 'new' },
      { kind: 'remove', text: 'old' },
      { kind: 'same', text: 'c' },
    ]);
  });

  it('reports a deleted file as all removals', () => {
    expect(diffLines('x', '')).toEqual([{ kind: 'remove', text: 'x' }]);
  });
});
