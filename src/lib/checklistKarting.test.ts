import { describe, expect, it } from 'vitest';
import { checklistKartingComplete, estActiviteKarting, texteChecklistKarting } from './checklistKarting';

describe('checklist karting', () => {
  it('reconnaît l’activité Karting', () => {
    expect(estActiviteKarting('Karting')).toBe(true);
    expect(estActiviteKarting('Trampoline')).toBe(false);
    expect(estActiviteKarting(null)).toBe(false);
  });
  it('exige les 4 réponses', () => {
    expect(checklistKartingComplete({ pression_pneus: true, freins: false, checking_kart: true })).toBe(false);
    expect(checklistKartingComplete({ pression_pneus: true, freins: false, checking_kart: true, ventilateurs: false })).toBe(true);
  });
  it('écrit le compte-rendu', () => {
    const t = texteChecklistKarting({ pression_pneus: true, freins: false, checking_kart: true, ventilateurs: true });
    expect(t).toContain('Pression des pneus vérifiée : OUI');
    expect(t).toContain('Freins vérifiés : NON');
  });
});
