// Thèmes communs à tous les candidats : la même grille pour tout le monde.
export const THEMES = [
  { id: "economie", label: "Économie & emploi" },
  { id: "fiscalite", label: "Fiscalité & budget" },
  { id: "pouvoir_achat", label: "Pouvoir d'achat & solidarités" },
  { id: "travail_retraites", label: "Travail & retraites" },
  { id: "sante", label: "Santé" },
  { id: "education", label: "Éducation, jeunesse & culture" },
  { id: "ecologie_energie", label: "Écologie, énergie & agriculture" },
  { id: "securite_justice", label: "Sécurité & justice" },
  { id: "immigration", label: "Immigration" },
  { id: "institutions", label: "Institutions & démocratie" },
  { id: "europe_international", label: "Europe, défense & international" },
  { id: "logement", label: "Logement, transports & territoires" },
] as const;

export type ThemeId = (typeof THEMES)[number]["id"];
export const THEME_IDS = THEMES.map((t) => t.id) as ThemeId[];

export const STATUSES = ["declare", "pressenti", "officiel", "retire"] as const;
export type Status = (typeof STATUSES)[number];

// Sources autorisées : institutions publiques et médias d'information reconnus,
// de lignes éditoriales variées. Le site officiel du candidat ou de son parti
// est ajouté au cas par cas (colonne candidates.website).
export const TRUSTED_DOMAINS = [
  // Institutions
  "vie-publique.fr",
  "conseil-constitutionnel.fr",
  "interieur.gouv.fr",
  "assemblee-nationale.fr",
  "senat.fr",
  // Agences et audiovisuel public
  "afp.com",
  "francetvinfo.fr",
  "radiofrance.fr",
  "lcp.fr",
  "publicsenat.fr",
  "france24.com",
  "rfi.fr",
  // Presse nationale
  "lemonde.fr",
  "lefigaro.fr",
  "liberation.fr",
  "la-croix.com",
  "lesechos.fr",
  "leparisien.fr",
  "humanite.fr",
  "lopinion.fr",
  "lepoint.fr",
  "lexpress.fr",
  "nouvelobs.com",
  "marianne.net",
  "challenges.fr",
  "latribune.fr",
  "lejdd.fr",
  "20minutes.fr",
  "ouest-france.fr",
  // Radio / TV privées
  "bfmtv.com",
  "tf1info.fr",
  "europe1.fr",
  "rtl.fr",
  "touteleurope.eu",
];

export function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

export function domainAllowed(url: string, extra: string[] = []): boolean {
  const host = hostOf(url);
  if (!host) return false;
  return [...TRUSTED_DOMAINS, ...extra].some((d) => host === d || host.endsWith("." + d));
}

export function slugify(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

// Flux RSS publics des rubriques politiques de médias reconnus.
// Un flux qui ne répond plus est simplement ignoré (voir /admin/feeds).
export const MEDIA_FEEDS: { url: string; name: string }[] = [
  { url: "https://www.lemonde.fr/politique/rss_full.xml", name: "Le Monde" },
  { url: "https://www.francetvinfo.fr/politique.rss", name: "franceinfo" },
  { url: "https://www.lefigaro.fr/rss/figaro_politique.xml", name: "Le Figaro" },
  { url: "https://www.liberation.fr/arc/outboundfeeds/rss-all/category/politique/?outputType=xml", name: "Libération" },
  { url: "https://www.la-croix.com/feeds/rss/politique.xml", name: "La Croix" },
  { url: "https://feeds.leparisien.fr/leparisien/rss/politique", name: "Le Parisien" },
  { url: "https://www.20minutes.fr/feeds/rss-politique.xml", name: "20 Minutes" },
  { url: "https://www.bfmtv.com/rss/politique/", name: "BFMTV" },
  { url: "https://www.nouvelobs.com/politique/rss.xml", name: "L'Obs" },
  { url: "https://www.humanite.fr/sections/politique/feed", name: "L'Humanité" },
  { url: "https://www.rfi.fr/fr/france/rss", name: "RFI" },
  { url: "https://www.france24.com/fr/france/rss", name: "France 24" },
  { url: "https://www.ouest-france.fr/rss/une", name: "Ouest-France" },
];

export function normalize(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[’']/g, " ")
    .replace(/\s+/g, " ");
}
