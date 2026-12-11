import {
  BottomCtaSection,
  HostingSection,
  LandingFooter,
  PricingSection,
  RoadmapSection,
} from "./LandingBottomSections";
import {
  FounderQuoteSection,
  HeroSection,
  HowItWorksSection,
  LandingHeader,
  ProblemSection,
} from "./LandingTopSections";
import { TeamSection } from "./TeamSection";

/*
 * The public landing page served at `/`. It is static: it makes no API calls,
 * so it renders before (and without) the Worker's /health answer. Design:
 * "Bitig — Landing Page" in Figma, built on the same Hallmark tokens as the app.
 */

export function LandingPage() {
  return (
    <div className="bg-paper text-ink">
      <LandingHeader />
      <main>
        <HeroSection />
        <ProblemSection />
        <HowItWorksSection />
        <TeamSection />
        <FounderQuoteSection />
        <HostingSection />
        <PricingSection />
        <RoadmapSection />
        <BottomCtaSection />
      </main>
      <LandingFooter />
    </div>
  );
}
