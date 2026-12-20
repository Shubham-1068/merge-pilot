import { Button } from '@/components/ui/button'
import Link from 'next/link'
import { TextEffect } from "@/components/landing/motion-primitives/text-effect"
import { AnimatedGroup } from "@/components/landing/motion-primitives/animated-group";
import { transitionVariants } from "@/lib/utils";

export default function CallToAction() {
  return (
    <section id="get-started" className="py-16 mx-2 scroll-mt-24">
      <div className="mx-auto max-w-5xl rounded-3xl border px-6 py-12 md:py-20 lg:py-32">
        <div className="text-center">
          <TextEffect
            triggerOnView
            preset="fade-in-blur"
            speedSegment={0.3}
            as="h2"
            className="text-balance text-4xl font-semibold lg:text-5xl">
            Ready to clear the queue?
          </TextEffect>
          <TextEffect
            triggerOnView
            preset="fade-in-blur"
            speedSegment={0.3}
            delay={0.3}
            as="p"
            className="mt-4 text-muted-foreground">
            Log in to review pull requests, or jump straight into the dashboard.
          </TextEffect>
          <AnimatedGroup
            triggerOnView
            variants={{
              container: {
                visible: {
                  transition: { staggerChildren: 0.05, delayChildren: 0.75 },
                },
              },
              ...transitionVariants,
            }}
            className="mt-12 flex flex-wrap justify-center gap-4"
          >
            <Button asChild size="lg">
              <Link href="/auth/login">
                <span>Log in</span>
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link href="/dashboard">
                <span>Go to Dashboard</span>
              </Link>
            </Button>
          </AnimatedGroup>
        </div>
      </div>
    </section>
  )
}
