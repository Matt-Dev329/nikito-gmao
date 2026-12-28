import { describe, expect, it } from 'vitest';
import { activitesDuParc, dureeLisible } from './fermetures';

describe('fermetures', () => {
  it('formate les durées', () => {
    const d = '2026-12-28T10:00:00Z';
    expect(dureeLisible(d, '2026-12-28T10:45:00Z')).toBe('45 min');
    expect(dureeLisible(d, '2026-12-28T12:15:00Z')).toBe('2 h 15');
    expect(dureeLisible(d, '2026-12-28T13:00:00Z')).toBe('3 h');
    expect(dureeLisible(d, '2026-12-31T14:00:00Z')).toBe('3 j 4 h');
  });
  it('liste les activités du parc avec « Autre » à la fin', () => {
    const l = activitesDuParc('ALF');
    expect(l[0]).toBe('Trampoline');
    expect(l[l.length - 1]).toBe('Autre');
    expect(l.filter((a) => a === 'Autre')).toHaveLength(1);
    expect(activitesDuParc(undefined)).toEqual(['Autre']);
  });
});
