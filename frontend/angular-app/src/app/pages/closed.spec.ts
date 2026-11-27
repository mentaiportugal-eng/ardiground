import { describe, expect, it } from 'vitest';
import { inviteToken } from './closed';

describe('inviteToken', () => {
  const token = 'Pil1azhXT4QSwYxtTKlcksS4JtrESxNhRgyCZoVLTac';

  it('reads the token from a whole join link', () => {
    expect(inviteToken(`https://ardiground.example/join/${token}`)).toBe(token);
    expect(inviteToken(`  http://localhost:4300/join/${token}/  `)).toBe(token);
  });

  it('accepts the token on its own', () => {
    expect(inviteToken(token)).toBe(token);
  });

  it('refuses anything else', () => {
    expect(inviteToken('https://ardiground.example/projects/123')).toBeNull();
    expect(inviteToken('short')).toBeNull();
    expect(inviteToken('')).toBeNull();
  });
});
