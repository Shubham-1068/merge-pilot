import { TextEffect } from "@/components/landing/motion-primitives/text-effect";
import React from "react";
import { transitionVariants } from "@/lib/utils";
import { AnimatedGroup } from "@/components/landing/motion-primitives/animated-group";

export default function Agenda() {
  return (
    <section id="workflow" className="scroll-mt-24 scroll-py-16 py-16 md:scroll-py-32 md:py-32">
      <div className="mx-auto max-w-5xl px-6">
        <div className="grid gap-y-12 px-2 lg:grid-cols-[1fr_auto]">
          <div className="text-center lg:text-left">
            <TextEffect
              triggerOnView
              preset="fade-in-blur"
              speedSegment={0.3}
              as="h2"
              className="mb-4 text-3xl font-semibold md:text-4xl">
              How it works
            </TextEffect>
            <p className="text-muted-foreground max-w-sm mx-auto lg:mx-0">From pull request to merged, with context at every step.</p>
          </div>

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
            className="divide-y divide-dashed sm:mx-auto sm:max-w-lg lg:mx-0"
          >
            <div className="pb-6">
              <div className="font-medium space-x-2">
                <span className='text-muted-foreground font-mono '>01</span>
                <span>Connect your repo</span>
              </div>
              <p className="text-muted-foreground mt-4">Sign in with GitHub and pick the repository you want to manage.</p>
            </div>
            <div className="py-6">
              <div className="font-medium space-x-2">
                <span className='text-muted-foreground font-mono '>02</span>
                <span>Review the queue</span>
              </div>
              <p className="text-muted-foreground mt-4">See PR status, checks, analysis signals, and the recommended merge order.</p>
            </div>
            <div className="py-6">
              <div className="font-medium space-x-2">
                <span className='text-muted-foreground font-mono '>03</span>
                <span>Decide with context</span>
              </div>
              <p className="text-muted-foreground mt-4">Inspect details, resolve blocked items, and reorder when the plan needs a human call.</p>
            </div>
            <div className="py-6">
              <div className="font-medium space-x-2">
                <span className='text-muted-foreground font-mono '>04</span>
                <span>Merge safely</span>
              </div>
              <p className="text-muted-foreground mt-4">Trigger explicit merge actions and track outcomes in the activity feed.</p>
            </div>
          </AnimatedGroup>
        </div>
      </div>
    </section>
  )
}
