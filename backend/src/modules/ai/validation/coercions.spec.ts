import { coerceStringArray } from './coercions';

describe('coerceStringArray', () => {
  it('returns arrays unchanged', () => {
    const input = ['a', 'b'];
    expect(coerceStringArray(input)).toBe(input);
  });

  it('wraps a non-empty string in a single-element array', () => {
    expect(coerceStringArray('Only public sources were available.')).toEqual([
      'Only public sources were available.',
    ]);
  });

  it('trims whitespace before wrapping', () => {
    expect(coerceStringArray('  spaced limitation  ')).toEqual([
      'spaced limitation',
    ]);
  });

  it('maps empty or whitespace-only strings to an empty array', () => {
    expect(coerceStringArray('')).toEqual([]);
    expect(coerceStringArray('   ')).toEqual([]);
  });

  it('maps single empty-list sentinels to an empty array (case-insensitive)', () => {
    expect(coerceStringArray('None')).toEqual([]);
    expect(coerceStringArray('n/a')).toEqual([]);
    expect(coerceStringArray('  NIL ')).toEqual([]);
  });

  it('does not treat a sentinel embedded in real prose as empty', () => {
    expect(coerceStringArray('None of the incumbents serve SMBs.')).toEqual([
      'None of the incumbents serve SMBs.',
    ]);
  });

  it('maps null to an empty array (default only catches undefined)', () => {
    expect(coerceStringArray(null)).toEqual([]);
  });

  it('passes undefined through so the field default applies', () => {
    expect(coerceStringArray(undefined)).toBeUndefined();
  });

  it('passes through invalid types so Zod can reject them', () => {
    expect(coerceStringArray(42)).toBe(42);
    expect(coerceStringArray({ text: 'nope' })).toEqual({ text: 'nope' });
  });
});
