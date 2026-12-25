/** Re-mounts on every navigation, so each page slides in. In CSS, so a page shows before any script has loaded. */
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="enter">{children}</div>;
}
