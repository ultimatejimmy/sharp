import { describe, expect, it } from 'vitest';
import { fault, trail } from '../src/trail';

describe('what a problem report adds', () => {
  it('keeps the last few faults, without addresses', () => {
    for (let i = 0; i < 12; i++) fault(`Passkey: UnknownError ${i} for a@example.com at https://example.com/x`);
    const { faults } = trail(); expect(faults).toHaveLength(8);
    expect(faults.at(-1)).toMatch(/Passkey: UnknownError 11 for \(email\) at \(address\)$/);
  });
});
