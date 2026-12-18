import type { ReactNode } from 'react';

/**
 * Texte de la procédure « Évacuation Airspace SGB – coupure de courant »
 * (rédaction Ryad Neki, validation Rayan Ghozayel, 18/12/2026). Les champs
 * « à compléter » viennent de la base (procedures_parc.infos).
 */
export const ASTREINTE = '07 50 74 48 05';

export interface InfosAirspace {
  capacite_max?: string | null;
  tableau_amont?: string | null;
}

export const CHAMPS_A_COMPLETER: { cle: keyof InfosAirspace; label: string; aide: string }[] = [
  { cle: 'capacite_max', label: 'Capacité maximale (utilisateurs)', aide: 'Nombre maximum d’utilisateurs dans l’Airspace, à afficher à l’entrée' },
  { cle: 'tableau_amont', label: 'Tableau et disjoncteur(s) en amont', aide: 'Où couper / réarmer l’alimentation des souffleries (à identifier par la maintenance)' },
];

/** Fiche réflexe : à afficher près de l'Airspace, montrée en premier */
export function FicheReflexeAirspace() {
  const etapes: [string, string][] = [
    ['SIFFLER', 'et crier « Tout le monde sort ! »'],
    ['BLOQUER', 'l’entrée'],
    ['FAIRE SORTIR', 'par la sortie la plus proche, assis, sans sauter'],
    ['VÉRIFIER', 'que chaque jeu est vide, en soulevant la toile'],
    ['SOUFFLERIES SUR OFF', ', Airspace fermé'],
    ['APPELER', `le manager et la maintenance (astreinte) ${ASTREINTE}`],
  ];
  return (
    <div className="rounded-xl border-2 border-red/60 bg-red/10 p-4">
      <div className="text-[13px] font-bold text-red uppercase tracking-wide">Coupure de courant – évacuation Airspace</div>
      <ol className="m-0 mt-3 p-0 list-none flex flex-col gap-2">
        {etapes.map(([fort, suite], i) => (
          <li key={fort} className="flex gap-3 items-start text-[15px]">
            <span className="shrink-0 w-7 h-7 rounded-full bg-red text-text text-[13px] font-bold flex items-center justify-center">{i + 1}</span>
            <span>
              <strong>{fort}</strong>
              {suite.startsWith(',') ? suite : ` ${suite}`}
            </span>
          </li>
        ))}
      </ol>
      <div className="mt-3 text-[14px]">
        Urgence médicale : <strong>15</strong> ou <strong>112</strong>. Dégonflage complet en 6 à 7 min : on évacue tout de suite, on cherche la cause
        après.
      </div>
    </div>
  );
}

