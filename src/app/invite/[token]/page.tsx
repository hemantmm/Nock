import type { Metadata } from "next";
import { InvitePage } from "@/components/invite-page";

export const metadata: Metadata = {
  title: "Workspace invite",
  robots: { index: false, follow: false },
};

export default async function InviteRoute({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <InvitePage token={decodeURIComponent(token)} />;
}
