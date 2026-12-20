import type { Metadata } from "next"
import FooterSection from "@/components/landing/footer";
import { HeroHeader } from "@/components/landing/header";
import HeroSection from "@/components/landing/hero-section";
import Features from "@/components/landing/features-3";
import Agenda from "@/components/landing/agenda";
import CallToAction from "@/components/landing/call-to-action";
import HeroDither from "@/components/landing/hero-dither";

export const metadata: Metadata = {
  title: "Merge Pilot — PR Review & Merge Management",
  description: "Merge Pilot reviews pull requests, surfaces risks, and helps maintainers ship the right changes in the right order.",
}

export default function Home() {
  return (
    <div className="dark min-h-screen bg-background text-foreground font-sans antialiased">
      <HeroDither />
      <HeroHeader />
      <HeroSection />
      <Features />
      <Agenda />
      <CallToAction />
      <FooterSection />
    </div>
  )
}
