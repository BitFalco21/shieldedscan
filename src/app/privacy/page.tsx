import type { Metadata } from "next";
import { PrivacyPage } from "@/features/legal/PrivacyPage";

export const metadata: Metadata = {
  title: "Privacy",
  description:
    "What this project does not collect, what Cloudflare does in front of the website (cookies and a browser check, to keep bots out), and your rights under the GDPR.",
};

export default function Page() {
  return <PrivacyPage />;
}
