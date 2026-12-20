"use client";

import { Suspense, useEffect, useMemo } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import LanyardWithControls from "@/components/landing/lanyard-with-controls";
import { decryptLanyardData, type LanyardData } from "@/lib/utils";
import Link from "next/link";
import { Button } from "@/components/ui/button";

function LanyardContent() {
  const searchParams = useSearchParams();
  const router = useRouter();

  const lanyardData = useMemo((): LanyardData | null => {
    const encrypted = searchParams.get("u");
    if (encrypted) return decryptLanyardData(encrypted);
    return null;
  }, [searchParams]);

  useEffect(() => {
    if (searchParams.get("u") && lanyardData === null) {
      router.replace("/");
    }
  }, [lanyardData, router, searchParams]);

  const data = lanyardData ?? { username: "", variant: "dark" as const };

  return (
    <main className="relative flex min-h-dvh flex-col items-center justify-center bg-background text-foreground">
      <div className="absolute top-4 left-4 z-10 flex gap-2">
        <Button asChild variant="outline" size="sm"><Link href="/">Home</Link></Button>
        <Button asChild size="sm"><Link href="/auth/login">Log in</Link></Button>
      </div>
      <div className="relative w-full max-w-2xl">
        <LanyardWithControls
          position={[0, 0, 18]}
          containerClassName="relative aspect-square w-full h-screen"
          defaultName={data.username}
          defaultVariant={data.variant}
        />
      </div>
    </main>
  );
}

export default function LanyardPage() {
  return (
    <Suspense fallback={
      <main className="relative flex min-h-dvh flex-col items-center justify-center">
        <div className="relative w-full max-w-2xl">
          <div className="flex h-screen items-center justify-center">
            <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
          </div>
        </div>
      </main>
    }>
      <LanyardContent />
    </Suspense>
  );
}
