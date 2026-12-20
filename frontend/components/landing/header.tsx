'use client'
import Link from 'next/link'
import { Menu, X, GitPullRequestArrow } from 'lucide-react'
import { Button } from '@/components/ui/button'
import React from 'react'

const menuItems = [
  { name: 'Features', href: '/#features' },
  { name: 'How it works', href: '/#workflow' },
  { name: 'Docs', href: '/docs' },
]

export const HeroHeader = () => {
  const [menuState, setMenuState] = React.useState(false)
  const [authed, setAuthed] = React.useState<boolean | null>(null)

  React.useEffect(() => {
    let mounted = true
    fetch('/api/auth/session', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => { if (mounted) setAuthed(!!d?.authenticated) })
      .catch(() => { if (mounted) setAuthed(false) })
    return () => { mounted = false }
  }, [])

  return (
    <header>
      <nav
        data-state={menuState && 'active'}
        className="bg-background/50 fixed z-20 w-full border-b backdrop-blur-3xl">
        <div className="mx-auto max-w-6xl px-6 transition-all duration-300">
          <div className="relative flex flex-wrap items-center justify-between gap-6 py-3 lg:gap-0 lg:py-4">
            <div className="flex w-full items-center justify-between gap-12 lg:w-auto">
              <Link href="/" aria-label="home" className="flex items-center space-x-2">
                <div className="flex size-8 items-center justify-center rounded-md bg-foreground text-background">
                  <GitPullRequestArrow className="size-4" />
                </div>
                <span className="font-mono text-sm font-semibold tracking-tight">Merge Pilot</span>
              </Link>

              <button
                onClick={() => setMenuState(!menuState)}
                aria-label={menuState ? 'Close Menu' : 'Open Menu'}
                className="relative z-20 -m-2.5 -mr-4 block cursor-pointer p-2.5 lg:hidden">
                <Menu className="in-data-[state=active]:rotate-180 in-data-[state=active]:scale-0 in-data-[state=active]:opacity-0 m-auto size-6 duration-200" />
                <X className="in-data-[state=active]:rotate-0 in-data-[state=active]:scale-100 in-data-[state=active]:opacity-100 absolute inset-0 m-auto size-6 -rotate-180 scale-0 opacity-0 duration-200" />
              </button>

              <div className="hidden lg:block">
                <ul className="flex gap-8 text-sm">
                  {menuItems.map((item) => (
                    <li key={item.name}>
                      <Link href={item.href} className="text-muted-foreground hover:text-foreground block duration-150">
                        <span>{item.name}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="bg-background in-data-[state=active]:block lg:in-data-[state=active]:flex mb-6 hidden w-full flex-wrap items-center justify-end space-y-8 rounded-3xl border p-6 shadow-2xl shadow-zinc-300/20 md:flex-nowrap lg:m-0 lg:flex lg:w-fit lg:gap-6 lg:space-y-0 lg:border-transparent lg:bg-transparent lg:p-0 lg:shadow-none dark:shadow-none dark:lg:bg-transparent">
              <div className="lg:hidden">
                <ul className="space-y-6 text-base">
                  {menuItems.map((item) => (
                    <li key={item.name}>
                      <Link href={item.href} className="text-muted-foreground hover:text-foreground block duration-150" onClick={() => setMenuState(false)}>
                        <span>{item.name}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="flex w-full flex-col space-y-3 sm:flex-row sm:gap-3 sm:space-y-0 md:w-fit">
                {authed ? (
                  <>
                    <Button asChild variant="outline" size="sm">
                      <Link href="/dashboard"><span>Dashboard</span></Link>
                    </Button>
                    <Button asChild size="sm">
                      <a href="/api/auth/signout"><span>Log out</span></a>
                    </Button>
                  </>
                ) : (
                  <>
                    <Button asChild variant="outline" size="sm">
                      <Link href="/docs"><span>Read docs</span></Link>
                    </Button>
                    <Button asChild size="sm">
                      <Link href="/auth/login"><span>Log in</span></Link>
                    </Button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </nav>
    </header>
  )
}
