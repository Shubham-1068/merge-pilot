import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { GitPullRequest, Shield, ListOrdered } from 'lucide-react'
import React, { ReactNode } from 'react'
import { TextEffect } from "@/components/landing/motion-primitives/text-effect";
import { transitionVariants } from "@/lib/utils";
import { AnimatedGroup } from "@/components/landing/motion-primitives/animated-group";

export default function Features() {
  return (
    <section id="features" className="py-16 md:py-32 dark:bg-transparent bg-transparent scroll-mt-24">
      <div className="@container mx-auto max-w-6xl px-6">
        <div className="text-center">
          <TextEffect triggerOnView preset="fade-in-blur" speedSegment={0.3} as="h2" className="text-balance text-4xl font-semibold lg:text-5xl">
            Everything maintainers need to merge safely
          </TextEffect>
          <p className="mx-auto mt-4 max-w-2xl text-muted-foreground">
            Merge Pilot brings queue visibility, review signals, and guarded merge actions into one dashboard.
          </p>
        </div>
        <AnimatedGroup
          triggerOnView
          variants={{ container: { visible: { transition: { staggerChildren: 0.05, delayChildren: 0.75 } } }, ...transitionVariants }}
        >
          <div className="mx-auto mt-10 grid max-w-sm gap-6 md:mt-16 md:max-w-full md:grid-cols-3">
            <Card className="group h-full overflow-hidden shadow-zinc-950/5">
              <CardHeader className="pb-3 text-center">
                <CardDecorator><ListOrdered className="size-6" aria-hidden /></CardDecorator>
                <h3 className="mt-6 font-medium text-xl">Smart Queue</h3>
              </CardHeader>
              <CardContent className="text-center">
                <p className="text-sm text-muted-foreground">See the recommended merge order and understand why each PR is placed where it is.</p>
              </CardContent>
            </Card>

            <Card className="group h-full overflow-hidden shadow-zinc-950/5">
              <CardHeader className="pb-3 text-center">
                <CardDecorator><Shield className="size-6" aria-hidden /></CardDecorator>
                <h3 className="mt-6 font-medium text-xl">Safety Checks</h3>
              </CardHeader>
              <CardContent className="text-center">
                <p className="text-sm text-muted-foreground">Surface rule results, CI state, and risk signals before any merge action is taken.</p>
              </CardContent>
            </Card>

            <Card className="group h-full overflow-hidden shadow-zinc-950/5">
              <CardHeader className="pb-3 text-center">
                <CardDecorator><GitPullRequest className="size-6" aria-hidden /></CardDecorator>
                <h3 className="mt-6 font-medium text-xl">Maintainer Control</h3>
              </CardHeader>
              <CardContent className="text-center">
                <p className="text-sm text-muted-foreground">Review, approve, reorder, or block with explicit actions backed by the real backend.</p>
              </CardContent>
            </Card>
          </div>
        </AnimatedGroup>
      </div>
    </section>
  )
}

const CardDecorator = ({ children }: { children: ReactNode }) => (
  <div className="mask-radial-from-40% mask-radial-to-60% relative mx-auto size-36 duration-200 [--color-border:color-mix(in_oklab,var(--color-zinc-950)10%,transparent)] group-hover:[--color-border:color-mix(in_oklab,var(--color-zinc-950)20%,transparent)] dark:[--color-border:color-mix(in_oklab,var(--color-white)15%,transparent)] dark:group-hover:[--color-border:color-mix(in_oklab,var(--color-white)20%,transparent)]">
    <div aria-hidden className="absolute inset-0 bg-[linear-gradient(to_right,var(--color-border)_1px,transparent_1px),linear-gradient(to_bottom,var(--color-border)_1px,transparent_1px)] [background-size:24px_24px] dark:opacity-50" />
    <div className="bg-background absolute inset-0 m-auto flex size-12 items-center justify-center border-l border-t">{children}</div>
  </div>
)
