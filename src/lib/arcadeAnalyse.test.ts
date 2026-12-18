import { describe, expect, it } from 'vitest';
import { actionUtile, calculerStats, formatDelai, formatFrequence, intervalleMoyenJours, typePanne, type TicketArcadeResolu } from './arcadeAnalyse';

const base: TicketArcadeResolu = {
  id: '1',
  numero_bt: 'BT-1',
  titre: null,
  symptome: null,
  description: null,
  parc_code: 'DOM',
  equipement_id: 'e1',
  equipement_code: 'LUCK-DOM-055',
  equipement_libelle: ' Lucky pong ',
  declare_le: '2026-11-01T10:00:00Z',
  resolu_le: '2026-11-01T14:00:00Z',
  diagnostics: null,
  actions: null,
  intervenants: null,
  premier_coup: true,
  nb_interventions: 1,
  minutes_intervention: 30,
};

describe('typePanne', () => {
  it('classe les pannes courantes des arcades', () => {
    expect(typePanne({ ...base, titre: 'Joue gratuitement, quand on scan la carte' })).toBe('gratuit');
    expect(typePanne({ ...base, diagnostics: 'Palets coincés' })).toBe('blocage');
    expect(typePanne({ ...base, diagnostics: 'Manque de balles' })).toBe('consommables');
    expect(typePanne({ ...base, diagnostics: 'SACOA hors connexion' })).toBe('lecteur');
    expect(typePanne({ ...base, titre: 'Écran noir' })).toBe('ecran');
    expect(typePanne({ ...base, titre: 'Le jeu ne s’allume pas' })).toBe('alimentation');
    expect(typePanne({ ...base, titre: 'Joystick cassé', diagnostics: 'Joystick non fonctionnel' })).toBe('commandes');
    expect(typePanne({ ...base, diagnostics: 'Serrure cassée' })).toBe('mecanique');
    expect(typePanne({ ...base, titre: 'Bizarre' })).toBe('autre');
  });
});

describe('calculerStats', () => {
  it('classe les machines par nombre de pannes', () => {
    const s = calculerStats([
      base,
      { ...base, id: '2', resolu_le: '2026-11-02T10:00:00Z', premier_coup: false },
      { ...base, id: '3', equipement_id: 'e2', equipement_libelle: 'Billard', parc_code: 'SGB' },
    ]);
    expect(s.total).toBe(3);
    expect(s.machinesTouchees).toBe(2);
    expect(s.machines[0].nom).toBe('Lucky pong');
    expect(s.machines[0].pannes).toBe(2);
    expect(s.tauxPremierCoup).toBeCloseTo(2 / 3);
    expect(s.parParc[0]).toEqual({ parc: 'DOM', n: 2 });
    expect(s.minutesIntervention).toBe(90);
  });
});

describe('actionUtile / formatDelai', () => {
  it('écarte les clôtures rapides sans contenu', () => {
    expect(actionUtile('Clôture rapide : réparer')).toBe(false);
    expect(actionUtile('Top')).toBe(false);
    expect(actionUtile('Changement du moteur de porte')).toBe(true);
  });
  it('affiche des délais lisibles', () => {
    expect(formatDelai(null)).toBe('—');
    expect(formatDelai(3)).toBe('3 h');
    expect(formatDelai(72)).toBe('3 j');
  });
});

describe('fréquence des pannes', () => {
  it('calcule les jours moyens entre deux pannes, doublons du jour fusionnés', () => {
    expect(intervalleMoyenJours(['2026-11-01T10:00:00Z'])).toBeNull();
    expect(intervalleMoyenJours(['2026-11-01T10:00:00Z', '2026-11-01T15:00:00Z', '2026-11-11T10:00:00Z', '2026-11-21T10:00:00Z'])).toBeCloseTo(10);
  });
  it('affiche une fréquence lisible', () => {
    expect(formatFrequence(null)).toBe('—');
    expect(formatFrequence(0.5)).toBe('2 fois par jour');
    expect(formatFrequence(1)).toBe('tous les jours');
    expect(formatFrequence(12.4)).toBe('tous les 12 j');
    expect(formatFrequence(90)).toBe('tous les 3 mois');
  });
});
