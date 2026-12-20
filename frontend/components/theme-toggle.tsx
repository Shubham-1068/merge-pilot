"use client"

import * as React from "react"
import { Moon, Sun } from "lucide-react"
import { useTheme } from "next-themes"

export function ThemeToggle() {
  const [mounted, setMounted] = React.useState(false)
  const { resolvedTheme, setTheme } = useTheme()

  React.useEffect(() => {
    setMounted(true)
  }, [])

  if (!mounted) {
    return (
      <button type="button" aria-hidden="true" className="rounded-full p-2">
        <Sun className="h-5 w-5 text-muted-foreground" />
      </button>
    )
  }

  const isDark = resolvedTheme === "dark"

  return (
    <button
      type="button"
      onClick={() => setTheme(isDark ? "light" : "dark")}
      title={isDark ? "Switch to light mode" : "Switch to dark mode"}
      className="relative rounded-full p-2 transition-colors hover:bg-accent"
    >
      <Sun className={`h-5 w-5 text-muted-foreground transition-all ${isDark ? "hidden" : "block"}`} />
      <Moon className={`h-5 w-5 text-muted-foreground transition-all ${isDark ? "block" : "hidden"}`} />
      <span className="sr-only">Toggle theme</span>
    </button>
  )
}
