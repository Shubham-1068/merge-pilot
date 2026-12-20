"use client";

import { useRef, useCallback, useEffect, useState } from "react";
import Lanyard from "@/components/landing/ui/lanyard";
import CardTemplate, { type CardTemplateRef, type CardVariant } from "@/components/landing/card-template";

interface LanyardWithControlsProps {
  position?: [number, number, number];
  containerClassName?: string;
  defaultName?: string;
  defaultVariant?: CardVariant;
}

export default function LanyardWithControls({
  position = [0, 0, 20],
  containerClassName,
  defaultName = "MAINTAINER",
  defaultVariant = "dark",
}: LanyardWithControlsProps) {
  const [cardTextureUrl, setCardTextureUrl] = useState<string | undefined>(undefined);
  const [textureKey, setTextureKey] = useState(0);
  const [isInitialized, setIsInitialized] = useState(false);
  const cardTemplateRef = useRef<CardTemplateRef>(null);

  useEffect(() => {
    const timer = setTimeout(async () => {
      if (cardTemplateRef.current) {
        await cardTemplateRef.current.captureTexture();
      }
      setIsInitialized(true);
    }, 150);
    return () => clearTimeout(timer);
  }, []);

  const handleTextureReady = useCallback((dataUrl: string) => {
    setCardTextureUrl(dataUrl);
    setTextureKey((prev) => prev + 1);
  }, []);

  if (!isInitialized) {
    return (
      <div className="flex flex-col">
        <CardTemplate ref={cardTemplateRef} userName={defaultName} variant={defaultVariant} onTextureReady={handleTextureReady} city="merge pilot" date="ai maintainer" />
        <div className={containerClassName}>
          <div className="flex h-full items-center justify-center">
            <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col">
      <CardTemplate
        ref={cardTemplateRef}
        userName={defaultName}
        variant={defaultVariant}
        onTextureReady={handleTextureReady}
        city="merge pilot"
        date="ai maintainer"
      />
      <Lanyard key={textureKey} position={position} containerClassName={containerClassName} cardTextureUrl={cardTextureUrl} />
    </div>
  );
}
