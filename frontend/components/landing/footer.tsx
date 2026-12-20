import Link from 'next/link'
import React from "react";
import { GitPullRequestArrow } from 'lucide-react'

const links = [
  { title: 'Features', href: '#features' },
  { title: 'How it works', href: '#workflow' },
  { title: 'Dashboard', href: '/dashboard' },
  { title: 'Log in', href: '/auth/login' },
]

export default function FooterSection() {
  return (
    <footer className="py-16 md:py-32">
      <div className="mx-auto max-w-5xl px-6">
        <Link href="/" aria-label="go home" className="mx-auto block size-fit">
          <div className="flex items-center gap-2">
            <div className="flex size-8 items-center justify-center rounded-md bg-foreground text-background">
              <GitPullRequestArrow className="size-4" />
            </div>
            <span className="font-mono text-sm font-semibold tracking-tight">Merge Pilot</span>
          </div>
        </Link>

        <div className="my-8 flex flex-wrap justify-center gap-6 text-sm">
          {links.map((link) => (
            <Link key={link.title} href={link.href} className="text-muted-foreground hover:text-primary block duration-150">
              <span>{link.title}</span>
            </Link>
          ))}
        </div>
        <span className="text-muted-foreground block text-center text-sm font-mono">Merge Pilot — PR review &amp; merge management.</span>
      </div>
    </footer>
  )
}
