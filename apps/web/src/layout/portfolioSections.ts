/** The three sections of the Patrimoine page: one definition for the page, the side rail and the routes. */
export const PORTFOLIO_SECTIONS = [
  { id: 'resume', label: 'Résumé du patrimoine' },
  { id: 'lignes', label: 'Détail lignes' },
  { id: 'societes', label: 'Sociétés derrière mes fonds' },
] as const;

export type PortfolioSectionId = (typeof PORTFOLIO_SECTIONS)[number]['id'];

export const isSectionId = (s: string | undefined): s is PortfolioSectionId =>
  PORTFOLIO_SECTIONS.some((x) => x.id === s);
