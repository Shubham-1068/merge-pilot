import type { Metadata } from "next";
import LanyardPage from "@/components/landing/lanyard-page";
import { decryptLanyardData } from "@/lib/utils";

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3001";

interface PageProps {
  searchParams: Promise<{ u?: string }>;
}

export async function generateMetadata({ searchParams }: PageProps): Promise<Metadata> {
  const resolvedSearchParams = await searchParams;
  const encrypted = resolvedSearchParams.u;
  const data = encrypted ? decryptLanyardData(encrypted) : null;
  const userName = data?.username || "Team member";
  const hasUser = !!data?.username;
  const title = hasUser ? `${userName} | Merge Pilot` : `Personalize Your Card | Merge Pilot`;
  const description = hasUser
    ? `${userName}'s personalized Merge Pilot card.`
    : `Create and customize your personalized Merge Pilot card.`;

  const pageUrl = encrypted ? `${SITE_URL}/lanyard?u=${encrypted}` : `${SITE_URL}/lanyard`;

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      url: pageUrl,
      siteName: "Merge Pilot",
      type: "website",
    },
  };
}

export default function Page() {
  return <LanyardPage />;
}
