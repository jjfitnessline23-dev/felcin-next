import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { GUIDES, getGuide, type GuideBlock } from "@/lib/guides";

const BASE = "https://www.felcin.com";

// Pre-render every guide at build time (also satisfies the Capacitor `output: export` build).
export function generateStaticParams() {
  return GUIDES.map((g) => ({ slug: g.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const g = getGuide(slug);
  if (!g) return { title: "Guide not found", robots: { index: false, follow: false } };
  const url = `${BASE}/guides/${g.slug}`;
  return {
    title: g.title,
    description: g.description,
    keywords: g.keywords,
    alternates: { canonical: url },
    openGraph: {
      title: g.title,
      description: g.description,
      url,
      type: "article",
      publishedTime: g.published,
      modifiedTime: g.updated,
    },
    twitter: { card: "summary_large_image", title: g.title, description: g.description },
  };
}

function Block({ block }: { block: GuideBlock }) {
  if ("h" in block) {
    return <h2 style={{ fontSize: 22, fontWeight: 800, letterSpacing: "-0.02em", margin: "34px 0 12px", color: "#f2f2f2" }}>{block.h}</h2>;
  }
  if ("list" in block) {
    return (
      <ul style={{ margin: "0 0 18px", padding: "0 0 0 22px", color: "#b8b8b8", fontSize: 16, lineHeight: 1.7 }}>
        {block.list.map((item, i) => (
          <li key={i} style={{ marginBottom: 6 }}>{item}</li>
        ))}
      </ul>
    );
  }
  return <p style={{ fontSize: 16, color: "#b8b8b8", lineHeight: 1.75, margin: "0 0 18px" }}>{block.p}</p>;
}

export default async function GuidePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const g = getGuide(slug);
  if (!g) notFound();

  const url = `${BASE}/guides/${g.slug}`;
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Article",
        headline: g.title,
        description: g.description,
        datePublished: g.published,
        dateModified: g.updated,
        mainEntityOfPage: { "@type": "WebPage", "@id": url },
        author: { "@type": "Organization", name: "Felcin", url: BASE },
        publisher: {
          "@type": "Organization",
          name: "Felcin",
          logo: { "@type": "ImageObject", url: `${BASE}/logo512.png` },
        },
        image: `${BASE}/logo512.png`,
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: BASE },
          { "@type": "ListItem", position: 2, name: "Guides", item: `${BASE}/guides` },
          { "@type": "ListItem", position: 3, name: g.title, item: url },
        ],
      },
    ],
  };

  // Related guides (everything else) for internal linking.
  const related = GUIDES.filter((x) => x.slug !== g.slug).slice(0, 3);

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

      <main style={{ maxWidth: 680, margin: "0 auto", padding: "40px 20px 64px" }}>
        <nav aria-label="Breadcrumb" style={{ fontSize: 13, color: "#666", marginBottom: 20 }}>
          <Link href="/guides" style={{ color: "#888", textDecoration: "none", fontWeight: 600 }}>Guides</Link>
          <span style={{ margin: "0 8px" }}>/</span>
          <span style={{ color: "#555" }}>{g.readTime}</span>
        </nav>

        <article>
          <h1 style={{ fontSize: "clamp(28px,5.5vw,40px)", fontWeight: 900, letterSpacing: "-0.03em", margin: "0 0 24px", lineHeight: 1.15 }}>{g.title}</h1>
          {g.body.map((block, i) => <Block key={i} block={block} />)}
        </article>

        {/* Conversion CTA */}
        <div style={{ marginTop: 36, textAlign: "center", padding: "30px 22px", background: "linear-gradient(135deg,#0c0618,#130a24)", borderRadius: 20, border: "1px solid rgba(167,139,250,0.18)" }}>
          <h2 style={{ fontSize: 20, fontWeight: 900, margin: "0 0 8px" }}>Put it into practice on Felcin</h2>
          <p style={{ color: "#999", fontSize: 14, margin: "0 0 18px", maxWidth: 380, marginLeft: "auto", marginRight: "auto", lineHeight: 1.6 }}>
            Track workouts and runs, keep a streak going, and train alongside creators — free to join.
          </p>
          <Link href={g.cta.href} style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", padding: "13px 26px", borderRadius: 14, background: "var(--fx-accent)", color: "#000", fontSize: 15, fontWeight: 800, textDecoration: "none" }}>{g.cta.label}</Link>
        </div>

        {/* Related guides — internal linking */}
        <section style={{ marginTop: 44 }}>
          <h2 style={{ fontSize: 16, fontWeight: 800, color: "#888", margin: "0 0 14px", textTransform: "uppercase", letterSpacing: "0.04em" }}>Keep reading</h2>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {related.map((r) => (
              <Link key={r.slug} href={`/guides/${r.slug}`} style={{ display: "block", padding: "14px 18px", borderRadius: 14, background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)", textDecoration: "none" }}>
                <span style={{ fontSize: 15, fontWeight: 700, color: "#ddd" }}>{r.title}</span>
              </Link>
            ))}
          </div>
        </section>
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
