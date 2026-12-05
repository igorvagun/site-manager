import { describe, it, expect } from 'vitest';
import { pluralKey } from '../../src/lib/i18n.jsx';

describe('pluralKey', () => {
  it('picks the Russian one / few / many form', () => {
    expect(pluralKey('ru', 1, 'w')).toBe('w_one');
    expect(pluralKey('ru', 21, 'w')).toBe('w_one');
    expect(pluralKey('ru', 2, 'w')).toBe('w_few');
    expect(pluralKey('ru', 34, 'w')).toBe('w_few');
    expect(pluralKey('ru', 5, 'w')).toBe('w');
    expect(pluralKey('ru', 11, 'w')).toBe('w');
    expect(pluralKey('ru', 12, 'w')).toBe('w');
    expect(pluralKey('ru', 0, 'w')).toBe('w');
  });
  it('uses one / many in Hebrew and English', () => {
    expect(pluralKey('he', 1, 'w')).toBe('w_one');
    expect(pluralKey('he', 2, 'w')).toBe('w');
    expect(pluralKey('en', 1, 'w')).toBe('w_one');
    expect(pluralKey('en', 3, 'w')).toBe('w');
  });
});
