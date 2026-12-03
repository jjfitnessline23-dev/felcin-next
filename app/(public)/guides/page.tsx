import Link from "next/link";
import type { Metadata } from "next";
import { GUIDES } from "@/lib/guides";

const BASE = "https://www.felcin.com";

export const metadata: Metadata = {
  title: "Fitness Guides — How to Train, Run & Stay Consistent",
  description:
    "Free fitness guides from Felcin: how to build a workout streak, start running, track your workouts, pick a beginner split, stay motivated, and earn as a creator.",
  keywords: ["fitness guides", "workout tips", "how to start working out", "running guide", "fitness for beginners"],
  alternates: { canonical: `${BASE}/guides` },
  openGraph: {
    title: "Fitness Guides — Felcin",
    description: "Practical, no-fluff fitness guides to help you train, run and stay consistent.",
    url: `${BASE}/guides`,
    type: "website",
  },
};

export default function GuidesHubPage() {
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "CollectionPage",
        name: "Fitness Guides",
        url: `${BASE}/guides`,
        description:
          "Practical fitness guides from Felcin covering workout consistency, running, tracking, training plans, motivation and creator monetization.",
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: BASE },
          { "@type": "ListItem", position: 2, name: "Guides", item: `${BASE}/guides` },
        ],
      },
      {
        "@type": "ItemList",
        itemListElement: GUIDES.map((g, i) => ({
          "@type": "ListItem",
          position: i + 1,
          url: `${BASE}/guides/${g.slug}`,
          name: g.title,
        })),
      },
    ],
  };

  return (
    <div style={{ background: "#090909", minHeight: "100dvh", fontFamily: "var(--font-manrope, system-ui, sans-serif)", color: "#f2f2f2" }}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />

      <nav style={{ position: "sticky", top: 0, zIndex: 50, padding: "calc(env(safe-area-inset-top, 0px) + 12px) 20px 12px", display: "flex", alignItems: "center", justifyContent: "space-between", backdropFilter: "blur(12px)", background: "rgba(9,9,9,0.85)", borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
        <Link href="/" style={{ display: "flex", alignItems: "center", gap: 8, textDecoration: "none" }}>
          <div style={{ width: 30, height: 30, borderRadius: 9, background: "linear-gradient(135deg,var(--fx-accent),var(--fx-accent-dk))", display: "flex", alignItems: "center", justifyContent: "center" }}><span style={{ color: "#fff", fontWeight: 900, fontSize: 13 }}>F</span></div>
          <span style={{ color: "#f2f2f2", fontWeight: 800, fontSize: 17 }}>Felcin</span>
        </Link>
        <Link href="/login" style={{ padding: "8px 18px", borderRadius: 20, background: "var(--fx-accent)", color: "#000", fontSize: 13, fontWeight: 800, textDecoration: "none" }}>Sign in</Link>
      </nav>

      <main style={{ maxWidth: 720, margin: "0 auto", padding: "56px 20px 64px" }}>
        <h1 style={{ fontSize: "clamp(30px,6vw,44px)", fontWeight: 900, letterSpacing: "-0.03em", margin: "0 0 14px" }}>Fitness guides</h1>
        <p style={{ fontSize: 16, color: "#aaa", lineHeight: 1.7, margin: "0 0 36px", maxWidth: 560 }}>
          No-fluff guides to help you train, run, and stay consistent — then track it all in one place on Felcin.
        </p>

        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {GUIDES.map((g) => (
            <Link
              key={g.slug}
              href={`/guides/${g.slug}`}
              style={{ display: "block", padding: "20px 22px", borderRadius: 18, background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", textDecoration: "none" }}
            >
              <h2 style={{ fontSize: 19, fontWeight: 800, color: "#f2f2f2", margin: "0 0 6px", letterSpacing: "-0.01em" }}>{g.title}</h2>
              <p style={{ fontSize: 14.5, color: "#999", lineHeight: 1.6, margin: "0 0 10px" }}>{g.excerpt}</p>
              <span style={{ fontSize: 12.5, color: "#666", fontWeight: 600 }}>{g.readTime}</span>
            </Link>
          ))}
        </div>
      </main>

      <footer style={{ padding: "22px 20px 40px", textAlign: "center", borderTop: "1px solid rgba(255,255,255,0.06)" }}>
        <div style={{ display: "flex", gap: 16, justifyContent: "center", flexWrap: "wrap", marginBottom: 12 }}>
          {[["/", "Home"], ["/explore", "Explore"], ["/guides", "Guides"], ["/pricing", "Pricing"], ["/about", "About"], ["/terms", "Terms"], ["/privacy", "Privacy"]].map(([h, l]) => (
            <Link key={h} href={h} style={{ color: "#555", fontSize: 12.5, fontWeight: 600, textDecoration: "none" }}>{l}</Link>
          ))}
        </div>
        <p style={{ fontSize: 12, color: "#333", margin: 0 }}>© 2026 Felcin</p>
      </footer>
    </div>
  );
}
