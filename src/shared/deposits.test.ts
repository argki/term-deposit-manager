import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  addMonthsToIsoDate,
  addTermYmdToIsoDate,
  addYearsToIsoDate,
  calcTermYearsMonthsFromDates,
  calcTermYmdFromDates,
  calculateEstimatedInterest,
  diffDays,
  enrichDeposit,
  enrichDeposits,
  formatDepositTerm,
  formatRemainingPeriod,
  formatTermYearsMonths,
  formatTermYmd,
  getDepositTraceChain,
  summarizeByMaturityYear,
  summarizePortfolio,
  termYearsToYearsMonths,
  termYmdToTermYears,
  yearsMonthsToTermYears,
} from './deposits.js';
import type { DepositRecord } from './types.js';

function makeDeposit(overrides: Partial<DepositRecord> = {}): DepositRecord {
  return {
    id: 'dep-1',
    bankName: 'A銀行',
    startDate: '2026-01-02',
    maturityDate: '2027-01-02',
    termYears: 1,
    baseRate: 1.0,
    campaignRate: 0,
    totalRate: 1.0,
    campaignNote: '',
    amount: 1_000_000,
    maturityInterest: null,
    status: 'active',
    parentDepositId: null,
    rolledOverToId: null,
    createdAt: '2026-01-02T00:00:00Z',
    updatedAt: '2026-01-02T00:00:00Z',
    ...overrides,
  };
}

