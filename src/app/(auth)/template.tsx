/** Rejoué à chaque changement de page : la nouvelle page apparaît en fondu, sortant d'un léger flou. */
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="animate-page">{children}</div>;
}
