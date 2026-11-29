import { useState, useEffect } from 'react';
import { cn } from '@/lib/utils';
import { supabase } from '@/lib/supabase';
import { useParcs } from '@/hooks/queries/useReferentiel';
import {
  useRoles,
  useModifierUtilisateur,
  useDefinirProfilTechnicien,
  useDefinirPeutIntervenir,
  useDefinirSignalementKarting, useDefinirSignalementAvecValidation,
  useUtilisateursActifs,
  PROFILS_TECHNICIEN,
  type ProfilTechnicien,
  type UtilisateurRow,
} from '@/hooks/queries/useUtilisateurs';
import { roleLabels } from '@/lib/tokens';
import { useAuth } from '@/hooks/useAuth';
import { rolesAttribuables } from '@/lib/acces';

interface Props {
  open: boolean;
  onClose: () => void;
  utilisateur: UtilisateurRow;
}

export function ModaleEditerUtilisateur({ open, onClose, utilisateur }: Props) {
  const { data: parcs } = useParcs();
  const { data: roles } = useRoles();
  const modifierMutation = useModifierUtilisateur();
  const { utilisateur: moi } = useAuth();
  const profilMutation = useDefinirProfilTechnicien();
  // Profil technicien (Arcade / Nikito) : réglé par le chef d'équipe, la direction ou l'admin IT
  const peutReglerProfil = ['chef_maintenance', 'direction', 'admin_it'].includes(moi?.role_code ?? '');
  const [profil, setProfil] = useState<ProfilTechnicien>(utilisateur.profil_technicien ?? 'polyvalent');
  const intervenirMutation = useDefinirPeutIntervenir();
  const [peutIntervenir, setPeutIntervenir] = useState(utilisateur.peut_intervenir ?? false);
  const kartingMutation = useDefinirSignalementKarting();
  const [signaleKarting, setSignaleKarting] = useState(utilisateur.signalement_karting ?? false);
  const avecValidationMutation = useDefinirSignalementAvecValidation();
  const [signaleAvecValidation, setSignaleAvecValidation] = useState(utilisateur.signalement_avec_validation ?? false);
  // Texte indicatif : techniciens déjà dans chaque type (ex. Baptiste, Samy pour Nikito)
  const { data: actifs } = useUtilisateursActifs();
  const membresDuProfil = (code: ProfilTechnicien) =>
    (actifs ?? [])
      .filter((u) => u.role_code === 'technicien' && (u.profil_technicien ?? 'polyvalent') === code && u.id !== utilisateur.id)
      .map((u) => (u.prenom ? u.prenom.charAt(0).toUpperCase() + u.prenom.slice(1) : u.nom))
      .sort((a, b) => a.localeCompare(b, 'fr'));
  // Rôles et parcs proposés à la hauteur de celui qui modifie (même règle qu'en base)
  const attribuables = rolesAttribuables(moi?.role_code);
  const rolesProposes = (roles ?? []).filter((r) => attribuables.includes(r.code));
  const limiteASesParcs = moi?.role_code === 'directeur_parc' || moi?.role_code === 'manager_parc';
  const parcsProposes = limiteASesParcs ? (parcs ?? []).filter((p) => moi?.parc_ids.includes(p.id)) : parcs ?? [];

  const [roleId, setRoleId] = useState(utilisateur.role_id);
  const [parcsChoisis, setParcsChoisis] = useState<string[]>(
    utilisateur.parcs.map((p) => p.parc_id)
  );
  const [estManager, setEstManager] = useState(
    utilisateur.parcs.some((p) => p.est_manager)
  );
  const [actif, setActif] = useState(utilisateur.actif);
  const [erreur, setErreur] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState(false);
  const [resetLoading, setResetLoading] = useState(false);

  useEffect(() => {
    setRoleId(utilisateur.role_id);
    setParcsChoisis(utilisateur.parcs.map((p) => p.parc_id));
    setEstManager(utilisateur.parcs.some((p) => p.est_manager));
    setActif(utilisateur.actif);
    setProfil(utilisateur.profil_technicien ?? 'polyvalent');
    setPeutIntervenir(utilisateur.peut_intervenir ?? false);
    setSignaleKarting(utilisateur.signalement_karting ?? false);
    setSignaleAvecValidation(utilisateur.signalement_avec_validation ?? false);
    setErreur(null);
    setResetSent(false);
  }, [utilisateur]);

  if (!open) return null;

  const roleCode = roles?.find((r) => r.id === roleId)?.code;
  const peutValider = roleId && parcsChoisis.length > 0;

  const enregistrer = async () => {
    if (!peutValider) return;
    setErreur(null);
    try {
      await modifierMutation.mutateAsync({
        utilisateur_id: utilisateur.id,
        role_id: roleId,
        parc_ids: parcsChoisis,
        est_manager: estManager,
        actif,
      });
      if (roleCode === 'technicien' && peutReglerProfil && profil !== (utilisateur.profil_technicien ?? 'polyvalent')) {
        await profilMutation.mutateAsync({ utilisateur_id: utilisateur.id, profil });
      }
      if (peutReglerProfil && peutIntervenir !== (utilisateur.peut_intervenir ?? false)) {
        await intervenirMutation.mutateAsync({ utilisateur_id: utilisateur.id, autorise: peutIntervenir });
      }
      if (peutReglerProfil && signaleKarting !== (utilisateur.signalement_karting ?? false)) {
        await kartingMutation.mutateAsync({ utilisateur_id: utilisateur.id, autorise: roleCode === 'staff_operationnel' && signaleKarting });
      }
      if (peutReglerProfil && signaleAvecValidation !== (utilisateur.signalement_avec_validation ?? false)) {
        await avecValidationMutation.mutateAsync({ utilisateur_id: utilisateur.id, autorise: roleCode === 'staff_operationnel' && signaleAvecValidation });
      }
      onClose();
    } catch (e) {
      setErreur((e as Error).message ?? 'Erreur inconnue');
    }
  };

  return (
    <div className="fixed inset-0 z-[150] bg-black/60 flex items-end md:items-center justify-center md:p-4">
      <div className="w-full md:max-w-[580px] bg-bg-card rounded-t-[18px] md:rounded-[18px] border border-nikito-violet/20 p-5 md:p-6 md:px-[26px] max-h-[90vh] overflow-y-auto">
        <div className="flex justify-between items-start mb-[22px]">
          <div>
            <div className="text-[11px] text-dim tracking-[1.2px] uppercase">
              Modifier
            </div>
            <div className="text-[19px] font-semibold mt-0.5">
              {utilisateur.prenom} {utilisateur.nom}
            </div>
            <div className="text-xs text-dim mt-1">
              {utilisateur.email || 'Connexion PIN'}
            </div>
          </div>
          <button
            onClick={onClose}
            className="bg-bg-deep border border-white/[0.08] text-dim w-[34px] h-[34px] rounded-[10px] text-base"
          >
            x
          </button>
        </div>

        <div className="mb-4">
          <label className="block text-[11px] text-dim uppercase tracking-wider mb-2">
            Role
          </label>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-1.5">
            {rolesProposes.map((r) => (
              <button
                key={r.id}
                onClick={() => setRoleId(r.id)}
                className={cn(
                  'py-2.5 px-2 rounded-lg text-[11px] transition-colors',
                  roleId === r.id
                    ? 'bg-gradient-action border-none text-text font-bold'
                    : 'bg-bg-deep border border-white/[0.08] text-dim hover:border-white/20'
                )}
              >
                {roleLabels[r.code] ?? r.nom}
              </button>
            ))}
          </div>
          {(roleCode === 'manager_parc' || roleCode === 'chef_maintenance' || roleCode === 'directeur_parc') &&
            (moi?.role_code !== 'manager_parc' ||
              (parcsChoisis.length > 0 && parcsChoisis.every((p) => (moi.parcs_manager_principal ?? []).includes(p)))) && (
            <label className="flex items-center gap-2 mt-3 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={estManager}
                onChange={(e) => setEstManager(e.target.checked)}
                className="accent-nikito-pink"
              />
              Manager principal de ses parcs
            </label>
          )}
        </div>

        {roleCode === 'technicien' && peutReglerProfil && (
          <div className="mb-4">
            <label className="block text-[11px] text-dim uppercase tracking-wider mb-2">Type de technicien</label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {PROFILS_TECHNICIEN.map((p) => (
                <button
                  key={p.code}
                  onClick={() => setProfil(p.code)}
                  className={cn(
                    'py-2.5 px-2 rounded-lg text-left transition-colors min-h-[44px]',
                    profil === p.code
                      ? 'bg-nikito-cyan/15 border border-nikito-cyan text-text'
                      : 'bg-bg-deep border border-white/[0.08] text-dim hover:border-white/20'
                  )}
                >
                  <div className="text-[12px] font-semibold">{p.label}</div>
                  <div className="text-[10px] opacity-70">{p.detail}</div>
                  {membresDuProfil(p.code).length > 0 && (
                    <div className="text-[10px] opacity-70 mt-0.5">Actuellement : {membresDuProfil(p.code).join(', ')}</div>
                  )}
                </button>
              ))}
            </div>
            <div className="text-[10px] text-faint mt-1.5">
              Tickets, notifications, équipements et rapports de réparation suivent ce choix, sur tous ses parcs cochés.
            </div>
          </div>
        )}

        {peutReglerProfil && (roleCode === 'directeur_parc' || roleCode === 'manager_parc') && (
          <label className="flex items-start gap-2 mb-4 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={peutIntervenir}
              onChange={(e) => setPeutIntervenir(e.target.checked)}
              className="accent-nikito-pink mt-0.5"
            />
            <span>
              Peut intervenir sur les tickets
              <span className="block text-[10px] text-faint">Démarrer, mettre en attente de pièce et clôturer les tickets de ses parcs</span>
            </span>
          </label>
        )}

        {peutReglerProfil && roleCode === 'staff_operationnel' && (
          <label className="flex items-start gap-2 mb-4 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={signaleKarting}
              onChange={(e) => setSignaleKarting(e.target.checked)}
              className="accent-nikito-pink mt-0.5"
            />
            <span>
              Peut signaler les pannes du karting
              <span className="block text-[10px] text-faint">Bouton « Signaler une panne » sur la tablette, uniquement pour le karting</span>
            </span>
          </label>
        )}

        {peutReglerProfil && roleCode === 'staff_operationnel' && (
          <label className="flex items-start gap-2 mb-4 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={signaleAvecValidation}
              onChange={(e) => setSignaleAvecValidation(e.target.checked)}
              className="accent-nikito-pink mt-0.5"
            />
            <span>
              Peut faire des tickets (avec validation)
              <span className="block text-[10px] text-faint">Tous les équipements de son parc ; le ticket passe dans « À valider » avant d’aller aux techniciens</span>
            </span>
          </label>
        )}

        <div className="mb-4">
          <label className="block text-[11px] text-dim uppercase tracking-wider mb-2">
            Parcs assignes
          </label>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-1.5">
            {parcsProposes.map((p) => {
              const checked = parcsChoisis.includes(p.id);
              return (
                <button
                  key={p.id}
                  onClick={() =>
                    setParcsChoisis(
                      checked
                        ? parcsChoisis.filter((id) => id !== p.id)
                        : [...parcsChoisis, p.id]
                    )
                  }
                  className={cn(
                    'py-2.5 px-2 rounded-lg flex items-center gap-1.5 text-[11px] font-semibold transition-colors',
                    checked
                      ? 'bg-nikito-pink/15 border border-nikito-pink text-text'
                      : 'bg-bg-deep border border-white/[0.08] text-dim hover:border-white/20'
                  )}
                >
                  <span
                    className={cn(
                      'w-3.5 h-3.5 rounded-[3px] flex items-center justify-center text-[10px] font-bold',
                      checked ? 'bg-nikito-pink text-bg-app' : 'border border-white/15'
                    )}
                  >
                    {checked && '\u2713'}
                  </span>
                  {p.code}
                </button>
              );
            })}
          </div>
          {roleCode === 'direction' && (
            <button
              onClick={() => setParcsChoisis((parcs ?? []).map((p) => p.id))}
              className="text-[10px] text-nikito-cyan mt-2 hover:underline"
            >
              Selectionner tous les parcs
            </button>
          )}
        </div>

        <div className="mb-5">
          <label className="block text-[11px] text-dim uppercase tracking-wider mb-2">
            Statut du compte
          </label>
          <div className="flex gap-2">
            <button
              onClick={() => setActif(true)}
              className={cn(
                'flex-1 py-2.5 rounded-lg text-[12px] font-semibold transition-colors',
                actif
                  ? 'bg-green/15 border border-green text-green'
                  : 'bg-bg-deep border border-white/[0.08] text-dim hover:border-white/20'
              )}
            >
              Actif
            </button>
            <button
              onClick={() => setActif(false)}
              className={cn(
                'flex-1 py-2.5 rounded-lg text-[12px] font-semibold transition-colors',
                !actif
                  ? 'bg-red/15 border border-red text-red'
                  : 'bg-bg-deep border border-white/[0.08] text-dim hover:border-white/20'
              )}
            >
              Desactive
            </button>
          </div>
        </div>

        {utilisateur.email && (
          <div className="mb-5">
            <label className="block text-[11px] text-dim uppercase tracking-wider mb-2">
              Mot de passe
            </label>
            <button
              onClick={async () => {
                setResetLoading(true);
                setErreur(null);
                const redirectUrl = `${window.location.origin}/reset-password`;
                const { error } = await supabase.auth.resetPasswordForEmail(utilisateur.email!, {
                  redirectTo: redirectUrl,
                });
                setResetLoading(false);
                if (error) {
                  setErreur(`Echec envoi : ${error.message}`);
                } else {
                  setResetSent(true);
                }
              }}
              disabled={resetSent || resetLoading}
              className={cn(
                'text-[12px] px-4 py-2.5 rounded-lg border min-h-[44px] transition-colors',
                resetSent
                  ? 'border-green/30 text-green bg-green/5 cursor-default'
                  : 'border-white/[0.08] text-dim hover:text-text hover:border-white/20 bg-bg-deep'
              )}
            >
              {resetLoading
                ? 'Envoi...'
                : resetSent
                  ? 'Lien envoye !'
                  : 'Envoyer un lien de reinitialisation'}
            </button>
          </div>
        )}

        {erreur && (
          <div className="bg-red/10 border border-red/30 text-red text-xs p-3 rounded-lg mb-3">
            {erreur}
          </div>
        )}

        <div className="flex flex-col-reverse sm:flex-row gap-2.5 sm:justify-end">
          <button
            onClick={onClose}
            className="bg-transparent border border-white/15 text-dim px-4 py-2.5 rounded-[10px] text-xs min-h-[44px]"
          >
            Annuler
          </button>
          <button
            onClick={enregistrer}
            disabled={!peutValider || modifierMutation.isPending || profilMutation.isPending || intervenirMutation.isPending || kartingMutation.isPending}
            className={cn(
              'bg-gradient-cta text-text px-6 py-2.5 rounded-[10px] text-[13px] font-bold min-h-[44px]',
              (!peutValider || modifierMutation.isPending) && 'opacity-40 cursor-not-allowed'
            )}
          >
            {modifierMutation.isPending ? 'Enregistrement...' : 'Enregistrer'}
          </button>
        </div>
      </div>
    </div>
  );
}