describe('deposits domain logic', () => {
  it('computes diffDays and addYearsToIsoDate accurately', () => {
    expect(diffDays('2026-11-22', '2026-12-12')).toBe(20);
    expect(addYearsToIsoDate('2026-07-04', 3)).toBe('2029-07-04');
    expect(addYearsToIsoDate('2026-07-04', 0.5)).toBe('2027-01-04');
  });

  it('marks active deposits within maturingSoonDays as maturing_soon', () => {
    const ref = '2026-11-22';
    const soon = enrichDeposit(makeDeposit({ maturityDate: '2026-12-12' }), DEFAULT_SETTINGS, ref);
    expect(soon.effectiveStatus).toBe('maturing_soon');
    expect(soon.daysUntilMaturity).toBe(20);

    const later = enrichDeposit(makeDeposit({ maturityDate: '2027-07-18' }), DEFAULT_SETTINGS, ref);
    expect(later.effectiveStatus).toBe('active');

    const matured = enrichDeposit(
      makeDeposit({ maturityDate: '2026-12-12', status: 'matured' }),
      DEFAULT_SETTINGS,
      ref,
    );
    expect(matured.effectiveStatus).toBe('matured');
  });

  it('identifies rollover candidates when remainingYears >= min and totalRate < max', () => {
    const ref = '2026-11-22';
    const lowLong = enrichDeposit(
      makeDeposit({ maturityDate: '2030-04-02', totalRate: 0.7 }),
      DEFAULT_SETTINGS,
      ref,
    );
    expect(lowLong.isRolloverCandidate).toBe(true);

    const highLong = enrichDeposit(
      makeDeposit({ maturityDate: '2030-04-02', totalRate: 1.5 }),
      DEFAULT_SETTINGS,
      ref,
    );
    expect(highLong.isRolloverCandidate).toBe(false);
  });

  it('calculates portfolio summary excluding matured and rolled_over deposits', () => {
    const ref = '2026-11-22';
    const computed = enrichDeposits(
      [
        makeDeposit({ id: '1', bankName: 'A銀行', amount: 1_000_000, totalRate: 1.0, maturityDate: '2026-12-12' }),
        makeDeposit({ id: '2', bankName: 'B銀行', amount: 2_000_000, totalRate: 1.5, maturityDate: '2029-07-04' }),
        makeDeposit({ id: '3', bankName: 'B銀行', amount: 500_000, totalRate: 0.8, status: 'rolled_over' }),
        makeDeposit({ id: '4', bankName: 'C銀行', amount: 0, totalRate: 0.65, status: 'matured' }),
      ],
      DEFAULT_SETTINGS,
      ref,
    );

    const summary = summarizePortfolio(computed);
    expect(summary.totalActiveAmount).toBe(3_000_000);
    expect(summary.activeCount).toBe(2);
    expect(summary.maturingSoonCount).toBe(1);
    expect(summary.maturingSoonAmount).toBe(1_000_000);
    expect(summary.inactiveCount).toBe(2);
    expect(summary.weightedAverageRate).toBe(1.333);

    const byYear = summarizeByMaturityYear(computed);
    expect(byYear).toEqual([
      { year: '2026', amount: 1_000_000, count: 1 },
      { year: '2029', amount: 2_000_000, count: 1 },
    ]);
  });

  it('builds trace chain from any node in a rollover chain', () => {
    const computed = enrichDeposits([
      makeDeposit({ id: 'a', status: 'rolled_over', rolledOverToId: 'b' }),
      makeDeposit({ id: 'b', status: 'rolled_over', parentDepositId: 'a', rolledOverToId: 'c' }),
      makeDeposit({ id: 'c', status: 'active', parentDepositId: 'b' }),
    ]);

    expect(getDepositTraceChain('b', computed).map((d) => d.id)).toEqual(['a', 'b', 'c']);
    expect(getDepositTraceChain('c', computed).map((d) => d.id)).toEqual(['a', 'b', 'c']);
  });

  it('computes gross and net estimated interest', () => {
    const { gross, net } = calculateEstimatedInterest(1_000_000, 1.0, 1);
    expect(gross).toBe(10_000);
    expect(net).toBe(7_968);
  });

  it('converts and formats termYears as years and months', () => {
    expect(termYearsToYearsMonths(0)).toEqual({ years: 0, months: 0 });
    expect(termYearsToYearsMonths(0.25)).toEqual({ years: 0, months: 3 });
    expect(termYearsToYearsMonths(0.4)).toEqual({ years: 0, months: 5 });
    expect(termYearsToYearsMonths(0.5)).toEqual({ years: 0, months: 6 });
    expect(termYearsToYearsMonths(1.5)).toEqual({ years: 1, months: 6 });

    expect(yearsMonthsToTermYears(0, 6)).toBe(0.5);
    expect(yearsMonthsToTermYears(0, 3)).toBe(0.25);
    expect(yearsMonthsToTermYears(1, 6)).toBe(1.5);
    expect(termYearsToYearsMonths(yearsMonthsToTermYears(0, 5))).toEqual({ years: 0, months: 5 });

    expect(formatTermYearsMonths(0)).toBe('-');
    expect(formatTermYearsMonths(0.5)).toBe('6ヶ月');
    expect(formatTermYearsMonths(1)).toBe('1年');
    expect(formatTermYearsMonths(1.5)).toBe('1年6ヶ月');
  });

  it('formats remaining periods consistently including leap years', () => {
    expect(formatRemainingPeriod(0)).toBe('満期到来');
    expect(formatRemainingPeriod(20)).toBe('20日');
    expect(formatRemainingPeriod(152)).toBe('5ヶ月');
    expect(formatRemainingPeriod(182)).toBe('6ヶ月');
    expect(formatRemainingPeriod(365)).toBe('1年');
    expect(formatRemainingPeriod(366)).toBe('1年');
    expect(formatRemainingPeriod(548)).toBe('1年6ヶ月');
  });

  it('clamps month-end dates when adding months or years', () => {
    expect(addMonthsToIsoDate('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonthsToIsoDate('2024-01-31', 1)).toBe('2024-02-29');
    expect(addYearsToIsoDate('2024-02-29', 1)).toBe('2025-02-28');
    expect(addYearsToIsoDate('2026-03-31', 0.25)).toBe('2026-06-30');
  });

  it('derives years and months from start and maturity dates', () => {
    expect(calcTermYearsMonthsFromDates('2026-01-01', '2026-07-01')).toEqual({
      years: 0,
      months: 6,
    });
    expect(calcTermYearsMonthsFromDates('2026-01-31', '2026-02-28')).toEqual({
      years: 0,
      months: 1,
    });
    expect(calcTermYearsMonthsFromDates('2026-04-01', '2027-10-01')).toEqual({
      years: 1,
      months: 6,
    });
    expect(calcTermYearsMonthsFromDates('2026-07-01', '2026-06-01')).toBeNull();
  });

  it('supports exact year-month-day calculations including under 15 days', () => {
    expect(calcTermYmdFromDates('2026-07-01', '2026-07-10')).toEqual({
      years: 0,
      months: 0,
      days: 9,
    });
    expect(calcTermYmdFromDates('2026-04-01', '2026-10-06')).toEqual({
      years: 0,
      months: 6,
      days: 5,
    });
    expect(calcTermYmdFromDates('2026-01-31', '2026-02-28')).toEqual({
      years: 0,
      months: 1,
      days: 0,
    });
    expect(calcTermYmdFromDates('2024-02-29', '2025-02-28')).toEqual({
      years: 1,
      months: 0,
      days: 0,
    });
    expect(calcTermYmdFromDates('2026-07-01', '2026-07-01')).toBeNull();
    expect(calcTermYmdFromDates('2026-07-02', '2026-07-01')).toBeNull();

    expect(addTermYmdToIsoDate('2026-07-01', { years: 0, months: 0, days: 9 })).toBe('2026-07-10');
    expect(addTermYmdToIsoDate('2026-04-01', { years: 0, months: 6, days: 5 })).toBe('2026-10-06');
    expect(addTermYmdToIsoDate('2026-01-31', { years: 0, months: 1, days: 0 })).toBe('2026-02-28');

    expect(formatTermYmd({ years: 0, months: 0, days: 9 })).toBe('9日');
    expect(formatTermYmd({ years: 1, months: 2, days: 3 })).toBe('1年2ヶ月3日');
    expect(formatTermYmd({ years: 0, months: 0, days: 0 })).toBe('-');

    const withYmd = makeDeposit({
      startDate: '2026-07-01',
      maturityDate: '2026-07-10',
      termYmd: { years: 0, months: 0, days: 9 },
      termYears: termYmdToTermYears({ years: 0, months: 0, days: 9 }),
    });
    expect(formatDepositTerm(withYmd)).toBe('9日');
    const enriched = enrichDeposit(withYmd, DEFAULT_SETTINGS, '2026-07-01');
    expect(enriched.remainingYmd).toEqual({ years: 0, months: 0, days: 9 });
  });
});
