import React from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { InfiniteSlider } from '@/components/landing/ui/infinite-slider'
import { ProgressiveBlur } from '@/components/landing/ui/progressive-blur'
import { TextEffect } from "@/components/landing/motion-primitives/text-effect";
import { AnimatedGroup } from "@/components/landing/motion-primitives/animated-group";
import DecryptedText from "@/components/landing/DecryptedText";
import { transitionVariants } from "@/lib/utils";
import HeroLanyard from "@/components/landing/hero-lanyard";
import { GitMerge, ShieldCheck, Workflow } from 'lucide-react'

const featureWords = [
  { icon: Workflow, label: "Merge Queue" },
  { icon: ShieldCheck, label: "Rule Checks" },
  { icon: GitMerge, label: "Safe Merges" },
  { icon: Workflow, label: "AI Maintainer" },
  { icon: ShieldCheck, label: "Review Signals" },
  { icon: GitMerge, label: "Conflict-Aware" },
]

export default function HeroSection() {
  return (
    <main className="overflow-x-hidden">
      <section className='min-h-screen'>
        <div className="pb-24 pt-12 md:pb-32 lg:pb-56 lg:pt-44 lg:grid lg:grid-cols-2 lg:grid-rows-1 grid-cols-1 grid-rows-2">
          <div className="relative mx-auto flex max-w-xl flex-col px-6 lg:block">
            <div className="mx-auto max-w-2xl text-center lg:ml-0 lg:text-left">
              <div className='mt-8 lg:mt-16'>
                <DecryptedText
                  text="PR review • conflict-aware ordering • safe merges"
                  animateOn="view"
                  revealDirection="start"
                  sequential
                  useOriginalCharsOnly={false}
                  speed={45}
                  className='font-mono text-muted-foreground bg-black rounded-md uppercase'
                />
              </div>
              <TextEffect preset="fade-in-blur" speedSegment={0.3} as="h1" className="max-w-2xl text-balance text-6xl font-semibold md:text-7xl xl:text-8xl">
                Merge with
              </TextEffect>
              <TextEffect preset="fade-in-blur" speedSegment={0.3} as="h1" className="max-w-2xl text-balance text-6xl font-semibold md:text-7xl xl:text-8xl">
                confidence
              </TextEffect>
              <TextEffect per="line" preset="fade-in-blur" speedSegment={0.3} delay={0.5} as="p" className="mt-8 max-w-2xl text-pretty text-lg text-muted-foreground bg-black p-1 rounded-md">
                Merge Pilot reviews pull requests, surfaces risks, and helps maintainers ship the right changes in the right order.
              </TextEffect>
              <AnimatedGroup
                variants={{ container: { visible: { transition: { staggerChildren: 0.05, delayChildren: 0.75 } } }, ...transitionVariants }}
                className="mt-12 flex flex-col items-center justify-center gap-2 sm:flex-row lg:justify-start"
              >
                <Button asChild size="lg" className="px-5 text-base">
                  <Link href="/auth/login"><span className="text-nowrap">Log in</span></Link>
                </Button>
                <Button asChild size="lg" variant="ghost" className="px-5 text-base bg-black/30 backdrop-blur-sm hover:bg-black/40">
                  <Link href="/dashboard"><span className="text-nowrap">Go to Dashboard</span></Link>
                </Button>
              </AnimatedGroup>
            </div>
          </div>
          <HeroLanyard />
        </div>
      </section>
      <section className="bg-background border-y">
        <div className="group relative m-auto w-full px-0">
          <div className="py-8 md:py-10">
            <InfiniteSlider speedOnHover={20} speed={40} gap={96} className="w-full">
              {[...featureWords, ...featureWords].map(({ icon: Icon, label }, i) => (
                <div key={`${label}-${i}`} className="flex items-center gap-3 text-muted-foreground">
                  <Icon className="size-5" aria-hidden />
                  <span className="text-sm font-medium tracking-wide uppercase">{label}</span>
                </div>
              ))}
            </InfiniteSlider>
            <div className="bg-gradient-to-r from-background absolute inset-y-0 left-0 w-20 md:w-36"></div>
            <div className="bg-gradient-to-l from-background absolute inset-y-0 right-0 w-20 md:w-36"></div>
            <ProgressiveBlur className="pointer-events-none absolute left-0 top-0 h-full w-20 md:w-36" direction="left" blurIntensity={1} />
            <ProgressiveBlur className="pointer-events-none absolute right-0 top-0 h-full w-20 md:w-36" direction="right" blurIntensity={1} />
          </div>
        </div>
      </section>
    </main>
  )
}
