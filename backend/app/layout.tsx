import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = { title: "Bilval · Hitta din nästa bil", description: "Svensk bilsökning – en prototyp med fiktiv demodata.", robots: { index: false, follow: false } };
export default function Layout({ children }: Readonly<{children: React.ReactNode}>) {
  return <html lang="sv"><body>{children}</body></html>;
}
