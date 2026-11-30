import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo/page-metadata";
import { JsonLd, softwareJsonLd } from "@/lib/seo/structured-data";
import { EmployeeHome } from "@/components/kob-home/employee-home";

export const metadata: Metadata = pageMetadata({
  title: "KOB — The Restaurant Manager for Owners",
  description:
    "KOB fixes wrong hours on Google and drafts a reply to every review, every morning. You just tap yes. For independent restaurants and cafés. 7 days free, no card.",
  path: "/",
  absolute: true,
});

export default function MarketingHomePage() {
  return (
    <>
      <JsonLd data={softwareJsonLd()} />
      <EmployeeHome />
    </>
  );
}
