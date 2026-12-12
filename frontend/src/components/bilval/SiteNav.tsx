import { Link } from "@tanstack/react-router";

/** Top bar shared by every page, sitting on the deep-forest bar. */
export function SiteNav() {
  return (
    <>
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-4 sm:px-6">
        <div className="flex items-center gap-6">
          <Link to="/" className="font-display text-3xl leading-none">
            Revora
          </Link>
          <nav aria-label="Huvudmeny" className="flex items-center gap-1 text-sm">
            <NavLink to="/">Bilar</NavLink>
            <NavLink to="/ai-sok">Fråga Revora</NavLink>
          </nav>
        </div>
        <DemoLabel />
      </div>
    </>
  );
}

function NavLink({ to, children }: { to: "/" | "/ai-sok"; children: React.ReactNode }) {
  return (
    <Link
      to={to}
      activeOptions={{ exact: true, includeSearch: false }}
      className="rounded-full px-3 py-1.5 text-hero-muted transition-colors hover:bg-hero-foreground/5 hover:text-hero-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hero-foreground data-[status=active]:bg-hero-foreground/10 data-[status=active]:text-hero-foreground"
    >
      {children}
    </Link>
  );
}

export function DemoLabel() {
  return (
    <span className="inline-flex items-center gap-2 rounded-full bg-demo px-3 py-1 text-xs font-bold uppercase tracking-wider text-demo-foreground">
      <span className="size-1.5 rounded-full bg-demo-foreground" aria-hidden />
      Testdata
    </span>
  );
}
