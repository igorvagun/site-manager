import { describe, it, expect } from 'vitest';
import { canSeeMoney } from '../../src/lib/roles';
import { PROJECT_APPS } from '../../src/lib/apps';

describe('money is for managers only', () => {
  it('canSeeMoney', () => {
    expect(canSeeMoney({ role: 'manager' })).toBe(true);
    expect(canSeeMoney({ role: 'foreman' })).toBe(false);
    expect(canSeeMoney({ role: 'worker' })).toBe(false);
    expect(canSeeMoney(null)).toBe(false);
  });
  it('apps that are about money open for the manager only', () => {
    const money = PROJECT_APPS.filter((a) => ['budget', 'receipts', 'subs', 'insights'].includes(a.id));
    expect(money).toHaveLength(4);
    money.forEach((a) => expect(a.roles, a.id).toEqual(['manager']));
  });
});
