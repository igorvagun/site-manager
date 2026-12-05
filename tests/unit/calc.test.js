import { describe, it, expect, beforeEach } from 'vitest';
import { payFromDayHours, forecastHandover, workingDays, setWorkCalendar, nextWorkday, taskBudget } from '../../src/lib/utils';
import { delayPlan, shiftPlan } from '../../src/views/Schedule';
import { subMath } from '../../src/views/Subcontracts';

// Default calendar: Saturday is the rest day, shift 07:00–16:00 (9 hours).
beforeEach(() => setWorkCalendar(null));

describe('payroll estimate', () => {
  it('pays a standard day at the normal rate', () => {
    const r = payFromDayHours([9], 9, 100);
    expect(r).toMatchObject({ days: 1, hours: 9, regular: 9, overtime: 0, pay: 900 });
  });
  it('pays the first 2 extra hours at 125% and the rest at 150%', () => {
    // 13 hours: 9 regular + 2 × 125% + 2 × 150%
    const r = payFromDayHours([13], 9, 100);
    expect(r.regular).toBe(9);
    expect(r.overtime).toBe(4);
    expect(r.pay).toBe(900 + 250 + 300);
  });
  it('counts overtime per day, not per month', () => {
    const r = payFromDayHours([10, 6], 9, 100);
    expect(r.regular).toBe(15);
    expect(r.overtime).toBe(1);
    expect(r.pay).toBe(1500 + 125);
  });
  it('follows a shorter project shift', () => {
    expect(payFromDayHours([9], 8, 50).pay).toBe(8 * 50 + 1 * 50 * 1.25);
  });
});

describe('handover forecast', () => {
  it('stays on the planned date when progress matches the plan', () => {
    expect(forecastHandover('2026-01-01', '2026-12-27', 40, 40)).toEqual({ forecastEnd: '2026-12-27', slipDays: 0 });
  });
  it('moves later when work is behind plan', () => {
    // 100-day project at half the planned pace → 200 days.
    const r = forecastHandover('2026-01-01', '2026-04-11', 20, 40);
    expect(r.forecastEnd).toBe('2026-07-20');
    expect(r.slipDays).toBe(100);
  });
  it('gives no forecast before there is enough to go on, or when done', () => {
    expect(forecastHandover('2026-01-01', '2026-04-11', 10, 2).forecastEnd).toBeNull();
    expect(forecastHandover('2026-01-01', '2026-04-11', 0, 30).forecastEnd).toBeNull();
    expect(forecastHandover('2026-01-01', '2026-04-11', 100, 90).forecastEnd).toBeNull();
    expect(forecastHandover(null, '2026-04-11', 50, 50).forecastEnd).toBeNull();
  });
});

describe('working calendar', () => {
  it('skips the rest day', () => {
    // 2026-12-04 is a Friday, 2026-12-05 a Saturday.
    expect(nextWorkday('2026-12-04')).toBe('2026-12-06');
    expect(workingDays('2026-11-29', '2026-12-05')).toBe(6);
  });
  it('uses the project calendar', () => {
    setWorkCalendar({ rest_days: [5, 6], shift_start: '08:00', shift_end: '17:00' });
    expect(workingDays('2026-11-29', '2026-12-05')).toBe(5);
    expect(nextWorkday('2026-12-03')).toBe('2026-12-06');
  });
  it('task value is working days × daily cost', () => {
    expect(taskBudget({ start_date: '2026-11-29', end_date: '2026-12-05', daily_cost: 1000 })).toBe(6000);
  });
});

describe('lost days', () => {
  const tasks = [
    { id: 'a', name: 'Done', status: 'done', start_date: '2026-11-01', end_date: '2026-12-10' },
    { id: 'b', name: 'Under way', status: 'active', start_date: '2026-11-29', end_date: '2026-12-08' },
    { id: 'c', name: 'Not started', status: 'pending', start_date: '2026-12-09', end_date: '2026-12-14' },
    { id: 'd', name: 'Finished before', status: 'active', start_date: '2026-11-20', end_date: '2026-11-30' },
  ];
  it('lengthens work under way and moves work not yet started; leaves finished work alone', () => {
    const moves = delayPlan(tasks, '2026-12-01', 2);
    expect(moves.map((m) => m.id)).toEqual(['b', 'c']);
    expect(moves[0]).toMatchObject({ start_date: '2026-11-29', end_date: '2026-12-10' });
    // Two working days after Wed 9 Dec is Fri 11 Dec; two after Mon 14 Dec is Wed 16 Dec.
    expect(moves[1]).toMatchObject({ start_date: '2026-12-11', end_date: '2026-12-16' });
  });
  it('skips rest days when moving dates', () => {
    const [m] = delayPlan([{ id: 'x', status: 'active', start_date: '2026-12-01', end_date: '2026-12-04' }], '2026-12-01', 1);
    expect(m.end_date).toBe('2026-12-06');
  });
});

describe('dependencies', () => {
  it('moves a follower to start after its predecessor, keeping its length, and pushes the chain', () => {
    const tasks = [
      { id: 'a', name: 'Frame', status: 'active', start_date: '2026-12-01', end_date: '2026-12-10' },
      { id: 'b', name: 'Walls', status: 'pending', depends_on: 'a', start_date: '2026-12-08', end_date: '2026-12-11' },
      { id: 'c', name: 'Plaster', status: 'pending', depends_on: 'b', start_date: '2026-12-12', end_date: '2026-12-13' },
    ];
    const moves = shiftPlan(tasks[1], tasks);
    expect(moves).toEqual([
      { id: 'b', name: 'Walls', start_date: '2026-12-11', end_date: '2026-12-14' },
      { id: 'c', name: 'Plaster', start_date: '2026-12-15', end_date: '2026-12-16' },
    ]);
  });
});

describe('subcontract', () => {
  it('due now = contract × completion − retention − payments', () => {
    const m = subMath({ amount: 100000, progress: 50, retention: 5, payments: [{ amount: 20000 }] });
    expect(m).toMatchObject({ earned: 50000, held: 2500, paid: 20000, due: 27500, overpaid: 0, left: 80000 });
  });
  it('releases retention and flags overpayment', () => {
    expect(subMath({ amount: 100000, progress: 50, retention: 5, retention_released: true, payments: [] }).held).toBe(0);
    const m = subMath({ amount: 100000, progress: 10, retention: 5, payments: [{ amount: 20000 }] });
    expect(m.due).toBe(0);
    expect(m.overpaid).toBe(10500);
  });
});
