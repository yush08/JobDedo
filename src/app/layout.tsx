import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Providers } from "@/components/layout/providers";
import { DemoBanner } from "@/components/layout/demo-banner";
import { isDemoMode } from "@/lib/config/demo";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: "JobDedo — Find jobs. Get noticed. Get hired.",
    template: "%s · JobDedo",
  },
  description:
    "Personal job discovery and application-tracking assistant: discover, verify, match and track opportunities with deterministic, explainable scoring.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      // Opt into Next's smooth-scroll handling: our global CSS sets
      // `scroll-behavior: smooth`, and this attribute tells Next to suppress it
      // during route transitions (silences the dev-only warning, no behaviour
      // change for in-page anchor scrolling).
      data-scroll-behavior="smooth"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <DemoBanner />
        <Providers demo={isDemoMode()}>{children}</Providers>
      </body>
    </html>
  );
}
