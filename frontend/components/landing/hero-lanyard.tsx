"use client";

import dynamic from "next/dynamic";

const LanyardWithControls = dynamic(() => import("@/components/landing/lanyard-with-controls"), {
  ssr: false,
  loading: () => (
    <div className="lg:absolute lg:top-0 lg:right-0 lg:w-1/2 relative w-full h-screen flex items-center justify-center">
      <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
    </div>
  ),
});

export default function HeroLanyard() {
  return (
    <LanyardWithControls
      position={[0, 0, 20]}
      containerClassName='lg:absolute lg:top-0 lg:right-0 lg:w-1/2 relative w-full h-screen bg-[radial-gradient(ellipse_at_center,var(--tw-gradient-stops))] lg:from-transparent lg:to-transparent from-muted to-background select-none'
      defaultName="MAINTAINER"
      defaultVariant="dark"
    />
  );
}