const T = ({ children }: { children: ReactNode }) => <h3 className="text-[15px] font-semibold mt-5 mb-2">{children}</h3>;
const P = ({ children }: { children: ReactNode }) => <p className="text-[13px] leading-relaxed my-1.5">{children}</p>;
const Liste = ({ items, ordonnee = false }: { items: ReactNode[]; ordonnee?: boolean }) => {
  const Tag = ordonnee ? 'ol' : 'ul';
  return (
    <Tag className={`text-[13px] leading-relaxed my-1.5 pl-5 flex flex-col gap-1 ${ordonnee ? 'list-decimal' : 'list-disc'}`}>
      {items.map((it, i) => (
        <li key={i}>{it}</li>
      ))}
    </Tag>
  );
};
function Tableau({ entetes, lignes }: { entetes: string[]; lignes: ReactNode[][] }) {
  return (
    <div className="overflow-x-auto my-2">
      <table className="w-full text-[13px] border-collapse">
        <thead>
          <tr>
            {entetes.map((e) => (
              <th key={e} className="text-left font-normal text-dim text-[11px] uppercase tracking-wide px-2 py-1.5 border-b border-white/[0.08]">
                {e}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lignes.map((l, i) => (
            <tr key={i} className="border-b border-white/[0.06] align-top">
              {l.map((c, j) => (
                <td key={j} className="px-2 py-2">
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const aCompleter = (v: string | null | undefined, qui: string) =>
  v?.trim() ? <strong>{v}</strong> : <span className="text-amber">[à compléter, {qui}]</span>;

/** Procédure complète */
export function ProcedureEvacuationAirspace({ infos }: { infos: InfosAirspace }) {
  return (
    <div>
      <T>Objet et domaine d’application</T>
      <P>
        En cas de coupure de courant, l’équipe ferme l’accès, fait sortir tous les utilisateurs de l’Airspace avant que la structure ne s’affaisse, puis
        garde l’attraction fermée jusqu’à la remise en service par la maintenance.
      </P>
      <Liste
        items={[
          <>
            <strong>Concerne :</strong> l’Airspace du parc Nikito SGDB (Sainte-Geneviève-des-Bois), ses 3 jeux et ses 3 souffleries.
          </>,
          <>
            <strong>S’applique à :</strong> tout le personnel affecté à l’Airspace et l’équipe présente à proximité (accueil, managers, autres pôles,
            maintenance).
          </>,
          <>
            <strong>Origine :</strong> constat d’audit « Airspace : pas de procédure d’évacuation en cas de coupure de courant », classé majeur (classe B).
            Action demandée : procédure écrite, formation du personnel et/ou secours électrique.
          </>,
          <>
            <strong>Références :</strong> NF EN 14960-1 (équipements de jeux gonflables), notice du fabricant de l’Airspace, guide HSE sur les gonflables,
            enquête DGCCRF structures gonflables.
          </>,
        ]}
      />
      <Tableau
        entetes={['Rédaction', 'Validation', 'Révision']}
        lignes={[
          [
            'Ryad Neki, directeur de la maintenance',
            'Rayan Ghozayel, directeur du parc SGDB',
            'Chaque année, et après tout incident ou exercice raté',
          ],
        ]}
      />

      <T>Le risque</T>
      <P>
        L’Airspace ne tient sa forme que tant que les souffleries tournent : dès qu’elles s’arrêtent, l’air s’échappe par les coutures et la structure se
        dégonfle. Une coupure générale arrête les 3 souffleries en même temps, donc toute la structure s’affaisse.
      </P>
      <Liste
        items={[
          <>
            <strong>Chute</strong> depuis une partie haute qui perd sa rigidité.
          </>,
          <>
            <strong>Enfant recouvert ou coincé</strong> sous la toile (risque d’étouffement).
          </>,
          <>
            <strong>Bousculade</strong> aux sorties et <strong>panique</strong>, surtout si l’éclairage coupe aussi.
          </>,
        ]}
      />
      <P>
        <strong>Temps de dégonflage mesuré :</strong> 6 à 7 minutes jusqu’à ce que la structure soit presque à plat (test du 18/12/2026). Les parties
        hautes perdent leur rigidité bien avant : l’évacuation se fait dès les premières secondes, sans attendre. On évacue d’abord, on cherche la cause
        ensuite.
      </P>

      <T>Rôles</T>
      <P>
        Pendant toute l’ouverture, au moins un opérateur formé de l’équipe Parc reste en permanence devant l’Airspace ; l’idéal est un opérateur par jeu.
      </P>
      <Tableau
        entetes={['Rôle', 'Qui', 'Ce qu’il fait en cas de coupure']}
        lignes={[
          ['Opérateur Airspace', 'Équipe Parc (opérateur en poste)', 'Donne l’alerte, fait sortir les utilisateurs de son jeu, confirme que le jeu est vide'],
          [
            'Manager / responsable de site',
            'Rayan Ghozayel, directeur du parc (ou le manager présent en son absence)',
            'Coordonne, envoie des renforts, appelle les secours si besoin, décide de la réouverture',
          ],
          [
            'Équipe d’appui',
            'Équipe managers et membres des autres pôles',
            'Rejoint l’Airspace dès l’annonce, bloque l’entrée, regroupe les enfants et les remet aux parents',
          ],
          ['Maintenance', `Équipe maintenance (astreinte : ${ASTREINTE})`, 'Trouve la cause de la coupure, contrôle la structure, remet en service'],
        ]}
      />

      <T>Avant l’ouverture : vérifications quotidiennes</T>
      <P>L’Airspace n’ouvre pas tant que ces points ne sont pas vérifiés et notés sur la fiche d’ouverture.</P>
      <Liste
        items={[
          <>
            <strong>Test de dégonflage :</strong> jeux vides, couper les 3 souffleries et chronométrer. Référence : 6 à 7 minutes jusqu’à ce que la
            structure soit presque à plat. Si la structure s’affaisse nettement plus vite, ne pas ouvrir et prévenir la maintenance.
          </>,
          <>
            <strong>Souffleries :</strong> les 3 tournent, grilles d’aspiration dégagées, gaines bien fixées. Souffleries, câbles et commandes hors de
            portée du public.
          </>,
          <>
            <strong>Sorties :</strong> la sortie de chaque jeu est dégagée, tapis de réception en place.
          </>,
          <>
            <strong>Matériel d’urgence :</strong> une lampe torche chargée et un sifflet par opérateur, plus une lampe de réserve à l’Airspace (à fournir
            par la maintenance). Talkie ou téléphone pour joindre le manager.
          </>,
          <>
            <strong>Éclairage de sécurité :</strong> les blocs autonomes (BAES) autour de l’Airspace et de ses sorties fonctionnent.
          </>,
          <>
            <strong>Capacité :</strong> nombre maximum d’utilisateurs respecté et affiché : {aCompleter(infos.capacite_max, 'par le parc')}.
          </>,
          <>
            <strong>Interrupteurs des souffleries :</strong> à l’arrière du château, au niveau des souffleries. Toute l’équipe sait où ils sont.
          </>,
        ]}
      />

      <T>Conduite à tenir en cas de coupure de courant</T>
      <P>Objectif : la structure vide bien avant la fin du dégonflage. On ne cherche pas la cause, on n’attend pas de confirmation.</P>
      <Liste
        ordonnee
        items={[
          <>
            <strong>Repérer.</strong> Bruit des souffleries qui s’arrête, structure qui se ramollit, lumière qui coupe : un seul signe suffit.
          </>,
          <>
            <strong>Alerter.</strong> Coup de sifflet long et crier « Tout le monde sort ! ». Prévenir le manager : « Coupure Airspace, évacuation en
            cours ».
          </>,
          <>
            <strong>Bloquer l’entrée.</strong> Plus personne ne monte. Le premier renfort arrivé se place à l’entrée.
          </>,
          <>
            <strong>Faire sortir.</strong> Chaque opérateur s’occupe de son jeu.
            <Liste
              items={[
                'Diriger vers la sortie la plus proche, pas forcément l’entrée.',
                'Faire descendre assis ou en glissant, jamais en sautant.',
                'Commencer par les enfants en hauteur et les plus petits.',
                'Si la structure s’affaisse : se mettre à quatre pattes et avancer vers la sortie en gardant la tête hors de la toile.',
              ]}
            />
          </>,
          <>
            <strong>Aider sans surcharger.</strong> Un adulte n’entre dans un jeu que pour aider un enfant qui ne peut pas sortir seul.
          </>,
          <>
            <strong>Vérifier chaque jeu.</strong> Contrôle visuel et appel à voix haute, en soulevant la toile dans les zones affaissées. Annoncer au
            manager : « Jeu 1 vide », « Jeu 2 vide », « Jeu 3 vide ».
          </>,
          <>
            <strong>Regrouper.</strong> Enfants au point de regroupement, au niveau du trampoline parc, remis à leurs parents ou accompagnateurs. Pour un
            groupe (anniversaire, centre de loisirs), recompter avec l’animateur.
          </>,
          <>
            <strong>Sécuriser.</strong> Mettre les 3 souffleries sur OFF (interrupteurs à l’arrière du château) pour éviter un redémarrage brutal au retour
            du courant. Fermer l’accès (chaîne + panneau « Fermé »).
          </>,
          <>
            <strong>Prévenir la maintenance.</strong> Astreinte : {ASTREINTE}.
          </>,
        ]}
      />

      <T>Cas particuliers</T>
      <Tableau
        entetes={['Situation', 'Ce qu’on fait']}
        lignes={[
          [
            'Une seule soufflerie s’arrête',
            'On évacue tout l’Airspace, pas seulement le jeu concerné : la panne peut s’étendre et la structure perdre sa forme.',
          ],
          [
            'Enfant coincé ou recouvert par la toile',
            'Un opérateur entre, soulève la toile pour dégager le visage et le guide ou le porte vers la sortie. Un second opérateur maintient la sortie ouverte.',
          ],
          [
            'Enfant blessé ou malaise',
            'Dégager la toile du visage. Ne pas déplacer en cas de douleur au dos ou au cou, sauf danger immédiat. Appeler le SST du site et le 15 ou le 112.',
          ],
          ['Noir complet dans le parc', 'Même procédure, avec les lampes torches et l’éclairage de sécurité. Parler fort et calmement.'],
          [
            'Alarme d’évacuation du parc en même temps',
            'Vider l’Airspace d’abord, puis rejoindre le point de rassemblement du parc avec les enfants.',
          ],
        ]}
      />

      <T>Après l’évacuation et remise en service</T>
      <P>L’Airspace reste fermé tant que la maintenance n’a pas trouvé la cause et contrôlé la structure.</P>
      <Liste
        ordonnee
        items={[
          <>
            <strong>Diagnostic :</strong> la maintenance identifie la cause (disjoncteur, différentiel, coupure du réseau). Toute intervention sur le
            tableau est faite par une personne habilitée.
          </>,
          <>
            <strong>Remise en route :</strong> jeux vides, rallumer les souffleries une par une et attendre le gonflage complet.
          </>,
          <>
            <strong>Contrôle :</strong> forme de la structure, ancrages, coutures, gaines et branchements.
          </>,
          <>
            <strong>Réouverture :</strong> sur accord du directeur du parc (ou du manager présent) et de la maintenance.
          </>,
          <>
            <strong>Traçabilité :</strong> noter l’événement dans le cahier de maintenance : date, heure, durée de la coupure, cause, temps d’évacuation,
            blessés éventuels, actions menées.
          </>,
          <>
            <strong>Retour d’expérience :</strong> court débrief avec l’équipe le jour même, et mise à jour de cette procédure si besoin.
          </>,
        ]}
      />

      <T>Moyens techniques complémentaires recommandés</T>
      <P>
        Avec 6 à 7 minutes de dégonflage, la procédure laisse le temps d’évacuer ; un onduleur dédié aux 3 souffleries reste l’amélioration la plus
        efficace si un secours électrique est exigé. La procédure reste obligatoire même avec un secours électrique.
      </P>
      <Tableau
        entetes={['Solution', 'Ce que ça apporte', 'Points d’attention']}
        lignes={[
          [
            'Onduleur (UPS) dédié aux 3 souffleries',
            'Gonflage maintenu plusieurs minutes, évacuation sans affaissement',
            'À dimensionner par l’installateur sur 7,2 kW absorbés en continu, plus le courant de démarrage des moteurs ; entretien des batteries',
          ],
          [
            'Groupe électrogène avec inverseur automatique',
            'Autonomie longue',
            'Quelques secondes de coupure au basculement ; coût ; difficile en intérieur (gaz d’échappement)',
          ],
          [
            'Circuit électrique dédié, un disjoncteur identifié par soufflerie',
            'Un défaut ailleurs dans le parc ne coupe plus l’Airspace ; repérage rapide au tableau',
            'Étiquetage clair au tableau',
          ],
          ['Éclairage de sécurité couvrant l’Airspace et ses sorties', 'Visibilité pendant une coupure', 'Vérifier que les BAES existants couvrent bien la zone'],
        ]}
      />
      <P>
        <strong>Souffleries installées</strong> (plaques signalétiques, photos du 18/12/2026) : 3 Gibbons FP5061, 220-240 V 50 Hz, IP55/IP24. Total : 7,2
        kW absorbés et 31,2 A au maximum.
      </P>
      <Tableau
        entetes={['Soufflerie', 'N° de série', 'Puissance absorbée', 'Puissance utile', 'Courant max']}
        lignes={[
          ['1', 'TP298706', '2,4 kW', '1,5 kW', '10,4 A'],
          ['2', 'TP298708', '2,4 kW', '1,5 kW', '10,4 A'],
          ['3', 'TP298710', '2,4 kW', '1,5 kW', '10,4 A'],
        ]}
      />
      <P>
        <strong>Alimentation :</strong> à l’arrière du château, un boîtier Legrand (réf. 0 895 30L) relié à une boîte de dérivation (photo du 18/12/2026).
        Tableau et disjoncteur(s) en amont : {aCompleter(infos.tableau_amont, 'par la maintenance')}.
      </P>

      <T>Formation et exercices</T>
      <P>Aucun opérateur ne prend le poste Airspace sans avoir été formé à cette procédure et signé la feuille d’émargement.</P>
      <Liste
        items={[
          <>
            <strong>Formation initiale :</strong> lecture de la procédure, démonstration sur place (sorties, interrupteurs à l’arrière du château,
            matériel, point de regroupement au trampoline parc), observation d’un test de dégonflage. Durée : environ 30 min.
          </>,
          <>
            <strong>Exercice d’évacuation chronométré :</strong> au moins une fois par trimestre, avec des membres de l’équipe comme utilisateurs. Le temps
            doit rester très inférieur aux 6 à 7 minutes de dégonflage.
          </>,
          <>
            <strong>Rappel :</strong> à chaque réunion d’équipe et à l’arrivée d’un nouvel opérateur.
          </>,
          <>
            <strong>Preuves pour l’audit :</strong> feuille d’émargement signée et registre des exercices (ci-dessous, remplis dans ALBA).
          </>,
        ]}
      />
    </div>
  );
}
