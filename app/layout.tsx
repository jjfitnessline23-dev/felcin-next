import type { Metadata, Viewport } from "next";
import { Manrope } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/lib/auth";
import SplashAnimation from "@/components/SplashAnimation";
import ViewTracker from "@/components/ViewTracker";

const manrope = Manrope({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-manrope",
});

const APP_DESCRIPTION =
  "Felcin is the fitness social app — track runs with GPS, share workouts, follow top trainers, join challenges, and connect with your fitness community.";

export const metadata: Metadata = {
  title: {
    default: "Felcin — Fitness Social App",
    template: "%s | Felcin",
  },
  description: APP_DESCRIPTION,
  keywords: [
    "fitness app",
    "workout tracker",
    "run tracker",
    "fitness social network",
    "gym social",
    "training app",
    "fitness community",
    "workout log",
    "fitness challenge",
    "trainer app",
    "GPS run",
    "fitness creator",
  ],
  authors: [{ name: "Felcin", url: "https://www.felcin.com" }],
  creator: "Felcin",
  publisher: "Felcin",
  manifest: "/manifest.json",
  alternates: {
    canonical: "https://www.felcin.com",
  },
  icons: {
    icon: [
      { url: "/static/logo-nav.svg", type: "image/svg+xml" },
      { url: "/logo512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: "/logo512.png",
    shortcut: "/logo512.png",
  },
  openGraph: {
    title: "Felcin — Fitness Social App",
    description: APP_DESCRIPTION,
    url: "https://www.felcin.com",
    siteName: "Felcin",
    images: [{ url: "https://www.felcin.com/logo512.png", width: 1024, height: 1024, alt: "Felcin" }],
    type: "website",
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title: "Felcin — Fitness Social App",
    description: APP_DESCRIPTION,
    images: ["https://www.felcin.com/logo512.png"],
    site: "@felcin",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Felcin",
  },
  appLinks: {
    ios: {
      app_store_id: "6763660775",
      url: "felcin://",
    },
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // No maximumScale / userScalable=false: users must be able to pinch-zoom (WCAG 1.4.4).
  // iOS focus auto-zoom is prevented instead by ≥16px form fields (see globals.css).
  viewportFit: "cover",
  themeColor: "#000000",
  interactiveWidget: "resizes-content",
};

// True for the Capacitor static export build only.
const IS_CAP_BUILD = process.env.NEXT_PUBLIC_CAPACITOR_BUILD === "true";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" style={{ background: "#000", colorScheme: "dark" }}>
      <head>
        <meta name="apple-itunes-app" content="app-id=6763660775" />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@graph": [
                {
                  "@type": "Organization",
                  "@id": "https://www.felcin.com/#organization",
                  name: "Felcin",
                  url: "https://www.felcin.com",
                  logo: {
                    "@type": "ImageObject",
                    url: "https://www.felcin.com/logo512.png",
                    width: 512,
                    height: 512,
                  },
                  sameAs: [
                    "https://apps.apple.com/app/felcin/id6763660775",
                  ],
                },
                {
                  "@type": "MobileApplication",
                  name: "Felcin",
                  description:
                    "Felcin is the fitness social app — track runs with GPS, share workouts, follow top trainers, join challenges, and connect with your fitness community.",
                  operatingSystem: "iOS, Android",
                  applicationCategory: "HealthApplication",
                  offers: {
                    "@type": "Offer",
                    price: "0",
                    priceCurrency: "USD",
                  },
                  url: "https://www.felcin.com",
                  downloadUrl: "https://apps.apple.com/app/felcin/id6763660775",
                  publisher: {
                    "@id": "https://www.felcin.com/#organization",
                  },
                },
              ],
            }),
          }}
        />
        {process.env.NEXT_PUBLIC_GOOGLE_ADS_ID && (
          <>
            <script async src={`https://www.googletagmanager.com/gtag/js?id=${process.env.NEXT_PUBLIC_GOOGLE_ADS_ID}`} />
            <script dangerouslySetInnerHTML={{ __html: `
              window.dataLayer = window.dataLayer || [];
              function gtag(){dataLayer.push(arguments);}
              gtag('js', new Date());
              gtag('config', '${process.env.NEXT_PUBLIC_GOOGLE_ADS_ID}');
            ` }} />
          </>
        )}
        <script dangerouslySetInnerHTML={{ __html: `
          document.documentElement.style.background='#000';
          window.addEventListener('pagehide',function(){document.documentElement.style.background='#000';if(document.body)document.body.style.background='#000';});
          window.addEventListener('beforeunload',function(){document.documentElement.style.background='#000';if(document.body)document.body.style.background='#000';});
        ` }} />
        {IS_CAP_BUILD ? (
          // Capacitor bundle: font is self-hosted by ios.yml at build time.
          // The Google Fonts link is a render-blocking external request — on
          // capacitor:// scheme WKWebView with internet active it stalls indefinitely,
          // making the app appear frozen. The ios.yml step downloads the WOFF2 and
          // CSS to out/fonts/ and patches this link to point there instead.
          <link rel="stylesheet" href="/fonts/ms.css" />
        ) : (
          // Web: load from Google Fonts CDN as normal.
          <>
            <link rel="preconnect" href="https://fonts.googleapis.com" />
            <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
            {/* Warm up DNS/TLS to the media host so the first feed image/video loads faster */}
            <link rel="preconnect" href="https://firebasestorage.googleapis.com" crossOrigin="anonymous" />
            <link rel="dns-prefetch" href="https://firebasestorage.googleapis.com" />
            <link
              href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:opsz,wght,FILL,GRAD@20..48,100..700,0..1,-50..200&display=block"
              rel="stylesheet"
            />
          </>
        )}
        <style dangerouslySetInnerHTML={{ __html: `
          .material-symbols-outlined { opacity: 0; transition: opacity 0.15s; }
          .fonts-loaded .material-symbols-outlined { opacity: 1; }
        ` }} />
        <script dangerouslySetInnerHTML={{ __html: `
          document.fonts.ready.then(function() { document.documentElement.classList.add('fonts-loaded'); });
        ` }} />
      </head>
      <body className={`${manrope.variable} antialiased`} style={{ fontFamily: "var(--font-manrope), system-ui, sans-serif" }}>
        {/* SEO: structured data for rich results */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "SoftwareApplication",
            name: "Felcin",
            applicationCategory: "HealthApplication",
            operatingSystem: "iOS, Android, Web",
            url: "https://www.felcin.com",
            description: "Felcin is the fitness social app where you log workouts, follow athletes, and train alongside creators in real time.",
            offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
            publisher: { "@type": "Organization", name: "Felcin", url: "https://www.felcin.com", logo: "https://www.felcin.com/logo512.png" },
          }) }}
        />
        <AuthProvider>
          {children}
        </AuthProvider>
        <SplashAnimation />
        <ViewTracker />
      </body>
    </html>
  );
}
